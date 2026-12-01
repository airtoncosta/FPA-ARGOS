const { readPublishedSnapshotDetails } = require('./cnes-snapshot-store');
const { readSyncStatus } = require('./cnes-sync-scheduler');

function defaultSendJson(_req, res, statusCode, body) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.writeHead(statusCode);
    res.end(JSON.stringify(body));
}

/**
 * Create the local Node HTTP route handler for CNES sync status and manual trigger.
 */
function createCnesSyncRoutesHandler({
    rootDir,
    getScheduler = () => null,
    readSnapshotDetailsFn = readPublishedSnapshotDetails,
    readSyncStatusFn = readSyncStatus,
    sendJson = defaultSendJson
} = {}) {
    function buildLocalSyncStatus() {
        const details = readSnapshotDetailsFn(rootDir);
        const scheduler = typeof getScheduler === 'function' ? getScheduler() : null;
        const operational = scheduler ? scheduler.getStatus() : readSyncStatusFn(rootDir);
        const manifest = details?.manifest || null;
        const activeCompetence = manifest?.active_competence || operational?.activeCompetence || null;
        const activeEntry = activeCompetence ? manifest?.competencies?.[activeCompetence] : null;

        return {
            activeCompetence,
            competencias: details?.competencies || [],
            schedulerEnabled: Boolean(scheduler),
            running: Boolean(operational?.running),
            lastCheckAt: operational?.lastCheckAt || null,
            lastSuccessAt: operational?.lastSuccessAt || null,
            nextCheckAt: operational?.nextCheckAt || null,
            lastPublishedAt: activeEntry?.published_at || null,
            status: operational?.status || null,
            revision: operational?.revision ?? activeEntry?.revision ?? null,
            sourceOrigin: operational?.sourceOrigin || activeEntry?.source || null,
            changed: Boolean(operational?.changed),
            packaged: Boolean(operational?.packaged),
            packageWarning: operational?.packageWarning || null,
            lastError: operational?.lastError || null,
            mode: 'local_scheduler'
        };
    }

    return async function handleCnesSyncRoutes(req, res, pathname) {
        if (pathname === '/api/cnes/sync-status') {
            if (req.method !== 'GET') {
                sendJson(req, res, 405, { error: 'Método não permitido', code: 'METHOD_NOT_ALLOWED' });
                return true;
            }
            sendJson(req, res, 200, buildLocalSyncStatus());
            return true;
        }

        if (pathname === '/api/cnes/sincronizar') {
            if (req.method !== 'POST') {
                sendJson(req, res, 405, { error: 'Método não permitido', code: 'METHOD_NOT_ALLOWED' });
                return true;
            }
            const scheduler = typeof getScheduler === 'function' ? getScheduler() : null;
            if (!scheduler) {
                sendJson(req, res, 503, {
                    error: 'Sincronização automática CNES indisponível neste servidor',
                    code: 'CNES_SYNC_DISABLED'
                });
                return true;
            }

            const current = scheduler.getStatus();
            if (current?.running) {
                const syncStatus = buildLocalSyncStatus();
                sendJson(req, res, 200, {
                    success: true,
                    running: true,
                    changed: false,
                    status: 'running',
                    syncStatus
                });
                return true;
            }

            const ok = await scheduler.run();
            const syncStatus = buildLocalSyncStatus();
            if (!ok) {
                sendJson(req, res, 502, {
                    success: false,
                    running: false,
                    changed: false,
                    status: syncStatus.status || 'failed',
                    error: syncStatus.lastError || 'Falha na sincronização CNES',
                    syncStatus
                });
                return true;
            }

            sendJson(req, res, 200, {
                success: true,
                running: false,
                changed: syncStatus.changed,
                status: syncStatus.status || 'unchanged',
                syncStatus
            });
            return true;
        }

        return false;
    };
}

module.exports = { createCnesSyncRoutesHandler };
