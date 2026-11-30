const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const {
    startCnesSyncScheduler,
    resolveCnesPython,
    resolveSnapshotKey,
    readSyncStatus
} = require('../lib/cnes-sync-scheduler');

test('encontra Python local do worker e respeita configuração explícita', () => {
    const rootDir = path.resolve(__dirname, '..');
    const expected = path.join(rootDir, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
    assert.equal(resolveCnesPython({ rootDir, configured: '', exists: candidate => candidate === expected }), expected);
    assert.equal(resolveCnesPython({ rootDir, configured: 'custom-python', exists: () => false }), 'custom-python');
});

test('executa sync sem shell e evita ciclos simultâneos', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-basic-'));
    try {
        const calls = [];
        const children = [];
        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            spawnProcess: (command, args, options) => {
                calls.push({ command, args, options });
                const child = new EventEmitter();
                children.push(child);
                return child;
            }
        });

        const first = scheduler.run();
        assert.equal(scheduler.getStatus().running, true);
        const overlapping = await scheduler.run();
        assert.equal(overlapping, false);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].command, 'python-test');
        assert.equal(calls[0].args[1], 'sync');
        assert.equal(calls[0].options.shell, false);
        assert.equal(calls[0].options.windowsHide, true);
        children[0].emit('close', 0);
        assert.equal(await first, true);
        assert.equal(scheduler.getStatus().running, false);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('falha de sync é reportada e permite novo ciclo', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-retry-'));
    try {
        const children = [];
        const errors = [];
        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            logger: { error: message => errors.push(message), warn: () => {} },
            spawnProcess: () => {
                const child = new EventEmitter();
                children.push(child);
                return child;
            }
        });

        const first = scheduler.run();
        children[0].emit('close', 2);
        assert.equal(await first, false);
        assert.equal(errors.length, 1);
        const second = scheduler.run();
        children[1].emit('close', 0);
        assert.equal(await second, true);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('requer Python configurado antes de agendar', () => {
    assert.throws(() => startCnesSyncScheduler({
        rootDir: path.resolve(__dirname, '..'),
        python: '',
        runOnStart: false
    }), /CNES_PYTHON/);
});

