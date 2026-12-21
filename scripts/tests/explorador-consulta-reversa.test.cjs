const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const rootDir = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357');
const enginePath = path.join(rootDir, 'js/explorador-engine.js');
const modulePath = path.join(rootDir, 'js/explorador-module.js');
const appPath = path.join(rootDir, 'js/app.js');
const indexPath = path.join(rootDir, 'index.html');

function loadEngine(extraGlobals = {}) {
    const code = fs.readFileSync(enginePath, 'utf8');
    const ctx = {
        console,
        SIGTAP_TABELA: {
            '0301010072': {
                codigo: '0301010072',
                nome: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA',
                vl_sa: 10.0,
                financiamento: '06',
                complexidade: '2',
                grupo: '03',
                subgrupo: '01'
            },
            '0205020046': {
                codigo: '0205020046',
                nome: 'ULTRASSONOGRAFIA ABDOMEN TOTAL',
                vl_sa: 37.95,
                financiamento: '06',
                complexidade: '2',
                grupo: '02',
                subgrupo: '05'
            },
            '0301010064': {
                codigo: '0301010064',
                nome: 'CONSULTA MEDICA EM ATENCAO PRIMARIA',
                vl_sa: 0,
                financiamento: '01',
                complexidade: '1',
                grupo: '03',
                subgrupo: '01'
            }
        },
        SIGTAP: {
            '0301010072': 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA',
            '0205020046': 'ULTRASSONOGRAFIA ABDOMEN TOTAL',
            '0301010064': 'CONSULTA MEDICA EM ATENCAO PRIMARIA'
        },
        SIGTAP_SUBGRUPOS: {
            '0301': 'Consultas / Atendimentos / Acompanhamentos',
            '0205': 'Diagnóstico por Ultrassonografia'
        },
        CBO_DICTIONARY: {
            '225125': 'Médico clínico',
            '225120': 'Médico cardiologista',
            '225320': 'Médico em radiologia e diagnóstico por imagem',
            '223505': 'Enfermeiro'
        },
        getSigtapProcedimento(clean) {
            return this.SIGTAP_TABELA[String(clean || '').replace(/\D/g, '')] || null;
        },
        ...extraGlobals
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(code, ctx);
    return ctx.ExploradorEngine;
}

function buildSampleData() {
    const linhas = [
        // 01/2026
        {
            uId: 'u_2453541', uCnes: '2453541', uNome: 'HOSPITAL MUNICIPAL LAURA VASCONCELOS',
            proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026',
            qtdApresentada: 100, qtdAprovada: 90, qtdGlosada: 10,
            valApresentado: 1000, valAprovado: 900, valGlosado: 100,
            situacao: 'CBO INCOMPATIVEL', motivoGlosa: 'CBO INCOMPATIVEL'
        },
        {
            uId: 'u_2453541', uCnes: '2453541', uNome: 'HOSPITAL MUNICIPAL LAURA VASCONCELOS',
            proc: '020502004-6', cbo: '225320', mes: '01', cmp: '01/2026',
            qtdApresentada: 50, qtdAprovada: 50, qtdGlosada: 0,
            valApresentado: 1897.5, valAprovado: 1897.5, valGlosado: 0,
            situacao: 'APROVADO TOTALMENTE', motivoGlosa: ''
        },
        {
            uId: 'u_7123456', uCnes: '7123456', uNome: 'UPA 24H BACABAL',
            proc: '030101007-2', cbo: '225125', mes: '01', cmp: '01/2026',
            qtdApresentada: 60, qtdAprovada: 60, qtdGlosada: 0,
            valApresentado: 600, valAprovado: 600, valGlosado: 0,
            situacao: 'APROVADO TOTALMENTE', motivoGlosa: ''
        },
        {
            uId: 'u_7123456', uCnes: '7123456', uNome: 'UPA 24H BACABAL',
            proc: '030101007-2', cbo: '225120', mes: '01', cmp: '01/2026',
            qtdApresentada: 20, qtdAprovada: 20, qtdGlosada: 0,
            valApresentado: 200, valAprovado: 200, valGlosado: 0,
            situacao: 'APROVADO TOTALMENTE', motivoGlosa: ''
        },
        // 02/2026 — Hospital sobe, UPA ZERA CBO 225125, Policlínica ENTRA NOVA
        {
            uId: 'u_2453541', uCnes: '2453541', uNome: 'HOSPITAL MUNICIPAL LAURA VASCONCELOS',
            proc: '030101007-2', cbo: '225125', mes: '02', cmp: '02/2026',
            qtdApresentada: 120, qtdAprovada: 120, qtdGlosada: 0,
            valApresentado: 1200, valAprovado: 1200, valGlosado: 0,
            situacao: 'APROVADO TOTALMENTE', motivoGlosa: ''
        },
        {
            uId: 'u_2453541', uCnes: '2453541', uNome: 'HOSPITAL MUNICIPAL LAURA VASCONCELOS',
            proc: '030101006-4', cbo: '225125', mes: '02', cmp: '02/2026',
            qtdApresentada: 40, qtdAprovada: 40, qtdGlosada: 0,
            valApresentado: 0, valAprovado: 0, valGlosado: 0,
            situacao: 'APROVADO TOTALMENTE', motivoGlosa: ''
        },
        {
            uId: 'u_9988776', uCnes: '9988776', uNome: 'POLICLINICA MUNICIPAL',
            proc: '030101007-2', cbo: '225125', mes: '02', cmp: '02/2026',
            qtdApresentada: 30, qtdAprovada: 25, qtdGlosada: 5,
            valApresentado: 300, valAprovado: 250, valGlosado: 50,
            situacao: 'PROCED.JA INFORMADO EM BPA-C', motivoGlosa: 'PROCED.JA INFORMADO EM BPA-C'
        },
        {
            uId: 'u_9988776', uCnes: '9988776', uNome: 'POLICLINICA MUNICIPAL',
            proc: '020502004-6', cbo: '225320', mes: '02', cmp: '02/2026',
            qtdApresentada: 20, qtdAprovada: 20, qtdGlosada: 0,
            valApresentado: 759, valAprovado: 759, valGlosado: 0,
            situacao: 'APROVADO TOTALMENTE', motivoGlosa: ''
        }
    ];

    return {
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: '01/2026, 02/2026',
        ano: '2026',
        unidades: [
            { id: 'u_2453541', cnes: '2453541', nome: 'HOSPITAL MUNICIPAL LAURA VASCONCELOS' },
            { id: 'u_7123456', cnes: '7123456', nome: 'UPA 24H BACABAL' },
            { id: 'u_9988776', cnes: '9988776', nome: 'POLICLINICA MUNICIPAL' },
            { id: 'u_0000001', cnes: '0000001', nome: 'UBS CENTRO SEM PRODUCAO' }
        ],
        linhas
    };
}

test('ExploradorEngine: buildSearchIndex e searchIndex encontram CBO, Procedimento (com/sem hifen), Subgrupo, Unidade e Familia CBO', () => {
    const Engine = loadEngine();
    const data = buildSampleData();
    const index = Engine.buildSearchIndex(data);

    assert.equal(index.counts.cbo, 3);
    assert.equal(index.counts.procedimento, 3);
    assert.equal(index.counts.subgrupo, 2);
    assert.equal(index.counts.unidade, 3);
    assert.deepEqual(Array.from(index.competenciasDisponiveis), ['01/2026', '02/2026']);
    assert.deepEqual(Array.from(index.anosDisponiveis), ['2026']);

    // Busca exata por codigo CBO
    const resCbo = Engine.searchIndex(index, '225125');
    assert.equal(resCbo[0].type, 'cbo');
    assert.equal(resCbo[0].code, '225125');
    assert.equal(resCbo[0].qtdUnidades, 3);

    // Busca sem acento pelo nome do CBO
    const resCboNome = Engine.searchIndex(index, 'medico clinico');
    assert.equal(resCboNome[0].type, 'cbo');
    assert.equal(resCboNome[0].code, '225125');

    // Busca por procedimento sem hifen casa com codigo com hifen
    const resProc = Engine.searchIndex(index, '0301010072');
    assert.equal(resProc[0].type, 'procedimento');
    assert.equal(resProc[0].cleanCode, '0301010072');

    // Busca por nome de subgrupo
    const resSub = Engine.searchIndex(index, 'ultrassonografia', { type: 'subgrupo' });
    assert.equal(resSub.length, 1);
    assert.equal(resSub[0].code, '0205');

    // Busca por familia CBO de 4 digitos gera item sintetico cbo_familia
    const resFam = Engine.searchIndex(index, '2251');
    assert.equal(resFam.some(r => r.type === 'cbo_familia' && r.code === '2251'), true);
});

test('ExploradorEngine: queryEntity por CBO lista todas as unidades, evolucao mes a mes, zerados/novos e procedimentos por unidade', () => {
    const Engine = loadEngine();
    const data = buildSampleData();
    const result = Engine.queryEntity(data, { type: 'cbo', code: '225125' });

    assert.equal(result.isFallback, false);
    assert.equal(result.target.code, '225125');
    assert.deepEqual(Array.from(result.competencias), ['01/2026', '02/2026']);
    assert.equal(result.resumo.totalUnidadesComProducao, 3);
    assert.equal(result.resumo.totalUnidadesBase, 4);
    assert.equal(result.resumo.valAprovado, 2950);
    assert.equal(result.resumo.qtdAprovada, 335);
    assert.equal(result.resumo.valGlosado, 150);
    assert.equal(result.matrizMensal.alertasZeradosCount, 1);

    const hosp = result.unidades.find(u => u.uId === 'u_2453541');
    const upa = result.unidades.find(u => u.uId === 'u_7123456');
    const poli = result.unidades.find(u => u.uId === 'u_9988776');

    assert.ok(hosp && upa && poli);

    // Hospital: 900 em 01/2026 -> 1200 em 02/2026 (+300)
    assert.equal(hosp.porCompetencia['01/2026'].valAprovado, 900);
    assert.equal(hosp.porCompetencia['02/2026'].valAprovado, 1200);
    assert.equal(hosp.variacaoUltimoMes.deltaVal, 300);
    assert.equal(hosp.variacaoUltimoMes.zerouNoUltimo, false);
    assert.equal(hosp.detalhes.length, 2); // 030101007-2 e 030101006-4

    // UPA: 600 em 01/2026 -> 0 em 02/2026 (zerouNoUltimo = true)
    assert.equal(upa.porCompetencia['01/2026'].valAprovado, 600);
    assert.equal(upa.serieMensal[1].valAprovado, 0);
    assert.equal(upa.variacaoUltimoMes.zerouNoUltimo, true);
    assert.equal(upa.mesesComProducao, 1);

    // Policlínica: 0 em 01/2026 -> 250 em 02/2026 (novoNoUltimo = true)
    assert.equal(poli.variacaoUltimoMes.novoNoUltimo, true);
    assert.equal(poli.motivosGlosa[0].motivo, 'PROCED.JA INFORMADO EM BPA-C');

    // Matriz mensal totais verticais
    assert.equal(result.matrizMensal.totaisPorCompetencia['01/2026'].valAprovado, 1500);
    assert.equal(result.matrizMensal.totaisPorCompetencia['02/2026'].valAprovado, 1450);
});

test('ExploradorEngine: queryEntity por Procedimento, Subgrupo, Familia CBO e Unidade (Raio-X 360)', () => {
    const Engine = loadEngine();
    const data = buildSampleData();

    // Procedimento sem hifen
    const resProc = Engine.queryEntity(data, { type: 'procedimento', code: '0301010072' });
    assert.equal(resProc.resumo.totalUnidadesComProducao, 3);
    assert.equal(resProc.target.meta.vlSa, 10.0);
    const upaProc = resProc.unidades.find(u => u.uId === 'u_7123456');
    // UPA teve 2 CBOs executando 030101007-2 (225125 e 225120)
    assert.equal(upaProc.detalhes.length, 2);

    // Subgrupo 0205 (Ultrassonografia)
    const resSub = Engine.queryEntity(data, { type: 'subgrupo', code: '0205' });
    assert.equal(resSub.resumo.totalUnidadesComProducao, 2);
    assert.equal(resSub.resumo.valAprovado, 2656.5);

    // Familia CBO 2251 (225125 + 225120)
    const resFam = Engine.queryEntity(data, { type: 'cbo_familia', code: '2251' });
    assert.equal(resFam.resumo.valAprovado, 3150);

    // Unidade (Raio-X 360)
    const resUni = Engine.queryEntity(data, { type: 'unidade', code: 'u_2453541' });
    assert.equal(resUni.cbosUnidade.length, 2); // 225125 e 225320
    assert.equal(resUni.procedimentosUnidade.length, 3);
    assert.equal(resUni.serieMensal.length, 2);
});

test('ExploradorEngine: filtros por competencia, situacao glosado, onlyZerados e fallback legado sem linhas', () => {
    const Engine = loadEngine();
    const data = buildSampleData();

    const onlyGlosa = Engine.queryEntity(data, { type: 'cbo', code: '225125' }, { situacao: 'glosado' });
    assert.equal(onlyGlosa.resumo.totalUnidadesComProducao, 2); // Hospital e Policlinica
    assert.equal(onlyGlosa.resumo.valGlosado, 150);

    const onlyComp01 = Engine.queryEntity(data, { type: 'cbo', code: '225125' }, { competencias: ['01/2026'] });
    assert.deepEqual(Array.from(onlyComp01.competencias), ['01/2026']);
    assert.equal(onlyComp01.resumo.totalUnidadesComProducao, 2);

    const onlyZerados = Engine.queryEntity(data, { type: 'cbo', code: '225125' }, { onlyZerados: true });
    assert.equal(onlyZerados.unidades.length, 1);
    assert.equal(onlyZerados.unidades[0].uId, 'u_7123456');

    // Fallback legado sem linhas[]
    const legacyData = {
        municipio: 'BACABAL',
        uf: 'MA',
        unidades: [{ id: 'u_1', cnes: '1111111', nome: 'HOSPITAL LEGADO' }],
        procedimentos: [{
            codigo: '030101007-2',
            descricao: 'CONSULTA MEDICA',
            qtdAprovada: 10,
            valAprovado: 100,
            valoresPorUnidade: { u_1: { qtdAprovada: 10, valAprovado: 100 } }
        }],
        cbos: [{
            codigo: '225125',
            descricao: 'Médico clínico',
            qtdAprovada: 10,
            valAprovado: 100,
            valoresPorUnidade: { u_1: { qtdAprovada: 10, valAprovado: 100 } }
        }],
        linhas: []
    };
    const legacyRes = Engine.queryEntity(legacyData, { type: 'cbo', code: '225125' });
    assert.equal(legacyRes.isFallback, true);
    assert.equal(legacyRes.unidades.length, 1);
    assert.equal(legacyRes.unidades[0].nome, 'HOSPITAL LEGADO');
    assert.equal(legacyRes.unidades[0].valAprovado, 100);
});

test('app.js: aggregateLinhas popula unidades em procedimentos e cbos, e renderDashboard exibe abas de Unidades + botao Raio-X', () => {
    const appSource = fs.readFileSync(appPath, 'utf8');
    const tbodyProc = { innerHTML: '' };
    const tbodyCbo = { innerHTML: '' };
    const ctx = {
        console,
        setTimeout: () => 1,
        clearTimeout() {},
        document: {
            addEventListener() {},
            getElementById: (id) => {
                if (id === 'tbodyProcedimentos') return tbodyProc;
                if (id === 'tbodyCbo') return tbodyCbo;
                return null;
            },
            querySelectorAll: () => []
        },
        APP_STATE: { data: null, filteredData: null, filters: { ano: 'all', mes: 'all', unidade: 'all', procedimento: 'all', cbo: 'all', status: 'all' } },
        SIGTAP_TABELA: {},
        SIGTAP: { '0301010072': 'CONSULTA MEDICA ESPECIALIZADA' },
        CBO_DICTIONARY: { '225125': 'Médico clínico' },
        getSigtapProcedimento: () => ({ nome: 'CONSULTA MEDICA ESPECIALIZADA', vl_sa: 10, financiamento: '06', complexidade: '2' }),
        fmt: {
            moeda: (v) => `R$ ${Number(v || 0).toFixed(2)}`,
            numero: (v) => String(v || 0),
            pct: (v) => `${Number(v || 0).toFixed(1)}%`
        },
        bindSearch() {},
        getFinanciamentoTooltip: () => '',
        getComplexidadeTooltip: () => ''
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(appSource, ctx);

    const sample = buildSampleData();
    const agg = ctx.aggregateLinhas(sample.linhas, '01/2026, 02/2026', '2026', 'BACABAL', 'MA');

    const proc = agg.procedimentos.find(p => p.codigo === '030101007-2');
    assert.ok(proc, 'Procedimento 030101007-2 deve existir');
    assert.equal(Array.isArray(proc.unidades), true);
    assert.equal(proc.unidades.length, 3);
    assert.equal(proc.unidades[0].uId, 'u_2453541');

    const cbo = agg.cbos.find(c => c.codigo === '225125');
    assert.ok(cbo, 'CBO 225125 deve existir');
    assert.equal(Array.isArray(cbo.unidades), true);
    assert.equal(cbo.unidades.length, 3);

    ctx.renderDashboardProcedimentos(agg);
    assert.match(tbodyProc.innerHTML, /Unidades que Executaram/);
    assert.match(tbodyProc.innerHTML, /HOSPITAL MUNICIPAL LAURA VASCONCELOS/);
    assert.match(tbodyProc.innerHTML, /ExploradorModule\.openEntity\('procedimento'/);
    assert.match(tbodyProc.innerHTML, /Abrir no Rastreio 360°/);

    ctx.renderDashboardCbo(agg);
    assert.match(tbodyCbo.innerHTML, /Unidades com Produção/);
    assert.match(tbodyCbo.innerHTML, /UPA 24H BACABAL/);
    assert.match(tbodyCbo.innerHTML, /ExploradorModule\.openEntity\('cbo'/);
    assert.match(tbodyCbo.innerHTML, /Abrir no Rastreio 360°/);
});

test('index.html: contrato UI do Raio-X (menu lateral, secao, header Ctrl+K, modal e scripts)', () => {
    const html = fs.readFileSync(indexPath, 'utf8');
    assert.match(html, /css\/explorador\.css/);
    assert.match(html, /id="btnOpenQuickSearch"/);
    assert.match(html, /data-section="explorador"/);
    assert.match(html, /<span>Rastreio 360°<\/span>/);
    assert.doesNotMatch(html, /Raio-X \(Consulta\)/);
    assert.match(html, /id="section-explorador"/);
    assert.match(html, /id="modalQuickSearch"/);
    assert.match(html, /js\/explorador-engine\.js/);
    assert.match(html, /js\/explorador-module\.js/);
    assert.equal(fs.existsSync(modulePath), true, 'js/explorador-module.js deve existir');
});

test('ExploradorModule: fluxo completo de UI (sugestoes, selectTarget CBO, drill-down unidade, matriz mes a mes e modal Ctrl+K)', () => {
    const engineCode = fs.readFileSync(enginePath, 'utf8');
    const moduleCode = fs.readFileSync(modulePath, 'utf8');

    const makeEl = (id) => {
        const classes = new Set();
        const listeners = {};
        return {
            id,
            value: '',
            innerHTML: '',
            textContent: '',
            dataset: {},
            attributes: {},
            classList: {
                add(c) { classes.add(c); },
                remove(c) { classes.delete(c); },
                toggle(c, force) {
                    if (force === undefined) {
                        if (classes.has(c)) classes.delete(c); else classes.add(c);
                    } else if (force) classes.add(c);
                    else classes.delete(c);
                },
                contains(c) { return classes.has(c); }
            },
            getAttribute(k) { return this.attributes[k] || ''; },
            setAttribute(k, v) { this.attributes[k] = v; },
            addEventListener(ev, fn) { listeners[ev] = fn; },
            focus() {},
            closest() { return null; }
        };
    };

    const ids = [
        'btnOpenQuickSearch', 'modalQuickSearch', 'qsSearchInput', 'btnCloseQuickSearch', 'qsResultsList',
        'expOmniboxInput', 'btnExpOmniboxClear', 'expOmniboxDropdown', 'expEmptyState', 'expResultState',
        'expFallbackBanner', 'expEntityBanner', 'expKpiGrid', 'expFilterAno', 'expFilterCmp',
        'expFilterSituacao', 'expDisplayMode', 'expSortBy', 'expUnitSearch', 'btnExpOnlyZerados',
        'expZeradosCount', 'expTabsContainer', 'expResultBody'
    ];
    const elMap = new Map(ids.map(id => [id, makeEl(id)]));
    elMap.get('modalQuickSearch').classList.add('hidden');
    elMap.get('expResultState').classList.add('hidden');

    let navigatedTo = null;
    const ctx = {
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        localStorage: { _store: {}, getItem(k) { return this._store[k] || null; }, setItem(k, v) { this._store[k] = String(v); } },
        document: {
            body: { classList: { contains: (c) => c === 'logged-in' } },
            addEventListener() {},
            getElementById: (id) => elMap.get(id) || null,
            querySelectorAll: () => []
        },
        APP_STATE: { activeSection: 'explorador', data: buildSampleData() },
        SIGTAP_TABELA: {
            '0301010072': { codigo: '0301010072', nome: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA', vl_sa: 10, financiamento: '06', complexidade: '2', grupo: '03', subgrupo: '01' },
            '0205020046': { codigo: '0205020046', nome: 'ULTRASSONOGRAFIA ABDOMEN TOTAL', vl_sa: 37.95, financiamento: '06', complexidade: '2', grupo: '02', subgrupo: '05' },
            '0301010064': { codigo: '0301010064', nome: 'CONSULTA MEDICA EM ATENCAO PRIMARIA', vl_sa: 0, financiamento: '01', complexidade: '1', grupo: '03', subgrupo: '01' }
        },
        SIGTAP_SUBGRUPOS: { '0301': 'Consultas / Atendimentos', '0205': 'Diagnóstico por Ultrassonografia' },
        CBO_DICTIONARY: { '225125': 'Médico clínico', '225120': 'Médico cardiologista', '225320': 'Médico em radiologia' },
        getSigtapProcedimento(clean) { return this.SIGTAP_TABELA[String(clean || '').replace(/\D/g, '')] || null; },
        navigateTo(sec) { navigatedTo = sec; },
        fmt: {
            moeda: (v) => `R$ ${Number(v || 0).toFixed(2)}`,
            numero: (v) => String(v || 0),
            pct: (v) => `${Number(v || 0).toFixed(1)}%`
        }
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(engineCode, ctx);
    vm.runInContext(moduleCode, ctx);

    // 1. Init e render estado inicial com sugestões
    ctx.ExploradorModule.init();
    ctx.ExploradorModule.render();
    assert.match(elMap.get('expEmptyState').innerHTML, /Top CBOs/);
    assert.match(elMap.get('expEmptyState').innerHTML, /225125/);

    // 2. Abrir via openEntity('cbo', '225125')
    ctx.ExploradorModule.openEntity('cbo', '225125');
    assert.equal(navigatedTo, 'explorador');
    assert.equal(elMap.get('expResultState').classList.contains('hidden'), false);
    assert.match(elMap.get('expEntityBanner').innerHTML, /Médico clínico/);
    assert.match(elMap.get('expResultBody').innerHTML, /HOSPITAL MUNICIPAL LAURA VASCONCELOS/);
    assert.match(elMap.get('expResultBody').innerHTML, /UPA 24H BACABAL/);
    assert.equal(elMap.get('expZeradosCount').textContent, '1');

    // 3. Expandir unidade mostra evolução mês a mês + procedimentos internos
    ctx.ExploradorModule.toggleUnitExpand('u_2453541');
    assert.match(elMap.get('expResultBody').innerHTML, /Evolução Mês a Mês/);
    assert.match(elMap.get('expResultBody').innerHTML, /030101007-2/);

    // 4. Alternar para Matriz Mês a Mês
    ctx.ExploradorModule.setTab('matriz');
    assert.match(elMap.get('expResultBody').innerHTML, /Matriz Mês a Mês/);
    assert.match(elMap.get('expResultBody').innerHTML, /01\/2026/);
    assert.match(elMap.get('expResultBody').innerHTML, /02\/2026/);
    assert.match(elMap.get('expResultBody').innerHTML, /TOTAL GERAL/);

    // 5. Abrir modal Ctrl+K e buscar "ultrassonografia"
    ctx.ExploradorModule.openQuickSearch('ultrassonografia');
    assert.equal(elMap.get('modalQuickSearch').classList.contains('hidden'), false);
    assert.match(elMap.get('qsResultsList').innerHTML, /ULTRASSONOGRAFIA ABDOMEN TOTAL/);
});

function buildSampleCnesData() {
    return {
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: '202611',
        estabelecimentos: [
            {
                cnes: '2453541',
                nomeFantasia: 'HOSPITAL MUNICIPAL LAURA VASCONCELOS',
                razaoSocial: 'PREFEITURA MUNICIPAL DE BACABAL',
                profissionais: [
                    { nome: 'DR JOAO SILVA', cns: '700000000000001', cbo: '225125', chAmb: 20, chTotal: 40, tipoVinculo: 'ESTATUTARIO', situacao: 'Ativo' },
                    { nome: 'DRA MARIA LIMA', cns: '700000000000002', cbo: '225125', chAmb: 20, chTotal: 20, tipoVinculo: 'CONTRATADO', situacao: 'Ativo' },
                    { nome: 'DR DESLIGADO', cns: '700000000000099', cbo: '225125', chAmb: 20, chTotal: 20, tipoVinculo: 'CONTRATADO', situacao: 'Desligado' },
                    { nome: 'ENF CARLOS', cns: '700000000000003', cbo: '223505', chAmb: 40, chTotal: 40, tipoVinculo: 'ESTATUTARIO', situacao: 'Ativo' }
                ]
            },
            {
                cnes: '7123456',
                nomeFantasia: 'UPA 24H BACABAL',
                razaoSocial: 'PREFEITURA MUNICIPAL DE BACABAL',
                profissionais: [
                    { nome: 'DR PEDRO UPA', cns: '700000000000004', cbo: '225125', chAmb: 24, chTotal: 24, tipoVinculo: 'CONTRATADO', situacao: 'Ativo' }
                ]
            },
            {
                // Unidade mantida municipal com CBO 225125 lotado mas ZERO producao no SIA
                cnes: '0000001',
                nomeFantasia: 'UBS CENTRO SEM PRODUCAO',
                razaoSocial: 'PREFEITURA MUNICIPAL DE BACABAL',
                profissionais: [
                    { nome: 'DRA ANA UBS', cns: '700000000000005', cbo: '225125', chAmb: 40, chTotal: 40, tipoVinculo: 'ESTATUTARIO', situacao: 'Ativo' }
                ]
            },
            {
                // Clinica privada com CBO 225125 (deve aparecer apenas no escopo 'todas', nao em 'mantidos')
                cnes: '8888888',
                nomeFantasia: 'CLINICA PRIVADA EXEMPLO',
                razaoSocial: 'CLINICA PRIVADA LTDA',
                profissionais: [
                    { nome: 'DR PRIVADO', cns: '700000000000006', cbo: '225125', chAmb: 20, chTotal: 20, tipoVinculo: 'AUTONOMO', situacao: 'Ativo' }
                ]
            }
            // Note: Policlinica (9988776) produziu CBO 225125 no SIA mas NAO tem 225125 ativo no CNES -> semVinculoCnes!
        ]
    };
}

test('ExploradorEngine.crossWithCnes: classifica Conformes, Ociosas sem Producao (escopo mantidos vs todas) e Sem Vinculo CNES', () => {
    const Engine = loadEngine();
    const data = buildSampleData();
    const cnesData = buildSampleCnesData();
    const qCbo = Engine.queryEntity(data, { type: 'cbo', code: '225125' });

    const crossMantidos = Engine.crossWithCnes(qCbo, cnesData, { escopo: 'mantidos' });
    assert.equal(crossMantidos.disponivel, true);
    assert.equal(crossMantidos.resumo.competenciaCnes, '202611');
    assert.equal(crossMantidos.resumo.totalConformes, 2); // Hospital e UPA
    assert.equal(crossMantidos.resumo.totalOciosas, 1); // UBS Centro (exclui Clinica Privada)
    assert.equal(crossMantidos.resumo.totalSemVinculo, 1); // Policlinica Municipal

    const hosp = crossMantidos.conformes.find(u => u.cnes === '2453541');
    assert.ok(hosp);
    assert.equal(hosp.qtdProfissionais, 2); // Ignora o profissional Desligado!
    assert.equal(hosp.chAmbTotal, 40);
    assert.equal(hosp.qtdPorProfissional, 125); // 250 / 2
    assert.equal(hosp.valPorProfissional, 1050); // 2100 / 2

    assert.equal(crossMantidos.ociosasSemProducao[0].cnes, '0000001');
    assert.equal(crossMantidos.semVinculoCnes[0].cnes, '9988776');

    // No escopo 'todas', Clinica Privada entra nas ociosas
    const crossTodas = Engine.crossWithCnes(qCbo, cnesData, { escopo: 'todas' });
    assert.equal(crossTodas.resumo.totalOciosas, 2);

    // Raio-X 360 da Unidade: Hospital tem 225125 (conforme), 223505 (ocioso no SIA) e 225320 (produziu sem vinculo no CNES)
    const qUni = Engine.queryEntity(data, { type: 'unidade', code: 'u_2453541' });
    const crossUni = Engine.crossWithCnes(qUni, cnesData, { escopo: 'mantidos' });
    assert.equal(crossUni.disponivel, true);
    assert.equal(crossUni.cbosConformes.length, 1);
    assert.equal(crossUni.cbosConformes[0].cbo, '225125');
    assert.equal(crossUni.cbosOciososSemProducao.length, 1);
    assert.equal(crossUni.cbosOciososSemProducao[0].cbo, '223505');
    assert.equal(crossUni.cbosSemVinculoCnes.length, 1);
    assert.equal(crossUni.cbosSemVinculoCnes[0].cbo, '225320');
});

test('ExploradorModule: aba Cruzamento CNES + exportPDF e exportExcel com cabecalhos oficiais', async () => {
    const engineCode = fs.readFileSync(enginePath, 'utf8');
    const moduleCode = fs.readFileSync(modulePath, 'utf8');

    const makeEl = (id) => {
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
    };

    const ids = [
        'btnOpenQuickSearch', 'modalQuickSearch', 'qsSearchInput', 'btnCloseQuickSearch', 'qsResultsList',
        'expOmniboxInput', 'btnExpOmniboxClear', 'expOmniboxDropdown', 'expEmptyState', 'expResultState',
        'expFallbackBanner', 'expEntityBanner', 'expKpiGrid', 'expFilterAno', 'expFilterCmp',
        'expFilterSituacao', 'expDisplayMode', 'expSortBy', 'expUnitSearch', 'btnExpOnlyZerados',
        'expZeradosCount', 'expTabsContainer', 'expResultBody'
    ];
    const elMap = new Map(ids.map(id => [id, makeEl(id)]));
    elMap.get('modalQuickSearch').classList.add('hidden');
    elMap.get('expResultState').classList.add('hidden');

    let pdfHeaderCalled = false;
    let pdfSavedFile = null;
    let pdfTablesCount = 0;
    const excelSheets = [];
    let excelHeaderCalls = 0;
    let blobDownloaded = false;

    const mockJsPDF = function () {
        return {
            internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
            lastAutoTable: { finalY: 90 },
            setFillColor() {}, setDrawColor() {}, setTextColor() {}, setFont() {}, setFontSize() {},
            roundedRect() {}, rect() {}, text() {}, addPage() {},
            autoTable() { pdfTablesCount++; this.lastAutoTable = { finalY: 120 }; },
            save(name) { pdfSavedFile = name; }
        };
    };

    const mockExcelWorkbook = function () {
        return {
            creator: '', lastModifiedBy: '', created: null,
            addImage: () => 1,
            addWorksheet(name) {
                const ws = {
                    name, rows: [], columns: [],
                    addRow(r) { this.rows.push(r); return { font: {}, fill: {}, alignment: {}, eachCell() {} }; },
                    getRow() { return { height: 0, font: {}, fill: {}, alignment: {}, eachCell() {} }; },
                    getCell() { return { value: null, font: {}, fill: {}, alignment: {}, border: {}, numFmt: '' }; },
                    getColumn() { return { width: 15, numFmt: '' }; },
                    mergeCells() {}
                };
                excelSheets.push(ws);
                return ws;
            },
            xlsx: {
                writeBuffer: async () => new Uint8Array([1, 2, 3]).buffer
            }
        };
    };

    const ctx = {
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        Blob: function () {},
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL() {} },
        localStorage: { _store: {}, getItem(k) { return this._store[k] || null; }, setItem(k, v) { this._store[k] = String(v); } },
        document: {
            body: { classList: { contains: (c) => c === 'logged-in' }, appendChild() {}, removeChild() {} },
            addEventListener() {},
            getElementById: (id) => elMap.get(id) || null,
            querySelectorAll: () => [],
            createElement: () => ({ href: '', download: '', click() { blobDownloaded = true; } })
        },
        APP_STATE: { activeSection: 'explorador', data: buildSampleData() },
        ArgosCnesBase: buildSampleCnesData(),
        SIGTAP_TABELA: {
            '0301010072': { codigo: '0301010072', nome: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA', vl_sa: 10, financiamento: '06', complexidade: '2', grupo: '03', subgrupo: '01' }
        },
        SIGTAP_SUBGRUPOS: { '0301': 'Consultas / Atendimentos' },
        CBO_DICTIONARY: { '225125': 'Médico clínico', '223505': 'Enfermeiro', '225320': 'Médico em radiologia' },
        getSigtapProcedimento(clean) { return this.SIGTAP_TABELA[String(clean || '').replace(/\D/g, '')] || null; },
        navigateTo() {},
        showToast() {},
        jspdf: { jsPDF: mockJsPDF },
        PDFExport: {
            async drawUnifiedHeader() { pdfHeaderCalled = true; return { headerBottomY: 36 }; }
        },
        ExcelJS: { Workbook: mockExcelWorkbook },
        ArgosExcelHeader: {
            registerLogo: () => 1,
            applyHeader() { excelHeaderCalls++; return { headerRowCount: 5, tableStartRow: 6, lastCol: 7 }; },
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
    vm.runInContext(engineCode, ctx);
    vm.runInContext(moduleCode, ctx);

    ctx.ExploradorModule.init();
    ctx.ExploradorModule.openEntity('cbo', '225125');

    // Aba Cruzamento CNES deve aparecer e renderizar as 3 categorias
    assert.match(elMap.get('expTabsContainer').innerHTML, /Cruzamento CNES/);
    assert.match(elMap.get('expEntityBanner').innerHTML, /exportPDF/);
    assert.match(elMap.get('expEntityBanner').innerHTML, /exportExcel/);

    ctx.ExploradorModule.setTab('cnes');
    const cnesHtml = elMap.get('expResultBody').innerHTML;
    assert.match(cnesHtml, /UBS CENTRO SEM PRODUCAO/);
    assert.match(cnesHtml, /POLICLINICA MUNICIPAL/);
    assert.match(cnesHtml, /HOSPITAL MUNICIPAL LAURA VASCONCELOS/);

    // Exportar PDF
    await ctx.ExploradorModule.exportPDF();
    assert.equal(pdfHeaderCalled, true);
    assert.ok(pdfTablesCount >= 2);
    assert.match(String(pdfSavedFile || ''), /ARGOS_Rastreio360_CBO_225125/i);

    // Exportar Excel
    await ctx.ExploradorModule.exportExcel();
    assert.equal(blobDownloaded, true);
    assert.ok(excelHeaderCalls >= 3);
    assert.equal(excelSheets.some(s => s.name === 'Resumo_e_Unidades'), true);
    assert.equal(excelSheets.some(s => s.name === 'Matriz_Mes_a_Mes'), true);
    assert.equal(excelSheets.some(s => s.name === 'Auditoria_SIA_x_CNES'), true);
});
