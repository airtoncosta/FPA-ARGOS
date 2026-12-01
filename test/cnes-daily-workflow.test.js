const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');

test('workflow diario CNES existe, nao esta ignorado no gitignore e usa secrets seguros', () => {
    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    assert.doesNotMatch(gitignore, /^\s*\.github\/?\s*$/m);

    const workflowPath = path.join(root, '.github', 'workflows', 'cnes-daily-sync.yml');
    assert.equal(fs.existsSync(workflowPath), true);
    const yml = fs.readFileSync(workflowPath, 'utf8');
    assert.match(yml, /schedule:/);
    assert.match(yml, /cron:\s*['"]0 9 \* \* \*['"]/);
    assert.match(yml, /workflow_dispatch:/);
    assert.match(yml, /workers\/cnes-sync\/cnes_sync\.py sync/);
    assert.match(yml, /scripts\/package_cnes_encrypted\.js/);
    assert.match(yml, /secrets\.CNES_SNAPSHOT_KEY/);
    assert.match(yml, /data\/cnes-encrypted\//);
});
