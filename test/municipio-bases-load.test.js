const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS_DIR = path.resolve(__dirname, '../code_sandbox_light_git_fe61910d_1781185357/js');

function createStorage(seed = {}) {
    const map = new Map(Object.entries(seed));
    return {
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); },
        removeItem(k) { map.delete(k); },
        clear() { map.clear(); }
    };
}

function createSupabaseServiceContext(mockClient) {
    const sandbox = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout,
        clearTimeout,
        Promise,
        JSON,
        Date,
        Array,
        Object,
        String,
        Number,
        Map,
        Set,
        Error,
        window: {},
        SupabaseConfig: {
            isConnected: () => true,
            getClient: () => mockClient,
            getUrl: () => 'https://example.supabase.co',
            getAnonKey: () => 'anon-key'
        }
    };
    sandbox.window = sandbox;
    const code = fs.readFileSync(path.join(JS_DIR, 'supabase-service.js'), 'utf8');
    vm.runInNewContext(code, sandbox, { filename: 'supabase-service.js' });
    return sandbox;
}

test('loadProducaoSia carrega competências em lotes/sequencial via REST com retry e sem usar RPC monolítica', async () => {
    const calls = { rpc: [], fromQueries: [] };
    let failOnceRow2 = true;

    const rowsById = {
        'r1': { id: 'r1', municipio_id: 'mun-bacabal', competencia: 'JAN/2026', nome_arquivo: 'jan.txt', importado_em: '2026-02-01T10:00:00Z', dados_json: { municipio: 'BACABAL', uf: 'MA', competencia: 'JAN/2026', linhas: [] } },
        'r2': { id: 'r2', municipio_id: 'mun-bacabal', competencia: 'FEV/2026', nome_arquivo: 'fev.txt', importado_em: '2026-03-01T10:00:00Z', dados_json: { municipio: 'BACABAL', uf: 'MA', competencia: 'FEV/2026', linhas: [] } }
    };

    const mockClient = {
        async rpc(name, params) {
            calls.rpc.push({ name, params });
            throw new Error('RPC monolítica não deveria ser chamada quando REST por competência funciona');
        },
        from(table) {
            const state = { table, selectCols: '', filters: {} };
            const builder = {
                select(cols) { state.selectCols = cols; return builder; },
                eq(col, val) { state.filters[col] = val; return builder; },
                order() { return builder; },
                async maybeSingle() {
                    calls.fromQueries.push({ ...state, filters: { ...state.filters } });
                    const rowId = state.filters.id;
                    if (rowId === 'r2' && failOnceRow2) {
                        failOnceRow2 = false;
                        return { data: null, error: { message: '520 Web server returned an unknown error', status: 520 } };
                    }
                    return { data: rowsById[rowId] || null, error: null };
                },
                then(resolve, reject) {
                    calls.fromQueries.push({ ...state, filters: { ...state.filters } });
                    if (state.filters.municipio_id === 'mun-bacabal' && !state.selectCols.includes('dados_json')) {
                        const meta = Object.values(rowsById).map(({ dados_json, ...rest }) => rest);
                        return Promise.resolve({ data: meta, error: null }).then(resolve, reject);
                    }
                    if (state.filters.id) {
                        const rowId = state.filters.id;
                        if (rowId === 'r2' && failOnceRow2) {
                            failOnceRow2 = false;
                            return Promise.resolve({ data: null, error: { message: '520 Web server returned an unknown error', status: 520 } }).then(resolve, reject);
                        }
                        return Promise.resolve({ data: rowsById[rowId] ? [rowsById[rowId]] : [], error: null }).then(resolve, reject);
                    }
                    return Promise.resolve({ data: [], error: null }).then(resolve, reject);
                }
            };
            return builder;
        }
    };

    const ctx = createSupabaseServiceContext(mockClient);
    const progressEvents = [];
    const result = await ctx.SupabaseService.loadProducaoSia('mun-bacabal', {
        retryDelayMs: 5,
        onProgress: (info) => progressEvents.push(info)
    });

    assert.equal(calls.rpc.length, 0, 'Não deve acionar RPC monolítica de 40MB quando REST por competência funciona');
    assert.equal(result.length, 2, 'Deve retornar todas as competências após retry da falha transitória');
    assert.equal(result[0].competencia, 'JAN/2026');
    assert.equal(result[1].competencia, 'FEV/2026');
    assert.ok(progressEvents.length >= 2, 'Deve reportar progresso por competência');
});

test('loadProducaoSia propaga erro em falha persistente em vez de retornar array vazio silencioso', async () => {
    const mockClient = {
        async rpc() {
            return { data: null, error: { message: 'HTTP 520 timeout' } };
        },
        from() {
            const builder = {
                select() { return builder; },
                eq() { return builder; },
                order() { return builder; },
                then(resolve, reject) {
                    return Promise.resolve({ data: null, error: { message: 'HTTP 521 server down' } }).then(resolve, reject);
                }
            };
            return builder;
        }
    };

    const ctx = createSupabaseServiceContext(mockClient);
    await assert.rejects(
        () => ctx.SupabaseService.loadProducaoSia('mun-bacabal', { retryDelayMs: 5 }),
        /520|521|Falha|Erro/i,
        'Erro de rede/servidor não deve ser engolido como lista vazia'
    );
});

