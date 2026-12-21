const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const rootDir = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357');
const enginePath = path.join(rootDir, 'js/explorador-engine.js');
const modulePath = path.join(rootDir, 'js/explorador-module.js');
const parserPath = path.join(rootDir, 'js/parser.js');
const sigtapPath = path.join(rootDir, 'js/sigtap.js');
const cboPath = path.join(rootDir, 'js/cbo.js');
const { readPublishedSnapshotDetails } = require('../../lib/cnes-snapshot-store');

function loadRealDictionariesAndEngine() {
    const ctx = { console };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(sigtapPath, 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(cboPath, 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(parserPath, 'utf8') + '\nwindow.Parser = Parser;', ctx);
    vm.runInContext(fs.readFileSync(enginePath, 'utf8'), ctx);
    return ctx;
}

function buildRealisticMultiMonthSiaTxt() {
    // Formato oficial largura fixa do relatório "SINTESE DA PRODUCAO" do SIA/SUS
    // Usa CNES reais de Bacabal (incluindo alias histórico 2387412 -> 2458055),
    // procedimentos com valor > 0 (MAC), valor 0 (APS), Grupo 09 (OCI),
    // glosas parciais e totais, e CBOs reais do CNES 202611.
    return [
        'SMS-BACABAL MA                               SISTEMA DE INFORMACOES AMBULATORIAIS',
        '03/08/2026             SINTESE DA PRODUCAO - JAN/2026                 10:00:00',
        'UNIDADE  : 2387412 - HOSPITAL MARIA SOCORRO BRANDAO',
        '01/2026 001 01 030101007-2 225125     100    1.000,00      90      900,00 CBO INCOMPATIVEL COM PROCEDIMENTO',
        '01/2026 002 01 020502004-6 225320      20      759,00      20      759,00 APROVADO TOTALMENTE',
        '01/2026 003 01 030101006-4 225142      50        0,00      50        0,00 APROVADO TOTALMENTE',
        '01/2026 004 01 090101001-4 225125       5      500,00       5      500,00 APROVADO TOTALMENTE',
        'UNIDADE  : 0666114 - CENTRO DE SAUDE EXEMPLO',
        '01/2026 001 01 030101007-2 225125      40      400,00      40      400,00 APROVADO TOTALMENTE',
        '01/2026 002 01 030101006-4 225142      30        0,00      25        0,00 PROCED.JA INFORMADO EM BPA-C',
        'UNIDADE  : 2458055 - HOSPITAL MARIA SOCORRO BRANDAO',
        '02/2026 001 01 030101007-2 225125     120    1.200,00     120    1.200,00 APROVADO TOTALMENTE',
        '02/2026 002 01 030101006-4 225142      80        0,00      80        0,00 APROVADO TOTALMENTE',
        'UNIDADE  : 2457989 - UBS MARIA DO AMPARO DE CARVALHO',
        '02/2026 001 01 030101007-2 225125      30      300,00      25      250,00 SERVICO/CLASSIFICACAO INCOMPATIVEL',
        '02/2026 002 01 030101007-2 225120      10      100,00      10      100,00 APROVADO TOTALMENTE',
        'UNIDADE  : 9999999 - CLINICA NAO CADASTRADA',
        '02/2026 001 01 030101007-2 225125      15      150,00      15      150,00 APROVADO TOTALMENTE'
    ].join('\n');
}

function makeMockEl(id) {
    const classes = new Set();
    return {
        id, value: '', innerHTML: '', textContent: '', dataset: {}, attributes: {},
        classList: {
            add(c) { classes.add(c); },
            remove(c) { classes.delete(c); },
            toggle(c, force) {
                if (force === undefined) { if (classes.has(c)) classes.delete(c); else classes.add(c); }
                else if (force) classes.add(c); else classes.delete(c);
            },
            contains(c) { return classes.has(c); }
        },
        getAttribute(k) { return this.attributes[k] || ''; },
        setAttribute(k, v) { this.attributes[k] = v; },
        addEventListener() {},
        focus() {},
        closest() { return null; }
    };
}

function setupModuleCtx(baseData, cnesData) {
    const ids = [
        'btnOpenQuickSearch', 'modalQuickSearch', 'qsSearchInput', 'btnCloseQuickSearch', 'qsResultsList',
        'expOmniboxInput', 'btnExpOmniboxClear', 'expOmniboxDropdown', 'expEmptyState', 'expResultState',
        'expFallbackBanner', 'expEntityBanner', 'expKpiGrid', 'expFilterAno', 'expFilterCmp',
        'expFilterSituacao', 'expDisplayMode', 'expSortBy', 'expUnitSearch', 'btnExpOnlyZerados',
        'expZeradosCount', 'expTabsContainer', 'expResultBody'
    ];
    const elMap = new Map(ids.map(id => [id, makeMockEl(id)]));
    elMap.get('modalQuickSearch').classList.add('hidden');
    elMap.get('expResultState').classList.add('hidden');

    const excelSheets = [];
    const pdfTables = [];
    let pdfSavedFile = '';

    const ctx = {
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        Blob: function () {},
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
        localStorage: { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); } },
        document: {
            body: { classList: { contains: (c) => c === 'logged-in' }, appendChild() {}, removeChild() {} },
            addEventListener() {},
            getElementById: (id) => elMap.get(id) || null,
            querySelectorAll: () => [],
            createElement: () => ({ href: '', download: '', click() {} })
        },
        APP_STATE: { activeSection: 'explorador', data: baseData },
        ArgosCnesBase: cnesData || null,
        navigateTo() {},
        showToast() {},
        jspdf: {
            jsPDF: function () {
                return {
                    internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
                    lastAutoTable: { finalY: 90 },
                    setFillColor() {}, setDrawColor() {}, setTextColor() {}, setFont() {}, setFontSize() {},
                    roundedRect() {}, rect() {}, text() {}, addPage() {},
                    autoTable(cfg) { pdfTables.push(cfg); this.lastAutoTable = { finalY: 120 }; },
                    save(name) { pdfSavedFile = name; }
                };
            }
        },
        PDFExport: { async drawUnifiedHeader() { return { headerBottomY: 36 }; } },
        ExcelJS: {
            Workbook: function () {
                return {
                    addImage: () => 1,
                    addWorksheet(name) {
                        const ws = {
                            name, rows: [],
                            addRow(r) { this.rows.push(r); return { font: {}, fill: {}, alignment: {}, eachCell() {} }; },
                            getRow() { return { height: 0, font: {}, fill: {}, alignment: {}, eachCell() {} }; },
                            getCell() { return { value: null, font: {}, fill: {}, alignment: {}, border: {}, numFmt: '' }; },
                            getColumn() { return { width: 15, numFmt: '' }; },
                            mergeCells() {}
                        };
                        excelSheets.push(ws);
                        return ws;
                    },
                    xlsx: { writeBuffer: async () => new Uint8Array([1, 2, 3]).buffer }
                };
            }
        },
        ArgosExcelHeader: {
            registerLogo: () => 1,
            applyHeader() { return { headerRowCount: 5, tableStartRow: 6, lastCol: 7 }; },
            ensureLogoColumnWidth() {}
        },
        fmt: {
            moeda: (v) => `R$ ${Number(v || 0).toFixed(2)}`,
            numero: (v) => String(v || 0),
            pct: (v) => `${Number(v || 0).toFixed(1)}%`
        }
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(sigtapPath, 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(cboPath, 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(enginePath, 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(modulePath, 'utf8'), ctx);
    return { ctx, elMap, excelSheets, pdfTables, getPdfSavedFile: () => pdfSavedFile };
}

test('Parser + ExploradorEngine com dicionarios reais (5023 SIGTAP, 2694 CBO) e snapshot CNES 202611 real: correlacao e invariantes matematicos', () => {
    const ctx = loadRealDictionariesAndEngine();
    const published = readPublishedSnapshotDetails(path.resolve(__dirname, '../..'));
    assert.ok(published && published.snapshot.estabelecimentos.length >= 117);

    const parsed = ctx.Parser.parseTXT(buildRealisticMultiMonthSiaTxt());
    assert.ok(parsed && parsed.linhas.length >= 10);

    const Engine = ctx.ExploradorEngine;
    const index = Engine.buildSearchIndex(parsed);

    // 1. Validar que todo CBO real do TXT bateu com CBO_DICTIONARY
    index.cbos.forEach(c => {
        assert.doesNotMatch(c.label, /^CBO \d{6}$/, `CBO ${c.code} deve ter descricao real`);
    });

    // 2. Validar invariante de soma: soma das unidades == resumo == soma da matriz mensal
    const qCbo = Engine.queryEntity(parsed, { type: 'cbo', code: '225125' });
    const sumUniVal = Engine.round2(qCbo.unidades.reduce((s, u) => s + u.valAprovado, 0));
    const sumUniQtd = qCbo.unidades.reduce((s, u) => s + u.qtdAprovada, 0);
    const sumMatVal = Engine.round2(Object.values(qCbo.matrizMensal.totaisPorCompetencia).reduce((s, m) => s + m.valAprovado, 0));
    const sumMatQtd = Object.values(qCbo.matrizMensal.totaisPorCompetencia).reduce((s, m) => s + m.qtdAprovada, 0);
    assert.equal(sumUniVal, qCbo.resumo.valAprovado);
    assert.equal(sumUniQtd, qCbo.resumo.qtdAprovada);
    assert.equal(sumMatVal, qCbo.resumo.valAprovado);
    assert.equal(sumMatQtd, qCbo.resumo.qtdAprovada);

    // 3. Validar Grupo 09 (OCI) rotulado corretamente (nao "Grupo 09")
    const qSub09 = Engine.queryEntity(parsed, { type: 'subgrupo', code: '0901' });
    assert.doesNotMatch(qSub09.target.subtitle, /Grupo 09\b/, 'Grupo 09 deve exibir nome oficial OCI');

    // 4. Validar deduplicacao de alias historico (2387412 + 2458055 -> Hospital Maria Socorro Brandao 1 unica vez no cruzamento CNES!)
    const cross = Engine.crossWithCnes(qCbo, published.snapshot, { escopo: 'mantidos' });
    assert.equal(cross.disponivel, true);
    const hospMatches = cross.conformes.filter(u => u.cnes === '2458055' || u.cnes === '2387412');
    assert.equal(hospMatches.length, 1, 'Hospital 2458055 e alias 2387412 nao podem duplicar no cruzamento CNES!');
    assert.equal(hospMatches[0].qtdAprovada, 215, 'Deve somar 90 + 5 (Jan 2387412) + 120 (Fev 2458055) = 215');
    assert.equal(hospMatches[0].valAprovado, 2600, 'Deve somar 900 + 500 + 1200 = 2600');

    // 5. Clinica 9999999 (fora do CNES) em semVinculoCnes NAO deve ser marcada como mantida: true
    const cli = cross.semVinculoCnes.find(u => u.cnes === '9999999');
    assert.ok(cli);
    assert.equal(cli.mantida, false);
});

test('ExploradorEngine.searchIndex: aceita "CBO 225125", "CNES 2458055", "Subgrupo 0205", e texto com travessao "225125 — Médico clínico"', () => {
    const ctx = loadRealDictionariesAndEngine();
    const parsed = ctx.Parser.parseTXT(buildRealisticMultiMonthSiaTxt());
    const Engine = ctx.ExploradorEngine;
    const index = Engine.buildSearchIndex(parsed);

    const r1 = Engine.searchIndex(index, 'CBO 225125');
    assert.equal(r1.length > 0 && r1[0].type === 'cbo' && r1[0].code === '225125', true);

    const r2 = Engine.searchIndex(index, 'CNES 2458055');
    assert.equal(r2.length > 0 && r2[0].type === 'unidade' && r2[0].cnes === '2458055', true);

    const r3 = Engine.searchIndex(index, 'Subgrupo 0205');
    assert.equal(r3.length > 0 && r3[0].type === 'subgrupo' && r3[0].code === '0205', true);

    const r4 = Engine.searchIndex(index, '225125 — Médico clínico');
    assert.equal(r4.length > 0 && r4[0].type === 'cbo' && r4[0].code === '225125', true);

    // Prefixo textual + nome (sem digitos)
    const r5 = Engine.searchIndex(index, 'CBO clinico');
    assert.equal(r5.length > 0 && r5[0].type === 'cbo' && r5[0].code === '225125', true);

    const r6 = Engine.searchIndex(index, 'CNES hospital');
    assert.equal(r6.some(u => u.type === 'unidade' && u.cnes === '2458055'), true);
    assert.equal(r6.some(u => u.type === 'unidade' && u.cnes === '2387412'), true);

    const r7 = Engine.searchIndex(index, 'Subgrupo ultrassonografia');
    assert.equal(r7.length > 0 && r7[0].type === 'subgrupo' && r7[0].code === '0205', true);

    // Leading zero em busca por CNES: "666114" deve encontrar "0666114" e queryEntity por unidade deve casar
    const qUniNoZero = Engine.queryEntity(parsed, { type: 'unidade', code: '666114' });
    assert.equal(qUniNoZero.resumo.qtdAprovada, 65);
});

test('ExploradorEngine.queryEntity: filtros unitSearch e onlyZerados mantem TOTAL GERAL coerente e nao criam falsas Ociosas no CNES', () => {
    const ctx = loadRealDictionariesAndEngine();
    const published = readPublishedSnapshotDetails(path.resolve(__dirname, '../..'));
    const parsed = ctx.Parser.parseTXT(buildRealisticMultiMonthSiaTxt());
    const Engine = ctx.ExploradorEngine;

    const qFull = Engine.queryEntity(parsed, { type: 'cbo', code: '225125' });
    const qFiltered = Engine.queryEntity(parsed, { type: 'cbo', code: '225125' }, { unitSearch: '2457989' });

    assert.equal(qFiltered.unidades.length, 1);
    assert.equal(qFiltered.resumo.valAprovado, 250, 'KPI valAprovado deve refletir filtro unitSearch');
    assert.equal(qFiltered.resumo.qtdAprovada, 25, 'KPI qtdAprovada deve refletir filtro unitSearch');
    assert.equal(qFiltered.matrizMensal.totaisPorCompetencia['01/2026'].valAprovado, 0, 'TOTAL GERAL da matriz deve refletir filtro unitSearch');
    assert.equal(qFiltered.matrizMensal.totaisPorCompetencia['02/2026'].valAprovado, 250, 'TOTAL GERAL da matriz deve refletir filtro unitSearch');

    // Alerta zeradosCount deve continuar sabendo quantas unidades zeraram na base do alvo
    const qZerados = Engine.queryEntity(parsed, { type: 'cbo', code: '225125' }, { onlyZerados: true });
    assert.ok(qZerados.matrizMensal.alertasZeradosCount >= 1);
    assert.equal(qZerados.resumo.valAprovado, Engine.round2(qZerados.unidades.reduce((s, u) => s + u.valAprovado, 0)));

    // Cruzamento CNES usando qFiltered NAO pode acusar Hospital 2458055 de OCIOSO_SEM_PRODUCAO!
    const crossFull = Engine.crossWithCnes(qFull, published.snapshot, { escopo: 'mantidos' });
    const crossFiltered = Engine.crossWithCnes(qFiltered, published.snapshot, { escopo: 'mantidos' });
    assert.equal(crossFiltered.resumo.totalOciosas, crossFull.resumo.totalOciosas, 'Filtro local de texto nao pode gerar falsos alertas de ociosidade CNES');
    assert.equal(crossFiltered.resumo.totalConformes, crossFull.resumo.totalConformes);
});

test('ExploradorEngine.buildLegacyFallback: suporta cbo_familia agregando data.cbos', () => {
    const ctx = loadRealDictionariesAndEngine();
    const legacy = {
        municipio: 'BACABAL',
        uf: 'MA',
        unidades: [{ id: 'u_1', cnes: '2458055', nome: 'HOSPITAL' }],
        cbos: [
            { codigo: '225125', descricao: 'Médico clínico', valoresPorUnidade: { u_1: { qtdAprovada: 10, valAprovado: 100 } } },
            { codigo: '225120', descricao: 'Médico cardiologista', valoresPorUnidade: { u_1: { qtdAprovada: 5, valAprovado: 50 } } }
        ],
        linhas: []
    };
    const res = ctx.ExploradorEngine.queryEntity(legacy, { type: 'cbo_familia', code: '2251' });
    assert.equal(res.isFallback, true);
    assert.equal(res.unidades.length, 1);
    assert.equal(res.unidades[0].qtdAprovada, 15);
    assert.equal(res.unidades[0].valAprovado, 150);
});

test('ExploradorModule: troca de municipio limpa alvo anterior, Ctrl+K nao duplica recentes, e exportExcel/PDF de Unidade incluem CBOs e Procedimentos', async () => {
    const parserCtx = loadRealDictionariesAndEngine();
    const published = readPublishedSnapshotDetails(path.resolve(__dirname, '../..'));
    const parsed = parserCtx.Parser.parseTXT(buildRealisticMultiMonthSiaTxt());
    const { ctx, elMap, excelSheets, pdfTables } = setupModuleCtx(parsed, published.snapshot);

    ctx.ExploradorModule.init();
    ctx.ExploradorModule.openEntity('unidade', 'u_2458055');

    // Badge "Novo" nao deve usar icone pro fa-sparkles
    const bodyHtml = elMap.get('expResultBody').innerHTML;
    assert.doesNotMatch(bodyHtml, /fa-sparkles/);

    // Export Excel de Unidade deve gerar abas de CBOs e Procedimentos (nao Detalhamento_Interno vazio)
    await ctx.ExploradorModule.exportExcel();
    const cboSheet = excelSheets.find(s => s.name === 'CBOs_da_Unidade');
    const procSheet = excelSheets.find(s => s.name === 'Procedimentos_da_Unidade');
    assert.ok(cboSheet && cboSheet.rows.length > 1, 'Excel de Unidade deve conter aba CBOs_da_Unidade preenchida');
    assert.ok(procSheet && procSheet.rows.length > 1, 'Excel de Unidade deve conter aba Procedimentos_da_Unidade preenchida');

    // Export PDF de Unidade deve incluir tabela de CBOs e tabela de Procedimentos
    await ctx.ExploradorModule.exportPDF();
    assert.ok(pdfTables.length >= 3, 'PDF de Unidade deve conter KPIs, CBOs e Procedimentos');

    // Ctrl+K sem texto nao deve duplicar o item recente em Top CBOs / Top Procs
    ctx.ExploradorModule.openEntity('cbo', '225125');
    ctx.ExploradorModule.openQuickSearch('');
    const qsHtml = elMap.get('qsResultsList').innerHTML;
    const occurrences = (qsHtml.match(/CBO 225125/g) || []).length;
    assert.equal(occurrences, 1, 'Ctrl+K nao deve duplicar CBO 225125 entre Recentes e Top CBOs');

    // Troca de municipio deve limpar target anterior e input da omnibox
    elMap.get('expOmniboxInput').value = '225125 — Médico clínico';
    ctx.ExploradorModule.refreshBase({
        municipio: 'SAO LUIS GONZAGA',
        uf: 'MA',
        unidades: [{ id: 'u_1', cnes: '1111111', nome: 'HOSPITAL SLG' }],
        linhas: [{
            uId: 'u_1', uCnes: '1111111', uNome: 'HOSPITAL SLG',
            proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026',
            qtdApresentada: 5, qtdAprovada: 5, qtdGlosada: 0,
            valApresentado: 50, valAprovado: 50, valGlosado: 0
        }]
    });
    assert.equal(elMap.get('expOmniboxInput').value, '', 'Troca de municipio deve limpar o campo de busca');
    assert.equal(elMap.get('expResultState').classList.contains('hidden'), true, 'Troca de municipio deve voltar ao estado inicial');
});

test('sigtap.js, build_full_sigtap.js e app.js: todos os subgrupos da tabela existem com nomes oficiais e financiamento 05 e Incentivo MAC', () => {
    const parserCtx = loadRealDictionariesAndEngine();
    const sigtapTabela = parserCtx.SIGTAP_TABELA;
    const sigtapSubgrupos = parserCtx.SIGTAP_SUBGRUPOS;
    const expectedSubgrupos = {
        '0311': 'Cuidados Paliativos',
        '0417': 'Anestesiologia',
        '0418': 'Cirurgia em Nefrologia',
        '0804': 'Telessaúde',
        '0901': 'Atenção em Oncologia',
        '0902': 'Atenção em Cardiologia',
        '0903': 'Atenção em Ortopedia',
        '0904': 'Atenção em Otorrinolaringologia',
        '0905': 'Atenção em Oftalmologia',
        '0906': 'Atenção em Saúde da Mulher',
        '0907': 'Atenção à Saúde Bucal',
        '0908': 'Atenção em Infectologia'
    };

    const missing = new Set();
    for (const code of Object.keys(sigtapTabela)) {
        const sg = code.slice(0, 4);
        if (!sigtapSubgrupos[sg] || /^Subgrupo\s+\d{4}$/i.test(sigtapSubgrupos[sg])) {
            missing.add(sg);
        }
    }
    assert.deepEqual([...missing].sort(), [], `Subgrupos ausentes em SIGTAP_SUBGRUPOS: ${[...missing].sort().join(', ')}`);

    for (const [sg, nome] of Object.entries(expectedSubgrupos)) {
        assert.equal(sigtapSubgrupos[sg], nome, `SIGTAP_SUBGRUPOS[${sg}] divergente`);
    }

    const buildScript = fs.readFileSync(path.resolve(__dirname, '../build_full_sigtap.js'), 'utf8');
    for (const [sg, nome] of Object.entries(expectedSubgrupos)) {
        assert.ok(buildScript.includes(`"${sg}": "${nome}"`), `build_full_sigtap.js deve incluir "${sg}": "${nome}"`);
    }

    const appSource = fs.readFileSync(
        path.resolve(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/app.js'),
        'utf8'
    );
    const fnMatch = appSource.match(/function getFinanciamentoTooltip\(codigo\)\s*\{[\s\S]*?\n\}/);
    assert.ok(fnMatch, 'getFinanciamentoTooltip deve existir em app.js');
    const fnCtx = {};
    vm.createContext(fnCtx);
    vm.runInContext(fnMatch[0], fnCtx);
    assert.equal(fnCtx.getFinanciamentoTooltip('05'), 'Financiamento: 05 — Incentivo MAC');
});
