# Design — Filtros Multi-Select Globais (Abordagem 1)

**Data:** 2026-12-02  
**Status:** Aguardando aprovação do usuário

## Objetivo
Permitir seleção múltipla em **todos os 6 filtros** da barra superior (`Ano`, `Competência`, `Unidade`, `Procedimento`, `Profissional (CBO)` e `Status`), mantendo o visual compacto da grade de filtros, exibindo os **nomes completos** selecionados na barra `Selecionado:` e nos relatórios PDF, e aplicando as seleções múltiplas em todos os painéis e exportações.

---

## Arquitetura e Fluxo de Dados

### 1. Componente Visual `MultiSelectFilter` (`index.html`, `css/style.css`, `js/app.js`)
- Os `<select>` existentes (`#filterAno`, `#filterMes`, `#filterUnidade`, `#filterProcedimento`, `#filterCbo`, `#filterStatus`) permanecem no DOM como fonte de dados sincronizada (`hidden`/`sr-only`), preservando compatibilidade com `populateFilterUnidades`, `populateFilterProcedimentosCbo`, `populateFilterMesAno`, `setFilterStatus` e testes existentes.
- Cada `.select-wrapper` recebe o componente `.ms-filter`:
  - **Trigger (`.ms-trigger`):** exibe `Todos`/`Todas` (0 marcados), o texto do item (1 marcado) ou `N selecionados` (2+ marcados), com `title` contendo os nomes completos.
  - **Dropdown (`.ms-dropdown`):**
    - Campo de busca interno (`🔍 Buscar...`) filtrando opções por código/nome;
    - Ações rápidas **`Todos`** e **`Limpar`**;
    - Lista rolável (`max-height: 260px`) com checkboxes para cada opção válida (excluindo `'all'`).
- Apenas 1 dropdown permanece aberto por vez; clique fora ou `Escape` fecha o painel.
- Alterar checkboxes atualiza `updateFilterSummary()` imediatamente; a filtragem dos dados dispara ao clicar em **`Aplicar`** (ou **`Limpar`**).

### 2. Estado `APP_STATE.filters` e Normalização (`js/app.js`)
- Cada campo em `APP_STATE.filters` (`ano`, `mes`, `unidade`, `procedimento`, `cbo`, `status`) armazena `'all'` (quando vazio) ou `string[]` (quando houver 1 ou mais itens marcados).
- Helper compartilhado `normalizeFilterList(val)`:
  - `'all'`, `''`, `null`, `undefined`, `[]` → `[]`
  - string única → `[val]`
  - array → itens únicos válidos diferentes de `'all'`
- `setFilterStatus(status)` seleciona `[status]` no multi-select correspondente, sincroniza o trigger/checkbox e aciona `aplicarFiltros()`.

### 3. Motor de Filtragem `getFilteredData()` (`js/app.js`)
- **Modo detalhado (`hasLinhas`):** filtra `linhas` com `Set.has(...)` para múltiplos valores em `ano`, `mes`, `unidade`, `procedimento` e `cbo`, e aplica múltiplos valores de `status` sobre as unidades agregadas (`statuses.includes(...)`).
- **Modo fallback legado (sem `linhas`):** filtra `dts` por múltiplos `ano`/`mes` e calcula a interseção de `validUnitIds` considerando múltiplas `unidade`s e múltiplos `status`.
- **Cabeçalho de competência e pílulas `Selecionado:`:**
  - `updateFilterSummary()` lista todos os nomes completos separados por vírgula (`Unidade: NOME A, NOME B`) dentro de `.selected-pill-item`, permitindo quebra organizada (`flex-wrap: wrap`).

### 4. Integração com Exportações PDF (`js/export.js`)
- `getActiveExportFilters()` utiliza `normalizeFilterList` e `getSelectedLabels` para gerar a lista completa dos nomes selecionados em cada categoria de filtro, tanto para o nome do arquivo quanto para o cabeçalho.
- `_collectMensalSigtapLinhas(d)` passa a filtrar múltiplos valores de `ano`, `mes`, `unidade` e `cbo`, fazendo com que **Subgrupo em PDF** e **Subgrupo por Unidade** (incluindo a última página consolidada) respeitem todas as seleções múltiplas.
- `drawUnifiedHeader` já suporta quebra automática de linha e expansão vertical dinâmica (inclusive 4ª linha dedicada quando >2 filtros ativos), garantindo que listas extensas de nomes completos nunca ultrapassem os limites do cabeçalho azul.

---

## Arquivos Impactados
- `code_sandbox_light_git_fe61910d_1781185357/css/style.css` — estilos de `.ms-filter`, `.ms-trigger`, `.ms-dropdown`, busca e checkboxes.
- `code_sandbox_light_git_fe61910d_1781185357/js/app.js` — componente `MultiSelectFilter`, `normalizeFilterList`, `aplicarFiltros`, `limparFiltros`, `updateFilterSummary`, `getFilteredData`, `setFilterStatus` e funções `populateFilter*`.
- `code_sandbox_light_git_fe61910d_1781185357/js/export.js` — suporte a arrays de filtros em `getActiveExportFilters` e `_collectMensalSigtapLinhas`.
- `code_sandbox_light_git_fe61910d_1781185357/index.html` — atualização de cache-busting (`?v=`).
- `scripts/tests/sigtap-cbo-parser-export.test.cjs` — testes unitários para multi-seleção, nomes completos e exportação PDF filtrada.
