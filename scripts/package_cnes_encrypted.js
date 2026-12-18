/** Package validated ST/PF snapshots for versioning in a public Git repository. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { packageSnapshots, readEncryptedCatalog } = require('../lib/cnes-encrypted-store');

const root = path.resolve(__dirname, '..');
const autoManifest = path.join(root, 'code_sandbox_light_git_fe61910d_1781185357', 'cnes_data', 'auto', 'manifest.json');
if (!fs.existsSync(autoManifest)) {
    const existing = readEncryptedCatalog({ root });
    if (existing) {
        console.log(JSON.stringify({ status: 'unchanged', competencies: Object.keys(existing.competencies).sort() }));
        process.exit(0);
    }
}
const localKeyFile = path.join(root, 'data', 'cnes', '.snapshot-key');
let key = process.env.CNES_SNAPSHOT_KEY;
if (!key) {
    if (fs.existsSync(localKeyFile)) {
        key = fs.readFileSync(localKeyFile, 'utf8').trim();
    } else {
        key = crypto.randomBytes(32).toString('hex');
        fs.mkdirSync(path.dirname(localKeyFile), { recursive: true });
        fs.writeFileSync(localKeyFile, key, { flag: 'wx', mode: 0o600 });
    }
}
const result = packageSnapshots({ root, key });
console.log(JSON.stringify({ status: 'packaged', competencies: Object.keys(result.competencies).sort() }));
