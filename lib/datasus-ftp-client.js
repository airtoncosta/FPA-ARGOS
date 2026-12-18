/**
 * FPA ARGOS — Cliente FTP PASV nativo (Node.js puro, zero dependências)
 * Conecta diretamente em ftp.datasus.gov.br:21 (fallback arpoador.datasus.gov.br:21)
 * para listagem e transferência de arquivos oficiais do diretório /siasus/.
 */

const net = require('net');
const fs = require('fs');
const path = require('path');

const DEFAULT_HOSTS = ['ftp.datasus.gov.br', 'arpoador.datasus.gov.br'];
const DEFAULT_USER = 'anonymous';
const DEFAULT_PASS = 'argos@sus.gov.br';

const MONTH_MAP = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

function formatBytes(bytes) {
    const n = Number(bytes || 0);
    if (!Number.isFinite(n) || n <= 0) return '0 B';
    if (n >= 1024 * 1024) {
        return `${(n / (1024 * 1024)).toFixed(1)} MB`;
    }
    if (n >= 1024) {
        const kb = n / 1024;
        return kb >= 100 ? `${Math.round(kb)} KB` : `${kb.toFixed(1)} KB`;
    }
    return `${Math.round(n)} B`;
}

function validateRemotePath(remotePath) {
    if (typeof remotePath !== 'string') {
        throw new Error('Caminho FTP inválido.');
    }
    const raw = remotePath.trim();
    if (!raw || /[\r\n\0]/.test(raw)) {
        throw new Error('Caminho FTP inválido.');
    }
    let normalized = raw.replace(/\\/g, '/');
    if (!normalized.startsWith('/')) {
        normalized = '/' + normalized;
    }
    if (normalized.includes('..') || /\/\//.test(normalized)) {
        throw new Error('Caminho FTP inválido (path traversal bloqueado).');
    }
    if (!/^\/siasus(\/|$)/i.test(normalized)) {
        throw new Error('Acesso FTP permitido apenas dentro de /siasus/.');
    }
    return normalized;
}

function _pad2(v) {
    return String(v).padStart(2, '0');
}

function _parseDateParts(year, month, day) {
    const y = Number(year);
    const m = Number(month);
    const d = Number(day);
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d) || m < 1 || m > 12 || d < 1 || d > 31) {
        return { dataIso: null, dataFormatada: null };
    }
    return {
        dataIso: `${y}-${_pad2(m)}-${_pad2(d)}`,
        dataFormatada: `${_pad2(d)}/${_pad2(m)}/${y}`
    };
}

function parseFtpListOutput(rawText, dirPath) {
    if (!rawText || typeof rawText !== 'string') return [];
    const baseDir = String(dirPath || '/siasus').replace(/\/+$/, '');
    const lines = rawText.split(/\r?\n/);
    const results = [];

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        // Formato Windows/IIS (padrão do DATASUS):
        // 11-19-26  09:50AM              3879731 AUTORIZADOR_VER6640.exe
        // 12-08-26  09:36AM       <DIR>          APAC
        const winMatch = line.match(/^(\d{2})-(\d{2})-(\d{2})\s+\d{2}:\d{2}(?:AM|PM)\s+(<DIR>|\d+)\s+(.+)$/i);
        if (winMatch) {
            const month = parseInt(winMatch[1], 10);
            const day = parseInt(winMatch[2], 10);
            const yy = parseInt(winMatch[3], 10);
            const year = yy >= 70 ? 1900 + yy : 2000 + yy;
            const isDir = winMatch[4].toUpperCase() === '<DIR>';
            const tamanhoBytes = isDir ? 0 : parseInt(winMatch[4], 10);
            const nome = winMatch[5].trim();
            if (!nome || nome === '.' || nome === '..') continue;
            const { dataIso, dataFormatada } = _parseDateParts(year, month, day);
            results.push({
                nome,
                caminhoFtp: `${baseDir}/${nome}`,
                isDir,
                tamanhoBytes,
                tamanhoFormatado: isDir ? '' : formatBytes(tamanhoBytes),
                dataIso,
                dataFormatada
            });
            continue;
        }

        // Formato Unix fallback:
        // -rw-r--r-- 1 ftp ftp 2113820 Nov 23 2026 APACMAG_0404.exe
        const unixMatch = line.match(/^([d-])[\w-]{9}\s+\d+\s+\S+\s+\S+\s+(\d+)\s+([A-Za-z]{3})\s+(\d{1,2})\s+(\d{4}|\d{2}:\d{2})\s+(.+)$/);
        if (unixMatch) {
            const isDir = unixMatch[1] === 'd';
            const tamanhoBytes = isDir ? 0 : parseInt(unixMatch[2], 10);
            const month = MONTH_MAP[unixMatch[3].toLowerCase()] || 1;
            const day = parseInt(unixMatch[4], 10);
            const yearOrTime = unixMatch[5];
            const year = /^\d{4}$/.test(yearOrTime) ? parseInt(yearOrTime, 10) : new Date().getFullYear();
            const nome = unixMatch[6].trim();
            if (!nome || nome === '.' || nome === '..') continue;
            const { dataIso, dataFormatada } = _parseDateParts(year, month, day);
            results.push({
                nome,
                caminhoFtp: `${baseDir}/${nome}`,
                isDir,
                tamanhoBytes,
                tamanhoFormatado: isDir ? '' : formatBytes(tamanhoBytes),
                dataIso,
                dataFormatada
            });
        }
    }

    return results;
}

