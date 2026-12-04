# Design Spec: Novo Módulo de Glosas com Diagnóstico Cruzado

**Data:** 2026-12-04
**Status:** Aprovado pelo usuário
**Módulos envolvidos:** `parser.js`, `app.js`, `charts.js`, `index.html`, `export.js`, `js/glosas-module.js` (novo), `css/glosas.css` (novo)

---

## 1. Objetivo

Transformar a seção **Módulo de Glosas** (`#section-glosas`) de uma visão estática com dois gráficos genéricos em um **painel investigativo de auditoria SIA/SUS**, permitindo:
1. Remover os dois gráficos (`Top Unidades com Maior Glosa` e `Evolução Mensal das Glosas`).
2. Preservar o **motivo oficial de glosa/situação** extraído da Síntese SIA/SUS (`parser.js`), agregando glosas por **Unidade × Competência × Procedimento × CBO × Motivo**.
3. Manter o **Heatmap Unidade × Competência clicável** e organizar a análise em **3 abas** (`Por Unidade`, `Por Motivo da Glosa`, `Por Procedimento / CBO`) com **busca e filtros locais**.
4. Abrir um **Painel Lateral (Slide-Over Drawer)** ao clicar em qualquer linha ou célula do heatmap para inspecionar: unidade, procedimentos glosados, CBOs envolvidos, motivo oficial SIA/SUS, **explicação técnica + ação corretiva** e **cruzamento automático com SIGTAP, CNES vigente e Teto MAC**.
5. Exportar dossiê detalhado de glosas em **Excel (`.xlsx`)** e **PDF** (geral filtrado ou por unidade).

---

## 2. Arquitetura e Fluxo de Dados

### 2.1. Extração e Preservação no `Parser` (`code_sandbox_light_git_fe61910d_1781185357/js/parser.js`)
- Em `Parser.parseFixedWidth`:
  - `numMatch[5]` já captura o texto da situação/glosa ao final da linha (ex.: `APROVADO TOTALMENTE`, `PROCED.JA INFORMADO EM BPA-C`).
  - Salvar em cada `linhaFato`:
    - `situacao`: string normalizada (`.trim().replace(/\s+/g, ' ')`).
    - `motivoGlosa`: preenchido com `situacao` quando `qtdGlosada > 0 || valGlosado > 0`, caso contrário `''`.
- Em `Parser.repairDataset(ds)`:
  - Estender a condição de reparo para detectar também datasets com `conteudoOriginal` em que as `linhas` possuam glosa (`qtdGlosada > 0 || valGlosado > 0`) mas ainda não tenham `situacao` definida (`l.situacao === undefined`). Quando `conteudoOriginal` existir, reprocessar via `this.parseTXT(ds.conteudoOriginal)` para recuperar os motivos reais sem perda de dados.
  - Em `normalizeRows` (CSV), se existir coluna `motivo` / `situacao` / `ocorrência`, preservá-la na unidade/linha quando aplicável; caso ausente, manter fallback explícito (`''`).

### 2.2. Agregação (`aggregateLinhas` em `code_sandbox_light_git_fe61910d_1781185357/js/app.js`)
- Atualizar `pMap` (procedimentos) e `cboMap` (CBOs) para acumular também `qtdApresentada`, `qtdGlosada`, `valApresentado` e `valGlosado`.
- Construir `glosasDetalhadas`: array consolidado por chave única `(uId, cmp, proc, cbo, motivoKey)` contendo:
  - `uId`, `uCnes`, `uNome`, `cmp`, `mes`, `proc`, `procDesc`, `cbo`, `cboDesc`, `motivo`, `situacao`, `qtdApresentada`, `qtdAprovada`, `qtdGlosada`, `valApresentado`, `valAprovado`, `valGlosado`.
- Retornar `glosasDetalhadas` no objeto agregado e garantir que `getFilteredData()` mantenha `glosasDetalhadas` coerente mesmo no caminho de fallback (quando não há `linhas`, gera entradas sintéticas a partir de `unidades` com `valGlosado > 0`, com `motivo: ''`).

