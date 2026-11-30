# CNES & Vínculos: Atualização Automática Diária Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Atualizar o menu CNES & Vínculos para a competência definitiva mais recente (`10/2026` hoje) e garantir verificação diária automática com fallback HTTP/S3, empacotamento cifrado para Vercel, pipeline GitHub Actions e visibilidade na UI.

**Architecture:** O worker Python (`workers/cnes-sync/cnes_sync.py`) tenta primeiro o FTP oficial do DATASUS com timeout curto (`15s`) e faz fallback automático ao espelho HTTP/S3 (`datasus-ftp-mirror.nyc3.cdn.digitaloceanspaces.com`), validando layout, competência, CNS/CBO e hashes para publicar novas competências ou revisões sem CPF/Portaria 134 inventada. O agendador Node (`lib/cnes-sync-scheduler.js`) roda a cada 24h no `server.js`, persiste `data/cnes/sync-status.json`, reempacota `data/cnes-encrypted/` automaticamente e expõe `/api/cnes/sync-status` e `/api/cnes/sincronizar` (com equivalente serverless em `api/cnes/sync-status.js`), enquanto um workflow diário no GitHub Actions mantém `data/cnes-encrypted/` e a Vercel sincronizados na nuvem.

**Tech Stack:** Python 3.12 (`pysus==2.11.2`, `unittest`, `xml.etree.ElementTree`, `urllib`), Node.js 22 (`node:test`, `http`, `crypto`), Vanilla JS (`cnes-module.js`), Vercel Serverless Functions, GitHub Actions.

**Spec:** [docs/superpowers/specs/2026-11-30-cnes-auto-sync-design.md](../specs/2026-11-30-cnes-auto-sync-design.md)

## Global Constraints

- Escopo municipal exclusivo para snapshots automáticos: Bacabal/MA (`210120`, UF `MA`).
- Publicar exclusivamente competências definitivas com par completo `ST` + `PF` em `.dbc`; nunca ingerir prévias de web scraping como snapshot oficial.
- Modo `fail-closed`: qualquer erro de rede dupla, arquivo corrompido, coluna obrigatória ausente, competência divergente ou quarentena > 0 preserva intacto o último manifesto publicado.
- Nenhuma credencial, `.snapshot-key` ou CPF deve ser versionado em arquivos públicos ou commits.
- Todas as rotas `/api/cnes/*` exigem `Authorization: Bearer <token>` validado pelo `createCnesAuthorizer`.
- Preservar integralmente as alterações existentes de SIGTAP em `vercel.json`, `server.js` e demais arquivos fora de escopo.

---

### Task 1: Aquisição multi-origem (FTP + Espelho S3/HTTP) e detecção de revisões no worker Python

**Files:**
- Modify: `workers/cnes-sync/cnes_sync.py`
- Test: `workers/cnes-sync/tests/test_cnes_sync.py`

**Interfaces:**
- Consumes: `normalize_tables`, `publish_snapshot`, `_metadata_matches_existing`, `latest_common_competence`, `select_cnes_files`, `_filename_metadata` em `workers/cnes-sync/cnes_sync.py`.
- Produces:
  - `DEFAULT_FTP_TIMEOUT_SECONDS = 15`
  - `DEFAULT_MIRROR_BASE_URL = "https://datasus-ftp-mirror.nyc3.cdn.digitaloceanspaces.com"`
  - `parse_s3_list_xml(xml_text: str, base_url: str) -> tuple[list[dict[str, Any]], str | None]`
  - `MirrorRemoteFile`: classe com `async def download(self, output: Path) -> Any` que baixa via HTTP e retorna objeto local compatível com `await local.load()` via `ExtensionFactory.instantiate(local_path)`.
  - `discover_cnes_files_from_mirror(competence: str | None = None, base_url: str | None = None, fetcher: Callable[[str], bytes] | None = None) -> list[dict[str, Any]]`
  - `discover_cnes_files(competence: str | None = None, private_root: Path = DEFAULT_PRIVATE_ROOT) -> tuple[list[dict[str, Any]], str]` retornando `(selected, source_origin)` (`"DATASUS_FTP"` ou `"DATASUS_S3_MIRROR"`).
  - `publish_snapshot(..., source: str = "DATASUS_FTP")` e `sync_competence(...)` retornando `competence` e `source` no dicionário de resultado e limpando `staging/<run_id>/`.

- [ ] **Step 1: Escrever testes que falham para espelho S3, fallback FTP → S3, detecção de ETag/revisão e falha dupla**

Adicionar em `workers/cnes-sync/tests/test_cnes_sync.py` (importando `discover_cnes_files`, `discover_cnes_files_from_mirror`, `parse_s3_list_xml`, `sync_competence` de `cnes_sync`):