function _parsePasv(line, fallbackHost) {
    const m = line.match(/\((\d+),(\d+),(\d+),(\d+),(\d+),(\d+)\)/);
    if (!m) throw new Error(`Resposta PASV inválida: ${line}`);
    const ip = `${m[1]}.${m[2]}.${m[3]}.${m[4]}`;
    const port = parseInt(m[5], 10) * 256 + parseInt(m[6], 10);
    // Se servidor anunciar IP privado RFC1918, usar host de controle
    const isPrivate = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.)/.test(ip);
    return { host: isPrivate ? fallbackHost : ip, port };
}

function _listOnHost(host, dirPath, timeoutMs) {
    return new Promise((resolve, reject) => {
        const ctrl = net.createConnection({ host, port: 21, timeout: timeoutMs });
        let buf = '';
        let state = 'WELCOME';
        let dataSocket = null;
        let dataEnded = false;
        let ctrlDone = false;
        let listData = '';
        let settled = false;

        const finish = (err) => {
            if (settled) return;
            settled = true;
            try { ctrl.destroy(); } catch (e) {}
            try { if (dataSocket) dataSocket.destroy(); } catch (e) {}
            if (err) reject(err);
            else resolve(parseFtpListOutput(listData, dirPath));
        };

        const maybeDone = () => {
            if (ctrlDone && dataEnded) finish(null);
        };

        ctrl.on('error', finish);
        ctrl.on('timeout', () => finish(new Error(`Timeout FTP LIST em ${host}${dirPath}`)));

        ctrl.on('data', (chunk) => {
            buf += chunk.toString('latin1');
            const lines = buf.split(/\r?\n/);
            buf = lines.pop();
            for (const line of lines) {
                if (!line || /^\d{3}-/.test(line)) continue;
                const code = parseInt(line.slice(0, 3), 10);
                if (state === 'WELCOME' && code === 220) {
                    state = 'USER';
                    ctrl.write(`USER ${DEFAULT_USER}\r\n`);
                } else if (state === 'USER' && code === 331) {
                    state = 'PASS';
                    ctrl.write(`PASS ${DEFAULT_PASS}\r\n`);
                } else if ((state === 'PASS' || state === 'USER') && code === 230) {
                    state = 'PASV';
                    ctrl.write('PASV\r\n');
                } else if (state === 'PASV' && code === 227) {
                    const target = _parsePasv(line, host);
                    dataSocket = net.createConnection({ host: target.host, port: target.port, timeout: timeoutMs });
                    dataSocket.on('data', (d) => { listData += d.toString('latin1'); });
                    dataSocket.on('end', () => { dataEnded = true; maybeDone(); });
                    dataSocket.on('close', () => { dataEnded = true; maybeDone(); });
                    dataSocket.on('error', finish);
                    dataSocket.on('timeout', () => finish(new Error(`Timeout canal de dados FTP em ${host}`)));
                    state = 'LIST';
                    ctrl.write(`LIST ${dirPath}\r\n`);
                } else if (state === 'LIST' && (code === 226 || code === 250)) {
                    ctrlDone = true;
                    try { ctrl.write('QUIT\r\n'); } catch (e) {}
                    maybeDone();
                } else if (code >= 400) {
                    finish(new Error(`FTP ${code} (${state}) em ${host}${dirPath}: ${line}`));
                }
            }
        });
    });
}

