const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createMunicipioHandler } = require('../api/cnes/municipio');
const { createSyncStatusHandler } = require('../api/cnes/sync-status');

function createStoreRoot() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-cnes-vercel-'));
    return root;
}

async function encryptedDetails({ competence }) {
    if (competence && competence !== '202608') return null;
    const snapshot = { competencia: '202608', codigoIbge: '210120', estabelecimentos: [{ cnes: '0123456' }] };
    return {
        snapshot,
        competence: '202608',
        competencies: [{ codigo: '202608', label: '08/2026', vigente: true }],
        manifest: { competencies: { '202608': { status: 'published' } } }
    };
}

async function request(handler, { url, authorization } = {}) {
    const headers = authorization ? { authorization } : {};
    const req = { method: 'GET', url: url || '/api/cnes/municipio?ibge=210120&competencia=202608', headers };
    const result = { status: null, headers: {}, body: '' };
    const res = {
        setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
        writeHead(status, headersArg) { result.status = status; Object.assign(result.headers, Object.fromEntries(Object.entries(headersArg || {}).map(([k, v]) => [k.toLowerCase(), v]))); },
        end(body) { result.body = String(body || ''); }
    };
    await handler(req, res);
    return { ...result, json: JSON.parse(result.body) };
}

test('municipio Vercel exige token antes de revelar snapshot CNES', async () => {
    const root = createStoreRoot();
    const handler = createMunicipioHandler({
        rootDir: root,
        authorizeRequest: async () => ({ authorized: false, code: 'CNES_AUTH_REQUIRED' }),
        readSnapshotDetails: encryptedDetails
    });

    const response = await request(handler);

    assert.equal(response.status, 401);
    assert.equal(response.json.code, 'CNES_AUTH_REQUIRED');
    assert.equal(response.headers['cache-control'], 'no-store');
});

test('municipio Vercel entrega apenas competência publicada ao cliente autorizado', async () => {
    const root = createStoreRoot();
    const handler = createMunicipioHandler({ rootDir: root, authorizeRequest: async () => ({ authorized: true }), readSnapshotDetails: encryptedDetails });

    const response = await request(handler, { authorization: 'Bearer user-session' });

    assert.equal(response.status, 200);
    assert.equal(response.json.competenciaPadrao, '202608');
    assert.equal(response.json.source_type, 'published_snapshot');
    assert.equal(response.headers['cache-control'], 'private, no-store');
});

test('municipio Vercel retorna erro explícito quando a competência não está publicada', async () => {
    const root = createStoreRoot();
    const handler = createMunicipioHandler({ rootDir: root, authorizeRequest: async () => ({ authorized: true }), readSnapshotDetails: encryptedDetails });

    const response = await request(handler, {
        url: '/api/cnes/municipio?ibge=210120&competencia=202607',
        authorization: 'Bearer user-session'
    });

    assert.equal(response.status, 404);
    assert.equal(response.json.code, 'CNES_COMPETENCE_UNAVAILABLE');
});

test('municipio Vercel informa indisponibilidade do armazenamento sem confundir com competência ausente', async () => {
    const root = createStoreRoot();
    const handler = createMunicipioHandler({
        rootDir: root,
        snapshotKey: 'a'.repeat(64),
        authorizeRequest: async () => ({ authorized: true })
    });

    const response = await request(handler, { authorization: 'Bearer user-session' });

    assert.equal(response.status, 503);
    assert.equal(response.json.code, 'CNES_SNAPSHOT_STORE_UNAVAILABLE');
});

test('sync-status Vercel exige token e retorna competência vigente do manifesto cifrado', async () => {
    const root = createStoreRoot();
    const encryptedDir = path.join(root, 'data', 'cnes-encrypted');
    fs.mkdirSync(encryptedDir, { recursive: true });
    fs.writeFileSync(path.join(encryptedDir, 'manifest.json'), JSON.stringify({
        schema_version: 1,
        scope: { municipality_ibge: '210120', uf: 'MA' },
        active_competence: '202610',
        competencies: {
            '202610': {
                status: 'published',
                revision: 1,
                published_at: '2026-11-30T10:00:00Z',
                source: 'DATASUS_S3_MIRROR',
                counts: { establishments: 118 },
                coverage: { st: true, pf: true }
            },
            '202609': {
                status: 'published',
                revision: 1,
                published_at: '2026-10-30T10:00:00Z',
                source: 'DATASUS_FTP',
                counts: { establishments: 118 },
                coverage: { st: true, pf: true }
            }
        }
    }));

    const unauthorized = createSyncStatusHandler({
        rootDir: root,
        authorizeRequest: async () => ({ authorized: false, code: 'CNES_AUTH_REQUIRED' })
    });
    const unauthRes = await request(unauthorized, { url: '/api/cnes/sync-status' });
    assert.equal(unauthRes.status, 401);
    assert.equal(unauthRes.json.code, 'CNES_AUTH_REQUIRED');

    const authorized = createSyncStatusHandler({
        rootDir: root,
        authorizeRequest: async () => ({ authorized: true }),
        fetchLatestWorkflowRun: async () => null
    });
    const okRes = await request(authorized, { url: '/api/cnes/sync-status', authorization: 'Bearer user-session' });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.activeCompetence, '202610');
    assert.equal(okRes.json.mode, 'ci_scheduled');
    assert.equal(okRes.json.schedulerEnabled, true);
    assert.equal(okRes.json.lastPublishedAt, '2026-11-30T10:00:00Z');
    assert.equal(okRes.json.sourceOrigin, 'DATASUS_S3_MIRROR');
    assert.equal(okRes.json.competencias[0].codigo, '202610');
    assert.equal(okRes.json.competencias[0].vigente, true);
    assert.equal(okRes.json.competencias[1].codigo, '202609');
    assert.equal(okRes.json.competencias[1].vigente, false);
});

