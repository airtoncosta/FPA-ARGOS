const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357');
const parserSource = fs.readFileSync(path.join(ROOT, 'js/parser.js'), 'utf8');
const appSource = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

function createAppContext(datasets = []) {
    const ctx = {
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        Event: class MockEvent { constructor(type) { this.type = type; } },
        document: {
            addEventListener() {},
            getElementById: () => null,
            querySelectorAll: () => [],
            createElement: () => ({ value: '', textContent: '', style: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }, addEventListener() {}, appendChild() {} })
        },
        CryptoUtils: { sanitizeData: (obj) => obj },
        APP_STATE: {
            data: datasets[0] || { municipio: 'BACABAL', uf: 'MA', unidades: [], procedimentos: [], cbos: [], faturamentoMensal: [], resumo: {} },
            filteredData: null,
            filters: { ano: 'all', mes: 'all', unidade: 'all', procedimento: 'all', cbo: 'all', status: 'all' }
        },
        datasets,
        SIGTAP_TABELA: {
            '0211060100': { codigo: '0211060100', nome: 'MAPEAMENTO DE RETINA', vl_sa: 3.37, financiamento: 'MAC', complexidade: 'MC' },
            '0301010072': { codigo: '0301010072', nome: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA', vl_sa: 10, financiamento: 'MAC', complexidade: 'MC' }
        },
        SIGTAP: {
            '0211060100': 'MAPEAMENTO DE RETINA',
            '0301010072': 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA'
        },
        CBO_DICTIONARY: {
            '225125': 'Médico clínico',
            '225120': 'Médico cardiologista'
        },
        getSigtapProcedimento: (code) => {
            const clean = String(code || '').replace(/\D/g, '');
            return ctx.SIGTAP_TABELA[clean] || null;
        },
        classificarStatus: (pct) => ({ status: pct >= 90 ? 'EXCELENTE' : 'CRITICA', label: 'OK', cls: 'ok' }),
        showToast() {},
        renderAll() {},
        getComputedStyle: () => ({ display: 'none' })
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(parserSource + '\nthis.Parser = Parser;', ctx);
    vm.runInContext(appSource + '\nthis.aggregateLinhas = aggregateLinhas; this.buildAggregatedData = buildAggregatedData;', ctx);
    return ctx;
}

function createParserContext() {
    const ctx = {
        console,
        CBO_DICTIONARY: {
            '225125': 'Médico clínico',
            '225120': 'Médico cardiologista',
            '251605': 'Assistente social'
        },
        SIGTAP: {
            '0101030029': 'ATIVIDADE EDUCATIVA / ORIENTACAO EM GRUPO NA ATENCAO ESPECIALIZADA',
            '0211060100': 'MAPEAMENTO DE RETINA'
        },
        SIGTAP_TABELA: {
            '0101030029': { codigo: '0101030029', nome: 'ATIVIDADE EDUCATIVA', vl_sa: 0, financiamento: 'MAC', complexidade: 'MC' },
            '0211060100': { codigo: '0211060100', nome: 'MAPEAMENTO DE RETINA', vl_sa: 3.37, financiamento: 'MAC', complexidade: 'MC' }
        },
        getSigtapProcedimento(code) {
            const clean = String(code || '').replace(/\D/g, '');
            return ctx.SIGTAP_TABELA[clean] || null;
        }
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(parserSource + '\nthis.Parser = Parser;', ctx);
    return ctx;
}

const SAMPLE_FPA_TXT = [
    'BACABAL MA                    SISTEMA DE INFORMACOES AMBULATORIAIS',
    '03/06/2026             SINTESE DA PRODUCAO - JAN/2026                 12:23:42',
    'UNIDADE  : 2387412 - HOSPITAL MARIA SOCORRO BRANDAO',
    '01/2026 001 01 010103002-9 251605       5      50,00       5      50,00 APROVADO TOTALMENTE',
    '01/2026 080 01 021106010-0 225125       3      10,11       1       3,37 PROCED.JA INFORMADO EM BPA-C'
].join('\n');

test('Task 1.1: Parser.parseTXT preserva situacao e motivoGlosa em linhaFato', () => {
    const ctx = createParserContext();
    const parsed = ctx.Parser.parseTXT(SAMPLE_FPA_TXT);

    assert.equal(parsed.linhas.length, 2);

    const aprovada = parsed.linhas[0];
    assert.equal(aprovada.situacao, 'APROVADO TOTALMENTE');
    assert.equal(aprovada.motivoGlosa, '');

    const glosada = parsed.linhas[1];
    assert.equal(glosada.qtdGlosada, 2);
    assert.equal(glosada.valGlosado, 6.74);
    assert.equal(glosada.situacao, 'PROCED.JA INFORMADO EM BPA-C');
    assert.equal(glosada.motivoGlosa, 'PROCED.JA INFORMADO EM BPA-C');
});

test('Task 1.2: Parser.repairDataset reprocessa conteudoOriginal quando linhas com glosa nao tem situacao', () => {
    const ctx = createParserContext();
    const legado = {
        municipio: 'Bacabal',
        uf: 'MA',
        competencia: 'JAN/2026',
        ano: '2026',
        conteudoOriginal: SAMPLE_FPA_TXT,
        unidades: [{ id: 'u_2387412', cnes: '2387412', nome: 'HOSPITAL MARIA SOCORRO BRANDAO', valAprovado: 53.37, valGlosado: 6.74 }],
        procedimentos: [{ codigo: '021106010-0', descricao: 'MAPEAMENTO DE RETINA', qtdAprovada: 1, valAprovado: 3.37 }],
        cbos: [{ codigo: '225125', descricao: 'Médico clínico', qtdAprovada: 1, valAprovado: 3.37 }],
        linhas: [
            { uId: 'u_2387412', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '021106010-0', cbo: '225125', mes: '01', cmp: '01/2026', qtdApresentada: 3, qtdAprovada: 1, qtdGlosada: 2, valApresentado: 10.11, valAprovado: 3.37, valGlosado: 6.74 }
        ]
    };

    const res = ctx.Parser.repairDataset(legado);
    assert.equal(res.repaired, true);
    assert.equal(res.fromOriginal, true);
    assert.equal(legado.linhas.length, 2);
    assert.equal(legado.linhas[1].motivoGlosa, 'PROCED.JA INFORMADO EM BPA-C');
});

test('Task 2.1: aggregateLinhas consolida glosasDetalhadas por unidade, competencia, procedimento, CBO e motivo', () => {
    const ctx = createAppContext();
    const linhas = [
        {
            uId: 'u_2387412', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO',
            proc: '021106010-0', cbo: '225125', mes: '01', cmp: '01/2026',
            qtdApresentada: 4, qtdAprovada: 1, qtdGlosada: 3,
            valApresentado: 13.48, valAprovado: 3.37, valGlosado: 10.11,
            situacao: 'PROCED.JA INFORMADO EM BPA-C', motivoGlosa: 'PROCED.JA INFORMADO EM BPA-C'
        },
        {
            uId: 'u_2387412', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO',
            proc: '021106010-0', cbo: '225125', mes: '01', cmp: '01/2026',
            qtdApresentada: 2, qtdAprovada: 0, qtdGlosada: 2,
            valApresentado: 6.74, valAprovado: 0, valGlosado: 6.74,
            situacao: 'PROCED.JA INFORMADO EM BPA-C', motivoGlosa: 'PROCED.JA INFORMADO EM BPA-C'
        },
        {
            uId: 'u_2387439', uCnes: '2387439', uNome: 'HOSPITAL MATERNO INFANTIL',
            proc: '030101007-2', cbo: '225120', mes: '02', cmp: '02/2026',
            qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0,
            valApresentado: 100, valAprovado: 100, valGlosado: 0,
            situacao: 'APROVADO TOTALMENTE', motivoGlosa: ''
        }
    ];

    const agg = ctx.aggregateLinhas(linhas, '01/2026, 02/2026', '2026', 'BACABAL', 'MA');
    assert.ok(Array.isArray(agg.glosasDetalhadas));
    assert.equal(agg.glosasDetalhadas.length, 1);

    const g = agg.glosasDetalhadas[0];
    assert.equal(g.uId, 'u_2387412');
    assert.equal(g.uCnes, '2387412');
    assert.equal(g.proc, '021106010-0');
    assert.equal(g.cbo, '225125');
    assert.equal(g.motivo, 'PROCED.JA INFORMADO EM BPA-C');
    assert.equal(g.qtdGlosada, 5);
    assert.equal(g.valGlosado, 16.85);

    const procRetina = agg.procedimentos.find(p => p.codigo === '021106010-0');
    assert.equal(procRetina.qtdGlosada, 5);
    assert.equal(procRetina.valGlosado, 16.85);
});

test('Task 2.2: buildAggregatedData preserva linhas e glosasDetalhadas entre multiplas competencias', () => {
    const parserCtx = createParserContext();
    const d1 = parserCtx.Parser.parseTXT(SAMPLE_FPA_TXT);
    const d2 = parserCtx.Parser.parseTXT(SAMPLE_FPA_TXT.replace(/01\/2026/g, '02/2026').replace('JAN/2026', 'FEV/2026'));

    const ctx = createAppContext([d1, d2]);
    const agg = ctx.buildAggregatedData([d1, d2]);

    assert.ok(Array.isArray(agg.glosasDetalhadas));
    assert.equal(agg.glosasDetalhadas.length, 2);
    assert.equal(agg.glosasDetalhadas[0].motivo, 'PROCED.JA INFORMADO EM BPA-C');
    assert.equal(agg.glosasDetalhadas[1].cmp, '02/2026');
});

function createGlosasModuleContext(overrides = {}) {
    const glosasPath = path.join(ROOT, 'js/glosas-module.js');
    const glosasSource = fs.readFileSync(glosasPath, 'utf8');
    const ctx = {
        console,
        fmt: {
            moeda: (v) => 'R$ ' + Number(v || 0).toFixed(2),
            numero: (v) => String(v || 0),
            pct: (v) => Number(v || 0).toFixed(2) + '%'
        },
        document: {
            getElementById: () => null,
            querySelectorAll: () => [],
            addEventListener() {}
        },
        APP_STATE: {
            portariaData: overrides.portariaData || null,
            filteredData: null,
            data: null
        },
        SIGTAP_TABELA: {
            '0211060100': { codigo: '0211060100', nome: 'MAPEAMENTO DE RETINA', vl_sa: 3.37, financiamento: '06', complexidade: 'MC', subgrupo: '0211' },
            '0211020036': { codigo: '0211020036', nome: 'ELETROCARDIOGRAMA', vl_sa: 5.15, financiamento: '06', complexidade: 'MC', subgrupo: '0211' }
        },
        getSigtapProcedimento: (code) => ctx.SIGTAP_TABELA[String(code || '').replace(/\D/g, '')] || null,
        CnesModule: overrides.CnesModule || null,
        ArgosCnesBase: overrides.ArgosCnesBase || null,
        showToast() {}
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(glosasSource, ctx);
    return ctx;
}

test('Task 3.1: GlosasModule.diagnosticarMotivo classifica motivo oficial SIA/SUS e trata fallback sem fabricar motivo', () => {
    const ctx = createGlosasModuleContext();
    const diagBpaC = ctx.GlosasModule.diagnosticarMotivo('PROCED.JA INFORMADO EM BPA-C');
    assert.equal(diagBpaC.isFallback, false);
    assert.equal(diagBpaC.categoria, 'Duplicidade / Instrumento de Registro');
    assert.match(diagBpaC.acaoCorretiva, /BPA-C/i);

    const diagVazio = ctx.GlosasModule.diagnosticarMotivo('');
    assert.equal(diagVazio.isFallback, true);
    assert.equal(diagVazio.categoria, 'Motivo não informado');
});

test('Task 3.2: GlosasModule.cruzarContexto verifica SIGTAP, CNES vigente e Teto MAC sem inventar dados ausentes', () => {
    const ctxComCnes = createGlosasModuleContext({
        CnesModule: {
            state: {
                estabelecimentos: [
                    {
                        cnes: '2387412',
                        nomeFantasia: 'HOSPITAL MARIA SOCORRO BRANDAO',
                        profissionais: [{ cbo: '225120', nome: 'MEDICO CARDIOLOGISTA' }]
                    }
                ]
            }
        },
        portariaData: { tetoMacSemSamu: 1200000 }
    });

    const resAusenteCbo = ctxComCnes.GlosasModule.cruzarContexto({
        uCnes: '2387412',
        proc: '021106010-0',
        cbo: '225125',
        cmp: '01/2026',
        valApresentado: 10.11,
        qtdApresentada: 3
    }, { faturamentoMensal: [{ competencia: '01/2026', nomeMes: '01/2026', valAprovado: 115000 }] });

    assert.equal(resAusenteCbo.sigtap.encontrado, true);
    assert.equal(resAusenteCbo.sigtap.vlSa, 3.37);
    assert.equal(resAusenteCbo.cnes.status, 'CBO_AUSENTE_CNES');
    assert.equal(resAusenteCbo.tetoMac.status, 'EXCEDENTE');

    const resAtivo = ctxComCnes.GlosasModule.cruzarContexto({
        uCnes: '2387412',
        proc: '021102003-6',
        cbo: '225120',
        cmp: '01/2026'
    }, { faturamentoMensal: [{ competencia: '01/2026', nomeMes: '01/2026', valAprovado: 80000 }] });
    assert.equal(resAtivo.cnes.status, 'VINCULO_ATIVO');
    assert.equal(resAtivo.tetoMac.status, 'DENTRO_DO_TETO');

    const ctxSemCnes = createGlosasModuleContext();
    const resSemBase = ctxSemCnes.GlosasModule.cruzarContexto({
        uCnes: '2387412',
        proc: '021106010-0',
        cbo: '225125',
        cmp: '01/2026'
    });
    assert.equal(resSemBase.cnes.status, 'BASE_CNES_NAO_CARREGADA');
    assert.equal(resSemBase.tetoMac.status, 'PORTARIA_NAO_CARREGADA');
});

test('Task 3.3: GlosasModule.buildViewModel agrupa por unidade, motivo e procedimento/CBO e aplica filtros locais', () => {
    const ctx = createGlosasModuleContext();
    const data = {
        resumo: { valGlosado: 110, qtdGlosada: 7, pctGlosaQtd: 2.5 },
        faturamentoMensal: [
            { nomeMes: '01/2026', competencia: '01/2026', valAprovado: 1000, valGlosado: 10 },
            { nomeMes: '02/2026', competencia: '02/2026', valAprovado: 2000, valGlosado: 100 }
        ],
        unidades: [
            { id: 'u_1', cnes: '2387412', nome: 'HOSPITAL A', qtdGlosada: 2, valApresentado: 100, valGlosado: 10, glosaPorMes: { '01/2026': 10 } },
            { id: 'u_2', cnes: '2387439', nome: 'HOSPITAL B', qtdGlosada: 5, valApresentado: 500, valGlosado: 100, glosaPorMes: { '02/2026': 100 } }
        ],
        glosasDetalhadas: [
            { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL A', cmp: '01/2026', proc: '021106010-0', procDesc: 'MAPEAMENTO DE RETINA', cbo: '225125', cboDesc: 'Médico clínico', motivo: 'PROCED.JA INFORMADO EM BPA-C', qtdApresentada: 3, qtdAprovada: 1, qtdGlosada: 2, valApresentado: 15, valAprovado: 5, valGlosado: 10 },
            { uId: 'u_2', uCnes: '2387439', uNome: 'HOSPITAL B', cmp: '02/2026', proc: '021102003-6', procDesc: 'ELETROCARDIOGRAMA', cbo: '225120', cboDesc: 'Médico cardiologista', motivo: 'CBO INCOMPATIVEL COM PROCEDIMENTO', qtdApresentada: 5, qtdAprovada: 0, qtdGlosada: 5, valApresentado: 100, valAprovado: 0, valGlosado: 100 }
        ]
    };

    const vmAll = ctx.GlosasModule.buildViewModel(data, { search: '', motivo: 'all', cmp: 'all' });
    assert.equal(vmAll.porUnidade.length, 2);
    assert.equal(vmAll.porUnidade[0].uId, 'u_2');
    assert.equal(vmAll.porMotivo.length, 2);
    assert.equal(vmAll.porProcedimentoCbo.length, 2);
    assert.equal(vmAll.kpis.motivoPrincipal, 'CBO INCOMPATIVEL COM PROCEDIMENTO');

    const vmFiltered = ctx.GlosasModule.buildViewModel(data, { search: 'hospital a', motivo: 'all', cmp: 'all' });
    assert.equal(vmFiltered.porUnidade.length, 1);
    assert.equal(vmFiltered.porUnidade[0].uId, 'u_1');
});

test('Task 4.1: index.html remove os 2 graficos de glosas e inclui abas, filtros e assets do GlosasModule', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.equal(html.includes('chartGlosasUnidades'), false);
    assert.equal(html.includes('chartGlosasMensal'), false);
    assert.equal(html.includes('Top Unidades com Maior Glosa'), false);
    assert.equal(html.includes('Evolução Mensal das Glosas'), false);

    assert.match(html, /href="css\/glosas\.css/);
    assert.match(html, /src="js\/glosas-module\.js/);
    assert.ok(html.includes('id="glosasSearchInput"'));
    assert.ok(html.includes('id="glosasFilterMotivo"'));
    assert.ok(html.includes('id="glosasFilterCmp"'));
    assert.ok(html.includes('id="theadGlosas"'));
    assert.ok(html.includes('data-tab="motivos"'));
    assert.ok(html.includes('data-tab="procedimentos"'));
});

test('Task 4.2: charts.js nao chama renderGlosasUnidades nem renderGlosasMensal e app.js delega para GlosasModule', () => {
    const chartsSource = fs.readFileSync(path.join(ROOT, 'js/charts.js'), 'utf8');
    assert.equal(chartsSource.includes('this.renderGlosasUnidades'), false);
    assert.equal(chartsSource.includes('this.renderGlosasMensal'), false);
    assert.match(appSource, /GlosasModule\.render\(d\)/);
});

test('Task 4.3: ExcelExport.addGlosas inclui Principal Motivo e aba de detalhamento quando glosasDetalhadas existe', () => {
    const exportSource = fs.readFileSync(path.join(ROOT, 'js/export.js'), 'utf8');
    const sheetsAdded = [];
    const ctx = {
        console,
        window: {},
        document: { getElementById: () => null },
        XLSX: {
            utils: {
                aoa_to_sheet: (aoa) => ({ aoa }),
                book_append_sheet: (wb, ws, name) => sheetsAdded.push({ name, aoa: ws.aoa })
            }
        },
        gerarAlertasAuditoria: () => []
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(exportSource + '\nthis.ExcelExport = ExcelExport;', ctx);

    const d = {
        unidades: [{ id: 'u_1', cnes: '2387412', nome: 'HOSPITAL A', qtdGlosada: 2, valApresentado: 100, valGlosado: 10 }],
        glosasDetalhadas: [
            { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL A', cmp: '01/2026', proc: '021106010-0', procDesc: 'MAPEAMENTO DE RETINA', cbo: '225125', cboDesc: 'Médico clínico', motivo: 'PROCED.JA INFORMADO EM BPA-C', qtdGlosada: 2, valGlosado: 10 }
        ]
    };

    ctx.ExcelExport.addGlosas({}, d);
    const resumo = sheetsAdded.find(s => s.name === 'Glosas');
    const detalhe = sheetsAdded.find(s => s.name === 'Glosas - Detalhamento');
    assert.ok(resumo, 'Aba Glosas deve existir');
    assert.ok(resumo.aoa[0].some(col => /Motivo/i.test(col)));
    assert.equal(resumo.aoa[1].includes('PROCED.JA INFORMADO EM BPA-C'), true);
    assert.ok(detalhe, 'Aba Glosas - Detalhamento deve existir');
    assert.equal(detalhe.aoa[1].includes('021106010-0'), true);
    assert.equal(detalhe.aoa[1].includes('225125'), true);
});

test('Task 5: GlosasModule renderiza heatmap clicavel, alterna abas e abre/fecha Drawer com diagnostico', () => {
    const glosasPath = path.join(ROOT, 'js/glosas-module.js');
    const glosasSource = fs.readFileSync(glosasPath, 'utf8');

    const elements = new Map();
    const makeEl = (id) => {
        const classes = new Set();
        const el = {
            id,
            innerHTML: '',
            textContent: '',
            value: '',
            title: '',
            dataset: {},
            attributes: {},
            classList: {
                add: (...c) => c.forEach(x => classes.add(x)),
                remove: (...c) => c.forEach(x => classes.delete(x)),
                toggle: (c, force) => (force === undefined ? (classes.has(c) ? classes.delete(c) : classes.add(c)) : (force ? classes.add(c) : classes.delete(c))),
                contains: (c) => classes.has(c)
            },
            setAttribute: (k, v) => { el.attributes[k] = v; },
            appendChild: () => {}
        };
        return el;
    };

    [
        'gKpiValGlosado', 'gKpiQtdGlosada', 'gKpiTaxa', 'gKpiUnidades', 'gKpiMotivoSub',
        'heatmapGlosas', 'glosasFilterMotivo', 'glosasFilterCmp', 'glosasSearchInput',
        'theadGlosas', 'tbodyGlosas', 'glosasTableTitle'
    ].forEach(id => elements.set(id, makeEl(id)));

    const keyListeners = [];
    const ctx = {
        console,
        fmt: { moeda: v => 'R$ ' + Number(v || 0).toFixed(2), numero: v => String(v || 0), pct: v => Number(v || 0).toFixed(2) + '%' },
        document: {
            getElementById: (id) => elements.get(id) || null,
            querySelectorAll: () => [],
            createElement: () => {
                const el = makeEl('glosasDrawerOverlay');
                const panel = makeEl('glosasDrawerPanel');
                elements.set('glosasDrawerOverlay', el);
                elements.set('glosasDrawerPanel', panel);
                return el;
            },
            body: { appendChild: () => {} },
            addEventListener: (ev, fn) => { if (ev === 'keydown') keyListeners.push(fn); }
        },
        APP_STATE: { portariaData: { tetoMacSemSamu: 120000 } },
        SIGTAP_TABELA: { '0211060100': { codigo: '0211060100', nome: 'MAPEAMENTO DE RETINA', vl_sa: 3.37 } },
        getSigtapProcedimento: (code) => ctx.SIGTAP_TABELA[String(code || '').replace(/\D/g, '')] || null,
        CnesModule: { state: { estabelecimentos: [{ cnes: '2387412', profissionais: [{ cbo: '225120' }] }] } },
        showToast() {}
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(glosasSource, ctx);

    const data = {
        resumo: { valGlosado: 6.74, qtdGlosada: 2, pctGlosaQtd: 1.2 },
        faturamentoMensal: [{ nomeMes: '01/2026', competencia: '01/2026', valAprovado: 15000, valGlosado: 6.74 }],
        unidades: [{ id: 'u_2387412', cnes: '2387412', nome: 'HOSPITAL MARIA SOCORRO BRANDAO', qtdGlosada: 2, valApresentado: 10.11, valGlosado: 6.74, glosaPorMes: { '01/2026': 6.74 } }],
        glosasDetalhadas: [
            { uId: 'u_2387412', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', cmp: '01/2026', proc: '021106010-0', procDesc: 'MAPEAMENTO DE RETINA', cbo: '225125', cboDesc: 'Médico clínico', motivo: 'PROCED.JA INFORMADO EM BPA-C', qtdApresentada: 3, qtdAprovada: 1, qtdGlosada: 2, valApresentado: 10.11, valAprovado: 3.37, valGlosado: 6.74 }
        ]
    };

    ctx.GlosasModule.render(data);
    assert.ok(elements.get('heatmapGlosas').innerHTML.includes('abrirDrawerFromEl'));
    assert.ok(elements.get('tbodyGlosas').innerHTML.includes('HOSPITAL MARIA SOCORRO BRANDAO'));

    ctx.GlosasModule.setTab('motivos');
    assert.ok(elements.get('tbodyGlosas').innerHTML.includes('PROCED.JA INFORMADO EM BPA-C'));

    ctx.GlosasModule.abrirDrawer('unidade', 'u_2387412', '01/2026');
    const drawerOverlay = elements.get('glosasDrawerOverlay');
    const drawerPanel = elements.get('glosasDrawerPanel');
    assert.equal(drawerOverlay.classList.contains('hidden'), false);
    assert.ok(drawerPanel.innerHTML.includes('021106010-0'));
    assert.ok(drawerPanel.innerHTML.includes('CBO 225125 sem vínculo ativo no SCNES'));
    assert.ok(drawerPanel.innerHTML.includes('Acima do Teto MAC'));

    keyListeners.forEach(fn => fn({ key: 'Escape' }));
    assert.equal(drawerOverlay.classList.contains('hidden'), true);
});

test('Task 6.1: GlosasModule infere explicacao por cruzamento CNES/SIGTAP/Teto quando motivo oficial falta no banco', () => {
    const ctx = createGlosasModuleContext({
        CnesModule: {
            state: {
                estabelecimentos: [
                    { cnes: '2387412', nomeFantasia: 'HOSPITAL A', profissionais: [{ cbo: '225120', nome: 'CARDIO' }] }
                ]
            }
        },
        portariaData: { tetoMacSemSamu: 120000 }
    });

    const data = {
        municipio: 'BACABAL',
        resumo: { valGlosado: 100, qtdGlosada: 5, pctGlosaQtd: 2 },
        faturamentoMensal: [{ nomeMes: '01/2026', competencia: '01/2026', valAprovado: 15000, valGlosado: 100 }],
        unidades: [{ id: 'u_1', cnes: '2387412', nome: 'HOSPITAL A', qtdGlosada: 5, valApresentado: 200, valGlosado: 100 }],
        glosasDetalhadas: [
            { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL A', cmp: '01/2026', proc: '021106010-0', procDesc: 'MAPEAMENTO DE RETINA', cbo: '225125', cboDesc: 'Médico clínico', motivo: '', qtdApresentada: 5, qtdAprovada: 0, qtdGlosada: 5, valApresentado: 16.85, valAprovado: 0, valGlosado: 16.85 }
        ]
    };

    const vmRes = ctx.GlosasModule.buildViewModel(data, { search: '', motivo: 'all', cmp: 'all' });
    assert.equal(vmRes.porUnidade[0].principalMotivo, 'Provável: CBO sem vínculo no SCNES');
    assert.equal(vmRes.porMotivo[0].diagnostico.isFallback, true);
    assert.match(vmRes.porMotivo[0].diagnostico.explicacao, /SCNES|225125/i);
    assert.equal(vmRes.kpis.competenciasSemMotivo.includes('01/2026'), true);
});

test('Task 6.2: cruzarContexto usa DATASUS_VINCULOS_BACABAL e CNES_METADATA_BACABAL quando CnesModule ainda nao foi aberto', () => {
    const glosasSource = fs.readFileSync(path.join(ROOT, 'js/glosas-module.js'), 'utf8');
    const ctx = {
        console,
        fmt: { moeda: v => 'R$ ' + Number(v || 0).toFixed(2), numero: v => String(v || 0), pct: v => Number(v || 0).toFixed(2) + '%' },
        document: { getElementById: () => null, querySelectorAll: () => [], addEventListener() {} },
        APP_STATE: { portariaData: null },
        getSigtapProcedimento: () => null,
        CNES_METADATA_BACABAL: { '2387412': { cnes: '2387412', nomeFantasia: 'HOSPITAL MARIA SOCORRO BRANDAO' } },
        DATASUS_VINCULOS_BACABAL: { '2387412_700000000000001_225120': { tipoVinculo: 'EFETIVO', atendimentoSus: 'SIM' } },
        showToast() {}
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(glosasSource, ctx);

    const ok = ctx.GlosasModule.cruzarContexto({ uCnes: '2387412', cbo: '225120', cmp: '01/2026' }, { municipio: 'BACABAL' });
    assert.equal(ok.cnes.status, 'VINCULO_ATIVO');

    const ausente = ctx.GlosasModule.cruzarContexto({ uCnes: '2387412', cbo: '225125', cmp: '01/2026' }, { municipio: 'BACABAL' });
    assert.equal(ausente.cnes.status, 'CBO_AUSENTE_CNES');
});

test('Task 6.3: index.html atualiza cache-busting de parser.js e app.js e possui banner informativo de base historica', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /src="js\/parser\.js\?v=20261202"/);
    assert.doesNotMatch(html, /src="js\/app\.js\?v=20261204a"/);
    assert.ok(html.includes('id="glosasDiagnosticoBanner"'));
});
