const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JS_DIR = path.resolve(__dirname, '../code_sandbox_light_git_fe61910d_1781185357/js');

function createClassList(initial = []) {
    const set = new Set(initial);
    return {
        add(...cls) { cls.forEach(c => set.add(c)); },
        remove(...cls) { cls.forEach(c => set.delete(c)); },
        contains(c) { return set.has(c); },
        toggle(c, force) {
            if (force === undefined) {
                if (set.has(c)) { set.delete(c); return false; }
                set.add(c); return true;
            }
            if (force) set.add(c); else set.delete(c);
            return !!force;
        },
        toArray() { return [...set]; }
    };
}

function createElement(id, initialClasses = []) {
    return {
        id,
        className: '',
        classList: createClassList(initialClasses),
        style: {},
        dataset: {},
        textContent: '',
        innerHTML: '',
        value: '',
        disabled: false,
        offsetWidth: 0,
        _listeners: {},
        _attrs: {},
        addEventListener(ev, fn) {
            (this._listeners[ev] = this._listeners[ev] || []).push(fn);
        },
        removeEventListener() {},
        setAttribute(k, v) { this._attrs[k] = String(v); },
        hasAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k); },
        getAttribute(k) { return this._attrs[k] || null; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        closest() { return null; },
        appendChild() {},
        remove() {},
        cloneNode() { return createElement(id, initialClasses); },
        reset() {}
    };
}

function createStorage(seed = {}) {
    const map = new Map(Object.entries(seed));
    return {
        get length() { return map.size; },
        key(i) { return [...map.keys()][i] || null; },
        getItem(k) { return map.has(k) ? map.get(k) : null; },
        setItem(k, v) { map.set(k, String(v)); },
        removeItem(k) { map.delete(k); },
        clear() { map.clear(); }
    };
}

