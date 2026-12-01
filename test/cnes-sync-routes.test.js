const test = require('node:test');
const assert = require('node:assert/strict');

const { createCnesSyncRoutesHandler } = require('../lib/cnes-sync-routes');

function createMockResponse() {
    const result = { status: null, headers: {}, body: '' };
    const res = {
        setHeader(name, value) { result.headers[name.toLowerCase()] = value; },
        writeHead(status, headersArg = {}) {
            result.status = status;
            for (const [k, v] of Object.entries(headersArg)) {
                result.headers[k.toLowerCase()] = v;
            }
        },
        end(body = '') { result.body = String(body); }
    };
    return {
        res,
        result,
        json() { return JSON.parse(result.body); }
    };
}

test('GET /api/cnes/sync-status retorna estado consolidado do manifesto e scheduler', async () => {
    const scheduler = {
        getStatus: () => ({
            running: false,
            lastCheckAt: '2026-12-01T08:00:00.000Z',
            lastSuccessAt: '2026-12-01T08:00:10.000Z',
            nextCheckAt: '2026-12-02T08:00:00.000Z',
            status: 'unchanged',
            activeCompetence: '202610',
            revision: 1,
            sourceOrigin: 'DATASUS_S3_MIRROR',
            changed: false,
            packaged: false,
            packageWarning: null,
            lastError: null
        }),
        run: async () => true
    };
    const handler = createCnesSyncRoutesHandler({
        rootDir: '/tmp/fake-root',
        getScheduler: () => scheduler,
        readSnapshotDetailsFn: () => ({
            competence: '202610',
            competencies: [
                { codigo: '202610', label: '10/2026', vigente: true },
                { codigo: '202609', label: '09/2026', vigente: false }
            ],
            manifest: {
                active_competence: '202610',
                competencies: {
                    '202610': { status: 'published', revision: 1, published_at: '2026-12-01T07:55:00Z', source: 'DATASUS_S3_MIRROR' }
                }
            }
        })
    });

    const mock = createMockResponse();
    const handled = await handler({ method: 'GET', url: '/api/cnes/sync-status' }, mock.res, '/api/cnes/sync-status');

    assert.equal(handled, true);
    assert.equal(mock.result.status, 200);
    const body = mock.json();
    assert.equal(body.activeCompetence, '202610');
    assert.equal(body.mode, 'local_scheduler');
    assert.equal(body.schedulerEnabled, true);
    assert.equal(body.running, false);
    assert.equal(body.sourceOrigin, 'DATASUS_S3_MIRROR');
    assert.equal(body.competencias.length, 2);
});

test('POST /api/cnes/sincronizar aciona scheduler.run e devolve syncStatus atualizado', async () => {
    let runCalls = 0;
    let activeComp = '202609';
    const scheduler = {
        getStatus: () => ({
            running: false,
            lastCheckAt: '2026-12-01T08:10:00.000Z',
            lastSuccessAt: '2026-12-01T08:10:05.000Z',
            nextCheckAt: '2026-12-02T08:10:05.000Z',
            status: activeComp === '202610' ? 'published' : 'unchanged',
            activeCompetence: activeComp,
            revision: 1,
            sourceOrigin: 'DATASUS_S3_MIRROR',
            changed: activeComp === '202610',
            lastError: null
        }),
        run: async () => {
            runCalls += 1;
            activeComp = '202610';
            return true;
        }
    };
    const handler = createCnesSyncRoutesHandler({
        rootDir: '/tmp/fake-root',
        getScheduler: () => scheduler,
        readSnapshotDetailsFn: () => ({
            competence: activeComp,
            competencies: [{ codigo: activeComp, label: activeComp === '202610' ? '10/2026' : '09/2026', vigente: true }],
            manifest: {
                active_competence: activeComp,
                competencies: { [activeComp]: { status: 'published', revision: 1, published_at: '2026-12-01T08:10:05Z', source: 'DATASUS_S3_MIRROR' } }
            }
        })
    });

    const mock = createMockResponse();
    const handled = await handler({ method: 'POST', url: '/api/cnes/sincronizar' }, mock.res, '/api/cnes/sincronizar');

    assert.equal(handled, true);
    assert.equal(runCalls, 1);
    assert.equal(mock.result.status, 200);
    const body = mock.json();
    assert.equal(body.success, true);
    assert.equal(body.running, false);
    assert.equal(body.changed, true);
    assert.equal(body.status, 'published');
    assert.equal(body.syncStatus.activeCompetence, '202610');
});

test('POST /api/cnes/sincronizar não re-dispara quando execução já está em andamento', async () => {
    let runCalls = 0;
    const scheduler = {
        getStatus: () => ({
            running: true,
            lastCheckAt: '2026-12-01T08:10:00.000Z',
            activeCompetence: '202609',
            changed: false
        }),
        run: async () => {
            runCalls += 1;
            return true;
        }
    };
    const handler = createCnesSyncRoutesHandler({
        rootDir: '/tmp/fake-root',
        getScheduler: () => scheduler,
        readSnapshotDetailsFn: () => null
    });

    const mock = createMockResponse();
    await handler({ method: 'POST', url: '/api/cnes/sincronizar' }, mock.res, '/api/cnes/sincronizar');

    assert.equal(runCalls, 0);
    assert.equal(mock.result.status, 200);
    const body = mock.json();
    assert.equal(body.running, true);
    assert.equal(body.changed, false);
});

test('POST /api/cnes/sincronizar retorna 503 CNES_SYNC_DISABLED quando scheduler está indisponível', async () => {
    const handler = createCnesSyncRoutesHandler({
        rootDir: '/tmp/fake-root',
        getScheduler: () => null,
        readSnapshotDetailsFn: () => null
    });

    const mock = createMockResponse();
    await handler({ method: 'POST', url: '/api/cnes/sincronizar' }, mock.res, '/api/cnes/sincronizar');

    assert.equal(mock.result.status, 503);
    const body = mock.json();
    assert.equal(body.code, 'CNES_SYNC_DISABLED');
});

test('ignora rotas que não pertencem ao sync CNES', async () => {
    const handler = createCnesSyncRoutesHandler({ rootDir: '/tmp/fake-root' });
    const mock = createMockResponse();
    const handled = await handler({ method: 'GET', url: '/api/cnes/bacabal' }, mock.res, '/api/cnes/bacabal');
    assert.equal(handled, false);
});