async function listDirectory(dirPath, options = {}) {
    const safeDir = validateRemotePath(dirPath);
    const hosts = Array.isArray(options.hosts) && options.hosts.length ? options.hosts : DEFAULT_HOSTS;
    const timeoutMs = options.timeoutMs || 10000;
    let lastErr = null;
    for (const host of hosts) {
        try {
            return await _listOnHost(host, safeDir, timeoutMs);
        } catch (err) {
            lastErr = err;
        }
    }
    throw lastErr || new Error(`Falha ao listar ${safeDir}`);
}

function _streamOnHost(host, remotePath, handlers, options = {}) {
    const timeoutMs = options.timeoutMs || 30000;
    const maxBytes = options.maxBytes || 0;

    return new Promise((resolve, reject) => {
        const ctrl = net.createConnection({ host, port: 21, timeout: timeoutMs });
        let buf = '';
        let state = 'WELCOME';
        let dataSocket = null;
        let knownSize = null;
        let totalBytes = 0;
        let dataEnded = false;
        let ctrlDone = false;
        let started = false;
        let settled = false;

        const finish = (err) => {
            if (settled) return;
            settled = true;
            try { ctrl.destroy(); } catch (e) {}
            try { if (dataSocket) dataSocket.destroy(); } catch (e) {}
            if (err) {
                if (handlers && typeof handlers.onError === 'function') handlers.onError(err, started);
                reject(err);
            } else {
                if (handlers && typeof handlers.onEnd === 'function') handlers.onEnd(totalBytes);
                resolve({ bytes: totalBytes, knownSize, host });
            }
        };

        const maybeDone = () => {
            if (ctrlDone && dataEnded) finish(null);
        };

        ctrl.on('error', finish);
        ctrl.on('timeout', () => finish(new Error(`Timeout FTP RETR em ${host}${remotePath}`)));

        ctrl.on('data', (chunk) => {
            buf += chunk.toString('latin1');
            const lines = buf.split(/\r?\n/);
            buf = lines.pop();
            for (const line of lines) {
                if (!line || /^\d{3}-/.test(line)) continue;
                const code = parseInt(line.slice(0, 3), 10);
                if (state === 'WELCOME' && code === 220) {
                    state = 'USER';
                    ctrl.write(`USER ${DEFAULT_USER}\r\n`);
                } else if (state === 'USER' && code === 331) {
                    state = 'PASS';
                    ctrl.write(`PASS ${DEFAULT_PASS}\r\n`);
                } else if ((state === 'PASS' || state === 'USER') && code === 230) {
                    state = 'TYPE';
                    ctrl.write('TYPE I\r\n');
                } else if (state === 'TYPE' && code === 200) {
                    state = 'SIZE';
                    ctrl.write(`SIZE ${remotePath}\r\n`);
                } else if (state === 'SIZE') {
                    if (code === 213) {
                        const sz = parseInt(line.slice(4).trim(), 10);
                        if (Number.isFinite(sz) && sz >= 0) knownSize = sz;
                        if (maxBytes > 0 && knownSize && knownSize > maxBytes) {
                            const err = new Error(`Arquivo excede o limite de streaming (${formatBytes(knownSize)} > ${formatBytes(maxBytes)})`);
                            err.code = 'FILE_TOO_LARGE';
                            err.size = knownSize;
                            return finish(err);
                        }
                    }
                    state = 'PASV';
                    ctrl.write('PASV\r\n');
                } else if (state === 'PASV' && code === 227) {
                    const target = _parsePasv(line, host);
                    dataSocket = net.createConnection({ host: target.host, port: target.port, timeout: timeoutMs });
                    dataSocket.on('data', (chunkBuf) => {
                        totalBytes += chunkBuf.length;
                        if (maxBytes > 0 && totalBytes > maxBytes) {
                            const err = new Error(`Arquivo excede o limite de streaming (${formatBytes(maxBytes)})`);
                            err.code = 'FILE_TOO_LARGE';
                            return finish(err);
                        }
                        if (!started) {
                            started = true;
                            if (handlers && typeof handlers.onStart === 'function') {
                                handlers.onStart({ size: knownSize, host });
                            }
                        }
                        if (handlers && typeof handlers.onData === 'function') {
                            handlers.onData(chunkBuf);
                        }
                    });
                    dataSocket.on('end', () => { dataEnded = true; maybeDone(); });
                    dataSocket.on('close', () => { dataEnded = true; maybeDone(); });
                    dataSocket.on('error', finish);
                    dataSocket.on('timeout', () => finish(new Error(`Timeout canal de dados FTP RETR em ${host}`)));
                    state = 'RETR';
                    ctrl.write(`RETR ${remotePath}\r\n`);
                } else if (state === 'RETR' && (code === 226 || code === 250)) {
                    ctrlDone = true;
                    try { ctrl.write('QUIT\r\n'); } catch (e) {}
                    maybeDone();
                } else if (code >= 400) {
                    const err = new Error(`FTP ${code} (${state}) em ${host}${remotePath}: ${line}`);
                    err.ftpCode = code;
                    finish(err);
                }
            }
        });
    });
}