test('MunicipioContext.carregarMunicipio deduplica cliques repetidos no mesmo município', async () => {
    let loadCalls = 0;
    let resolveLoad;
    const loadPromise = new Promise(r => { resolveLoad = r; });

    const dbStore = new Map();
    const localStorage = createStorage();
    const sessionStorage = createStorage({
        argos_user: JSON.stringify({ username: 'airton', role: 'ADM' })
    });

    const sandbox = {
        console: { log() {}, warn() {}, error() {} },
        setTimeout,
        clearTimeout,
        Promise,
        JSON,
        Date,
        Array,
        Object,
        String,
        Number,
        Map,
        Set,
        Error,
        localStorage,
        sessionStorage,
        document: {
            body: { classList: { contains: (c) => c === 'logged-in' } },
            getElementById: () => null,
            querySelectorAll: () => []
        },
        SupabaseConfig: { isConnected: () => true },
        SupabaseService: {
            async loadProducaoSia(id) {
                loadCalls++;
                return await loadPromise;
            },
            async loadLogoPorMunicipio() { return null; },
            async listarMunicipios() { return []; },
            async loadLogoHistory() { return []; },
            isValidLogoDataUrl: () => false,
            normalizeMunicipio: (s) => String(s || '').toUpperCase().trim()
        },
        AppDB: {
            async getItem(k) { return dbStore.get(k); },
            async setItem(k, v) { dbStore.set(k, v); }
        },
        PortariaModule: { async loadPortariaForMunicipio() {} },
        buildAggregatedData: (ds) => ({ municipio: ds[0]?.municipio || 'BACABAL', uf: ds[0]?.uf || 'MA' }),
        loadData: () => {},
        showLoading: () => {},
        hideLoading: () => {},
        showToast: () => {},
        renderArquivosManager: async () => {},
        window: {}
    };
    sandbox.window = sandbox;

    const code = fs.readFileSync(path.join(JS_DIR, 'municipio-context.js'), 'utf8');
    vm.runInNewContext(code, sandbox, { filename: 'municipio-context.js' });

    const p1 = sandbox.MunicipioContext.carregarMunicipio('mun-bacabal');
    const p2 = sandbox.MunicipioContext.carregarMunicipio('mun-bacabal');
    const p3 = sandbox.MunicipioContext.carregarMunicipio('mun-bacabal');

    resolveLoad([
        {
            id: 'r1',
            competencia: 'JAN/2026',
            nome_arquivo: 'jan.txt',
            importado_em: '2026-02-01T10:00:00Z',
            dados_json: { municipio: 'BACABAL', uf: 'MA', competencia: 'JAN/2026', linhas: [] }
        }
    ]);

    const [ok1, ok2, ok3] = await Promise.all([p1, p2, p3]);
    assert.equal(ok1, true);
    assert.equal(ok2, true);
    assert.equal(ok3, true);
    assert.equal(loadCalls, 1, 'Cliques simultâneos no mesmo município devem disparar apenas 1 busca na nuvem');
});

test('renderListaBasesNuvemFromCache permite carregar Bacabal mesmo quando ativoId já está no localStorage mas datasets está vazio, e oferece Recarregar quando já carregado', () => {
    const appCode = fs.readFileSync(path.join(JS_DIR, 'app.js'), 'utf8');
    const fnMatch = appCode.match(/function renderListaBasesNuvemFromCache\(\) \{[\s\S]*?\r?\n\}\r?\n\r?\n\/\*\*\r?\n \* Renderiza o novo painel/);
    assert.ok(fnMatch, 'Deve encontrar renderListaBasesNuvemFromCache em app.js');

    const listEl = { innerHTML: '' };
    const sandbox = {
        console: { log() {}, warn() {}, error() {} },
        document: {
            getElementById: (id) => (id === 'listaBasesNuvem' ? listEl : null)
        },
        sessionStorage: createStorage({ argos_user: JSON.stringify({ username: 'airton', role: 'ADM' }) }),
        localStorage: createStorage(),
        escapeInlineArg: (v) => String(v ?? ''),
        MunicipioContext: {
            getAtivo: () => ({ id: 'mun-bacabal', nome: 'Bacabal', uf: 'MA' })
        },
        window: {}
    };
    sandbox.window = sandbox;
    sandbox._nuvemUiState = {
        expandedId: 'mun-bacabal',
        yearByMun: {},
        basesCache: [
            { id: 'mun-bacabal', nome: 'Bacabal', uf: 'MA', competencias: ['JAN/2026', 'FEV/2026'] }
        ]
    };

    // Caso 1: ativoId == Bacabal, mas window.datasets está vazio (não carregado de fato)
    sandbox.datasets = [];
    vm.runInNewContext(fnMatch[0].replace(/\n\/\*\*[\s\S]*$/, ''), sandbox, { filename: 'renderListaBasesNuvemFromCache.js' });
    sandbox.renderListaBasesNuvemFromCache();

    assert.match(listEl.innerHTML, /carregarBaseNuvem\('mun-bacabal'\)/, 'Quando datasets está vazio, clicar em Bacabal deve acionar carregarBaseNuvem');
    assert.match(listEl.innerHTML, /btn-nuvem-load-chip/, 'Deve exibir botão Carregar quando os dados não estão carregados em memória');

    // Caso 2: ativoId == Bacabal e window.datasets já está carregado com Bacabal
    sandbox.datasets = [{ municipio: 'BACABAL', uf: 'MA', competencia: 'JAN/2026' }];
    sandbox.renderListaBasesNuvemFromCache();

    assert.match(listEl.innerHTML, /carregarBaseNuvem\('mun-bacabal',\s*\{\s*forceRefresh:\s*true\s*\}\)/, 'Mesmo quando ativo e carregado, deve oferecer botão para recarregar da nuvem sem precisar trocar de município');
});
