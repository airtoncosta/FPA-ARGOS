const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT_PUBLIC = path.join(__dirname, '..', '..', 'code_sandbox_light_git_fe61910d_1781185357');
const SIGTAP_DIR = path.join(ROOT_PUBLIC, 'sigtap');
const INDEX_BUNDLE_NAME = 'index-ARGOS2.js';
const INDEX_BUNDLE_PATH = path.join(SIGTAP_DIR, 'assets', INDEX_BUNDLE_NAME);
const EXPECTED_PRIMARY_BASE = '/api/v1/sigtap';
const EXPECTED_FALLBACK_BASE = 'https://api.sigtap.saude.jucurutu.rn.gov.br/api/v1/sigtap';

function loadApiClientFromBundle(mockFetch) {
    const src = fs.readFileSync(INDEX_BUNDLE_PATH, 'utf8');
    const start = src.indexOf('const XP=');
    const endMarker = 'const U0="sigtap-theme"';
    const end = src.indexOf(endMarker, start);
    assert.ok(start !== -1 && end !== -1, 'Bloco cliente API (XP/tu) não encontrado no bundle');
    const snippet = src.slice(start, end);

    const ctx = {
        fetch: mockFetch,
        URLSearchParams,
        DOMException,
        Error,
        Object,
        String
    };
    vm.createContext(ctx);
    vm.runInContext(`${snippet}; globalThis.__exports = { XP, Md, ZP, tu };`, ctx);
    return ctx.__exports;
}

function loadCompetenciaProviderFromBundle({ initialSearch = '', storedCompetencia, competencias }) {
    const src = fs.readFileSync(INDEX_BUNDLE_PATH, 'utf8');
    const start = src.indexOf('const Od="sigtap-competencia"');
    const endMarker = 'return v.jsx(H0.Provider,{value:m,children:e})}';
    const end = src.indexOf(endMarker, start);
    assert.ok(start !== -1 && end !== -1, 'Bloco CompetenciaProvider (O2) não encontrado no bundle');
    const snippet = src.slice(start, end + endMarker.length);

    const storageMap = new Map();
    if (storedCompetencia !== undefined) storageMap.set('sigtap-competencia', storedCompetencia);
    let capturedValue = null;
    const effects = [];

    const ctx = {
        URLSearchParams,
        localStorage: {
            getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
            setItem: (k, v) => storageMap.set(k, String(v)),
            removeItem: (k) => storageMap.delete(k)
        },
        c: {
            useMemo: (fn) => fn(),
            useCallback: (fn) => fn,
            useEffect: (fn) => effects.push(fn)
        },
        JC: () => [new URLSearchParams(initialSearch), () => {}],
        N2: () => ({ data: { results: competencias }, isLoading: false, isError: false }),
        H0: { Provider: 'Provider' },
        v: {
            jsx: (_comp, props) => {
                capturedValue = props.value;
                return props;
            }
        }
    };
    vm.createContext(ctx);
    vm.runInContext(`${snippet}; ctx_O2 = O2;`, ctx);
    ctx.ctx_O2({ children: null });
    for (const eff of effects) eff();

    return { value: capturedValue, storageMap };
}

test('menu SIGTAP usa bundle versionado com cache-bust, shim de compatibilidade e sem referências antigas', () => {
    const parentHtml = fs.readFileSync(path.join(ROOT_PUBLIC, 'index.html'), 'utf8');
    assert.match(parentHtml, /src="sigtap\/\?v=20261130"/);

    const sigtapHtml = fs.readFileSync(path.join(SIGTAP_DIR, 'index.html'), 'utf8');
    assert.ok(sigtapHtml.includes(`./assets/${INDEX_BUNDLE_NAME}`), 'sigtap/index.html deve apontar para o novo bundle');
    assert.equal(sigtapHtml.includes('index-BRTXqGpF.js'), false);

    const assetsDir = path.join(SIGTAP_DIR, 'assets');
    const files = fs.readdirSync(assetsDir).filter((f) => /\.(js|css)$/.test(f));
    assert.ok(files.includes(INDEX_BUNDLE_NAME));
    assert.ok(files.includes('index-BRTXqGpF.js'), 'shim index-BRTXqGpF.js deve existir para evitar tela em branco com HTML em cache');

    const shimContent = fs.readFileSync(path.join(assetsDir, 'index-BRTXqGpF.js'), 'utf8').trim();
    assert.equal(shimContent, `export * from "./${INDEX_BUNDLE_NAME}";`);

    for (const file of files) {
        const content = fs.readFileSync(path.join(assetsDir, file), 'utf8');
        assert.equal(/sigtap-api\.vercel\.app/i.test(content), false, `Referência obsoleta encontrada em ${file}`);
        assert.equal(/index-BRTXqGpF\.js/.test(content), false, `Import antigo encontrado em ${file}`);
    }
});

