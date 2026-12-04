const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const indexPath = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/index.html');
const appPath = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/app.js');
const exportPath = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/export.js');

const html = fs.readFileSync(indexPath, 'utf8');
const appSource = fs.readFileSync(appPath, 'utf8');
const exportSource = fs.readFileSync(exportPath, 'utf8');

test('sidebar renomeia Comparativos Gerenciais para Serie Historica e unifica Eficiencia em Unidades', () => {
    assert.match(html, /<li class="nav-item" data-section="comparativos">[\s\S]*?<span>Série Histórica<\/span>/);
    assert.match(html, /<h2><i class="fas fa-columns"><\/i> Série Histórica — Sala de Situação<\/h2>/);
    assert.doesNotMatch(html, /<span>Comparativos Gerenciais<\/span>/);

    assert.doesNotMatch(html, /data-section="eficiencia"/);
    assert.doesNotMatch(html, /id="section-eficiencia"/);
    assert.doesNotMatch(html, /data-target="eficiencia"/);
    assert.match(html, /<li class="nav-item" data-section="unidades">[\s\S]*?<span>Unidades<\/span>/);
    assert.match(html, /<div class="bottom-nav-item" data-target="unidades">/);

    const unidadesSectionMatch = html.match(/<section id="section-unidades"[\s\S]*?<\/section>/);
    assert.ok(unidadesSectionMatch, 'section-unidades deve existir');
    const unidadesHtml = unidadesSectionMatch[0];
    assert.match(unidadesHtml, /id="lblRankingDesempenho"/);
    assert.match(unidadesHtml, /id="unidadeCardGrid"/);
    assert.match(unidadesHtml, /id="tableEficiencia"/);
    assert.match(unidadesHtml, /id="filterEficienciaStatus"/);
    assert.match(unidadesHtml, /id="btnExportUnidadesPDF"/);
    assert.match(unidadesHtml, /id="chartEficienciaBar"/);
    assert.match(unidadesHtml, /id="chartStatusDist"/);
    assert.match(unidadesHtml, /id="unidadeDetalhe"/);
});