```python
class MirrorFallbackTests(unittest.TestCase):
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
            {"name": "STMA2610.dbc", "group": "ST", "size": 10, "modified": "2026-11-18T06:03:30.781Z", "etag": "aaa"},
            {"name": "PFMA2610.dbc", "group": "PF", "size": 20, "modified": "2026-11-18T06:02:31.391Z", "etag": "bbb"},
        ]
        self.assertTrue(_metadata_matches_existing(existing, selected))
        selected[0]["etag"] = "changed"
        self.assertFalse(_metadata_matches_existing(existing, selected))
```

- [ ] **Step 2: Rodar os novos testes e confirmar falha esperada (RED)**

Run: `.venv\Scripts\python.exe -m unittest workers/cnes-sync/tests/test_cnes_sync.py -v`
Expected: FAIL (`ImportError: cannot import name 'parse_s3_list_xml' from 'cnes_sync'`).

- [ ] **Step 3: Implementar fallback HTTP/S3, leitor local DBC via PySUS `ExtensionFactory`, normalização de ETag/timestamps e limpeza de staging em `workers/cnes-sync/cnes_sync.py`**

Implementar em `workers/cnes-sync/cnes_sync.py`:
- Importar `shutil`, `urllib.request`, `urllib.parse`, `xml.etree.ElementTree as ET`.
- Definir `DEFAULT_FTP_TIMEOUT_SECONDS = int(os.environ.get("CNES_FTP_TIMEOUT_SECONDS", "15"))` e `DEFAULT_MIRROR_BASE_URL = os.environ.get("CNES_MIRROR_BASE_URL", "https://datasus-ftp-mirror.nyc3.cdn.digitaloceanspaces.com").rstrip("/")`.
- Criar `MirrorLocalFile` (`path`, `async def load()` usando `from pysus.api.extensions import ExtensionFactory` → `local = await ExtensionFactory.instantiate(self.path)` → `return await local.load()`) e `MirrorRemoteFile` (`url`, `async def download(output: Path)` baixando stream HTTPS para `output` com timeout `60s` e retornando `MirrorLocalFile(output)`).
- Implementar `parse_s3_list_xml(xml_text: str, base_url: str) -> tuple[list[dict[str, Any]], str | None]`: extrai `<Contents>` (`Key`, `LastModified`, `ETag` sem aspas, `Size`) e `<IsTruncated>` / `<NextContinuationToken>`.
- Implementar `_http_get_bytes(url: str, timeout: int = 30) -> bytes` usando `urllib.request.Request(url, headers={"User-Agent": "FPA-ARGOS-CNES-Sync/4.0"})`.
- Implementar `discover_cnes_files_from_mirror(competence=None, base_url=None, fetcher=None) -> list[dict[str, Any]]`: lista os prefixos `CNES/200508_/Dados/ST/` e `CNES/200508_/Dados/PF/` paginando enquanto houver `NextContinuationToken`, gera itens com `_filename_metadata(...)` + `"etag"`, `"url"`, `"source_origin": "DATASUS_S3_MIRROR"`, `"raw": MirrorRemoteFile(url)`, e seleciona via `latest_common_competence` + `select_cnes_files`.
- Em `discover_cnes_files_from_ftp(...)`: passar `FTP(timeout=DEFAULT_FTP_TIMEOUT_SECONDS)`.
- Criar `async def discover_cnes_files(competence=None, private_root=DEFAULT_PRIVATE_ROOT) -> tuple[list[dict[str, Any]], str]`:
  - Tenta `discover_cnes_files_from_ftp(competence, private_root)`. Se tiver sucesso, retorna `(selected, "DATASUS_FTP")`.
  - Em falha de FTP (`Exception as ftp_err`), tenta `await asyncio.to_thread(discover_cnes_files_from_mirror, competence)`. Se tiver sucesso, retorna `(selected, "DATASUS_S3_MIRROR")`.
  - Se o mirror lançar `SnapshotValidationError` quando uma competência foi explicitamente solicitada, propaga `SnapshotValidationError`; se ambos falharem por rede/transporte, lança `RuntimeError(f"Falha no FTP DATASUS ({ftp_err}) e no espelho S3 ({mirror_err})")`.
