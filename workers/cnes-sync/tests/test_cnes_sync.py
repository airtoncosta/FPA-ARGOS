import asyncio
import json
import sys
import tempfile
import unittest
import zipfile
from unittest import mock
from pathlib import Path


WORKER_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(WORKER_ROOT))

from cnes_sync import (  # noqa: E402
    DEFAULT_FTP_TIMEOUT_SECONDS,
    DEFAULT_MIRROR_BASE_URL,
    MirrorLocalFile,
    MirrorRemoteFile,
    SnapshotValidationError,
    _download_selected_files,
    _check_result,
    _metadata_matches_existing,
    _parse_args,
    _records,
    discover_cnes_files,
    discover_cnes_files_from_client,
    discover_cnes_files_from_mirror,
    latest_common_competence,
    normalize_tables,
    parse_s3_list_xml,
    publish_snapshot,
    rebuild_public_from_private,
    select_cnes_files,
    sync_competence,
)


COMPETENCE = "202608"


def establishment(cnes="0123456", municipality="210120"):
    return {
        "CO_UNIDADE": f"{municipality}{cnes}",
        "CO_CNES": cnes,
        "NO_FANTASIA": "UNIDADE TESTE",
        "COMPETENCIA": COMPETENCE,
    }


def professional(
    cns="700000000000001",
    cbo="223505",
    relationship="01",
    municipality="210120",
):
    return {
        "CO_UNIDADE": f"{municipality}0123456",
        "NU_CNS": cns,
        "CO_CBO": cbo,
        "CO_VINCULACAO": relationship,
        "CO_VINCULO": "02",
        "CO_SUB_VINCULO": "03",
        "QT_CARGA_HORARIA_AMBULATORIAL": "20",
        "QT_CARGA_HOR_HOSP_SUS": "0",
        "QT_CARGA_HORARIA_OUTROS": "0",
        "COMPETENCIA": COMPETENCE,
    }


class NormalizeTablesTests(unittest.TestCase):
    def test_accepts_seven_digit_st_municipality_and_official_pf_link_fields(self):
        st = {"CODUFMUN": "2101200", "CNES": "0123456", "NOME_FANTASIA": "UNIDADE FTP", "COMPETEN": COMPETENCE}
        pf = {"CODUFMUN": "210120", "CNES": "0123456", "CNS_PROF": "700000000000001", "CBO": "223505", "COMPETEN": COMPETENCE, "VINCULAC": "010203", "VINCUL_C": "1", "VINCUL_A": "0", "VINCUL_N": "0", "NOMEPROF": "ANA TESTE", "HORA_AMB": "20", "HORAHOSP": "0", "HORAOUTR": "0"}
        other_link = dict(pf, VINCULAC="090203")

        snapshot = normalize_tables([st], [pf, other_link], COMPETENCE)

        self.assertEqual(snapshot["counts"]["establishments"], 1)
        self.assertEqual(snapshot["counts"]["professional_links"], 2)
        self.assertEqual(snapshot["professionals"][0]["name"], "ANA TESTE")
        self.assertEqual({link["relationship_code"] for link in snapshot["professional_links"]}, {"010203", "090203"})

    def test_placeholder_cns_is_quarantined(self):
        invalid_professional = professional(cns="999999999999999")
        snapshot = normalize_tables([establishment()], [professional(), invalid_professional], COMPETENCE)
        self.assertEqual(len(snapshot["quarantine"]), 1)
        self.assertEqual(snapshot["counts"]["professional_links"], 1)

    def test_conflicting_duplicate_link_is_quarantined(self):
        conflicting = professional()
        conflicting["QT_CARGA_HORARIA_AMBULATORIAL"] = "40"
        snapshot = normalize_tables([establishment()], [professional(), conflicting], COMPETENCE)
        self.assertEqual(len(snapshot["quarantine"]), 1)

    def test_missing_competence_column_aborts_batch(self):
        without_competence = professional()
        del without_competence["COMPETENCIA"]
        with self.assertRaisesRegex(SnapshotValidationError, "COMPETENCIA"):
            normalize_tables([establishment()], [without_competence], COMPETENCE)

    def test_blank_municipality_is_quarantined(self):
        unidentified = professional()
        unidentified["CO_UNIDADE"] = ""
        snapshot = normalize_tables([establishment()], [professional(), unidentified], COMPETENCE)
        self.assertEqual(len(snapshot["quarantine"]), 1)

    def test_accepts_dissemination_st_pf_column_names(self):
        snapshot = normalize_tables(
            [{"CODUFMUN": "210120", "CNES": "0123456", "NOME_FANTASIA": "UNIDADE FTP", "COMPETEN": COMPETENCE}],
            [{"CODUFMUN": "210120", "CNES": "0123456", "CNS_PROF": "700000000000001", "CBO": "223505", "COMPETEN": COMPETENCE, "HORA_AMB": "20", "HORAHOSP": "0", "HORAOUTR": "0"}],
            COMPETENCE,
        )

        self.assertEqual(snapshot["establishments"][0]["cnes"], "0123456")
        self.assertEqual(snapshot["professional_links"][0]["cns"], "700000000000001")
        self.assertEqual(snapshot["professional_links"][0]["ambulatory_hours"], 20)

    def test_keeps_only_bacabal_and_preserves_leading_zeroes(self):
        snapshot = normalize_tables(
            [establishment(), establishment(cnes="7654321", municipality="210121")],
            [professional(), professional(cns="700000000000002", municipality="210121")],
            COMPETENCE,
        )

        self.assertEqual([row["cnes"] for row in snapshot["establishments"]], ["0123456"])
        self.assertEqual([row["cns"] for row in snapshot["professional_links"]], ["700000000000001"])
        self.assertEqual(snapshot["professional_links"][0]["cbo"], "223505")

    def test_keeps_two_distinct_relationships_for_the_same_cns_and_cbo(self):
        snapshot = normalize_tables(
            [establishment()],
            [professional(relationship="01"), professional(relationship="99")],
            COMPETENCE,
        )

        links = snapshot["professional_links"]
        self.assertEqual(len(links), 2)
        self.assertNotEqual(links[0]["business_key"], links[1]["business_key"])
        self.assertNotEqual(links[0]["link_identity"], links[1]["link_identity"])

    def test_link_identity_remains_stable_across_competencies(self):
        previous_st, previous_pf = establishment(), professional()
        previous_st["COMPETENCIA"] = previous_pf["COMPETENCIA"] = "202607"
        previous = normalize_tables([previous_st], [previous_pf], "202607")
        current = normalize_tables([establishment()], [professional()], COMPETENCE)
        self.assertEqual(previous["professional_links"][0]["link_identity"], current["professional_links"][0]["link_identity"])
        self.assertNotEqual(previous["professional_links"][0]["business_key"], current["professional_links"][0]["business_key"])

    def test_rejects_missing_required_layout_column(self):
        invalid_professional = professional()
        del invalid_professional["CO_CBO"]

        with self.assertRaisesRegex(SnapshotValidationError, "CO_CBO"):
            normalize_tables([establishment()], [invalid_professional], COMPETENCE)

    def test_rejects_row_without_cns_and_does_not_invent_an_identifier(self):
        invalid_professional = professional()
        del invalid_professional["NU_CNS"]

        with self.assertRaisesRegex(SnapshotValidationError, "NU_CNS"):
            normalize_tables([establishment()], [invalid_professional], COMPETENCE)

    def test_rejects_divergent_row_competence(self):
        out_of_period = professional()
        out_of_period["COMPETENCIA"] = "202607"

        with self.assertRaisesRegex(SnapshotValidationError, "competência"):
            normalize_tables([establishment()], [out_of_period], COMPETENCE)