test('navigateTo redireciona eficiencia para unidades e renderDashboardUnidades unifica cards, tabela, ordenacao e filtros', () => {
    const classListMock = () => {
        const set = new Set();
        return {
            add(c) { set.add(c); },
            remove(c) { set.delete(c); },
            contains(c) { return set.has(c); }
        };
    };

    const navUnidades = { classList: classListMock(), dataset: { section: 'unidades' } };
    const secUnidades = { classList: classListMock() };
    const grid = { innerHTML: '' };
    const tbody = { innerHTML: '' };
    const thVal = { style: {}, querySelector: () => ({ style: {} }) };
    const thPct = { style: {}, querySelector: () => ({ style: {} }) };

    let cards = [];
    let rows = [];
    const searchEl = {
        value: '',
        listeners: {},
        parentNode: {
            replaceChild(newNode) {
                searchEl.replaced = newNode;
            }
        },
        cloneNode() {
            return searchEl;
        },
        addEventListener(ev, fn) {
            searchEl.listeners[ev] = fn;
        }
    };
    const statusSel = { value: 'all', onchange: null };

    const chartCalls = [];
    const context = {
        console,
        setTimeout: (fn) => { fn(); return 0; },
        clearTimeout() {},
        debounce: (fn) => fn,
        localStorage: { getItem: () => null, setItem() {} },
        sessionStorage: { getItem: () => null, setItem() {} },
        window: {},
        APP_STATE: {
            activeSection: 'teto-mac',
            data: null,
            filteredData: null
        },
        fmt: {
            moeda: (v) => `R$ ${Number(v).toFixed(2)}`,
            numero: (v) => String(v),
            pct: (v) => `${Number(v).toFixed(2)}%`
        },
        classificarStatus: (pct) => {
            if (pct >= 99) return { status: 'EXCELENTE', label: '✅ EXCELENTE', cls: 'st-ex', fillCls: 'fill-ex' };
            if (pct >= 95) return { status: 'BOA', label: '✔️ BOA', cls: 'st-boa', fillCls: 'fill-boa' };
            return { status: 'CRITICA', label: '❌ CRITICA', cls: 'st-crit', fillCls: 'fill-crit' };
        },
        ChartModule: {
            renderEficienciaBar: (d) => chartCalls.push(['bar', d.unidades.length]),
            renderStatusDist: (d) => chartCalls.push(['dist', d.unidades.length])
        },
        document: {
            addEventListener() {},
            getElementById(id) {
                const map = {
                    'section-unidades': secUnidades,
                    'filter-bar': { style: {}, classList: classListMock() },
                    'unidadeCardGrid': grid,
                    'tbodyEficiencia': tbody,
                    'thUnidadeValAprovado': thVal,
                    'thUnidadePctAprovacao': thPct,
                    'searchUnidade': searchEl,
                    'filterEficienciaStatus': statusSel
                };
                return map[id] || null;
            },
            querySelector(sel) {
                if (sel === '.nav-item[data-section="unidades"]') return navUnidades;
                return null;
            },
            querySelectorAll(sel) {
                if (sel === '#unidadeCardGrid .unidade-card') return cards;
                if (sel === '#tableEficiencia tbody tr') return rows;
                return [];
            }
        }
    };
    context.window = context;

    // Extrair apenas os trechos relevantes de app.js para testar em isolamento
    const navCode = appSource.slice(
        appSource.indexOf('function navigateTo(section)'),
        appSource.indexOf('function getEmptyData()')
    );
    const unidCode = appSource.slice(
        appSource.indexOf('let UNIDADES_SORT_ORDER'),
        appSource.indexOf('function abrirUnidadeDetalhe(')
    );

    vm.runInNewContext(`
        var APP_STATE = globalThis.APP_STATE;
        function getFilteredData() { return APP_STATE.filteredData || APP_STATE.data; }
        ${navCode}
        ${unidCode}
        globalThis.navigateTo = navigateTo;
        globalThis.renderDashboardUnidades = renderDashboardUnidades;
        globalThis.applyUnidadesFilters = applyUnidadesFilters;
    `, context);

    const sampleData = {
        unidades: [
            {
                id: 'u1',
                nome: 'HOSPITAL MUNICIPAL',
                tipo: 'Hospital',
                cnes: '1111111',
                qtdApresentada: 100,
                qtdAprovada: 90,
                pctAprovacaoQtd: 90,
                valApresentado: 10000,
                valAprovado: 9000,
                pctAprovacaoVal: 90,
                valGlosado: 1000
            },
            {
                id: 'u2',
                nome: 'UBS CENTRO',
                tipo: 'UBS',
                cnes: '2222222',
                qtdApresentada: 50,
                qtdAprovada: 50,
                pctAprovacaoQtd: 100,
                valApresentado: 5000,
                valAprovado: 5000,
                pctAprovacaoVal: 100,
                valGlosado: 0
            }
        ]
    };
    context.APP_STATE.data = sampleData;

    // 1. navigateTo('eficiencia') redireciona para 'unidades' e dispara graficos de eficiencia
    context.navigateTo('eficiencia');
    assert.equal(context.APP_STATE.activeSection, 'unidades');
    assert.equal(navUnidades.classList.contains('active'), true);
    assert.equal(secUnidades.classList.contains('active'), true);
    assert.deepEqual(chartCalls, [['bar', 2], ['dist', 2]]);

    // 2. renderDashboardUnidades renderiza cards e tabela unificada clicavel
    context.renderDashboardUnidades(sampleData);
    assert.match(grid.innerHTML, /abrirUnidadeDetalhe\('u1'\)/);
    assert.match(grid.innerHTML, /HOSPITAL MUNICIPAL/);
    assert.match(tbody.innerHTML, /abrirUnidadeDetalhe\('u1'\)/);
    assert.match(tbody.innerHTML, /CNES: 1111111/);
    assert.match(tbody.innerHTML, /UBS CENTRO/);

    // 3. toggleSortUnidades('pctAprovacao') ordena UBS CENTRO (100%) antes de HOSPITAL MUNICIPAL (90%)
    context.toggleSortUnidades('pctAprovacao');
    assert.ok(tbody.innerHTML.indexOf('UBS CENTRO') < tbody.innerHTML.indexOf('HOSPITAL MUNICIPAL'));

    // 4. applyUnidadesFilters combina busca textual e filtro por status
    cards = [
        { textContent: 'HOSPITAL MUNICIPAL', style: {}, querySelector: () => ({ textContent: '❌ CRITICA' }) },
        { textContent: 'UBS CENTRO', style: {}, querySelector: () => ({ textContent: '✅ EXCELENTE' }) }
    ];
    rows = [
        { textContent: 'HOSPITAL MUNICIPAL', style: {}, querySelector: () => ({ textContent: '❌ CRITICA' }) },
        { textContent: 'UBS CENTRO', style: {}, querySelector: () => ({ textContent: '✅ EXCELENTE' }) }
    ];
    statusSel.value = 'EXCELENTE';
    searchEl.value = 'ubs';
    context.applyUnidadesFilters();
    assert.equal(cards[0].style.display, 'none');
    assert.equal(cards[1].style.display, '');
    assert.equal(rows[0].style.display, 'none');
    assert.equal(rows[1].style.display, '');
});

test('PDFExport.exportUnidadesPDF delega para exportEficienciaPDF usando #tableEficiencia', () => {
    assert.match(exportSource, /exportUnidadesPDF\(\)\s*\{\s*return this\.exportEficienciaPDF\(/);
    assert.match(exportSource, /document\.querySelectorAll\('#tableEficiencia tbody tr'\)/);
});
