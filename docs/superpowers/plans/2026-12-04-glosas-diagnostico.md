# Novo Módulo de Glosas com Diagnóstico Cruzado — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remover os dois gráficos do menu Glosas, preservar o motivo oficial de glosa na importação/agregação e construir um módulo interativo (`GlosasModule`) com heatmap clicável, 3 abas analíticas, filtros locais, Drawer de diagnóstico cruzado (SIA/SUS + BPA + SIGTAP + CNES + Teto MAC) e exportação detalhada.

**Architecture:** `Parser.parseFixedWidth` passa a guardar `situacao`/`motivoGlosa` e `aggregateLinhas` consolida `glosasDetalhadas` (Unidade × Competência × Procedimento × CBO × Motivo). Um novo módulo isolado `js/glosas-module.js` (estilizado por `css/glosas.css`) assume a renderização da `#section-glosas`, o motor de diagnóstico/cruzamento e o Drawer, integrando-se ao `app.js` e `export.js`.

**Tech Stack:** Vanilla JavaScript (ES6+), HTML5, CSS3, Node.js `node:test` + `vm` para testes unitários/estruturais, `ExcelJS` / `ArgosExcelHeader` / `XLSX` / `jsPDF`.

**Spec:** `docs/superpowers/specs/2026-12-04-glosas-diagnostico-design.md`

## Global Constraints
- Não alterar arquivos que já possuem modificações não relacionadas (`comparativos-module.js`, `comparativos-gerenciais.test.cjs`, nem blocos não relacionados de `style.css`/`index.html`).
- Nunca fabricar motivos de glosa ou vínculos CNES quando os dados não existirem na base importada/carregada; exibir estado explícito de ausência.
- Seguir TDD estrito: escrever o teste que falha primeiro, validar a falha (RED), implementar o código mínimo para passar (GREEN) e validar toda a suíte.
- Números financeiros/quantitativos em tabelas e KPIs devem usar alinhamento tabular (`mono` / `tabular-nums`).

---

### Task 1: Preservar `situacao` e `motivoGlosa` no `Parser` e no `repairDataset`

**Files:**
- Modify: `code_sandbox_light_git_fe61910d_1781185357/js/parser.js`
- Test: `scripts/tests/glosas-diagnostico.test.cjs`

**Interfaces:**
- Produces em `linhaFato`: `situacao: string`, `motivoGlosa: string` (vazio quando não há glosa; texto normalizado de `numMatch[5]` quando `qtGlos > 0 || vlGlos > 0`).
- Produces em `Parser.repairDataset(ds)`: reprocessa `ds.conteudoOriginal` quando `ds.linhas` possuir itens glosados sem campo `situacao`.

- [ ] **Step 1: Criar `scripts/tests/glosas-diagnostico.test.cjs` com o teste que falha para `Parser.parseFixedWidth` e `repairDataset`**
- [ ] **Step 2: Rodar `node --test scripts/tests/glosas-diagnostico.test.cjs` e confirmar que falha (RED)**
- [ ] **Step 3: Atualizar `Parser.parseFixedWidth`, `normalizeRows` e `repairDataset` em `parser.js`**
- [ ] **Step 4: Rodar `node --test scripts/tests/glosas-diagnostico.test.cjs` e `scripts/tests/sigtap-cbo-parser-export.test.cjs` (GREEN)**

---

### Task 2: Agregar `glosasDetalhadas` e métricas de glosa por Procedimento/CBO em `app.js`

**Files:**
- Modify: `code_sandbox_light_git_fe61910d_1781185357/js/app.js` (funções `aggregateLinhas`, `getEmptyData`, `getFilteredData`, `buildAggregatedData`)
- Test: `scripts/tests/glosas-diagnostico.test.cjs`

