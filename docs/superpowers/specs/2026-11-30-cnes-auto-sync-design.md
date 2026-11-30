# CNES & Vínculos: atualização automática diária, fallback HTTP/S3 e sincronização contínua

**Data:** 30/11/2026  
**Status:** Design aprovado para revisão  
**Escopo:** Bacabal/MA (`210120`) como fonte definitiva oficial (`ST` + `PF`), aquisição multi-origem (FTP DATASUS + espelho HTTP/S3), empacotamento cifrado para Vercel, rotina diária local (`server.js`) e em nuvem (GitHub Actions), endpoints de status/disparo e interface em `cnes-module.js`.

---

## 1. Contexto e Diagnóstico

1. **Competência oficial mais recente:** em 30/11/2026, a competência **Definitiva** publicada pelo DATASUS nos grupos de disseminação `ST` e `PF` é **`10/2026` (`202610`)**, com `STMA2610.dbc` e `PFMA2610.dbc` disponíveis desde `18/11/2026`. A competência `11/2026` figura apenas como *Prévia* no `cnes2.datasus.gov.br`, sem arquivos `.dbc` definitivos.
2. **Causa da estagnação em `09/2026`:** o worker `workers/cnes-sync/cnes_sync.py` conecta exclusivamente via FTP (`ftp.datasus.gov.br:21`), que está inacessível por timeout (`WinError 10060`). Sem fallback HTTP/S3, o agendador diário do `server.js` falha silenciosamente e mantém `202609`.
3. **Descompasso local vs. Vercel:** `code_sandbox_light_git_fe61910d_1781185357/cnes_data/auto/manifest.json` está em `202609`, enquanto `data/cnes-encrypted/manifest.json` (empacotado para as Serverless Functions da Vercel em `api/cnes/`) permanece em `202608`.
4. **Lacuna na UI:** `calcularMovimentacoes()` em `code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js` consulta `/api/cnes/estabelecimentos` sem header `Authorization: Bearer`, há strings residuais fixas (`202608`/`08/2026`/`07/2026`) nos fallbacks e não há exibição do estado da verificação diária nem botão de checagem manual no menu.

---

## 2. Decisões Aprovadas

- **Critério de competência:** publicar exclusivamente competências **Definitivas** presentes com par completo (`ST` + `PF` em `.dbc`) para `MA` / Bacabal (`210120`). Não ingerir prévias de web scraping como base oficial.
- **Outros municípios (`ibge !== '210120'`):** mantêm o fluxo existente em `server.js` (cache local + consulta `apidadosabertos.saude.gov.br` + fallback parametrizado).
- **Estratégia de implantação:** Abordagem 1 — manter `api/cnes/municipio.js` lendo `data/cnes-encrypted/` empacotado no repositório e atualizar esses blobs automaticamente via `server.js` (local) e GitHub Actions diário (produção Vercel), com upload opcional ao Supabase (`cnes_snapshot_versions`).

---

## 3. Arquitetura de Aquisição Multi-Origem (`workers/cnes-sync/cnes_sync.py`)

### 3.1 Descoberta e Download Resiliente
- **Fonte primária (`DATASUS_FTP`):** conecta em `ftp.datasus.gov.br` via `pysus.api.ftp.client.FTP` com timeout reduzido configurável via `CNES_FTP_TIMEOUT_SECONDS` (padrão `15` segundos).
- **Fallback automático (`DATASUS_S3_MIRROR`):** em qualquer falha de conexão, timeout ou listagem no FTP, consulta o espelho HTTP S3 em `CNES_MIRROR_BASE_URL` (padrão `https://datasus-ftp-mirror.nyc3.cdn.digitaloceanspaces.com`) usando a API S3 `list-type=2`:
  - Prefixo `ST`: `CNES/200508_/Dados/ST/`
  - Prefixo `PF`: `CNES/200508_/Dados/PF/`
  - Suporte completo a paginação `IsTruncated` / `NextContinuationToken` na resposta XML.
