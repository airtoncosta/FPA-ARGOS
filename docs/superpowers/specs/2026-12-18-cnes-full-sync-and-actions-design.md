# CNES Full Sync & GitHub Actions Automation — Design Spec

**Date:** 2026-12-18  
**Scope:** Bacabal-MA (`IBGE 210120`, `UF MA`), CNES & Vínculos pipeline, Encrypted Snapshot Store, Vercel Sync-Status API, Frontend CNES Module, and GitHub Actions (`cnes-daily-sync.yml` + `siasus-portal-sync.yml`).

---

## 1. Context & Problems Solved

1. **Lag vs. Official DATASUS Dissemination:** `workers/cnes-sync/cnes_sync.py` only reads monthly DBC files (`STMA*.dbc` / `PFMA*.dbc`), which publish days after `ftp.datasus.gov.br/cnes/BASE_DE_DADOS_CNES_AAAAMM.ZIP`. On 2026-12-18, `BASE_DE_DADOS_CNES_202611.ZIP` (`11/2026`) is already published while DBCs remain on `10/2026`.
2. **Incomplete Coverage & Stale Static Maps:** DBC-only snapshots leave `services`, `habilitations`, `beds`, and `equipment` as `false` and omit official contract descriptions (`vinculacao`, `tipoVinculo`, `subtipo`), `atendimentoSus`, and `dtAtribuicao`. Meanwhile, the frontend relies on 5.36 MB of static JSON maps (`datasus_vinculos.json`, `datasus_dt_atribuicao.json`) frozen since `2026-09-21`, and `formatarTipoVinculo` prioritizes those stale maps over official snapshot fields.
3. **Orphaned Encrypted Blobs & Volatile Hash Churn:** Alternating between `DATASUS_FTP` and `DATASUS_S3_MIRROR` changes transport metadata (`modified`/`etag`) embedded inside `sourceFiles`, causing `source_sha256` to change and producing duplicate `.json.enc` files (~9.6 MB of orphaned blobs inside `data/cnes-encrypted/`).
4. **Misleading "Última publicação" vs. Real Last Check:** On Vercel (`api/cnes/sync-status.js`), `mode: 'ci_scheduled'` only exposes `lastPublishedAt` from `data/cnes-encrypted/manifest.json` without `lastCheckAt`, making the modal appear stuck on the last commit date (`07/12/2026`) even though GitHub Actions runs daily with success.
5. **Untracked SIASUS Workflow & Missing Worker Tests in CI:** `.github/workflows/siasus-portal-sync.yml` is untracked locally (not active on GitHub), and `cnes-daily-sync.yml` does not run the Python worker test suite or stage deletions of pruned orphan blobs.

---

## 2. Global Constraints

- **Fail-closed & Zero Fabricated Facts:** Never fabricate CPF, CNPJ, addresses, dates, contract descriptions, or Portaria 134 alerts.
- **No Inferred `portaria134` in Encrypted Snapshots:** `lib/cnes-encrypted-store.js` forbids `portaria134` and `portaria134Fonte` inside packaged snapshot `profissionais[]`; preserve this invariant strictly.
- **No New Plaintext PII in Git:** Never copy `CO_CPF` from `tbDadosProfissionalSus`. Keep all identifiable professional/link data inside AES-256-GCM encrypted envelopes under `data/cnes-encrypted/`.
- **Low Resource Footprint:** Stream-read `BASE_DE_DADOS_CNES_AAAAMM.ZIP` line-by-line without extracting to disk; discard the temporary ZIP after processing; never commit raw ZIPs to Git.
- **Backwards Compatibility:** Keep full compatibility with existing `06/2026–10/2026` DBC-only snapshots and all existing tests.

---

## 3. Architecture & Components

### 3.1 Worker (`workers/cnes-sync/cnes_sync.py`)

1. **FTP Full-ZIP Discovery (`discover_cnes_full_zip_from_ftp`):**
   - Lists `ftp.datasus.gov.br/cnes/` using stdlib `ftplib.FTP(timeout=DEFAULT_FTP_TIMEOUT_SECONDS)`.
   - Parses `BASE_DE_DADOS_CNES_(\d{6})\.ZIP` entries (`competence`, `name`, `size`, `modified`, `source_origin="DATASUS_CNES_FULL_ZIP"`).
   - Selects target competence (explicit `competence` or newest available).
