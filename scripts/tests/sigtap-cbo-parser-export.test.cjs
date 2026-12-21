const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const parserSource = fs.readFileSync(
    path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/parser.js'),
    'utf8'
);
const exportSource = fs.readFileSync(
    path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/export.js'),
    'utf8'
);

function createParserContext() {
    const ctx = {
        console,
        CBO_DICTIONARY: {
            '225125': 'Médico clínico',
            '239415': 'Pedagogo',
            '224140': 'Profissional de educação física na saúde',
            '223505': 'Enfermeiro',
            '251510': 'Psicólogo clínico',
            '322205': 'Técnico de enfermagem',
            '251605': 'Assistente social'
        },
        SIGTAP: {
            '0301010072': 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA'
        },
        SIGTAP_TABELA: {
            '0301010072': {
                codigo: '0301010072',
                nome: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA',
                vl_sa: 10
            }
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

function createExportContext(datasets) {
    const autoTableCalls = [];
    const toasts = [];
    const savedFiles = [];

    class MockJsPDF {
        constructor() {
            this.internal = {
                pageSize: { getWidth: () => 297, getHeight: () => 210 },
                getNumberOfPages: () => Math.max(1, this._pages)
            };
            this._pages = 1;
        }
        addPage() { this._pages += 1; }
        setPage() {}
        setFillColor() {}
        setTextColor() {}
        setFont() {}
        setFontSize() {}
        setDrawColor() {}
        setLineWidth() {}
        roundedRect() {}
        rect() {}
        line() {}
        text() {}
        addImage() {}
        autoTable(opts) {
            autoTableCalls.push(opts);
            if (typeof opts.didDrawPage === 'function') {
                opts.didDrawPage({ pageNumber: 1, settings: { margin: { left: 14, right: 14, top: 45 } }, cursor: { y: 100 } });
            }
        }
        save(name) { savedFiles.push(name); }
    }

    const ctx = {
        console,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        showLoading() {},
        hideLoading() {},
        showToast(msg, type) { toasts.push({ msg, type }); },
        document: {
            getElementById: () => null,
            querySelectorAll: () => []
        },
        localStorage: { getItem: () => null },
        APP_STATE: {
            data: datasets[0] || { municipio: 'BACABAL', uf: 'MA', competencia: 'JUN/2026' },
            filteredData: null,
            filters: { ano: 'all', mes: 'all', unidade: 'all', cbo: 'all' }
        },
        datasets,
        SIGTAP_SUBGRUPOS: {
            '0301': 'Consultas / Atendimentos / Acompanhamentos'
        },
        SIGTAP: {},
        SIGTAP_TABELA: {
            '0301010072': {
                codigo: '0301010072',
                nome: 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA',
                vl_sa: 10
            }
        },
        getSigtapProcedimento(code) {
            const clean = String(code || '').replace(/\D/g, '');
            return ctx.SIGTAP_TABELA[clean] || null;
        },
        CBO_DICTIONARY: {
            '225125': 'Médico clínico'
        },
        jspdf: { jsPDF: MockJsPDF },
        getComputedStyle: () => ({ display: 'none' })
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(exportSource + '\nthis.PDFExport = PDFExport;', ctx);
    ctx.PDFExport.drawUnifiedHeader = async () => {};
    ctx.PDFExport.drawTableCard = () => {};
    ctx.PDFExport.addFooter = () => {};

    return { ctx, autoTableCalls, toasts, savedFiles };
}

test('Parser.parseTXT identifica procedimento SIGTAP e CBO mesmo quando falta coluna SEQ (4 tokens) ou FOLHA+SEQ (3 tokens)', () => {
    const ctx = createParserContext();
    const txt = [
        'BACABAL MA                    SISTEMA DE INFORMACOES AMBULATORIAIS',
        '03/07/2026             SINTESE DA PRODUCAO - JUN/2026                 12:23:42',
        'UNIDADE  : 2387412 - CAPS II BACABAL',
        '06/2026 001    030101007-2 225125     222      0,00     222      0,00 APROVADO TOTALMENTE',
        '06/2026 030101007-2 239415            187      0,00     187      0,00 APROVADO TOTALMENTE'
    ].join('\n');

    const parsed = ctx.Parser.parseTXT(txt);
    assert.ok(parsed);
    assert.equal(parsed.linhas.length, 2);
    assert.equal(parsed.linhas[0].proc, '030101007-2');
    assert.equal(parsed.linhas[0].cbo, '225125');
    assert.equal(parsed.linhas[1].proc, '030101007-2');
    assert.equal(parsed.linhas[1].cbo, '239415');
    assert.equal(parsed.procedimentos.length, 1);
    assert.equal(parsed.procedimentos[0].codigo, '030101007-2');
    assert.equal(parsed.procedimentos[0].qtdAprovada, 409);
    assert.equal(parsed.cbos.length, 2);
});

test('Parser.parseTXT nao grava CBO de 6 digitos em proc quando linha vem sem procedimento SIGTAP', () => {
    const ctx = createParserContext();
    const txt = [
        'BACABAL MA                    SISTEMA DE INFORMACOES AMBULATORIAIS',
        '03/07/2026             SINTESE DA PRODUCAO - JUN/2026                 12:23:42',
        'UNIDADE  : 2387412 - CAPS II BACABAL',
        '06/2026 001 01 225125                 222      0,00     222      0,00 APROVADO TOTALMENTE'
    ].join('\n');

    const parsed = ctx.Parser.parseTXT(txt);
    assert.ok(parsed);
    assert.equal(parsed.linhas.length, 1);
    assert.equal(parsed.linhas[0].proc, '');
    assert.equal(parsed.linhas[0].cbo, '225125');
    assert.equal(parsed.procedimentos.length, 0);
    assert.equal(parsed.cbos.length, 1);
    assert.equal(parsed.cbos[0].codigo, '225125');
    assert.equal(parsed.cbos[0].qtdAprovada, 222);
    assert.equal(parsed.resumo.qtdAprovada, 222);
});

test('Parser.repairDataset recupera procedimentos a partir de conteudoOriginal quando disponivel', () => {
    const ctx = createParserContext();
    const originalTxt = [
        'BACABAL MA                    SISTEMA DE INFORMACOES AMBULATORIAIS',
        '03/07/2026             SINTESE DA PRODUCAO - JUN/2026                 12:23:42',
        'UNIDADE  : 2387412 - CAPS II BACABAL',
        '06/2026 001 030101007-2 225125 222 0,00 222 0,00 APROVADO TOTALMENTE'
    ].join('\n');

    const corruptedDataset = {
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JUN/2026',
        ano: '2026',
        conteudoOriginal: originalTxt,
        unidades: [{ id: 'u_2387412', cnes: '2387412', nome: 'CAPS II BACABAL', qtdApresentada: 222, qtdAprovada: 222, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0 }],
        resumo: { qtdApresentada: 222, qtdAprovada: 222, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, totalUnidades: 1 },
        procedimentos: [{ codigo: '225125', descricao: 'Procedimento 225125', qtdAprovada: 222, valAprovado: 0, cbos: [] }],
        cbos: [],
        linhas: [{ uId: 'u_2387412', uCnes: '2387412', uNome: 'CAPS II BACABAL', proc: '225125', cbo: '', mes: '06', cmp: '06/2026', qtdApresentada: 222, qtdAprovada: 222, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0 }]
    };

    const result = ctx.Parser.repairDataset(corruptedDataset);
    assert.equal(result.repaired, true);
    assert.equal(corruptedDataset.linhas[0].proc, '030101007-2');
    assert.equal(corruptedDataset.linhas[0].cbo, '225125');
    assert.equal(corruptedDataset.procedimentos[0].codigo, '030101007-2');
    assert.equal(corruptedDataset.conteudoOriginal, originalTxt);
});

test('Parser.repairDataset limpa CBOs gravados em proc e move para cbos mesmo sem arquivo original', () => {
    const ctx = createParserContext();
    const legacyCorrupted = {
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JUN/2026',
        ano: '2026',
        unidades: [{ id: 'u_2387412', cnes: '2387412', nome: 'CAPS II BACABAL', qtdApresentada: 409, qtdAprovada: 409, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0 }],
        resumo: { qtdApresentada: 409, qtdAprovada: 409, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, totalUnidades: 1 },
        procedimentos: [
            { codigo: '225125', descricao: 'Procedimento 225125', qtdAprovada: 222, valAprovado: 0, cbos: [] },
            { codigo: '239415', descricao: 'Procedimento 239415', qtdAprovada: 187, valAprovado: 0, cbos: [] }
        ],
        cbos: [],
        linhas: [
            { uId: 'u_2387412', uCnes: '2387412', uNome: 'CAPS II BACABAL', proc: '225125', cbo: '', mes: '06', cmp: '06/2026', qtdApresentada: 222, qtdAprovada: 222, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0 },
            { uId: 'u_2387412', uCnes: '2387412', uNome: 'CAPS II BACABAL', proc: '239415', cbo: '', mes: '06', cmp: '06/2026', qtdApresentada: 187, qtdAprovada: 187, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0 }
        ]
    };

    const result = ctx.Parser.repairDataset(legacyCorrupted);
    assert.equal(result.repaired, true);
    assert.equal(legacyCorrupted.linhas[0].proc, '');
    assert.equal(legacyCorrupted.linhas[0].cbo, '225125');
    assert.equal(legacyCorrupted.linhas[1].proc, '');
    assert.equal(legacyCorrupted.linhas[1].cbo, '239415');
    assert.equal(legacyCorrupted.procedimentos.length, 0);
    assert.equal(legacyCorrupted.cbos.length, 2);
    assert.equal(legacyCorrupted.cbos[0].codigo, '225125');
    assert.equal(legacyCorrupted.cbos[0].descricao, 'Médico clínico');
    assert.equal(legacyCorrupted.cbos[0].qtdAprovada, 222);
    assert.equal(legacyCorrupted.resumo.qtdAprovada, 409);
});

test('exportRelatorioMensalSubgrupoPDF ignora codigos de 6 digitos (CBO) e nao gera SUBGRUPO 0000', async () => {
    const { ctx, autoTableCalls, savedFiles } = createExportContext([{
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JUN/2026',
        ano: '2026',
        linhas: [
            { uId: 'u_1', proc: '225125', cbo: '', cmp: '06/2026', qtdAprovada: 222 },
            { uId: 'u_1', proc: '030101007-2', cbo: '225125', cmp: '06/2026', qtdAprovada: 15 }
        ]
    }]);

    ctx.PDFExport.exportRelatorioMensalSubgrupoPDF('all');
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(savedFiles.length, 1);
    assert.equal(autoTableCalls.length, 1);
    const body = autoTableCalls[0].body;
    assert.equal(body[0][0], '0301010072');
    assert.equal(body[0][1], 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA');
    assert.equal(body[1][0], 'TOTAL 0301');
    assert.ok(!body.some(row => String(row[0]).includes('225125') || String(row[0]).includes('0000')));
});

test('Parser.parseTXT reconhece procedimento SIGTAP sem hifen (10 digitos) em linha com 4 tokens', () => {
    const ctx = createParserContext();
    const txt = [
        'BACABAL MA                    SISTEMA DE INFORMACOES AMBULATORIAIS',
        '03/07/2026             SINTESE DA PRODUCAO - JUN/2026                 12:23:42',
        'UNIDADE  : 2387412 - CAPS II BACABAL',
        '06/2026 001 0301010072 225125        50      0,00      50      0,00 APROVADO TOTALMENTE'
    ].join('\n');

    const parsed = ctx.Parser.parseTXT(txt);
    assert.ok(parsed);
    assert.equal(parsed.linhas[0].proc, '0301010072');
    assert.equal(parsed.linhas[0].cbo, '225125');
    assert.equal(parsed.procedimentos[0].codigo, '0301010072');
    assert.equal(parsed.procedimentos[0].descricao, 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA');
});

test('exportRelatorioMensalSubgrupoPDF nao salva PDF vazio quando todas as linhas sao CBO ou fora do subgrupo', async () => {
    const { ctx, toasts, savedFiles } = createExportContext([{
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JUN/2026',
        ano: '2026',
        linhas: [
            { uId: 'u_1', proc: '225125', cbo: '', cmp: '06/2026', qtdAprovada: 222 }
        ]
    }]);

    ctx.PDFExport.exportRelatorioMensalSubgrupoPDF('all');
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(savedFiles.length, 0);
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0].type, 'warn');
});

test('exportRelatorioMensalSubgrupoUnidadePDF agrupa procedimentos mensais por unidade com pagina e cabecalho por unidade', async () => {
    const datasets = [
        {
            municipio: 'BACABAL',
            uf: 'MA',
            competencia: 'JAN/2026',
            ano: '2026',
            linhas: [
                { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '030101007-2', cbo: '225125', cmp: '01/2026', qtdAprovada: 40 },
                { uId: 'u_2', uCnes: '9999999', uNome: 'CAPS II BACABAL', proc: '010101001-0', cbo: '251510', cmp: '01/2026', qtdAprovada: 12 }
            ]
        },
        {
            municipio: 'BACABAL',
            uf: 'MA',
            competencia: 'JUN/2026',
            ano: '2026',
            linhas: [
                { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '030101007-2', cbo: '225125', cmp: '06/2026', qtdAprovada: 60 },
                { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '010101001-0', cbo: '223505', cmp: '06/2026', qtdAprovada: 25 },
                { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '225125', cbo: '', cmp: '06/2026', qtdAprovada: 99 }
            ]
        }
    ];

    const { ctx, autoTableCalls, savedFiles } = createExportContext(datasets);
    ctx.SIGTAP_TABELA['0101010010'] = {
        codigo: '0101010010',
        nome: 'ATIVIDADE EDUCATIVA EM GRUPO',
        vl_sa: 0
    };

    const headerCalls = [];
    const cardTitles = [];
    let footerCount = 0;
    ctx.PDFExport.drawUnifiedHeader = async (_doc, dClone, titulo) => {
        headerCalls.push({ competencia: dClone.competencia, titulo });
    };
    ctx.PDFExport.drawTableCard = (_doc, _data, title) => {
        cardTitles.push(title);
    };
    ctx.PDFExport.addFooter = () => {
        footerCount += 1;
    };

    ctx.PDFExport.exportRelatorioMensalSubgrupoUnidadePDF('all');
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(savedFiles.length, 1);
    assert.equal(autoTableCalls.length, 3);
    assert.equal(headerCalls.length, 3);
    assert.equal(footerCount, 3);

    // Unidade 1: Hospital Maria Socorro Brandao (maior producao: 40+60+25 = 125)
    assert.match(cardTitles[0], /HOSPITAL MARIA SOCORRO BRANDAO/);
    assert.deepEqual(JSON.parse(JSON.stringify(autoTableCalls[0].head[0])), ['Código', 'Descrição', 'JAN/2026', 'JUN/2026', 'TOTAL GERAL']);
    assert.deepEqual(JSON.parse(JSON.stringify(autoTableCalls[0].body)), [
        ['0301010072', 'CONSULTA MEDICA EM ATENCAO ESPECIALIZADA', '40', '60', '100'],
        ['0101010010', 'ATIVIDADE EDUCATIVA EM GRUPO', '-', '25', '25'],
        ['TOTAL', 'Todos os procedimentos da unidade', '40', '85', '125']
    ]);

    // Unidade 2: CAPS II BACABAL
    assert.match(cardTitles[1], /CAPS II BACABAL/);
    assert.deepEqual(JSON.parse(JSON.stringify(autoTableCalls[1].head[0])), ['Código', 'Descrição', 'JAN/2026', 'TOTAL GERAL']);
    assert.deepEqual(JSON.parse(JSON.stringify(autoTableCalls[1].body)), [
        ['0101010010', 'ATIVIDADE EDUCATIVA EM GRUPO', '12', '12'],
        ['TOTAL', 'Todos os procedimentos da unidade', '12', '12']
    ]);

    // Ultima pagina: Resumo consolidado por unidade em ordem
    assert.match(cardTitles[2], /RESUMO CONSOLIDADO POR UNIDADE/);
    assert.deepEqual(JSON.parse(JSON.stringify(autoTableCalls[2].head[0])), ['#', 'CNES', 'Unidade', 'JAN/2026', 'JUN/2026', 'TOTAL GERAL']);
    assert.deepEqual(JSON.parse(JSON.stringify(autoTableCalls[2].body)), [
        ['1', '2387412', 'HOSPITAL MARIA SOCORRO BRANDAO', '40', '85', '125'],
        ['2', '9999999', 'CAPS II BACABAL', '12', '-', '12'],
        ['TOTAL', '', 'Todas as unidades (2)', '52', '85', '137']
    ]);
});

test('exportRelatorioMensalSubgrupoUnidadePDF respeita filtro de subgrupo selecionado e omite unidades sem producao nele', async () => {
    const datasets = [{
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JUN/2026',
        ano: '2026',
        linhas: [
            { uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL MARIA SOCORRO BRANDAO', proc: '030101007-2', cbo: '225125', cmp: '06/2026', qtdAprovada: 60 },
            { uId: 'u_2', uCnes: '9999999', uNome: 'CAPS II BACABAL', proc: '010101001-0', cbo: '251510', cmp: '06/2026', qtdAprovada: 12 }
        ]
    }];

    const { ctx, autoTableCalls, savedFiles } = createExportContext(datasets);
    const cardTitles = [];
    ctx.PDFExport.drawTableCard = (_doc, _data, title) => cardTitles.push(title);

    ctx.PDFExport.exportRelatorioMensalSubgrupoUnidadePDF('0301');
    await new Promise(resolve => setImmediate(resolve));

    assert.equal(savedFiles.length, 1);
    assert.equal(autoTableCalls.length, 2);
    assert.match(cardTitles[0], /HOSPITAL MARIA SOCORRO BRANDAO/);
    assert.match(cardTitles[0], /SUBGRUPO 0301/);
    assert.equal(autoTableCalls[0].body[0][0], '0301010072');
    assert.match(cardTitles[1], /RESUMO CONSOLIDADO POR UNIDADE.*SUBGRUPO 0301/);
    assert.deepEqual(JSON.parse(JSON.stringify(autoTableCalls[1].body)), [
        ['1', '2387412', 'HOSPITAL MARIA SOCORRO BRANDAO', '60', '60'],
        ['TOTAL', '', 'Todas as unidades (1)', '60', '60']
    ]);
});

test('index.html e app.js possuem o botao btnExportSubgrupoUnidadePDF conectado ao PDFExport com cache-busting atualizado', () => {
    const htmlSource = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/index.html'),
        'utf8'
    );
    const appSource = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/app.js'),
        'utf8'
    );

    assert.match(htmlSource, /id="btnExportSubgrupoUnidadePDF"[\s\S]*Subgrupo por Unidade/);
    assert.match(appSource, /btnExportSubgrupoUnidadePDF[\s\S]*exportRelatorioMensalSubgrupoUnidadePDF/);
    const extractVersion = (file) => {
        const m = htmlSource.match(new RegExp(`src="js/${file.replace('.', '\\.')}\\?v=(\\d{8})[a-z]*"`));
        assert.ok(m, `${file} deve possuir cache-busting ?v=YYYYMMDD... em index.html`);
        assert.ok(Number(m[1]) >= 20261202, `${file} deve ter versao >= 20261202 (atual: ${m[1]})`);
    };
    extractVersion('parser.js');
    extractVersion('export.js');
    extractVersion('app.js');
});

test('clicar em btnExportSubgrupoUnidadePDF apos bindReports aciona PDFExport.exportRelatorioMensalSubgrupoUnidadePDF', () => {
    const appSource = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/app.js'),
        'utf8'
    );
    const listeners = {};
    const filterEl = { value: '', appendChild() {}, addEventListener() {} };
    const btnEl = { addEventListener(ev, fn) { listeners[ev] = fn; } };
    const calls = [];

    const ctx = {
        console,
        document: {
            addEventListener() {},
            getElementById(id) {
                if (id === 'btnExportSubgrupoUnidadePDF') return btnEl;
                if (id === 'filterSubgrupoPDF') return filterEl;
                return null;
            },
            querySelectorAll: () => [],
            createElement: () => ({ value: '', textContent: '' })
        },
        window: {},
        SIGTAP_SUBGRUPOS: { '0301': 'Consultas' },
        PDFExport: {
            exportRelatorioMensalSubgrupoUnidadePDF(sel) {
                calls.push(sel);
            }
        },
        ExcelExport: {},
        showToast() {}
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(appSource, ctx);

    ctx.bindReports();
    assert.equal(typeof listeners.click, 'function');

    listeners.click();
    filterEl.value = '0301';
    listeners.click();

    assert.deepEqual(calls, ['all', '0301']);
});

test('drawUnifiedHeader compacta 4+ competencias (Opcao 1), move >2 filtros para 4a linha e nunca escreve fora do bloco azul', async () => {
    const roundedRects = [];
    const textCalls = [];
    let fontSize = 10;

    const mockDoc = {
        internal: { pageSize: { getWidth: () => 297, getHeight: () => 210 } },
        setFillColor() {},
        setFont() {},
        setFontSize(sz) { fontSize = sz; },
        setTextColor() {},
        roundedRect(x, y, w, h) { roundedRects.push({ x, y, w, h }); },
        splitTextToSize(text, maxW) {
            // Aproximacao realista em mm para Helvetica (~0.48 * fontSize * 0.3528 mm/char)
            const charW = fontSize * 0.18;
            const maxChars = Math.max(10, Math.floor(maxW / charW));
            const words = String(text).split(' ');
            const lines = [];
            let current = '';
            for (const w of words) {
                const candidate = current ? `${current} ${w}` : w;
                if (candidate.length <= maxChars) {
                    current = candidate;
                } else {
                    if (current) lines.push(current);
                    current = w;
                }
            }
            if (current) lines.push(current);
            return lines.length ? lines : [''];
        },
        text(txt, x, y) {
            textCalls.push({ txt, x, y, fontSize });
        }
    };

    const { ctx } = createExportContext([]);
    // Restaurar drawUnifiedHeader real (createExportContext sobrescrevia apenas nos testes de tabela)
    const freshCtx = {
        console,
        document: {
            getElementById(id) {
                if (id === 'section-relatorios') return null;
                if (id === 'filterUnidade') return { options: [{ text: 'HOSPITAL MUNICIPAL MARIA DO SOCORRO BRANDAO' }], selectedIndex: 0 };
                if (id === 'filterMes') return { options: [{ text: 'JUNHO' }], selectedIndex: 0 };
                if (id === 'filterCbo') return { options: [{ text: '225125 - MEDICO CLINICO' }], selectedIndex: 0 };
                return null;
            }
        },
        localStorage: { getItem: () => null },
        APP_STATE: {
            data: { municipio: 'BACABAL', uf: 'MA' },
            filters: { ano: '2026', mes: '06', unidade: 'u_1', cbo: '225125', procedimento: 'all', status: 'all' }
        },
        datasets: [{ municipio: 'BACABAL', uf: 'MA' }],
        getComputedStyle: () => ({ display: 'none' })
    };
    freshCtx.window = freshCtx;
    vm.createContext(freshCtx);
    vm.runInContext(exportSource + '\nthis.PDFExport = PDFExport;', freshCtx);

    const d = {
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'JAN/2026  FEV/2026  MAR/2026  ABR/2026  MAI/2026  JUN/2026  JUL/2026  AGO/2026  SET/2026  OUT/2026  NOV/2026  DEZ/2026  JAN/2027'
    };
    const info = await freshCtx.PDFExport.drawUnifiedHeader(
        mockDoc,
        d,
        'RELATÓRIO DE PROCEDIMENTOS POR UNIDADE E COMPETÊNCIA',
        297,
        14
    );

    // 1) Bloco azul principal
    const headerBox = roundedRects[0];
    assert.ok(headerBox);
    assert.ok(headerBox.h > 20, 'Cabeçalho com 4+ linhas deve expandir dinamicamente além de 20mm');
    assert.ok(info && info.headerBottomY === headerBox.y + headerBox.h);

    // 2) Competencias compactadas em intervalo (nao lista 13 meses soltos)
    const compLine = textCalls.find(t => String(t.txt).includes('Competência'));
    assert.ok(compLine, 'Deve exibir linha de Competência');
    assert.match(String(compLine.txt), /JAN.*DEZ\/2026.*JAN\/2027.*13 comp\./);

    // 3) Com mais de 2 filtros ativos, filtros vao para a 4a linha abaixo da linha de competencia
    const filterLine = textCalls.find(t => String(t.txt).includes('Filtro'));
    assert.ok(filterLine, 'Deve exibir linha separada de Filtros');
    assert.ok(filterLine.y > compLine.y, 'Filtros devem ficar abaixo da linha de Competência');
    assert.ok(!String(compLine.txt).includes('Filtro Ativo'), 'Linha 3 nao deve misturar >2 filtros');

    // 4) Nenhum texto escrito fora dos limites verticais ou horizontais do bloco azul
    const maxRight = headerBox.x + headerBox.w - 4;
    const maxBottom = headerBox.y + headerBox.h;
    textCalls.forEach(t => {
        const lines = Array.isArray(t.txt) ? t.txt : [String(t.txt)];
        lines.forEach(line => {
            const estWidth = line.length * (t.fontSize * 0.18);
            assert.ok(t.x + estWidth <= maxRight + 2, `Texto excedeu largura do cabeçalho: ${line}`);
        });
        assert.ok(t.y <= maxBottom - 1.5, `Texto excedeu altura do cabeçalho: y=${t.y}, max=${maxBottom}`);
    });
});

test('drawUnifiedHeader mantem 3 linhas com ate 2 filtros curtos e reposiciona filtro longo para 4a linha em pagina estreita', async () => {
    const runHeaderWith = async (filters, unitName, pageW) => {
        const roundedRects = [];
        const textCalls = [];
        let fontSize = 10;
        const mockDoc = {
            internal: { pageSize: { getWidth: () => pageW, getHeight: () => 297 } },
            setFillColor() {},
            setFont() {},
            setFontSize(sz) { fontSize = sz; },
            setTextColor() {},
            roundedRect(x, y, w, h) { roundedRects.push({ x, y, w, h }); },
            splitTextToSize(text, maxW) {
                const charW = fontSize * 0.18;
                const maxChars = Math.max(10, Math.floor(maxW / charW));
                const words = String(text).split(' ');
                const lines = [];
                let current = '';
                for (const w of words) {
                    const candidate = current ? `${current} ${w}` : w;
                    if (candidate.length <= maxChars) current = candidate;
                    else { if (current) lines.push(current); current = w; }
                }
                if (current) lines.push(current);
                return lines.length ? lines : [''];
            },
            text(txt, x, y) { textCalls.push({ txt, x, y, fontSize }); }
        };

        const freshCtx = {
            console,
            document: {
                getElementById(id) {
                    if (id === 'filterUnidade') return { options: [{ text: unitName }], selectedIndex: 0 };
                    return null;
                }
            },
            localStorage: { getItem: () => null },
            APP_STATE: { data: { municipio: 'BACABAL', uf: 'MA' }, filters },
            datasets: [{ municipio: 'BACABAL', uf: 'MA' }],
            getComputedStyle: () => ({ display: 'none' })
        };
        freshCtx.window = freshCtx;
        vm.createContext(freshCtx);
        vm.runInContext(exportSource + '\nthis.PDFExport = PDFExport;', freshCtx);

        await freshCtx.PDFExport.drawUnifiedHeader(
            mockDoc,
            { municipio: 'BACABAL', uf: 'MA', competencia: 'JAN/2026  FEV/2026  MAR/2026  ABR/2026' },
            'RELATÓRIO DE PROCEDIMENTOS',
            pageW,
            14
        );
        return { box: roundedRects[0], textCalls };
    };

    // Caso A: 1 filtro curto em paisagem (297mm) -> permanece em 3 linhas, altura 20mm
    const shortRes = await runHeaderWith(
        { ano: '2026', mes: 'all', unidade: 'all', cbo: 'all', procedimento: 'all', status: 'all' },
        '',
        297
    );
    assert.equal(shortRes.box.h, 20);
    assert.equal(shortRes.textCalls.length, 3);

    // Caso B: 1 filtro com nome longo em pagina retrato (210mm) -> reposiciona para 4a linha e expande
    const longRes = await runHeaderWith(
        { ano: 'all', mes: 'all', unidade: 'u_1', cbo: 'all', procedimento: 'all', status: 'all' },
        'HOSPITAL MUNICIPAL DE REFERENCIA MATERNO INFANTIL MARIA DO SOCORRO BRANDAO DE BACABAL',
        210
    );
    assert.ok(longRes.box.h > 20);
    const maxBottom = longRes.box.y + longRes.box.h;
    longRes.textCalls.forEach(t => {
        assert.ok(t.y <= maxBottom - 1.5);
    });
});