- **Contrato único de validação e leitura:**
  - Os artefatos descobertos via S3 são convertidos para o mesmo formato de metadados (`name`, `group`, `state`, `year`, `month`, `size`, `modified`, `etag`, `url`).
  - O download HTTPS grava em `data/cnes/staging/<run_id>/<arquivo>.dbc`, lê os registros localmente pelo leitor `.dbc` do PySUS (`ExtensionFactory`), calcula o SHA-256 real do arquivo e alimenta exatamente o mesmo `normalize_tables(st_rows, pf_rows, competence)` e `publish_snapshot(...)`.
  - O manifesto registra `source` com a origem efetiva (`"DATASUS_FTP"` ou `"DATASUS_S3_MIRROR"`), preservando o formato público esperado por `lib/cnes-snapshot-store.js` e `lib/cnes-encrypted-store.js`.

### 3.2 Detecção de Novas Competências e Retificações
- Quando executado sem competência (`sync`), `latest_common_competence()` seleciona o maior `AAAAMM` de `MA` que possua ambos `ST` e `PF`.
- `_metadata_matches_existing()` normaliza datas (`LastModified` ISO UTC e timestamps FTP), compara `filename`, `size`, `modified` e `etag` (MD5 S3 sem aspas, quando presente).
- Se qualquer metadado divergir (por exemplo, retificação de `STMA2610.dbc` ou `PFMA2610.dbc` pelo DATASUS), o worker baixa os arquivos, calcula o `sha256` real e:
  - Se `source_signature` (`sha256` de `ST` e `PF`) mudou: publica automaticamente `revision + 1` e troca atomicamente o manifesto;
  - Se `source_signature` for idêntico: retorna `{"status": "unchanged", ...}` sem duplicar snapshots nem incrementar revisão.
- Qualquer erro de rede dupla (FTP e S3 indisponíveis), `.dbc` corrompido, coluna obrigatória ausente, competência divergente ou registro em quarentena aborta (`fail-closed`, exit code `2`) sem alterar o manifesto vigente.

---

## 4. Automação Diária Local, Empacotamento e API

### 4.1 Agendador Local (`lib/cnes-sync-scheduler.js` + `server.js`)
- Executa `cnes_sync.py sync` no arranque do `server.js` e a cada 24 horas (`intervalMs = 86_400_000`), bloqueando execuções concorrentes.
- Captura `stdout` JSON e `stderr` do worker Python e persiste atomicamente o estado operacional em `data/cnes/sync-status.json`:
  - `lastCheckAt`, `lastSuccessAt`, `nextCheckAt`, `running`, `status` (`published` | `republished` | `unchanged` | `failed`), `activeCompetence`, `revision`, `sourceOrigin`, `changed`, `packaged`, `lastError`.
- **Empacotamento cifrado automático pós-sync:** após um ciclo bem-sucedido (`published`, `republished`, ou sempre que `cnes_data/auto/manifest.json` tiver competência/revisão ausente em `data/cnes-encrypted/manifest.json`), o agendador resolve a chave (`process.env.CNES_SNAPSHOT_KEY` ou `data/cnes/.snapshot-key`) e chama `packageSnapshots({ root: rootDir, key })` de `lib/cnes-encrypted-store.js`. Se não houver chave local, registra aviso em `sync-status.json` sem derrubar o servidor HTTP.

### 4.2 Endpoints de Status e Disparo (`server.js` e `api/cnes/sync-status.js`)
- Todos protegidos por `globalCnesAuthorizer` (`Authorization: Bearer <token>`):
  - `GET /api/cnes/sync-status` (rate limit `proxy`, `server.js`): retorna `activeCompetence`, `competencias` publicadas no manifesto ativo, `schedulerEnabled`, `running`, `lastCheckAt`, `lastSuccessAt`, `nextCheckAt`, `status`, `sourceOrigin`, `lastError` e `mode: 'local_scheduler'`.
  - `POST /api/cnes/sincronizar` (rate limit `write`, `15 req/60s`, `server.js`): dispara `scheduler.run()` sob demanda (ou retorna `202`/`200` com `running: true` se já estiver em execução) e devolve o status atualizado + se houve mudança de competência/revisão.
  - `api/cnes/sync-status.js` (Vercel serverless, empacotando `data/cnes-encrypted/**` via `functions` em `vercel.json`): autentica via `createCnesAuthorizer()`, lê `data/cnes-encrypted/manifest.json` via `readEncryptedCatalog()`, e retorna `activeCompetence`, `competencias`, `lastPublishedAt` da competência vigente, `mode: 'ci_scheduled'` e `schedulerEnabled: true` (sem depender de Python na function).

---

## 5. Automação Diária em Nuvem (`.github/workflows/cnes-daily-sync.yml`)

