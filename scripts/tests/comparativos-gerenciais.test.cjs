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
