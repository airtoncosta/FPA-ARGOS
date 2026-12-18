const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const {
    validateRemotePath,
    parseFtpListOutput,
    formatBytes
} = require('../lib/datasus-ftp-client');

test('validateRemotePath aceita caminhos válidos dentro de /siasus/ incluindo espaços no nome', () => {
    assert.equal(
        validateRemotePath('/siasus/autorizador/Manual 6.5.0.0.pdf'),
        '/siasus/autorizador/Manual 6.5.0.0.pdf'
    );
    assert.equal(
        validateRemotePath('/siasus/APAC/APACMAG_0404.exe'),
        '/siasus/APAC/APACMAG_0404.exe'
    );
    assert.equal(
        validateRemotePath('siasus/BPA/BPAMAG0501.exe'),
        '/siasus/BPA/BPAMAG0501.exe'
    );
});

test('validateRemotePath bloqueia path traversal, injeção CRLF e pastas fora de /siasus/', () => {
    assert.throws(() => validateRemotePath('/siasus/APAC/../../etc/passwd'), /inválido|permitido/i);
    assert.throws(() => validateRemotePath('/cnes/CNES.zip'), /permitido/i);
    assert.throws(() => validateRemotePath('/siasus/APAC/a.exe\r\nDELE b.exe'), /inválido/i);
    assert.throws(() => validateRemotePath(''), /inválido/i);
});

test('parseFtpListOutput interpreta listagem Windows/IIS do DATASUS preservando nomes com espaços e datas', () => {
    const sample = [
        '11-19-26  09:50AM                64712 Autorizador_Leiame.txt',
        '12-15-25  02:10PM              4512345 Manual 6.5.0.0.pdf',
        '11-19-26  09:50AM              3879731 AUTORIZADOR_VER6640.exe',
        '12-08-26  09:36AM       <DIR>          Historico',
        ''
    ].join('\r\n');

    const entries = parseFtpListOutput(sample, '/siasus/autorizador');
    assert.equal(entries.length, 4);

    const manual = entries.find(e => e.nome === 'Manual 6.5.0.0.pdf');
    assert.ok(manual, 'Deve preservar nome com espaços');
    assert.equal(manual.caminhoFtp, '/siasus/autorizador/Manual 6.5.0.0.pdf');
    assert.equal(manual.tamanhoBytes, 4512345);
    assert.equal(manual.dataIso, '2025-12-15');
    assert.equal(manual.dataFormatada, '15/12/2025');
    assert.equal(manual.isDir, false);

    const dir = entries.find(e => e.nome === 'Historico');
    assert.ok(dir);
    assert.equal(dir.isDir, true);
});

test('formatBytes formata B, KB e MB corretamente', () => {
    assert.equal(formatBytes(513), '513 B');
    assert.equal(formatBytes(68710), '67.1 KB');
    assert.equal(formatBytes(2113820), '2.0 MB');
});
