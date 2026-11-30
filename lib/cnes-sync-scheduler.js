const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { packageSnapshots, readEncryptedCatalog } = require('./cnes-encrypted-store');
const { readPublishedSnapshotDetails } = require('./cnes-snapshot-store');

const PUBLIC_AUTO_MANIFEST = path.join('code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto', 'manifest.json');
const SYNC_STATUS_RELATIVE = path.join('data', 'cnes', 'sync-status.json');
const SNAPSHOT_KEY_RELATIVE = path.join('data', 'cnes', '.snapshot-key');

function validHexKey(value) {
    const trimmed = String(value || '').trim();
    return /^[0-9a-f]{64}$/i.test(trimmed) ? trimmed : null;
}

/** Resolve the Python interpreter path used by the CNES sync worker. */
function resolveCnesPython({ rootDir, configured = process.env.CNES_PYTHON, exists = fs.existsSync } = {}) {
    if (configured && String(configured).trim()) return String(configured).trim();
    if (!rootDir) return null;
    const candidate = process.platform === 'win32'
        ? path.join(rootDir, '.venv', 'Scripts', 'python.exe')
        : path.join(rootDir, '.venv', 'bin', 'python');
    return exists(candidate) ? candidate : null;
}

/** Resolve the 64-hex-char AES-256-GCM snapshot packaging key from env or local key file. */
function resolveSnapshotKey({
    rootDir,
    configured = process.env.CNES_SNAPSHOT_KEY,
    exists = fs.existsSync,
    readFile = fs.readFileSync
} = {}) {
    const explicit = validHexKey(configured);
    if (explicit) return explicit;
    if (!rootDir) return null;
    const keyPath = path.join(rootDir, SNAPSHOT_KEY_RELATIVE);
    try {
        if (!exists(keyPath)) return null;
        return validHexKey(readFile(keyPath, 'utf8'));
    } catch (_error) {
        return null;
    }
}

function defaultSyncStatus() {
    return {
        lastCheckAt: null,
        lastSuccessAt: null,
        nextCheckAt: null,
        running: false,
        status: null,
        activeCompetence: null,
        revision: null,
        sourceOrigin: null,
        changed: false,
        packaged: false,
        packageWarning: null,
        lastError: null
    };
}

function readJsonSafe(filePath) {
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
    } catch (_error) {
        return null;
    }
}

/** Read the persisted operational CNES sync status from disk, returning defaults if absent. */
function readSyncStatus(rootDir) {
    if (!rootDir) return defaultSyncStatus();
    const parsed = readJsonSafe(path.join(rootDir, SYNC_STATUS_RELATIVE));
    return parsed ? { ...defaultSyncStatus(), ...parsed } : defaultSyncStatus();
}

function writeSyncStatus(rootDir, payload, logger) {
    if (!rootDir) return;
    const target = path.join(rootDir, SYNC_STATUS_RELATIVE);
    const dir = path.dirname(target);
    const temporary = path.join(dir, `.sync-status-${process.pid}-${crypto.randomBytes(4).toString('hex')}.tmp`);
    try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(temporary, JSON.stringify(payload, null, 2), { flag: 'wx' });
        fs.renameSync(temporary, target);
    } catch (error) {
        logger?.warn?.(`Não foi possível gravar sync-status.json: ${error.message}`);
    } finally {
        if (fs.existsSync(temporary)) {
            try { fs.unlinkSync(temporary); } catch (_cleanupError) { /* ignore cleanup errors */ }
        }
    }
}

