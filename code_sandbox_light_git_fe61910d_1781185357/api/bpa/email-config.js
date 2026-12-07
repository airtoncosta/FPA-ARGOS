const {
    getDefaultEmailConfig,
    mergeEmailConfig,
    maskEmailConfig
} = require('../../../lib/bpa-email-service.js');

module.exports = async function handler(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');

    if (req.method === 'OPTIONS') {
        res.writeHead(200);
        res.end();
        return;
    }

    const baseConfig = getDefaultEmailConfig();

    if (req.method === 'GET') {
        const masked = maskEmailConfig(baseConfig, { is_cloud_serverless: true });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(masked));
        return;
    }

    let payload = req.body;
    if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch (e) { payload = {}; }
    }

    const merged = mergeEmailConfig(baseConfig, payload || {});
    const masked = maskEmailConfig(merged, { is_cloud_serverless: true });

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
        success: true,
        message: 'Configurações validadas com sucesso no servidor em nuvem.',
        config: masked
    }));
};
