const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PUBLIC_AUTO = path.join('code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
const ENCRYPTED_DIR = path.join('data', 'cnes-encrypted');
const SCOPE = '210120';

function sha256(bytes) {
    return crypto.createHash('sha256').update(bytes).digest('hex');
}

function canonicalize(value) {
    if (Array.isArray(value)) return value.map(canonicalize);
    if (value && typeof value === 'object') {
        const sorted = {};
        for (const key of Object.keys(value).sort()) {
            sorted[key] = canonicalize(value[key]);
        }
        return sorted;
    }
    return value;
}

function computeContentSha256(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return null;
    const { sourceFiles: _volatile, ...content } = snapshot;
    return sha256(Buffer.from(JSON.stringify(canonicalize(content)), 'utf8'));
}

function extractSafeSourceMeta(groups) {
    if (!groups || typeof groups !== 'object' || Array.isArray(groups)) return null;
    const meta = {};
    for (const [group, info] of Object.entries(groups).sort(([a], [b]) => a.localeCompare(b))) {
        if (!info || typeof info !== 'object') continue;
        const filename = typeof info.filename === 'string' ? info.filename.trim() : '';
        if (!filename) continue;
        meta[group] = {
            filename,
            size: typeof info.size === 'number' ? info.size : null,
            modified: typeof info.modified === 'string' ? info.modified.trim() : ''
        };
    }
    return Object.keys(meta).length > 0 ? meta : null;
}

function pruneOrphanBlobs(outputRoot, manifest) {
    const snapshotsRoot = path.join(outputRoot, 'snapshots');
    if (!fs.existsSync(snapshotsRoot)) return;
    const referenced = new Set();
    for (const entry of Object.values(manifest.competencies || {})) {
        const resolved = containedPath(outputRoot, entry?.blob?.path);
        if (resolved) referenced.add(resolved);
    }
    for (const dirent of fs.readdirSync(snapshotsRoot, { withFileTypes: true })) {
        const childPath = path.join(snapshotsRoot, dirent.name);
        if (dirent.isDirectory()) {
            for (const file of fs.readdirSync(childPath, { withFileTypes: true })) {
                if (!file.isFile() || !file.name.endsWith('.json.enc')) continue;
                const fullPath = path.resolve(childPath, file.name);
                if (!referenced.has(fullPath)) {
                    fs.unlinkSync(fullPath);
                }
            }
            if (fs.readdirSync(childPath).length === 0) {
                fs.rmdirSync(childPath);
            }
        } else if (dirent.isFile() && dirent.name.endsWith('.json.enc')) {
            const fullPath = path.resolve(childPath);
            if (!referenced.has(fullPath)) {
                fs.unlinkSync(fullPath);
            }
        }
    }
}

function keyBytes(key) {
    if (Buffer.isBuffer(key) && key.length === 32) return key;
    const value = String(key || '').trim();
    if (!/^[0-9a-f]{64}$/i.test(value)) throw new Error('CNES_SNAPSHOT_KEY deve ter 64 caracteres hexadecimais');
    return Buffer.from(value, 'hex');
}

function containedPath(base, relative) {
    if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)) return null;
    const resolved = path.resolve(base, relative);
    const diff = path.relative(path.resolve(base), resolved);
    return diff && diff !== '..' && !diff.startsWith(`..${path.sep}`) && !path.isAbsolute(diff) ? resolved : null;
}

function readJson(file) {
    try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
    catch (_error) { return null; }
}

function checkPublicSource(bytes, expectedCompetence, counts) {
    const data = JSON.parse(bytes.toString('utf8'));
    if (String(data.codigoIbge) !== SCOPE || String(data.competencia) !== expectedCompetence ||
        !Array.isArray(data.estabelecimentos)) throw new Error(`Escopo CNES inválido: ${expectedCompetence}`);
    const links = data.estabelecimentos.flatMap(item => item.profissionais || []);
    if (links.some(item => Object.hasOwn(item, 'portaria134') || Object.hasOwn(item, 'portaria134Fonte'))) {
        throw new Error(`Portaria 134 sem proveniência oficial em ${expectedCompetence}`);
    }
    if (counts && (data.estabelecimentos.length !== counts.establishments || links.length !== counts.professional_links)) {
        throw new Error(`Contagens CNES divergentes em ${expectedCompetence}`);
    }
    return data;
}

