const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const {
    getDefaultEmailConfig,
    maybeCompressAttachment,
    processSendBpaEmail
} = require('../../lib/bpa-email-service.js');

test('segurança: getDefaultEmailConfig não contém senha ou usuário SMTP hardcoded', () => {
    const cfg = getDefaultEmailConfig({});
    assert.equal(cfg.smtp_user, '');
    assert.equal(cfg.smtp_pass, '');
    assert.equal(cfg.resend_api_key, '');

    const enviarSrc = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/api/bpa/enviar-email.js'),
        'utf8'
    );
    const configSrc = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/api/bpa/email-config.js'),
        'utf8'
    );
    const testarSrc = fs.readFileSync(
        path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/api/bpa/testar-conexao-email.js'),
        'utf8'
    );
    for (const src of [enviarSrc, configSrc, testarSrc]) {
        assert.equal(src.includes('dhdu uetz buab pehb'), false, 'Não deve conter senha hardcoded');
        assert.equal(src.includes('airtoncosta04@gmail.com'), false, 'Não deve conter e-mail pessoal hardcoded');
    }
});

test('anexo inteligente: arquivos <= 3MB seguem sem compactação e > 3MB são compactados em .zip válido', () => {
    const smallBuf = Buffer.from('01#BPA#PEQUENO');
    const smallRes = maybeCompressAttachment('PAtfd011.NOV', smallBuf.toString('base64'), { thresholdBytes: 1024 });
    assert.equal(smallRes.compressed, false);
    assert.equal(smallRes.filename, 'PAtfd011.NOV');
    assert.equal(smallRes.contentBase64, smallBuf.toString('base64'));

    const bigText = '03#2387412#202611#0205020046#123456789012345#\n'.repeat(100);
    const bigBuf = Buffer.from(bigText, 'utf8');
    const zipRes = maybeCompressAttachment('PAtfd011.NOV', bigBuf.toString('base64'), { thresholdBytes: 500 });
    assert.equal(zipRes.compressed, true);
    assert.equal(zipRes.filename, 'PAtfd011.NOV.zip');

    const zipBytes = Buffer.from(zipRes.contentBase64, 'base64');
    // Assinatura PK\x03\x04 de ZIP padrão
    assert.equal(zipBytes.readUInt32LE(0), 0x04034b50);
    const nameLen = zipBytes.readUInt16LE(26);
    const extraLen = zipBytes.readUInt16LE(28);
    const compSize = zipBytes.readUInt32LE(18);
    const dataStart = 30 + nameLen + extraLen;
    const inflated = zlib.inflateRawSync(zipBytes.subarray(dataStart, dataStart + compSize));
    assert.equal(inflated.toString('utf8'), bigText);
});

test('confirmação no servidor: busca conteúdo no Supabase por producaoId, envia SMTP e grava ENVIADO no Supabase antes de responder', async () => {
    const patchCalls = [];
    let smtpCalledWith = null;

    const fakeFetch = async (url, init = {}) => {
        if (String(url).includes('/rest/v1/producoes_bpa') && (!init.method || init.method === 'GET')) {
            return {
                ok: true,
                status: 200,
                json: async () => ([{
                    id: 'prod-123',
                    nome_arquivo: 'PAtfd011.NOV',
                    conteudo_arquivo: 'CONTEUDO_OFICIAL_DO_BANCO',
                    email_status: null,
                    email_destinatario: null,
                    email_enviado_em: null
                }])
            };
        }
        if (String(url).includes('/rest/v1/producoes_bpa') && init.method === 'PATCH') {
            patchCalls.push({ url, body: JSON.parse(init.body) });
            return { ok: true, status: 204, text: async () => '' };
        }
        throw new Error('URL inesperada: ' + url);
    };

    const result = await processSendBpaEmail({
        producaoId: 'prod-123',
        destinatario: 'auditoriabacabal@gmail.com',
        assunto: '[PRODUÇÃO BPA - 11/2026]',
        corpoHtml: '<p>Envio</p>',
        corpoTexto: 'Envio'
    }, {
        env: {
            SMTP_HOST: 'smtp.gmail.com',
            SMTP_PORT: '465',
            SMTP_USER: 'conta@gmail.com',
            SMTP_PASS: 'app-pass',
            SUPABASE_URL: 'https://exemplo.supabase.co',
            SUPABASE_ANON_KEY: 'anon-key'
        },
        fetchImpl: fakeFetch,
        sendSmtpImpl: async opts => {
            smtpCalledWith = opts;
            return { success: true, method: 'smtp' };
        }
    });

    assert.equal(result.success, true);
    assert.equal(result.cloudConfirmed, true);
    assert.equal(result.email_status, 'ENVIADO');
    assert.equal(result.email_destinatario, 'auditoriabacabal@gmail.com');
    assert.ok(result.email_enviado_em);
    assert.equal(smtpCalledWith.attachments[0].filename, 'PAtfd011.NOV');
    assert.equal(
        Buffer.from(smtpCalledWith.attachments[0].content, 'base64').toString('utf8'),
        'CONTEUDO_OFICIAL_DO_BANCO'
    );
    assert.equal(patchCalls.length, 1);
    assert.equal(patchCalls[0].body.email_status, 'ENVIADO');
    assert.equal(patchCalls[0].body.email_destinatario, 'auditoriabacabal@gmail.com');
});