2. **Stateless CI Short-Circuit (Zero Redundant Downloads):**
   - Before downloading a ~750 MB ZIP, `cnes_sync.py` checks both `private_root/manifest.json` and `encrypted_manifest_path` (`data/cnes-encrypted/manifest.json` when present).
   - If the target competence is already published with full coverage (`habilitations == true`) AND matching ZIP source metadata (`filename`, `size`, `modified`) — or in encrypted manifest with matching `source_zip` signature (`filename`, `size`, `modified`) — skip download and return `status: "unchanged"` without rewriting artifacts.
3. **Streaming Full-ZIP Extraction (`normalize_full_zip`):**
   - Reads directly from `zipfile.ZipFile` in streaming mode:
     - Dictionaries: `tbTipoUnidade{comp}.csv`, `tbAtividadeProfissional{comp}.csv`, `tbModVinculo{comp}.csv`, `tbTpModVinculo{comp}.csv`, `tbSubTpModVinculo{comp}.csv`, `tbSubGruposHabilitacao{comp}.csv`, `tbServicoEspecializado{comp}.csv`, `tbClassificacaoServico{comp}.csv`, `tbLeito{comp}.csv`, `tbEquipamento{comp}.csv`.
     - Active Bacabal (`210120`) establishments from `tbEstabelecimento{comp}.csv` where `CO_MOTIVO_DESAB == ""`: captures `cnes`, `coUnidade`, `name` (`NO_FANTASIA`), `razao_social` (`NO_RAZAO_SOCIAL`), `unit_type_code` (`TP_UNIDADE`), `unit_type_desc`, `management_code` (`TP_GESTAO`), `address`, `number`, `neighborhood`, `cep`, `phone`, `updated_at`.
     - Bacabal links from `tbCargaHorariaSus{comp}.csv` joined with `tbDadosProfissionalSus{comp}.csv` (strictly skipping `CO_CPF`!): captures `cns` (`CO_CNS`), `name` (`NO_PROFISSIONAL`), `cbo`, `cbo_desc`, `relationship_code` (`IND_VINCULACAO[0:2]`), `employment_code` (`IND_VINCULACAO[2:4]`), `sub_employment_code` (`IND_VINCULACAO[4:6]`), official labels (`vinculacao`, `tipo_vinculo`, `subtipo`), `atendimento_sus` (`SIM`/`NÃO` from `TP_SUS_NAO_SUS`), `dt_atribuicao` (`TO_CHAR(A.DT_ATUALIZACAO,'DD/MM/YYYY')`), and hours (`ambulatory_hours`, `hospital_hours`, `other_hours`).
     - Related tables filtered by active Bacabal `CO_UNIDADE`:
       - `rlEstabSipac{comp}.csv` → `habilitacoes`
       - `rlEstabServClass{comp}.csv` → `servicos`
       - `rlEstabComplementar{comp}.csv` → `leitos`
       - `rlEstabEquipamento{comp}.csv` → `equipamentos`
   - Sets `coverage`: `{ st: true, pf: true, services: true, habilitations: true, beds: true, equipment: true }` (each boolean reflects whether its corresponding table was present in the ZIP).
   - `source_files` for full-ZIP publications uses group `"FULL_ZIP"` (accepted alongside `"ST"` + `"PF"` in `_source_groups`).
4. **Unified Source Orchestration (`_fetch_or_reuse_from_source`):**
   - Attempts Full-ZIP discovery first. If an explicit competence is requested, tries Full-ZIP for that competence then falls back to DBC FTP → S3 mirror.
   - For latest-competence sync (`competence is None`): compares latest Full-ZIP competence against existing published competence/coverage and DBC sources. Prefers Full-ZIP whenever `zip_comp >= dbc_comp` (or if DBC discovery fails). Falls back cleanly to DBC FTP → S3 mirror if FTP `/cnes` fails.
   - Never retains the 750 MB raw ZIP on disk after extraction (`staging` directory is always cleaned in `finally`).

### 3.2 Encrypted Store (`lib/cnes-encrypted-store.js`)

