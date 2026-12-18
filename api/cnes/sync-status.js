const path = require('node:path');
const { createCnesAuthorizer } = require('../../lib/cnes-access-control');
const { readEncryptedCatalog } = require('../../lib/cnes-encrypted-store');

const DEFAULT_GH_WORKFLOW_URL =
    process.env.CNES_GH_WORKFLOW_RUNS_URL ||
    'https://api.github.com/repos/airtoncosta/FPA-ARGOS/actions/workflows/cnes-daily-sync.yml/runs?per_page=1&status=completed';
const GH_CACHE_TTL_MS = 5 * 60 * 1000;
let ghRunCache = { expiresAt: 0, value: null };

async function defaultFetchLatestWorkflowRun() {
    const now = Date.now();
    if (ghRunCache.expiresAt > now) {
        return ghRunCache.value;
    }
    try {
        const headers = {
            'User-Agent': 'FPA-ARGOS-CNES-Status/1.0',
            Accept: 'application/vnd.github+json'
        };
        if (process.env.GITHUB_TOKEN) {
            headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3000);
        try {
            const response = await fetch(DEFAULT_GH_WORKFLOW_URL, { headers, signal: controller.signal });
            if (!response.ok) return null;
            const payload = await response.json();
            const run = Array.isArray(payload?.workflow_runs) ? payload.workflow_runs[0] : null;
            if (!run) return null;
            const value = {
                checkedAt: run.updated_at || run.created_at || null,
                conclusion: run.conclusion || null
            };
            ghRunCache = { expiresAt: now + GH_CACHE_TTL_MS, value };
            return value;
        } finally {
            clearTimeout(timer);
        }
    } catch (_err) {
        return null;
    }
}

function sendJson(res, status, body, cacheControl = 'no-store') {
    res.setHeader('Cache-Control', cacheControl);
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Vary', 'Authorization');
    res.writeHead(status);
    res.end(JSON.stringify(body));
}

function buildCompetenciesFromCatalog(manifest) {
    const activeCode = String(manifest.active_competence || '');
    return Object.entries(manifest.competencies || {})
        .filter(([code, item]) => /^\d{6}$/.test(code) && item && item.status === 'published')
        .map(([code, item]) => ({
            codigo: code,
            label: `${code.slice(4)}/${code.slice(0, 4)}`,
            vigente: code === activeCode,
            coverage: item.coverage || null,
            counts: item.counts || null,
            publishedAt: item.published_at || null,
            source: item.source || null
        }))
        .sort((a, b) => b.codigo.localeCompare(a.codigo));
}

/**
 * Create the Vercel serverless handler for `GET /api/cnes/sync-status`.
 */
function createSyncStatusHandler({
    rootDir = process.env.CNES_SNAPSHOT_ROOT || path.resolve(__dirname, '..', '..'),
    authorizeRequest = createCnesAuthorizer(),
    readSnapshotCatalog = readEncryptedCatalog,
    fetchLatestWorkflowRun = defaultFetchLatestWorkflowRun
} = {}) {
    return async function syncStatusHandler(req, res) {
        if (req.method !== 'GET') {
            sendJson(res, 405, { error: 'Método não permitido', code: 'METHOD_NOT_ALLOWED' });
            return;
        }
        const access = await authorizeRequest(req);
        if (!access.authorized) {
            const unavailable = access.code === 'CNES_AUTH_NOT_CONFIGURED' || access.code === 'CNES_AUTH_UNAVAILABLE';
            sendJson(res, unavailable ? 503 : 401, {
                error: unavailable ? 'Validação de sessão CNES indisponível' : 'Autorização CNES obrigatória',
                code: access.code || 'CNES_AUTH_REQUIRED'
            });
            return;
        }

        const manifest = readSnapshotCatalog({ root: rootDir });
        if (!manifest) {
            sendJson(res, 503, {
                error: 'Armazenamento persistente de snapshots CNES indisponível',
                code: 'CNES_SNAPSHOT_STORE_UNAVAILABLE'
            });
            return;
        }

        const activeCompetence = manifest.active_competence || null;
        const competencias = buildCompetenciesFromCatalog(manifest);
        const activeEntry = activeCompetence ? manifest.competencies?.[activeCompetence] : null;
        let latestRun = null;
        if (typeof fetchLatestWorkflowRun === 'function') {
            try {
                latestRun = await fetchLatestWorkflowRun();
            } catch (_err) {
                latestRun = null;
            }
        }

        sendJson(res, 200, {
            activeCompetence,
            competencias,
            lastCheckAt: latestRun?.checkedAt || null,
            lastCheckConclusion: latestRun?.conclusion || null,
            lastPublishedAt: activeEntry?.published_at || competencias[0]?.publishedAt || null,
            sourceOrigin: activeEntry?.source || competencias[0]?.source || null,
            mode: 'ci_scheduled',
            schedulerEnabled: true
        }, 'private, no-store');
    };
}

const handler = createSyncStatusHandler();

module.exports = handler;
module.exports.createSyncStatusHandler = createSyncStatusHandler;