### 2.3. Módulo Dedicado `GlosasModule` (`js/glosas-module.js`)
Responsabilidades isoladas:
1. **Motor de Diagnóstico (`diagnosticarGlosa`):**
   - **Dicionário de Críticas SIA/SUS:** mapeia padrões oficiais (ex.: `BPA-C`, `BPA-I`, `APAC`, `CBO`, `CNES`, `IDADE`, `SEXO`, `QUANTIDADE`, `DUPLICID`, `TETO`, `COMPETENCIA`, `CNS`, `CPF`, `SERVICO`, `CLASSIFICACAO`) para `{ categoria, titulo, explicacao, acaoCorretiva, severidade }`.
   - **Fallback explícito:** quando `motivo` estiver vazio (ex.: base CSV/legada sem `conteudoOriginal`), informa claramente `"Motivo oficial não registrado no arquivo importado"` e orienta reimportação do TXT original, sem fabricar motivo.
2. **Cruzamento Automático (`cruzarContextoGlosa`):**
   - **SIGTAP (`window.getSigtapProcedimento`):** obtém `vl_sa`, `financiamento`, `complexidade` e `subgrupo`, comparando valor unitário apresentado vs. tabela quando aplicável.
   - **CNES Vigente (`window.CnesModule?.state?.estabelecimentos` ou `window.ArgosCnesBase?.estabelecimentos`):** localiza o estabelecimento por CNES (incluindo `aliases` quando presentes) e verifica se há profissional ativo vinculado com o `cbo` da linha glosada. Retorna estado explícito: `'VINCULO_ATIVO'`, `'CBO_AUSENTE_CNES'`, `'ESTABELECIMENTO_NAO_ENCONTRADO'` ou `'BASE_CNES_NAO_CARREGADA'`.
   - **Teto MAC (`APP_STATE.portariaData`):** compara o faturamento aprovado da competência com `tetoMacSemSamu / 12`, sinalizando se houve excedente de teto na competência.
3. **Visão Principal (`render`):**
   - Atualiza os 4 KPIs do topo (incluindo no 4º card ou subtítulo o principal motivo/unidades afetadas).
   - Renderiza **Heatmap Unidade × Competência** clicável (clique na célula filtra unidade + competência no Drawer; clique na linha/nome da unidade abre a unidade no Drawer).
   - Gerencia **3 abas** (`unidades`, `motivos`, `procedimentos`) e **filtros locais** (busca textual por Unidade/CNES/Procedimento/CBO, seletor de Motivo, seletor de Competência).
4. **Slide-Over Drawer (`abrirDrawer`, `fecharDrawer`):**
   - Suporte a abertura por unidade, por motivo ou por procedimento/CBO, fechamento por `Esc`, botão fechar ou clique no backdrop.
   - Exibe resumo financeiro da seleção, bloco **Diagnóstico Técnico & Ação Corretiva**, badges de **Cruzamento SIGTAP / CNES / Teto MAC** e tabela interna com o detalhamento **Procedimento × CBO × Competência × Motivo × Qtd/Valor Glosado**.
5. **Exportação (`export.js` + ações no `GlosasModule`):**
   - `GlosasModule.exportarExcel(escopo)` exporta via `ExcelJS` / `ArgosExcelHeader` (fallback `XLSX`) com 2 abas: `Resumo por Unidade` e `Detalhamento e Diagnóstico`.
   - `export.js` (`addGlosas` e bloco PDF de Glosas) passa a incluir coluna de **Principal Motivo / Ocorrências** e, no Excel, gera também a aba `Glosas - Detalhamento` quando `glosasDetalhadas` estiver disponível.

---

## 3. Remoções Explícitas
- Em `index.html`: remover o `<div class="charts-row">` da `#section-glosas` contendo `#chartGlosasUnidades` e `#chartGlosasMensal`.
- Em `js/charts.js`: remover as chamadas `this.renderGlosasUnidades(data)` e `this.renderGlosasMensal(data)` de `renderAll` e remover/aposentar os métodos correspondentes para não tentar desenhar em canvas inexistentes.

---

## 4. Critérios de Aceitação & Testes
- Todos os testes existentes em `scripts/tests/*.test.cjs` continuam passando.
- Novo arquivo `scripts/tests/glosas-diagnostico.test.cjs` testando:
  1. Preservação de `situacao` e `motivoGlosa` no `Parser.parseFixedWidth` e reprocessamento em `Parser.repairDataset`.
  2. Agregação correta em `aggregateLinhas` (incluindo `glosasDetalhadas` e somatórios por procedimento e CBO).
  3. Diagnóstico técnico + cruzamento SIGTAP/CNES/Teto MAC para casos reais (ex.: `PROCED.JA INFORMADO EM BPA-C`, CBO ausente no CNES, base CNES ausente).
  4. Estrutura HTML sem `#chartGlosasUnidades` e `#chartGlosasMensal`, e com os novos elementos de abas, filtros e drawer.
