/**
 * FPA ARGOS — API Serverless: GET /api/siasus/versoes
 * Retorna o catálogo completo dos 9 sistemas do portal oficial
 * https://sia.datasus.gov.br/versao/versao.php + Utilitários/DLLs + Notas Técnicas SIGTAP.
 * Consulta FTP oficial DATASUS em tempo real (com fallback HTML + GitHub + estático)
 * e mescla URLs HTTPS da GitHub Release gravadas em siasus_catalogo.json.
 */
const fs = require('fs');
const path = require('path');
const { collectLiveCatalog } = require('../../../lib/siasus-portal-catalog');
const { parseSiasusReadme } = require('../../../lib/siasus-mirror-parser');

function lerCatalogoEstatico() {
    const candidates = [
        path.join(__dirname, '..', '..', 'siasus_data', 'siasus_catalogo.json'),
        path.join(process.cwd(), 'code_sandbox_light_git_fe61910d_1781185357', 'siasus_data', 'siasus_catalogo.json')
    ];
    for (const p of candidates) {
        try {
            if (fs.existsSync(p)) {
                return JSON.parse(fs.readFileSync(p, 'utf8'));
            }
        } catch (e) {}
    }
    return null;
}

async function montarCatalogoLive(options = {}) {
    const estatico = lerCatalogoEstatico();
    const catalogo = await collectLiveCatalog({
        existingCatalog: estatico,
        ftpTimeoutMs: options.ftpTimeoutMs || 7000,
        httpTimeoutMs: options.httpTimeoutMs || 7000
    });
    return catalogo;
}

module.exports = async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
    res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=600, stale-while-revalidate=1800');
    if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }
    if (req.method !== 'GET') {
        res.writeHead(405, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Método não permitido' }));
        return;
    }
    try {
        const catalogo = await montarCatalogoLive();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: true, catalogo }));
    } catch (err) {
        const estatico = lerCatalogoEstatico();
        if (estatico) {
            res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ success: true, catalogo: estatico, fallback: true }));
            return;
        }
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
    }
};

module.exports.montarCatalogoLive = montarCatalogoLive;
module.exports.lerCatalogoEstatico = lerCatalogoEstatico;
module.exports.parseSiasusReadme = parseSiasusReadme;
