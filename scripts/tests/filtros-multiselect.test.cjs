const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const appSource = fs.readFileSync(
    path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/app.js'),
    'utf8'
);
const exportSource = fs.readFileSync(
    path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/export.js'),
    'utf8'
);

function makeSelectEl(id, options = []) {
    const opts = options.map(o => ({ value: o.value, text: o.text, selected: Boolean(o.selected) }));
    const el = {
        id,
        multiple: false,
        options: opts,
        listeners: {},
        style: {},
        classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
        get selectedIndex() {
            return this.options.findIndex(o => o.selected);
        },
        get value() {
            const sel = this.options.find(o => o.selected);
            return sel ? sel.value : (this.options[0] ? this.options[0].value : '');
        },
        set value(v) {
            // Comportamento padrao HTML5 DOM: atribuir el.value limpa todas as outras opcoes selecionadas, mesmo em multiple
            this.options.forEach(o => {
                o.selected = (String(o.value) === String(v));
            });
        },
        innerHTML: '',
        addEventListener(ev, fn) { this.listeners[ev] = fn; },
        dispatchEvent(ev) { if (this.listeners[ev.type]) this.listeners[ev.type](ev); },
        querySelectorAll() { return []; },
        closest() { return null; }
    };
    return el;
}

function setupAppEnv(datasets, filterDefs = {}) {
    const elements = new Map();
    const defaultDefs = {
        filterAno: [{ value: 'all', text: 'Todos' }, { value: '2026', text: '2026' }, { value: '2025', text: '2025' }],
        filterMes: [{ value: 'all', text: 'Todos' }, { value: '01', text: 'Janeiro' }, { value: '02', text: 'Fevereiro' }, { value: '06', text: 'Junho' }],
        filterUnidade: [
            { value: 'all', text: 'Todas' },
            { value: 'u_1', text: 'HOSPITAL MARIA SOCORRO BRANDAO' },
            { value: 'u_2', text: 'POLICLINICA DE BACABAL' },
            { value: 'u_3', text: 'CAPS II BACABAL' }
        ],
        filterProcedimento: [
            { value: 'all', text: 'Todos' },
            { value: '030101007-2', text: '030101007-2 - CONSULTA MEDICA' },
            { value: '021102003-6', text: '021102003-6 - ELETROCARDIOGRAMA' }
        ],
        filterCbo: [
            { value: 'all', text: 'Todos' },
            { value: '225125', text: '225125 - Médico clínico' },
            { value: '223505', text: '223505 - Enfermeiro' }
        ],
        filterStatus: [
            { value: 'all', text: 'Todos' },
            { value: 'EXCELENTE', text: 'Excelente' },
            { value: 'BOA', text: 'Boa' },
            { value: 'CRITICA', text: 'Crítica' }
        ],
        ...filterDefs
    };

    Object.entries(defaultDefs).forEach(([id, opts]) => {
        elements.set(id, makeSelectEl(id, opts));
    });

    const pillContainer = { innerHTML: '', style: {} };
    const badgeEl = { textContent: '', style: {} };
    elements.set('filterSelectedPillsContainer', pillContainer);
    elements.set('filter-active-count', badgeEl);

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
        CBO_DICTIONARY: { '225125': 'Médico clínico', '223505': 'Enfermeiro' },
        getSigtapProcedimento: () => null,
        classificarStatus: (pct) => ({ status: pct >= 90 ? 'EXCELENTE' : (pct >= 70 ? 'BOA' : 'CRITICA'), label: 'OK', cls: 'ok' }),
        showToast() {},
        renderAll() {},
        getComputedStyle: () => ({ display: 'none' })
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(appSource, ctx);
    vm.runInContext(exportSource + '\nthis.PDFExport = PDFExport; this.getActiveExportFilters = getActiveExportFilters;', ctx);

    return { ctx, elements, pillContainer, badgeEl };
}