test('vercel.json configura includeFiles cifrados e rewrites de assets e tabelas publicas DATASUS', () => {
    const vercelConfig = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
    for (const fn of [
        'api/cnes/municipio.js',
        'api/cnes/bacabal.js',
        'api/cnes/estabelecimentos.js',
        'api/cnes/sync-status.js'
    ]) {
        assert.equal(vercelConfig.functions?.[fn]?.includeFiles, 'data/cnes-encrypted/**');
    }

    const rewrites = vercelConfig.rewrites || [];
    const idxVendor = rewrites.findIndex(r => r.source === '/vendor/:path*');
    const idxDatasusP134 = rewrites.findIndex(r => r.source === '/cnes_data/datasus_portaria134.json');
    const idxDatasusVinculos = rewrites.findIndex(r => r.source === '/cnes_data/datasus_vinculos.json');
    const idxDatasusDt = rewrites.findIndex(r => r.source === '/cnes_data/datasus_dt_atribuicao.json');
    const idxCnesCatchAll = rewrites.findIndex(r => r.source === '/cnes_data/:path*');

    assert.ok(idxVendor >= 0, 'Deve reescrever /vendor/:path*');
    assert.ok(idxDatasusP134 >= 0 && idxDatasusP134 < idxCnesCatchAll);
    assert.ok(idxDatasusVinculos >= 0 && idxDatasusVinculos < idxCnesCatchAll);
    assert.ok(idxDatasusDt >= 0 && idxDatasusDt < idxCnesCatchAll);
});

test('sync-status Vercel retorna lastCheckAt real do GitHub Actions e degrada sem erro quando a consulta falha', async () => {
    const root = createStoreRoot();
    const encryptedDir = path.join(root, 'data', 'cnes-encrypted');
    fs.mkdirSync(encryptedDir, { recursive: true });
    fs.writeFileSync(path.join(encryptedDir, 'manifest.json'), JSON.stringify({
        schema_version: 1,
        scope: { municipality_ibge: '210120', uf: 'MA' },
        active_competence: '202611',
        competencies: {
            '202611': {
                status: 'published',
                revision: 1,
                published_at: '2026-12-18T14:00:00Z',
                source: 'DATASUS_CNES_FULL_ZIP',
                counts: { establishments: 118 },
                coverage: { st: true, pf: true, services: true, habilitations: true, beds: true, equipment: true }
            }
        }
    }));

    const okHandler = createSyncStatusHandler({
        rootDir: root,
        authorizeRequest: async () => ({ authorized: true }),
        fetchLatestWorkflowRun: async () => ({
            checkedAt: '2026-12-18T15:30:04Z',
            conclusion: 'success'
        })
    });
    const okRes = await request(okHandler, { url: '/api/cnes/sync-status', authorization: 'Bearer user-session' });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json.lastCheckAt, '2026-12-18T15:30:04Z');
    assert.equal(okRes.json.lastCheckConclusion, 'success');
    assert.equal(okRes.json.lastPublishedAt, '2026-12-18T14:00:00Z');
    assert.equal(okRes.json.sourceOrigin, 'DATASUS_CNES_FULL_ZIP');

    const degradedHandler = createSyncStatusHandler({
        rootDir: root,
        authorizeRequest: async () => ({ authorized: true }),
        fetchLatestWorkflowRun: async () => { throw new Error('GitHub API rate limit'); }
    });
    const degradedRes = await request(degradedHandler, { url: '/api/cnes/sync-status', authorization: 'Bearer user-session' });
    assert.equal(degradedRes.status, 200);
    assert.equal(degradedRes.json.lastCheckAt, null);
    assert.equal(degradedRes.json.lastPublishedAt, '2026-12-18T14:00:00Z');
});
