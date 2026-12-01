const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createSigtapProxyHandler, rewritePaginationUrls, buildUpstreamUrl } = require('../lib/sigtap-proxy');

function mockResponse() {
    const res = {
        statusCode: null,
        headers: {},
        body: '',
        setHeader(k, v) { res.headers[k.toLowerCase()] = v; },
        writeHead(status, hdrs = {}) {
            res.statusCode = status;
            for (const [k, v] of Object.entries(hdrs)) res.headers[k.toLowerCase()] = v;
        },
        end(chunk) {
            res.body = chunk ? String(chunk) : '';
        }
    };
    return res;
}

test('buildUpstreamUrl bloqueia traversal e preserva query string', () => {
    assert.equal(
        buildUpstreamUrl('/procedimentos/', 'competencia=202611&page=1'),
        'https://api.sigtap.saude.jucurutu.rn.gov.br/api/v1/sigtap/procedimentos/?competencia=202611&page=1'
    );
    assert.throws(() => buildUpstreamUrl('/../etc/passwd', ''), /inválido/i);
    assert.throws(() => buildUpstreamUrl('//evil.com/x', ''), /inválido/i);
});

test('rewritePaginationUrls reescreve next/previous para origem local', () => {
    const rewritten = rewritePaginationUrls({
        count: 5068,
        next: 'https://api.sigtap.saude.jucurutu.rn.gov.br/api/v1/sigtap/procedimentos/?page=2',
        previous: null,
        results: []
    }, '/api/v1/sigtap');

    assert.equal(rewritten.next, '/api/v1/sigtap/procedimentos/?page=2');
    assert.equal(rewritten.previous, null);
});

test('proxy SIGTAP encaminha GET, reescreve paginação e faz cache de respostas 200', async () => {
    let calls = 0;
    const handler = createSigtapProxyHandler({
        fetcher: async (url) => {
            calls++;
            assert.equal(
                url,
                'https://api.sigtap.saude.jucurutu.rn.gov.br/api/v1/sigtap/procedimentos/?competencia=202611&page=1'
            );
            return {
                ok: true,
                status: 200,
                headers: new Headers({ 'content-type': 'application/json' }),
                text: async () => JSON.stringify({
                    count: 100,
                    next: 'https://api.sigtap.saude.jucurutu.rn.gov.br/api/v1/sigtap/procedimentos/?competencia=202611&page=2',
                    previous: null,
                    results: [{ co_procedimento: '0301010072' }]
                })
            };
        }
    });

    const res1 = mockResponse();
    await handler({ method: 'GET', url: '/api/v1/sigtap/procedimentos/?competencia=202611&page=1' }, res1);
    assert.equal(res1.statusCode, 200);
    const json1 = JSON.parse(res1.body);
    assert.equal(json1.next, '/api/v1/sigtap/procedimentos/?competencia=202611&page=2');
    assert.equal(calls, 1);

    const res2 = mockResponse();
    await handler({ method: 'GET', url: '/api/v1/sigtap/procedimentos/?competencia=202611&page=1' }, res2);
    assert.equal(res2.statusCode, 200);
    assert.equal(calls, 1, 'segunda chamada idêntica deve usar cache em memória');
});

test('proxy SIGTAP não faz cache de 404 ou erro 502 upstream', async () => {
    let mode = 'notfound';
    let calls = 0;
    const handler = createSigtapProxyHandler({
        fetcher: async () => {
            calls++;
            if (mode === 'notfound') {
                return {
                    ok: false,
                    status: 404,
                    headers: new Headers({ 'content-type': 'application/json' }),
                    text: async () => JSON.stringify({ detail: 'Competência 202608 não disponível.' })
                };
            }
            throw new Error('network down');
        }
    });

    const r1 = mockResponse();
    await handler({ method: 'GET', url: '/api/v1/sigtap/procedimentos/?competencia=202608' }, r1);
    assert.equal(r1.statusCode, 404);
    assert.equal(JSON.parse(r1.body).detail, 'Competência 202608 não disponível.');

    mode = 'error';
    const r2 = mockResponse();
    await handler({ method: 'GET', url: '/api/v1/sigtap/procedimentos/?competencia=202608' }, r2);
    assert.equal(r2.statusCode, 502);
    assert.equal(JSON.parse(r2.body).code, 'SIGTAP_UPSTREAM_UNAVAILABLE');
    assert.equal(calls, 2);
});

test('vercel.json e api/sigtap/proxy.js configuram rewrite de /api/v1/sigtap', () => {
    const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
    const hasWildcard = vercel.rewrites.some(
        (r) => r.source === '/api/v1/sigtap/:path*' && r.destination.startsWith('/api/sigtap/proxy')
    );
    assert.equal(hasWildcard, true);
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'api', 'sigtap', 'proxy.js')), true);
});