test('idempotência: bloqueia reenvio duplicado se já ENVIADO para o mesmo destinatário sem forceResend, e permite com forceResend=true', async () => {
    let smtpCalls = 0;
    const fakeFetch = async (url, init = {}) => {
        if (!init.method || init.method === 'GET') {
            return {
                ok: true,
                status: 200,
                json: async () => ([{
                    id: 'prod-dup-1',
                    nome_arquivo: 'PAtfd011.NOV',
                    conteudo_arquivo: 'CONTEUDO',
                    email_status: 'ENVIADO',
                    email_destinatario: 'auditoriabacabal@gmail.com',
                    email_enviado_em: '2026-12-07T10:43:00.000Z'
                }])
            };
        }
        return { ok: true, status: 204, text: async () => '' };
    };

    const opts = {
        env: {
            SMTP_USER: 'conta@gmail.com',
            SMTP_PASS: 'app-pass',
            SUPABASE_URL: 'https://exemplo.supabase.co',
            SUPABASE_ANON_KEY: 'anon-key'
        },
        fetchImpl: fakeFetch,
        sendSmtpImpl: async () => {
            smtpCalls++;
            return { success: true, method: 'smtp' };
        }
    };

    const blocked = await processSendBpaEmail({
        producaoId: 'prod-dup-1',
        destinatario: 'auditoriabacabal@gmail.com',
        assunto: 'Teste'
    }, opts);

    assert.equal(blocked.success, false);
    assert.equal(blocked.duplicateBlocked, true);
    assert.equal(smtpCalls, 0);

    const forced = await processSendBpaEmail({
        producaoId: 'prod-dup-1',
        destinatario: 'auditoriabacabal@gmail.com',
        assunto: 'Teste',
        forceResend: true
    }, opts);

    assert.equal(forced.success, true);
    assert.equal(smtpCalls, 1);
});

test('resiliência SMTP: faz 1 retentativa em erro transitório de conexão e NÃO retenta em falha de autenticação', async () => {
    let transientAttempts = 0;
    const ok = await processSendBpaEmail({
        destinatario: 'auditoriabacabal@gmail.com',
        assunto: 'Teste',
        nomeArquivo: 'A.NOV',
        conteudoBase64: Buffer.from('abc').toString('base64')
    }, {
        env: { SMTP_USER: 'conta@gmail.com', SMTP_PASS: 'app-pass' },
        retryDelayMs: 1,
        sendSmtpImpl: async () => {
            transientAttempts++;
            if (transientAttempts === 1) {
                throw new Error('Erro de conexão com servidor SMTP (smtp.gmail.com:465): ECONNRESET');
            }
            return { success: true, method: 'smtp' };
        }
    });
    assert.equal(ok.success, true);
    assert.equal(transientAttempts, 2);

    let authAttempts = 0;
    await assert.rejects(() => processSendBpaEmail({
        destinatario: 'auditoriabacabal@gmail.com',
        assunto: 'Teste',
        nomeArquivo: 'A.NOV',
        conteudoBase64: Buffer.from('abc').toString('base64')
    }, {
        env: { SMTP_USER: 'conta@gmail.com', SMTP_PASS: 'errada' },
        retryDelayMs: 1,
        sendSmtpImpl: async () => {
            authAttempts++;
            throw new Error('Autenticação SMTP recusada (verifique usuário e senha de app): 535');
        }
    }), /Autenticação SMTP recusada/);
    assert.equal(authAttempts, 1);
});