class PublicationTests(unittest.TestCase):
    def setUp(self):
        self.snapshot = normalize_tables([establishment()], [professional()], COMPETENCE)
        self.source_files = [
            {"group": "ST", "filename": "STMA2608.dbc", "sha256": "a" * 64},
            {"group": "PF", "filename": "PFMA2608.dbc", "sha256": "b" * 64},
        ]

    def test_repeat_with_same_source_hashes_is_idempotent(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            first = publish_snapshot(self.snapshot, self.source_files, root)
            second = publish_snapshot(self.snapshot, self.source_files, root)

            self.assertEqual(first["status"], "published")
            self.assertEqual(second["status"], "unchanged")
            self.assertEqual(first["snapshot_path"], second["snapshot_path"])

    def test_rebuild_public_discards_unverified_portaria_134_enrichment(self):
        with tempfile.TemporaryDirectory() as private_directory, tempfile.TemporaryDirectory() as public_directory:
            private_root = Path(private_directory)
            public_root = Path(public_directory)
            publish_snapshot(self.snapshot, self.source_files, private_root, public_root)
            manifest_path = public_root / "manifest.json"
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            prior_path = public_root / manifest["competencies"][COMPETENCE]["snapshot"]["path"]
            contaminated = json.loads(prior_path.read_text(encoding="utf-8"))
            contaminated["estabelecimentos"][0]["profissionais"][0]["portaria134"] = "SOBREPOSICAO (Art. 2 - 70h)"
            prior_path.write_text(json.dumps(contaminated), encoding="utf-8")
            import hashlib
            manifest["competencies"][COMPETENCE]["snapshot"]["sha256"] = hashlib.sha256(prior_path.read_bytes()).hexdigest()
            manifest_path.write_text(json.dumps(manifest), encoding="utf-8")

            repaired = rebuild_public_from_private(private_root, public_root)

            current = json.loads(manifest_path.read_text(encoding="utf-8"))
            clean_path = public_root / current["competencies"][COMPETENCE]["snapshot"]["path"]
            clean = json.loads(clean_path.read_text(encoding="utf-8"))
            self.assertEqual(repaired, [COMPETENCE])
            self.assertNotEqual(clean_path, prior_path)
            self.assertNotIn("portaria134", clean["estabelecimentos"][0]["profissionais"][0])
            self.assertTrue(prior_path.exists())

    def test_republication_keeps_prior_snapshot_and_advances_revision(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            first = publish_snapshot(self.snapshot, self.source_files, root)
            revised_sources = [
                {"group": "ST", "filename": "STMA2608.dbc", "sha256": "c" * 64},
                {"group": "PF", "filename": "PFMA2608.dbc", "sha256": "b" * 64},
            ]
            second = publish_snapshot(self.snapshot, revised_sources, root)

            self.assertEqual(second["status"], "republished")
            self.assertGreater(second["revision"], first["revision"])
            self.assertTrue(Path(first["snapshot_path"]).is_file())
            self.assertTrue(Path(second["snapshot_path"]).is_file())
            manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["competencies"][COMPETENCE]["revision"], second["revision"])

    def test_quarantined_snapshot_cannot_replace_the_manifest(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            published = publish_snapshot(self.snapshot, self.source_files, root)
            quarantined = dict(self.snapshot)
            quarantined["quarantine"] = [{"reason": "missing_cns", "raw": {"CO_CBO": "223505"}}]

            with self.assertRaisesRegex(SnapshotValidationError, "quarentena"):
                publish_snapshot(quarantined, self.source_files, root)

            manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["competencies"][COMPETENCE]["snapshot_path"], published["snapshot_path"])

    def test_public_manifest_is_ui_shaped_and_has_a_verifiable_snapshot_entry(self):
        with tempfile.TemporaryDirectory() as private_directory, tempfile.TemporaryDirectory() as public_directory:
            publish_snapshot(self.snapshot, self.source_files, Path(private_directory), Path(public_directory))

            manifest = json.loads((Path(public_directory) / "manifest.json").read_text(encoding="utf-8"))
            entry = manifest["competencies"][COMPETENCE]
            payload = json.loads((Path(public_directory) / entry["snapshot"]["path"]).read_text(encoding="utf-8"))
            self.assertEqual(entry["status"], "published")
            self.assertEqual(len(entry["snapshot"]["sha256"]), 64)
            self.assertEqual(payload["competencia"], COMPETENCE)
            self.assertEqual(payload["codigoIbge"], "210120")
            self.assertEqual(payload["estabelecimentos"][0]["profissionais"][0]["cns"], "700000000000001")

    def test_public_failure_does_not_mark_private_manifest_and_a_retry_recovers(self):
        with tempfile.TemporaryDirectory() as private_directory, tempfile.TemporaryDirectory() as public_directory:
            private_root = Path(private_directory)
            public_root = Path(public_directory)
            with mock.patch("cnes_sync._publish_public_snapshot", side_effect=OSError("disk full")):
                with self.assertRaisesRegex(OSError, "disk full"):
                    publish_snapshot(self.snapshot, self.source_files, private_root, public_root)
            self.assertFalse((private_root / "manifest.json").exists())

            result = publish_snapshot(self.snapshot, self.source_files, private_root, public_root)
            self.assertEqual(result["status"], "published")
            self.assertTrue((private_root / "manifest.json").exists())

    def test_public_snapshot_embeds_versioned_historic_cnes_aliases(self):
        with tempfile.TemporaryDirectory() as private_directory, tempfile.TemporaryDirectory() as public_directory:
            public_root = Path(public_directory)
            (public_root / "cnes_aliases_210120.json").write_text(
                json.dumps({"municipio_ibge": "210120", "aliases": {"0123456": ["0765432"]}}),
                encoding="utf-8",
            )
            publish_snapshot(self.snapshot, self.source_files, Path(private_directory), public_root)

            manifest = json.loads((public_root / "manifest.json").read_text(encoding="utf-8"))
            payload = json.loads((public_root / manifest["competencies"][COMPETENCE]["snapshot"]["path"]).read_text(encoding="utf-8"))
            self.assertEqual(payload["estabelecimentos"][0]["aliases"], ["0765432"])

    def test_public_snapshot_without_overlay_has_no_aliases(self):
        with tempfile.TemporaryDirectory() as private_directory, tempfile.TemporaryDirectory() as public_directory:
            public_root = Path(public_directory)
            publish_snapshot(self.snapshot, self.source_files, Path(private_directory), public_root)

            manifest = json.loads((public_root / "manifest.json").read_text(encoding="utf-8"))
            payload = json.loads((public_root / manifest["competencies"][COMPETENCE]["snapshot"]["path"]).read_text(encoding="utf-8"))
            self.assertNotIn("aliases", payload["estabelecimentos"][0])

    def test_backfill_of_an_older_competence_does_not_move_active_pointer_backwards(self):
        old_establishment = establishment()
        old_professional = professional()
        old_establishment["COMPETENCIA"] = "202607"
        old_professional["COMPETENCIA"] = "202607"
        old_snapshot = normalize_tables([old_establishment], [old_professional], "202607")
        with tempfile.TemporaryDirectory() as private_directory, tempfile.TemporaryDirectory() as public_directory:
            publish_snapshot(self.snapshot, self.source_files, Path(private_directory), Path(public_directory))
            publish_snapshot(old_snapshot, self.source_files, Path(private_directory), Path(public_directory))
            private_manifest = json.loads((Path(private_directory) / "manifest.json").read_text(encoding="utf-8"))
            public_manifest = json.loads((Path(public_directory) / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(private_manifest["active_competence"], COMPETENCE)
            self.assertEqual(public_manifest["active_competence"], COMPETENCE)


class DiscoveryTests(unittest.TestCase):
    def test_check_result_is_json_serializable_without_remote_objects(self):
        result = _check_result([{"name": "PFMA2608.dbc", "group": "PF", "state": "MA", "year": 2026, "month": 8, "size": 10, "modified": "2026-09-01", "raw": object()}])
        self.assertEqual(result["competence"], COMPETENCE)
        self.assertEqual(result["files"][0]["group"], "PF")
        self.assertNotIn("raw", result["files"][0])
        json.dumps(result)

    def test_cli_default_roots_are_anchored_at_the_repository(self):
        args = _parse_args(["check", "202608"])
        self.assertTrue(args.private_root.is_absolute())
        self.assertTrue(args.public_root.is_absolute())
        self.assertEqual(args.private_root.parts[-2:], ("data", "cnes"))

    def test_reuses_a_snapshot_only_when_each_remote_metadata_value_matches(self):
        existing = {
            "groups": {
                "ST": {"filename": "STMA2608.dbc", "size": 10, "modified": "2026-09-01"},
                "PF": {"filename": "PFMA2608.dbc", "size": 20, "modified": "2026-09-01"},
            }
        }
        selected = [
            {"name": "STMA2608.dbc", "group": "ST", "size": 10, "modified": "2026-09-01"},
            {"name": "PFMA2608.dbc", "group": "PF", "size": 20, "modified": "2026-09-01"},
        ]
        self.assertTrue(_metadata_matches_existing(existing, selected))
        selected[1]["modified"] = ""
        self.assertFalse(_metadata_matches_existing(existing, selected))

    def test_accepts_polars_style_loaded_table(self):
        class PolarsLikeTable:
            def to_dicts(self):
                return [{"CODUFMUN": "210120"}]

        self.assertEqual(_records(PolarsLikeTable()), [{"CODUFMUN": "210120"}])

    def test_downloads_the_discovered_remote_file_and_keeps_hashed_raw_dbc(self):
        class LocalFile:
            def __init__(self, path, rows):
                self.path = path
                self.rows = rows

            async def load(self):
                return self.rows

        class RemoteFile:
            def __init__(self, rows):
                self.rows = rows
                self.downloaded = False

            async def download(self, output):
                self.downloaded = True
                output.parent.mkdir(parents=True, exist_ok=True)
                output.write_bytes(b"fake DBC bytes")
                return LocalFile(output, self.rows)

        st_remote = RemoteFile([establishment()])
        pf_remote = RemoteFile([professional()])
        selected = [
            {"name": "STMA2608.dbc", "group": "ST", "year": 2026, "month": 8, "modified": "2026-09-01", "raw": st_remote},
            {"name": "PFMA2608.dbc", "group": "PF", "year": 2026, "month": 8, "modified": "2026-09-01", "raw": pf_remote},
        ]
        with tempfile.TemporaryDirectory() as directory:
            rows, sources = asyncio.run(_download_selected_files(selected, Path(directory)))
            self.assertTrue(st_remote.downloaded)
            self.assertTrue(pf_remote.downloaded)
            self.assertEqual(rows["PF"][0]["NU_CNS"], "700000000000001")
            self.assertTrue((Path(directory) / "raw" / COMPETENCE / "ST" / sources[0]["sha256"] / "STMA2608.dbc").is_file())

    def test_discovers_through_async_dataset_content_and_group_files(self):
        class FakeGroup:
            @property
            def files(self):
                async def result():
                    return [
                        {"name": "STMA2608.dbc", "group": "ST", "state": "MA", "year": 2026, "month": 8},
                        {"name": "PFMA2608.dbc", "group": "PF", "state": "MA", "year": 2026, "month": 8},
                    ]
                return result()

        class FakeDataset:
            name = "CNES"

            @property
            def content(self):
                async def result():
                    return [FakeGroup()]
                return result()

        class FakeFtp:
            async def datasets(self):
                return [FakeDataset()]

        selected = asyncio.run(discover_cnes_files_from_client(FakeFtp()))
        self.assertEqual([item["name"] for item in selected], ["PFMA2608.dbc", "STMA2608.dbc"])

    def test_finds_the_latest_competence_with_both_st_and_pf(self):
        files = [
            {"name": "STMA2607.dbc", "group": "ST", "state": "MA", "year": 2026, "month": 7},
            {"name": "PFMA2607.dbc", "group": "PF", "state": "MA", "year": 2026, "month": 7},
            {"name": "STMA2608.dbc", "group": "ST", "state": "MA", "year": 2026, "month": 8},
        ]
        self.assertEqual(latest_common_competence(files), "202607")
    def test_selects_st_and_pf_for_ma_and_the_requested_competence(self):
        files = [
            {"name": "STMA2608.dbc", "group": "ST", "state": "MA", "year": 2026, "month": 8, "size": 10},
            {"name": "PFMA2608.dbc", "group": "PF", "state": "MA", "year": 2026, "month": 8, "size": 20},
            {"name": "EQMA2608.dbc", "group": "EQ", "state": "MA", "year": 2026, "month": 8, "size": 30},
            {"name": "STMA2607.dbc", "group": "ST", "state": "MA", "year": 2026, "month": 7, "size": 40},
            {"name": "PFPI2608.dbc", "group": "PF", "state": "PI", "year": 2026, "month": 8, "size": 50},
        ]

        selected = select_cnes_files(files, COMPETENCE)

        self.assertEqual([item["name"] for item in selected], ["PFMA2608.dbc", "STMA2608.dbc"])

    def test_requires_both_st_and_pf(self):
        with self.assertRaisesRegex(SnapshotValidationError, "PF"):
            select_cnes_files(
                [{"name": "STMA2608.dbc", "group": "ST", "state": "MA", "year": 2026, "month": 8}],
                COMPETENCE,
            )


class MirrorFallbackTests(unittest.TestCase):
    def test_defaults_have_expected_timeout_and_mirror_url(self):
        self.assertEqual(DEFAULT_FTP_TIMEOUT_SECONDS, 15)
        self.assertEqual(DEFAULT_MIRROR_BASE_URL, "https://datasus-ftp-mirror.nyc3.cdn.digitaloceanspaces.com")

    def test_parses_s3_xml_listing_with_continuation_token(self):
        xml_page = """<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
          <IsTruncated>true</IsTruncated>
          <NextContinuationToken>tok-2</NextContinuationToken>
          <Contents>
            <Key>CNES/200508_/Dados/ST/STMA2610.dbc</Key>
            <LastModified>2026-11-18T06:03:30.781Z</LastModified>
            <ETag>"463ba92fe71fefc2592402beddcbe916"</ETag>
            <Size>347590</Size>
          </Contents>
        </ListBucketResult>"""
        entries, next_token = parse_s3_list_xml(xml_page, "https://mirror.example")
        self.assertEqual(next_token, "tok-2")
        self.assertEqual(len(entries), 1)
        self.assertEqual(entries[0]["name"], "STMA2610.dbc")
        self.assertEqual(entries[0]["etag"], "463ba92fe71fefc2592402beddcbe916")
        self.assertEqual(entries[0]["size"], 347590)
        self.assertEqual(entries[0]["url"], "https://mirror.example/CNES/200508_/Dados/ST/STMA2610.dbc")

    def test_discovers_latest_competence_across_paginated_s3_prefixes(self):
        pages = {
            "CNES/200508_/Dados/ST/": """<?xml version="1.0" encoding="UTF-8"?>
            <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
              <IsTruncated>true</IsTruncated>
              <NextContinuationToken>p2</NextContinuationToken>
              <Contents><Key>CNES/200508_/Dados/ST/STMA2609.dbc</Key><LastModified>2026-10-16T06:15:42.654Z</LastModified><ETag>"aaa"</ETag><Size>100</Size></Contents>
            </ListBucketResult>""",
            "CNES/200508_/Dados/ST/|p2": """<?xml version="1.0" encoding="UTF-8"?>
            <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
              <IsTruncated>false</IsTruncated>
              <Contents><Key>CNES/200508_/Dados/ST/STMA2610.dbc</Key><LastModified>2026-11-18T06:03:30.781Z</LastModified><ETag>"bbb"</ETag><Size>200</Size></Contents>
            </ListBucketResult>""",
            "CNES/200508_/Dados/PF/": """<?xml version="1.0" encoding="UTF-8"?>
            <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
              <IsTruncated>false</IsTruncated>
              <Contents><Key>CNES/200508_/Dados/PF/PFMA2609.dbc</Key><LastModified>2026-10-16T06:07:55.199Z</LastModified><ETag>"ccc"</ETag><Size>300</Size></Contents>
              <Contents><Key>CNES/200508_/Dados/PF/PFMA2610.dbc</Key><LastModified>2026-11-18T06:02:31.391Z</LastModified><ETag>"ddd"</ETag><Size>400</Size></Contents>
            </ListBucketResult>""",
        }

        def fake_fetch(url):
            from urllib.parse import parse_qs, urlparse
            qs = parse_qs(urlparse(url).query)
            prefix = qs.get("prefix", [""])[0]
            token = qs.get("continuation-token", [""])[0]
            key = f"{prefix}|{token}" if token else prefix
            return pages[key].encode("utf-8")

        selected = discover_cnes_files_from_mirror(base_url="https://mirror.example", fetcher=fake_fetch)
        self.assertEqual([item["name"] for item in selected], ["PFMA2610.dbc", "STMA2610.dbc"])
        self.assertEqual(selected[0]["source_origin"], "DATASUS_S3_MIRROR")
        self.assertIsInstance(selected[0]["raw"], MirrorRemoteFile)

    def test_falls_back_to_mirror_when_ftp_times_out_and_preserves_manifest_if_both_fail(self):
        mirror_items = [
            {"name": "PFMA2610.dbc", "group": "PF", "state": "MA", "year": 2026, "month": 10, "size": 20, "modified": "2026-11-18T06:02:31Z"},
            {"name": "STMA2610.dbc", "group": "ST", "state": "MA", "year": 2026, "month": 10, "size": 10, "modified": "2026-11-18T06:03:30Z"},
        ]
        with mock.patch("cnes_sync.discover_cnes_files_from_ftp", side_effect=TimeoutError("WinError 10060")):
            with mock.patch("cnes_sync.discover_cnes_files_from_mirror", return_value=mirror_items):
                selected, origin = asyncio.run(discover_cnes_files())
                self.assertEqual(origin, "DATASUS_S3_MIRROR")
                self.assertEqual([i["name"] for i in selected], ["PFMA2610.dbc", "STMA2610.dbc"])

            with mock.patch("cnes_sync.discover_cnes_files_from_mirror", side_effect=RuntimeError("mirror down")):
                with self.assertRaisesRegex(RuntimeError, "FTP.*espelho"):
                    asyncio.run(discover_cnes_files())

    def test_metadata_matches_existing_detects_etag_change_and_normalizes_iso_utc(self):
        existing = {
            "groups": {
                "ST": {"filename": "STMA2610.dbc", "size": 10, "modified": "2026-11-18T06:03:30.781Z", "etag": "aaa"},
                "PF": {"filename": "PFMA2610.dbc", "size": 20, "modified": "2026-11-18T06:02:31.391Z", "etag": "bbb"},
            }
        }
        selected = [
            {"name": "STMA2610.dbc", "group": "ST", "size": 10, "modified": "2026-11-18 06:03:30", "etag": "aaa"},
            {"name": "PFMA2610.dbc", "group": "PF", "size": 20, "modified": "2026-11-18T06:02:31+00:00", "etag": "bbb"},
        ]
        self.assertTrue(_metadata_matches_existing(existing, selected))
        selected[0]["etag"] = "changed"
        self.assertFalse(_metadata_matches_existing(existing, selected))

    def test_download_selected_files_preserves_etag_and_cleans_staging(self):
        class LocalFile:
            def __init__(self, path, rows):
                self.path = path
                self.rows = rows

            async def load(self):
                return self.rows

        class RemoteFile:
            def __init__(self, rows):
                self.rows = rows

            async def download(self, output):
                output.parent.mkdir(parents=True, exist_ok=True)
                output.write_bytes(b"fake DBC bytes")
                return LocalFile(output, self.rows)

        selected = [
            {"name": "STMA2608.dbc", "group": "ST", "year": 2026, "month": 8, "modified": "2026-11-18T06:03:30Z", "etag": "etag-st", "raw": RemoteFile([establishment()])},
            {"name": "PFMA2608.dbc", "group": "PF", "year": 2026, "month": 8, "modified": "2026-11-18T06:02:31Z", "etag": "etag-pf", "raw": RemoteFile([professional()])},
        ]
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            _, sources = asyncio.run(_download_selected_files(selected, root))
            self.assertEqual(sources[0]["etag"], "etag-st")
            self.assertEqual(sources[1]["etag"], "etag-pf")
            self.assertEqual(list((root / "staging").iterdir()), [])

    def test_mirror_local_file_loads_via_extension_factory(self):
        fake_local = mock.MagicMock()
        fake_local.load = mock.AsyncMock(return_value=[{"CODUFMUN": "210120"}])
        with mock.patch("pysus.api.extensions.ExtensionFactory.instantiate", new=mock.AsyncMock(return_value=fake_local)) as inst:
            local = MirrorLocalFile(Path("C:/tmp/STMA2610.dbc"))
            loaded = asyncio.run(local.load())
            inst.assert_awaited_once_with(Path("C:/tmp/STMA2610.dbc"))
            self.assertEqual(loaded, [{"CODUFMUN": "210120"}])

    def test_sync_competence_falls_back_to_mirror_and_records_source_in_manifests(self):
        class FakeLocal:
            def __init__(self, path, rows):
                self.path = path
                self.rows = rows

            async def load(self):
                return self.rows

        class FakeMirrorRemote(MirrorRemoteFile):
            def __init__(self, url, rows):
                super().__init__(url)
                self.rows = rows

            async def download(self, output):
                output.parent.mkdir(parents=True, exist_ok=True)
                output.write_bytes(f"dbc:{self.url}".encode("utf-8"))
                return FakeLocal(output, self.rows)

        pf_bytes = b"dbc:https://mirror.example/PFMA2608.dbc"
        st_bytes = b"dbc:https://mirror.example/STMA2608.dbc"
        mirror_selected = [
            {
                "name": "PFMA2608.dbc",
                "group": "PF",
                "state": "MA",
                "year": 2026,
                "month": 8,
                "size": len(pf_bytes),
                "modified": "2026-11-18T06:02:31Z",
                "etag": "etag-pf",
                "source_origin": "DATASUS_S3_MIRROR",
                "raw": FakeMirrorRemote("https://mirror.example/PFMA2608.dbc", [professional()]),
            },
            {
                "name": "STMA2608.dbc",
                "group": "ST",
                "state": "MA",
                "year": 2026,
                "month": 8,
                "size": len(st_bytes),
                "modified": "2026-11-18T06:03:30Z",
                "etag": "etag-st",
                "source_origin": "DATASUS_S3_MIRROR",
                "raw": FakeMirrorRemote("https://mirror.example/STMA2608.dbc", [establishment()]),
            },
        ]

        with tempfile.TemporaryDirectory() as private_dir, tempfile.TemporaryDirectory() as public_dir:
            private_root = Path(private_dir)
            public_root = Path(public_dir)
            with mock.patch("cnes_sync._fetch_or_reuse_from_ftp", side_effect=TimeoutError("WinError 10060")):
                with mock.patch("cnes_sync.discover_cnes_files_from_mirror", return_value=mirror_selected):
                    result = sync_competence(None, private_root, public_root)
                    self.assertEqual(result["status"], "published")
                    self.assertEqual(result["competence"], COMPETENCE)
                    self.assertEqual(result["source"], "DATASUS_S3_MIRROR")

                    private_manifest = json.loads((private_root / "manifest.json").read_text(encoding="utf-8"))
                    public_manifest = json.loads((public_root / "manifest.json").read_text(encoding="utf-8"))
                    self.assertEqual(private_manifest["competencies"][COMPETENCE]["source"], "DATASUS_S3_MIRROR")
                    self.assertEqual(public_manifest["competencies"][COMPETENCE]["source"], "DATASUS_S3_MIRROR")
                    self.assertEqual(private_manifest["competencies"][COMPETENCE]["groups"]["ST"]["etag"], "etag-st")

                    # Subsequent sync with identical metadata reuses cached snapshot without downloading again
                    mirror_selected[0]["raw"] = mock.MagicMock(download=mock.AsyncMock(side_effect=AssertionError("should not download")))
                    mirror_selected[1]["raw"] = mock.MagicMock(download=mock.AsyncMock(side_effect=AssertionError("should not download")))
                    second = sync_competence(None, private_root, public_root)
                    self.assertEqual(second["status"], "unchanged")
                    self.assertEqual(second["competence"], COMPETENCE)
                    self.assertEqual(second["source"], "DATASUS_S3_MIRROR")


class FullZipIngestionTests(unittest.TestCase):
    def _build_synthetic_full_zip(self, zip_path: Path, comp: str = "202611") -> Path:
        csv_files = {
            f"tbTipoUnidade{comp}.csv": (
                '"CO_TIPO_UNIDADE";"DS_TIPO_UNIDADE"\n'
                '"02";"CENTRO DE SAUDE/UNIDADE BASICA"\n'
            ),
            f"tbAtividadeProfissional{comp}.csv": (
                '"CO_CBO";"DS_ATIVIDADE_PROFISSIONAL";"TP_CLASSIFICACAO_PROFISSIONAL";"TP_CBO_SAUDE";"ST_CBO_REGULAMENTADO";"NO_ANO_CMPT"\n'
                '"223505";"ENFERMEIRO";"01";"S";"S";"2026"\n'
            ),
            f"tbModVinculo{comp}.csv": (
                '"CD_VINCULACAO";"DS_VINCULACAO"\n'
                '"01";"VINCULO EMPREGATICIO"\n'
            ),
            f"tbTpModVinculo{comp}.csv": (
                '"CD_VINCULACAO";"TP_VINCULO";"DS_VINCULO"\n'
                '"01";"01";"ESTATUTARIO EFETIVO"\n'
            ),
            f"tbSubTpModVinculo{comp}.csv": (
                '"CD_VINCULACAO";"TP_VINCULO";"TP_SUBVINCULO";"DS_SUBVINCULO";"TP_CATEGORIA";"DS_CONCEITO"\n'
                '"01";"01";"00";"NAO SE APLICA";"3";""\n'
            ),
            f"tbSubGruposHabilitacao{comp}.csv": (
                '"CO_CODIGO_GRUPO";"NO_DESCRICAO_GRUPO";"TP_ORIGEM";"TP_HABILITACAO"\n'
                '"7111";"UNIDADE DE PRONTO ATENDIMENTO";"M";"C"\n'
            ),
            f"tbServicoEspecializado{comp}.csv": (
                '"CO_SERVICO_ESPECIALIZADO";"DS_SERVICO_ESPECIALIZADO"\n'
                '"114";"SERVICO DE ATENCAO PRIMARIA"\n'
            ),
            f"tbClassificacaoServico{comp}.csv": (
                '"CO_CLASSIFICACAO_SERVICO";"CO_SERVICO_ESPECIALIZADO";"DS_CLASSIFICACAO_SERVICO"\n'
                '"001";"114";"SAUDE DA FAMILIA"\n'
            ),
            f"tbLeito{comp}.csv": (
                '"CO_LEITO";"DS_LEITO";"TP_LEITO"\n'
                '"33";"CLINICA GERAL";"2"\n'
            ),
            f"tbEquipamento{comp}.csv": (
                '"CO_EQUIPAMENTO";"CO_TIPO_EQUIPAMENTO";"DS_EQUIPAMENTO";"NU_RENEM"\n'
                '"01";"1";"APARELHO DE RAIO X";"12345"\n'
            ),
            f"tbEstabelecimento{comp}.csv": (
                '"CO_UNIDADE";"CO_CNES";"NO_RAZAO_SOCIAL";"NO_FANTASIA";"NO_LOGRADOURO";"NU_ENDERECO";"NO_BAIRRO";"CO_CEP";"NU_TELEFONE";"TP_UNIDADE";"CO_MUNICIPIO_GESTOR";"TO_CHAR(DT_ATUALIZACAO,\'DD/MM/YYYY\')";"CO_MOTIVO_DESAB";"TP_GESTAO"\n'
                '"2101200123456";"0123456";"MUNICIPIO DE BACABAL";"UBS CENTRO";"RUA PRINCIPAL";"100";"CENTRO";"65700000";"9936210000";"02";"210120";"10/11/2026";"";"M"\n'
                '"2101209999999";"9999999";"MUNICIPIO DE BACABAL";"UBS DESATIVADA";"RUA VELHA";"1";"CENTRO";"65700000";"";"02";"210120";"10/11/2026";"01";"M"\n'
                '"2101210123456";"0123456";"OUTRO MUNICIPIO";"UBS OUTRA";"RUA X";"2";"CENTRO";"65700000";"";"02";"210121";"10/11/2026";"";"M"\n'
            ),
            f"tbCargaHorariaSus{comp}.csv": (
                '"CO_UNIDADE";"CO_PROFISSIONAL_SUS";"CO_CBO";"TP_SUS_NAO_SUS";"IND_VINCULACAO";"QT_CARGA_HORARIA_AMBULATORIAL";"TO_CHAR(A.DT_ATUALIZACAO,\'DD/MM/YYYY\')";"QT_CARGA_HORARIA_OUTROS";"QT_CARGA_HOR_HOSP_SUS"\n'
                '"2101200123456";"PROF001";"223505";"S";"010100";"40";"15/03/2024";"0";"0"\n'
                '"2101209999999";"PROF002";"223505";"S";"010100";"40";"15/03/2024";"0";"0"\n'
            ),
            f"tbDadosProfissionalSus{comp}.csv": (
                '"CO_PROFISSIONAL_SUS";"CO_CPF";"NO_PROFISSIONAL";"CO_CNS"\n'
                '"PROF001";"123.456.789-00";"MARIA SILVA";"700000000000001"\n'
                '"PROF002";"999.888.777-66";"JOAO INATIVO";"700000000000002"\n'
            ),
            f"rlEstabSipac{comp}.csv": (
                '"CO_UNIDADE";"COD_SUB_GRUPO_HABILITACAO";"CMTP_INICIO";"CMTP_FIM";"NU_LEITOS";"NO_PORTARIA";"TP_HABILITACAO";"DT_PORTARIA"\n'
                '"2101200123456";"7111";"012024";"999999";"";"PORTARIA 635";"C";"28/01/2024"\n'
            ),
            f"rlEstabServClass{comp}.csv": (
                '"CO_UNIDADE";"CO_SERVICO";"CO_CLASSIFICACAO";"CO_AMBULATORIAL_SUS";"CO_HOSPITALAR_SUS"\n'
                '"2101200123456";"114";"001";"1";"2"\n'
            ),
            f"rlEstabComplementar{comp}.csv": (
                '"CO_UNIDADE";"CO_LEITO";"CO_TIPO_LEITO";"QT_EXIST";"QT_CONTR";"QT_SUS"\n'
                '"2101200123456";"33";"2 ";"10";"0";"10"\n'
            ),
            f"rlEstabEquipamento{comp}.csv": (
                '"CO_UNIDADE";"CO_EQUIPAMENTO";"CO_TIPO_EQUIPAMENTO";"QT_EXISTENTE";"QT_USO";"TP_SUS";"QT_SUS"\n'
                '"2101200123456";"01";"1 ";"2";"2";"1";"2"\n'
            ),
        }
        with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            for name, content in csv_files.items():
                zf.writestr(name, content.encode("latin1"))
        return zip_path

    def test_parses_ftp_dir_line_and_selects_latest_full_zip(self):
        from cnes_sync import parse_ftp_dir_line, select_full_zip_entry

        lines = [
            "11-15-26  10:53AM            748026296 BASE_DE_DADOS_CNES_202610.ZIP",
            "12-18-26  09:31AM            751666022 BASE_DE_DADOS_CNES_202611.ZIP",
            "12-18-26  11:13AM                23127 CNES_NOTIF_202611.ZIP",
        ]
        entries = [entry for line in lines if (entry := parse_ftp_dir_line(line))]
        selected = select_full_zip_entry(entries)
        self.assertEqual(selected["competence"], "202611")
        self.assertEqual(selected["name"], "BASE_DE_DADOS_CNES_202611.ZIP")
        self.assertEqual(selected["size"], 751666022)
        self.assertEqual(selected["modified"], "2026-12-18 09:31:00")
        self.assertEqual(selected["source_origin"], "DATASUS_CNES_FULL_ZIP")

    def test_normalizes_full_zip_streaming_without_cpf_or_inferred_p134_and_publishes(self):
        from cnes_sync import normalize_full_zip

        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            zip_path = self._build_synthetic_full_zip(root / "BASE_DE_DADOS_CNES_202611.ZIP", "202611")
            snapshot = normalize_full_zip(zip_path, "202611")

            self.assertEqual(snapshot["competence"], "202611")
            self.assertEqual(snapshot["counts"]["establishments"], 1)
            self.assertEqual(snapshot["counts"]["professionals"], 1)
            self.assertEqual(snapshot["counts"]["professional_links"], 1)
            self.assertEqual(snapshot["counts"]["quarantined"], 0)
            self.assertEqual(
                snapshot["coverage"],
                {"st": True, "pf": True, "services": True, "habilitations": True, "beds": True, "equipment": True},
            )
            self.assertNotIn("123.456.789-00", json.dumps(snapshot))

            source_files = [{
                "group": "FULL_ZIP",
                "filename": "BASE_DE_DADOS_CNES_202611.ZIP",
                "sha256": "a" * 64,
                "size": zip_path.stat().st_size,
                "modified": "2026-12-18 09:31:00",
            }]
            pub_root = root / "public"
            res = publish_snapshot(snapshot, source_files, root / "private", pub_root, source="DATASUS_CNES_FULL_ZIP")
            self.assertEqual(res["status"], "published")

            pub_manifest = json.loads((pub_root / "manifest.json").read_text(encoding="utf-8"))
            pub_snap = json.loads((pub_root / pub_manifest["competencies"]["202611"]["snapshot"]["path"]).read_text(encoding="utf-8"))
            self.assertNotIn("123.456.789-00", json.dumps(pub_snap))
            est = pub_snap["estabelecimentos"][0]
            self.assertEqual(est["cnes"], "0123456")
            self.assertEqual(est["razaoSocial"], "MUNICIPIO DE BACABAL")
            self.assertEqual(len(est["habilitacoes"]), 1)
            self.assertEqual(est["habilitacoes"][0]["codigo"], "7111")
            self.assertEqual(len(est["servicos"]), 1)
            self.assertEqual(len(est["leitos"]), 1)
            self.assertEqual(len(est["equipamentos"]), 1)
            prof = est["profissionais"][0]
            self.assertEqual(prof["tipoVinculo"], "ESTATUTARIO EFETIVO")
            self.assertEqual(prof["vinculacao"], "VINCULO EMPREGATICIO")
            self.assertEqual(prof["dtAtribuicao"], "15/03/2024")
            self.assertEqual(prof["atendimentoSus"], "SIM")
            self.assertEqual(prof["vinculoFonte"], "CNES_OFICIAL")
            self.assertNotIn("portaria134", prof)
            self.assertNotIn("portaria134Fonte", prof)

    def test_stateless_ci_skips_full_zip_download_when_encrypted_manifest_matches(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            enc_manifest_path = root / "encrypted" / "manifest.json"
            enc_manifest_path.parent.mkdir(parents=True, exist_ok=True)
            enc_manifest_path.write_text(json.dumps({
                "schema_version": 1,
                "scope": {"municipality_ibge": "210120", "uf": "MA"},
                "active_competence": "202611",
                "competencies": {
                    "202611": {
                        "status": "published",
                        "revision": 1,
                        "source": "DATASUS_CNES_FULL_ZIP",
                        "coverage": {"st": True, "pf": True, "services": True, "habilitations": True, "beds": True, "equipment": True},
                        "source_meta": {
                            "FULL_ZIP": {
                                "filename": "BASE_DE_DADOS_CNES_202611.ZIP",
                                "size": 751666022,
                                "modified": "2026-12-18 09:31:00",
                            }
                        },
                    }
                },
            }), encoding="utf-8")
            zip_entry = {
                "competence": "202611",
                "name": "BASE_DE_DADOS_CNES_202611.ZIP",
                "size": 751666022,
                "modified": "2026-12-18 09:31:00",
                "source_origin": "DATASUS_CNES_FULL_ZIP",
            }
            with mock.patch("cnes_sync.discover_cnes_full_zip_from_ftp", return_value=zip_entry):
                with mock.patch("cnes_sync._download_full_zip_from_ftp", side_effect=AssertionError("must not download unchanged ZIP")):
                    with mock.patch("cnes_sync.DEFAULT_ENCRYPTED_MANIFEST", enc_manifest_path):
                        result = sync_competence(None, root / "private", root / "public")
                        self.assertEqual(result["status"], "unchanged")
                        self.assertEqual(result["competence"], "202611")
                        self.assertEqual(result["source"], "DATASUS_CNES_FULL_ZIP")


if __name__ == "__main__":
    unittest.main()
