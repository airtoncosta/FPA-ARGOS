const fs = require('fs');
const tls = require('tls');
const net = require('net');
const https = require('https');
const zlib = require('zlib');

const DEFAULT_SUPABASE_URL = 'https://zrzaktbxzpyjpyhidrsu.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpyemFrdGJ4enB5anB5aGlkcnN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODE0OTg2NjIsImV4cCI6MjA5NzA3NDY2Mn0.db2d_4TFanE6KEJh7m8-nVBALvqv3erwwT8OJiMmU7k';
const ZIP_THRESHOLD_BYTES = 3 * 1024 * 1024; // 3 MB

const CRC32_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
        let c = i;
        for (let j = 0; j < 8; j++) {
            c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
    }
    return table;
})();

function crc32(buffer) {
    let crc = 0xffffffff;
    for (let i = 0; i < buffer.length; i++) {
        crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Empacota um único buffer em um arquivo .zip padrão compatível com Windows/Outlook/Gmail.
 */
function createSingleFileZipBuffer(filename, contentBuffer) {
    const safeName = String(filename || 'PRODUCAO.BPA').replace(/[/\\]/g, '_');
    const nameBuf = Buffer.from(safeName, 'utf8');
    const compressed = zlib.deflateRawSync(contentBuffer);
    const checksum = crc32(contentBuffer);
    const uncompressedSize = contentBuffer.length >>> 0;
    const compressedSize = compressed.length >>> 0;

    // Local File Header (30 bytes + nome)
    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);      // version needed
    localHeader.writeUInt16LE(0x0800, 6);  // UTF-8 filename flag
    localHeader.writeUInt16LE(8, 8);       // deflate
    localHeader.writeUInt16LE(0, 10);      // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressedSize, 18);
    localHeader.writeUInt32LE(uncompressedSize, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    nameBuf.copy(localHeader, 30);

    // Central Directory Header (46 bytes + nome)
    const centralHeader = Buffer.alloc(46 + nameBuf.length);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressedSize, 20);
    centralHeader.writeUInt32LE(uncompressedSize, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(0, 42); // local header offset
    nameBuf.copy(centralHeader, 46);

    const centralOffset = localHeader.length + compressed.length;
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    eocd.writeUInt32LE(centralHeader.length, 12);
    eocd.writeUInt32LE(centralOffset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([localHeader, compressed, centralHeader, eocd]);
}

function maybeCompressAttachment(filename, contentBase64, options = {}) {
    const thresholdBytes = Number(options.thresholdBytes || ZIP_THRESHOLD_BYTES);
    const cleanName = filename || 'PRODUCAO.BPA';
    if (!contentBase64) {
        return { filename: cleanName, contentBase64: '', compressed: false, originalSizeBytes: 0, finalSizeBytes: 0 };
    }
    const rawBuf = Buffer.from(String(contentBase64).replace(/[\r\n]/g, ''), 'base64');
    if (rawBuf.length <= thresholdBytes) {
        return {
            filename: cleanName,
            contentBase64,
            compressed: false,
            originalSizeBytes: rawBuf.length,
            finalSizeBytes: rawBuf.length
        };
    }
    const zipBuf = createSingleFileZipBuffer(cleanName, rawBuf);
    const zipName = cleanName.toLowerCase().endsWith('.zip') ? cleanName : `${cleanName}.zip`;
    return {
        filename: zipName,
        contentBase64: zipBuf.toString('base64'),
        compressed: true,
        originalSizeBytes: rawBuf.length,
        finalSizeBytes: zipBuf.length
    };
}

function getDefaultEmailConfig(env = process.env) {
    const smtpUser = env.SMTP_USER || '';
    return {
        provider: env.EMAIL_PROVIDER || 'smtp',
        smtp_host: env.SMTP_HOST || 'smtp.gmail.com',
        smtp_port: parseInt(env.SMTP_PORT || '465', 10),
        smtp_secure: env.SMTP_SECURE !== 'false',
        smtp_user: smtpUser,
        smtp_pass: env.SMTP_PASS || '',
        from_name: env.EMAIL_FROM_NAME || 'ARGOS Produções BPA - SMS Bacabal',
        from_email: env.EMAIL_FROM || smtpUser,
        default_destinatario: env.EMAIL_DEFAULT_TO || 'auditoriabacabal@gmail.com',
        resend_api_key: env.RESEND_API_KEY || ''
    };
}

function loadStoredEmailConfig(options = {}) {
    const env = options.env || process.env;
    const base = getDefaultEmailConfig(env);
    const configFile = options.emailConfigFile;
    if (configFile) {
        try {
            if (fs.existsSync(configFile)) {
                const raw = fs.readFileSync(configFile, 'utf8');
                const parsed = JSON.parse(raw);
                return mergeEmailConfig(base, parsed);
            }
        } catch (err) {
            console.warn('Aviso: Falha ao ler email_config.json:', err.message);
        }
    }
    return base;
}

function mergeEmailConfig(baseConfig, overrideConfig) {
    if (!overrideConfig || typeof overrideConfig !== 'object') {
        return { ...baseConfig };
    }
    const merged = { ...baseConfig, ...overrideConfig };
    if (overrideConfig.smtp_pass === '••••••••' || !overrideConfig.smtp_pass) {
        merged.smtp_pass = baseConfig.smtp_pass;
    }
    if (overrideConfig.resend_api_key === '••••••••' || !overrideConfig.resend_api_key) {
        merged.resend_api_key = baseConfig.resend_api_key;
    }
    if (!overrideConfig.smtp_user) merged.smtp_user = baseConfig.smtp_user;
    if (!overrideConfig.from_email) merged.from_email = baseConfig.from_email || merged.smtp_user;
    return merged;
}

function saveStoredEmailConfig(emailConfigFile, cfg, env = process.env) {
    const current = loadStoredEmailConfig({ emailConfigFile, env });
    const updated = mergeEmailConfig(current, cfg);
    fs.writeFileSync(emailConfigFile, JSON.stringify(updated, null, 2), 'utf8');
    return updated;
}

function maskEmailConfig(cfg, extra = {}) {
    return {
        ...cfg,
        smtp_pass: cfg.smtp_pass ? '••••••••' : '',
        resend_api_key: cfg.resend_api_key ? '••••••••' : '',
        has_smtp_configured: !!(cfg.smtp_host && cfg.smtp_user && cfg.smtp_pass),
        has_resend_configured: !!cfg.resend_api_key,
        ...extra
    };
}

function sendEmailViaSmtp(options) {
    return new Promise((resolve, reject) => {
        const {
            host = 'smtp.gmail.com',
            port = 465,
            secure = true,
            user,
            pass,
            from,
            from_name = 'ARGOS Produções',
            to,
            cc,
            subject,
            html,
            text,
            attachments = []
        } = options;

        if (!host || !user || !pass) {
            return reject(new Error('Configurações de SMTP incompletas (Host, Usuário e Senha são obrigatórios).'));
        }

        const recipients = [];
        if (Array.isArray(to)) recipients.push(...to);
        else if (to) recipients.push(...String(to).split(',').map(s => s.trim()).filter(Boolean));

        if (Array.isArray(cc)) recipients.push(...cc);
        else if (cc) recipients.push(...String(cc).split(',').map(s => s.trim()).filter(Boolean));

        if (recipients.length === 0) {
            return reject(new Error('Nenhum destinatário informado.'));
        }

        const boundary = '----=_Part_ARGOS_' + Date.now().toString(16) + Math.random().toString(16).substring(2);
        let message = '';
        message += `From: "${from_name}" <${from || user}>\r\n`;
        message += `To: ${Array.isArray(to) ? to.join(', ') : to}\r\n`;
        if (cc) message += `Cc: ${Array.isArray(cc) ? cc.join(', ') : cc}\r\n`;
        message += `Subject: =?UTF-8?B?${Buffer.from(subject || '').toString('base64')}?=\r\n`;
        message += `Date: ${new Date().toUTCString()}\r\n`;
        message += `MIME-Version: 1.0\r\n`;
        message += `Content-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n`;

        message += `--${boundary}\r\n`;
        message += `Content-Type: text/html; charset=UTF-8\r\n`;
        message += `Content-Transfer-Encoding: base64\r\n\r\n`;
        const bodyContent = html || text || '';
        const bodyB64 = Buffer.from(bodyContent).toString('base64');
        const bodyLines = bodyB64.match(/.{1,76}/g) || [bodyB64];
        message += bodyLines.join('\r\n') + '\r\n\r\n';

        for (const att of attachments) {
            if (!att.filename || !att.content) continue;
            message += `--${boundary}\r\n`;
            message += `Content-Type: application/octet-stream; name="${att.filename}"\r\n`;
            message += `Content-Disposition: attachment; filename="${att.filename}"\r\n`;
            message += `Content-Transfer-Encoding: base64\r\n\r\n`;
            const cleanB64 = att.content.replace(/[\r\n]/g, '');
            const attLines = cleanB64.match(/.{1,76}/g) || [cleanB64];
            message += attLines.join('\r\n') + '\r\n\r\n';
        }
        message += `--${boundary}--\r\n`;

        const isImplicitTls = (Number(port) === 465 || secure === true);
        let socket;
        let step = 0;
        let buffer = '';
        let isTlsUpgraded = false;
        let settled = false;
        let rcptIdx = 0;

        const finishResolve = (val) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(val);
        };

        const finishReject = (err) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(err);
        };

        const timeout = setTimeout(() => {
            if (socket) socket.destroy();
            finishReject(new Error('Tempo limite de comunicação com servidor SMTP excedido (30s).'));
        }, 30000);

        function cleanup() {
            clearTimeout(timeout);
            if (socket && !socket.destroyed) socket.end();
        }

        function send(cmd) {
            if (socket && socket.writable) socket.write(cmd + '\r\n');
        }

        function onData(chunk) {
            buffer += chunk.toString('ascii');
            const lines = buffer.split(/\r?\n/);
            buffer = lines.pop();

            for (const line of lines) {
                if (!line || /^\d{3}-/.test(line)) continue;
                const code = parseInt(line.substring(0, 3), 10);
                handleSmtpStep(code, line);
            }
        }

        function handleSmtpStep(code, line) {
            try {
                if (step === 0) {
                    if (code !== 220) throw new Error(`Servidor SMTP retornou erro no banner inicial: ${line}`);
                    step = 1;
                    send('EHLO argos.local');
                } else if (step === 1) {
                    if (code !== 250) throw new Error(`Falha no comando EHLO: ${line}`);
                    if (!isImplicitTls && !isTlsUpgraded) {
                        step = 1.5;
                        send('STARTTLS');
                        return;
                    }
                    step = 2;
                    send('AUTH LOGIN');
                } else if (step === 1.5) {
                    if (code !== 220) throw new Error(`STARTTLS rejeitado: ${line}`);
                    socket.removeAllListeners('data');
                    const tlsSocket = tls.connect({
                        socket,
                        host,
                        servername: host,
                        rejectUnauthorized: false
                    }, () => {
                        isTlsUpgraded = true;
                        socket = tlsSocket;
                        socket.on('data', onData);
                        socket.on('error', (err) => {
                            finishReject(new Error(`Erro TLS SMTP (${host}:${port}): ${err.message}`));
                        });
                        step = 1;
                        send('EHLO argos.local');
                    });
                    return;
                } else if (step === 2) {
                    if (code !== 334) throw new Error(`Servidor recusou AUTH LOGIN: ${line}`);
                    step = 3;
                    send(Buffer.from(user).toString('base64'));
                } else if (step === 3) {
                    if (code !== 334) throw new Error(`Usuário rejeitado no AUTH LOGIN: ${line}`);
                    step = 4;
                    send(Buffer.from(pass).toString('base64'));
                } else if (step === 4) {
                    if (code !== 235) throw new Error(`Autenticação SMTP recusada (verifique usuário e senha de app): ${line}`);
                    step = 5;
                    send(`MAIL FROM:<${from || user}>`);
                } else if (step === 5) {
                    if (code !== 250) throw new Error(`MAIL FROM recusado pelo servidor: ${line}`);
                    step = 6;
                    rcptIdx = 0;
                    send(`RCPT TO:<${recipients[rcptIdx]}>`);
                } else if (step === 6) {
                    if (code !== 250 && code !== 251) throw new Error(`Destinatário ${recipients[rcptIdx]} recusado: ${line}`);
                    rcptIdx++;
                    if (rcptIdx < recipients.length) {
                        send(`RCPT TO:<${recipients[rcptIdx]}>`);
                    } else {
                        step = 7;
                        send('DATA');
                    }
                } else if (step === 7) {
                    if (code !== 354) throw new Error(`Comando DATA rejeitado pelo servidor: ${line}`);
                    step = 8;
                    socket.write(message + '\r\n.\r\n');
                } else if (step === 8) {
                    if (code !== 250) throw new Error(`Servidor rejeitou o envio da mensagem: ${line}`);
                    step = 9;
                    send('QUIT');
                    finishResolve({
                        success: true,
                        method: 'smtp',
                        message: `E-mail entregue com sucesso via SMTP (${host}) com anexo.`
                    });
                }
            } catch (err) {
                finishReject(err);
            }
        }

        try {
            if (isImplicitTls) {
                socket = tls.connect({
                    host,
                    port: Number(port),
                    servername: host,
                    rejectUnauthorized: false
                }, () => {});
            } else {
                socket = net.connect({ host, port: Number(port) }, () => {});
            }

            socket.on('data', onData);
            socket.on('error', (err) => {
                finishReject(new Error(`Erro de conexão com servidor SMTP (${host}:${port}): ${err.message}`));
            });
            socket.on('close', () => {
                if (step < 8 && step !== 1.5) {
                    finishReject(new Error('Conexão SMTP encerrada antes da conclusão do envio.'));
                }
            });
        } catch (err) {
            finishReject(err);
        }
    });
}

function sendEmailViaResend(options) {
    return new Promise((resolve, reject) => {
        const {
            apiKey,
            from = 'onboarding@resend.dev',
            from_name = 'ARGOS Produções',
            to,
            cc,
            subject,
            html,
            text,
            attachments = []
        } = options;

        if (!apiKey) {
            return reject(new Error('Chave de API do Resend não configurada.'));
        }

        const toList = Array.isArray(to) ? to : (to || '').split(',').map(s => s.trim()).filter(Boolean);
        const ccList = Array.isArray(cc) ? cc : (cc || '').split(',').map(s => s.trim()).filter(Boolean);

        const payload = {
            from: `${from_name} <${from}>`,
            to: toList,
            subject,
            html: html || text,
            text: text || ''
        };
        if (ccList.length > 0) payload.cc = ccList;
        if (attachments.length > 0) {
            payload.attachments = attachments.map(a => ({ filename: a.filename, content: a.content }));
        }

        const dataStr = JSON.stringify(payload);
        const req = https.request({
            hostname: 'api.resend.com',
            port: 443,
            path: '/emails',
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(dataStr)
            },
            timeout: 15000
        }, (res) => {
            let respBody = '';
            res.on('data', d => { respBody += d; });
            res.on('end', () => {
                try {
                    const parsed = JSON.parse(respBody);
                    if (res.statusCode >= 200 && res.statusCode < 300) {
                        resolve({
                            success: true,
                            method: 'resend',
                            id: parsed.id,
                            message: 'E-mail entregue com sucesso via Resend API com anexo.'
                        });
                    } else {
                        reject(new Error(parsed.message || `Erro da API Resend (${res.statusCode}): ${respBody}`));
                    }
                } catch (e) {
                    reject(new Error(`Resposta inválida do Resend: ${respBody}`));
                }
            });
        });

        req.on('error', (err) => reject(new Error(`Falha na requisição para Resend: ${err.message}`)));
        req.on('timeout', () => {
            req.destroy();
            reject(new Error('Tempo limite excedido na requisição Resend (15s).'));
        });
        req.write(dataStr);
        req.end();
    });
}

