const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FRONTEND_DIR = path.join(ROOT, 'code_sandbox_light_git_fe61910d_1781185357');
const ExcelJS = require(path.join(FRONTEND_DIR, 'vendor/exceljs.min.js'));

const EXPECTED_LINES = [
    'PREFEITURA MUNICIPAL DE BACABAL-MA',
    'SECRETARIA MUNICIPAL DE SAÚDE',
    'SUPERINTENDÊNCIA DE CONTROLE, AVALIAÇÃO, AUDITORIA E REGULAÇÃO - SCAAR',
    'CNPJ 07.186.334/0001-40'
];

function readFrontendJs(relPath) {
    return fs.readFileSync(path.join(FRONTEND_DIR, 'js', relPath), 'utf8');
}

function loadLogoBase64() {
    const logoPath = path.join(FRONTEND_DIR, 'js', 'nova-bacabal-logo.js');
    const code = fs.readFileSync(logoPath, 'utf8');
    const mod = { exports: {} };
    const ctx = { module: mod, exports: mod.exports };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    vm.runInNewContext(code, ctx);
    return ctx.NOVA_BACABAL_LOGO_BASE64;
}

function createSameRealmExcelJS() {
    // No Node vm, `Array` dentro do sandbox pertence a outro realm; o bundle ExcelJS usa `instanceof Array`.
    // Este proxy mantém o ExcelJS 100% real, apenas convertendo arrays cross-realm para Array do realm do ExcelJS.
    return {
        Workbook: class RealmSafeWorkbook extends ExcelJS.Workbook {
            addWorksheet(...args) {
                const ws = super.addWorksheet(...args);
                const origAddRow = ws.addRow.bind(ws);
                ws.addRow = (values, styleOption) => {
                    const safeValues = (values && typeof values === 'object' && typeof values.length === 'number' && !Array.isArray(values))
                        ? values
                        : (Array.isArray(values) ? Array.from(values) : values);
                    return origAddRow(safeValues, styleOption);
                };
                return ws;
            }
        }
    };
}

