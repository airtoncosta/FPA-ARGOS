const SIGTAP_UPSTREAM_BASE = 'https://api.sigtap.saude.jucurutu.rn.gov.br/api/v1/sigtap';

function setCorsHeaders(res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-request-id');
}

function sendJson(res, statusCode, body, cacheControl = 'no-store') {
    setCorsHeaders(res);
    const raw = typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(statusCode, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': cacheControl
    });
    res.end(raw);
}

function buildUpstreamUrl(subpath, queryString = '') {
    const cleanPath = String(subpath || '/');
    if (!cleanPath.startsWith('/') || cleanPath.startsWith('//') || cleanPath.includes('..') || cleanPath.includes('\\') || !/^[a-zA-Z0-9_./-]*$/.test(cleanPath)) {
        throw new Error('Caminho SIGTAP inválido.');
    }
    const qs = queryString ? `?${queryString}` : '';
    return `${SIGTAP_UPSTREAM_BASE}${cleanPath}${qs}`;
}

function rewritePaginationUrl(value, publicPrefix = '/api/v1/sigtap') {
    if (typeof value !== 'string') return value;
    if (!value.startsWith(SIGTAP_UPSTREAM_BASE)) return value;
    return `${publicPrefix}${value.slice(SIGTAP_UPSTREAM_BASE.length)}`;
}

function rewritePaginationUrls(payload, publicPrefix = '/api/v1/sigtap') {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
    if (!('next' in payload) && !('previous' in payload)) return payload;
    return {
        ...payload,
        ...(Object.prototype.hasOwnProperty.call(payload, 'next') ? { next: rewritePaginationUrl(payload.next, publicPrefix) } : {}),
        ...(Object.prototype.hasOwnProperty.call(payload, 'previous') ? { previous: rewritePaginationUrl(payload.previous, publicPrefix) } : {})
    };
}

function parseSigtapRequest(rawUrl) {
    const parsed = new URL(rawUrl || '/', 'http://localhost');
    let subpath = parsed.pathname || '/';

    if (parsed.searchParams.has('__sigtapPath')) {
        const rawParam = parsed.searchParams.get('__sigtapPath') || '';
        subpath = rawParam.startsWith('/') ? rawParam : `/${rawParam}`;
        parsed.searchParams.delete('__sigtapPath');
        return { subpath, queryString: parsed.searchParams.toString() };
    }

    if (subpath === '/api/v1/sigtap' || subpath.startsWith('/api/v1/sigtap/')) {
        subpath = subpath.slice('/api/v1/sigtap'.length) || '/';
    }

    const queryString = parsed.search ? parsed.search.slice(1) : '';
    return { subpath, queryString };
}

function createSigtapProxyHandler({
    fetcher = fetch,
    cacheTtlMs = 5 * 60 * 1000,
    maxCacheEntries = 500,
    timeoutMs = 15000,
    publicPrefix = '/api/v1/sigtap'
} = {}) {
    const cache = new Map();

    return async function sigtapProxyHandler(req, res) {
        setCorsHeaders(res);

        if (req.method === 'OPTIONS') {
            res.writeHead(204);
            res.end();
            return;
        }

        if (req.method !== 'GET' && req.method !== 'HEAD') {
            sendJson(res, 405, { detail: 'Método não permitido.', code: 'METHOD_NOT_ALLOWED' });
            return;
        }

        let targetUrl;
        let cacheKey;
        try {
            const { subpath, queryString } = parseSigtapRequest(req.url);
            targetUrl = buildUpstreamUrl(subpath, queryString);
            cacheKey = `${subpath}?${queryString}`;
        } catch (err) {
            sendJson(res, 400, { detail: err.message, code: 'INVALID_SIGTAP_PATH' });
            return;
        }

        const now = Date.now();
        const cached = cache.get(cacheKey);
        if (cached && cached.expiresAt > now) {
            sendJson(res, 200, cached.body, 'public, max-age=60');
            return;
        }
        if (cached) cache.delete(cacheKey);

        try {
            const upstreamRes = await fetcher(targetUrl, {
                method: 'GET',
                headers: {
                    Accept: 'application/json',
                    'User-Agent': 'FPA-ARGOS/4.0'
                },
                signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(timeoutMs) : undefined
            });

            const rawText = await upstreamRes.text();
            const contentType = (upstreamRes.headers && upstreamRes.headers.get && upstreamRes.headers.get('content-type')) || '';

            if (upstreamRes.status >= 500) {
                sendJson(res, 502, {
                    detail: 'Falha ao consultar API SIGTAP upstream.',
                    code: 'SIGTAP_UPSTREAM_UNAVAILABLE',
                    upstreamStatus: upstreamRes.status
                });
                return;
            }

            let outBody = rawText;
            if (contentType.includes('application/json') || rawText.trim().startsWith('{') || rawText.trim().startsWith('[')) {
                try {
                    const parsedJson = JSON.parse(rawText);
                    outBody = JSON.stringify(rewritePaginationUrls(parsedJson, publicPrefix));
                } catch (_) {
                    // Preserva payload bruto se o JSON estiver parcial ou em formato inesperado
                }
            }

            if (upstreamRes.status === 200) {
                if (cache.size >= maxCacheEntries) {
                    const oldestKey = cache.keys().next().value;
                    if (oldestKey !== undefined) cache.delete(oldestKey);
                }
                cache.set(cacheKey, {
                    body: outBody,
                    expiresAt: now + cacheTtlMs
                });
                sendJson(res, 200, outBody, 'public, max-age=60');
                return;
            }

            sendJson(res, upstreamRes.status, outBody, 'no-store');
        } catch (err) {
            sendJson(res, 502, {
                detail: 'Falha ao consultar API SIGTAP upstream.',
                code: 'SIGTAP_UPSTREAM_UNAVAILABLE',
                message: err && err.message ? err.message : 'Erro de rede'
            });
        }
    };
}

module.exports = {
    SIGTAP_UPSTREAM_BASE,
    buildUpstreamUrl,
    rewritePaginationUrls,
    parseSigtapRequest,
    createSigtapProxyHandler
};
