# Especificação Técnica — Módulo APAC & OCI (`RSINTESE APAC`)

**Data:** 2026-12-30  
**Status:** Implementado  
**Arquivos Principais:**
- Motor puro (Node.js + Browser): `code_sandbox_light_git_fe61910d_1781185357/js/apac-oci-engine.js`
- Interface / Controlador: `code_sandbox_light_git_fe61910d_1781185357/js/apac-oci-module.js`
- Design System / CSS: `code_sandbox_light_git_fe61910d_1781185357/css/apac-oci.css`
- Testes automatizados: `scripts/tests/apac-oci.test.cjs`

---

## 1. Formato Físico do Arquivo (`RSINTESE APAC`)

Referência validada: `RSINTESE APACS OUTUBRO 2026.OUT` (`1.350.357` bytes, `18.917` linhas, `275` páginas, `548` APACs, `1.644` procedimentos, `0` linhas fora do padrão).

- **Origem:** Relatório spool emitido pelo SIA/SUS (`BDSIA202610b` · `SAS/DATASUS/0570`), título `SINTESE DA PRODUCAO DO APAC - <MMM/AAAA>`.
- **Codificação:** `ISO-8859-1` (Latin-1). Único byte ≥ 128 no arquivo de referência: `0xE7` (`ç` em `Fonte Orçamentaria:`).
- **Controle de Impressora HP PCL:**
  - `\x1b&l1o5.45C\x1b(s0p12H` / `16.66H` (inseridos tanto em linhas isoladas quanto ao final de linhas separadoras `----` e do cabeçalho `SQ PROC.`).
  - `\x0c` (form-feed / quebra de página) e `\x12` (DC2 no encerramento do spool).
- **Sanitização:** `ApacOciEngine.sanitizeSpoolText()` normaliza CRLF→LF e remove sequências `\x1b...`, `\x0c`, `\x12` e `\x00` preservando acentuação Latin-1.

---

## 2. Gramática e Reconciliação de Quebras de Página

Cada APAC inicia em `Estab.Exec. : <CNES> - <NOME>` e segue os blocos:

1. **Identificação e Autorização:** `Estab.Solic.`, `Numero da APAC Anterior`, `C.Atend.`, `APAC: <12 dígitos>-<DV>`, `Validade`, `Tipo`, `Proced.Princ`, `Processamento`, `Producao`, `Serv/Class`, `Mot.Saida/Perm.`, `Dt. Alta`.
2. **Dados Completos do Paciente:** `Paciente` (`CPF` 11 dígitos ou `CNS` 15 dígitos + Nome), `Mae`, `Responsavel`, `Sexo`, `Dt.Nasc.` (idade calculada na `Dt. Alta` ou fim da competência), `Nacion.`, `Municipio` (IBGE 6 dígitos + Nome), `CEP`, `Logradouro`, `Endereco`, `Numero`, `Compl.`, `Bairro`, `Telefone`, `E-Mail`, `Raca`, `Etnia`, `Fonte Orçamentaria` (e suporte preventivo a linhas `CID Principal`, `CID Secundario`, `CID Causas Assoc.`).
3. **Cadeia de Profissionais & Remessa:** `MEDICO SOLICITANTE` + `CNS`, `AUTORIZADOR` + `CNS` + `COD.ORG.EMISSOR`, `CNS Profiss.Executante` + `INE` + `Rms:<num> <dd/mm/aaaa>`.
4. **Tabela `SQ PROC.`:** `SQ`, `PROC.` (`000000000-0`), `CBO`, `Qt.Prz.`, `Equipe` (opcional), `Cnes Terc.` (opcional), `Vl.Prz.`, `Qt.Apvd`, `Vl.Apvd`, `SITUACAO`.
5. **Regra crítica `- CONTINUACAO`:** Quando a 2ª APAC de uma página sofre quebra exatamente antes das linhas de procedimento, a página seguinte imprime:
   ```text
   APAC: 2126706007987  ANO MES: 202610 - CONTINUACAO
   ```
   Sem hífen. O motor indexa todas as APACs pela chave apenas-dígitos (`numeroApacLimpo`) e reconecta as linhas `SQ` e a linha de total ao registro original, marcando `teveContinuacao = true` e ignorando o cabeçalho `SQ PROC.` repetido sem limpar procedimentos já lidos.
6. **Conferência Matemática:** Cada APAC compara o somatório extraído de `procedimentos[]` com a linha de totalização impressa (`integridadeOk`).

---

## 3. Regras OCI (Grupo 09 / FAEC) & Enriquecimento CNES