- Atualizar `_metadata_matches_existing(existing, selected)`: compara `filename`, `size`, `modified` (normalizando formato `"YYYY-MM-DD HH:MM:SS"` e ISO UTC se necessário), e se ambos `stored.get("etag")` e `item.get("etag")` existirem, exige igualdade.
- Atualizar `_download_selected_files()`: preservar `etag` em `sources` quando presente e remover `staging_dir = private_root / "staging" / run_id` em bloco `finally` com `shutil.rmtree(staging_dir, ignore_errors=True)`.
- Atualizar `_fetch_or_reuse_from_source(competence, private_root)` (para suportar tanto FTP quanto fallback S3 no `sync` e `backfill`, reusando o mesmo contrato de cache de metadados!), `publish_snapshot(..., source: str = "DATASUS_FTP")`, `sync_competence(...)` (retornando `"competence"` e `"source"`) e `main()` (`check` usando `discover_cnes_files(...)` e retornando `"source"` em `_check_result`).

- [ ] **Step 4: Rodar os testes Python e confirmar todos passando (GREEN)**

Run: `.venv\Scripts\python.exe -m unittest discover workers/cnes-sync/tests -v`
Expected: PASS (34/34 testes passando sem erros).

- [ ] **Step 5: Commit da Task 1**

```bash
git add workers/cnes-sync/cnes_sync.py workers/cnes-sync/tests/test_cnes_sync.py
git commit -m "feat(cnes-sync): fallback automatico para espelho HTTP/S3 e deteccao por ETag"
```

---

### Task 2: Agendador Node com persistência de status e empacotamento cifrado automático

**Files:**
- Modify: `lib/cnes-sync-scheduler.js`
- Test: `test/cnes-sync-scheduler.test.js`

**Interfaces:**
- Consumes: `packageSnapshots`, `readEncryptedCatalog` (`lib/cnes-encrypted-store.js`), `readPublishedSnapshotDetails` (`lib/cnes-snapshot-store.js`).
- Produces:
  - `resolveSnapshotKey({ rootDir, configured = process.env.CNES_SNAPSHOT_KEY, exists = fs.existsSync, readFile = fs.readFileSync }) -> string | null`
  - `readSyncStatus(rootDir) -> object`
  - `startCnesSyncScheduler(options)` retornando `{ run, stop, getStatus }`:
    - Grava `data/cnes/sync-status.json` atomicamente ao iniciar/concluir cada ciclo.
    - Executa `packageSnapshotsFn` quando o worker retorna `published`/`republished` ou quando `data/cnes-encrypted/manifest.json` estiver defasado em relação a `cnes_data/auto/manifest.json`.

- [ ] **Step 1: Escrever testes que falham em `test/cnes-sync-scheduler.test.js` para persistência de status, captura de stdout JSON e empacotamento cifrado automático**

Adicionar testes em `test/cnes-sync-scheduler.test.js`:
```js
const fs = require('node:fs');
const os = require('node:os');
const { PassThrough } = require('node:stream');
const { startCnesSyncScheduler, resolveCnesPython, readSyncStatus } = require('../lib/cnes-sync-scheduler');

test('grava sync-status.json e aciona empacotamento cifrado ao publicar nova competência', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-'));
    try {
        fs.mkdirSync(path.join(rootDir, 'data', 'cnes'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'data', 'cnes', '.snapshot-key'), 'a'.repeat(64));
        const packagedCalls = [];

        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            packageSnapshotsFn: opts => {
                packagedCalls.push(opts);
                return { active_competence: '202610', competencies: { '202610': {} } };
            },
            spawnProcess: () => {
                const child = new EventEmitter();
                child.stdout = new PassThrough();
                child.stderr = new PassThrough();
                process.nextTick(() => {
                    child.stdout.end(JSON.stringify({
                        status: 'published',
                        competence: '202610',
                        revision: 1,
                        source: 'DATASUS_S3_MIRROR'
                    }) + '\n');
                    child.stderr.end();
                    child.emit('close', 0);
                });
                return child;
            }
        });

        const ok = await scheduler.run();
        assert.equal(ok, true);
        assert.equal(packagedCalls.length, 1);
        assert.equal(packagedCalls[0].key, 'a'.repeat(64));

        const status = readSyncStatus(rootDir);
        assert.equal(status.status, 'published');
        assert.equal(status.activeCompetence, '202610');
        assert.equal(status.sourceOrigin, 'DATASUS_S3_MIRROR');
        assert.equal(status.packaged, true);
        assert.equal(status.changed, true);
        assert.ok(status.lastCheckAt);
        assert.ok(status.lastSuccessAt);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('registra falha em sync-status.json sem quebrar quando worker retorna erro', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-err-'));
    try {
        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            logger: { error: () => {}, warn: () => {} },
            spawnProcess: () => {
                const child = new EventEmitter();
                child.stdout = new PassThrough();
                child.stderr = new PassThrough();
                process.nextTick(() => {
                    child.stdout.end();
                    child.stderr.end('{"status":"failed","error":"FTP e mirror indisponíveis"}\n');
                    child.emit('close', 2);
                });
                return child;
            }
        });

        const ok = await scheduler.run();
        assert.equal(ok, false);
        const status = readSyncStatus(rootDir);
        assert.equal(status.status, 'failed');
        assert.match(status.lastError, /indisponíveis/);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});
```

