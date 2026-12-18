# CNES Full Sync & GitHub Actions Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Upgrade the CNES sync pipeline to ingest official `BASE_DE_DADOS_CNES_AAAAMM.ZIP` in streaming mode (capturing `11/2026` + full coverage), stabilize encrypted snapshot hashing and prune orphan blobs, expose real `lastCheckAt` in Vercel `sync-status` and UI, fix frontend contract precedence/lazy loading, and update/activate GitHub Actions workflows (`cnes-daily-sync.yml` and `siasus-portal-sync.yml`).

**Architecture:** `workers/cnes-sync/cnes_sync.py` adds streaming Full-ZIP discovery/normalization with stateless CI skip and DBC FTP/S3 fallback. `lib/cnes-encrypted-store.js` compares canonical content hashes excluding volatile transport metadata and prunes unreferenced `.json.enc` blobs after atomic manifest writes. `api/cnes/sync-status.js` fetches cached GitHub Actions run status for `lastCheckAt`, while `cnes-module.js` displays both check/publication times and prioritizes official inline snapshot contract fields before legacy maps.

**Tech Stack:** Python 3.12 (`ftplib`, `zipfile`, `csv`, `unittest`), Node.js 22 (`node:test`, `node:crypto`, `node:fs`), GitHub Actions YAML, Vanilla JS frontend (`cnes-module.js`).

**Spec:** `docs/superpowers/specs/2026-12-18-cnes-full-sync-and-actions-design.md`

## Global Constraints

- Never fabricate CPF, CNPJ, addresses, dates, contract descriptions, or Portaria 134 alerts.
- Never embed `portaria134` or `portaria134Fonte` inside encrypted snapshot `profissionais[]`.
- Never copy `CO_CPF` from `tbDadosProfissionalSus`; keep all identifiable records inside AES-256-GCM blobs in `data/cnes-encrypted/`.
- Stream-read `BASE_DE_DADOS_CNES_AAAAMM.ZIP` without extracting to disk; never commit raw ZIPs to Git.
- Maintain full backwards compatibility with `06/2026–10/2026` DBC-only snapshots and all existing tests.

---

### Task 1: Full-ZIP Discovery, Streaming Normalization & Stateless Skip in Worker (`workers/cnes-sync/cnes_sync.py`)

**Files:**
- Modify: `workers/cnes-sync/cnes_sync.py`
- Test: `workers/cnes-sync/tests/test_cnes_sync.py`

**Interfaces:**
- Produces:
  - `parse_ftp_dir_line(line: str) -> dict[str, Any] | None`
  - `select_full_zip_entry(entries: Iterable[Mapping[str, Any]], competence: str | None = None) -> dict[str, Any]`
  - `discover_cnes_full_zip_from_ftp(competence: str | None = None) -> dict[str, Any]`
  - `normalize_full_zip(zip_path: Path, competence: str) -> dict[str, Any]`
  - Updated `_source_groups` accepting `FULL_ZIP` or `ST`+`PF`
  - Updated `_public_snapshot` projecting enriched official establishment/professional/habilitacoes/servicos/leitos/equipamentos fields (without `portaria134`)
  - Updated `sync_competence` with Full-ZIP primary, stateless skip against `data/cnes-encrypted/manifest.json`, and DBC FTP/S3 fallback

- [ ] **Step 1: Write failing unit tests in `workers/cnes-sync/tests/test_cnes_sync.py`** covering:
  - parsing FTP `/cnes` `BASE_DE_DADOS_CNES_202611.ZIP` listing lines & selecting latest competence;
  - streaming normalization from an in-memory synthetic `BASE_DE_DADOS_CNES_202611.ZIP` verifying active-only Bacabal filtering, zero `CPF` leakage, official `vinculacao`/`tipoVinculo`/`subtipo`/`dtAtribuicao`/`atendimentoSus`, `habilitacoes`/`servicos`/`leitos`/`equipamentos`, `coverage` all `true`, and absence of `portaria134`;
  - publishing a `FULL_ZIP` snapshot into private + public manifests;
  - stateless CI skip when `data/cnes-encrypted/manifest.json` already holds the same competence with matching `source_meta` and full coverage;
  - fallback to DBC FTP/S3 when FTP `/cnes` fails.
- [ ] **Step 2: Run `python -m unittest discover -s workers/cnes-sync/tests -v`** and verify new tests FAIL.
- [ ] **Step 3: Implement minimal, clean streaming Full-ZIP support in `workers/cnes-sync/cnes_sync.py`**.
- [ ] **Step 4: Run `python -m unittest discover -s workers/cnes-sync/tests -v`** and verify ALL tests PASS.

---

### Task 2: Content-Stable Hash & Orphan Blob Pruning in `lib/cnes-encrypted-store.js`

**Files:**
- Modify: `lib/cnes-encrypted-store.js`
- Test: `test/cnes-encrypted-store.test.js`