function decryptBlob(bytes, key, competence) {
    const envelope = JSON.parse(bytes.toString('utf8'));
    if (envelope.version !== 1 || envelope.algorithm !== 'aes-256-gcm' ||
        !/^[0-9a-f]{24}$/i.test(envelope.iv || '') || !/^[0-9a-f]{32}$/i.test(envelope.tag || '') ||
        typeof envelope.ciphertext !== 'string') throw new Error('Envelope CNES inválido');
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBytes(key), Buffer.from(envelope.iv, 'hex'));
    decipher.setAAD(Buffer.from(competence, 'ascii'));
    decipher.setAuthTag(Buffer.from(envelope.tag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, 'base64')), decipher.final()]);
}

function encryptedManifestValid(manifest) {
    return manifest && manifest.schema_version === 1 &&
        manifest.scope?.municipality_ibge === SCOPE &&
        manifest.competencies && !Array.isArray(manifest.competencies) &&
        typeof manifest.competencies === 'object';
}

function readEncryptedCatalog({ root = process.cwd() } = {}) {
    const manifest = readJson(path.join(root, ENCRYPTED_DIR, 'manifest.json'));
    return encryptedManifestValid(manifest) ? manifest : null;
}

async function readEncryptedSnapshotDetails({ root = process.cwd(), competence, key = process.env.CNES_SNAPSHOT_KEY } = {}) {
    try {
        const manifest = readEncryptedCatalog({ root });
        if (!manifest) return null;
        const selected = String(competence || manifest.active_competence || '');
        if (!/^\d{6}$/.test(selected)) return null;
        const entry = manifest.competencies[selected];
        if (entry?.status !== 'published' || !entry.blob || !/^[a-f0-9]{64}$/.test(entry.blob.sha256 || '')) return null;
        const file = containedPath(path.join(root, ENCRYPTED_DIR), entry.blob.path);
        if (!file) return null;
        const bytes = fs.readFileSync(file);
        if (sha256(bytes) !== entry.blob.sha256) return null;
        const clear = decryptBlob(bytes, key, selected);
        if (sha256(clear) !== entry.blob.source_sha256) return null;
        const snapshot = checkPublicSource(clear, selected, entry.counts);
        const competencies = Object.entries(manifest.competencies)
            .filter(([code, item]) => /^\d{6}$/.test(code) && item.status === 'published')
            .map(([code, item]) => ({ codigo: code, label: `${code.slice(4)}/${code.slice(0, 4)}`, vigente: code === manifest.active_competence, coverage: item.coverage, counts: item.counts }))
            .sort((a, b) => b.codigo.localeCompare(a.codigo));
        return { snapshot, competence: selected, competencies, manifest };
    } catch (_error) {
        return null;
    }
}

function verifyReusableEntry(outputRoot, entry, material, competence, expectedSourceSha256 = null, expectedContentSha256 = null) {
    if (entry?.status !== 'published' || !entry.blob || !/^[a-f0-9]{64}$/.test(entry.blob.sha256 || '')) return false;
    const storedSourceHash = entry.blob.source_sha256;
    if (!/^[a-f0-9]{64}$/.test(storedSourceHash || '')) return false;
    const exactSourceMatch = !expectedSourceSha256 || storedSourceHash === expectedSourceSha256;
    if (!exactSourceMatch && !expectedContentSha256) return false;
    const blobPath = containedPath(outputRoot, entry.blob.path);
    if (!blobPath) return false;
    try {
        const bytes = fs.readFileSync(blobPath);
        if (sha256(bytes) !== entry.blob.sha256) return false;
        const clear = decryptBlob(bytes, material, competence);
        if (sha256(clear) !== storedSourceHash) return false;
        const parsed = checkPublicSource(clear, competence, entry.counts);
        if (!exactSourceMatch) {
            const existingContentHash = entry.blob.content_sha256 || computeContentSha256(parsed);
            if (existingContentHash !== expectedContentSha256) return false;
        }
        return true;
    } catch (_error) {
        return false;
    }
}