function isTransientEmailError(err) {
    const msg = String(err && err.message ? err.message : err || '');
    if (/autentica|credenciais|recusad|rejeitad|incompletas|destinatário|535|534/i.test(msg)) {
        return false;
    }
    return /ETIMEDOUT|ECONNRESET|EPIPE|ECONNREFUSED|EAI_AGAIN|Tempo limite|Conexão SMTP encerrada|Erro de conexão|Erro TLS/i.test(msg);
}

async function sendWithTransientRetry(sendFn, retryDelayMs = 1000) {
    try {
        return await sendFn();
    } catch (err) {
        if (!isTransientEmailError(err)) throw err;
        await new Promise(resolve => setTimeout(resolve, retryDelayMs));
        return await sendFn();
    }
}

function getSupabaseRestConfig(env = process.env) {
    const url = (env.SUPABASE_URL || DEFAULT_SUPABASE_URL).replace(/\/$/, '');
    const key = env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
    return { url, key };
}

async function fetchProducaoFromSupabase(producaoId, options = {}) {
    const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!producaoId || !fetchImpl) return null;
    const { url, key } = getSupabaseRestConfig(options.env);
    if (!url || !key) return null;
    try {
        const endpoint = `${url}/rest/v1/producoes_bpa?id=eq.${encodeURIComponent(producaoId)}&select=id,nome_arquivo,conteudo_arquivo,email_status,email_destinatario,email_enviado_em`;
        const res = await fetchImpl(endpoint, {
            method: 'GET',
            headers: {
                'apikey': key,
                'Authorization': `Bearer ${key}`,
                'Accept': 'application/json'
            }
        });
        if (!res || !res.ok) return null;
        const rows = await res.json();
        return Array.isArray(rows) && rows.length > 0 ? rows[0] : null;
    } catch (err) {
        console.warn('Aviso: falha ao consultar produção BPA no Supabase:', err.message);
        return null;
    }
}