test('resolveSnapshotKey valida variável de ambiente e fallback em .snapshot-key', () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-key-'));
    try {
        const envKey = 'b'.repeat(64);
        const fileKey = 'c'.repeat(64);
        assert.equal(resolveSnapshotKey({ rootDir, configured: ` ${envKey} ` }), envKey);
        assert.equal(resolveSnapshotKey({ rootDir, configured: 'curta' }), null);

        fs.mkdirSync(path.join(rootDir, 'data', 'cnes'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'data', 'cnes', '.snapshot-key'), `${fileKey}\n`);
        assert.equal(resolveSnapshotKey({ rootDir, configured: '' }), fileKey);

        fs.writeFileSync(path.join(rootDir, 'data', 'cnes', '.snapshot-key'), 'invalida');
        assert.equal(resolveSnapshotKey({ rootDir, configured: '' }), null);
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('grava sync-status.json e aciona empacotamento cifrado ao publicar nova competência', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-'));
    try {
        fs.mkdirSync(path.join(rootDir, 'data', 'cnes'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'data', 'cnes', '.snapshot-key'), 'a'.repeat(64));
        const packagedCalls = [];

        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            packageSnapshotsFn: opts => {
                packagedCalls.push(opts);
                return { active_competence: '202610', competencies: { '202610': {} } };
            },
            spawnProcess: () => {
                const child = new EventEmitter();
                child.stdout = new PassThrough();
                child.stderr = new PassThrough();
                process.nextTick(() => {
                    child.stdout.end(JSON.stringify({
                        status: 'published',
                        competence: '202610',
                        revision: 1,
                        source: 'DATASUS_S3_MIRROR'
                    }) + '\n');
                    child.stderr.end();
                    child.emit('close', 0);
                });
                return child;
            }
        });

        const ok = await scheduler.run();
        assert.equal(ok, true);
        assert.equal(packagedCalls.length, 1);
        assert.equal(packagedCalls[0].key, 'a'.repeat(64));

        const status = readSyncStatus(rootDir);
        assert.equal(status.status, 'published');
        assert.equal(status.activeCompetence, '202610');
        assert.equal(status.sourceOrigin, 'DATASUS_S3_MIRROR');
        assert.equal(status.packaged, true);
        assert.equal(status.changed, true);
        assert.ok(status.lastCheckAt);
        assert.ok(status.lastSuccessAt);
        assert.deepEqual(scheduler.getStatus(), status);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('empacota automaticamente quando worker retorna unchanged mas encrypted está defasado', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-stale-'));
    try {
        fs.mkdirSync(path.join(rootDir, 'data', 'cnes'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'data', 'cnes', '.snapshot-key'), 'd'.repeat(64));

        const autoDir = path.join(rootDir, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
        fs.mkdirSync(autoDir, { recursive: true });
        fs.writeFileSync(path.join(autoDir, 'manifest.json'), JSON.stringify({
            schema_version: 1,
            scope: { municipality_ibge: '210120', uf: 'MA' },
            active_competence: '202610',
            competencies: {
                '202610': { status: 'published', revision: 1 }
            }
        }));

        const encDir = path.join(rootDir, 'data', 'cnes-encrypted');
        fs.mkdirSync(encDir, { recursive: true });
        fs.writeFileSync(path.join(encDir, 'manifest.json'), JSON.stringify({
            schema_version: 1,
            scope: { municipality_ibge: '210120', uf: 'MA' },
            active_competence: '202609',
            competencies: {
                '202609': { status: 'published', revision: 1 }
            }
        }));

        const packagedCalls = [];
        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            packageSnapshotsFn: opts => {
                packagedCalls.push(opts);
                return { active_competence: '202610', competencies: { '202610': {} } };
            },
            spawnProcess: () => {
                const child = new EventEmitter();
                child.stdout = new PassThrough();
                child.stderr = new PassThrough();
                process.nextTick(() => {
                    child.stdout.end(JSON.stringify({
                        status: 'unchanged',
                        competence: '202610',
                        revision: 1,
                        source: 'DATASUS_FTP'
                    }) + '\n');
                    child.stderr.end();
                    child.emit('close', 0);
                });
                return child;
            }
        });

        const ok = await scheduler.run();
        assert.equal(ok, true);
        assert.equal(packagedCalls.length, 1);
        const status = readSyncStatus(rootDir);
        assert.equal(status.status, 'unchanged');
        assert.equal(status.changed, false);
        assert.equal(status.packaged, true);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('registra aviso quando chave cifrada está ausente sem falhar o ciclo', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-nokey-'));
    try {
        const warnings = [];
        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            snapshotKey: '',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            logger: { error: () => {}, warn: msg => warnings.push(msg) },
            spawnProcess: () => {
                const child = new EventEmitter();
                child.stdout = new PassThrough();
                child.stderr = new PassThrough();
                process.nextTick(() => {
                    child.stdout.end(JSON.stringify({
                        status: 'republished',
                        competence: '202610',
                        revision: 2,
                        source: 'DATASUS_S3_MIRROR'
                    }) + '\n');
                    child.stderr.end();
                    child.emit('close', 0);
                });
                return child;
            }
        });

        const ok = await scheduler.run();
        assert.equal(ok, true);
        assert.equal(warnings.length, 1);
        const status = readSyncStatus(rootDir);
        assert.equal(status.status, 'republished');
        assert.equal(status.changed, true);
        assert.equal(status.packaged, false);
        assert.match(status.packageWarning, /CNES_SNAPSHOT_KEY/i);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});

test('registra falha em sync-status.json sem quebrar e preserva competência anterior quando worker retorna erro', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-sched-err-'));
    try {
        fs.mkdirSync(path.join(rootDir, 'data', 'cnes'), { recursive: true });
        fs.writeFileSync(path.join(rootDir, 'data', 'cnes', 'sync-status.json'), JSON.stringify({
            status: 'published',
            activeCompetence: '202609',
            revision: 1,
            sourceOrigin: 'DATASUS_FTP',
            lastSuccessAt: '2026-11-29T10:00:00.000Z'
        }));

        const scheduler = startCnesSyncScheduler({
            rootDir,
            python: 'python-test',
            runOnStart: false,
            setIntervalFn: () => 1,
            clearIntervalFn: () => {},
            logger: { error: () => {}, warn: () => {} },
            spawnProcess: () => {
                const child = new EventEmitter();
                child.stdout = new PassThrough();
                child.stderr = new PassThrough();
                process.nextTick(() => {
                    child.stdout.end();
                    child.stderr.end('{"status":"failed","error":"FTP e mirror indisponíveis"}\n');
                    child.emit('close', 2);
                });
                return child;
            }
        });

        const ok = await scheduler.run();
        assert.equal(ok, false);
        const status = readSyncStatus(rootDir);
        assert.equal(status.status, 'failed');
        assert.equal(status.activeCompetence, '202609');
        assert.equal(status.lastSuccessAt, '2026-11-29T10:00:00.000Z');
        assert.match(status.lastError, /indisponíveis/);
        scheduler.stop();
    } finally {
        fs.rmSync(rootDir, { recursive: true, force: true });
    }
});
