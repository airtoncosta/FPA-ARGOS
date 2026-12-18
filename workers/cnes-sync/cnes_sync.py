"""Fail-closed CNES snapshot worker for Bacabal (IBGE 210120)."""

from __future__ import annotations

import argparse
import asyncio
import copy
import csv
import ftplib
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Iterable, Mapping, Sequence


SCOPE_IBGE = "210120"
SCOPE_UF = "MA"
GROUPS = ("ST", "PF")
FULL_ZIP_GROUP = "FULL_ZIP"
SCHEMA_VERSION = 1
DEFAULT_FTP_TIMEOUT_SECONDS = int(os.environ.get("CNES_FTP_TIMEOUT_SECONDS", "15"))
DEFAULT_CNES_FTP_HOST = os.environ.get("CNES_FTP_HOST", "ftp.datasus.gov.br")
DEFAULT_CNES_FTP_DIR = os.environ.get("CNES_FTP_FULL_DIR", "/cnes")
DEFAULT_MIRROR_BASE_URL = os.environ.get(
    "CNES_MIRROR_BASE_URL",
    "https://datasus-ftp-mirror.nyc3.cdn.digitaloceanspaces.com",
).rstrip("/")
S3_MIRROR_PREFIXES = ("CNES/200508_/Dados/ST/", "CNES/200508_/Dados/PF/")
HTTP_USER_AGENT = "FPA-ARGOS-CNES-Sync/4.0"
REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PRIVATE_ROOT = REPOSITORY_ROOT / "data" / "cnes"
DEFAULT_PUBLIC_ROOT = REPOSITORY_ROOT / "code_sandbox_light_git_fe61910d_1781185357" / "cnes_data" / "auto"
DEFAULT_ENCRYPTED_MANIFEST = REPOSITORY_ROOT / "data" / "cnes-encrypted" / "manifest.json"


class SnapshotValidationError(ValueError):
    """The input cannot safely replace a previously published snapshot."""


class _PostAcquisitionValidationError(SnapshotValidationError):
    """Validation failure after download; must fail closed without source fallback."""


def _canonical_json(value: Any) -> bytes:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf-8")


def _sha256(value: Any) -> str:
    return hashlib.sha256(value if isinstance(value, bytes) else _canonical_json(value)).hexdigest()


def _as_text(value: Any, field: str, width: int | None = None) -> str:
    if value is None:
        raise SnapshotValidationError(f"campo obrigatório vazio: {field}")
    text = str(value).strip()
    if not text or text.lower() in {"nan", "none", "null"}:
        raise SnapshotValidationError(f"campo obrigatório vazio: {field}")
    if text.endswith(".0") and text[:-2].isdigit():
        text = text[:-2]
    if width is not None:
        if not text.isdigit() or len(text) > width:
            raise SnapshotValidationError(f"identificador inválido em {field}: {text!r}")
        text = text.zfill(width)
    return text


def _optional_text(value: Any, width: int | None = None) -> str:
    if value is None:
        return ""
    text = str(value).strip()
    if not text or text.lower() in {"nan", "none", "null"}:
        return ""
    if text.endswith(".0") and text[:-2].isdigit():
        text = text[:-2]
    return text.zfill(width) if width is not None and text.isdigit() else text


def _competence(value: Any) -> str:
    text = _as_text(value, "competência")
    if not re.fullmatch(r"\d{6}", text) or not 1 <= int(text[4:]) <= 12:
        raise SnapshotValidationError(f"competência inválida: {text!r}")
    return text


def _mapping_rows(rows: Iterable[Mapping[str, Any]] | None, label: str) -> list[dict[str, Any]]:
    if rows is None:
        raise SnapshotValidationError(f"tabela {label} ausente")
    result: list[dict[str, Any]] = []
    for index, row in enumerate(rows):
        if not isinstance(row, Mapping):
            raise SnapshotValidationError(f"linha {index} de {label} não é um registro")
        result.append(dict(row))
    if not result:
        raise SnapshotValidationError(f"tabela {label} vazia")
    return result


def _require_aliases(rows: Sequence[Mapping[str, Any]], aliases: Sequence[Sequence[str]], label: str) -> None:
    """Require one field from each official-layout alias group in every row."""

    for index, row in enumerate(rows):
        missing = ["/".join(group) for group in aliases if not any(column in row for column in group)]
        if missing:
            raise SnapshotValidationError(f"layout de {label}, linha {index}, sem coluna(s): {', '.join(missing)}")


def _first_value(row: Mapping[str, Any], *columns: str) -> Any:
    for column in columns:
        value = row.get(column)
        if value is not None and str(value).strip() != "":
            return value
    return None


def _assert_competence(rows: Sequence[Mapping[str, Any]], expected: str, label: str) -> None:
    for index, row in enumerate(rows):
        supplied = _first_value(row, "COMPETENCIA", "competencia", "COMPETEN")
        if supplied is None or str(supplied).strip() == "":
            raise SnapshotValidationError(f"competência ausente em {label}, linha {index}")
        actual = _competence(supplied)
        if actual != expected:
            raise SnapshotValidationError(
                f"competência divergente em {label}, linha {index}: {actual}; esperado {expected}"
            )


def _municipality_from_row(row: Mapping[str, Any]) -> str:
    unit = _optional_text(row.get("CO_UNIDADE"))
    if len(unit) >= 6 and unit[:6].isdigit():
        return unit[:6]
    for column in ("CO_MUNICIPIO", "CODUFMUN", "CO_MUNICIPIO_GESTOR"):
        candidate = _optional_text(row.get(column))
        if candidate:
            # ST may carry a seventh digit; the IBGE municipality is the
            # leading six digits. PF uses six in the DATASUS layout.
            return candidate[:6]
    return ""


def _hours(row: Mapping[str, Any], *columns: str) -> int:
    for column in columns:
        raw = row.get(column)
        if raw is None or str(raw).strip() == "":
            continue
        try:
            return int(float(str(raw).replace(",", ".")))
        except ValueError as error:
            raise SnapshotValidationError(f"carga horária inválida em {column}: {raw!r}") from error
    return 0


def _safe_source_row_hash(row: Mapping[str, Any]) -> str:
    # Retain an audit anchor without copying raw fields such as CPF to the public artifact.
    return _sha256({str(key): _optional_text(value) for key, value in row.items()})


def normalize_tables(
    st_rows: Iterable[Mapping[str, Any]],
    pf_rows: Iterable[Mapping[str, Any]],
    competence: str,
) -> dict[str, Any]:
    """Validate and normalize CNES ST/PF rows for Bacabal."""

    expected_competence = _competence(competence)
    establishments_raw = _mapping_rows(st_rows, "ST")
    professionals_raw = _mapping_rows(pf_rows, "PF")
    _require_aliases(establishments_raw, (("CO_UNIDADE", "CODUFMUN"), ("CO_CNES", "CNES"), ("COMPETENCIA", "competencia", "COMPETEN")), "ST")
    _require_aliases(
        professionals_raw,
        (("CO_UNIDADE", "CODUFMUN"), ("CO_UNIDADE", "CO_CNES", "CNES"), ("NU_CNS", "CNS_PROF"), ("CO_CBO", "CBO"), ("COMPETENCIA", "competencia", "COMPETEN")),
        "PF",
    )
    _assert_competence(establishments_raw, expected_competence, "ST")
    _assert_competence(professionals_raw, expected_competence, "PF")

    quarantine: list[dict[str, Any]] = []
    establishments: dict[str, dict[str, Any]] = {}
    professionals: dict[str, dict[str, Any]] = {}
    for index, row in enumerate(establishments_raw):
        municipality = _municipality_from_row(row)
        if not re.fullmatch(r"\d{6}", municipality):
            quarantine.append({"dataset": "ST", "row": index, "reason": "município inválido", "row_hash": _safe_source_row_hash(row)})
            continue
        if municipality != SCOPE_IBGE:
            continue
        try:
            cnes = _as_text(_first_value(row, "CO_CNES", "CNES"), "CO_CNES/CNES", width=7)
        except SnapshotValidationError as error:
            quarantine.append({"dataset": "ST", "row": index, "reason": str(error), "row_hash": _safe_source_row_hash(row)})
            continue
        establishments[cnes] = {
            "cnes": cnes,
            "municipality_ibge": SCOPE_IBGE,
            "name": _optional_text(_first_value(row, "NO_FANTASIA", "NOME_FANTASIA", "NO_RAZAO_SOCIAL", "NOME")),
            "unit_type_code": _optional_text(_first_value(row, "TP_UNID", "CO_TIPO_UNIDADE")),
            "management_code": _optional_text(_first_value(row, "TPGESTAO", "CO_GESTAO")),
            "source_row_hash": _safe_source_row_hash(row),
        }

    links: dict[str, dict[str, Any]] = {}
    for index, row in enumerate(professionals_raw):
        municipality = _municipality_from_row(row)
        if not re.fullmatch(r"\d{6}", municipality):
            quarantine.append({"dataset": "PF", "row": index, "reason": "município inválido", "row_hash": _safe_source_row_hash(row)})
            continue
        if municipality != SCOPE_IBGE:
            continue
        try:
            unit = _optional_text(row.get("CO_UNIDADE"))
            cnes = _as_text(_first_value(row, "CO_CNES", "CNES") or (unit[6:] if len(unit) > 6 else None), "CO_CNES/CNES", width=7)
            cns = _as_text(_first_value(row, "NU_CNS", "CNS_PROF"), "NU_CNS/CNS_PROF", width=15)
            if cns in {"0" * 15, "9" * 15}:
                raise SnapshotValidationError("CNS_PROF ausente ou marcador inválido")
            cbo = _as_text(_first_value(row, "CO_CBO", "CBO"), "CO_CBO/CBO", width=6)
            relationship = _optional_text(_first_value(row, "CO_VINCULACAO", "VINCULAC"))
            employment = _optional_text(row.get("CO_VINCULO"))
            sub_employment = _optional_text(row.get("CO_SUB_VINCULO"))
            contract_flags = [_optional_text(row.get(column)) for column in ("VINCUL_C", "VINCUL_A", "VINCUL_N")]
            link_identity = _sha256([cnes, cns, cbo, relationship, employment, sub_employment, *contract_flags])
            business_key = _sha256([expected_competence, link_identity])
            name = _optional_text(_first_value(row, "NOMEPROF", "NO_PROFISSIONAL", "NOME_PROFISSIONAL"))
            prior_professional = professionals.get(cns)
            if prior_professional and name and prior_professional["name"] and prior_professional["name"] != name:
                raise SnapshotValidationError("nomes divergentes para o mesmo CNS")
            link = {
                "business_key": business_key,
                "link_identity": link_identity,
                "cnes": cnes,
                "cns": cns,
                "cbo": cbo,
                "relationship_code": relationship,
                "employment_code": employment,
                "sub_employment_code": sub_employment,
                "contract_flags": contract_flags,
                "ambulatory_hours": _hours(row, "QT_CARGA_HORARIA_AMBULATORIAL", "QT_CARGA_HOR_AMB", "HORA_AMB"),
                "hospital_hours": _hours(row, "QT_CARGA_HOR_HOSP_SUS", "HORAHOSP"),
                "other_hours": _hours(row, "QT_CARGA_HORARIA_OUTROS", "QT_CARGA_HOR_OUTROS", "HORAOUTR"),
                "source_row_hash": _safe_source_row_hash(row),
            }
            prior_link = links.get(business_key)
            if prior_link and any(prior_link[field] != link[field] for field in ("ambulatory_hours", "hospital_hours", "other_hours")):
                raise SnapshotValidationError("vínculo duplicado com carga horária divergente")
            links[business_key] = link
            professionals[cns] = {"cns": cns, "name": name or (prior_professional or {}).get("name", "")}
        except SnapshotValidationError as error:
            quarantine.append({"dataset": "PF", "row": index, "reason": str(error), "row_hash": _safe_source_row_hash(row)})

    if not establishments:
        raise SnapshotValidationError("ST não contém estabelecimentos de Bacabal (210120)")
    if not links:
        raise SnapshotValidationError("PF não contém vínculos profissionais de Bacabal (210120)")
    return {
        "schema_version": SCHEMA_VERSION,
        "scope": {"municipality_ibge": SCOPE_IBGE, "uf": SCOPE_UF},
        "competence": expected_competence,
        "establishments": [establishments[key] for key in sorted(establishments)],
        "professionals": [professionals[key] for key in sorted(professionals)],
        "professional_links": [links[key] for key in sorted(links)],
        "quarantine": quarantine,
        "coverage": {"st": True, "pf": True, "services": False, "habilitations": False, "beds": False, "equipment": False},
        "counts": {"establishments": len(establishments), "professionals": len(professionals), "professional_links": len(links), "quarantined": len(quarantine)},
    }


