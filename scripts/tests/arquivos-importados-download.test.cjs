const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

const parserSource = fs.readFileSync(
    path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/parser.js'),
    'utf8'
);
const appSource = fs.readFileSync(
    path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/app.js'),
    'utf8'
);

function createMockElement(id = '') {
    return {
        id,
        innerHTML: '',
        textContent: '',
        value: '',
        href: '',
        download: '',
        style: {},
        classList: {
            add() {},
            remove() {},
            toggle() {},
            contains() { return false; }
        },
        addEventListener() {},
        removeEventListener() {},
        hasAttribute() { return false; },
        setAttribute() {},
        appendChild() {},
        remove() {},
        click() {},
        cloneNode() { return createMockElement(id); },
        parentNode: { replaceChild() {} }
    };
}

function setupApp(options = {}) {
    const elements = new Map();
    const getOrCreate = (id) => {
        if (!elements.has(id)) elements.set(id, createMockElement(id));
        return elements.get(id);
    };

    const dbStore = new Map(Object.entries(options.initialDb || {}));
    const localMap = new Map(Object.entries(options.localStorage || {}));
    const sessionMap = new Map(Object.entries(options.sessionStorage || {}));
    const makeStorage = (m) => ({
        getItem: (k) => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => m.set(k, String(v)),
        removeItem: (k) => m.delete(k)
    });

    const downloads = [];
    const toasts = [];
    const savedCloud = [];

    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout: (fn) => {
            if (options.runTimeouts) fn();
            return 1;
        },
        clearTimeout() {},
        alert() {},
        confirm: () => true,
        localStorage: makeStorage(localMap),
        sessionStorage: makeStorage(sessionMap),
        Blob: class MockBlob {
            constructor(parts, opts) {
                this.parts = parts;
                this.type = opts && opts.type;
                this.text = parts.join('');
            }
        },
        URL: {
            createObjectURL(blob) {
                const url = 'blob:mock/' + downloads.length;
                downloads.push({ url, blob });
                return url;
            },
            revokeObjectURL() {}
        },
        AppDB: {
            async getItem(k) { return dbStore.get(k); },
            async setItem(k, v) { dbStore.set(k, v); },
            async removeItem(k) { dbStore.delete(k); }
        },
        SupabaseConfig: {
            isConnected: () => Boolean(options.supabaseConnected)
        },
        SupabaseService: {
            async listarResumoBasesNuvem() { return options.cloudBases || [{ nome: 'BACABAL', uf: 'MA', competencias: [] }]; },
            async saveProducaoSia(municipioId, competencia, fileName, dadosJson, importadoPor) {
                savedCloud.push({ municipioId, competencia, fileName, dadosJson, importadoPor });
            },
            async loadLogoPorMunicipio() { return null; },
            async logAction() { return true; }
        },
        MunicipioContext: {
            temAcessoMulti: () => true,
            getAtivo: () => options.municipioAtivo || { id: 'mun-1', nome: 'BACABAL', uf: 'MA' },
            setAtivo() {},
            async registrarOuObterMunicipio() { return 'mun-1'; }
        },
        PortariaModule: {
            async loadPortariaForMunicipio() {}
        },
        CryptoUtils: {
            sanitizeData() {}
        },
        document: {
            addEventListener() {},
            getElementById: (id) => getOrCreate(id),
            querySelector: () => null,
            querySelectorAll: () => [],
            createElement: (tag) => {
                const el = createMockElement(tag);
                if (tag === 'a') {
                    el.click = () => {
                        const match = downloads.find(d => d.url === el.href);
                        if (match) {
                            match.fileName = el.download;
                            match.clicked = true;
                        }
                    };
                }
                return el;
            },
            body: { appendChild() {} }
        },
        window: {}
    };

    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(parserSource + '\nthis.Parser = Parser;', ctx);
    vm.runInContext(appSource, ctx);

    // Override UI helpers that require full DOM
    ctx.showLoading = () => {};
    ctx.hideLoading = () => {};
    ctx.showToast = (msg, type) => toasts.push({ msg, type });
    ctx.showModal = () => {};
    ctx.hideModal = () => {};
    ctx.updateLogoPreview = () => {};
    ctx.renderPainelBasesNuvem = async () => {};
    ctx.loadData = () => {};

    return { ctx, dbStore, downloads, toasts, savedCloud, getEl: getOrCreate };
}

const SAMPLE_SIA_TXT = [
    '03/06/2026                                                                      PAG: 0001',
    'BACABAL MA                    SISTEMA DE INFORMACOES AMBULATORIAIS',
    '03/06/2026             SINTESE DA PRODUCAO - ABR/2026                 12:23:42',
    'UNIDADE  : 2387412 - HOSPITAL MARIA DO SOCORRO',
    '04/2026 001 01 030101007-2 225125       10      100,00      10      100,00 APROVADO TOTALMENTE',
    '04/2026 002 01 020201012-0 223405        5       50,00       3       30,00 GLOSA PARCIAL'
].join('\n');