async function markProducaoEmailSent(producaoId, fields, options = {}) {
    const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!producaoId || !fetchImpl) return false;
    const { url, key } = getSupabaseRestConfig(options.env);
    if (!url || !key) return false;
    try {
        const endpoint = `${url}/rest/v1/producoes_bpa?id=eq.${encodeURIComponent(producaoId)}`;
        const res = await fetchImpl(endpoint, {
            method: 'PATCH',
            headers: {
                'apikey': key,
                'Authorization': `Bearer ${key}`,
                'Content-Type': 'application/json',
                'Prefer': 'return=minimal'
            },
            body: JSON.stringify(fields)
        });
        return !!(res && res.ok);
    } catch (err) {
        console.warn('Aviso: falha ao confirmar status de e-mail no Supabase:', err.message);
        return false;
    }
}

async function processSendBpaEmail(payload = {}, options = {}) {
    const env = options.env || process.env;
    const baseConfig = loadStoredEmailConfig({ emailConfigFile: options.emailConfigFile, env });
    const config = mergeEmailConfig(baseConfig, payload.emailConfig);

    const hasSmtp = !!(config.smtp_host && config.smtp_user && config.smtp_pass);
    const hasResend = !!config.resend_api_key;
    if (!hasSmtp && !hasResend) {
        return {
            success: false,
            needConfig: true,
            message: 'Nenhum servidor de e-mail (SMTP ou Resend) configurado no ARGOS. Configure as credenciais ou utilize Abrir com Anexo (.eml).'
        };
    }

    const destinatario = (payload.destinatario || config.default_destinatario || 'auditoriabacabal@gmail.com').trim();
    const copia = (payload.copia || '').trim();
    const assunto = payload.assunto || '[PRODUÇÃO BPA] Envio oficial de arquivo';
    let corpoHtml = payload.corpoHtml || payload.corpoTexto || '';
    let corpoTexto = payload.corpoTexto || '';
    let nomeArquivo = payload.nomeArquivo || 'PRODUCAO.BPA';
    let rawBase64 = payload.conteudoBase64 || '';

    const producaoId = payload.producaoId || null;
    const isLocalOnly = !!payload._localOnly || String(producaoId || '').startsWith('local-');

    let cloudRow = null;
    if (producaoId && !isLocalOnly) {
        cloudRow = await fetchProducaoFromSupabase(producaoId, { env, fetchImpl: options.fetchImpl });
    }

    if (cloudRow && cloudRow.email_status === 'ENVIADO' &&
        String(cloudRow.email_destinatario || '').trim().toLowerCase() === destinatario.toLowerCase() &&
        !payload.forceResend) {
        return {
            success: false,
            duplicateBlocked: true,
            alreadySent: true,
            email_status: 'ENVIADO',
            email_destinatario: cloudRow.email_destinatario,
            email_enviado_em: cloudRow.email_enviado_em,
            message: `Esta produção já foi enviada para ${destinatario}. Confirme o reenvio para disparar novamente.`
        };
    }

    if (!rawBase64 && cloudRow) {
        if (cloudRow.nome_arquivo) nomeArquivo = cloudRow.nome_arquivo;
        if (cloudRow.conteudo_arquivo) {
            rawBase64 = Buffer.from(String(cloudRow.conteudo_arquivo), 'utf8').toString('base64');
        }
    }

    const attachmentInfo = maybeCompressAttachment(nomeArquivo, rawBase64, {
        thresholdBytes: options.zipThresholdBytes
    });

    if (attachmentInfo.compressed) {
        const zipNoteText = `\n[Anexo compactado automaticamente em .zip (${attachmentInfo.filename}) devido ao tamanho do arquivo oficial.]`;
        const zipNoteHtml = `<p style="font-size:12px;color:#475569;margin-top:12px;"><em>Anexo compactado automaticamente em <strong>${attachmentInfo.filename}</strong> devido ao tamanho do arquivo oficial.</em></p>`;
        corpoTexto = corpoTexto ? `${corpoTexto}${zipNoteText}` : zipNoteText.trim();
        corpoHtml = corpoHtml ? `${corpoHtml}${zipNoteHtml}` : zipNoteHtml;
    }

    const attachments = [];
    if (attachmentInfo.filename && attachmentInfo.contentBase64) {
        attachments.push({
            filename: attachmentInfo.filename,
            content: attachmentInfo.contentBase64
        });
    }

    const sendSmtpImpl = options.sendSmtpImpl || sendEmailViaSmtp;
    const sendResendImpl = options.sendResendImpl || sendEmailViaResend;
    const retryDelayMs = options.retryDelayMs !== undefined ? options.retryDelayMs : 1000;

    const sendResult = await sendWithTransientRetry(() => {
        if (config.provider === 'resend' || (!hasSmtp && hasResend)) {
            return sendResendImpl({
                apiKey: config.resend_api_key,
                from: config.from_email || 'onboarding@resend.dev',
                from_name: config.from_name || 'ARGOS Produções BPA - SMS Bacabal',
                to: destinatario,
                cc: copia,
                subject: assunto,
                html: corpoHtml,
                text: corpoTexto,
                attachments
            });
        }
        return sendSmtpImpl({
            host: config.smtp_host,
            port: config.smtp_port,
            secure: config.smtp_secure,
            user: config.smtp_user,
            pass: config.smtp_pass,
            from: config.from_email || config.smtp_user,
            from_name: config.from_name || 'ARGOS Produções BPA - SMS Bacabal',
            to: destinatario,
            cc: copia,
            subject: assunto,
            html: corpoHtml,
            text: corpoTexto,
            attachments
        });
    }, retryDelayMs);

    const sentAt = new Date().toISOString();
    let cloudConfirmed = false;
    if (producaoId && !isLocalOnly) {
        cloudConfirmed = await markProducaoEmailSent(producaoId, {
            email_enviado_em: sentAt,
            email_destinatario: destinatario,
            email_status: 'ENVIADO'
        }, { env, fetchImpl: options.fetchImpl });
    }

    return {
        success: true,
        method: sendResult.method,
        destinatario,
        email_status: 'ENVIADO',
        email_destinatario: destinatario,
        email_enviado_em: sentAt,
        timestamp: sentAt,
        cloudConfirmed,
        compressed: attachmentInfo.compressed,
        attachmentFilename: attachmentInfo.filename,
        message: `Produção "${attachmentInfo.filename}" enviada com sucesso com anexo para ${destinatario}!`
    };
}

module.exports = {
    ZIP_THRESHOLD_BYTES,
    createSingleFileZipBuffer,
    maybeCompressAttachment,
    getDefaultEmailConfig,
    loadStoredEmailConfig,
    mergeEmailConfig,
    saveStoredEmailConfig,
    maskEmailConfig,
    sendEmailViaSmtp,
    sendEmailViaResend,
    isTransientEmailError,
    sendWithTransientRetry,
    fetchProducaoFromSupabase,
    markProducaoEmailSent,
    processSendBpaEmail
};