function encryptedNeedsSync(rootDir) {
    const publicManifest = readJsonSafe(path.join(rootDir, PUBLIC_AUTO_MANIFEST));
    if (!publicManifest || !publicManifest.active_competence ||
        !publicManifest.competencies || Array.isArray(publicManifest.competencies)) {
        return false;
    }
    const encryptedCatalog = readEncryptedCatalog({ root: rootDir });
    if (!encryptedCatalog) return true;
    if (String(encryptedCatalog.active_competence || '') !== String(publicManifest.active_competence || '')) {
        return true;
    }
    for (const [competence, entry] of Object.entries(publicManifest.competencies)) {
        if (!/^\d{6}$/.test(competence) || entry?.status !== 'published') continue;
        const encryptedEntry = encryptedCatalog.competencies?.[competence];
        if (!encryptedEntry || encryptedEntry.status !== 'published') return true;
        if (Number(encryptedEntry.revision) !== Number(entry.revision)) return true;
        if (entry.snapshot?.sha256 && encryptedEntry.blob?.source_sha256 !== entry.snapshot.sha256) return true;
    }
    return false;
}

function parseJsonOutput(text) {
    const trimmed = String(text || '').trim();
    if (!trimmed) return null;
    try {
        const direct = JSON.parse(trimmed);
        return direct && typeof direct === 'object' && !Array.isArray(direct) ? direct : null;
    } catch (_error) {
        const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i -= 1) {
            try {
                const parsed = JSON.parse(lines[i]);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed;
            } catch (_lineError) {
                // ignore non-JSON log lines
            }
        }
        return null;
    }
}

function extractErrorMessage({ code, stdoutText, stderrText, parsedStdout }) {
    const parsedStderr = parseJsonOutput(stderrText);
    if (parsedStderr && typeof parsedStderr.error === 'string' && parsedStderr.error.trim()) {
        return parsedStderr.error.trim();
    }
    const trimmedStderr = String(stderrText || '').trim();
    if (trimmedStderr) return trimmedStderr;
    if (parsedStdout && typeof parsedStdout.error === 'string' && parsedStdout.error.trim()) {
        return parsedStdout.error.trim();
    }
    return `código ${code}`;
}

function tryReadPublishedMetadata(rootDir) {
    try {
        const details = readPublishedSnapshotDetails(rootDir);
        if (!details) return {};
        const entry = details.manifest?.competencies?.[details.competence];
        return {
            competence: details.competence || null,
            revision: entry?.revision ?? null,
            source: entry?.source || null
        };
    } catch (_error) {
        return {};
    }
}

function attachStreamCollector(stream, onData) {
    if (!stream || typeof stream.on !== 'function') return;
    if (typeof stream.setEncoding === 'function') stream.setEncoding('utf8');
    stream.on('data', chunk => {
        onData(typeof chunk === 'string' ? chunk : chunk.toString('utf8'));
    });
}