function createBrowserSandbox(extra = {}) {
    const downloads = [];
    const blobPayloads = [];
    const elements = new Map();
    const makeEl = (tag) => {
        const el = {
            tagName: String(tag || 'div').toUpperCase(),
            id: '',
            className: '',
            innerHTML: '',
            href: '',
            download: '',
            style: {},
            classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
            setAttribute() {},
            appendChild(child) {
                if (child && child.id) elements.set(child.id, child);
            },
            remove() {},
            click() {
                if (this.tagName === 'A') {
                    downloads.push({ download: this.download, buffer: blobPayloads[blobPayloads.length - 1] });
                }
            }
        };
        return el;
    };
    const sandbox = {
        console,
        Buffer,
        Uint8Array,
        Date,
        Math,
        JSON,
        Number,
        String,
        Array,
        Object,
        Map,
        Set,
        RegExp,
        Error,
        Promise,
        setTimeout: (fn) => { fn(); return 1; },
        clearTimeout() {},
        ExcelJS: createSameRealmExcelJS(),
        NOVA_BACABAL_LOGO_BASE64: loadLogoBase64(),
        Blob: class MockBlob {
            constructor(parts, opts) {
                this.parts = parts;
                this.type = opts && opts.type;
                blobPayloads.push(parts[0]);
            }
        },
        URL: {
            createObjectURL: () => 'blob:mock-xlsx',
            revokeObjectURL() {}
        },
        document: {
            body: {
                appendChild(child) {
                    if (child && child.id) elements.set(child.id, child);
                    if (child && String(child.innerHTML || '').includes('malhaFinaResultadosContent')) {
                        elements.set('malhaFinaResultadosContent', makeEl('div'));
                    }
                    if (child && String(child.innerHTML || '').includes('penteFinoResultadosContent')) {
                        elements.set('penteFinoResultadosContent', makeEl('div'));
                    }
                },
                removeChild() {}
            },
            getElementById: (id) => elements.get(id) || null,
            querySelectorAll: () => [],
            createElement: makeEl
        },
        showLoading() {},
        hideLoading() {},
        showToast() {},
        alert() {},
        ...extra
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    return { sandbox, downloads };
}

async function assertWorkbookHasStandardHeader(buffer, expectedSheetNames) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(buffer));
    const names = wb.worksheets.map(w => w.name);
    for (const expected of expectedSheetNames) {
        assert.ok(names.includes(expected), `Aba esperada não encontrada: ${expected} (encontradas: ${names.join(', ')})`);
    }
    for (const ws of wb.worksheets) {
        assert.equal(ws.getCell('B1').value, EXPECTED_LINES[0], `[${ws.name}] B1 deve ser PREFEITURA`);
        assert.equal(ws.getCell('B2').value, EXPECTED_LINES[1], `[${ws.name}] B2 deve ser SECRETARIA`);
        assert.equal(ws.getCell('B3').value, EXPECTED_LINES[2], `[${ws.name}] B3 deve ser SCAAR`);
        assert.equal(ws.getCell('B4').value, EXPECTED_LINES[3], `[${ws.name}] B4 deve ser CNPJ`);
        assert.equal(ws.getCell('A1').value ?? null, null, `[${ws.name}] A1 deve ficar livre para a logo`);
        assert.ok((ws.getColumn(1).width || 0) >= 24, `[${ws.name}] Coluna A deve ter largura >= 24 para a logo`);
        for (let r = 1; r <= 4; r++) {
            const cell = ws.getCell(r, 2);
            assert.equal(cell.alignment && cell.alignment.horizontal, 'center', `[${ws.name}] Linha ${r} deve estar centralizada`);
            assert.equal(cell.alignment && cell.alignment.vertical, 'middle', `[${ws.name}] Linha ${r} deve estar alinhada verticalmente`);
            assert.ok(cell.isMerged, `[${ws.name}] Linha ${r} deve estar mesclada a partir da coluna B`);
        }
        assert.ok(ws.getImages().length >= 1, `[${ws.name}] Deve conter a imagem da logo Nova Bacabal`);
    }
    return wb;
}

test('ArgosExcelHeader insere logo Nova Bacabal e 4 textos ordenados com round-trip real em ExcelJS', async () => {
    const headerSrc = readFrontendJs('excel-header.js');
    const { sandbox } = createBrowserSandbox();
    vm.createContext(sandbox);
    vm.runInContext(headerSrc, sandbox);

    const ArgosExcelHeader = sandbox.ArgosExcelHeader;
    assert.ok(ArgosExcelHeader, 'ArgosExcelHeader deve existir no contexto');
    assert.deepEqual(Array.from(ArgosExcelHeader.INSTITUTIONAL_LINES), EXPECTED_LINES);

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Teste');
    ws.getColumn(1).width = 10;

    const info = ArgosExcelHeader.applyHeader(ws, wb, {
        colCount: 3,
        reportTitle: 'Relatório de Teste',
        subtitle: 'Competência: 08/2026'
    });

    assert.equal(info.headerRowCount, 6);
    assert.equal(info.tableStartRow, 7);

    // Mesmo com colCount=3, cabeçalho deve mesclar até coluna G (7) para manter proporção visual
    assert.equal(ws.getCell('G1').master.address, 'B1');
    assert.equal(ws.getCell('G4').master.address, 'B4');
    assert.match(String(ws.getCell('A5').value || ''), /Relatório de Teste/);

    const buf = await wb.xlsx.writeBuffer();
    await assertWorkbookHasStandardHeader(buf, ['Teste']);
});