function createHarness(options = {}) {
    const calls = {
        loadProducaoSia: [],
        loadLogo: 0,
        loadLogoHistory: 0,
        loadSigtap: 0,
        loadPortariaDb: 0,
        getUsers: 0,
        getUserActionHistory: 0,
        listarMunicipios: 0,
        listarResumoBasesNuvem: 0,
        bpaInit: 0,
        comparativosInit: 0,
        appDbGets: [],
        fetchUrls: [],
        loadingMessages: []
    };

    const elements = new Map();
    const ensureEl = (id, classes = []) => {
        if (!elements.has(id)) elements.set(id, createElement(id, classes));
        return elements.get(id);
    };

    ensureEl('login-container', ['hidden']);
    ensureEl('loadingOverlay', ['loading-overlay', 'hidden']);
    ensureEl('loadingMsg');
    ensureEl('loadingSub');
    ensureEl('toast', ['toast', 'hidden']);
    ensureEl('modalImportar', ['modal-overlay', 'hidden']);
    ensureEl('login-error-msg', ['hidden']);
    ensureEl('login-form');
    ensureEl('login-username');
    ensureEl('login-password');
    ensureEl('headerContextCapsule');
    ensureEl('lblMunicipio');
    ensureEl('lblCompetencia');
    ensureEl('tbodyHistoricoArquivos');
    ensureEl('listaBasesNuvem');
    ensureEl('userNameHeader');
    ensureEl('userRoleHeader');

    const loadingEl = elements.get('loadingOverlay');
    const origLoadingRemove = loadingEl.classList.remove.bind(loadingEl.classList);
    loadingEl.classList.remove = (...cls) => {
        if (cls.includes('hidden')) {
            calls.loadingMessages.push(elements.get('loadingMsg').textContent || '(sem msg)');
        }
        origLoadingRemove(...cls);
    };

    const domListeners = [];
    const doc = {
        readyState: 'loading',
        body: { classList: createClassList([]), style: {}, appendChild() {} },
        getElementById(id) { return elements.get(id) || null; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        createElement(tag) { return createElement(tag); },
        addEventListener(ev, fn) {
            if (ev === 'DOMContentLoaded') domListeners.push(fn);
        }
    };

    const localStorage = createStorage(options.localStorageSeed || {});
    const sessionStorage = createStorage(options.sessionStorageSeed || {});

    const unrefTimeout = (fn, ms) => {
        const t = setTimeout(fn, ms);
        if (t && typeof t.unref === 'function') t.unref();
        return t;
    };
    const unrefInterval = (fn, ms) => {
        const t = setInterval(fn, ms);
        if (t && typeof t.unref === 'function') t.unref();
        return t;
    };

    const contextObj = {
        console,
        setTimeout: unrefTimeout,
        clearTimeout,
        setInterval: unrefInterval,
        clearInterval,
        Promise,
        JSON,
        Math,
        Date,
        Object,
        Array,
        String,
        Number,
        Boolean,
        Set,
        Map,
        RegExp,
        Error,
        TextEncoder,
        URL,
        fetch: async (url) => {
            calls.fetchUrls.push(String(url));
            return { ok: false, status: 404, text: async () => '' };
        },
        document: doc,
        localStorage,
        sessionStorage,
        navigator: { userAgent: 'node-test' },
        location: { reload() {} },
        matchMedia: () => ({ matches: true }),
        AppDB: {
            async getItem(k) {
                calls.appDbGets.push(k);
                if (k === 'datasets' && options.savedDatasets) return options.savedDatasets;
                return null;
            },
            async setItem() {},
            async removeItem() {}
        },
        SupabaseConfig: {
            isConnected: () => true,
            getClient: () => null,
            getUrl: () => 'https://example.supabase.co',
            getAnonKey: () => 'anon'
        },
        SupabaseService: {
            async loadLogo() { calls.loadLogo++; return null; },
            async loadLogoHistory() { calls.loadLogoHistory++; return []; },
            async loadLogoPorMunicipio() { return null; },
            async saveLogoPorMunicipio() {},
            async loadSigtap() { calls.loadSigtap++; return null; },
            async loadPortariaDb() { calls.loadPortariaDb++; return null; },
            async getUsers() { calls.getUsers++; return [{ username: 'airton', name: 'AIRTON', role: 'ADM' }]; },
            async getUserActionHistory() { calls.getUserActionHistory++; return []; },
            async listarMunicipios() {
                calls.listarMunicipios++;
                return [{ id: 'mun-bacabal', nome: 'Bacabal', uf: 'MA' }];
            },
            async listarResumoBasesNuvem() {
                calls.listarResumoBasesNuvem++;
                return [{ id: 'mun-bacabal', nome: 'Bacabal', uf: 'MA', competencias: ['202608'] }];
            },
            async registrarMunicipio() { return 'mun-bacabal'; },
            async loadProducaoSia(id) {
                calls.loadProducaoSia.push(id);
                return [{
                    id: 'p1',
                    competencia: '202608',
                    nome_arquivo: 'bacabal.txt',
                    dados_json: {
                        municipio: 'Bacabal',
                        uf: 'MA',
                        competencia: '202608',
                        mes: '08',
                        ano: '2026',
                        nomeMes: 'Agosto',
                        faturamentoMensal: [],
                        unidades: [],
                        procedimentos: [],
                        cbos: [],
                        resumo: { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0 }
                    }
                }];
            },
            async logAction() {}
        },
        CryptoUtils: {
            escapeHtml: s => String(s || ''),
            sha256: async s => String(s)
        },
        PortariaModule: {
            async loadPortariaForMunicipio() {},
            getTetoAnual() { return 0; }
        },
        BpaModule: {
            init() { calls.bpaInit++; },
            loadProducoes() {},
            getUnidadesSistema() { return []; },
            async loadConfiguracoesCloud() {}
        },
        ComparativosModule: {
            init() { calls.comparativosInit++; },
            render() {}
        },
        Parser: { repairDatasets: () => false },
        ChartModule: {
            renderTetoMac() {},
            renderEficienciaBar() {},
            renderStatusDist() {},
            renderRegulacao() {},
            renderCbo() {}
        },
        SIGTAP: {},
        CBO: {},
        PORTARIA: {},
        APP_STATE: {
            data: null,
            filteredData: null,
            activeSection: 'teto-mac',
            filters: {}
        }
    };

    contextObj.window = contextObj;
    contextObj.globalThis = contextObj;
    contextObj.window.addEventListener = (ev, fn) => {
        if (ev === 'DOMContentLoaded') domListeners.push(fn);
    };

    const context = vm.createContext(contextObj);

    // Load scripts in the exact order of index.html
    for (const file of [
        'data.js',
        'login.js',
        'account.js',
        'users.js',
        'municipio-context.js',
        'producao-profissional-module.js',
        'app.js'
    ]) {
        const code = fs.readFileSync(path.join(JS_DIR, file), 'utf8');
        vm.runInContext(code, context, { filename: file });
    }

    return {
        context,
        calls,
        elements,
        localStorage,
        sessionStorage,
        async fireDOMContentLoaded() {
            doc.readyState = 'interactive';
            for (const fn of domListeners) {
                await fn();
            }
        }
    };
}

test('NAO carrega dados do municipio nem exibe overlay de carregamento antes do login', async () => {
    const h = createHarness({
        localStorageSeed: {
            argos_municipio_ativo: JSON.stringify({ id: 'mun-bacabal', nome: 'Bacabal', uf: 'MA' })
        },
        savedDatasets: [{ municipio: 'Bacabal', uf: 'MA', competencia: '202608', procedimentos: [] }]
    });

    await h.fireDOMContentLoaded();

    assert.equal(h.context.document.body.classList.contains('logged-in'), false);
    assert.equal(h.elements.get('login-container').classList.contains('hidden'), false);
    assert.equal(h.elements.get('loadingOverlay').classList.contains('hidden'), true);
    assert.equal(h.elements.get('modalImportar').classList.contains('hidden'), true);
    assert.deepEqual(h.calls.loadingMessages, []);
    assert.deepEqual(h.calls.loadProducaoSia, []);
    assert.equal(h.calls.loadLogo, 0);
    assert.equal(h.calls.loadSigtap, 0);
    assert.equal(h.calls.loadPortariaDb, 0);
    assert.equal(h.calls.getUsers, 0);
    assert.equal(h.calls.bpaInit, 0);
    assert.equal(h.calls.fetchUrls.length, 0);
    assert.equal(h.localStorage.getItem('argos_municipio_ativo'), null);
});

test('bloqueia chamadas diretas a carregarMunicipio, showLoading e showModal enquanto nao autenticado', async () => {
    const h = createHarness();
    await h.fireDOMContentLoaded();

    const loaded = await h.context.MunicipioContext.carregarMunicipio('mun-bacabal');
    assert.equal(loaded, false);
    assert.deepEqual(h.calls.loadProducaoSia, []);

    h.context.showLoading('Carregando dados do município...');
    assert.equal(h.elements.get('loadingOverlay').classList.contains('hidden'), true);

    h.context.showModal('modalImportar');
    assert.equal(h.elements.get('modalImportar').classList.contains('hidden'), true);
});

test('carrega dados do municipio e sincroniza modulos somente APOS o login', async () => {
    const h = createHarness();
    await h.fireDOMContentLoaded();

    // Antes do login: nada carregado
    assert.deepEqual(h.calls.loadProducaoSia, []);
    assert.equal(h.calls.loadLogo, 0);
    assert.equal(h.calls.loadSigtap, 0);
    assert.equal(h.calls.bpaInit, 0);
    assert.equal(h.calls.getUsers, 0);

    const gerenteUser = {
        username: 'jessica',
        name: 'Jessica',
        role: 'GERENTE',
        municipio_vinculado: 'Bacabal-MA'
    };
    h.sessionStorage.setItem('argos_user', JSON.stringify(gerenteUser));

    await h.context.LoginModule.loginUI(gerenteUser);

    assert.equal(h.context.document.body.classList.contains('logged-in'), true);
    assert.equal(h.elements.get('login-container').classList.contains('hidden'), true);
    assert.deepEqual(h.calls.loadProducaoSia, ['mun-bacabal']);
    assert.equal(h.calls.loadLogo >= 1, true);
    assert.equal(h.calls.loadSigtap >= 1, true);
    assert.equal(h.calls.bpaInit, 1);
    assert.equal(h.calls.getUsers, 1);
    assert.equal(h.elements.get('loadingOverlay').classList.contains('hidden'), true);
});

test('evita carregamento duplicado quando usuario ja possui sessao ativa ao abrir o site', async () => {
    const gerenteUser = {
        username: 'jessica',
        name: 'Jessica',
        role: 'GERENTE',
        municipio_vinculado: 'Bacabal-MA'
    };
    const h = createHarness({
        sessionStorageSeed: {
            argos_user: JSON.stringify(gerenteUser)
        },
        localStorageSeed: {
            argos_municipio_ativo: JSON.stringify({ id: 'mun-bacabal', nome: 'Bacabal', uf: 'MA' })
        }
    });

    await h.fireDOMContentLoaded();

    assert.equal(h.context.document.body.classList.contains('logged-in'), true);
    assert.deepEqual(h.calls.loadProducaoSia, ['mun-bacabal']);
    assert.equal(h.calls.bpaInit, 1);
    assert.equal(h.calls.getUsers, 1);
});
