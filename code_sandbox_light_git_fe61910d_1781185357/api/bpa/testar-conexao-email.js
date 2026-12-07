const {
    getDefaultEmailConfig,
    mergeEmailConfig,
    sendEmailViaSmtp,
    sendEmailViaResend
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

    let payload = req.body;
    if (typeof payload === 'string') {
        try { payload = JSON.parse(payload); } catch (e) { payload = {}; }
    }
    payload = payload || {};

    const config = mergeEmailConfig(getDefaultEmailConfig(), payload);
    const testRecipient = payload.destinatario || config.default_destinatario || 'auditoriabacabal@gmail.com';
    const hasSmtp = !!(config.smtp_host && config.smtp_user && config.smtp_pass);
    const hasResend = !!config.resend_api_key;

    if (!hasSmtp && !hasResend) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            success: false,
            error: 'Configure SMTP_USER/SMTP_PASS ou RESEND_API_KEY nas variáveis de ambiente da Vercel ou no formulário.'
        }));
        return;
    }

    const testOptions = {
        host: config.smtp_host,
        port: config.smtp_port,
        secure: config.smtp_secure,
        user: config.smtp_user,
        pass: config.smtp_pass,
        from: config.from_email || config.smtp_user,
        from_name: config.from_name || 'ARGOS Produções BPA - SMS Bacabal',
        to: testRecipient,
        subject: `[TESTE ARGOS] Validação de E-mail de Produção BPA - ${new Date().toLocaleTimeString('pt-BR')}`,
        html: `<div style="font-family: sans-serif; padding: 20px; color: #1e293b;">
            <h2 style="color: #0284c7;">ARGOS — Teste de Conectividade na Nuvem</h2>
            <p>Disparo realizado com sucesso a partir dos servidores em nuvem do ARGOS.</p>
            <p style="background: #f0fdf4; border-left: 4px solid #16a34a; padding: 10px 15px; color: #166534;">
                <strong>Status:</strong> Conexão estabelecida e validada com anexo de teste!
            </p>
        </div>`,
        text: 'ARGOS — Teste de Conectividade realizado com sucesso!',
        attachments: [{
            filename: 'TESTE_CONEXAO_ARGOS.BPA',
            content: Buffer.from('01#BPA#TESTE#CONEXAO#ARGOS#BACABAL#MA').toString('base64')
        }]
    };

    try {
        const result = (config.provider === 'resend' || (!hasSmtp && hasResend))
            ? await sendEmailViaResend({ ...testOptions, apiKey: config.resend_api_key })
            : await sendEmailViaSmtp(testOptions);

        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: true, message: `Teste concluído com sucesso para ${testRecipient}!`, details: result }));
    } catch (err) {
        console.error('Erro no teste de email:', err);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message || 'Falha ao testar conexão.' }));
    }
};