/** Start the periodic CNES sync scheduler with status persistence and encrypted packaging. */
function startCnesSyncScheduler({
    rootDir,
    python = process.env.CNES_PYTHON,
    intervalMs = 24 * 60 * 60 * 1000,
    runOnStart = true,
    spawnProcess = spawn,
    setIntervalFn = setInterval,
    clearIntervalFn = clearInterval,
    packageSnapshotsFn = packageSnapshots,
    snapshotKey,
    logger = console
} = {}) {
    if (!rootDir) throw new Error('rootDir é obrigatório para o CNES sync');
    if (!python) throw new Error('Defina CNES_PYTHON para habilitar a sincronização CNES');
    if (!Number.isSafeInteger(intervalMs) || intervalMs < 60_000) {
        throw new Error('intervalMs deve ser pelo menos 60000');
    }

    const worker = path.join(rootDir, 'workers', 'cnes-sync', 'cnes_sync.py');
    let running = false;
    let stopped = false;
    let currentStatus = { ...readSyncStatus(rootDir), running: false };

    function run() {
        if (running || stopped) return Promise.resolve(false);
        running = true;
        const startedAt = new Date().toISOString();
        const previous = readSyncStatus(rootDir);
        currentStatus = {
            ...previous,
            running: true,
            lastCheckAt: startedAt,
            nextCheckAt: new Date(Date.now() + intervalMs).toISOString()
        };
        writeSyncStatus(rootDir, currentStatus, logger);

        return new Promise(resolve => {
            let settled = false;
            let stdoutText = '';
            let stderrText = '';

            function finish(ok, errorMessage, parsedStdout) {
                if (settled) return;
                settled = true;
                running = false;
                const completedAt = new Date().toISOString();
                const nextCheckAt = new Date(Date.now() + intervalMs).toISOString();

                if (!ok) {
                    currentStatus = {
                        ...previous,
                        lastCheckAt: startedAt,
                        lastSuccessAt: previous.lastSuccessAt ?? null,
                        nextCheckAt,
                        running: false,
                        status: 'failed',
                        activeCompetence: previous.activeCompetence ?? null,
                        revision: previous.revision ?? null,
                        sourceOrigin: previous.sourceOrigin ?? null,
                        changed: false,
                        packaged: false,
                        lastError: String(errorMessage || 'erro desconhecido')
                    };
                    writeSyncStatus(rootDir, currentStatus, logger);
                    logger.error(`Sincronização CNES falhou: ${errorMessage}`);
                    resolve(false);
                    return;
                }

                const status = parsedStdout?.status ? String(parsedStdout.status) : 'unchanged';
                const changed = status === 'published' || status === 'republished';
                const fallbackMeta = tryReadPublishedMetadata(rootDir);
                const activeCompetence = parsedStdout?.competence || fallbackMeta.competence || previous.activeCompetence || null;
                const revision = parsedStdout?.revision ?? fallbackMeta.revision ?? previous.revision ?? null;
                const sourceOrigin = parsedStdout?.source || fallbackMeta.source || previous.sourceOrigin || null;

                let packaged = false;
                let packageWarning = null;
                if (changed || encryptedNeedsSync(rootDir)) {
                    const key = resolveSnapshotKey({
                        rootDir,
                        ...(snapshotKey !== undefined ? { configured: snapshotKey } : {})
                    });
                    if (!key) {
                        packageWarning = 'CNES_SNAPSHOT_KEY ausente ou inválida; empacotamento cifrado ignorado';
                        logger.warn?.(`Empacotamento cifrado CNES ignorado: ${packageWarning}`);
                    } else {
                        try {
                            packageSnapshotsFn({ root: rootDir, key });
                            packaged = true;
                        } catch (pkgError) {
                            packageWarning = pkgError?.message || String(pkgError);
                            logger.warn?.(`Empacotamento cifrado CNES falhou: ${packageWarning}`);
                        }
                    }
                }

                currentStatus = {
                    lastCheckAt: startedAt,
                    lastSuccessAt: completedAt,
                    nextCheckAt,
                    running: false,
                    status,
                    activeCompetence,
                    revision,
                    sourceOrigin,
                    changed,
                    packaged,
                    packageWarning,
                    lastError: null
                };
                writeSyncStatus(rootDir, currentStatus, logger);
                resolve(true);
            }

            try {
                const child = spawnProcess(python, [worker, 'sync'], {
                    cwd: rootDir,
                    shell: false,
                    windowsHide: true,
                    stdio: ['ignore', 'pipe', 'pipe']
                });
                attachStreamCollector(child?.stdout, chunk => { stdoutText += chunk; });
                attachStreamCollector(child?.stderr, chunk => { stderrText += chunk; });
                child.once('error', error => finish(false, error.message));
                child.once('close', code => {
                    const parsedStdout = parseJsonOutput(stdoutText);
                    if (code !== 0 || parsedStdout?.status === 'failed') {
                        finish(false, extractErrorMessage({ code, stdoutText, stderrText, parsedStdout }), parsedStdout);
                        return;
                    }
                    finish(true, null, parsedStdout);
                });
            } catch (error) {
                finish(false, error.message);
            }
        });
    }

    const timer = setIntervalFn(() => { void run(); }, intervalMs);
    if (typeof timer?.unref === 'function') timer.unref();
    if (runOnStart) queueMicrotask(() => { void run(); });

    return {
        run,
        stop() {
            stopped = true;
            clearIntervalFn(timer);
        },
        getStatus() {
            return { ...currentStatus, running };
        }
    };
}

module.exports = {
    startCnesSyncScheduler,
    resolveCnesPython,
    resolveSnapshotKey,
    readSyncStatus
};