- [ ] **Step 2: Rodar `test/cnes-sync-scheduler.test.js` e confirmar falha (RED)**

Run: `node --test test/cnes-sync-scheduler.test.js`
Expected: FAIL (`readSyncStatus is not a function`).

- [ ] **Step 3: Implementar `resolveSnapshotKey`, `readSyncStatus`, captura segura de stdout/stderr e empacotamento automático em `lib/cnes-sync-scheduler.js`**

Atualizar `lib/cnes-sync-scheduler.js`:
- Importar `packageSnapshots`, `readEncryptedCatalog` de `./cnes-encrypted-store` e `readPublishedSnapshotDetails` de `./cnes-snapshot-store`.
- `resolveSnapshotKey({ rootDir, configured = process.env.CNES_SNAPSHOT_KEY })`: retorna `configured.trim()` se `/^[0-9a-f]{64}$/i`, ou lê `data/cnes/.snapshot-key` se existir e válido; caso contrário `null`.
- `encryptedNeedsSync(rootDir)`: lê `code_sandbox_light_git_fe61910d_1781185357/cnes_data/auto/manifest.json` e `readEncryptedCatalog({ root: rootDir })` e compara `active_competence` + revisões das competências publicadas.
- `writeSyncStatus(rootDir, payload)`: grava atomicamente em `data/cnes/sync-status.json` via arquivo temporário + `fs.renameSync`.
- Em `spawnProcess(python, [worker, 'sync'], { cwd: rootDir, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })`:
  - Lê `child.stdout` e `child.stderr` com guarda (`if (child.stdout)` / `if (child.stderr)` para manter compatibilidade com mocks mínimos).
  - No `close(0)`: parseia JSON de stdout (se houver), resolve se houve mudança (`published` ou `republished`), executa `packageSnapshotsFn({ root: rootDir, key })` quando `changed || encryptedNeedsSync(rootDir)` e há chave válida, gravando `packaged: true` ou `packageWarning`.
  - No erro: extrai mensagem de stderr JSON/texto, grava `status: 'failed'` e `lastError` preservando `lastSuccessAt` e `activeCompetence` anteriores.
- Expor `getStatus()` e `readSyncStatus(rootDir)`.

- [ ] **Step 4: Rodar os testes e confirmar aprovação (GREEN)**

Run: `node --test test/cnes-sync-scheduler.test.js`
Expected: PASS (6/6 testes passando).

- [ ] **Step 5: Commit da Task 2**

```bash
git add lib/cnes-sync-scheduler.js test/cnes-sync-scheduler.test.js
git commit -m "feat(cnes): persistir sync-status e automatizar empacotamento cifrado no scheduler"
```

---

### Task 3: Endpoints `/api/cnes/sync-status` e `/api/cnes/sincronizar` (Server local e Vercel)

**Files:**
- Create: `api/cnes/sync-status.js`
- Modify: `vercel.json`
- Modify: `server.js`
- Test: `test/cnes-vercel-api.test.js`, `test/server-cnes-static-access.test.js`

**Interfaces:**
- Consumes: `createCnesAuthorizer` (`lib/cnes-access-control.js`), `readEncryptedCatalog` (`lib/cnes-encrypted-store.js`), `readPublishedSnapshotDetails` (`lib/cnes-snapshot-store.js`), `readSyncStatus` (`lib/cnes-sync-scheduler.js`).
- Produces:
  - `api/cnes/sync-status.js`: exporta default `handler` e `createSyncStatusHandler`.
  - `server.js`: rotas autenticadas `GET /api/cnes/sync-status` (tier `proxy`) e `POST /api/cnes/sincronizar` (tier `write`).
  - `vercel.json`: adiciona `"api/cnes/sync-status.js": { "includeFiles": "data/cnes-encrypted/**" }` em `functions`.

- [ ] **Step 1: Escrever testes que falham em `test/cnes-vercel-api.test.js` e `test/server-cnes-static-access.test.js`**

