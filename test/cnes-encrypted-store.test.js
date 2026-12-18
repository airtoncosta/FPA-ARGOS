const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { packageSnapshots, readEncryptedSnapshotDetails, readEncryptedCatalog } = require('../lib/cnes-encrypted-store');

function inTemporaryRepository(callback) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'argos-cnes-encrypted-'));
    return Promise.resolve().then(() => callback(root)).finally(() => {
        const resolved = path.resolve(root);
        if (!resolved.startsWith(path.resolve(os.tmpdir()) + path.sep)) throw new Error('temporary path escaped');
        fs.rmSync(resolved, { recursive: true, force: true });
    });
}

function fixture(root) {
    const auto = path.join(root, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
    const relative = 'snapshots/202608/rev-1-source.json';
    const snapshot = {
        codigoIbge: '210120', competencia: '202608', estabelecimentos: [
            { cnes: '0123456', profissionais: [{ cns: '700000000000001', nome: 'ANA TESTE', cbo: '223505', chTotal: 40 }] }
        ]
    };
    const bytes = Buffer.from(JSON.stringify(snapshot));
    fs.mkdirSync(path.dirname(path.join(auto, relative)), { recursive: true });
    fs.writeFileSync(path.join(auto, relative), bytes);
    fs.writeFileSync(path.join(auto, 'manifest.json'), JSON.stringify({
        schema_version: 1, scope: { municipality_ibge: '210120', uf: 'MA' }, active_competence: '202608',
        competencies: { '202608': {
            revision: 1, status: 'published', published_at: '2026-09-18T00:00:00Z',
            source: 'DATASUS_FTP', snapshot: { path: relative, sha256: crypto.createHash('sha256').update(bytes).digest('hex') },
            counts: { establishments: 1, professionals: 1, professional_links: 1, quarantined: 0 },
            coverage: { st: true, pf: true }
        } }
    }));
    return snapshot;
}

test('packages identifiable CNES records encrypted and reads them with the correct key', async () => {
    await inTemporaryRepository(async root => {
        const expected = fixture(root);
        const key = crypto.randomBytes(32).toString('hex');
        const manifest = packageSnapshots({ root, key });
        const output = path.join(root, 'data', 'cnes-encrypted');
        const catalog = await readEncryptedCatalog({ root });
        const encrypted = fs.readFileSync(path.join(output, manifest.competencies['202608'].blob.path), 'utf8');
        assert.equal(encrypted.includes('700000000000001'), false);
        assert.equal(encrypted.includes('ANA TESTE'), false);
        assert.equal(JSON.stringify(catalog).includes('700000000000001'), false);
        const result = await readEncryptedSnapshotDetails({ root, competence: '202608', key });
        assert.deepEqual(result.snapshot, expected);
        assert.equal(result.competence, '202608');
    });
});

test('rejects tampered blobs and wrong keys without leaking data', async () => {
    await inTemporaryRepository(async root => {
        fixture(root);
        const key = crypto.randomBytes(32).toString('hex');
        const manifest = packageSnapshots({ root, key });
        const wrong = crypto.randomBytes(32).toString('hex');
        assert.equal(await readEncryptedSnapshotDetails({ root, competence: '202608', key: wrong }), null);
        const blob = path.join(root, 'data', 'cnes-encrypted', manifest.competencies['202608'].blob.path);
        fs.appendFileSync(blob, '\n');
        assert.equal(await readEncryptedSnapshotDetails({ root, competence: '202608', key }), null);
    });
});

test('does not package inferred Portaria 134 labels as official data', async () => {
    await inTemporaryRepository(root => {
        fixture(root);
        const auto = path.join(root, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
        const manifest = JSON.parse(fs.readFileSync(path.join(auto, 'manifest.json'), 'utf8'));
        const source = path.join(auto, manifest.competencies['202608'].snapshot.path);
        const data = JSON.parse(fs.readFileSync(source, 'utf8'));
        data.estabelecimentos[0].profissionais[0].portaria134 = 'SOBREPOSICAO';
        const bytes = Buffer.from(JSON.stringify(data));
        fs.writeFileSync(source, bytes);
        manifest.competencies['202608'].snapshot.sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
        fs.writeFileSync(path.join(auto, 'manifest.json'), JSON.stringify(manifest));
        assert.throws(() => packageSnapshots({ root, key: crypto.randomBytes(32).toString('hex') }), /Portaria 134/);
    });
});

test('preserves previously packaged competencies when auto manifest only contains newly synced month', async () => {
    await inTemporaryRepository(async root => {
        fixture(root);
        const key = crypto.randomBytes(32).toString('hex');
        const initial = packageSnapshots({ root, key });

        const auto = path.join(root, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
        fs.rmSync(auto, { recursive: true, force: true });

        const novRelative = 'snapshots/202611/rev-1-nov.json';
        const novSnapshot = {
            codigoIbge: '210120', competencia: '202611', estabelecimentos: [
                { cnes: '0123456', profissionais: [{ cns: '700000000000002', nome: 'JOAO NOV', cbo: '223505', chTotal: 40 }] }
            ]
        };
        const novBytes = Buffer.from(JSON.stringify(novSnapshot));
        fs.mkdirSync(path.dirname(path.join(auto, novRelative)), { recursive: true });
        fs.writeFileSync(path.join(auto, novRelative), novBytes);
        fs.writeFileSync(path.join(auto, 'manifest.json'), JSON.stringify({
            schema_version: 1, scope: { municipality_ibge: '210120', uf: 'MA' }, active_competence: '202611',
            competencies: {
                '202611': {
                    revision: 1, status: 'published', published_at: '2026-12-04T09:00:00Z',
                    source: 'DATASUS_FTP', snapshot: { path: novRelative, sha256: crypto.createHash('sha256').update(novBytes).digest('hex') },
                    counts: { establishments: 1, professionals: 1, professional_links: 1, quarantined: 0 },
                    coverage: { st: true, pf: true }
                }
            }
        }));

        const updated = packageSnapshots({ root, key });
        assert.deepEqual(Object.keys(updated.competencies).sort(), ['202608', '202611']);
        assert.equal(updated.active_competence, '202611');
        assert.deepEqual(updated.competencies['202608'], initial.competencies['202608']);

        const augDetails = await readEncryptedSnapshotDetails({ root, competence: '202608', key });
        assert.equal(augDetails.competence, '202608');
        const novDetails = await readEncryptedSnapshotDetails({ root, competence: '202611', key });
        assert.deepEqual(novDetails.snapshot, novSnapshot);
    });
});

test('keeps existing metadata unchanged when re-packaging identical source snapshot on fresh runner', async () => {
    await inTemporaryRepository(async root => {
        fixture(root);
        const key = crypto.randomBytes(32).toString('hex');
        const initial = packageSnapshots({ root, key });

        const auto = path.join(root, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
        const manifest = JSON.parse(fs.readFileSync(path.join(auto, 'manifest.json'), 'utf8'));
        manifest.competencies['202608'].published_at = '2026-12-04T09:05:00Z';
        manifest.competencies['202608'].source = 'DATASUS_S3_MIRROR';
        manifest.competencies['202608'].revision = 9;
        fs.writeFileSync(path.join(auto, 'manifest.json'), JSON.stringify(manifest));

        const repacked = packageSnapshots({ root, key });
        assert.deepEqual(repacked, initial);
    });
});

test('reuses existing blob when only volatile sourceFiles transport metadata changes between FTP and S3', async () => {
    await inTemporaryRepository(async root => {
        fixture(root);
        const auto = path.join(root, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
        const manifestPath = path.join(auto, 'manifest.json');
        const sourceManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        const snapPath = path.join(auto, sourceManifest.competencies['202608'].snapshot.path);
        const snap = JSON.parse(fs.readFileSync(snapPath, 'utf8'));

        // First package from DATASUS_FTP
        snap.sourceFiles = {
            ST: { filename: 'STMA2608.dbc', sha256: 'a'.repeat(64), size: 100, modified: '2026-09-15 08:44:00' },
            PF: { filename: 'PFMA2608.dbc', sha256: 'b'.repeat(64), size: 200, modified: '2026-09-15 08:44:00' }
        };
        const ftpBytes = Buffer.from(JSON.stringify(snap));
        fs.writeFileSync(snapPath, ftpBytes);
        sourceManifest.competencies['202608'].snapshot.sha256 = crypto.createHash('sha256').update(ftpBytes).digest('hex');
        fs.writeFileSync(manifestPath, JSON.stringify(sourceManifest));

        const key = crypto.randomBytes(32).toString('hex');
        const initial = packageSnapshots({ root, key });

        // Now re-package with DATASUS_S3_MIRROR volatile transport fields (different modified + etag)
        snap.sourceFiles = {
            ST: { filename: 'STMA2608.dbc', sha256: 'a'.repeat(64), size: 100, modified: '2026-09-16T06:04:01.954Z', etag: 'etag-st' },
            PF: { filename: 'PFMA2608.dbc', sha256: 'b'.repeat(64), size: 200, modified: '2026-09-16T06:03:00.731Z', etag: 'etag-pf' }
        };
        const s3Bytes = Buffer.from(JSON.stringify(snap));
        fs.writeFileSync(snapPath, s3Bytes);
        sourceManifest.competencies['202608'].source = 'DATASUS_S3_MIRROR';
        sourceManifest.competencies['202608'].published_at = '2026-12-05T17:36:36Z';
        sourceManifest.competencies['202608'].snapshot.sha256 = crypto.createHash('sha256').update(s3Bytes).digest('hex');
        fs.writeFileSync(manifestPath, JSON.stringify(sourceManifest));

        const repacked = packageSnapshots({ root, key });
        assert.deepEqual(repacked, initial);

        const filesInComp = fs.readdirSync(path.join(root, 'data', 'cnes-encrypted', 'snapshots', '202608'));
        assert.equal(filesInComp.length, 1);
    });
});

test('prunes unreferenced orphan .json.enc blobs after packaging', async () => {
    await inTemporaryRepository(async root => {
        fixture(root);
        const key = crypto.randomBytes(32).toString('hex');
        const initial = packageSnapshots({ root, key });

        const compDir = path.join(root, 'data', 'cnes-encrypted', 'snapshots', '202608');
        const orphanFile = path.join(compDir, 'rev-1-deadbeef.json.enc');
        fs.writeFileSync(orphanFile, '{"orphan":true}');

        const staleDir = path.join(root, 'data', 'cnes-encrypted', 'snapshots', '202501');
        fs.mkdirSync(staleDir, { recursive: true });
        fs.writeFileSync(path.join(staleDir, 'rev-1-old.json.enc'), '{"orphan":true}');

        packageSnapshots({ root, key });

        assert.equal(fs.existsSync(orphanFile), false, 'Orphan blob in active competence dir must be removed');
        assert.equal(fs.existsSync(staleDir), false, 'Empty orphan competence dir must be removed');
        const activeBlob = path.join(root, 'data', 'cnes-encrypted', initial.competencies['202608'].blob.path);
        assert.equal(fs.existsSync(activeBlob), true, 'Referenced blob must remain intact');
    });
});

test('persists non-PII source_meta for Full-ZIP entries without leaking PII', async () => {
    await inTemporaryRepository(async root => {
        fixture(root);
        const auto = path.join(root, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto');
        const manifestPath = path.join(auto, 'manifest.json');
        const sourceManifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
        sourceManifest.competencies['202608'].source = 'DATASUS_CNES_FULL_ZIP';
        sourceManifest.competencies['202608'].groups = {
            FULL_ZIP: {
                filename: 'BASE_DE_DADOS_CNES_202608.ZIP',
                sha256: 'c'.repeat(64),
                size: 751666022,
                modified: '2026-12-18 09:31:00'
            }
        };
        sourceManifest.competencies['202608'].coverage = {
            st: true, pf: true, services: true, habilitations: true, beds: true, equipment: true
        };
        fs.writeFileSync(manifestPath, JSON.stringify(sourceManifest));

        const key = crypto.randomBytes(32).toString('hex');
        const packaged = packageSnapshots({ root, key });
        assert.deepEqual(packaged.competencies['202608'].source_meta, {
            FULL_ZIP: {
                filename: 'BASE_DE_DADOS_CNES_202608.ZIP',
                size: 751666022,
                modified: '2026-12-18 09:31:00'
            }
        });
        assert.equal(typeof packaged.competencies['202608'].blob.content_sha256, 'string');
        assert.match(packaged.competencies['202608'].blob.content_sha256, /^[a-f0-9]{64}$/);
    });
});
