#!/usr/bin/env node
/**
 * FPA ARGOS — Sincronizador Automático do Portal Oficial SIASUS & SIGTAP
 *
 * Modos de execução:
 *   node scripts/sync_siasus_portal.js --dry-run       (consulta live sem gravar nem subir assets)
 *   node scripts/sync_siasus_portal.js --catalog-only  (atualiza apenas siasus_catalogo.json)
 *   GITHUB_TOKEN=... node scripts/sync_siasus_portal.js (espelha novos/alterados na GitHub Release + atualiza catálogo)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { collectLiveCatalog, DEFAULT_RELEASE_REPO, DEFAULT_RELEASE_TAG } = require('../lib/siasus-portal-catalog');
const { downloadToFile, formatBytes } = require('../lib/datasus-ftp-client');

const CATALOG_PATH = path.resolve(__dirname, '../code_sandbox_light_git_fe61910d_1781185357/siasus_data/siasus_catalogo.json');
const ARGS = new Set(process.argv.slice(2));
const DRY_RUN = ARGS.has('--dry-run');
const CATALOG_ONLY = ARGS.has('--catalog-only');
const REPO = process.env.GITHUB_REPOSITORY || DEFAULT_RELEASE_REPO;
const TAG = process.env.SIASUS_RELEASE_TAG || DEFAULT_RELEASE_TAG;
const TOKEN = process.env.GITHUB_TOKEN || '';

async function ghRequest(url, options = {}) {
    const headers = {
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'FPA-ARGOS-SiasusSync/4.0',
        ...(TOKEN ? { 'Authorization': `Bearer ${TOKEN}` } : {}),
        ...(options.headers || {})
    };
    const resp = await fetch(url, { ...options, headers });
    if (resp.status === 204) return null;
    const text = await resp.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (e) {}
    if (!resp.ok) {
        const err = new Error(`GitHub API HTTP ${resp.status} em ${url}: ${text.slice(0, 300)}`);
        err.status = resp.status;
        throw err;
    }
    return json;
}

async function ensureRelease() {
    const tagUrl = `https://api.github.com/repos/${REPO}/releases/tags/${encodeURIComponent(TAG)}`;
    try {
        return await ghRequest(tagUrl);
    } catch (err) {
        if (err.status !== 404) throw err;
        console.log(`[sync] Criando GitHub Release "${TAG}" em ${REPO}...`);
        return await ghRequest(`https://api.github.com/repos/${REPO}/releases`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                tag_name: TAG,
                name: 'SIASUS & DATASUS Mirror (Automático)',
                body: 'Espelho HTTPS automatizado dos sistemas oficiais do portal https://sia.datasus.gov.br/versao/versao.php (APAC, BPA, DE-PARA, FPO, RAAS, SIA, VERSIA, AUTORIZADOR/SISSA e Utilitários). Atualizado automaticamente pelo FPA ARGOS.',
                draft: false,
                prerelease: false
            })
        });
    }
}

async function deleteReleaseAsset(assetId) {
    await ghRequest(`https://api.github.com/repos/${REPO}/releases/assets/${assetId}`, {
        method: 'DELETE'
    });
}

async function uploadReleaseAsset(releaseId, assetName, localFilePath) {
    const uploadUrl = `https://uploads.github.com/repos/${REPO}/releases/${releaseId}/assets?name=${encodeURIComponent(assetName)}`;
    const fileBuf = fs.readFileSync(localFilePath);
    return await ghRequest(uploadUrl, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(fileBuf.length)
        },
        body: fileBuf
    });
}

async function main() {
    console.log(`[sync] Coletando catálogo live do portal DATASUS + SIGTAP (dryRun=${DRY_RUN})...`);
    let existingCatalog = null;
    try {
        if (fs.existsSync(CATALOG_PATH)) {
            existingCatalog = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
        }
    } catch (e) {
        console.warn('[sync] Aviso ao ler catálogo anterior:', e.message);
    }

    const catalogo = await collectLiveCatalog({
        existingCatalog,
        releaseRepo: REPO,
        releaseTag: TAG,
        ftpTimeoutMs: 15000,
        httpTimeoutMs: 12000
    });

    console.log(`[sync] Origem: ${catalogo.origem} | Categorias online: ${catalogo.resumo.sistemasOnline}/${catalogo.resumo.totalCategorias} | Total arquivos: ${catalogo.resumo.totalArquivos}`);
    for (const [slug, cat] of Object.entries(catalogo.categorias)) {
        const ativos = (cat.itens || []).filter(i => !i.legado).length;
        const legados = (cat.itens || []).filter(i => i.legado).length;
        console.log(`  - ${slug.padEnd(16)} status=${String(cat.status).padEnd(20)} ativos=${ativos} legados=${legados} origem=${cat.origem}`);
    }

    if (DRY_RUN) {
        console.log('[sync] --dry-run finalizado sem alterações.');
        return;
    }

    // Espelhamento automático na GitHub Release se GITHUB_TOKEN estiver presente e não for --catalog-only
    if (TOKEN && !CATALOG_ONLY) {
        const release = await ensureRelease();
        const assetsByName = new Map();
        (release.assets || []).forEach(a => assetsByName.set(a.name, a));

        const activeAssetNames = new Set();
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-siasus-'));
        let uploadedCount = 0;
        let reusedCount = 0;
        let failedCount = 0;

        try {
            for (const cat of Object.values(catalogo.categorias)) {
                if (!cat || !Array.isArray(cat.itens)) continue;
                for (const item of cat.itens) {
                    if (!item.mirrorEligible || !item.caminhoFtp || !item.assetName) continue;
                    activeAssetNames.add(item.assetName);

                    const existingAsset = assetsByName.get(item.assetName);
                    if (existingAsset && (!item.tamanhoBytes || existingAsset.size === item.tamanhoBytes)) {
                        item.urlEspelho = existingAsset.browser_download_url;
                        item.urlDownload = existingAsset.browser_download_url;
                        reusedCount++;
                        continue;
                    }

                    const localTmp = path.join(tmpDir, item.assetName);
                    try {
                        console.log(`[sync] Baixando do FTP oficial: ${item.caminhoFtp} (${item.tamanhoFormatado})...`);
                        const dl = await downloadToFile(item.caminhoFtp, localTmp, { timeoutMs: 90000 });
                        if (existingAsset) {
                            await deleteReleaseAsset(existingAsset.id);
                        }
                        console.log(`[sync] Publicando asset na Release: ${item.assetName} (${formatBytes(dl.bytes)})...`);
                        const uploaded = await uploadReleaseAsset(release.id, item.assetName, localTmp);
                        item.tamanhoBytes = dl.bytes;
                        item.tamanhoFormatado = formatBytes(dl.bytes);
                        item.urlEspelho = uploaded.browser_download_url;
                        item.urlDownload = uploaded.browser_download_url;
                        assetsByName.set(item.assetName, uploaded);
                        uploadedCount++;
                    } catch (itemErr) {
                        failedCount++;
                        console.warn(`[sync] Falha ao espelhar ${item.caminhoFtp}: ${itemErr.message}`);
                    } finally {
                        try { if (fs.existsSync(localTmp)) fs.unlinkSync(localTmp); } catch (e) {}
                    }
                }
            }

            // Remover assets antigos que saíram da retenção (exceto histórico BPA ainda listado)
            const bpaAssetNames = new Set((catalogo.bpa || []).map(b => b.assetName).filter(Boolean));
            for (const asset of (release.assets || [])) {
                if (!activeAssetNames.has(asset.name) && !bpaAssetNames.has(asset.name)) {
                    try {
                        console.log(`[sync] Removendo asset obsoleto da Release: ${asset.name}`);
                        await deleteReleaseAsset(asset.id);
                    } catch (delErr) {
                        console.warn(`[sync] Aviso ao remover asset obsoleto ${asset.name}:`, delErr.message);
                    }
                }
            }
        } finally {
            try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
        }

        // Sincronizar referências legadas (bpa / bdsia) com os links atualizados das categorias
        catalogo.bpa = (catalogo.categorias.bpa?.itens || []).filter(i => i.tipo === 'bpa');
        catalogo.bdsia = (catalogo.categorias.sia?.itens || []).filter(i => i.tipo === 'bdsia');

        console.log(`[sync] Release atualizada: ${uploadedCount} enviados, ${reusedCount} reaproveitados, ${failedCount} falhas.`);
    } else {
        console.log('[sync] Executando atualização de catálogo sem upload de Release (sem GITHUB_TOKEN ou --catalog-only).');
    }

    fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
    fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalogo, null, 2), 'utf8');
    console.log(`[sync] Catálogo salvo em ${CATALOG_PATH}`);
}

main().catch(err => {
    console.error('[sync] Erro fatal:', err);
    process.exit(1);
});