test('cliente API usa proxy local /api/v1/sigtap como primário e faz fallback para Jucurutu quando proxy não responde JSON', async () => {
    const calls = [];
    const { XP, tu } = loadApiClientFromBundle(async (url) => {
        calls.push(url);
        if (url.startsWith('/api/v1/sigtap')) {
            return {
                ok: false,
                status: 404,
                headers: new Headers({ 'content-type': 'text/plain; charset=utf-8' }),
                text: async () => 'Arquivo não encontrado'
            };
        }
        return {
            ok: true,
            status: 200,
            headers: new Headers({ 'content-type': 'application/json' }),
            json: async () => ({ count: 3, results: [{ codigo: '202611', vigente: true }] })
        };
    });

    assert.equal(XP, EXPECTED_PRIMARY_BASE);
    const data = await tu('/competencias/', { page_size: 200, ordering: '-codigo' });
    assert.equal(data.count, 3);
    assert.deepEqual(calls, [
        `${EXPECTED_PRIMARY_BASE}/competencias/?page_size=200&ordering=-codigo`,
        `${EXPECTED_FALLBACK_BASE}/competencias/?page_size=200&ordering=-codigo`
    ]);
});

test('cliente API não duplica chamada no fallback quando proxy retorna 404 JSON válido', async () => {
    const calls = [];
    const { tu, Md } = loadApiClientFromBundle(async (url) => {
        calls.push(url);
        return {
            ok: false,
            status: 404,
            headers: new Headers({ 'content-type': 'application/json' }),
            text: async () => JSON.stringify({ detail: 'Não encontrado.' })
        };
    });

    await assert.rejects(
        () => tu('/procedimentos/9999999999/', { competencia: '202611' }),
        (err) => err instanceof Md && err.status === 404
    );
    assert.equal(calls.length, 1);
});

test('CompetenciaProvider ignora competência obsoleta em localStorage e usa a vigente da API', () => {
    const { value, storageMap } = loadCompetenciaProviderFromBundle({
        storedCompetencia: '202608',
        competencias: [
            { codigo: '202611', vigente: true },
            { codigo: '202610', vigente: false },
            { codigo: '202609', vigente: false }
        ]
    });

    assert.equal(value.competencia, '202611');
    assert.equal(value.isVigente, true);
    assert.equal(storageMap.has('sigtap-competencia'), false);
});

test('CompetenciaProvider preserva competência válida em localStorage e prioridade da URL', () => {
    const validStored = loadCompetenciaProviderFromBundle({
        storedCompetencia: '202610',
        competencias: [
            { codigo: '202611', vigente: true },
            { codigo: '202610', vigente: false }
        ]
    });
    assert.equal(validStored.value.competencia, '202610');
    assert.equal(validStored.value.isVigente, false);
    assert.equal(validStored.storageMap.get('sigtap-competencia'), '202610');

    const urlOverride = loadCompetenciaProviderFromBundle({
        initialSearch: 'competencia=202609',
        storedCompetencia: '202610',
        competencias: [
            { codigo: '202611', vigente: true },
            { codigo: '202610', vigente: false },
            { codigo: '202609', vigente: false }
        ]
    });
    assert.equal(urlOverride.value.competencia, '202609');
});