**Interfaces:**
- Produces:
  - `computeContentSha256(snapshotObject)` (canonical JSON hash excluding volatile `sourceFiles` transport metadata)
  - `packageSnapshots({ root, key })` reusing blobs when `content_sha256` matches (even if `sourceFiles.modified`/`etag` changed between FTP and S3), storing `content_sha256` and `source_meta` in `manifest.json`, and pruning unreferenced `.json.enc` files after atomic manifest swap.

- [ ] **Step 1: Write failing tests in `test/cnes-encrypted-store.test.js`** verifying:
  - identical Bacabal data with different `sourceFiles.modified`/`etag` (FTP vs S3) reuses the existing encrypted blob without creating a new file;
  - orphaned `.json.enc` files under `data/cnes-encrypted/snapshots/` are deleted after packaging, while all manifest-referenced blobs remain intact and decryptable;
  - `source_meta` from Full-ZIP manifests is preserved in `data/cnes-encrypted/manifest.json` without PII.
- [ ] **Step 2: Run `node --test test/cnes-encrypted-store.test.js`** and verify new tests FAIL.
- [ ] **Step 3: Implement `computeContentSha256`, updated `verifyReusableEntry`, `source_meta` persistence, and `pruneOrphanBlobs` in `lib/cnes-encrypted-store.js`**.
- [ ] **Step 4: Run `node --test test/cnes-encrypted-store.test.js`** and verify ALL tests PASS.

---

### Task 3: Real `lastCheckAt` in `api/cnes/sync-status.js` & Frontend Precedence/Lazy Maps in `cnes-module.js`

**Files:**
- Modify: `api/cnes/sync-status.js`
- Modify: `code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js`
- Test: `test/cnes-vercel-api.test.js`
- Test: `test/cnes-module-bacabal.test.js`

**Interfaces:**
- Consumes: `data/cnes-encrypted/manifest.json` and public GitHub Actions workflow runs API.
- Produces:
  - `createSyncStatusHandler({ ..., fetchLatestWorkflowRun })` returning `lastCheckAt`, `lastCheckConclusion`, and `lastPublishedAt` (graceful fallback on failure).
  - Updated `cnes-module.js` showing both `Última checagem` and `Última publicação` in the modal, prioritizing inline `p.tipoVinculo`/`p.subtipo`/`p.dtAtribuicao` from official Full-ZIP snapshots over legacy September maps, and skipping the 5.36 MB legacy map fetches when inline official data is already present.

- [ ] **Step 1: Write failing tests in `test/cnes-vercel-api.test.js` and `test/cnes-module-bacabal.test.js`**.
- [ ] **Step 2: Run `node --test test/cnes-vercel-api.test.js test/cnes-module-bacabal.test.js`** and verify new tests FAIL.
- [ ] **Step 3: Implement changes in `api/cnes/sync-status.js` and `code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js`**.
- [ ] **Step 4: Run `node --test test/cnes-vercel-api.test.js test/cnes-module-bacabal.test.js`** and verify ALL tests PASS.

---

### Task 4: GitHub Actions Workflows (`cnes-daily-sync.yml` + `siasus-portal-sync.yml`)

**Files:**
- Modify: `.github/workflows/cnes-daily-sync.yml`
- Verify/Track: `.github/workflows/siasus-portal-sync.yml`
- Test: `test/cnes-daily-workflow.test.js`

- [ ] **Step 1: Update `test/cnes-daily-workflow.test.js`** with assertions for Python unit tests step, `git add -A data/cnes-encrypted/`, and `siasus-portal-sync.yml` presence/structure.
- [ ] **Step 2: Run `node --test test/cnes-daily-workflow.test.js`** and verify new assertions FAIL.
- [ ] **Step 3: Update `.github/workflows/cnes-daily-sync.yml`** and verify `.github/workflows/siasus-portal-sync.yml`.
- [ ] **Step 4: Run `node --test test/cnes-daily-workflow.test.js`** and verify PASS.

---

### Task 5: Live Sync of `202611` + Orphan Cleanup + End-to-End Verification

- [ ] **Step 1:** Run `.venv\Scripts\python.exe workers\cnes-sync\cnes_sync.py sync` to ingest official `BASE_DE_DADOS_CNES_202611.ZIP` for Bacabal (`210120`).
- [ ] **Step 2:** Run `node scripts/package_cnes_encrypted.js` to encrypt `202611` and prune the 6 orphaned `.json.enc` blobs.
- [ ] **Step 3:** Run `.venv\Scripts\python.exe workers\cnes-sync\cnes_sync.py sync` a second time to verify stateless skip (`unchanged`, no re-download).
- [ ] **Step 4:** Run full verification suite:
  - `.venv\Scripts\python.exe -m unittest discover -s workers/cnes-sync/tests -v`
  - `node --test test/cnes-*.test.js test/datasus-ftp-client.test.js test/siasus-portal-catalog.test.js`
- [ ] **Step 5:** Inspect `git status` and `data/cnes-encrypted/manifest.json` size & contents; report exact evidence to user.