test('ExcelExport (js/export.js) gera todas as abas .xlsx com cabecalho padrao Nova Bacabal', async () => {
    const headerSrc = readFrontendJs('excel-header.js');
    const exportSrc = readFrontendJs('export.js');
    const dataset = {
        municipio: 'Bacabal',
        uf: 'MA',
        competencia: '08/2026',
        ano: '2026',
        resumo: {
            qtdApresentada: 100,
            qtdAprovada: 95,
            qtdGlosada: 5,
            pctAprovacaoQtd: 95,
            pctGlosaQtd: 5,
            valApresentado: 1000,
            valAprovado: 950,
            valGlosado: 50,
            totalUnidades: 1
        },
        faturamentoMensal: [
            { nomeMes: '08/2026', competencia: '08/2026', qtdApresentada: 100, qtdAprovada: 95, qtdGlosada: 5, valApresentado: 1000, valAprovado: 950, valGlosado: 50, pctAprovado: 95 }
        ],
        unidades: [
            { cnes: '2452103', nome: 'HOSPITAL MUNICIPAL', tipo: 'HOSPITAL', qtdApresentada: 100, qtdAprovada: 95, qtdGlosada: 5, valApresentado: 1000, valAprovado: 950, valGlosado: 50, pctDoTotal: 100, pctAprovacaoQtd: 95, pctAprovacaoVal: 95 }
        ],
        procedimentos: [
            { codigo: '0301010072', descricao: 'CONSULTA MEDICA', qtdAprovada: 95, valAprovado: 950, valUnitario: 10 }
        ],
        cbos: [
            { codigo: '225125', descricao: 'MEDICO CLINICO', qtdAprovada: 95, valAprovado: 950 }
        ]
    };

    const { sandbox, downloads } = createBrowserSandbox({
        APP_STATE: { data: dataset, filters: {} },
        datasets: [dataset],
        getReportFilteredData: () => dataset,
        classificarStatus: () => ({ status: 'BOA' }),
        gerarAlertasAuditoria: () => [{ severidade: 'ALERTA', tipo: 'GLOSA', unidade: 'HOSPITAL MUNICIPAL', descricao: 'Teste', valor: 50 }],
        fmt: { data: () => '04/12/2026' }
    });
    vm.createContext(sandbox);
    vm.runInContext(headerSrc, sandbox);
    vm.runInContext(exportSrc, sandbox);

    const excelExportObj = sandbox.ExcelExport || vm.runInContext('typeof ExcelExport !== "undefined" ? ExcelExport : null', sandbox);
    await excelExportObj.export();
    assert.equal(downloads.length, 1);
    assert.match(downloads[0].download, /\.xlsx$/);
    const wb = await assertWorkbookHasStandardHeader(downloads[0].buffer, [
        'Resumo', 'Faturamento Mensal', 'Unidades', 'Eficiência',
        'Procedimentos', 'CBO', 'Glosas', 'Auditoria', 'Regulação'
    ]);
    const resumo = wb.getWorksheet('Resumo');
    const allResumoText = JSON.stringify(resumo.getSheetValues());
    assert.match(allResumoText, /Procedimentos Apresentados/);
});