def _atomic_write_json(path: Path, value: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    descriptor, temporary_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(descriptor, "wb") as handle:
            handle.write(_canonical_json(value))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary_name, path)
    except BaseException:
        try:
            os.unlink(temporary_name)
        except FileNotFoundError:
            pass
        raise


def _source_groups(source_files: Iterable[Mapping[str, Any]]) -> dict[str, dict[str, Any]]:
    groups: dict[str, dict[str, Any]] = {}
    allowed_groups = set(GROUPS) | {FULL_ZIP_GROUP}
    for source in source_files:
        group = _as_text(source.get("group"), "group").upper()
        if group not in allowed_groups:
            continue
        if group in groups:
            raise SnapshotValidationError(f"mais de um arquivo {group} selecionado")
        digest = _as_text(source.get("sha256"), "sha256")
        if not re.fullmatch(r"[0-9a-f]{64}", digest.lower()):
            raise SnapshotValidationError(f"SHA-256 inválido para {group}")
        group_entry: dict[str, Any] = {
            "filename": _as_text(source.get("filename") or source.get("name"), "filename"),
            "sha256": digest.lower(),
            "size": source.get("size"),
            "modified": _optional_text(source.get("modified") or source.get("modify")),
        }
        etag = _optional_text(source.get("etag"))
        if etag:
            group_entry["etag"] = etag
        groups[group] = group_entry
    if FULL_ZIP_GROUP in groups:
        return {FULL_ZIP_GROUP: groups[FULL_ZIP_GROUP]}
    missing = [group for group in GROUPS if group not in groups]
    if missing:
        raise SnapshotValidationError(f"arquivos CNES obrigatórios ausentes: {', '.join(missing)}")
    return groups


def _read_manifest(root: Path) -> dict[str, Any]:
    manifest_path = root / "manifest.json"
    if not manifest_path.exists():
        return {"schema_version": SCHEMA_VERSION, "scope": {"municipality_ibge": SCOPE_IBGE, "uf": SCOPE_UF}, "competencies": {}}
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise SnapshotValidationError(f"manifesto privado inválido: {error}") from error
    if manifest.get("schema_version") != SCHEMA_VERSION or manifest.get("scope", {}).get("municipality_ibge") != SCOPE_IBGE:
        raise SnapshotValidationError("manifesto privado incompatível com o escopo Bacabal")
    if not isinstance(manifest.get("competencies"), dict):
        raise SnapshotValidationError("manifesto privado sem competências válidas")
    return manifest


def _write_quarantine(root: Path, snapshot: Mapping[str, Any]) -> None:
    competence = snapshot.get("competence", "unknown")
    timestamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    _atomic_write_json(root / "quarantine" / f"{competence}-{timestamp}.json", {"snapshot": snapshot, "reason": "quarentena bloqueia publicação"})