test('normalizeFilterList normaliza valor unico, all e arrays multi-select', () => {
    const { ctx } = setupAppEnv([]);
    assert.equal(typeof ctx.normalizeFilterList, 'function');
    assert.deepEqual(Array.from(ctx.normalizeFilterList('all')), []);
    assert.deepEqual(Array.from(ctx.normalizeFilterList('')), []);
    assert.deepEqual(Array.from(ctx.normalizeFilterList(null)), []);
    assert.deepEqual(Array.from(ctx.normalizeFilterList('u_1')), ['u_1']);
    assert.deepEqual(Array.from(ctx.normalizeFilterList(['u_1', 'u_2', 'all', 'u_1'])), ['u_1', 'u_2']);
});

test('getFilteredData filtra corretamente multiplas unidades, competencias, procedimentos, CBOs e status', () => {
    const datasets = [
        {
            municipio: 'BACABAL',
            uf: 'MA',
            competencia: 'JAN/2026',
            ano: '2026',
            linhas: [
                { uId: 'u_1', uCnes: '1', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
                { uId: 'u_2', uCnes: '2', uNome: 'POLICLINICA DE BACABAL', proc: '021102003-6', cbo: '223505', mes: '01', cmp: '01/2026', qtdApresentada: 20, qtdAprovada: 16, qtdGlosada: 4, valApresentado: 200, valAprovado: 160, valGlosado: 40 },
                { uId: 'u_3', uCnes: '3', uNome: 'CAPS II BACABAL', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 30, qtdAprovada: 15, qtdGlosada: 15, valApresentado: 300, valAprovado: 150, valGlosado: 150 }
            ]
        },
        {
            municipio: 'BACABAL',
            uf: 'MA',
            competencia: 'JUN/2026',
            ano: '2026',
            linhas: [
                { uId: 'u_1', uCnes: '1', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '021102003-6', cbo: '223505', mes: '06', cmp: '06/2026', qtdApresentada: 5, qtdAprovada: 5, qtdGlosada: 0, valApresentado: 50, valAprovado: 50, valGlosado: 0 },
                { uId: 'u_2', uCnes: '2', uNome: 'POLICLINICA DE BACABAL', proc: '030101007-2', cbo: '225125', mes: '02', cmp: '02/2026', qtdApresentada: 8, qtdAprovada: 8, qtdGlosada: 0, valApresentado: 80, valAprovado: 80, valGlosado: 0 }
            ]
        }
    ];

    const { ctx } = setupAppEnv(datasets);

    // 1) Multiplas unidades (u_1 + u_2) e multiplos meses (01 + 06)
    ctx.APP_STATE.filters = {
        ano: ['2026'],
        mes: ['01', '06'],
        unidade: ['u_1', 'u_2'],
        procedimento: 'all',
        cbo: 'all',
        status: 'all'
    };
    let filtered = ctx.getFilteredData();
    assert.equal(filtered.unidades.length, 2);
    assert.equal(filtered.resumo.qtdAprovada, 31); // 10 + 16 + 5 (exclui mes 02 e u_3)

    // 2) Multiplos procedimentos e multiplos CBOs
    ctx.APP_STATE.filters = {
        ano: 'all',
        mes: 'all',
        unidade: 'all',
        procedimento: ['030101007-2', '021102003-6'],
        cbo: ['225125', '223505'],
        status: ['EXCELENTE', 'BOA'] // u_1 (100% EXCELENTE) e u_2 (~85.7% BOA); exclui u_3 (50% CRITICA)
    };
    filtered = ctx.getFilteredData();
    assert.deepEqual(Array.from(filtered.unidades.map(u => u.id)).sort(), ['u_1', 'u_2']);
});

test('updateFilterSummary e getActiveExportFilters exibem nomes completos de multiplas selecoes', () => {
    const { ctx, elements, pillContainer, badgeEl } = setupAppEnv([]);
    const selUnidade = elements.get('filterUnidade');
    selUnidade.options[0].selected = false;
    selUnidade.options[1].selected = true; // HOSPITAL MARIA SOCORRO BRANDAO
    selUnidade.options[2].selected = true; // POLICLINICA DE BACABAL

    const selAno = elements.get('filterAno');
    selAno.options[0].selected = false;
    selAno.options[1].selected = true; // 2026
    selAno.options[2].selected = true; // 2025

    ctx.APP_STATE.filters = {
        ano: ['2026', '2025'],
        mes: 'all',
        unidade: ['u_1', 'u_2'],
        procedimento: 'all',
        cbo: 'all',
        status: 'all'
    };

    ctx.updateFilterSummary();
    assert.equal(badgeEl.textContent, '2 ativos');
    assert.match(pillContainer.innerHTML, /HOSPITAL MARIA SOCORRO BRANDAO, POLICLINICA DE BACABAL/);
    assert.match(pillContainer.innerHTML, /2026, 2025/);

    const expFilters = ctx.getActiveExportFilters();
    assert.ok(expFilters.filterTextArr.some(t => t.includes('Unidade: HOSPITAL MARIA SOCORRO BRANDAO, POLICLINICA DE BACABAL')));
    assert.ok(expFilters.filterTextArr.some(t => t.includes('Ano: 2026, 2025')));
});

test('_collectMensalSigtapLinhas filtra multiplas unidades, meses, anos e CBOs na exportacao PDF', () => {
    const datasets = [{
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JAN/2026',
        ano: '2026',
        linhas: [
            { uId: 'u_1', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdAprovada: 10 },
            { uId: 'u_2', proc: '030101007-2', cbo: '223505', mes: '06', cmp: '06/2026', qtdAprovada: 20 },
            { uId: 'u_3', proc: '030101007-2', cbo: '251510', mes: '06', cmp: '06/2026', qtdAprovada: 30 }
        ]
    }];
    const { ctx } = setupAppEnv(datasets);
    ctx.APP_STATE.filters = {
        ano: ['2026'],
        mes: ['01', '06'],
        unidade: ['u_1', 'u_2'],
        procedimento: 'all',
        cbo: ['225125', '223505'],
        status: 'all'
    };

    const res = ctx.PDFExport._collectMensalSigtapLinhas(datasets[0]);
    assert.equal(res.linhas.length, 2);
    assert.deepEqual(Array.from(res.linhas.map(l => l.uId)), ['u_1', 'u_2']);
});

test('MultiSelectFilter interage com checkboxes, busca interna, Marcar todos, Limpar e aplicarFiltros', () => {
    const datasets = [{
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JAN/2026',
        ano: '2026',
        linhas: [
            { uId: 'u_1', uCnes: '1', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
            { uId: 'u_2', uCnes: '2', uNome: 'POLICLINICA DE BACABAL', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 20, qtdAprovada: 20, qtdGlosada: 0, valApresentado: 200, valAprovado: 200, valGlosado: 0 },
            { uId: 'u_3', uCnes: '3', uNome: 'CAPS II BACABAL', proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 30, qtdAprovada: 30, qtdGlosada: 0, valApresentado: 300, valAprovado: 300, valGlosado: 0 }
        ]
    }];

    const makeDomNode = (tag) => {
        const node = {
            tagName: tag.toUpperCase(),
            children: [],
            _classSet: new Set(),
            attributes: {},
            style: {},
            listeners: {},
            _textContent: '',
            _innerHTML: '',
            get className() { return Array.from(this._classSet).join(' '); },
            set className(v) {
                this._classSet = new Set(String(v || '').split(/\s+/).filter(Boolean));
            },
            classList: {
                add(...cls) { cls.forEach(c => node._classSet.add(c)); },
                remove(...cls) { cls.forEach(c => node._classSet.delete(c)); },
                toggle(c, force) {
                    if (force === undefined) {
                        if (node._classSet.has(c)) node._classSet.delete(c); else node._classSet.add(c);
                    } else if (force) node._classSet.add(c); else node._classSet.delete(c);
                },
                contains(c) { return node._classSet.has(c); }
            },
            setAttribute(k, v) { this.attributes[k] = v; },
            appendChild(child) {
                child.parentElement = this;
                this.children.push(child);
                return child;
            },
            addEventListener(ev, fn) {
                if (!this.listeners[ev]) this.listeners[ev] = [];
                this.listeners[ev].push(fn);
            },
            triggerEvent(ev, payload = { stopPropagation() {} }) {
                (this.listeners[ev] || []).forEach(fn => fn(payload));
            },
            querySelector(sel) {
                if (sel.startsWith('.')) {
                    const cls = sel.slice(1);
                    return this.children.find(c => c.className.split(/\s+/).includes(cls)) || null;
                }
                return null;
            },
            focus() {},
            get textContent() { return this._textContent; },
            set textContent(v) { this._textContent = String(v); },
            get innerHTML() { return this._innerHTML; },
            set innerHTML(v) {
                this._innerHTML = String(v);
                if (v === '') this.children = [];
            }
        };
        return node;
    };

    const { ctx, elements, pillContainer, badgeEl } = setupAppEnv(datasets);
    ctx.renderAll = (d) => { ctx.APP_STATE.filteredData = d; };
    const wrapper = makeDomNode('div');
    const arrow = makeDomNode('span');
    arrow.className = 'select-arrow';
    wrapper.appendChild(arrow);

    const selUnidade = elements.get('filterUnidade');
    selUnidade.parentElement = wrapper;

    ctx.document.createElement = (tag) => makeDomNode(tag);
    ctx.bindFilters();

    const msRoot = wrapper.children.find(c => c.className === 'ms-filter');
    assert.ok(msRoot, 'MultiSelectFilter deve ser montado no wrapper da Unidade');
    const trigger = msRoot.children[0];
    const dropdown = msRoot.children[1];
    const searchInput = dropdown.children[0].children[1];
    const btnAll = dropdown.children[1].children[0];
    const btnClear = dropdown.children[1].children[1];
    const optionsList = dropdown.children[2];

    // 1) Abrir dropdown e verificar 3 opcoes de unidade
    trigger.triggerEvent('click');
    assert.equal(dropdown.classList.contains('hidden'), false);
    assert.equal(optionsList.children.length, 3);

    // 2) Marcar duas unidades manualmente via checkbox
    const cbHosp = optionsList.children[0].children[0];
    const cbPoli = optionsList.children[1].children[0];
    cbHosp.checked = true;
    cbHosp.triggerEvent('change');
    cbPoli.checked = true;
    cbPoli.triggerEvent('change');

    assert.equal(trigger.children[0].textContent, '2 selecionados');
    assert.match(pillContainer.innerHTML, /HOSPITAL MARIA SOCORRO BRANDAO, POLICLINICA DE BACABAL/);

    ctx.aplicarFiltros();
    assert.deepEqual(Array.from(ctx.APP_STATE.filters.unidade), ['u_1', 'u_2']);
    assert.equal(ctx.APP_STATE.filteredData.unidades.length, 2);

    // 3) Busca interna por "CAPS" + Marcar todos visiveis (soma u_3 aos 2 existentes)
    searchInput.value = 'caps';
    searchInput.triggerEvent('input');
    assert.equal(optionsList.children[0].style.display, 'none');
    assert.equal(optionsList.children[2].style.display, undefined);
    btnAll.triggerEvent('click');
    assert.equal(trigger.children[0].textContent, '3 selecionados');

    // 4) Limpar selecao do filtro Unidade
    btnClear.triggerEvent('click');
    assert.equal(trigger.children[0].textContent, 'Todas');
    assert.equal(badgeEl.textContent, '0 ativos');
});