function packageSnapshots({ root = process.cwd(), key = process.env.CNES_SNAPSHOT_KEY } = {}) {
    const material = keyBytes(key);
    const autoRoot = path.join(root, PUBLIC_AUTO);
    const sourceManifest = readJson(path.join(autoRoot, 'manifest.json'));
    if (!encryptedManifestValid(sourceManifest)) throw new Error('Manifesto CNES ST/PF ausente ou inválido');
    const outputRoot = path.join(root, ENCRYPTED_DIR);
    const previous = readEncryptedCatalog({ root });
    const result = {
        schema_version: 1,
        scope: { municipality_ibge: SCOPE, uf: 'MA' },
        active_competence: sourceManifest.active_competence,
        competencies: {}
    };
    if (previous?.competencies) {
        for (const [competence, prevEntry] of Object.entries(previous.competencies).sort(([a], [b]) => a.localeCompare(b))) {
            if (!/^\d{6}$/.test(competence) || Object.hasOwn(sourceManifest.competencies, competence)) continue;
            if (verifyReusableEntry(outputRoot, prevEntry, material, competence)) {
                result.competencies[competence] = prevEntry;
            }
        }
    }
    for (const [competence, entry] of Object.entries(sourceManifest.competencies).sort(([a], [b]) => a.localeCompare(b))) {
        if (!/^\d{6}$/.test(competence) || entry.status !== 'published') continue;
        const sourcePath = containedPath(autoRoot, entry.snapshot?.path);
        if (!sourcePath || !/^[a-f0-9]{64}$/.test(entry.snapshot?.sha256 || '')) throw new Error(`Snapshot CNES inválido: ${competence}`);
        const clear = fs.readFileSync(sourcePath);
        const clearHash = sha256(clear);
        if (clearHash !== entry.snapshot.sha256) throw new Error(`Hash CNES diverge: ${competence}`);
        const parsedSnapshot = checkPublicSource(clear, competence, entry.counts);
        const contentHash = computeContentSha256(parsedSnapshot);
        const prevEntry = previous?.competencies?.[competence];
        if (verifyReusableEntry(outputRoot, prevEntry, material, competence, clearHash, contentHash)) {
            result.competencies[competence] = prevEntry;
            continue;
        }
        const iv = crypto.randomBytes(12);
        const cipher = crypto.createCipheriv('aes-256-gcm', material, iv);
        cipher.setAAD(Buffer.from(competence, 'ascii'));
        const ciphertext = Buffer.concat([cipher.update(clear), cipher.final()]);
        const envelope = Buffer.from(JSON.stringify({ version: 1, algorithm: 'aes-256-gcm', iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'), ciphertext: ciphertext.toString('base64') }));
        const digest = sha256(envelope);
        const relative = `snapshots/${competence}/rev-${entry.revision}-${digest}.json.enc`;
        const target = containedPath(outputRoot, relative);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, envelope, { flag: 'wx' });
        const sourceMeta = extractSafeSourceMeta(entry.groups);
        const nextEntry = {
            status: 'published', revision: entry.revision, published_at: entry.published_at,
            source: entry.source,
            blob: { path: relative, sha256: digest, source_sha256: clearHash, content_sha256: contentHash },
            counts: entry.counts, coverage: entry.coverage
        };
        if (sourceMeta) {
            nextEntry.source_meta = sourceMeta;
        }
        result.competencies[competence] = nextEntry;
    }
    if (!result.competencies[sourceManifest.active_competence]) throw new Error('Competência ativa CNES não publicada');
    result.active_competence = Object.keys(result.competencies).sort().at(-1);
    fs.mkdirSync(outputRoot, { recursive: true });
    const temporary = path.join(outputRoot, `.manifest-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
        fs.writeFileSync(temporary, JSON.stringify(result, null, 2), { flag: 'wx' });
        fs.renameSync(temporary, path.join(outputRoot, 'manifest.json'));
    } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
    pruneOrphanBlobs(outputRoot, result);
    return result;
}

module.exports = { packageSnapshots, readEncryptedSnapshotDetails, readEncryptedCatalog, computeContentSha256 };