def _load_alias_overlay(public_root: Path | str | None) -> dict[str, list[str]]:
    """Load versioned historic CNES codes (identity mapping, not cadastral facts).

    The overlay lives next to the public snapshots (cnes_aliases_210120.json)
    so future syncs keep resolving BPA files that carry a historic unit code.
    Missing or invalid overlay means no aliases; never abort publication.
    """
    candidates: list[Path] = []
    if public_root is not None:
        candidates.append(Path(public_root) / "cnes_aliases_210120.json")
    candidates.append(Path(__file__).resolve().parents[2] / "code_sandbox_light_git_fe61910d_1781185357" / "cnes_data" / "cnes_aliases_210120.json")
    for candidate in candidates:
        try:
            data = json.loads(candidate.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        if data.get("municipio_ibge") != SCOPE_IBGE or not isinstance(data.get("aliases"), dict):
            continue
        overlay: dict[str, list[str]] = {}
        for current, historic in data["aliases"].items():
            principal = re.sub(r"\D", "", str(current))
            codes = historic if isinstance(historic, list) else [historic]
            valid = sorted({re.sub(r"\D", "", str(code)) for code in codes})
            valid = [code for code in valid if re.fullmatch(r"\d{7}", code) and code != principal]
            if re.fullmatch(r"\d{7}", principal) and valid:
                overlay[principal] = valid
        return overlay
    return {}


def _public_snapshot(snapshot: Mapping[str, Any], aliases: Mapping[str, Sequence[str]] | None = None) -> dict[str, Any]:
    """Produce the UI/BPA shape from validated official ST/PF or Full-ZIP sources.

    The worker never fabricates demographic, address, CNPJ, CPF, Portaria 134, or
    professional name fields. Consumers can therefore distinguish absent coverage
    from real values carried by the official source.
    """

    establishments: dict[str, dict[str, Any]] = {}
    professional_names = {item["cns"]: item.get("name", "") for item in snapshot.get("professionals", [])}
    is_full_zip = bool(snapshot.get("coverage", {}).get("habilitations") or snapshot.get("coverage", {}).get("services"))
    for item in snapshot["establishments"]:
        cnes = item["cnes"]
        est_entry: dict[str, Any] = {
            "coUnidade": f"{SCOPE_IBGE}{cnes}",
            "cnes": cnes,
            "nomeFantasia": item.get("name") or f"CNES {cnes}",
            "nomeFantasiaOrigem": "FULL_ZIP" if is_full_zip and item.get("name") else ("ST" if item.get("name") else "identificador CNES"),
            "tipoUnidadeCodigo": item.get("unit_type_code", ""),
            "tipoGestaoCodigo": item.get("management_code", ""),
            "profissionais": [],
        }
        for src_key, dst_key in (
            ("razao_social", "razaoSocial"),
            ("unit_type_desc", "tipoUnidade"),
            ("management_desc", "tipoGestao"),
            ("address", "endereco"),
            ("number", "numero"),
            ("neighborhood", "bairro"),
            ("cep", "cep"),
            ("phone", "telefone"),
            ("updated_at", "dtUltimaAtualizacao"),
        ):
            val = item.get(src_key)
            if val:
                est_entry[dst_key] = val
        for collection_key in ("habilitacoes", "servicos", "leitos", "equipamentos"):
            if collection_key in item:
                est_entry[collection_key] = item[collection_key]
        establishments[cnes] = est_entry
    for cnes, historic in (aliases or {}).items():
        establishment = establishments.get(str(cnes))
        if establishment is not None and historic:
            establishment["aliases"] = sorted({str(code) for code in historic})
    for link in snapshot["professional_links"]:
        establishment = establishments.get(link["cnes"])
        if establishment is None:
            # A PF row without a ST establishment cannot be displayed faithfully.
            raise SnapshotValidationError(f"PF referencia CNES ausente em ST: {link['cnes']}")
        ambulatory = int(link["ambulatory_hours"])
        hospital = int(link["hospital_hours"])
        other = int(link["other_hours"])
        prof_entry: dict[str, Any] = {
            "businessKey": link["business_key"],
            "linkIdentity": link["link_identity"],
            "cns": link["cns"],
            "cnsMaster": link["cns"],
            "nome": professional_names.get(link["cns"], ""),
            "cbo": link["cbo"],
            "chAmb": ambulatory,
            "chHosp": hospital,
            "chOutros": other,
            "chTotal": ambulatory + hospital + other,
            "codigoVinculacao": link["relationship_code"],
            "codigoVinculo": link["employment_code"],
            "codigoSubVinculo": link["sub_employment_code"],
        }
        for src_key, dst_key in (
            ("ocupacao", "ocupacao"),
            ("vinculacao", "vinculacao"),
            ("tipo_vinculo", "tipoVinculo"),
            ("subtipo", "subtipo"),
            ("atendimento_sus", "atendimentoSus"),
            ("dt_atribuicao", "dtAtribuicao"),
            ("vinculo_fonte", "vinculoFonte"),
        ):
            val = link.get(src_key)
            if val:
                prof_entry[dst_key] = val
        establishment["profissionais"].append(prof_entry)
    for establishment in establishments.values():
        establishment["profissionais"].sort(key=lambda professional: professional["businessKey"])
    competence = snapshot["competence"]
    return {
        "schema_version": snapshot["schema_version"],
        "municipio": "BACABAL",
        "uf": SCOPE_UF,
        "codigoIbge": SCOPE_IBGE,
        "competencia": competence,
        "versao": f"{competence[:4]}.{competence[4:]}",
        "fonte": "DATASUS / CNES / Base Nacional Completa" if is_full_zip else "DATASUS / CNES / grupos ST e PF",
        "estabelecimentos": [establishments[cnes] for cnes in sorted(establishments)],
        "coverage": snapshot["coverage"],
        "counts": snapshot["counts"],
        "sourceFiles": snapshot["source_files"],
    }


def _set_active_competence(manifest: dict[str, Any]) -> None:
    competencies = manifest["competencies"]
    if competencies:
        manifest["active_competence"] = max(competencies)


def _publish_public_snapshot(private_snapshot: Mapping[str, Any], record: Mapping[str, Any], public_root: Path) -> None:
    public_payload = _public_snapshot(private_snapshot, _load_alias_overlay(public_root))
    public_hash = _sha256(public_payload)
    competence = private_snapshot["competence"]
    manifest = _read_manifest(public_root) if (public_root / "manifest.json").exists() else {"schema_version": SCHEMA_VERSION, "scope": {"municipality_ibge": SCOPE_IBGE, "uf": SCOPE_UF}, "competencies": {}}
    previous = manifest["competencies"].get(competence, {})
    revision = max(int(record["revision"]), int(previous.get("revision", 0)))
    relative = Path("snapshots") / competence / f"rev-{revision}-{public_hash}.json"
    public_path = public_root / relative
    if public_path.exists():
        if _sha256(json.loads(public_path.read_text(encoding="utf-8"))) != public_hash:
            # An earlier process edited an immutable artifact. Keep it for
            # audit and publish a distinct revision instead of overwriting it.
            revision += 1
            relative = Path("snapshots") / competence / f"rev-{revision}-{public_hash}.json"
            public_path = public_root / relative
            if public_path.exists() and _sha256(json.loads(public_path.read_text(encoding="utf-8"))) != public_hash:
                raise SnapshotValidationError(f"snapshot público imutável diverge: {public_path}")
    if not public_path.exists():
        _atomic_write_json(public_path, public_payload)
    public_record = {
        "revision": revision,
        "status": "published",
        "published_at": record["published_at"],
        "source": record["source"],
        "groups": record["groups"],
        "snapshot": {"path": relative.as_posix(), "sha256": public_hash},
        "counts": record["counts"],
        "coverage": record["coverage"],
    }
    manifest["competencies"][competence] = public_record
    _set_active_competence(manifest)
    _atomic_write_json(public_root / "manifest.json", manifest)


def publish_snapshot(
    snapshot: Mapping[str, Any],
    source_files: Iterable[Mapping[str, Any]],
    root: Path | str,
    public_root: Path | str | None = None,
    source: str = "DATASUS_FTP",
) -> dict[str, Any]:
    """Persist an immutable snapshot and atomically switch the manifest."""

    private_root = Path(root)
    if snapshot.get("scope", {}).get("municipality_ibge") != SCOPE_IBGE:
        raise SnapshotValidationError("snapshot fora do escopo Bacabal (210120)")
    competence = _competence(snapshot.get("competence"))
    groups = _source_groups(source_files)
    if snapshot.get("quarantine"):
        _write_quarantine(private_root, snapshot)
        raise SnapshotValidationError("quarentena presente; manifesto anterior foi preservado")
    manifest = _read_manifest(private_root)
    existing = manifest["competencies"].get(competence)
    source_signature = {group: groups[group]["sha256"] for group in sorted(groups)}
    if existing and existing.get("source_signature") == source_signature:
        if public_root is not None:
            existing_path = Path(existing["snapshot_path"])
            if not existing_path.is_file():
                raise SnapshotValidationError(f"snapshot privado referenciado não existe: {existing_path}")
            private_snapshot = json.loads(existing_path.read_text(encoding="utf-8"))
            if _sha256(private_snapshot) != existing["snapshot_sha256"]:
                raise SnapshotValidationError(f"hash do snapshot privado diverge: {existing_path}")
            _publish_public_snapshot(private_snapshot, existing, Path(public_root))
        return {
            "status": "unchanged",
            "competence": competence,
            "revision": existing["revision"],
            "snapshot_path": existing["snapshot_path"],
            "snapshot_sha256": existing["snapshot_sha256"],
            "source": existing.get("source", source),
        }
    revision = int(existing.get("revision", 0)) + 1 if existing else 1
    published_snapshot = copy.deepcopy(dict(snapshot))
    published_snapshot["source_files"] = groups
    snapshot_hash = _sha256(published_snapshot)
    snapshot_path = private_root / "snapshots" / competence / f"rev-{revision}-{snapshot_hash}.json"
    if snapshot_path.exists():
        if _sha256(json.loads(snapshot_path.read_text(encoding="utf-8"))) != snapshot_hash:
            raise SnapshotValidationError(f"snapshot imutável diverge: {snapshot_path}")
    else:
        _atomic_write_json(snapshot_path, published_snapshot)
    record = {"revision": revision, "status": "published", "published_at": datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"), "source": source, "source_signature": source_signature, "groups": groups, "snapshot_path": str(snapshot_path.resolve()), "snapshot_sha256": snapshot_hash, "counts": published_snapshot["counts"], "coverage": published_snapshot["coverage"]}
    # Public first: if its atomic manifest cannot be written, the private manifest
    # still points at the last complete publication and a rerun can recover.
    if public_root is not None:
        _publish_public_snapshot(published_snapshot, record, Path(public_root))
    manifest["competencies"][competence] = record
    _set_active_competence(manifest)
    _atomic_write_json(private_root / "manifest.json", manifest)
    return {
        "status": "republished" if existing else "published",
        "competence": competence,
        "revision": revision,
        "snapshot_path": record["snapshot_path"],
        "snapshot_sha256": snapshot_hash,
        "source": source,
    }


def rebuild_public_from_private(private_root: Path | str, public_root: Path | str) -> list[str]:
    """Recreate the public ST/PF view from validated private records, offline.

    The public view is a strict projection of source fields. This repairs a
    public artifact later modified by an enrichment script without trusting its
    Portaria 134 labels, inferred dates, or contract descriptions.
    """
    root = Path(private_root).resolve()
    manifest = _read_manifest(root)
    repaired: list[str] = []
    for competence, record in sorted(manifest["competencies"].items()):
        if record.get("status") != "published":
            continue
        _competence(competence)
        source_path = Path(record.get("snapshot_path", "")).resolve()
        if not source_path.is_relative_to(root) or not source_path.is_file():
            raise SnapshotValidationError(f"snapshot privado inválido para {competence}")
        snapshot = json.loads(source_path.read_text(encoding="utf-8"))
        if _sha256(snapshot) != record.get("snapshot_sha256"):
            raise SnapshotValidationError(f"hash do snapshot privado diverge para {competence}")
        if snapshot.get("competence") != competence or snapshot.get("scope", {}).get("municipality_ibge") != SCOPE_IBGE:
            raise SnapshotValidationError(f"escopo do snapshot privado diverge para {competence}")
        _publish_public_snapshot(snapshot, record, Path(public_root))
        repaired.append(competence)
    return repaired


def _file_value(item: Any, name: str, default: Any = None) -> Any:
    return item.get(name, default) if isinstance(item, Mapping) else getattr(item, name, default)


def _filename_metadata(item: Any) -> dict[str, Any]:
    name = _file_value(item, "name", _file_value(item, "filename", ""))
    match = re.fullmatch(r"(?P<group>ST|PF)(?P<state>[A-Z]{2})(?P<year>\d{2})(?P<month>\d{2}).*", str(name).upper())
    raw_obj = item["raw"] if isinstance(item, Mapping) and "raw" in item else item
    metadata: dict[str, Any] = {
        "name": name,
        "group": _file_value(item, "group"),
        "state": _file_value(item, "state"),
        "year": _file_value(item, "year"),
        "month": _file_value(item, "month"),
        "size": _file_value(item, "size"),
        "modified": _file_value(item, "modified", _file_value(item, "modify")),
        "raw": raw_obj,
    }
    for extra in ("etag", "url", "source_origin"):
        extra_value = _file_value(item, extra)
        if extra_value:
            metadata[extra] = extra_value
    if match:
        metadata["group"] = metadata["group"] or match.group("group")
        metadata["state"] = metadata["state"] or match.group("state")
        metadata["year"] = metadata["year"] or int(match.group("year")) + 2000
        metadata["month"] = metadata["month"] or int(match.group("month"))
    return metadata


def latest_common_competence(files: Iterable[Any]) -> str:
    """Find the newest MA competence for which both ST and PF are listed."""

    groups_by_competence: dict[str, set[str]] = {}
    for item in files:
        metadata = _filename_metadata(item)
        group = _optional_text(metadata["group"]).upper()
        state = _optional_text(metadata["state"]).upper()
        try:
            competence = f"{int(metadata['year']):04d}{int(metadata['month']):02d}"
            _competence(competence)
        except (TypeError, ValueError, SnapshotValidationError):
            continue
        if state == SCOPE_UF and group in GROUPS:
            groups_by_competence.setdefault(competence, set()).add(group)
    candidates = [competence for competence, groups in groups_by_competence.items() if set(GROUPS).issubset(groups)]
    if not candidates:
        raise SnapshotValidationError("FTP não possui competência MA com ST e PF")
    return max(candidates)


def select_cnes_files(files: Iterable[Any], competence: str) -> list[dict[str, Any]]:
    """Return exactly one PF and ST MA artifact from a direct FTP listing."""

    target = _competence(competence)
    year, month = int(target[:4]), int(target[4:])
    selected: dict[str, list[dict[str, Any]]] = {group: [] for group in GROUPS}
    for item in files:
        metadata = _filename_metadata(item)
        group, state = _optional_text(metadata["group"]).upper(), _optional_text(metadata["state"]).upper()
        try:
            item_year, item_month = int(metadata["year"]), int(metadata["month"])
        except (TypeError, ValueError):
            continue
        if group in selected and state == SCOPE_UF and item_year == year and item_month == month:
            selected[group].append(metadata)
    missing = [group for group in GROUPS if not selected[group]]
    if missing:
        raise SnapshotValidationError(f"FTP sem arquivo(s) obrigatório(s): {', '.join(missing)} para {target}")
    return [sorted(selected[group], key=lambda entry: (_optional_text(entry["modified"]), str(entry["name"]))) [-1] for group in sorted(GROUPS)]


async def discover_cnes_files_from_client(ftp: Any, competence: str | None = None) -> list[dict[str, Any]]:
    """Discover files from an initialized PySUS FTP client (offline-testable)."""

    datasets = await ftp.datasets()
    cnes = next((dataset for dataset in datasets if getattr(dataset, "name", "") == "CNES"), None)
    if cnes is None:
        raise SnapshotValidationError("dataset CNES não encontrado no FTP DATASUS")
    periods = await cnes.content
    files: list[Any] = []
    for period in periods:
        files.extend(await period.files)
    target = _competence(competence) if competence is not None else latest_common_competence(files)
    return select_cnes_files(files, target)


def _configure_pysus_cache(private_root: Path) -> None:
    cache_path = (private_root / "pysus-cache").resolve()
    cache_path.mkdir(parents=True, exist_ok=True)
    os.environ["PYSUS_CACHEPATH"] = str(cache_path)


class MirrorLocalFile:
    """Local DBC wrapper backed by PySUS ExtensionFactory."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)

    async def load(self) -> Any:
        from pysus.api.extensions import ExtensionFactory

        local = await ExtensionFactory.instantiate(self.path)
        return await local.load()


class MirrorRemoteFile:
    """Remote S3/HTTP DBC artifact compatible with _download_selected_files."""

    def __init__(self, url: str, timeout: int = 60) -> None:
        self.url = url
        self.timeout = timeout

    async def download(self, output: Path) -> MirrorLocalFile:
        destination = Path(output)
        await asyncio.to_thread(_http_download_file, self.url, destination, self.timeout)
        return MirrorLocalFile(destination)


def _xml_child_text(element: ET.Element, tag_name: str) -> str:
    for child in element:
        if child.tag.rsplit("}", 1)[-1] == tag_name:
            return (child.text or "").strip()
    return ""


def parse_s3_list_xml(xml_text: str, base_url: str) -> tuple[list[dict[str, Any]], str | None]:
    """Parse an S3 ListObjectsV2 XML response into normalized CNES entry dicts."""

    root = ET.fromstring(xml_text)
    normalized_base = base_url.rstrip("/")
    entries: list[dict[str, Any]] = []
    for child in root:
        if child.tag.rsplit("}", 1)[-1] != "Contents":
            continue
        key = _xml_child_text(child, "Key")
        if not key or key.endswith("/"):
            continue
        name = key.rsplit("/", 1)[-1]
        size_text = _xml_child_text(child, "Size")
        size = int(size_text) if size_text.isdigit() else None
        modified = _xml_child_text(child, "LastModified")
        etag = _xml_child_text(child, "ETag").strip('"').strip("'")
        url = f"{normalized_base}/{urllib.parse.quote(key.lstrip('/'), safe='/')}"
        entries.append(
            {
                "key": key,
                "name": name,
                "size": size,
                "modified": modified,
                "etag": etag,
                "url": url,
            }
        )
    is_truncated = _xml_child_text(root, "IsTruncated").lower() == "true"
    next_token = _xml_child_text(root, "NextContinuationToken") or None
    return entries, (next_token if is_truncated else None)


def _http_get_bytes(url: str, timeout: int = 30) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": HTTP_USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


def _http_download_file(url: str, destination: Path, timeout: int = 60) -> None:
    destination.parent.mkdir(parents=True, exist_ok=True)
    request = urllib.request.Request(url, headers={"User-Agent": HTTP_USER_AGENT})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response, destination.open("wb") as handle:
            shutil.copyfileobj(response, handle)
    except BaseException:
        destination.unlink(missing_ok=True)
        raise


def discover_cnes_files_from_mirror(
    competence: str | None = None,
    base_url: str | None = None,
    fetcher: Callable[[str], bytes] | None = None,
) -> list[dict[str, Any]]:
    """List CNES ST/PF files from the official S3/HTTP mirror with pagination."""

    mirror_base = (base_url or DEFAULT_MIRROR_BASE_URL).rstrip("/")
    fetch = fetcher or _http_get_bytes
    files: list[dict[str, Any]] = []
    for prefix in S3_MIRROR_PREFIXES:
        token: str | None = None
        while True:
            params: dict[str, str] = {"list-type": "2", "prefix": prefix}
            if token:
                params["continuation-token"] = token
            list_url = f"{mirror_base}/?{urllib.parse.urlencode(params)}"
            xml_bytes = fetch(list_url)
            entries, token = parse_s3_list_xml(xml_bytes.decode("utf-8"), mirror_base)
            for entry in entries:
                metadata = _filename_metadata(entry)
                metadata["etag"] = entry.get("etag", "")
                metadata["url"] = entry["url"]
                metadata["source_origin"] = "DATASUS_S3_MIRROR"
                metadata["raw"] = MirrorRemoteFile(entry["url"])
                files.append(metadata)
            if not token:
                break
    target = _competence(competence) if competence is not None else latest_common_competence(files)
    return select_cnes_files(files, target)


async def discover_cnes_files_from_ftp(competence: str | None = None, private_root: Path = DEFAULT_PRIVATE_ROOT) -> list[dict[str, Any]]:
    """List CNES files on DATASUS FTP without relying on PySUS catalog freshness."""

    _configure_pysus_cache(private_root)
    try:
        from pysus.api.ftp.client import FTP
    except ImportError as error:
        raise RuntimeError("PySUS 2.11.2 não está instalado; instale workers/cnes-sync/requirements.txt") from error
    ftp = FTP(timeout=DEFAULT_FTP_TIMEOUT_SECONDS)
    await ftp.connect()
    try:
        return await discover_cnes_files_from_client(ftp, competence)
    finally:
        close = getattr(ftp, "close", None)
        if close is not None:
            result = close()
            if hasattr(result, "__await__"):
                await result


async def discover_cnes_files(
    competence: str | None = None,
    private_root: Path = DEFAULT_PRIVATE_ROOT,
) -> tuple[list[dict[str, Any]], str]:
    """Discover CNES ST/PF files from DATASUS FTP, falling back to the S3 mirror."""

    try:
        selected = await discover_cnes_files_from_ftp(competence, private_root)
        return selected, "DATASUS_FTP"
    except Exception as ftp_err:
        try:
            selected = await asyncio.to_thread(discover_cnes_files_from_mirror, competence)
            return selected, "DATASUS_S3_MIRROR"
        except SnapshotValidationError as mirror_err:
            if competence is not None:
                raise
            raise RuntimeError(f"Falha no FTP DATASUS ({ftp_err}) e no espelho S3 ({mirror_err})") from mirror_err
        except Exception as mirror_err:
            raise RuntimeError(f"Falha no FTP DATASUS ({ftp_err}) e no espelho S3 ({mirror_err})") from mirror_err


def _records(table: Any) -> list[dict[str, Any]]:
    if hasattr(table, "to_dicts"):
        return [dict(row) for row in table.to_dicts()]
    if hasattr(table, "to_dict"):
        try:
            return list(table.to_dict("records"))
        except TypeError:
            candidate = table.to_dict()
            if isinstance(candidate, list):
                return candidate
    if isinstance(table, list):
        return [dict(row) for row in table]
    raise SnapshotValidationError("PySUS não retornou uma tabela conversível em registros")


def _file_digest(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def _selected_competence(selected: Sequence[Mapping[str, Any]]) -> str:
    if not selected:
        raise SnapshotValidationError("nenhum arquivo CNES selecionado")
    try:
        return _competence(f"{int(selected[0]['year']):04d}{int(selected[0]['month']):02d}")
    except (KeyError, TypeError, ValueError) as error:
        raise SnapshotValidationError("metadado FTP sem competência válida") from error


def _check_result(selected: Sequence[Mapping[str, Any]], source: str | None = None) -> dict[str, Any]:
    resolved_source = source or _optional_text(selected[0].get("source_origin") if selected else "") or "DATASUS_FTP"
    files: list[dict[str, Any]] = []
    for item in selected:
        entry: dict[str, Any] = {
            "name": str(item["name"]),
            "group": _optional_text(item.get("group")).upper(),
            "state": _optional_text(item.get("state")).upper(),
            "year": int(item["year"]),
            "month": int(item["month"]),
            "size": item.get("size"),
            "modified": _optional_text(item.get("modified")),
        }
        etag = _optional_text(item.get("etag"))
        if etag:
            entry["etag"] = etag
        files.append(entry)
    return {
        "status": "available",
        "competence": _selected_competence(selected),
        "source": resolved_source,
        "files": files,
    }


def _normalize_modified(value: Any) -> str:
    text = _optional_text(value)
    if not text:
        return ""
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", text):
        return text
    if re.fullmatch(r"\d{14}", text):
        parsed = datetime.strptime(text, "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
        return parsed.strftime("%Y-%m-%dT%H:%M:%SZ")
    candidate = f"{text[:-1]}+00:00" if text.endswith("Z") else text
    try:
        parsed = datetime.fromisoformat(candidate)
    except ValueError:
        return text
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    else:
        parsed = parsed.astimezone(timezone.utc)
    return parsed.strftime("%Y-%m-%dT%H:%M:%SZ")


def _metadata_matches_existing(existing: Mapping[str, Any] | None, selected: Sequence[Mapping[str, Any]]) -> bool:
    """Avoid downloads only when filename, size, remote modification and ETag match."""

    if not existing:
        return False
    stored_groups = existing.get("groups", {})
    for item in selected:
        group = _optional_text(item.get("group")).upper()
        stored = stored_groups.get(group, {})
        size = item.get("size")
        modified = _normalize_modified(item.get("modified"))
        stored_modified = _normalize_modified(stored.get("modified"))
        if size is None or not modified:
            return False
        if str(stored.get("filename")) != str(item.get("name")) or stored.get("size") != size or stored_modified != modified:
            return False
        stored_etag = _optional_text(stored.get("etag"))
        item_etag = _optional_text(item.get("etag"))
        if stored_etag and item_etag and stored_etag != item_etag:
            return False
    return True


async def _download_selected_files(selected: Sequence[Mapping[str, Any]], private_root: Path) -> tuple[dict[str, list[dict[str, Any]]], list[dict[str, Any]]]:
    """Download the exact remote objects discovered from FTP or mirror, hash, then retain raw DBC."""

    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    staging_dir = private_root / "staging" / run_id
    rows_by_group: dict[str, list[dict[str, Any]]] = {}
    sources: list[dict[str, Any]] = []
    competence = _selected_competence(selected)
    try:
        for selected_file in selected:
            group = _optional_text(selected_file.get("group")).upper()
            remote = selected_file.get("raw")
            if remote is None or not hasattr(remote, "download"):
                raise SnapshotValidationError(f"objeto remoto inválido para {group}")
            filename = _as_text(selected_file.get("name"), "nome do arquivo")
            staging_dir.mkdir(parents=True, exist_ok=True)
            staging_path = staging_dir / filename
            local = await remote.download(output=staging_path)
            local_path = Path(getattr(local, "path", staging_path))
            if not local_path.is_file():
                raise SnapshotValidationError(f"download não materializou {filename}")
            table = await local.load()
            digest = _file_digest(local_path)
            raw_path = private_root / "raw" / competence / group / digest / filename
            if raw_path.exists():
                if _file_digest(raw_path) != digest:
                    raise SnapshotValidationError(f"artefato bruto imutável diverge: {raw_path}")
                local_path.unlink(missing_ok=True)
            else:
                raw_path.parent.mkdir(parents=True, exist_ok=True)
                os.replace(local_path, raw_path)
            rows_by_group[group] = _records(table)
            source_entry: dict[str, Any] = {
                "group": group,
                "filename": filename,
                "sha256": digest,
                "size": raw_path.stat().st_size,
                "modified": _optional_text(selected_file.get("modified")),
            }
            etag = _optional_text(selected_file.get("etag"))
            if etag:
                source_entry["etag"] = etag
            sources.append(source_entry)
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)
    return rows_by_group, sources


async def _reuse_or_download_selected(
    selected: Sequence[Mapping[str, Any]],
    private_root: Path,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    target = _selected_competence(selected)
    existing = _read_manifest(private_root).get("competencies", {}).get(target)
    if _metadata_matches_existing(existing, selected):
        snapshot_path = Path(existing["snapshot_path"])
        if snapshot_path.is_file():
            snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
            sources = [{"group": group, **details} for group, details in existing["groups"].items()]
            return snapshot, sources
    rows, sources = await _download_selected_files(selected, private_root)
    try:
        return normalize_tables(rows["ST"], rows["PF"], target), sources
    except SnapshotValidationError as error:
        raise _PostAcquisitionValidationError(str(error)) from error


def parse_ftp_dir_line(line: str) -> dict[str, Any] | None:
    """Parse a DATASUS FTP `/cnes` directory line for BASE_DE_DADOS_CNES_AAAAMM.ZIP."""

    text = str(line or "").strip()
    if not text:
        return None
    # Windows/IIS style: 12-18-26  09:31AM            751666022 BASE_DE_DADOS_CNES_202611.ZIP
    win_match = re.match(
        r"^(?P<month>\d{2})-(?P<day>\d{2})-(?P<year>\d{2})\s+(?P<hour>\d{2}):(?P<minute>\d{2})(?P<ampm>AM|PM)\s+(?P<size>\d+)\s+(?P<name>.+)$",
        text,
        re.IGNORECASE,
    )
    if win_match:
        name = win_match.group("name").strip()
        comp_match = re.fullmatch(r"BASE_DE_DADOS_CNES_(\d{6})\.ZIP", name, re.IGNORECASE)
        if not comp_match:
            return None
        comp = _competence(comp_match.group(1))
        hour = int(win_match.group("hour"))
        ampm = win_match.group("ampm").upper()
        if ampm == "PM" and hour != 12:
            hour += 12
        elif ampm == "AM" and hour == 12:
            hour = 0
        modified = f"{2000 + int(win_match.group('year')):04d}-{int(win_match.group('month')):02d}-{int(win_match.group('day')):02d} {hour:02d}:{int(win_match.group('minute')):02d}:00"
        return {
            "competence": comp,
            "name": name,
            "group": FULL_ZIP_GROUP,
            "state": SCOPE_UF,
            "year": int(comp[:4]),
            "month": int(comp[4:]),
            "size": int(win_match.group("size")),
            "modified": modified,
            "source_origin": "DATASUS_CNES_FULL_ZIP",
        }
    # POSIX ls -l fallback
    posix_match = re.match(
        r"^\S+\s+\d+\s+\S+\s+\S+\s+(?P<size>\d+)\s+(?P<m1>\S+\s+\d+\s+\S+)\s+(?P<name>.+)$",
        text,
    )
    if posix_match:
        name = posix_match.group("name").strip()
        comp_match = re.fullmatch(r"BASE_DE_DADOS_CNES_(\d{6})\.ZIP", name, re.IGNORECASE)
        if not comp_match:
            return None
        comp = _competence(comp_match.group(1))
        return {
            "competence": comp,
            "name": name,
            "group": FULL_ZIP_GROUP,
            "state": SCOPE_UF,
            "year": int(comp[:4]),
            "month": int(comp[4:]),
            "size": int(posix_match.group("size")),
            "modified": posix_match.group("m1").strip(),
            "source_origin": "DATASUS_CNES_FULL_ZIP",
        }
    return None


def select_full_zip_entry(entries: Iterable[Mapping[str, Any]], competence: str | None = None) -> dict[str, Any]:
    """Select the requested or latest BASE_DE_DADOS_CNES_AAAAMM.ZIP entry."""

    candidates: list[dict[str, Any]] = []
    target = _competence(competence) if competence is not None else None
    for entry in entries:
        comp = _optional_text(entry.get("competence"))
        if not re.fullmatch(r"\d{6}", comp):
            continue
        if target is not None and comp != target:
            continue
        candidates.append(dict(entry))
    if not candidates:
        label = f" para {target}" if target else ""
        raise SnapshotValidationError(f"FTP /cnes sem BASE_DE_DADOS_CNES_AAAAMM.ZIP{label}")
    return max(candidates, key=lambda item: (item["competence"], _optional_text(item.get("modified")), str(item.get("name", ""))))


def discover_cnes_full_zip_from_ftp(competence: str | None = None) -> dict[str, Any]:
    """Discover BASE_DE_DADOS_CNES_AAAAMM.ZIP on ftp.datasus.gov.br/cnes without downloading."""

    ftp = ftplib.FTP(DEFAULT_CNES_FTP_HOST, timeout=DEFAULT_FTP_TIMEOUT_SECONDS)
    try:
        ftp.login()
        ftp.cwd(DEFAULT_CNES_FTP_DIR)
        lines: list[str] = []
        ftp.dir(lines.append)
        entries = [parsed for line in lines if (parsed := parse_ftp_dir_line(line)) is not None]
        return select_full_zip_entry(entries, competence)
    finally:
        try:
            ftp.quit()
        except Exception:
            ftp.close()


def _download_full_zip_from_ftp(filename: str, destination: Path) -> None:
    """Stream-download BASE_DE_DADOS_CNES_AAAAMM.ZIP from FTP /cnes to a temporary file."""

    destination.parent.mkdir(parents=True, exist_ok=True)
    ftp = ftplib.FTP(DEFAULT_CNES_FTP_HOST, timeout=max(DEFAULT_FTP_TIMEOUT_SECONDS, 60))
    try:
        ftp.login()
        ftp.cwd(DEFAULT_CNES_FTP_DIR)
        with destination.open("wb") as handle:
            ftp.retrbinary(f"RETR {filename}", handle.write, blocksize=262144)
    except BaseException:
        destination.unlink(missing_ok=True)
        raise
    finally:
        try:
            ftp.quit()
        except Exception:
            ftp.close()


def _zip_member_name(zf: zipfile.ZipFile, prefix: str, competence: str) -> str | None:
    expected = f"{prefix}{competence}.csv".lower()
    for name in zf.namelist():
        if name.rsplit("/", 1)[-1].lower() == expected:
            return name
    return None


def _parse_csv_line(raw: bytes) -> list[str]:
    return next(csv.reader([raw.decode("latin1", errors="replace")], delimiter=";"))


def _read_zip_dict(zf: zipfile.ZipFile, prefix: str, competence: str, key_cols: Sequence[str], val_col: str) -> dict[tuple[str, ...], str]:
    member = _zip_member_name(zf, prefix, competence)
    if not member:
        return {}
    result: dict[tuple[str, ...], str] = {}
    with zf.open(member) as handle:
        header_raw = handle.readline()
        if not header_raw:
            return {}
        header = [col.strip().strip('"') for col in _parse_csv_line(header_raw)]
        try:
            key_indices = [header.index(col) for col in key_cols]
            val_idx = header.index(val_col)
        except ValueError:
            return {}
        for raw in handle:
            if not raw.strip():
                continue
            row = _parse_csv_line(raw)
            if max(*key_indices, val_idx) >= len(row):
                continue
            key = tuple(row[idx].strip() for idx in key_indices)
            result[key] = row[val_idx].strip()
    return result


def _int_or_zero(value: Any) -> int:
    text = _optional_text(value)
    if not text:
        return 0
    try:
        return int(float(text.replace(",", ".")))
    except ValueError:
        return 0


def normalize_full_zip(zip_path: Path | str, competence: str) -> dict[str, Any]:
    """Stream-extract and normalize Bacabal (210120) full CNES tables from BASE_DE_DADOS_CNES_AAAAMM.ZIP."""

    expected_competence = _competence(competence)
    target_path = Path(zip_path)
    if not target_path.is_file():
        raise SnapshotValidationError(f"ZIP CNES não encontrado: {target_path}")

    with zipfile.ZipFile(target_path, "r") as zf:
        estab_member = _zip_member_name(zf, "tbEstabelecimento", expected_competence)
        ch_member = _zip_member_name(zf, "tbCargaHorariaSus", expected_competence)
        prof_member = _zip_member_name(zf, "tbDadosProfissionalSus", expected_competence)
        if not estab_member or not ch_member or not prof_member:
            raise SnapshotValidationError(f"ZIP CNES incompleto para {expected_competence}: tabelas obrigatórias ausentes")

        dict_tipo_unid = _read_zip_dict(zf, "tbTipoUnidade", expected_competence, ("CO_TIPO_UNIDADE",), "DS_TIPO_UNIDADE")
        dict_cbo = _read_zip_dict(zf, "tbAtividadeProfissional", expected_competence, ("CO_CBO",), "DS_ATIVIDADE_PROFISSIONAL")
        dict_mod_vinc = _read_zip_dict(zf, "tbModVinculo", expected_competence, ("CD_VINCULACAO",), "DS_VINCULACAO")
        dict_tp_vinc = _read_zip_dict(zf, "tbTpModVinculo", expected_competence, ("CD_VINCULACAO", "TP_VINCULO"), "DS_VINCULO")
        dict_sub_vinc = _read_zip_dict(zf, "tbSubTpModVinculo", expected_competence, ("CD_VINCULACAO", "TP_VINCULO", "TP_SUBVINCULO"), "DS_SUBVINCULO")
        dict_hab = _read_zip_dict(zf, "tbSubGruposHabilitacao", expected_competence, ("CO_CODIGO_GRUPO",), "NO_DESCRICAO_GRUPO")
        dict_serv = _read_zip_dict(zf, "tbServicoEspecializado", expected_competence, ("CO_SERVICO_ESPECIALIZADO",), "DS_SERVICO_ESPECIALIZADO")
        dict_class_serv = _read_zip_dict(zf, "tbClassificacaoServico", expected_competence, ("CO_SERVICO_ESPECIALIZADO", "CO_CLASSIFICACAO_SERVICO"), "DS_CLASSIFICACAO_SERVICO")
        dict_leito = _read_zip_dict(zf, "tbLeito", expected_competence, ("CO_LEITO",), "DS_LEITO")
        dict_equip = _read_zip_dict(zf, "tbEquipamento", expected_competence, ("CO_EQUIPAMENTO",), "DS_EQUIPAMENTO")

        establishments: dict[str, dict[str, Any]] = {}
        unit_to_cnes: dict[str, str] = {}
        scope_bytes = SCOPE_IBGE.encode("ascii")

        with zf.open(estab_member) as handle:
            header = [col.strip().strip('"') for col in _parse_csv_line(handle.readline())]
            idx = {name: i for i, name in enumerate(header)}
            dt_col = next((c for c in header if "DT_ATUALIZACAO" in c and "ORIGEM" not in c), "")
            if "CO_UNIDADE" not in idx or "CO_CNES" not in idx:
                raise SnapshotValidationError("tbEstabelecimento sem CO_UNIDADE/CO_CNES")
            for raw in handle:
                if scope_bytes not in raw:
                    continue
                row = _parse_csv_line(raw)
                def col(name: str) -> str:
                    i = idx.get(name)
                    return row[i].strip() if i is not None and i < len(row) else ""

                co_unidade = col("CO_UNIDADE")
                mun_gestor = col("CO_MUNICIPIO_GESTOR")[:6]
                municipality = co_unidade[:6] if len(co_unidade) >= 6 and co_unidade[:6].isdigit() else mun_gestor
                if municipality != SCOPE_IBGE:
                    continue
                if col("CO_MOTIVO_DESAB"):
                    continue
                cnes = _as_text(col("CO_CNES"), "CO_CNES", width=7)
                tp_unid = col("TP_UNIDADE") or col("CO_TIPO_UNIDADE")
                tp_unid_desc = dict_tipo_unid.get((tp_unid,), "")
                tp_gestao = col("TP_GESTAO")
                gestao_desc = {"E": "ESTADUAL", "D": "DUPLA", "M": "MUNICIPAL"}.get(tp_gestao.upper(), tp_gestao)
                est_obj: dict[str, Any] = {
                    "cnes": cnes,
                    "municipality_ibge": SCOPE_IBGE,
                    "name": col("NO_FANTASIA") or col("NO_RAZAO_SOCIAL"),
                    "razao_social": col("NO_RAZAO_SOCIAL"),
                    "unit_type_code": tp_unid,
                    "unit_type_desc": f"{tp_unid} - {tp_unid_desc}" if tp_unid and tp_unid_desc else tp_unid_desc,
                    "management_code": tp_gestao,
                    "management_desc": gestao_desc,
                    "address": col("NO_LOGRADOURO"),
                    "number": col("NU_ENDERECO"),
                    "neighborhood": col("NO_BAIRRO"),
                    "cep": col("CO_CEP"),
                    "phone": col("NU_TELEFONE"),
                    "updated_at": col(dt_col) if dt_col else "",
                    "habilitacoes": [],
                    "servicos": [],
                    "leitos": [],
                    "equipamentos": [],
                    "source_row_hash": _sha256({"co_unidade": co_unidade, "cnes": cnes, "name": col("NO_FANTASIA"), "tp_unid": tp_unid, "tp_gestao": tp_gestao}),
                }
                establishments[cnes] = est_obj
                unit_to_cnes[co_unidade] = cnes

        if not establishments:
            raise SnapshotValidationError("ZIP CNES não contém estabelecimentos ativos de Bacabal (210120)")

        raw_links: list[dict[str, Any]] = []
        prof_ids: set[str] = set()
        prefix_quoted = f'"{SCOPE_IBGE}'.encode("ascii")
        prefix_plain = SCOPE_IBGE.encode("ascii")

        with zf.open(ch_member) as handle:
            header = [col.strip().strip('"') for col in _parse_csv_line(handle.readline())]
            idx = {name: i for i, name in enumerate(header)}
            dt_col = next((c for c in header if "DT_ATUALIZACAO" in c and "ORIGEM" not in c), "")
            for req_col in ("CO_UNIDADE", "CO_PROFISSIONAL_SUS", "CO_CBO"):
                if req_col not in idx:
                    raise SnapshotValidationError(f"tbCargaHorariaSus sem coluna {req_col}")
            for raw in handle:
                if not (raw.startswith(prefix_quoted) or raw.startswith(prefix_plain)):
                    continue
                row = _parse_csv_line(raw)
                def col(name: str) -> str:
                    i = idx.get(name)
                    return row[i].strip() if i is not None and i < len(row) else ""

                co_unidade = col("CO_UNIDADE")
                cnes = unit_to_cnes.get(co_unidade)
                if not cnes:
                    continue
                prof_id = col("CO_PROFISSIONAL_SUS")
                if not prof_id:
                    continue
                prof_ids.add(prof_id)
                raw_links.append({
                    "cnes": cnes,
                    "prof_id": prof_id,
                    "cbo": col("CO_CBO"),
                    "sus_flag": col("TP_SUS_NAO_SUS").upper(),
                    "ind_vinculacao": col("IND_VINCULACAO"),
                    "ambulatory_hours": _int_or_zero(col("QT_CARGA_HORARIA_AMBULATORIAL")),
                    "hospital_hours": _int_or_zero(col("QT_CARGA_HOR_HOSP_SUS")),
                    "other_hours": _int_or_zero(col("QT_CARGA_HORARIA_OUTROS")),
                    "dt_atribuicao": col(dt_col) if dt_col else "",
                })

        # Stream tbDadosProfissionalSus extracting ONLY CO_PROFISSIONAL_SUS, NO_PROFISSIONAL, CO_CNS (never CO_CPF!)
        prof_details: dict[str, tuple[str, str]] = {}
        with zf.open(prof_member) as handle:
            header = [col.strip().strip('"') for col in _parse_csv_line(handle.readline())]
            idx = {name: i for i, name in enumerate(header)}
            i_id, i_name, i_cns = idx["CO_PROFISSIONAL_SUS"], idx["NO_PROFISSIONAL"], idx["CO_CNS"]
            for raw in handle:
                semi = raw.find(b";")
                if semi <= 0:
                    continue
                token = raw[:semi].strip().strip(b'"').decode("latin1", errors="replace")
                if token not in prof_ids:
                    continue
                row = _parse_csv_line(raw)
                if max(i_id, i_name, i_cns) < len(row):
                    prof_details[token] = (row[i_name].strip(), row[i_cns].strip())
                    if len(prof_details) >= len(prof_ids):
                        break

        quarantine: list[dict[str, Any]] = []
        professionals: dict[str, dict[str, Any]] = {}
        links: dict[str, dict[str, Any]] = {}

        for index, item in enumerate(raw_links):
            try:
                name, raw_cns = prof_details.get(item["prof_id"], ("", ""))
                cns = _as_text(raw_cns, "CO_CNS", width=15)
                if cns in {"0" * 15, "9" * 15}:
                    raise SnapshotValidationError("CO_CNS ausente ou marcador inválido")
                cbo = _as_text(item["cbo"], "CO_CBO", width=6)
                ind = re.sub(r"\D", "", item["ind_vinculacao"]).zfill(6) if item["ind_vinculacao"] else ""
                rel_code = ind[:2] if len(ind) >= 2 else ""
                emp_code = ind[2:4] if len(ind) >= 4 else ""
                sub_code = ind[4:6] if len(ind) >= 6 else ""
                vinculacao_desc = dict_mod_vinc.get((rel_code,), "")
                tipo_vinc_desc = dict_tp_vinc.get((rel_code, emp_code), "")
                subtipo_desc = dict_sub_vinc.get((rel_code, emp_code, sub_code), "")
                cbo_desc = dict_cbo.get((cbo,), "")
                sus_flag = item["sus_flag"]
                atendimento_sus = "SIM" if sus_flag == "S" else ("NÃO" if sus_flag == "N" else "")
                link_identity = _sha256([item["cnes"], cns, cbo, rel_code, emp_code, sub_code, sus_flag])
                business_key = _sha256([expected_competence, link_identity])
                prior_prof = professionals.get(cns)
                if prior_prof and name and prior_prof["name"] and prior_prof["name"] != name:
                    raise SnapshotValidationError("nomes divergentes para o mesmo CNS")
                link_obj: dict[str, Any] = {
                    "business_key": business_key,
                    "link_identity": link_identity,
                    "cnes": item["cnes"],
                    "cns": cns,
                    "cbo": cbo,
                    "ocupacao": f"{cbo} - {cbo_desc}" if cbo_desc else "",
                    "relationship_code": rel_code,
                    "employment_code": emp_code,
                    "sub_employment_code": sub_code,
                    "contract_flags": [sus_flag],
                    "vinculacao": vinculacao_desc,
                    "tipo_vinculo": tipo_vinc_desc,
                    "subtipo": subtipo_desc,
                    "atendimento_sus": atendimento_sus,
                    "dt_atribuicao": item["dt_atribuicao"],
                    "vinculo_fonte": "CNES_OFICIAL" if tipo_vinc_desc or vinculacao_desc else "",
                    "ambulatory_hours": item["ambulatory_hours"],
                    "hospital_hours": item["hospital_hours"],
                    "other_hours": item["other_hours"],
                    "source_row_hash": _sha256([item["cnes"], cns, cbo, ind, sus_flag, item["ambulatory_hours"], item["hospital_hours"], item["other_hours"]]),
                }
                prior_link = links.get(business_key)
                if prior_link and any(prior_link[f] != link_obj[f] for f in ("ambulatory_hours", "hospital_hours", "other_hours")):
                    raise SnapshotValidationError("vínculo duplicado com carga horária divergente")
                links[business_key] = link_obj
                professionals[cns] = {"cns": cns, "name": name or (prior_prof or {}).get("name", "")}
            except SnapshotValidationError as error:
                quarantine.append({"dataset": "FULL_ZIP_CH", "row": index, "reason": str(error), "row_hash": _sha256(item)})

        if not links:
            raise SnapshotValidationError("ZIP CNES não contém vínculos profissionais ativos de Bacabal (210120)")

        # Related tables (habilitações, serviços, leitos, equipamentos)
        has_hab = False
        hab_member = _zip_member_name(zf, "rlEstabSipac", expected_competence)
        if hab_member:
            has_hab = True
            with zf.open(hab_member) as handle:
                header = [col.strip().strip('"') for col in _parse_csv_line(handle.readline())]
                idx = {name: i for i, name in enumerate(header)}
                for raw in handle:
                    if not (raw.startswith(prefix_quoted) or raw.startswith(prefix_plain)):
                        continue
                    row = _parse_csv_line(raw)
                    def col(name: str) -> str:
                        i = idx.get(name)
                        return row[i].strip() if i is not None and i < len(row) else ""
                    cnes = unit_to_cnes.get(col("CO_UNIDADE"))
                    if not cnes:
                        continue
                    cod = col("COD_SUB_GRUPO_HABILITACAO")
                    establishments[cnes]["habilitacoes"].append({
                        "codigo": cod,
                        "descricao": dict_hab.get((cod,), ""),
                        "competenciaInicio": col("CMTP_INICIO"),
                        "competenciaFim": col("CMTP_FIM"),
                        "leitos": _int_or_zero(col("NU_LEITOS")),
                        "portaria": col("NO_PORTARIA"),
                        "dataPortaria": col("DT_PORTARIA"),
                        "tipo": col("TP_HABILITACAO"),
                    })

        has_serv = False
        serv_member = _zip_member_name(zf, "rlEstabServClass", expected_competence)
        if serv_member:
            has_serv = True
            with zf.open(serv_member) as handle:
                header = [col.strip().strip('"') for col in _parse_csv_line(handle.readline())]
                idx = {name: i for i, name in enumerate(header)}
                for raw in handle:
                    if not (raw.startswith(prefix_quoted) or raw.startswith(prefix_plain)):
                        continue
                    row = _parse_csv_line(raw)
                    def col(name: str) -> str:
                        i = idx.get(name)
                        return row[i].strip() if i is not None and i < len(row) else ""
                    cnes = unit_to_cnes.get(col("CO_UNIDADE"))
                    if not cnes:
                        continue
                    cod_s = col("CO_SERVICO")
                    cod_c = col("CO_CLASSIFICACAO")
                    establishments[cnes]["servicos"].append({
                        "codigoServico": cod_s,
                        "descricaoServico": dict_serv.get((cod_s,), ""),
                        "codigoClassificacao": cod_c,
                        "descricaoClassificacao": dict_class_serv.get((cod_s, cod_c), ""),
                        "ambulatorialSus": col("CO_AMBULATORIAL_SUS") == "1",
                        "hospitalarSus": col("CO_HOSPITALAR_SUS") == "1",
                    })

        has_beds = False
        leito_member = _zip_member_name(zf, "rlEstabComplementar", expected_competence)
        if leito_member:
            has_beds = True
            with zf.open(leito_member) as handle:
                header = [col.strip().strip('"') for col in _parse_csv_line(handle.readline())]
                idx = {name: i for i, name in enumerate(header)}
                for raw in handle:
                    if not (raw.startswith(prefix_quoted) or raw.startswith(prefix_plain)):
                        continue
                    row = _parse_csv_line(raw)
                    def col(name: str) -> str:
                        i = idx.get(name)
                        return row[i].strip() if i is not None and i < len(row) else ""
                    cnes = unit_to_cnes.get(col("CO_UNIDADE"))
                    if not cnes:
                        continue
                    cod_l = col("CO_LEITO")
                    establishments[cnes]["leitos"].append({
                        "codigo": cod_l,
                        "descricao": dict_leito.get((cod_l,), ""),
                        "tipo": col("CO_TIPO_LEITO"),
                        "existentes": _int_or_zero(col("QT_EXIST")),
                        "contratados": _int_or_zero(col("QT_CONTR")),
                        "sus": _int_or_zero(col("QT_SUS")),
                    })

        has_equip = False
        equip_member = _zip_member_name(zf, "rlEstabEquipamento", expected_competence)
        if equip_member:
            has_equip = True
            with zf.open(equip_member) as handle:
                header = [col.strip().strip('"') for col in _parse_csv_line(handle.readline())]
                idx = {name: i for i, name in enumerate(header)}
                for raw in handle:
                    if not (raw.startswith(prefix_quoted) or raw.startswith(prefix_plain)):
                        continue
                    row = _parse_csv_line(raw)
                    def col(name: str) -> str:
                        i = idx.get(name)
                        return row[i].strip() if i is not None and i < len(row) else ""
                    cnes = unit_to_cnes.get(col("CO_UNIDADE"))
                    if not cnes:
                        continue
                    cod_e = col("CO_EQUIPAMENTO")
                    establishments[cnes]["equipamentos"].append({
                        "codigo": cod_e,
                        "descricao": dict_equip.get((cod_e,), ""),
                        "tipo": col("CO_TIPO_EQUIPAMENTO"),
                        "existentes": _int_or_zero(col("QT_EXISTENTE")),
                        "emUso": _int_or_zero(col("QT_USO")),
                        "sus": _int_or_zero(col("QT_SUS")),
                    })

        for est in establishments.values():
            est["habilitacoes"].sort(key=lambda x: (x["codigo"], x["competenciaInicio"], x["portaria"]))
            est["servicos"].sort(key=lambda x: (x["codigoServico"], x["codigoClassificacao"]))
            est["leitos"].sort(key=lambda x: (x["codigo"], x["tipo"]))
            est["equipamentos"].sort(key=lambda x: (x["codigo"], x["tipo"]))

    return {
        "schema_version": SCHEMA_VERSION,
        "scope": {"municipality_ibge": SCOPE_IBGE, "uf": SCOPE_UF},
        "competence": expected_competence,
        "establishments": [establishments[key] for key in sorted(establishments)],
        "professionals": [professionals[key] for key in sorted(professionals)],
        "professional_links": [links[key] for key in sorted(links)],
        "quarantine": quarantine,
        "coverage": {
            "st": True,
            "pf": True,
            "services": has_serv,
            "habilitations": has_hab,
            "beds": has_beds,
            "equipment": has_equip,
        },
        "counts": {
            "establishments": len(establishments),
            "professionals": len(professionals),
            "professional_links": len(links),
            "quarantined": len(quarantine),
        },
    }


def _encrypted_manifest_matches_full_zip(zip_entry: Mapping[str, Any], encrypted_manifest_path: Path | None = None) -> dict[str, Any] | None:
    """Return existing encrypted manifest record if Full-ZIP competence and metadata are already published."""

    manifest_path = encrypted_manifest_path or DEFAULT_ENCRYPTED_MANIFEST
    if not manifest_path.is_file():
        return None
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if manifest.get("schema_version") != SCHEMA_VERSION or manifest.get("scope", {}).get("municipality_ibge") != SCOPE_IBGE:
        return None
    comp = _optional_text(zip_entry.get("competence"))
    entry = (manifest.get("competencies") or {}).get(comp)
    if not isinstance(entry, Mapping) or entry.get("status") != "published":
        return None
    coverage = entry.get("coverage") or {}
    if not (coverage.get("st") and coverage.get("pf") and coverage.get("habilitations")):
        return None
    stored_meta = (entry.get("source_meta") or {}).get(FULL_ZIP_GROUP)
    if not isinstance(stored_meta, Mapping):
        return None
    if str(stored_meta.get("filename")) != str(zip_entry.get("name")):
        return None
    if zip_entry.get("size") is None or stored_meta.get("size") != zip_entry.get("size"):
        return None
    if _normalize_modified(stored_meta.get("modified")) != _normalize_modified(zip_entry.get("modified")):
        return None
    return dict(entry)


def _fetch_or_reuse_from_full_zip(competence: str | None, private_root: Path) -> tuple[dict[str, Any] | None, list[dict[str, Any]], dict[str, Any] | None]:
    """Discover and stream-extract BASE_DE_DADOS_CNES_AAAAMM.ZIP, reusing cached or encrypted snapshots when unchanged."""

    zip_entry = discover_cnes_full_zip_from_ftp(competence)
    target = zip_entry["competence"]

    # 1. Check local private manifest first
    existing = _read_manifest(private_root).get("competencies", {}).get(target)
    if existing and (existing.get("coverage") or {}).get("habilitations") and _metadata_matches_existing(existing, [zip_entry]):
        snapshot_path = Path(existing["snapshot_path"])
        if snapshot_path.is_file():
            snapshot = json.loads(snapshot_path.read_text(encoding="utf-8"))
            sources = [{"group": group, **details} for group, details in existing["groups"].items()]
            return snapshot, sources, None

    # 2. Stateless CI skip check against versioned encrypted manifest
    enc_match = _encrypted_manifest_matches_full_zip(zip_entry)
    if enc_match is not None:
        return None, [], {
            "status": "unchanged",
            "competence": target,
            "revision": enc_match.get("revision", 1),
            "source": enc_match.get("source", "DATASUS_CNES_FULL_ZIP"),
            "skipped_via": "encrypted_manifest",
        }

    # 3. Download ZIP to temporary staging, hash, stream-extract, and always discard raw ZIP
    run_id = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    staging_dir = private_root / "staging" / f"fullzip-{run_id}"
    zip_path = staging_dir / str(zip_entry["name"])
    try:
        _download_full_zip_from_ftp(str(zip_entry["name"]), zip_path)
        digest = _file_digest(zip_path)
        file_size = zip_path.stat().st_size
        try:
            snapshot = normalize_full_zip(zip_path, target)
        except SnapshotValidationError as error:
            raise _PostAcquisitionValidationError(str(error)) from error
        sources = [{
            "group": FULL_ZIP_GROUP,
            "filename": str(zip_entry["name"]),
            "sha256": digest,
            "size": file_size,
            "modified": _optional_text(zip_entry.get("modified")),
        }]
        return snapshot, sources, None
    finally:
        shutil.rmtree(staging_dir, ignore_errors=True)


async def _fetch_or_reuse_from_ftp(competence: str | None, private_root: Path) -> tuple[Any, ...]:
    try:
        snapshot, sources, skip_result = await asyncio.to_thread(_fetch_or_reuse_from_full_zip, competence, private_root)
        if skip_result is not None:
            return None, [], "DATASUS_CNES_FULL_ZIP", skip_result
        return snapshot, sources, "DATASUS_CNES_FULL_ZIP"
    except _PostAcquisitionValidationError:
        raise
    except Exception:
        pass

    _configure_pysus_cache(private_root)
    try:
        from pysus.api.ftp.client import FTP
    except ImportError as error:
        raise RuntimeError("PySUS 2.11.2 não está instalado; instale workers/cnes-sync/requirements.txt") from error
    ftp = FTP(timeout=DEFAULT_FTP_TIMEOUT_SECONDS)
    await ftp.connect()
    try:
        selected = await discover_cnes_files_from_client(ftp, competence)
        return await _reuse_or_download_selected(selected, private_root)
    finally:
        close = getattr(ftp, "close", None)
        if close is not None:
            result = close()
            if hasattr(result, "__await__"):
                await result


async def _fetch_or_reuse_from_source(
    competence: str | None,
    private_root: Path,
) -> tuple[dict[str, Any] | None, list[dict[str, Any]], str, dict[str, Any] | None]:
    try:
        ftp_result = await _fetch_or_reuse_from_ftp(competence, private_root)
        if len(ftp_result) == 4:
            return ftp_result[0], ftp_result[1], ftp_result[2], ftp_result[3]
        if len(ftp_result) == 3:
            return ftp_result[0], ftp_result[1], ftp_result[2], None
        return ftp_result[0], ftp_result[1], "DATASUS_FTP", None
    except _PostAcquisitionValidationError:
        raise
    except Exception as ftp_err:
        try:
            selected = await asyncio.to_thread(discover_cnes_files_from_mirror, competence)
        except SnapshotValidationError as mirror_err:
            if competence is not None:
                raise
            raise RuntimeError(f"Falha no FTP DATASUS ({ftp_err}) e no espelho S3 ({mirror_err})") from mirror_err
        except Exception as mirror_err:
            raise RuntimeError(f"Falha no FTP DATASUS ({ftp_err}) e no espelho S3 ({mirror_err})") from mirror_err
        try:
            snapshot, sources = await _reuse_or_download_selected(selected, private_root)
        except _PostAcquisitionValidationError:
            raise
        except SnapshotValidationError:
            raise
        except Exception as mirror_err:
            raise RuntimeError(f"Falha no FTP DATASUS ({ftp_err}) e no download do espelho S3 ({mirror_err})") from mirror_err
        return snapshot, sources, "DATASUS_S3_MIRROR", None


def sync_competence(competence: str | None, private_root: Path, public_root: Path | None) -> dict[str, Any]:
    snapshot, sources, source_origin, skip_result = asyncio.run(_fetch_or_reuse_from_source(competence, private_root))
    if skip_result is not None:
        return skip_result
    assert snapshot is not None
    result = publish_snapshot(snapshot, sources, private_root, public_root, source=source_origin)
    return {**result, "competence": snapshot["competence"], "source": source_origin}


def _month_range(start: str, end: str) -> list[str]:
    start, end = _competence(start), _competence(end)
    if start > end:
        raise SnapshotValidationError("intervalo de backfill inválido")
    year, month = int(start[:4]), int(start[4:])
    result: list[str] = []
    while f"{year:04d}{month:02d}" <= end:
        result.append(f"{year:04d}{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return result


def _parse_args(argv: Sequence[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Sincroniza snapshots CNES ST/PF de Bacabal-MA (210120).")
    parser.add_argument("--private-root", type=Path, default=DEFAULT_PRIVATE_ROOT)
    parser.add_argument("--public-root", type=Path, default=DEFAULT_PUBLIC_ROOT)
    commands = parser.add_subparsers(dest="command", required=True)
    check = commands.add_parser("check", help="descobre ST/PF no FTP/espelho sem publicar")
    check.add_argument("competence", nargs="?", help="AAAAMM; omita para a última competência completa")
    sync = commands.add_parser("sync", help="baixa, valida e publica uma competência")
    sync.add_argument("competence", nargs="?", help="AAAAMM; omita para a última competência completa")
    backfill = commands.add_parser("backfill", help="sincroniza uma faixa inclusiva de competências")
    backfill.add_argument("start")
    backfill.add_argument("end")
    commands.add_parser("rebuild-public", help="regera snapshots públicos a partir do manifesto privado, sem rede")
    return parser.parse_args(argv)


def main(argv: Sequence[str] | None = None) -> int:
    args = _parse_args(argv)
    try:
        if args.command == "check":
            selected, source_origin = asyncio.run(discover_cnes_files(args.competence, args.private_root))
            result: Any = _check_result(selected, source=source_origin)
        elif args.command == "sync":
            result = sync_competence(args.competence, args.private_root, args.public_root)
        elif args.command == "rebuild-public":
            result = {"status": "rebuilt", "competencies": rebuild_public_from_private(args.private_root, args.public_root)}
        else:
            result = [{"competence": competence, **sync_competence(competence, args.private_root, args.public_root)} for competence in _month_range(args.start, args.end)]
    except (RuntimeError, SnapshotValidationError) as error:
        print(json.dumps({"status": "failed", "error": str(error)}, ensure_ascii=False), file=sys.stderr)
        return 2
    print(json.dumps(result, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
