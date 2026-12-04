const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const appSource = fs.readFileSync(
    path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/app.js'),
    'utf8'
);

function makeSelectEl(id, options = []) {
    const opts = options.map(o => ({ value: o.value, text: o.text, selected: Boolean(o.selected) }));
    return {
        id,
        multiple: false,
        options: opts,
        listeners: {},
        style: {},
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        get selectedIndex() { return this.options.findIndex(o => o.selected); },
        get value() {
            const sel = this.options.find(o => o.selected);
            return sel ? sel.value : (this.options[0] ? this.options[0].value : '');
        },
        set value(v) {
            this.options.forEach(o => { o.selected = (String(o.value) === String(v)); });
        },
        innerHTML: '',
        addEventListener(ev, fn) { this.listeners[ev] = fn; },
        dispatchEvent(ev) { if (this.listeners[ev.type]) this.listeners[ev.type](ev); },
        querySelectorAll() { return []; },
        closest() { return null; }
    };
}

function setupAppContext(datasets) {
    const elements = new Map([
        ['filterAno', makeSelectEl('filterAno', [{ value: 'all', text: 'Todos' }, { value: '2026', text: '2026' }])],
        ['filterMes', makeSelectEl('filterMes', [{ value: 'all', text: 'Todos' }, { value: '01', text: 'Janeiro' }, { value: '02', text: 'Fevereiro' }])],
        ['filterUnidade', makeSelectEl('filterUnidade', [{ value: 'all', text: 'Todas' }, { value: 'u_1', text: 'HOSPITAL A' }, { value: 'u_2', text: 'UPA B' }])],
        ['filterProcedimento', makeSelectEl('filterProcedimento', [{ value: 'all', text: 'Todos' }])],
        ['filterCbo', makeSelectEl('filterCbo', [{ value: 'all', text: 'Todos' }])],
        ['filterStatus', makeSelectEl('filterStatus', [{ value: 'all', text: 'Todos' }, { value: 'EXCELENTE', text: 'Excelente' }])]
    ]);

    const ctx = {
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        Event: class MockEvent { constructor(type) { this.type = type; } },
        document: {
            addEventListener() {},
            getElementById: (id) => elements.get(id) || null,
            querySelectorAll: () => [],
            createElement: () => ({ value: '', textContent: '', style: {}, classList: { add() {}, remove() {} }, addEventListener() {}, appendChild() {} })
        },
        APP_STATE: {
            data: datasets[0] || { municipio: 'BACABAL', uf: 'MA', unidades: [], procedimentos: [], cbos: [], faturamentoMensal: [], resumo: {} },
            filteredData: null,
            filters: { ano: 'all', mes: 'all', unidade: 'all', procedimento: 'all', cbo: 'all', status: 'all' }
        },
        datasets,
        SIGTAP_TABELA: {},
        SIGTAP: {},
        CBO_DICTIONARY: {},
        CryptoUtils: { sanitizeData: (obj) => obj },
        getSigtapProcedimento: () => null,
        classificarStatus: (pct) => ({ status: pct >= 90 ? 'EXCELENTE' : 'CRITICA', label: 'OK', cls: 'ok' }),
        showToast() {},
        renderAll() {},
        getComputedStyle: () => ({ display: 'none' })
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(appSource, ctx);
    return { ctx };
}

test('getFilteredData expoe array linhas ja filtrado e retorna [] no fallback legado', () => {
    const datasetsComLinhas = [
        {
            municipio: 'BACABAL',
            uf: 'MA',
            competencia: '01/2026',
            ano: '2026',
            linhas: [
                { uId: 'u_1', uCnes: '1', uNome: 'HOSPITAL A', proc: '0301010072', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
                { uId: 'u_2', uCnes: '2', uNome: 'UPA B', proc: '0202010279', cbo: '223505', mes: '01', cmp: '01/2026', qtdApresentada: 5, qtdAprovada: 4, qtdGlosada: 1, valApresentado: 50, valAprovado: 40, valGlosado: 10 }
            ]
        }
    ];
    const { ctx } = setupAppContext(datasetsComLinhas);
    ctx.APP_STATE.filters = { ano: ['2026'], mes: ['01'], unidade: ['u_1'], procedimento: 'all', cbo: 'all', status: 'all' };
    const res = ctx.getFilteredData();
    assert.equal(Array.isArray(res.linhas), true);
    assert.equal(res.linhas.length, 1);
    assert.equal(res.linhas[0].uId, 'u_1');

    const datasetsLegado = [
        {
            municipio: 'BACABAL',
            uf: 'MA',
            competencia: '01/2026',
            ano: '2026',
            unidades: [{ id: 'u_1', nome: 'HOSPITAL A', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0, pctAprovacaoVal: 100 }],
            faturamentoMensal: [{ mes: '01', nomeMes: '01/2026', competencia: '01/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 }],
            procedimentos: [],
            cbos: [],
            resumo: { qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0, pctAprovacaoQtd: 100, pctGlosaQtd: 0, totalUnidades: 1 }
        }
    ];
    const legadoEnv = setupAppContext(datasetsLegado);
    const legadoRes = legadoEnv.ctx.getFilteredData();
    assert.equal(Array.isArray(legadoRes.linhas), true);
    assert.equal(legadoRes.linhas.length, 0);
});

const enginePath = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/comparativos-engine.js');

function loadComparativosEngine() {
    const src = fs.readFileSync(enginePath, 'utf8');
    const sandbox = {
        console,
        SIGTAP_SUBGRUPOS: {
            '0202': 'Diagnóstico em Laboratório Clínico',
            '0205': 'Diagnóstico por Ultrassonografia',
            '0301': 'Consultas / Atendimentos / Acompanhamentos'
        },
        SIGTAP_TABELA: {
            '0301010072': { codigo: '0301010072', nome: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA', vl_sa: 10, grupo: '03', subgrupo: '01' },
            '0202010279': { codigo: '0202010279', nome: 'DOSAGEM DE COLESTEROL TOTAL', vl_sa: 1.85, grupo: '02', subgrupo: '02' },
            '0205020046': { codigo: '0205020046', nome: 'ULTRASSONOGRAFIA ABDOMEN TOTAL', vl_sa: 37.95, grupo: '02', subgrupo: '05' }
        },
        getSigtapProcedimento(code) {
            return this.SIGTAP_TABELA[String(code || '').replace(/\D/g, '')] || null;
        },
        classificarStatus: (pct) => ({
            status: pct >= 95 ? 'EXCELENTE' : (pct >= 80 ? 'BOA' : (pct >= 60 ? 'REGULAR' : 'CRITICA')),
            label: pct >= 95 ? 'Excelente' : 'Boa',
            cls: 'ok'
        })
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(src, sandbox);
    return sandbox.ComparativosEngine;
}

const SAMPLE_DATA_MULTI_CMP = {
    municipio: 'BACABAL',
    uf: 'MA',
    competencia: '01/2026, 02/2026',
    unidades: [
        { id: 'u_1', cnes: '100', nome: 'HOSPITAL MUNICIPAL', qtdApresentada: 100, qtdAprovada: 90, qtdGlosada: 10, valApresentado: 1000, valAprovado: 900, valGlosado: 100, pctAprovacaoVal: 90 },
        { id: 'u_2', cnes: '200', nome: 'POLICLINICA', qtdApresentada: 50, qtdAprovada: 50, qtdGlosada: 0, valApresentado: 500, valAprovado: 500, valGlosado: 0, pctAprovacaoVal: 100 }
    ],
    faturamentoMensal: [
        { mes: '01', nomeMes: '01/2026', competencia: '01/2026', valApresentado: 600, valAprovado: 550, valGlosado: 50, qtdApresentada: 60, qtdAprovada: 55, qtdGlosada: 5 },
        { mes: '02', nomeMes: '02/2026', competencia: '02/2026', valApresentado: 900, valAprovado: 850, valGlosado: 50, qtdApresentada: 90, qtdAprovada: 85, qtdGlosada: 5 }
    ],
    linhas: [
        // 01/2026
        { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 40, qtdAprovada: 35, qtdGlosada: 5, valApresentado: 400, valAprovado: 350, valGlosado: 50 },
        { uId: 'u_2', uCnes: '200', uNome: 'POLICLINICA', proc: '020201027-9', cbo: '223505', mes: '01', cmp: '01/2026', qtdApresentada: 20, qtdAprovada: 20, qtdGlosada: 0, valApresentado: 200, valAprovado: 200, valGlosado: 0 },
        // 02/2026
        { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '02', cmp: '02/2026', qtdApresentada: 30, qtdAprovada: 25, qtdGlosada: 5, valApresentado: 300, valAprovado: 250, valGlosado: 50 },
        { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '020502004-6', cbo: '225125', mes: '02', cmp: '02/2026', qtdApresentada: 30, qtdAprovada: 30, qtdGlosada: 0, valApresentado: 300, valAprovado: 300, valGlosado: 0 },
        { uId: 'u_2', uCnes: '200', uNome: 'POLICLINICA', proc: '020201027-9', cbo: '223505', mes: '02', cmp: '02/2026', qtdApresentada: 30, qtdAprovada: 30, qtdGlosada: 0, valApresentado: 300, valAprovado: 300, valGlosado: 0 }
    ]
};

test('ComparativosEngine.buildComparativoUnidades calcula metricas, ticket medio e respeita filtros locais', () => {
    const engine = loadComparativosEngine();
    const res = engine.buildComparativoUnidades(SAMPLE_DATA_MULTI_CMP);
    assert.equal(res.hasDetailedLines, true);
    assert.equal(res.unidades.length, 2);
    assert.equal(res.unidades[0].id, 'u_1');
    assert.equal(res.unidades[0].valAprovado, 900);
    assert.equal(res.unidades[0].valGlosado, 100);
    assert.equal(res.unidades[0].ticketMedio, 10); // 900 / 90
    assert.equal(Number(res.unidades[0].pctParticipacao.toFixed(2)), 64.29); // 900 / 1400 * 100

    // Filtrar apenas subgrupo 0202
    const onlyLab = engine.buildComparativoUnidades(SAMPLE_DATA_MULTI_CMP, { subgrupoCodes: ['0202'] });
    assert.equal(onlyLab.unidades.length, 1);
    assert.equal(onlyLab.unidades[0].id, 'u_2');
    assert.equal(onlyLab.unidades[0].valAprovado, 500);
});

test('ComparativosEngine.buildMatrizUnidadeSubgrupo agrupa por subgrupo e grupo com drill-down e fallback', () => {
    const engine = loadComparativosEngine();
    const matSub = engine.buildMatrizUnidadeSubgrupo(SAMPLE_DATA_MULTI_CMP, { nivel: 'subgrupo', metric: 'valAprovado' });
    assert.equal(matSub.hasDetailedLines, true);
    assert.equal(matSub.columns.length, 3); // 0301, 0202, 0205
    assert.equal(matSub.rows.length, 2);
    assert.equal(matSub.totalGeral, 1400);

    const hospRow = matSub.rows.find(r => r.unidadeId === 'u_1');
    assert.equal(hospRow.total, 900);
    assert.equal(hospRow.cells['0301'].valAprovado, 600);
    assert.equal(hospRow.cells['0301'].procedimentos.length, 1);
    assert.equal(hospRow.cells['0205'].valAprovado, 300);

    const matGrupo = engine.buildMatrizUnidadeSubgrupo(SAMPLE_DATA_MULTI_CMP, { nivel: 'grupo', metric: 'valAprovado' });
    assert.equal(matGrupo.columns.length, 2); // grupo 03 e grupo 02
    const poliGrupoRow = matGrupo.rows.find(r => r.unidadeId === 'u_2');
    assert.equal(poliGrupoRow.cells['02'].valAprovado, 500);

    // Fallback sem linhas
    const matFallback = engine.buildMatrizUnidadeSubgrupo({ unidades: SAMPLE_DATA_MULTI_CMP.unidades, linhas: [] });
    assert.equal(matFallback.hasDetailedLines, false);
    assert.equal(matFallback.rows.length, 0);
});

test('ComparativosEngine.buildComparativoTemporal e buildInsightsGerenciais calculam deltas, casos zero e insights', () => {
    const engine = loadComparativosEngine();
    const temp = engine.buildComparativoTemporal(SAMPLE_DATA_MULTI_CMP, {
        compBase: '01/2026',
        compComparada: '02/2026',
        nivel: 'subgrupo',
        metric: 'valAprovado'
    });
    assert.deepEqual(Array.from(temp.competencias), ['01/2026', '02/2026']);
    const hospTemp = temp.porUnidade.find(u => u.id === 'u_1');
    assert.equal(hospTemp.valBase, 350);
    assert.equal(hospTemp.valComparada, 550);
    assert.equal(hospTemp.deltaAbs, 200);
    assert.equal(Number(hospTemp.deltaPct.toFixed(2)), 57.14);

    // Subgrupo 0205 surgiu em 02/2026 (base = 0)
    const usgTemp = temp.porSubgrupo.find(s => s.codigo === '0205');
    assert.equal(usgTemp.valBase, 0);
    assert.equal(usgTemp.valComparada, 300);
    assert.equal(usgTemp.deltaPct, null);
    assert.equal(usgTemp.novo, true);

    const compUnits = engine.buildComparativoUnidades(SAMPLE_DATA_MULTI_CMP);
    const matSub = engine.buildMatrizUnidadeSubgrupo(SAMPLE_DATA_MULTI_CMP, { nivel: 'subgrupo' });
    const insights = engine.buildInsightsGerenciais({ comparativoUnidades: compUnits, matriz: matSub, temporal: temp });
    assert.equal(insights.liderFaturamento.id, 'u_1');
    assert.equal(insights.maiorGlosa.id, 'u_1');
    assert.equal(insights.maiorCrescimento.id, 'u_1');
    assert.equal(insights.subgrupoLider.codigo, '0301');
});

test('index.html e app.js integram a secao Comparativos Gerenciais e seus containers', () => {
    const html = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/index.html'),
        'utf8'
    );
    assert.match(html, /data-section="comparativos"/);
    assert.match(html, /id="section-comparativos"/);
    assert.doesNotMatch(html, /class="comp-toolbar"/);
    assert.doesNotMatch(html, /id="compUnitsManualPanel"/);
    assert.doesNotMatch(html, /id="compKpiGrid"/);
    assert.doesNotMatch(html, /id="compInsightsStrip"/);
    assert.doesNotMatch(html, /id="chartCompUnidadesBar"/);
    assert.doesNotMatch(html, /id="chartCompEficienciaScatter"/);
    assert.doesNotMatch(html, /id="chartCompSubgrupoStacked"/);
    assert.doesNotMatch(html, /id="chartCompTemporal"/);
    assert.doesNotMatch(html, /id="btnCompStackedAbs"/);
    assert.match(html, /id="compTemporalTableContainer"/);
    assert.match(html, /id="btnCompExportPDF"[^>]*>[\s\S]*PDF Comparativo/);
    assert.doesNotMatch(html, /id="compMatrizContainer"/);
    assert.doesNotMatch(html, /class="table-container comp-matrix-wrapper"/);
    assert.match(html, /id="modalComparativoDrilldown"/);
    assert.match(html, /id="comparativosPresentationOverlay"/);
    assert.match(html, /js\/comparativos-engine\.js/);
    assert.match(html, /js\/comparativos-module\.js/);
    assert.match(appSource, /ComparativosModule/);
    assert.match(appSource, /section === 'comparativos'[\s\S]*?filterBar\.style\.display = 'none'/);

    const fallbackIdx = html.indexOf('id="compFallbackBanner"');
    const temporalIdx = html.indexOf('id="compTemporalTableContainer"');
    assert.equal(fallbackIdx > -1 && temporalIdx > fallbackIdx, true, 'Variação Temporal deve ser exibida apos o banner de fallback');

    const presMatches = html.match(/id="comparativosPresentationOverlay"/g) || [];
    const drillMatches = html.match(/id="modalComparativoDrilldown"/g) || [];
    assert.equal(presMatches.length, 1, 'comparativosPresentationOverlay deve aparecer exatamente 1 vez no index.html');
    assert.equal(drillMatches.length, 1, 'modalComparativoDrilldown deve aparecer exatamente 1 vez no index.html');
    const loginBlockEnd = html.indexOf('id="login-transition"');
    const presIdx = html.indexOf('id="comparativosPresentationOverlay"');
    assert.equal(presIdx > loginBlockEnd, true, 'comparativosPresentationOverlay nao pode ficar dentro de #login-container');
});

const modulePath = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/comparativos-module.js');

function makeMockEl(id) {
    const classes = new Set();
    return {
        id,
        value: '',
        innerHTML: '',
        textContent: '',
        options: [],
        style: {},
        listeners: {},
        children: [],
        dataset: {},
        classList: {
            add: (...c) => c.forEach(x => classes.add(x)),
            remove: (...c) => c.forEach(x => classes.delete(x)),
            toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
            contains: (c) => classes.has(c)
        },
        addEventListener(ev, fn) { this.listeners[ev] = fn; },
        dispatchEvent(ev) { if (this.listeners[ev.type]) this.listeners[ev.type](ev); },
        querySelectorAll: () => [],
        querySelector: () => null,
        closest: () => null,
        getContext: () => ({}),
        toDataURL: () => 'data:image/png;base64,MOCK'
    };
}

function loadComparativosModule() {
    const engineSrc = fs.readFileSync(enginePath, 'utf8');
    const modSrc = fs.readFileSync(modulePath, 'utf8');
    const ids = [
        'compFallbackBanner',
        'compTemporalTableContainer',
        'compTemporalTabUnidade', 'compTemporalTabSubgrupo', 'compTemporalTabProcedimento', 'compTemporalTabCbo',
        'compTemporalGranularity', 'compTemporalPeriodsChips', 'compTemporalDisplayMode',
        'compTemporalCompareMode', 'compTemporalSearch', 'compTemporalSort', 'btnCompTemporalZerados',
        'compTemporalSmartFilter', 'compTemporalSmartLabel', 'compTemporalSmartTrigger',
        'compTemporalSmartTriggerText', 'compTemporalSmartDropdown', 'compTemporalSmartSearch',
        'compTemporalSmartList', 'btnCompTemporalSmartSelectVisible', 'btnCompTemporalSmartClear',
        'modalComparativoDrilldown', 'compDrilldownTitle', 'compDrilldownSubtitle', 'compDrilldownBody',
        'btnCloseCompDrilldown', 'btnCompApresentacao', 'btnCompExportPDF', 'btnCompExportExcel',
        'comparativosPresentationOverlay', 'compPresHeaderTitle', 'compPresHeaderMeta',
        'compPresSlideTitle', 'compPresSlideCounter', 'compPresBody', 'btnCompPresPrev',
        'btnCompPresNext', 'btnCompPresClose', 'compPresDots', 'compPresChartCanvas'
    ];
    const elMap = new Map(ids.map(id => [id, makeMockEl(id)]));
    elMap.get('comparativosPresentationOverlay').classList.add('hidden');
    elMap.get('compFallbackBanner').classList.add('hidden');

    const chartInstances = [];
    class MockChart {
        constructor(ctx, cfg) {
            this.ctx = ctx;
            this.config = cfg;
            this.destroyed = false;
            chartInstances.push(this);
        }
        destroy() { this.destroyed = true; }
    }

    const sandbox = {
        console,
        Chart: MockChart,
        ARGOS_COLORS: {
            blue: '#1565C0', green: '#2E7D32', red: '#C62828', orange: '#E65100', teal: '#00796B',
            palette: ['#1565C0', '#2E7D32', '#E65100', '#6A1B9A', '#00796B', '#C62828']
        },
        APP_STATE: { data: SAMPLE_DATA_MULTI_CMP, filteredData: SAMPLE_DATA_MULTI_CMP, filters: {} },
        SIGTAP_SUBGRUPOS: {
            '0202': 'Diagnóstico em Laboratório Clínico',
            '0205': 'Diagnóstico por Ultrassonografia',
            '0301': 'Consultas / Atendimentos / Acompanhamentos'
        },
        SIGTAP_TABELA: {
            '0301010072': { codigo: '0301010072', nome: 'CONSULTA MEDICA', vl_sa: 10, grupo: '03', subgrupo: '01' },
            '0202010279': { codigo: '0202010279', nome: 'COLESTEROL', vl_sa: 1.85, grupo: '02', subgrupo: '02' },
            '0205020046': { codigo: '0205020046', nome: 'ULTRASSONOGRAFIA', vl_sa: 37.95, grupo: '02', subgrupo: '05' }
        },
        getSigtapProcedimento(code) { return this.SIGTAP_TABELA[String(code || '').replace(/\D/g, '')] || null; },
        classificarStatus: (pct) => ({ status: pct >= 95 ? 'EXCELENTE' : 'BOA', label: 'OK', cls: 'ok' }),
        getFilteredData: () => SAMPLE_DATA_MULTI_CMP,
        showToast() {},
        document: {
            addEventListener() {},
            getElementById: (id) => elMap.get(id) || null,
            querySelectorAll: () => [],
            createElement: (tag) => makeMockEl(tag)
        }
    };
    sandbox.window = sandbox;
    vm.createContext(sandbox);
    vm.runInContext(engineSrc, sandbox);
    vm.runInContext(modSrc, sandbox);
    return { mod: sandbox.ComparativosModule, elMap, chartInstances, sandbox };
}

test('ComparativosModule renderiza Variacao Temporal, fallback e controla Modo Apresentacao (slides 1..5)', () => {
    const { mod, elMap } = loadComparativosModule();
    mod.init();
    mod.render(SAMPLE_DATA_MULTI_CMP);

    assert.equal(elMap.get('compFallbackBanner').classList.contains('hidden'), true);
    assert.match(elMap.get('compTemporalTableContainer').innerHTML, /HOSPITAL MUNICIPAL/);
    assert.match(elMap.get('compTemporalTableContainer').innerHTML, /01\/2026/);

    // Fallback sem linhas mostra banner
    mod.render({ unidades: SAMPLE_DATA_MULTI_CMP.unidades, faturamentoMensal: SAMPLE_DATA_MULTI_CMP.faturamentoMensal, linhas: [] });
    assert.equal(elMap.get('compFallbackBanner').classList.contains('hidden'), false);

    // Modo Apresentacao
    mod.render(SAMPLE_DATA_MULTI_CMP);
    mod.openPresentationMode();
    assert.equal(elMap.get('comparativosPresentationOverlay').classList.contains('hidden'), false);
    assert.equal(elMap.get('compPresSlideCounter').textContent, '1 / 5');
    mod.nextSlide();
    assert.equal(elMap.get('compPresSlideCounter').textContent, '2 / 5');
    mod.prevSlide();
    assert.equal(elMap.get('compPresSlideCounter').textContent, '1 / 5');
    mod.closePresentationMode();
    assert.equal(elMap.get('comparativosPresentationOverlay').classList.contains('hidden'), true);
});

test('ComparativosModule.exportPDF e exportExcel geram PDF Comparativo e Excel premium com cabecalho, logo e abas completas', async () => {
    const { mod, sandbox } = loadComparativosModule();
    const pdfCalls = { headers: 0, headerOptions: null, footers: 0, tables: [], images: [], texts: [], textCalls: [], saved: [] };
    const worksheets = [];
    const workbookImages = [];
    const downloads = [];

    class MockJsPDF {
        constructor(orientation, unit, format) {
            this.orientation = orientation;
            this.unit = unit;
            this.format = format;
            this.internal = { pageSize: { getWidth: () => 297, getHeight: () => 210 } };
            this.pages = 1;
        }
        setFont() {}
        setFontSize() {}
        setTextColor() {}
        setFillColor() {}
        setDrawColor() {}
        setLineWidth() {}
        roundedRect() {}
        rect() {}
        line() {}
        text(txt, x, y, opts) {
            pdfCalls.texts.push(String(txt || ''));
            pdfCalls.textCalls.push({ txt: String(txt || ''), x, y, opts: opts || null });
        }
        addPage() { this.pages += 1; }
        addImage(src, fmt, x, y, w, h) { pdfCalls.images.push({ src, fmt, x, y, w, h }); }
        autoTable(opts) { pdfCalls.tables.push(opts); this.lastAutoTable = { finalY: (opts.startY || 40) + 30 }; }
        getNumberOfPages() { return this.pages; }
        setPage() {}
        save(name) { pdfCalls.saved.push(name); }
    }

    class MockWorksheet {
        constructor(name) {
            this.name = name;
            this.columns = [];
            this.rows = [];
            this.cells = new Map();
            this.addedImages = [];
            this.autoFilter = null;
        }
        addRow(r) {
            const arr = Array.isArray(r) ? r : Object.values(r);
            const rowIdx = this.rows.length + 1;
            const rowObj = {
                values: arr,
                height: 18,
                font: null,
                fill: null,
                eachCell(cbOrOpts, maybeCb) {
                    const cb = typeof cbOrOpts === 'function' ? cbOrOpts : maybeCb;
                    arr.forEach((v, idx) => cb({ value: v, numFmt: '', alignment: {}, border: {}, font: {}, fill: {} }, idx + 1));
                }
            };
            arr.forEach((v, idx) => {
                this.cells.set(`${rowIdx}:${idx + 1}`, { value: v, font: {}, fill: {}, alignment: {}, border: {}, numFmt: '' });
            });
            this.rows.push(rowObj);
            return rowObj;
        }
        getRow(idx) {
            while (this.rows.length < idx) this.addRow([]);
            return this.rows[idx - 1];
        }
        getCell(r, c) {
            const key = `${r}:${c}`;
            if (!this.cells.has(key)) {
                this.cells.set(key, { value: '', font: {}, fill: {}, alignment: {}, border: {}, numFmt: '' });
            }
            return this.cells.get(key);
        }
        getColumn() {
            return { width: 14 };
        }
        mergeCells() {}
        addImage(id, pos) {
            this.addedImages.push({ id, pos });
        }
    }

    sandbox.localStorage = {
        getItem: (k) => (k === 'argos_custom_logo' ? 'data:image/png;base64,iVBORw0KGgo=' : null)
    };
    sandbox.SCAAR_LOGO_BASE64 = 'data:image/png;base64,SCAAR';
    sandbox.jspdf = { jsPDF: MockJsPDF };
    sandbox.PDFExport = {
        async drawUnifiedHeader(doc, d, title, pageW, margin, options) {
            pdfCalls.headers += 1;
            pdfCalls.headerTitle = title;
            pdfCalls.headerOptions = options || null;
            return { headerBottomY: 36 };
        },
        addFooter(doc, pageW, pageH, p, totalPages, scaarImg) {
            pdfCalls.footers += 1;
            pdfCalls.footerLogo = scaarImg;
        }
    };
    sandbox.getActiveExportFilters = () => ({ filtersArr: [], filterTextArr: ['Unidade: TODAS'] });
    sandbox.ExcelJS = {
        Workbook: class MockWorkbook {
            addImage(img) {
                workbookImages.push(img);
                return workbookImages.length;
            }
            addWorksheet(name) {
                const ws = new MockWorksheet(name);
                worksheets.push(ws);
                return ws;
            }
            get xlsx() {
                return { writeBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
            }
        }
    };
    sandbox.Blob = class MockBlob { constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; } };
    sandbox.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL() {} };
    sandbox.document.createElement = (tag) => {
        if (tag === 'a') {
            return {
                href: '',
                download: '',
                click() { downloads.push(this.download); }
            };
        }
        return makeMockEl(tag);
    };
    sandbox.document.body = { appendChild() {}, removeChild() {} };

    mod.init();
    mod.render(SAMPLE_DATA_MULTI_CMP);

    assert.equal(typeof mod.exportPDF, 'function');
    assert.equal(typeof mod.exportExcel, 'function');

    await mod.exportPDF();
    assert.equal(pdfCalls.headers >= 1, true);
    assert.equal(pdfCalls.footers >= 1, true);
    assert.equal(pdfCalls.footerLogo, 'data:image/png;base64,SCAAR');
    assert.match(pdfCalls.headerTitle, /PDF COMPARATIVO|COMPARATIVO/i);
    assert.ok(pdfCalls.headerOptions && pdfCalls.headerOptions.customLine3, 'drawUnifiedHeader deve receber customLine3 com filtros da tela');
    assert.match(pdfCalls.headerOptions.customLine3, /Visao:.*Agrupamento:.*Exibicao:.*Periodos:/);
    // Nao deve duplicar a barra Visao:/Periodos: solta abaixo do cabecalho
    assert.equal(pdfCalls.texts.some(t => /^Visao:\s*Por Unidade/.test(t)), false);
    // KPIs com textos centralizados (4 cards x 3 linhas = 12 chamadas align: center)
    const centeredKpiTexts = pdfCalls.textCalls.filter(c => c.opts && c.opts.align === 'center');
    assert.equal(centeredKpiTexts.length >= 12, true);
    // Cabecalho "Unidade de Saude" e linha "Todas as Unidades" centralizados nas tabelas
    assert.equal(pdfCalls.tables[0].head[0][0].styles.halign, 'center');
    const mockTotalCell = { section: 'body', row: { index: 0 }, column: { index: 0 }, cell: { raw: 'Todas as Unidades (2)', styles: {} } };
    pdfCalls.tables[0].didParseCell(mockTotalCell);
    assert.equal(mockTotalCell.cell.styles.halign, 'center');
    assert.equal(pdfCalls.tables[1].head[0][1].styles ? pdfCalls.tables[1].head[0][1].styles.halign : undefined, 'center');
    const mockConsolTotalCell = { section: 'body', row: { index: pdfCalls.tables[1].body.length - 1 }, column: { index: 1 }, cell: { raw: 'Todas as Unidades', styles: {} } };
    pdfCalls.tables[1].didParseCell(mockConsolTotalCell);
    assert.equal(mockConsolTotalCell.cell.styles.halign, 'center');
    assert.equal(pdfCalls.tables.length >= 3, true);
    assert.equal(pdfCalls.saved.length, 1);
    assert.match(pdfCalls.saved[0], /^ARGOS_PDF_COMPARATIVO_.*\.pdf$/);
    // Sem glifos Unicode quebrados no jsPDF Helvetica
    const allPdfStr = pdfCalls.texts.join(' ') + JSON.stringify(pdfCalls.tables.map(t => [t.head, t.body]));
    assert.doesNotMatch(allPdfStr, /[▲▼→]/);

    await mod.exportExcel();
    assert.deepEqual(
        worksheets.map(w => w.name),
        ['Resumo_Executivo', 'Variacao_Temporal_Ativa', 'Comparativo_Unidades', 'Matriz_Unidade_Subgrupo', 'Comparativo_Temporal']
    );
    assert.equal(workbookImages.length >= 1, true);
    const resumoWs = worksheets.find(w => w.name === 'Resumo_Executivo');
    assert.equal(resumoWs.getCell(1, 2).value, 'PREFEITURA MUNICIPAL DE BACABAL-MA');
    assert.equal(resumoWs.getCell(2, 2).value, 'SECRETARIA MUNICIPAL DE SAÚDE');
    assert.equal(resumoWs.getCell(3, 2).value, 'SUPERINTENDÊNCIA DE CONTROLE, AVALIAÇÃO, AUDITORIA E REGULAÇÃO - SCAAR');
    assert.equal(resumoWs.getCell(4, 2).value, 'CNPJ 07.186.334/0001-40');
    const matrizWs = worksheets.find(w => w.name === 'Matriz_Unidade_Subgrupo');
    const matrizAllRows = JSON.stringify(matrizWs.rows.map(r => r.values));
    assert.match(matrizAllRows, /0301/);
    assert.match(matrizAllRows, /0202/);
    assert.match(matrizAllRows, /0205/);
    assert.equal(downloads.length, 1);
    assert.match(downloads[0], /^ARGOS_COMPARATIVO_.*\.xlsx$/);
});

test('ComparativosEngine.buildVariacaoTemporalMultiPeriodo agrupa meses, quadrimestres e semestres para Unidade, Subgrupo, Procedimento e CBO', () => {
    const engine = loadComparativosEngine();
    const datasetMultiPeriodo = {
        municipio: 'BACABAL',
        uf: 'MA',
        linhas: [
            // Q1 / S1 (01/2026 e 02/2026)
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
            { uId: 'u_2', uCnes: '200', uNome: 'POLICLINICA', proc: '020201027-9', cbo: '223505', mes: '01', cmp: '01/2026', qtdApresentada: 20, qtdAprovada: 20, qtdGlosada: 0, valApresentado: 200, valAprovado: 200, valGlosado: 0 },
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '02', cmp: '02/2026', qtdApresentada: 15, qtdAprovada: 15, qtdGlosada: 0, valApresentado: 150, valAprovado: 150, valGlosado: 0 },
            // Q2 / S1 (05/2026) -> u_2 caiu para zero!
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '05', cmp: '05/2026', qtdApresentada: 40, qtdAprovada: 40, qtdGlosada: 0, valApresentado: 400, valAprovado: 400, valGlosado: 0 },
            // Q3 / S2 (09/2026) -> u_1 e novo procedimento 020502004-6
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '020502004-6', cbo: '225125', mes: '09', cmp: '09/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 300, valAprovado: 300, valGlosado: 0 }
        ]
    };

    // 1) Mensal por Unidade (com ultimo_vs_anterior e ultimo_vs_primeiro)
    const mensal = engine.buildVariacaoTemporalMultiPeriodo(datasetMultiPeriodo, {
        granularity: 'mensal',
        dimension: 'unidade',
        compareMode: 'ultimo_vs_primeiro'
    });
    assert.deepEqual(Array.from(mensal.periods.map(p => p.key)), ['01/2026', '02/2026', '05/2026', '09/2026']);
    const u1Mensal = mensal.rows.find(r => r.id === 'u_1');
    const u2Mensal = mensal.rows.find(r => r.id === 'u_2');
    assert.equal(u1Mensal.totalValor, 950);
    assert.equal(u1Mensal.totalQtd, 75);
    assert.equal(u1Mensal.deltaValorAbs, 200); // 300 (09/2026) - 100 (01/2026)
    assert.equal(u1Mensal.deltaQtdAbs, 0);    // 10 - 10
    assert.equal(u2Mensal.zeradoUltimoPeriodo, true);
    assert.equal(mensal.totals.totalValor, 1150);
    assert.equal(mensal.totals.totalQtd, 95);

    // 2) Quadrimestres (Q1, Q2, Q3)
    const quad = engine.buildVariacaoTemporalMultiPeriodo(datasetMultiPeriodo, {
        granularity: 'quadrimestre',
        dimension: 'unidade'
    });
    assert.deepEqual(Array.from(quad.periods.map(p => p.key)), ['2026-Q1', '2026-Q2', '2026-Q3']);
    const u1Quad = quad.rows.find(r => r.id === 'u_1');
    assert.equal(u1Quad.cells['2026-Q1'].valor, 250);
    assert.equal(u1Quad.cells['2026-Q1'].qtd, 25);
    assert.equal(u1Quad.cells['2026-Q2'].valor, 400);
    assert.equal(u1Quad.cells['2026-Q3'].valor, 300);

    // 3) Semestres (S1, S2) por Procedimento e CBO
    const semProc = engine.buildVariacaoTemporalMultiPeriodo(datasetMultiPeriodo, {
        granularity: 'semestre',
        dimension: 'procedimento'
    });
    assert.deepEqual(Array.from(semProc.periods.map(p => p.key)), ['2026-S1', '2026-S2']);
    const pUsg = semProc.rows.find(r => r.codigo.replace(/\D/g, '') === '0205020046');
    assert.equal(pUsg.novoNoUltimoPeriodo, true);
    assert.equal(pUsg.cells['2026-S2'].valor, 300);
    assert.equal(pUsg.cells['2026-S2'].qtd, 10);

    const semCbo = engine.buildVariacaoTemporalMultiPeriodo(datasetMultiPeriodo, {
        granularity: 'semestre',
        dimension: 'cbo'
    });
    assert.equal(semCbo.rows.some(r => r.codigo === '225125'), true);
});

test('ComparativosModule exibe bloco Variacao Temporal em largura total com 4 abas, quadrimestres/semestres, R$+Qtd e filtro de zerados', () => {
    const html = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/index.html'),
        'utf8'
    );
    assert.match(html, /id="compTemporalTabUnidade"/);
    assert.match(html, /id="compTemporalTabSubgrupo"/);
    assert.match(html, /id="compTemporalTabProcedimento"/);
    assert.match(html, /id="compTemporalTabCbo"/);
    assert.match(html, /id="compTemporalGranularity"/);
    assert.match(html, /id="compTemporalPeriodsChips"/);
    assert.match(html, /id="compTemporalDisplayMode"/);
    assert.match(html, /id="compTemporalSearch"/);
    assert.match(html, /id="btnCompTemporalZerados"/);
    assert.doesNotMatch(html, /id="compTemporalTableContainer" class="comp-temporal-grid"/);

    const { mod, elMap } = loadComparativosModule();
    elMap.get('compTemporalGranularity').value = 'mensal';
    elMap.get('compTemporalDisplayMode').value = 'both';
    elMap.get('compTemporalCompareMode').value = 'ultimo_vs_anterior';
    elMap.get('compTemporalSort').value = 'total_desc';

    mod.init();
    mod.render(SAMPLE_DATA_MULTI_CMP);

    const tableHtml = elMap.get('compTemporalTableContainer').innerHTML;
    assert.match(tableHtml, /Todas as Unidades \(2\)/);
    assert.match(tableHtml, /% Rede/);
    assert.match(tableHtml, /Qtd\./);
    assert.match(tableHtml, /Valor \(R\$\)/);
    assert.match(tableHtml, /HOSPITAL MUNICIPAL/);

    // Padrao de selecao dos 2 ultimos meses quando ha >= 3 meses disponiveis
    const fourMonthsData = {
        ...SAMPLE_DATA_MULTI_CMP,
        linhas: [
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '02', cmp: '02/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '03', cmp: '03/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '04', cmp: '04/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 }
        ]
    };
    const { mod: mod4, elMap: elMap4 } = loadComparativosModule();
    mod4.init();
    mod4.render(fourMonthsData);
    const fourHtml = elMap4.get('compTemporalTableContainer').innerHTML;
    assert.doesNotMatch(fourHtml, /01\/2026/);
    assert.doesNotMatch(fourHtml, /02\/2026/);
    assert.match(fourHtml, /03\/2026/);
    assert.match(fourHtml, /04\/2026/);

    // Alternar para aba Procedimento
    assert.equal(typeof mod.setTemporalDimension, 'function');
    mod.setTemporalDimension('procedimento');
    assert.match(elMap.get('compTemporalTableContainer').innerHTML, /CONSULTA MEDICA/);

    // Alternar para quadrimestre
    elMap.get('compTemporalGranularity').value = 'quadrimestre';
    elMap.get('compTemporalGranularity').dispatchEvent({ type: 'change', target: elMap.get('compTemporalGranularity') });
    assert.match(elMap.get('compTemporalTableContainer').innerHTML, /1º Quad\/2026/);

    // Verificar classes de contraste/alternancia de periodos, headerRow2 sem sticky/min-width na coluna 2, e layout compacto
    const cssSrc = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/css/style.css'),
        'utf8'
    );
    assert.match(cssSrc, /\.comp-temporal-subtitle\s*\{[^}]*rgba\(255,\s*255,\s*255/s);
    assert.doesNotMatch(cssSrc, /\.comp-temporal-table th:first-child/);
    assert.match(cssSrc, /\.comp-temporal-table thead tr:first-child th:first-child/);
    assert.match(cssSrc, /\.comp-temporal-table tbody td:not\(:first-child\)\s*\{[^}]*text-align:\s*center/s);
    assert.doesNotMatch(cssSrc, /\.comp-temporal-table tbody td\.comp-period-odd\s*\{[^}]*#e2e8f0/is);
    assert.match(cssSrc, /\.comp-delta-stack \.comp-delta-badge\s*\{[^}]*font-size:\s*0\.8[2-9]rem/s);
    assert.match(tableHtml, /comp-temporal-table is-compact/);
    assert.match(tableHtml, /comp-period-even/);
    assert.match(tableHtml, /comp-period-odd/);
    assert.match(tableHtml, /comp-delta-stack/);
    assert.doesNotMatch(tableHtml, /<td class="text-right comp-period-even/);
});

test('Filtro inteligente multi-select adapta opcoes a aba ativa e recalcula totais para selecoes multiplas', () => {
    const html = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/index.html'),
        'utf8'
    );
    assert.match(html, /id="compTemporalSmartFilter"/);
    assert.match(html, /id="compTemporalSmartLabel"/);
    assert.match(html, /id="compTemporalSmartTrigger"/);
    assert.match(html, /id="compTemporalSmartDropdown"/);
    assert.match(html, /id="compTemporalSmartList"/);

    const { mod, elMap } = loadComparativosModule();
    elMap.get('compTemporalSmartDropdown').classList.add('hidden');
    mod.init();
    mod.render(SAMPLE_DATA_MULTI_CMP);

    // 1) Na aba Unidade, label e lista refletem Unidades
    assert.match(elMap.get('compTemporalSmartLabel').textContent, /Unidades/i);
    assert.match(elMap.get('compTemporalSmartList').innerHTML, /HOSPITAL MUNICIPAL/);
    assert.match(elMap.get('compTemporalSmartList').innerHTML, /POLICLINICA/);

    // 2) Selecionar multiplas unidades (aqui apenas u_2 para testar filtragem e recalculo)
    assert.equal(typeof mod.setTemporalSmartSelection, 'function');
    mod.setTemporalSmartSelection(['u_2']);
    let filteredHtml = elMap.get('compTemporalTableContainer').innerHTML;
    assert.match(filteredHtml, /POLICLINICA/);
    assert.doesNotMatch(filteredHtml, /HOSPITAL MUNICIPAL/);
    assert.match(filteredHtml, /Todas as Unidades \(1\)/);
    assert.equal(elMap.get('compTemporalSmartTriggerText').textContent, 'POLICLINICA');

    // 3) Selecionar 2 procedimentos na aba Procedimento
    mod.setTemporalDimension('procedimento');
    assert.match(elMap.get('compTemporalSmartLabel').textContent, /Procedimentos/i);
    assert.match(elMap.get('compTemporalSmartList').innerHTML, /030101007-2/);
    mod.setTemporalSmartSelection(['0301010072', '0205020046']);
    assert.equal(elMap.get('compTemporalSmartTriggerText').textContent, '2 selecionados');
    const procHtml = elMap.get('compTemporalTableContainer').innerHTML;
    assert.match(procHtml, /CONSULTA MEDICA/);
    assert.match(procHtml, /ULTRASSONOGRAFIA/);
    assert.doesNotMatch(procHtml, /COLESTEROL/);
    assert.match(procHtml, /Todos os Procedimentos \(2\)/);

    // 4) Na aba Subgrupo e CBO, label e lista mudam contextualmente
    mod.setTemporalDimension('subgrupo');
    assert.match(elMap.get('compTemporalSmartLabel').textContent, /Subgrupos/i);
    mod.setTemporalDimension('cbo');
    assert.match(elMap.get('compTemporalSmartLabel').textContent, /CBO/i);
});

test('PDFExport.drawUnifiedHeader suporta customLine3 e extraFilterText preservando padrao quando omitido', async () => {
    const exportCode = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/export.js'),
        'utf8'
    );
    const drawnTexts = [];
    const mockDoc = {
        setFont() {},
        setFontSize() {},
        setTextColor() {},
        setFillColor() {},
        roundedRect() {},
        splitTextToSize: (txt) => [String(txt)],
        text: (txt) => drawnTexts.push(String(txt))
    };
    const sandbox = {
        window: { normalizeFilterList: () => [] },
        document: { getElementById: () => null },
        APP_STATE: { data: { municipio: 'BACABAL', uf: 'MA' } },
        localStorage: { getItem: () => null },
        datasets: [],
        Map, Set, Array, String, Math, Date
    };
    vm.createContext(sandbox);
    vm.runInContext(`${exportCode}\n;window.__PDFExport = PDFExport;`, sandbox);
    const PDFExport = sandbox.window.__PDFExport;

    await PDFExport.drawUnifiedHeader(
        mockDoc,
        { municipio: 'BACABAL', uf: 'MA', competencia: '10/2025, 10/2026' },
        'PDF COMPARATIVO - POR UNIDADE',
        297,
        14,
        { customLine3: 'Visao: Por Unidade | Agrupamento: Meses | Exibicao: Financeiro + Quantitativo | Periodos: 09/2026, 10/2026' }
    );
    assert.equal(drawnTexts.some(t => t.startsWith('Visao: Por Unidade')), true);
    assert.equal(drawnTexts.some(t => t.startsWith('Competência:')), false);

    drawnTexts.length = 0;
    await PDFExport.drawUnifiedHeader(
        mockDoc,
        { municipio: 'BACABAL', uf: 'MA', competencia: '10/2025' },
        'RELATORIO PADRAO',
        297,
        14
    );
    assert.equal(drawnTexts.some(t => t.startsWith('Competência: 10/2025')), true);
});

test('Serie Historica alterna cores de Total Periodo e Media conforme paridade da quantidade de periodos sem repetir cores adjacentes', () => {
    const cssSrc = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/css/style.css'),
        'utf8'
    );
    // CSS deve definir bandas azul e verde para as colunas de resumo
    assert.match(cssSrc, /\.comp-temporal-table thead th\.comp-band-blue/);
    assert.match(cssSrc, /\.comp-temporal-table tbody td\.comp-band-blue/);
    assert.match(cssSrc, /\.comp-temporal-table thead th\.comp-band-green/);
    assert.match(cssSrc, /\.comp-temporal-table tbody td\.comp-band-green/);

    const twoMonthsData = {
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: '09/2026, 10/2026',
        linhas: [
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '09', cmp: '09/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
            { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '030101007-2', cbo: '225125', mes: '10', cmp: '10/2026', qtdApresentada: 20, qtdAprovada: 20, qtdGlosada: 0, valApresentado: 200, valAprovado: 200, valGlosado: 0 }
        ]
    };

    const { mod, elMap } = loadComparativosModule();
    elMap.get('compTemporalGranularity').value = 'mensal';
    elMap.get('compTemporalDisplayMode').value = 'both';
    mod.init();
    mod.render(twoMonthsData);

    // Com 2 meses (09/2026=even/azul, 10/2026=odd/verde): Total Periodo deve ser azul e Media deve ser verde
    const evenHtml = elMap.get('compTemporalTableContainer').innerHTML;
    assert.match(evenHtml, /<th[^>]*class="[^"]*comp-period-total[^"]*comp-band-blue[^"]*"[^>]*>Total Período<\/th>/);
    assert.match(evenHtml, /<th[^>]*class="[^"]*comp-period-avg[^"]*comp-band-green[^"]*"[^>]*>Média<\/th>/);
    assert.match(evenHtml, /<td[^>]*class="[^"]*comp-period-total[^"]*comp-band-blue[^"]*"/);
    assert.match(evenHtml, /<td[^>]*class="[^"]*comp-period-avg[^"]*comp-band-green[^"]*"/);

    // Com 1 periodo (quadrimestre de 09/2026+10/2026 => 3o Quad/2026 = even/azul): Total Periodo deve ser verde e Media deve ser azul
    elMap.get('compTemporalGranularity').value = 'quadrimestre';
    elMap.get('compTemporalGranularity').dispatchEvent({ type: 'change', target: elMap.get('compTemporalGranularity') });
    const oddHtml = elMap.get('compTemporalTableContainer').innerHTML;
    assert.match(oddHtml, /<th[^>]*class="[^"]*comp-period-total[^"]*comp-band-green[^"]*"[^>]*>Total Período<\/th>/);
    assert.match(oddHtml, /<th[^>]*class="[^"]*comp-period-avg[^"]*comp-band-blue[^"]*"[^>]*>Média<\/th>/);
    assert.match(oddHtml, /<td[^>]*class="[^"]*comp-period-total[^"]*comp-band-green[^"]*"/);
    assert.match(oddHtml, /<td[^>]*class="[^"]*comp-period-avg[^"]*comp-band-blue[^"]*"/);
});