- Procedimentos principais iniciando em `09` são classificados como **OCI** (`isOci = true`), extraindo a sigla clínica (ex.: `GIN1`).
- Consulta ao catálogo `sigtap_vigente.json` enriquece `descricaoSigtap`, `financiamento` (`04` = **FAEC**, `06` = **MAC**, etc.), `complexidade`, `vl_sa` e `sexo`.
  - No arquivo de referência (`OUT/2026`), `090601001-2` e `090601002-0` são faturados a **R$ 199,95** (pacote OCI PMAE, com secundários zerados), enquanto o `vl_sa` base no SIGTAP local consta **R$ 88,40** — sinalizado informativamente na auditoria.
- Consulta à base CNES (`CnesModule` / `ArgosCnesBase` / `/api/cnes/bacabal`) resolve nomes oficiais, CBOs lotados e vínculo na unidade executora (`estabExecCnes`).

---

## 4. Regras de Auditoria (`auditApacDataset`)

| Código | Severidade | Finalidade |
| --- | --- | --- |
| `SEXO_INCOMPATIVEL_OCI` | `ALTA` | Detecta sexo divergente em procedimento/OCI específico por sexo (ex.: `Sexo: M` em Ginecologia/GIN1). |
| `FAIXA_ETARIA_ATIPICA` | `MEDIA` | Sinaliza pacientes `< 14` anos em protocolos ginecológicos/TV ou idades fora de `0–115`. |
| `VINCULO_CNES_EXECUTANTE` | `CRITICA` / `INFO` | Verifica vínculo ativo e CBO do executante no CNES (`INFO` se base CNES não estiver carregada). |
| `GRAFIA_DIVERGENTE_PROFISSIONAL` | `MEDIA` | Detecta múltiplas grafias de nome para o mesmo CNS (Autorizador/Solicitante). |
| `COMPOSICAO_OCI_EMPACOTADA` | `INFO` / `ALTA` | Valida secundários zerados em OCI e documenta financiamento FAEC/PMAE vs `vl_sa` SIGTAP. |
| `REFERENCIA_INTERMUNICIPAL` | `INFO` | Identifica pacientes residentes em município diferente do gestor (PPI/CIB). |
| `COMPLETUDE_CADASTRAL_LOTE` | `MEDIA` | Valida Módulo 11 de CPF/CNS, preenchimento uniforme de raça/cor (≥ 98%) e ausência de contato (≥ 95%). |
| `GLOSA_OU_REJEICAO_APAC` | `ALTA` | Consolida aprovações parciais ou rejeições em `procedimentos[]`. |
| `INTEGRIDADE_TOTAL_APAC` | `CRITICA` | Acusa divergência entre soma dos itens `SQ` e linha total impressa. |
| `DUPLICIDADE_PACIENTE_COMPETENCIA` | `ALTA` | Detecta mesmo documento de paciente + competência + procedimento principal repetido. |

---

## 5. Design System & UX (`css/apac-oci.css`)

Arquitetura **Data-Dense Dashboard App Shell** (`Density 8/10`, `Motion 3/10 Subtle`) com **3 camadas de tokens CSS**:

1. **Primitives:** herdados de `css/style.css` (`--sus-blue`, `--sus-teal`, `--sus-green`, `--sus-orange`, `--sus-red`, `--gray-50..900`).
2. **Semantic (`--apac-*`):** superfícies (`--apac-bg-*`), texto com contraste WCAG AA ≥ 4.5:1 (`--apac-fg-*`), pares de status com ícone + texto (nunca apenas cor), escala densa de espaçamento (`4px–24px`), foco acessível (`:focus-visible`) e `@media (prefers-reduced-motion: reduce)`.
3. **Component:** raios, sombras e dimensões de drawer (`--apac-drawer-w`).

Persistência de dados nominais exclusivamente local via `AppDB` (`IndexedDB`, chave `argos_apac_oci_lotes`), mantendo todos os campos visíveis, pesquisáveis (`searchIndex` normalizado multi-termo), auditáveis e exportáveis em Excel (6 abas via `ExcelJS`) e CSV.

---

## 6. Comparativo OCI × Produção Individual & Evidência do CNES

- **Evidência permanente de origem:** `meta.estabelecimentos` expõe `[ { cnes, nome, qtdApacs, valAprovado, valGlosado } ]` em uma faixa fixa no topo do módulo (`.apac-origin-strip`) e na aba de Lotes, garantindo visibilidade imediata do CNES executor e do arquivo importado.
- **Comparativo financeiro (`buildOciVsIndividualComparison`):** confronta o valor aprovado dos pacotes OCI (`04` FAEC) contra a soma simulada dos exames/consultas secundárias se cobrados individualmente via `vl_sa` SIGTAP (`06` MAC), exibindo a referência `vl_sa` base OCI, alívio no Teto MAC, 4 gráficos Chart.js, alternador Total/Unitário, simulador `"E se?"` e cruzamento opcional com a produção BPA carregada no ARGOS (`APP_STATE.data`).