Em `test/cnes-vercel-api.test.js`:
```js
const { createSyncStatusHandler } = require('../api/cnes/sync-status');

test('sync-status Vercel exige token e retorna competência vigente do manifesto cifrado', async () => {
    const root = createStoreRoot();
    const encryptedDir = path.join(root, 'data', 'cnes-encrypted');
    fs.mkdirSync(encryptedDir, { recursive: true });
    fs.writeFileSync(path.join(encryptedDir, 'manifest.json'), JSON.stringify({
        schema_version: 1,
        scope: { municipality_ibge: '210120', uf: 'MA' },
        active_competence: '202610',
        competencies: {
            '202610': { status: 'published', revision: 1, published_at: '2026-11-30T10:00:00Z', source: 'DATASUS_S3_MIRROR', counts: { establishments: 118 }, coverage: { st: true, pf: true } }
        }
    }));

    const unauthorized = createSyncStatusHandler({
        rootDir: root,
        authorizeRequest: async () => ({ authorized: false, code: 'CNES_AUTH_REQUIRED' })
    });
    const unauthRes = await request(unauthorized, { url: '/api/cnes/sync-status' });
    assert.equal(unauthRes.status, 401);

    const authorized = createSyncStatusHandler({
        rootDir: root,
        authorizeRequest: async () => ({ authorized: true })
    });
    const okRes = await request(authorized, { url: '/api/cnes/sync-status', authorization: 'Bearer user-session' });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.activeCompetence, '202610');
    assert.equal(okRes.json.mode, 'ci_scheduled');
    assert.equal(okRes.json.competencias[0].codigo, '202610');
    assert.equal(okRes.json.competencias[0].vigente, true);
});
```

Em `test/server-cnes-static-access.test.js`:
```js
test('bloqueia sync-status e sincronizar sem sessão autenticada', async () => {
    const statusRes = await fetch(`http://localhost:${TEST_PORT}/api/cnes/sync-status`);
    assert.equal(statusRes.status, 401);
    assert.equal((await statusRes.json()).code, 'CNES_AUTH_REQUIRED');

    const triggerRes = await fetch(`http://localhost:${TEST_PORT}/api/cnes/sincronizar`, { method: 'POST' });
    assert.equal(triggerRes.status, 401);
    assert.equal((await triggerRes.json()).code, 'CNES_AUTH_REQUIRED');
});
```

- [ ] **Step 2: Rodar os testes para confirmar falha (RED)**

Run: `node --test test/cnes-vercel-api.test.js test/server-cnes-static-access.test.js`
Expected: FAIL (`Cannot find module '../api/cnes/sync-status'` e status 404/diferente em `server.js`).

- [ ] **Step 3: Criar `api/cnes/sync-status.js`, atualizar `vercel.json` e adicionar rotas em `server.js`**

1. Criar `api/cnes/sync-status.js` seguindo exatamente o estilo de `api/cnes/municipio.js`:
   - Valida `GET`, chama `authorizeRequest(req)`, lê `readEncryptedCatalog({ root: rootDir })`, constrói `competencias` ordenadas decrescentemente e retorna `200` com `{ activeCompetence, competencias, lastPublishedAt, sourceOrigin, mode: 'ci_scheduled', schedulerEnabled: true }`.
2. Atualizar `vercel.json`: incluir `"api/cnes/sync-status.js": { "includeFiles": "data/cnes-encrypted/**" }` em `functions`, sem alterar `rewrites`.
3. Atualizar `server.js`:
   - Importar `readSyncStatus` de `./lib/cnes-sync-scheduler`.
   - Em `getRateLimitPolicy`: adicionar `pathname === '/api/cnes/sincronizar'` ao tier `write` e `pathname === '/api/cnes/sync-status'` ao tier `proxy`.
   - Adicionar handlers para `GET /api/cnes/sync-status` (lê manifesto publicado via `readPublishedSnapshotDetails(__dirname)` + `globalCnesSyncScheduler?.getStatus() || readSyncStatus(__dirname)`) e `POST /api/cnes/sincronizar` (se `globalCnesSyncScheduler` ativo, executa `await globalCnesSyncScheduler.run()` ou responde `409`/`200` com estado atualizado; se desabilitado/sem Python, retorna `503 CNES_SYNC_DISABLED`).

- [ ] **Step 4: Rodar os testes e confirmar aprovação (GREEN)**

Run: `node --test test/cnes-vercel-api.test.js test/server-cnes-static-access.test.js test/server-rate-limit.test.js`
Expected: PASS.

- [ ] **Step 5: Commit da Task 3**

```bash
git add api/cnes/sync-status.js vercel.json server.js test/cnes-vercel-api.test.js test/server-cnes-static-access.test.js
git commit -m "feat(cnes): adicionar endpoints sync-status e sincronizar local e Vercel"
```

---

### Task 4: Frontend `cnes-module.js` — Visibilidade diária, correção de header auth e remoção de hardcodes

**Files:**
- Modify: `code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js`
- Test: `test/cnes-module-bacabal.test.js`

**Interfaces:**
- Consumes: `/api/cnes/estabelecimentos`, `/api/cnes/sync-status`, `/api/cnes/sincronizar`, `fetchCnesPublicado`.
- Produces:
  - `buildCnesAuthHeaders()` compartilhado por `fetchCnesPublicado`, `calcularMovimentacoes`, `carregarSyncStatus` e `verificarAtualizacaoCnesAgora`.
  - `state.syncStatus`, `state.syncCheckInProgress`, `window.CnesModule.verificarAtualizacaoCnesAgora()`.
  - Pílula discreta de verificação diária no cabeçalho + bloco informativo/botão "Verificar Atualização Agora" no modal de competências.

- [ ] **Step 1: Escrever testes que falham em `test/cnes-module-bacabal.test.js`**

Adicionar testes em `test/cnes-module-bacabal.test.js`:
```js
test('calcularMovimentacoes envia Authorization Bearer ao buscar competência anterior de Bacabal', async () => {
    const requested = [];
    const view = { innerHTML: '' };
    const context = {
        window: {
            MUNICIPIOS_BR: { MA: ['BACABAL'] },
            SupabaseConfig: { getClient: () => null, getAnonKey: () => 'anon-token-test' }
        },
        document: { getElementById: id => id === 'viewCnes' ? view : null },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async (url, opts) => {
            requested.push({ url, auth: opts?.headers?.Authorization || '' });
            const comp = new URL(url, 'http://localhost').searchParams.get('competencia') || '202610';
            if (url.startsWith('/api/cnes/sync-status')) {
                return {
                    ok: true,
                    json: async () => ({
                        activeCompetence: '202610',
                        mode: 'local_scheduler',
                        schedulerEnabled: true,
                        lastCheckAt: '2026-11-30T10:00:00Z'
                    })
                };
            }
            const payload = published(comp, comp === '202610' ? 40 : 20, [
                { codigo: '202610', label: '10/2026', vigente: true },
                { codigo: '202609', label: '09/2026', vigente: false }
            ]);
            return { ok: true, status: 200, json: async () => payload };
        }
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);

    await context.window.CnesModule.carregarDados();
    await context.window.CnesModule.abrirMovimentacoes();

    const prevCall = requested.find(item => item.url.includes('competencia=202609'));
    assert.ok(prevCall, 'Deve consultar competência anterior 202609');
    assert.equal(prevCall.auth, 'Bearer anon-token-test');
    assert.match(view.innerHTML, /Auto 24h|Verificação automática/i);
});