**Interfaces:**
- Produces em `aggregateLinhas(...)` e `getFilteredData()`: `glosasDetalhadas: Array<{ uId, uCnes, uNome, cmp, mes, proc, procDesc, cbo, cboDesc, situacao, motivo, qtdApresentada, qtdAprovada, qtdGlosada, valApresentado, valAprovado, valGlosado }>`.
- Produces em `pMap[proc]` e `cboMap[cbo]`: campos adicionais `qtdApresentada`, `qtdGlosada`, `valApresentado`, `valGlosado`.

- [ ] **Step 1: Adicionar teste em `scripts/tests/glosas-diagnostico.test.cjs` validando `aggregateLinhas` com glosas multi-unidade, multi-proc e multi-CBO**
- [ ] **Step 2: Rodar o teste e confirmar falha (RED)**
- [ ] **Step 3: Atualizar `aggregateLinhas`, `getEmptyData`, `getFilteredData` e `buildAggregatedData` em `app.js`**
- [ ] **Step 4: Rodar `node --test scripts/tests/glosas-diagnostico.test.cjs` e `scripts/tests/filtros-multiselect.test.cjs` (GREEN)**

---

### Task 3: Criar `GlosasModule` (`js/glosas-module.js`) com Diagnóstico Técnico e Cruzamento SIGTAP / CNES / Teto MAC

**Files:**
- Create: `code_sandbox_light_git_fe61910d_1781185357/js/glosas-module.js`
- Test: `scripts/tests/glosas-diagnostico.test.cjs`

**Interfaces:**
- Produces `window.GlosasModule`:
  - `diagnosticarMotivo(motivo)` → `{ categoria, titulo, explicacao, acaoCorretiva, severidade, isFallback }`
  - `cruzarContexto(item, options)` → `{ sigtap, cnes, tetoMac }`
  - `buildViewModel(data, localFilters)` → `{ kpis, heatmap, porUnidade, porMotivo, porProcedimentoCbo, opcoesFiltros }`
  - `render(data)`, `setTab(tab)`, `setFilter(key, val)`, `abrirDrawer(scope)`, `fecharDrawer()`, `exportarExcel(scope)`

- [ ] **Step 1: Escrever testes unitários para `diagnosticarMotivo`, `cruzarContexto` e `buildViewModel` (incluindo fallback sem CNES/motivo)**
- [ ] **Step 2: Rodar testes e confirmar falha (RED)**
- [ ] **Step 3: Implementar `code_sandbox_light_git_fe61910d_1781185357/js/glosas-module.js`**
- [ ] **Step 4: Rodar testes e confirmar aprovação (GREEN)**

---

### Task 4: Remover os 2 gráficos, atualizar `#section-glosas`, estilizar `css/glosas.css` e conectar `app.js` / `charts.js` / `export.js`

**Files:**
- Create: `code_sandbox_light_git_fe61910d_1781185357/css/glosas.css`
- Modify: `code_sandbox_light_git_fe61910d_1781185357/index.html` (`#section-glosas`, `<link>` e `<script>` do módulo)
- Modify: `code_sandbox_light_git_fe61910d_1781185357/js/charts.js` (remover `renderGlosasUnidades` e `renderGlosasMensal`)
- Modify: `code_sandbox_light_git_fe61910d_1781185357/js/app.js` (`renderDashboardGlosas` delegando para `GlosasModule.render(d)`)
- Modify: `code_sandbox_light_git_fe61910d_1781185357/js/export.js` (incluir motivo principal e aba de detalhamento nas exportações de Glosas)
- Test: `scripts/tests/glosas-diagnostico.test.cjs`

- [ ] **Step 1: Adicionar testes estruturais de HTML/Charts/Exportação em `scripts/tests/glosas-diagnostico.test.cjs`**
- [ ] **Step 2: Rodar teste e confirmar falha (RED)**
- [ ] **Step 3: Criar `css/glosas.css` e atualizar `index.html`, `charts.js`, `app.js` e `export.js`**
- [ ] **Step 4: Rodar toda a suíte relevante em `scripts/tests/` e verificar 100% de aprovação (GREEN)**