test('processContent persiste conteudoOriginal no dataset e no payload da nuvem', async () => {
    const { ctx, dbStore, savedCloud } = setupApp({
        supabaseConnected: true,
        runTimeouts: true
    });
    ctx.datasets = [];

    ctx.processContent(SAMPLE_SIA_TXT, 'RSINTESE ABRIL 2026.txt');

    // Aguardar microtasks da promise interna do setTimeout
    await new Promise(r => setTimeout(r, 20));

    assert.equal(ctx.datasets.length, 1);
    assert.equal(ctx.datasets[0].conteudoOriginal, SAMPLE_SIA_TXT);
    assert.equal(dbStore.get('datasets')[0].conteudoOriginal, SAMPLE_SIA_TXT);
    assert.equal(savedCloud.length, 1);
    assert.equal(savedCloud[0].dadosJson.conteudoOriginal, SAMPLE_SIA_TXT);
});

test('downloadImportedFile baixa o conteudoOriginal exato com o nome original do arquivo', async () => {
    const { ctx, downloads, toasts } = setupApp();
    const parsed = ctx.Parser.parseTXT(SAMPLE_SIA_TXT);
    parsed.conteudoOriginal = SAMPLE_SIA_TXT;
    ctx.datasets = [parsed];

    assert.equal(typeof ctx.downloadImportedFile, 'function');
    const ok = await ctx.downloadImportedFile('ABR/2026', 'RSINTESE ABRIL 2026.txt');

    assert.equal(ok, true);
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].clicked, true);
    assert.equal(downloads[0].fileName, 'RSINTESE ABRIL 2026.txt');
    assert.equal(downloads[0].blob.text, SAMPLE_SIA_TXT);
    assert.ok(toasts.some(t => t.msg.includes('RSINTESE ABRIL 2026.txt')));
});

test('downloadImportedFile reconstroi arquivo TXT valido para envio legado sem conteudoOriginal', async () => {
    const { ctx, downloads, toasts } = setupApp();
    const legacyParsed = ctx.Parser.parseTXT(SAMPLE_SIA_TXT);
    // Simula arquivo legado salvo antes da feature (sem conteudoOriginal)
    delete legacyParsed.conteudoOriginal;
    ctx.datasets = [legacyParsed];

    assert.equal(typeof ctx.downloadImportedFile, 'function');
    const ok = await ctx.downloadImportedFile('ABR/2026', 'RSINTESE ABRIL 2026.txt');

    assert.equal(ok, true);
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].clicked, true);
    assert.equal(downloads[0].fileName, 'RSINTESE ABRIL 2026.txt');

    // O arquivo reconstruido deve ser re-interpretavel pelo Parser.parseTXT preservando os totais
    const reparsed = ctx.Parser.parseTXT(downloads[0].blob.text);
    assert.ok(reparsed);
    assert.equal(reparsed.municipio, 'BACABAL');
    assert.equal(reparsed.uf, 'MA');
    assert.equal(reparsed.competencia, 'ABR/2026');
    assert.equal(reparsed.unidades.length, 1);
    assert.equal(reparsed.resumo.qtdApresentada, 15);
    assert.equal(reparsed.resumo.qtdAprovada, 13);
    assert.equal(reparsed.resumo.valAprovado, 130);
    assert.ok(toasts.some(t => /reconstru/i.test(t.msg)));
});

test('buildSiaFileContentForDownload gera CSV valido para dataset legado sem linhas (unidades only)', () => {
    const { ctx } = setupApp();
    assert.equal(typeof ctx.buildSiaFileContentForDownload, 'function');

    const built = ctx.buildSiaFileContentForDownload({
        municipio: 'BACABAL',
        uf: 'MA',
        competencia: 'MAI/2026',
        unidades: [
            {
                cnes: '2387412',
                nome: 'HOSPITAL MARIA DO SOCORRO',
                qtdApresentada: 10,
                qtdAprovada: 9,
                qtdGlosada: 1,
                valApresentado: 100,
                valAprovado: 90,
                valGlosado: 10,
                pctAprovacaoVal: 90
            }
        ],
        linhas: []
    }, 'ARQUIVO.CSV');

    assert.ok(built);
    assert.equal(built.isReconstructed, true);
    const reparsed = ctx.Parser.parseTXT(built.content);
    assert.ok(reparsed);
    assert.equal(reparsed.unidades.length, 1);
    assert.equal(reparsed.resumo.qtdAprovada, 9);
    assert.equal(reparsed.resumo.valAprovado, 90);
});