test('modal de competências exibe botão de verificação manual no servidor local e aciona POST /api/cnes/sincronizar', async () => {
    const calls = [];
    const view = { innerHTML: '' };
    let activeComp = '202609';
    const context = {
        window: {
            MUNICIPIOS_BR: { MA: ['BACABAL'] },
            SupabaseConfig: { getClient: () => null, getAnonKey: () => 'anon-token-test' }
        },
        document: { getElementById: id => id === 'viewCnes' ? view : null },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async (url, opts = {}) => {
            calls.push({ url, method: opts.method || 'GET', auth: opts.headers?.Authorization || '' });
            if (url.startsWith('/api/cnes/sync-status')) {
                return {
                    ok: true,
                    json: async () => ({
                        activeCompetence: activeComp,
                        mode: 'local_scheduler',
                        schedulerEnabled: true,
                        lastCheckAt: '2026-11-30T09:00:00Z'
                    })
                };
            }
            if (url === '/api/cnes/sincronizar') {
                activeComp = '202610';
                return {
                    ok: true,
                    json: async () => ({
                        success: true,
                        changed: true,
                        syncStatus: { activeCompetence: '202610', mode: 'local_scheduler', schedulerEnabled: true, lastCheckAt: '2026-11-30T10:05:00Z' }
                    })
                };
            }
            const payload = published(activeComp, 30, [
                { codigo: activeComp, label: activeComp === '202610' ? '10/2026' : '09/2026', vigente: true }
            ]);
            return { ok: true, status: 200, json: async () => payload };
        }
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);

    await context.window.CnesModule.carregarDados();
    context.window.CnesModule.abrirModalCompetencia();
    assert.match(view.innerHTML, /Verificar Atualização Agora/);

    await context.window.CnesModule.verificarAtualizacaoCnesAgora();
    const syncCall = calls.find(c => c.url === '/api/cnes/sincronizar' && c.method === 'POST');
    assert.ok(syncCall);
    assert.equal(syncCall.auth, 'Bearer anon-token-test');
    assert.match(view.innerHTML, /10\/2026/);
});
```

- [ ] **Step 2: Rodar `test/cnes-module-bacabal.test.js` para confirmar falha (RED)**

Run: `node --test test/cnes-module-bacabal.test.js`
Expected: FAIL (`prevCall.auth` vazio / `verificarAtualizacaoCnesAgora is not a function`).

- [ ] **Step 3: Atualizar `code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js`**

- Extrair `buildCnesAuthHeaders()` (usado por `fetchCnesPublicado`, `carregarSyncStatus`, `verificarAtualizacaoCnesAgora` e `calcularMovimentacoes`).
- Em `state`: adicionar `syncStatus: null` e `syncCheckInProgress: false`.
- Em `carregarDados()`: após carregar Bacabal com sucesso, chamar `carregarSyncStatus()` em paralelo/silencioso (`try/catch`, não bloqueia se retornar 404 em ambiente legado).
- Em `calcularMovimentacoes()`:
  - Usar `fetchCnesPublicado('/api/cnes/estabelecimentos?...')` em vez de `fetch()` sem headers.
  - Não usar `'202607'` / `'07/2026'` fixo quando não houver `competencias[index + 1]`: só tenta buscar anterior se houver `previous?.codigo` ou `prevComp` calculado a partir do mês anterior ao `state.competenciaAtiva`.
- Em `exportarXls()` e fallback Supabase de Bacabal: substituir literais `'08/2026'` e `'202608'` / lista fixa por resolução dinâmica da competência ativa ou ordenação das competências retornadas pelo Supabase.
- Em `render()` (`.cnes-meta-pills`) e `renderModalCompetencias()`: exibir pílula/resumo de verificação automática (`Auto 24h` / data formatada pt-BR) e botão **"Verificar Atualização Agora"** no modal quando `mode === 'local_scheduler'`, expondo `verificarAtualizacaoCnesAgora` no objeto `window.CnesModule`.

- [ ] **Step 4: Rodar `test/cnes-module-bacabal.test.js` e `scripts/tests/cnes-auto-bpa.test.cjs` (GREEN)**

Run: `node --test test/cnes-module-bacabal.test.js scripts/tests/cnes-auto-bpa.test.cjs`
Expected: PASS.

- [ ] **Step 5: Commit da Task 4**

```bash
git add code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js test/cnes-module-bacabal.test.js
git commit -m "feat(cnes-ui): corrigir auth em movimentacoes, remover hardcodes e exibir sync diario"
```

---

### Task 5: Workflow diário do GitHub Actions e desbloqueio de `.github/`

**Files:**
- Modify: `.gitignore`
- Create: `.github/workflows/cnes-daily-sync.yml`
- Test: `test/cnes-daily-workflow.test.js` (validação estrutural do YAML e `.gitignore`)

- [ ] **Step 1: Escrever teste de contrato para `.github/workflows/cnes-daily-sync.yml` e `.gitignore` em `test/cnes-daily-workflow.test.js`**

```js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('workflow diario CNES existe, nao esta ignorado no gitignore e usa secrets seguros', () => {
    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    assert.doesNotMatch(gitignore, /^\s*\.github\/?\s*$/m);

    const workflowPath = path.join(root, '.github', 'workflows', 'cnes-daily-sync.yml');
    assert.equal(fs.existsSync(workflowPath), true);
    const yml = fs.readFileSync(workflowPath, 'utf8');
    assert.match(yml, /schedule:/);
    assert.match(yml, /cron:\s*['"]0 9 \* \* \*['"]/);
    assert.match(yml, /workflow_dispatch:/);
    assert.match(yml, /workers\/cnes-sync\/cnes_sync\.py sync/);
    assert.match(yml, /scripts\/package_cnes_encrypted\.js/);
    assert.match(yml, /secrets\.CNES_SNAPSHOT_KEY/);
    assert.match(yml, /data\/cnes-encrypted\//);
});
```

- [ ] **Step 2: Rodar o teste para confirmar falha (RED)**

Run: `node --test test/cnes-daily-workflow.test.js`
Expected: FAIL (`.github/` ainda está no `.gitignore` e o arquivo `.yml` não existe).

- [ ] **Step 3: Atualizar `.gitignore` e criar `.github/workflows/cnes-daily-sync.yml`**

1. Remover `.github/` (e o comentário `# GitHub Actions workflows (requer permissão workflow separada)`) de `.gitignore`.
2. Criar `.github/workflows/cnes-daily-sync.yml`:
   - `name: CNES Daily Sync`
   - `on`: `schedule` (`cron: '0 9 * * *'`) e `workflow_dispatch`.
   - `permissions`: `contents: write`.
   - `concurrency`: `group: cnes-daily-sync`, `cancel-in-progress: false`.
   - Passos:
     - `actions/checkout@v4`
     - `actions/setup-python@v5` (`python-version: '3.12'`, `cache: 'pip'`, `cache-dependency-path: workers/cnes-sync/requirements.txt`)
     - `actions/setup-node@v4` (`node-version: '22'`)
     - Validar `CNES_SNAPSHOT_KEY` presente (falhar com mensagem clara se vazio)
     - Instalar deps Python: `python -m pip install -r workers/cnes-sync/requirements.txt`
     - Executar `python workers/cnes-sync/cnes_sync.py sync`
     - Executar `node scripts/package_cnes_encrypted.js` com `env: CNES_SNAPSHOT_KEY: ${{ secrets.CNES_SNAPSHOT_KEY }}`
     - Upload condicional para Supabase (`if: env.SUPABASE_URL != '' && env.SUPABASE_SERVICE_ROLE_KEY != ''`) rodando `node scripts/upload_cnes_snapshots_supabase.js`
     - Verificar `git status --porcelain data/cnes-encrypted/`; se não vazio: rodar `node --test test/cnes-encrypted-store.test.js test/cnes-vercel-api.test.js`, configurar `git user.name`/`git user.email`, fazer `git add data/cnes-encrypted/`, `git commit -m "chore(cnes): atualizar snapshots cifrados"`, `git push`.

- [ ] **Step 4: Validar YAML com Python e rodar o teste Node (GREEN)**

Run: `.venv\Scripts\python.exe -c "import yaml, pathlib; yaml.safe_load(pathlib.Path('.github/workflows/cnes-daily-sync.yml').read_text(encoding='utf-8'))"` e `node --test test/cnes-daily-workflow.test.js`
Expected: PASS.

- [ ] **Step 5: Commit da Task 5**

```bash
git add .gitignore .github/workflows/cnes-daily-sync.yml test/cnes-daily-workflow.test.js
git commit -m "ci(cnes): adicionar verificacao diaria automatica via GitHub Actions"
```

---

### Task 6: Publicação real de `10/2026` (`202610`), empacotamento cifrado e verificação completa

**Files:**
- Generated/Modified (gitignored): `data/cnes/**`, `code_sandbox_light_git_fe61910d_1781185357/cnes_data/auto/**`
- Modified (versioned): `data/cnes-encrypted/**`

- [ ] **Step 1: Executar sincronização real da competência mais recente (`10/2026`)**

Run: `.venv\Scripts\python.exe workers/cnes-sync/cnes_sync.py sync`
Expected: Exit code `0`, JSON com `"status": "published"`, `"competence": "202610"`, `"source": "DATASUS_S3_MIRROR"` (ou `"DATASUS_FTP"` se voltar), `data/cnes/manifest.json` e `code_sandbox_light_git_fe61910d_1781185357/cnes_data/auto/manifest.json` com `"active_competence": "202610"`.

- [ ] **Step 2: Empacotar snapshots cifrados (incluindo `202609` e `202610`)**

Run: `node scripts/package_cnes_encrypted.js`
Expected: Exit code `0`, `{"status":"packaged","competencies":["202606","202607","202608","202609","202610"]}` e `data/cnes-encrypted/manifest.json` com `"active_competence": "202610"`.

- [ ] **Step 3: Executar toda a suíte de testes Python + Node CNES e `git diff --check`**

Run:
- `.venv\Scripts\python.exe -m unittest discover workers/cnes-sync/tests -v`
- `node --test test/cnes-*.test.js test/server-cnes-static-access.test.js test/server-rate-limit.test.js scripts/tests/cnes-auto-bpa.test.cjs`
- `git diff --check`
Expected: 100% PASS, zero erros de whitespace ou regressões.

- [ ] **Step 4: Commit dos blobs cifrados atualizados (`data/cnes-encrypted/`)**

```bash
git add data/cnes-encrypted/
git commit -m "data(cnes): publicar competencia 10/2026 nos envelopes cifrados"
```

---

## Self-Review Checklist
- [x] Todos os requisitos da spec (`docs/superpowers/specs/2026-11-30-cnes-auto-sync-design.md`) cobertos pelas Tasks 1–6.
- [x] Zero placeholders ou instruções vagas.
- [x] Assinaturas consistentes entre Tasks 1, 2, 3, 4 e 5 (`readSyncStatus`, `createSyncStatusHandler`, `discover_cnes_files`, `CNES_SNAPSHOT_KEY`).