test('CnesModule.exportarXls gera as 3 abas .xlsx com cabecalho padrao Nova Bacabal', async () => {
    const headerSrc = readFrontendJs('excel-header.js');
    const cnesSrc = readFrontendJs('cnes-module.js');
    const est = {
        cnes: '2452103',
        nomeFantasia: 'HOSPITAL MUNICIPAL',
        razaoSocial: 'PREFEITURA MUNICIPAL DE BACABAL',
        tipoUnidade: 'HOSPITAL GERAL',
        tipoGestao: 'MUNICIPAL',
        profissionais: [
            {
                cnes: '2452103',
                unidadeNome: 'HOSPITAL MUNICIPAL',
                nome: 'MARIA SILVA',
                cns: '700000000000001',
                cbo: '225125',
                ocupacao: 'MEDICO CLINICO',
                chAmb: 40,
                chHosp: 30,
                chOutros: 0,
                chTotal: 70,
                atendimentoSus: 'SIM',
                tipoVinculo: 'ESTATUTARIO',
                subtipo: 'SERVIDOR PUBLICO',
                situacao: 'ATIVO'
            }
        ]
    };
    const { sandbox, downloads } = createBrowserSandbox({
        MUNICIPIOS_BR: { MA: ['BACABAL'] },
        fetch: async () => ({
            ok: true,
            status: 200,
            json: async () => ({
                source_type: 'published_snapshot',
                codigoIbge: '210120',
                competencia: '202608',
                competenciaPadrao: '202608',
                competencias: [{ codigo: '202608', label: '08/2026' }],
                estabelecimentos: [est]
            })
        })
    });
    sandbox.localStorage = { getItem: () => null, setItem() {} };
    sandbox.sessionStorage = { getItem: () => null, setItem() {} };

    vm.createContext(sandbox);
    vm.runInContext(headerSrc, sandbox);
    vm.runInContext(cnesSrc, sandbox);

    await sandbox.CnesModule.carregarDados();
    await sandbox.CnesModule.exportarXls();
    assert.equal(downloads.length, 1);
    assert.match(downloads[0].download, /^CNES_Profissionais_.*\.xlsx$/);
    const wb = await assertWorkbookHasStandardHeader(downloads[0].buffer, [
        'Colaboradores & Vínculos', 'Estabelecimentos', 'Auditoria Portaria 134'
    ]);
    const ws1 = wb.getWorksheet('Colaboradores & Vínculos');
    assert.match(JSON.stringify(ws1.getSheetValues()), /MARIA SILVA/);
});

test('MalhaFinaEngine.exportarExcel e PenteFinoEngine.exportarExcel geram .xlsx com cabecalho padrao Nova Bacabal', async () => {
    const headerSrc = readFrontendJs('excel-header.js');
    const malhaSrc = readFrontendJs('malha-fina-engine.js');
    const penteSrc = readFrontendJs('pente-fino-engine.js');

    const mockAuditCore = {
        parse: () => ({
            records: [{ competencia: '202608', cnes: '2452103', cns: '700000000000001', procedimento: '0301010072', linha: 2, valorSa: 10 }],
            competencias: ['202608']
        }),
        competencia: c => c,
        audit: () => ({
            status: 'CONFORME',
            arquivo: 'BPA_082026.TXT',
            totalLinhas: 1,
            competencias: ['202608'],
            naoConformidades: 0,
            naoVerificados: 0,
            alertas: 0,
            registrosConformes: 1,
            registrosValorizados: 1,
            valorReferenciaSa: 10,
            valorNaoConformeSa: 0,
            registrosSemValor: 0,
            checks: {},
            findings: [{ linha: 2, competencia: '202608', status: 'CONFORME', regra: 'CNES', cnes: '2452103', cns: '700000000000001', procedimento: '0301010072', valorSa: 10, mensagem: 'OK', esperado: 'A', encontrado: 'A' }],
            geradoEm: new Date().toISOString()
        })
    };

    // Malha Fina
    {
        const { sandbox, downloads } = createBrowserSandbox({
            BpaAuditCore: mockAuditCore,
            fetch: async (url) => ({
                ok: true,
                status: 200,
                text: async () => url.includes('manifest') ? JSON.stringify({ cnes: {}, sigtap: {} }) : JSON.stringify({})
            })
        });
        vm.createContext(sandbox);
        vm.runInContext(headerSrc, sandbox);
        vm.runInContext(malhaSrc, sandbox);
        await sandbox.MalhaFinaEngine.executar({ nomeArquivo: 'BPA_TEST.TXT', conteudo: '01#BPA#' });
        await sandbox.MalhaFinaEngine.exportarExcel();
        assert.equal(downloads.length, 1);
        assert.match(downloads[0].download, /^Diagnostico_BPA_.*\.xlsx$/);
        const wbMf = await assertWorkbookHasStandardHeader(downloads[0].buffer, ['Diagnostico', 'Bases']);
        assert.match(JSON.stringify(wbMf.getWorksheet('Diagnostico').getSheetValues()), /0301010072/);
    }

    // Pente Fino
    {
        const { sandbox, downloads } = createBrowserSandbox({
            BpaAuditCore: mockAuditCore,
            fetch: async (url) => ({
                ok: true,
                status: 200,
                text: async () => url.includes('manifest') ? JSON.stringify({ cnes: {}, sigtap: {} }) : JSON.stringify({})
            })
        });
        vm.createContext(sandbox);
        vm.runInContext(headerSrc, sandbox);
        vm.runInContext(penteSrc, sandbox);
        await sandbox.PenteFinoEngine.executar({ nomeArquivo: 'BPA_TEST.TXT', conteudo: '01#BPA#' });
        await sandbox.PenteFinoEngine.exportarExcel();
        assert.equal(downloads.length, 1);
        assert.match(downloads[0].download, /^Pente_Fino_BPA_.*\.xlsx$/);
        const wbPf = await assertWorkbookHasStandardHeader(downloads[0].buffer, ['Diagnostico_Pente_Fino', 'Bases']);
        assert.match(JSON.stringify(wbPf.getWorksheet('Diagnostico_Pente_Fino').getSheetValues()), /700\*{9}001/);
    }
});