test('renderArquivosManager exibe botao de download inclusive para perfil VISITANTE', async () => {
    const { ctx, getEl } = setupApp({
        initialDb: {
            imported_files: [
                {
                    id: 'sia_cloud_1',
                    fileName: 'RSINTESE ABRIL 2026.txt',
                    importDate: '22/06/2026',
                    type: 'SIA/SUS',
                    competencia: 'ABR/2026'
                }
            ]
        },
        sessionStorage: {
            argos_user: JSON.stringify({ username: 'visitante', role: 'VISITANTE' })
        }
    });
    const parsed = ctx.Parser.parseTXT(SAMPLE_SIA_TXT);
    ctx.datasets = [parsed];

    await ctx.renderArquivosManager();

    const html = getEl('tbodyHistoricoArquivos').innerHTML;
    assert.ok(html.includes('btn-download-file'), 'Deve renderizar .btn-download-file');
    assert.ok(html.includes('downloadImportedFile'), 'Deve chamar downloadImportedFile');
    assert.ok(!html.includes('btn-delete-file'), 'Nao deve renderizar .btn-delete-file para VISITANTE');
});

test('renderArquivosManager ordena linhas cronologicamente por competencia (JAN..DEZ e virada de ano)', async () => {
    const competencias = ['ABR/2026', 'JAN/2027', 'DEZ/2026', 'FEV/2026', 'JAN/2026', 'OUT/2026'];
    const { ctx, getEl } = setupApp({
        initialDb: {
            imported_files: competencias.map((c, idx) => ({
                id: 'sia_' + idx,
                fileName: `ARQ_${c.replace('/', '_')}.txt`,
                importDate: '01/12/2026',
                type: 'SIA/SUS',
                competencia: c
            }))
        }
    });
    ctx.datasets = competencias.map(c => ({
        competencia: c,
        resumo: { qtdAprovada: 10, valAprovado: 100 }
    }));

    await ctx.renderArquivosManager();

    const html = getEl('tbodyHistoricoArquivos').innerHTML;
    const order = [...html.matchAll(/<td><strong>ARQ_([A-Z]{3}_\d{4})\.txt<\/strong><\/td>/g)].map(m => m[1].replace('_', '/'));
    assert.deepEqual(order, ['JAN/2026', 'FEV/2026', 'ABR/2026', 'OUT/2026', 'DEZ/2026', 'JAN/2027']);
});

test('buildAggregatedData ordena competencia do cabecalho cronologicamente (JAN..DEZ e virada de ano)', () => {
    const { ctx } = setupApp();
    const makeDs = (competencia) => ({
        municipio: 'BACABAL',
        uf: 'MA',
        sistema: 'SIA/SUS',
        competencia,
        ano: competencia.split('/')[1],
        faturamentoMensal: [],
        unidades: [],
        procedimentos: [],
        cbos: []
    });

    const agg = ctx.buildAggregatedData([
        makeDs('ABR/2026'),
        makeDs('JAN/2027'),
        makeDs('AGO/2026'),
        makeDs('FEV/2026'),
        makeDs('JAN/2026'),
        makeDs('DEZ/2026')
    ]);

    assert.equal(agg.competencia, 'JAN/2026, FEV/2026, ABR/2026, AGO/2026, DEZ/2026, JAN/2027');
});

test('getReportFilteredData e aggregateLinhas ordenam competencias cronologicamente', () => {
    const { ctx, getEl } = setupApp();
    getEl('reportAno').value = 'all';
    getEl('reportMes').value = 'all';
    getEl('reportUnidade').value = 'all';

    const makeDs = (competencia, cmpNum) => ({
        municipio: 'BACABAL',
        uf: 'MA',
        competencia,
        ano: competencia.split('/')[1],
        linhas: [{
            uId: 'u_1', uCnes: '2387412', uNome: 'HOSPITAL',
            proc: '030101007-2', cbo: '225125',
            mes: cmpNum.split('/')[0], cmp: cmpNum,
            qtdApresentada: 1, qtdAprovada: 1, qtdGlosada: 0,
            valApresentado: 10, valAprovado: 10, valGlosado: 0
        }]
    });

    ctx.APP_STATE = { data: { municipio: 'BACABAL' } };
    ctx.datasets = [
        makeDs('ABR/2026', '04/2026'),
        makeDs('JAN/2027', '01/2027'),
        makeDs('JAN/2026', '01/2026'),
        makeDs('FEV/2026', '02/2026')
    ];

    const filtered = ctx.getReportFilteredData();
    assert.equal(filtered.competencia, 'JAN/2026, FEV/2026, ABR/2026, JAN/2027');
    assert.deepEqual(
        Array.from(filtered.faturamentoMensal.map(m => m.competencia)),
        ['01/2026', '02/2026', '04/2026', '01/2027']
    );
});