async function streamFile(remotePath, handlers, options = {}) {
    const safePath = validateRemotePath(remotePath);
    const hosts = Array.isArray(options.hosts) && options.hosts.length ? options.hosts : DEFAULT_HOSTS;
    let lastErr = null;
    for (const host of hosts) {
        let alreadyStarted = false;
        try {
            return await _streamOnHost(host, safePath, {
                onStart(meta) {
                    alreadyStarted = true;
                    if (handlers && typeof handlers.onStart === 'function') handlers.onStart(meta);
                },
                onData(chunk) {
                    if (handlers && typeof handlers.onData === 'function') handlers.onData(chunk);
                },
                onEnd(bytes) {
                    if (handlers && typeof handlers.onEnd === 'function') handlers.onEnd(bytes);
                }
            }, options);
        } catch (err) {
            lastErr = err;
            if (alreadyStarted || err.code === 'FILE_TOO_LARGE' || err.ftpCode === 550) {
                throw err;
            }
        }
    }
    throw lastErr || new Error(`Falha ao transferir ${safePath}`);
}

async function downloadToBuffer(remotePath, options = {}) {
    const chunks = [];
    let meta = {};
    const res = await streamFile(remotePath, {
        onStart(info) { meta = info; },
        onData(chunk) { chunks.push(chunk); }
    }, options);
    return {
        buffer: Buffer.concat(chunks),
        bytes: res.bytes,
        size: meta.size || res.bytes,
        host: res.host
    };
}

async function downloadToFile(remotePath, destPath, options = {}) {
    const dir = path.dirname(destPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const tmpPath = `${destPath}.tmp_${Date.now()}`;
    const ws = fs.createWriteStream(tmpPath);
    try {
        const res = await streamFile(remotePath, {
            onData(chunk) { ws.write(chunk); }
        }, options);
        await new Promise((resolve, reject) => {
            ws.end(() => resolve());
            ws.on('error', reject);
        });
        fs.renameSync(tmpPath, destPath);
        return { destPath, bytes: res.bytes, host: res.host };
    } catch (err) {
        try { ws.destroy(); } catch (e) {}
        try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch (e) {}
        throw err;
    }
}

module.exports = {
    DEFAULT_HOSTS,
    formatBytes,
    validateRemotePath,
    parseFtpListOutput,
    listDirectory,
    streamFile,
    downloadToBuffer,
    downloadToFile
};
