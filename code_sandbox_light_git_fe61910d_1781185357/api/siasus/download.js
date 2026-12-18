/**
 * FPA ARGOS — API Serverless: GET /api/siasus/download
 * Proxy inteligente de download/visualização para arquivos oficiais do SIASUS:
 * 1. Se mode=download e o arquivo já possui espelho HTTPS (GitHub Release / RenatoKR), redireciona (302) para CDN.
 * 2. Se mode=inline (prévia de PDF ou LEIAME.TXT) ou arquivo recém-lançado ainda sem espelho,
 *    faz download direto do FTP oficial ftp.datasus.gov.br via PASV.
 */
const path = require('path');
const { URL } = require('url');
const { validateRemotePath, downloadToBuffer, formatBytes } = require('../../../lib/datasus-ftp-client');
const { lerCatalogoEstatico } = require('./versoes');

const VERCEL_MAX_BYTES = 4.2 * 1024 * 1024; // Margem segura abaixo do limite de 4.5 MB da Vercel

function getMimeType(fileName) {
    const ext = path.extname(fileName).toLowerCase();
    if (ext === '.pdf') return 'application/pdf';
    if (ext === '.txt') return 'text/plain; charset=utf-8';
    if (ext === '.zip') return 'application/zip';
    if (ext === '.xls') return 'application/vnd.ms-excel';
    if (ext === '.xlsx') return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    if (ext === '.exe' || ext === '.dll') return 'application/x-msdownload';
    return 'application/octet-stream';
}

function findItemByFtpPath(catalogo, safePath) {
    if (!catalogo || !catalogo.categorias) return null;
    const target = safePath.toLowerCase();
    for (const cat of Object.values(catalogo.categorias)) {
        if (!cat || !Array.isArray(cat.itens)) continue;
        const found = cat.itens.find(it => it && it.caminhoFtp && it.caminhoFtp.toLowerCase() === target);
        if (found) return found;
    }
    return null;
}

module.exports = async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
    if (req.method === 'OPTIONS') { res.writeHead(200); res.end(); return; }
    if (req.method !== 'GET') {
        res.writeHead(405, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: 'Método não permitido' }));
        return;
    }

    let safePath;
    let mode = 'download';
    try {
        const parsedUrl = new URL(req.url, 'http://localhost');
        const rawPath = parsedUrl.searchParams.get('path') || '';
        mode = (parsedUrl.searchParams.get('mode') || 'download').toLowerCase();
        safePath = validateRemotePath(rawPath);
    } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: false, error: err.message }));
        return;
    }

    const fileName = path.basename(safePath);
    const isTxt = fileName.toLowerCase().endsWith('.txt');
    const isInline = mode === 'inline';

    // 1. Redirecionar para CDN HTTPS da Release quando mode=download e espelho já existir
    if (!isInline) {
        const estatico = lerCatalogoEstatico();
        const item = findItemByFtpPath(estatico, safePath);
        if (item && item.urlEspelho && item.urlEspelho.startsWith('https://')) {
            res.writeHead(302, { Location: item.urlEspelho, 'Cache-Control': 'public, max-age=300' });
            res.end();
            return;
        }
    }

    // 2. Streaming/buffer direto do FTP oficial do DATASUS
    const maxBytes = process.env.VERCEL ? VERCEL_MAX_BYTES : 0;
    try {
        const result = await downloadToBuffer(safePath, { timeoutMs: 25000, maxBytes });
        let payload = result.buffer;

        // Converter arquivos TXT do DATASUS (ISO-8859-1 / Windows-1252) para UTF-8 limpo na leitura inline
        if (isTxt && isInline) {
            payload = Buffer.from(payload.toString('latin1'), 'utf8');
        }

        const safeHeaderName = fileName.replace(/["\r\n]/g, '_');
        res.setHeader('Content-Type', getMimeType(fileName));
        res.setHeader('Content-Disposition', `${isInline ? 'inline' : 'attachment'}; filename="${safeHeaderName}"`);
        res.setHeader('Content-Length', payload.length);
        res.setHeader('Cache-Control', 'public, max-age=600');
        res.writeHead(200);
        res.end(payload);
    } catch (err) {
        if (err && err.code === 'FILE_TOO_LARGE') {
            res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({
                success: false,
                needsMirror: true,
                size: err.size ? formatBytes(err.size) : null,
                error: 'Este arquivo é grande (> 4 MB) e está aguardando o próximo ciclo automático do espelho HTTPS (GitHub Release).'
            }));
            return;
        }
        res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ success: false, error: `Falha ao obter ${fileName} do FTP oficial DATASUS: ${err.message}` }));
    }
};