- `.gitignore`: remover a entrada `.github/` para permitir versionamento do workflow (mantendo `data/cnes/`, `code_sandbox_light_git_fe61910d_1781185357/cnes_data/auto/`, `.venv/`, `.env` ignorados).
- Workflow `.github/workflows/cnes-daily-sync.yml`:
  - **Gatilhos:** `schedule` diário (`cron: '0 9 * * *'`, equivalente a `06:00 BRT`) + `workflow_dispatch`.
  - **Permissões:** `contents: write`.
  - **Etapas:**
    1. Checkout e setup Python `3.12` + `pip install -r workers/cnes-sync/requirements.txt` e Node `22`.
    2. Valida presença obrigatória de `secrets.CNES_SNAPSHOT_KEY` (falha explicitamente se ausente).
    3. Executa `python workers/cnes-sync/cnes_sync.py sync` (o runner baixa do FTP ou fallback S3 e gera `data/cnes/` e `cnes_data/auto/` em workspace efêmero).
    4. Executa `node scripts/package_cnes_encrypted.js` com `CNES_SNAPSHOT_KEY: ${{ secrets.CNES_SNAPSHOT_KEY }}`.
    5. Se `secrets.SUPABASE_URL` e `secrets.SUPABASE_SERVICE_ROLE_KEY` estiverem configurados, executa `node scripts/upload_cnes_snapshots_supabase.js`.
    6. Verifica alterações em `data/cnes-encrypted/` (`git status --porcelain data/cnes-encrypted/`). Se houver mudanças, executa `node --test test/cnes-encrypted-store.test.js test/cnes-vercel-api.test.js`, faz commit e `git push` apenas de `data/cnes-encrypted/`, disparando o redeploy automático da Vercel.

---

## 6. Frontend (`code_sandbox_light_git_fe61910d_1781185357/js/cnes-module.js`)

1. **Remoção de hardcodes obsoletos e correção de auth:**
   - `calcularMovimentacoes()` passa a chamar `fetchCnesPublicado(...)` na busca da competência anterior, garantindo o envio de `Authorization: Bearer`.
   - `calcularMovimentacoes()`, `exportarXls()` e fallback Supabase deixam de assumir `'202608'`, `'08/2026'` ou `'07/2026'` fixos; o fallback Supabase consulta ordenadamente a maior competência disponível quando o endpoint principal estiver inacessível.
2. **Visibilidade da verificação diária:**
   - `carregarDados()` (para Bacabal `210120`) busca em paralelo `GET /api/cnes/sync-status` via `fetchCnesPublicado()` (tolerante a falha silenciosa para não bloquear a tela).
   - O painel superior exibe uma pílula discreta de monitoramento (`Auto 24h` / data da última verificação ou publicação).
   - O modal **Escolher Competência do CNES** (`renderModalCompetencias()`) exibe o resumo da última verificação diária e um botão **"Verificar Atualização Agora"** que chama `POST /api/cnes/sincronizar` (quando `mode === 'local_scheduler'`), atualizando `state.syncStatus` e recarregando os dados automaticamente caso surja nova competência ou revisão.

---

## 7. Estratégia de Testes e Rollout Inicial

1. **Testes unitários e de contrato (TDD):**
   - `workers/cnes-sync/tests/test_cnes_sync.py`: fallback FTP timeout → S3 XML listing com paginação, detecção de revisão via ETag/size/modified + SHA-256, idempotência e falha dupla preservando manifesto.
   - `test/cnes-sync-scheduler.test.js`: persistência de `sync-status.json`, disparo de `packageSnapshots()` após mudança, tratamento de erro sem sobrescrever manifesto e bloqueio de concorrência.
   - `test/cnes-vercel-api.test.js` & `test/server-cnes-static-access.test.js`: contratos de `GET /api/cnes/sync-status` e `POST /api/cnes/sincronizar` (incluindo `401` sem sessão e leitura de manifesto cifrado na Vercel).
   - `test/cnes-module-bacabal.test.js`: competência ativa `202610`, envio de `Authorization` em `calcularMovimentacoes()` e renderização do status/botão de verificação diária.
2. **Carga inicial real:** executar `.venv\Scripts\python.exe workers/cnes-sync/cnes_sync.py sync` e `node scripts/package_cnes_encrypted.js` para publicar localmente e empacotar **`10/2026` (`202610`)** (além de `202609` nos envelopes cifrados), deixando a suite completa verde.