test('ComparativosModule.exportExcel gera as 5 abas .xlsx reais com cabecalho padrao Nova Bacabal', async () => {
    const headerSrc = readFrontendJs('excel-header.js');
    const engineSrc = readFrontendJs('comparativos-engine.js');
    const compSrc = readFrontendJs('comparativos-module.js');
    const { sandbox, downloads } = createBrowserSandbox({
        localStorage: { getItem: () => null, setItem() {} },
        sessionStorage: { getItem: () => null, setItem() {} },
        APP_STATE: {
            data: {
                municipio: 'Bacabal',
                uf: 'MA',
                competencia: '07/2026, 08/2026',
                linhas: [
                    { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '0301010072', cbo: '225125', mes: '07', cmp: '07/2026', qtdApresentada: 10, qtdAprovada: 10, qtdGlosada: 0, valApresentado: 100, valAprovado: 100, valGlosado: 0 },
                    { uId: 'u_1', uCnes: '100', uNome: 'HOSPITAL MUNICIPAL', proc: '0301010072', cbo: '225125', mes: '08', cmp: '08/2026', qtdApresentada: 20, qtdAprovada: 20, qtdGlosada: 0, valApresentado: 200, valAprovado: 200, valGlosado: 0 }
                ]
            }
        },
        getSigtapProcedimento: () => ({ nome: 'CONSULTA MEDICA' }),
        getCboDescricao: () => 'MEDICO CLINICO'
    });
    vm.createContext(sandbox);
    vm.runInContext(headerSrc, sandbox);
    vm.runInContext(engineSrc, sandbox);
    vm.runInContext(compSrc, sandbox);

    sandbox.ComparativosModule.init();
    sandbox.ComparativosModule.render(sandbox.APP_STATE.data);
    await sandbox.ComparativosModule.exportExcel();

    assert.equal(downloads.length, 1);
    assert.match(downloads[0].download, /^ARGOS_COMPARATIVO_.*\.xlsx$/);
    const wb = await assertWorkbookHasStandardHeader(downloads[0].buffer, [
        'Resumo_Executivo',
        'Variacao_Temporal_Ativa',
        'Comparativo_Unidades',
        'Matriz_Unidade_Subgrupo',
        'Comparativo_Temporal'
    ]);
    const wsResumo = wb.getWorksheet('Resumo_Executivo');
    assert.match(JSON.stringify(wsResumo.getSheetValues()), /HOSPITAL MUNICIPAL|Município \/ UF/);
});
