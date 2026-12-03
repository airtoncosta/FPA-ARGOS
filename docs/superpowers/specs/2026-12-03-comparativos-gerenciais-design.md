# Design — Comparativos Gerenciais (Sala de Situação)

**Data:** 2026-12-03  
**Status:** Aprovado pelo usuário

## Objetivo
Criar uma nova aba dedicada no FPA-ARGOS (**Comparativos Gerenciais / Sala de Situação**) para apoiar a gestão junto à Secretaria Municipal de Saúde com comparativos visuais e analíticos entre **Unidades**, **Valores**, **Subgrupos/Grupos SIGTAP** e **Competências (Evolução Temporal)**, incluindo **Modo Apresentação em Tela Cheia** e exportações executivas em **PDF** e **Excel (`.xlsx`)**.

---

## 1. Arquitetura e Fluxo de Dados

### 1.1 Módulos Desacoplados (`Abordagem 1`)
- `code_sandbox_light_git_fe61910d_1781185357/js/comparativos-engine.js`: motor puro de cálculo multidimensional (sem dependência de DOM), compatível com browser e testes Node (`node:test` + `node:vm`).
- `code_sandbox_light_git_fe61910d_1781185357/js/comparativos-module.js`: controlador da UI `#section-comparativos`, gráficos `Chart.js 4.4`, matriz heatmap interativa, drill-down de procedimentos, Modo Apresentação em 5 slides e exportação PDF/Excel.

### 1.2 Integração com `app.js`
- `aggregateLinhas()` e `getFilteredData()` passam a anexar `linhas` (linhas já filtradas pelos 6 filtros multi-select globais em `#filter-bar`: Ano, Competência, Unidade, Procedimento, CBO e Status).
- No fallback legado (datasets sem `linhas`), `getFilteredData()` retorna `linhas: []` e o módulo exibe o comparativo de Unidades e Evolução Mensal disponíveis via `d.unidades` / `d.faturamentoMensal`, exibindo alerta contextual informando que o cruzamento detalhado *Unidade × Subgrupo* exige reimportação do TXT SIA/SUS.
- `navigateTo('comparativos')` mantém `#filter-bar` visível e aciona `ComparativosModule.init()` / `render(getFilteredData())`.
- `renderAll(d)` aciona `ComparativosModule.render(d)` para manter a Sala de Situação sincronizada com os filtros globais.

### 1.3 Estruturas Calculadas por `ComparativosEngine`
1. **Comparativo por Unidade (`buildComparativoUnidades`):**
   - `qtdApresentada`, `qtdAprovada`, `qtdGlosada`, `valApresentado`, `valAprovado`, `valGlosado`, `pctAprovacaoVal`, `pctAprovacaoQtd`, `pctParticipacao`, `ticketMedio`, `status`.
2. **Matriz Unidade × Subgrupo/Grupo SIGTAP (`buildMatrizUnidadeSubgrupo`):**
   - Suporta nível **Subgrupo (4 dígitos)** via `SIGTAP_SUBGRUPOS` e nível **Grupo (2 dígitos)** via `SIGTAP_GRUPOS` (`01` a `08`).
   - Cada célula mantém métricas de valor, quantidade, `% da Unidade`, `% do Subgrupo` e lista agregada de procedimentos para drill-down.
3. **Comparativo Temporal (`buildComparativoTemporal`):**
   - Ordena competências (`MM/AAAA`) cronologicamente.
   - Calcula `Competência Base (A)` vs `Competência Comparada (B)` com `deltaAbs` e `deltaPct` (`null` com flag `novo: true` quando `base === 0 && comp > 0`) por Unidade e por Subgrupo/Grupo, além da série mensal por Unidade.
4. **Insights Gerenciais Automáticos (`buildInsightsGerenciais`):**
   - Destaca automaticamente: líder em faturamento, maior crescimento (`Δ %` / `Δ R$`), maior queda, unidade com maior glosa e subgrupo líder.

---

## 2. Interface Visual, Controles e Modo Apresentação

### 2.1 Controles Locais da Sala de Situação
- **Métrica em Foco:** `Valor Aprovado (R$)`, `Valor Apresentado (R$)`, `Valor Glosado (R$)`, `Quantidade Aprovada`, `% Aprovação`.
- **Nível SIGTAP:** `Subgrupos (4 dígitos)` ou `Grupos (2 dígitos)` + filtro rápido de subgrupos/grupos.
- **Unidades em Confronto:** atalhos (*Todas*, *Top 5*, *Top 10*, *Seleção Manual*) para focar de 2 a N unidades.
- **Comparativo Temporal:** seletores `Competência A (Base)` × `Competência B (Comparada)` preenchidos por padrão com as duas últimas competências disponíveis.
- **Ações:** `Modo Apresentação`, `PDF Executivo` e `Excel (.xlsx)`.

### 2.2 Blocos Visuais
1. **KPIs Executivos & Faixa de Insights Automáticos.**
2. **Confronto entre Unidades:** gráfico de Barras Agrupadas (*Apresentado × Aprovado × Glosado*) + gráfico de *Volume Financeiro × % Aprovação*.
3. **Unidades × Subgrupos SIGTAP:**
   - Gráfico de Barras Empilhadas (alternável entre valor absoluto e `100%` proporcional, exibindo Top N subgrupos + `Outros`).
   - Matriz Heatmap Interativa (`Unidade × Subgrupo`) com gradiente visual, toggle `R$` / `%`, totais marginais e clique na célula abrindo modal de procedimentos.
4. **Comparativo Temporal (`Comp. A` vs `Comp. B` + Evolução Mensal):** barras pareadas, linha multi-unidade e tabela de variação com badges verde/vermelho.

### 2.3 Modo Apresentação (Tela Cheia)
- Overlay fullscreen limpo (ocultando sidebar e menus operacionais), com cabeçalho institucional do município e navegação em **5 slides** (*Panorama & Insights*, *Confronto entre Unidades*, *Composição por Subgrupos*, *Matriz Heatmap*, *Comparativo Temporal*) via botões e teclado (`←`, `→`, `Esc`).

---

## 3. Exportações Executivas e Testes

### 3.1 PDF Executivo (`jsPDF` + `autoTable`)
- Formato A4 Paisagem reutilizando `PDFExport.drawUnifiedHeader()` e `getActiveExportFilters()`.
- Inclui KPIs, Insights, capturas em PNG dos gráficos (`canvas.toDataURL`), ranking comparativo entre Unidades, Matriz `Unidade × Subgrupo` (Top N + `Outros`) e tabela de Comparativo Temporal (quando houver ≥ 2 competências).

### 3.2 Excel Estruturado (`ExcelJS`)
- Workbook `.xlsx` formatado com 4 abas: `Resumo_Executivo`, `Comparativo_Unidades`, `Matriz_Unidade_Subgrupo` (100% dos subgrupos sem truncamento) e `Comparativo_Temporal`.

### 3.3 Testes (`node:test`)
- `scripts/tests/comparativos-gerenciais.test.cjs` cobrindo: exposição de `linhas` em `getFilteredData()`, cálculo de unidades, matriz `Unidade × Subgrupo` e `Unidade × Grupo`, comparativo temporal e divisão por zero, insights, fallback sem `linhas`, contrato UI/Modo Apresentação e mocks de exportação PDF/Excel.