1. **Canonical Content Hash (`computeContentSha256`):**
   - Computes SHA-256 of the canonicalized public snapshot payload **excluding** volatile transport fields (`sourceFiles`) so alternating between `DATASUS_FTP` and `DATASUS_S3_MIRROR` with identical Bacabal records reuses the existing encrypted blob without creating a new file or commit.
   - Backward-compatible: `verifyReusableEntry` accepts either exact `source_sha256` match OR matching `content_sha256` (calculated by decrypting the existing blob if `content_sha256` is not yet stored in the manifest entry) when `counts` and `coverage` also match.
   - Preserves `source_meta` (for Full-ZIP stateless CI skip check) inside the manifest entry without exposing PII.
2. **Safe Orphan Blob Pruning (`pruneOrphanBlobs`):**
   - Runs **only after** the new `manifest.json` has been atomically written and renamed.
   - Walks `data/cnes-encrypted/snapshots/` and deletes any `.json.enc` file not referenced by an active entry in `manifest.json`. Removes empty competence directories if any.

### 3.3 Vercel Sync-Status API (`api/cnes/sync-status.js`) & Frontend (`cnes-module.js`)

1. **Real `lastCheckAt` in `api/cnes/sync-status.js`:**
   - Adds optional injectable `fetchLatestWorkflowRun` (default queries `https://api.github.com/repos/airtoncosta/FPA-ARGOS/actions/workflows/cnes-daily-sync.yml/runs?per_page=1&status=completed` with 3s timeout and 5-minute in-memory cache).
   - Returns `lastCheckAt` (`run.updated_at || run.created_at`), `lastCheckConclusion` (`run.conclusion`), and `lastPublishedAt` (from manifest).
   - Fail-open on GitHub API errors/timeouts: returns `lastCheckAt: null` and still responds `200` with manifest catalog data.
2. **Modal & Precedence in `code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js`:**
   - Modal displays both `Última checagem` (when `sync.lastCheckAt` exists) and `Última publicação` (when `sync.lastPublishedAt` exists).
   - `formatarTipoVinculo` and `formatarSubtipoVinculo` prioritize explicit official values present on `p` (`p.tipoVinculo`, `p.subtipo`) when `p.vinculoFonte === 'CNES_OFICIAL'` (or snapshot `coverage` is complete) **before** falling back to legacy `datasus_vinculos.json`.
   - `carregarDados` only fetches the heavy legacy maps (`datasus_vinculos.json` 4.5 MB and `datasus_dt_atribuicao.json` 0.87 MB) lazily when the loaded snapshot lacks official inline link/date fields (keeping `datasus_portaria134.json` 33 KB loaded as before).

### 3.4 GitHub Actions Workflows

1. **`.github/workflows/cnes-daily-sync.yml`:**
   - Adds step running Python worker unit tests (`python -m unittest discover -s workers/cnes-sync/tests -v`).
   - Runs `python workers/cnes-sync/cnes_sync.py sync` (now Full-ZIP primary + DBC FTP + S3 mirror fallback, with stateless CI check against `data/cnes-encrypted/manifest.json`).
   - Runs `node scripts/package_cnes_encrypted.js` (now stable content hash + orphan blob pruning).
   - Runs Node verification tests (`cnes-encrypted-store.test.js`, `cnes-vercel-api.test.js`, `cnes-daily-workflow.test.js`).
   - Stages with `git add -A data/cnes-encrypted/` so pruned orphan blobs are removed from Git too.
2. **`.github/workflows/siasus-portal-sync.yml`:**
   - Verified and committed to activate scheduled SIASUS portal sync on GitHub Actions.

---

## 4. Verification Criteria

- All Python worker unit tests pass (`python -m unittest discover -s workers/cnes-sync/tests -v`).
- All Node CNES & SIASUS tests pass (`node --test test/cnes-*.test.js test/datasus-ftp-client.test.js test/siasus-portal-catalog.test.js`).
- Live sync of `202611` from official `BASE_DE_DADOS_CNES_202611.ZIP` succeeds, packages encrypted snapshot `202611` with `coverage` all `true`, prunes all 6 orphaned `.json.enc` blobs, and reduces `data/cnes-encrypted/` total disk size below 12 MB.
- Second run of `cnes_sync.py sync` detects unchanged `202611` without re-downloading the ZIP.
