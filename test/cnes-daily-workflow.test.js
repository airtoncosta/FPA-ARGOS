const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('workflow diario CNES existe, nao esta ignorado no gitignore e usa secrets seguros', () => {
    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    assert.doesNotMatch(gitignore, /^\s*\.github\/?\s*$/m);

    const reqPath = path.join(root, 'workers', 'cnes-sync', 'requirements.txt');
    assert.equal(fs.existsSync(reqPath), true);
    let ignored = false;
    try {
        execFileSync('git', ['check-ignore', '-q', 'workers/cnes-sync/requirements.txt'], { cwd: root });
        ignored = true;
    } catch (error) {
        if (error.status !== 1) throw error;
    }
    assert.equal(ignored, false, 'workers/cnes-sync/requirements.txt nao pode ficar ignorado pelo .gitignore');

    const workflowPath = path.join(root, '.github', 'workflows', 'cnes-daily-sync.yml');
    assert.equal(fs.existsSync(workflowPath), true);
    const yml = fs.readFileSync(workflowPath, 'utf8');
    assert.match(yml, /schedule:/);
    assert.match(yml, /cron:\s*['"]0 9 \* \* \*['"]/);
    assert.match(yml, /workflow_dispatch:/);
    assert.match(yml, /workers\/cnes-sync\/cnes_sync\.py sync/);
    assert.match(yml, /python -m unittest discover -s workers\/cnes-sync\/tests/);
    assert.match(yml, /scripts\/package_cnes_encrypted\.js/);
    assert.match(yml, /secrets\.CNES_SNAPSHOT_KEY/);
    assert.match(yml, /git add -A data\/cnes-encrypted\//);
    assert.match(yml, /data\/cnes-encrypted\//);
});

test('workflow diario SIASUS existe, nao esta ignorado e sincroniza catalogo oficial', () => {
    const workflowPath = path.join(root, '.github', 'workflows', 'siasus-portal-sync.yml');
    assert.equal(fs.existsSync(workflowPath), true);
    let ignored = false;
    try {
        execFileSync('git', ['check-ignore', '-q', '.github/workflows/siasus-portal-sync.yml'], { cwd: root });
        ignored = true;
    } catch (error) {
        if (error.status !== 1) throw error;
    }
    assert.equal(ignored, false);
    const yml = fs.readFileSync(workflowPath, 'utf8');
    assert.match(yml, /schedule:/);
    assert.match(yml, /workflow_dispatch:/);
    assert.match(yml, /scripts\/sync_siasus_portal\.js/);
    assert.match(yml, /siasus_catalogo\.json/);
});
