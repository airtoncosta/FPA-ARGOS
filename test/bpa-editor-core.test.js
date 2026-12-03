const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const corePath = path.join(
    __dirname,
    '..',
    'code_sandbox_light_git_fe61910d_1781185357',
    'js',
    'bpa-editor-core.js'
);

const BpaEditorCore = require(corePath);

function buildSampleBpaIRow(overrides = {}) {
    const fields = {
        tipoRegistro: '03',
        cnes: '3889157',
        competencia: '202610',
        cnsProfissional: '700009586731108',
        cbo: '223605',
        dtAtendimento: '20261008',
        folha: '001',
        sequencia: '01',
        procedimento: '0301010048',
        cnsPaciente: '',
        sexo: 'F',
        municipioIbge: '210120',
        cid: '',
        idade: '064',
        quantidade: '000001',
        caraterAtendimento: '01',
        autorizacao: '',
        origem: 'BPA',
        nomePaciente: 'THAYLLA FERNANDA LIMA DA COSTA',
        dtNascimento: '19620113',
        racaCor: '03',
        etnia: '',
        nacionalidade: '010',
        servico: '',
        classificacao: '',
        codigoEquipe: '',
        codigoArea: '',
        cnpjExecutante: '',
        cep: '65700000',
        codigoLogradouro: '081',
        logradouro: 'RUA PRINCIPAL',
        complemento: '',
        numero: 'SN',
        bairro: 'CENTRO',
        telefone: '',
        reservadoDatasus: '',
        cpfPaciente: '13428607309',
        situacaoRua: ' ',
        semCpfFlag: ' ',
        ...overrides
    };

    const padNum = (v, n) => String(v ?? '').replace(/\D/g, '').slice(0, n).padStart(n, '0');
    const padTxt = (v, n) => String(v ?? '').slice(0, n).padEnd(n, ' ');

    return (
        padNum(fields.tipoRegistro, 2) +
        padNum(fields.cnes, 7) +
        padNum(fields.competencia, 6) +
        padNum(fields.cnsProfissional, 15) +
        padNum(fields.cbo, 6) +
        padNum(fields.dtAtendimento, 8) +
        padNum(fields.folha, 3) +
        padNum(fields.sequencia, 2) +
        padNum(fields.procedimento, 10) +
        padTxt(fields.cnsPaciente, 15) +
        padTxt(fields.sexo, 1) +
        padNum(fields.municipioIbge, 6) +
        padTxt(fields.cid, 4) +
        padNum(fields.idade, 3) +
        padNum(fields.quantidade, 6) +
        padNum(fields.caraterAtendimento, 2) +
        padTxt(fields.autorizacao, 13) +
        padTxt(fields.origem, 3) +
        padTxt(fields.nomePaciente, 30) +
        padNum(fields.dtNascimento, 8) +
        padNum(fields.racaCor, 2) +
        padTxt(fields.etnia, 4) +
        padNum(fields.nacionalidade, 3) +
        padTxt(fields.servico, 3) +
        padTxt(fields.classificacao, 3) +
        padTxt(fields.codigoEquipe, 8) +
        padTxt(fields.codigoArea, 4) +
        padTxt(fields.cnpjExecutante, 14) +
        padNum(fields.cep, 8) +
        padNum(fields.codigoLogradouro, 3) +
        padTxt(fields.logradouro, 30) +
        padTxt(fields.complemento, 10) +
        padTxt(fields.numero, 5) +
        padTxt(fields.bairro, 30) +
        padTxt(fields.telefone, 11) +
        padTxt(fields.reservadoDatasus, 50) +
        padTxt(fields.cpfPaciente, 11) +
        padTxt(fields.situacaoRua, 1) +
        padTxt(fields.semCpfFlag, 1)
    );
}

test('schema BPA-I cobre exatamente 351 bytes e BPA-C cobre 48 bytes', () => {
    const sumI = BpaEditorCore.BPA_I_FIELDS.reduce((acc, f) => acc + f.length, 0);
    const sumC = BpaEditorCore.BPA_C_FIELDS.reduce((acc, f) => acc + f.length, 0);
    assert.equal(sumI, 351);
    assert.equal(sumC, 48);
});

test('parseFile lê todos os 39 campos do BPA-I e cabeçalho de 126 chars sem perda', () => {
    const row1 = buildSampleBpaIRow();
    assert.equal(row1.length, 351);
    const header =
        '01#BPA#202610000001000001' +
        BpaEditorCore.calcHeaderControl([{ procedimento: '0301010048', quantidade: '000001' }]) +
        ' '.repeat(36) +
        '00000000000000' +
        ' '.repeat(41) +
        'D05.00';
    assert.equal(header.length, 126);

    const parsed = BpaEditorCore.parseFile(header + '\r\n' + row1 + '\r\n');
    assert.equal(parsed.parseIssues.length, 0);
    assert.equal(parsed.records.length, 1);
    assert.equal(parsed.header.competencia, '202610');
    assert.equal(parsed.header.totalLinhas, 1);
    assert.equal(parsed.header.versaoLayout, 'D05.00');

    const f = parsed.records[0].fields;
    assert.equal(f.cnes, '3889157');
    assert.equal(f.cnsProfissional, '700009586731108');
    assert.equal(f.cbo, '223605');
    assert.equal(f.folha, '001');
    assert.equal(f.sequencia, '01');
    assert.equal(f.procedimento, '0301010048');
    assert.equal(f.nomePaciente, 'THAYLLA FERNANDA LIMA DA COSTA');
    assert.equal(f.dtNascimento, '19620113');
    assert.equal(f.cep, '65700000');
    assert.equal(f.codigoLogradouro, '081');
    assert.equal(f.logradouro, 'RUA PRINCIPAL');
    assert.equal(f.numero, 'SN');
    assert.equal(f.bairro, 'CENTRO');
    assert.equal(f.cpfPaciente, '13428607309');
    assert.equal(f.semCpfFlag, ' ');

    const serialized = BpaEditorCore.serializeRecord(parsed.records[0]);
    assert.equal(serialized, row1);
});

test('parseFile lê também linhas BPA-C (48 bytes) e preserva dados na serialização', () => {
    const bpac = '02' + '2460106' + '202610' + '225120' + '001' + '01' + '0301010072' + '030' + '000012' + 'BPA';
    assert.equal(bpac.length, 48);
    const header =
        '01#BPA#202610000001000001' +
        BpaEditorCore.calcHeaderControl([{ procedimento: '0301010072', quantidade: '000012' }]) +
        ' '.repeat(36) +
        '00000000000000' +
        ' '.repeat(41) +
        'D05.00';

    const parsed = BpaEditorCore.parseFile(header + '\r\n' + bpac + '\r\n');
    assert.equal(parsed.records.length, 1);
    assert.equal(parsed.records[0].tipo, 'BPA-C');
    assert.equal(parsed.records[0].fields.quantidade, '000012');
    assert.equal(BpaEditorCore.serializeRecord(parsed.records[0]), bpac);
});

test('updateRecordField normaliza acentos, recalcula idade e sincroniza flag byte 351', () => {
    const row = buildSampleBpaIRow();
    const header = '01#BPA#202610000001000001' + '1159' + ' '.repeat(36) + '0'.repeat(14) + ' '.repeat(41) + 'D05.00';
    const parsed = BpaEditorCore.parseFile(header + '\r\n' + row + '\r\n');
    const rec = parsed.records[0];

    BpaEditorCore.updateRecordField(rec, 'nomePaciente', 'João da Conceição Araújo');
    assert.equal(rec.fields.nomePaciente, 'JOAO DA CONCEICAO ARAUJO');

    BpaEditorCore.updateRecordField(rec, 'dtNascimento', '20001001');
    assert.equal(rec.fields.idade, '026');

    BpaEditorCore.updateRecordField(rec, 'cpfPaciente', '');
    BpaEditorCore.updateRecordField(rec, 'cnsPaciente', '701205076590319');
    assert.equal(rec.fields.semCpfFlag, 'S');

    BpaEditorCore.updateRecordField(rec, 'cpfPaciente', '13428607309');
    assert.equal(rec.fields.semCpfFlag, ' ');
    assert.equal(rec.fields.cnsPaciente, '');
});

test('applyBatchEdit e renumberFolhas respeitam exclusividade e limite de 99 linhas por folha', () => {
    const rows = [];
    for (let i = 1; i <= 105; i++) {
        rows.push(
            buildSampleBpaIRow({
                folha: '001',
                sequencia: String(((i - 1) % 99) + 1).padStart(2, '0'),
                cnsProfissional: '700009586731108',
                cpfPaciente: '13428607309'
            })
        );
    }
    rows.push(
        buildSampleBpaIRow({
            folha: '001',
            sequencia: '01',
            cnsProfissional: '705004668985258',
            cpfPaciente: '13428607309'
        })
    );
    const header = '01#BPA#202610000106000002' + '1111' + ' '.repeat(36) + '0'.repeat(14) + ' '.repeat(41) + 'D05.00';
    const state = BpaEditorCore.parseFile(header + '\r\n' + rows.join('\r\n') + '\r\n');

    BpaEditorCore.applyBatchEdit(state.records, [state.records[0].rowId, state.records[1].rowId], {
        cnes: '2460106',
        cbo: '225120'
    });
    assert.equal(state.records[0].fields.cnes, '2460106');
    assert.equal(state.records[1].fields.cbo, '225120');

    BpaEditorCore.renumberFolhas(state.records, { startFolha: 666 });
    assert.equal(state.records[0].fields.folha, '666');
    assert.equal(state.records[0].fields.sequencia, '01');
    // records[2..100] têm cns 700009586731108 + cnes 3889157 + cbo 223605 (99 linhas -> folha 667, seq 01..99)
    assert.equal(state.records[2].fields.folha, '667');
    assert.equal(state.records[2].fields.sequencia, '01');
    assert.equal(state.records[100].fields.folha, '667');
    assert.equal(state.records[100].fields.sequencia, '99');
    // 101º registro do mesmo grupo quebra para folha 668
    assert.equal(state.records[101].fields.folha, '668');
    assert.equal(state.records[101].fields.sequencia, '01');
    // profissional diferente no último registro inicia nova folha 669
    assert.equal(state.records[105].fields.folha, '669');
    assert.equal(state.records[105].fields.sequencia, '01');
});

test('repairLayoutAnomalies corrige mojibake UTF-8, CPF deslocado e flag 351 e registra no computeDiff', () => {
    const brokenLine =
        '03388915720261070000958673110822360520261008778620301010048               M210120    04800000101             BPACLEUBER REIS LOPES            1977112503    010                                65700000081SARGENTO MAURICIO                       73   DÃ\x82Â´AREIA                    ' +
        ' '.repeat(61) +
        '787430363  68';
    assert.equal(brokenLine.length, 351);

    const header = '01#BPA#2026100000020000011709' + ' '.repeat(36) + '0'.repeat(14) + ' '.repeat(41) + 'D05.00';
    const state = BpaEditorCore.parseFile(header + '\r\n' + brokenLine + '\r\n');

    const validationBefore = BpaEditorCore.validateAll(state.records);
    assert.ok(validationBefore.totalErrors > 0);

    const fixedCount = BpaEditorCore.repairLayoutAnomalies(state.records);
    assert.equal(fixedCount, 1);
    assert.equal(state.records[0].fields.bairro, 'D AREIA');
    assert.equal(state.records[0].fields.cpfPaciente, '78743036368');
    assert.equal(state.records[0].fields.situacaoRua, ' ');
    assert.equal(state.records[0].fields.semCpfFlag, ' ');

    const diff = BpaEditorCore.computeDiff(state, { headerMode: 'IMPORT' });
    assert.equal(diff.totalRecordsEdited, 1);
    assert.ok(diff.recordDiffs.some(d => d.fieldKey === 'cpfPaciente' && d.after === '78743036368'));
    assert.ok(diff.recordDiffs.some(d => d.fieldKey === 'bairro' && d.after === 'D AREIA'));

    const exported = BpaEditorCore.serializeFile(state, { headerMode: 'IMPORT' });
    const lines = exported.text.split('\r\n').filter(Boolean);
    assert.equal(lines.length, 2);
    assert.equal(lines[0].length, 126);
    assert.equal(lines[0].slice(13, 19), '000001');
    assert.equal(lines[1].length, 351);

    const exportedRemessa = BpaEditorCore.serializeFile(state, { headerMode: 'REMESSA' });
    assert.equal(exportedRemessa.text.split('\r\n')[0].slice(13, 19), '000002');

    const bytes = BpaEditorCore.encodeLatin1Bytes(exported.text);
    assert.ok(bytes instanceof Uint8Array);
    assert.equal(bytes.length, Buffer.from(exported.text, 'latin1').length);
});

test('lê arquivo real PAfisiot.OUT sem erros de parser e identifica todas as 3620 linhas', () => {
    const outPath = 'C:/Users/Controle/.gemini/antigravity/brain/7b687486-b7d4-479b-87be-011008300604/.user_uploaded/media_1796298256915_3b02d64e.out';
    if (!fs.existsSync(outPath)) return;
    const rawText = fs.readFileSync(outPath, 'latin1');
    const state = BpaEditorCore.parseFile(rawText);
    assert.equal(state.records.length, 3620);
    assert.equal(state.header.totalLinhas, 3621);
    assert.equal(state.header.totalFolhas, 47);
    assert.equal(state.header.codigoControle, '1709');
});

test('integração HTML e app.js possui seção, menu, scripts e IDs consistentes', () => {
    const baseDir = path.join(__dirname, '..', 'code_sandbox_light_git_fe61910d_1781185357');
    const html = fs.readFileSync(path.join(baseDir, 'index.html'), 'utf8');
    const editorJs = fs.readFileSync(path.join(baseDir, 'js', 'bpa-editor-module.js'), 'utf8');
    const appJs = fs.readFileSync(path.join(baseDir, 'js', 'app.js'), 'utf8');

    assert.ok(html.includes('data-section="editor-bpa"'), 'Menu lateral deve conter Editor BPA');
    assert.ok(html.includes('id="section-editor-bpa"'), 'Seção section-editor-bpa deve existir');
    assert.ok(html.includes('css/bpa-editor.css'), 'CSS bpa-editor.css deve estar linkado');
    assert.ok(html.includes('js/bpa-editor-core.js'), 'Script bpa-editor-core.js deve estar importado');
    assert.ok(html.includes('js/bpa-editor-module.js'), 'Script bpa-editor-module.js deve estar importado');
    assert.ok(html.includes('value="warnings">Somente em Alertas</option>'), 'Filtro Status deve conter Somente em Alertas');
    assert.ok(html.includes('value="errors">Somente com Erros</option>'), 'Filtro Status deve conter Somente com Erros');
    assert.ok(html.includes('value="edited">Edições Realizadas</option>'), 'Filtro Status deve conter Edições Realizadas');
    assert.ok(html.includes('id="editorBpaLoteScope"') && html.includes('COM ERROS'), 'Editar em lote deve conter escopo COM ERROS');
    assert.ok(appJs.includes("'editor-bpa'") && appJs.includes('BpaEditorModule.init()'), 'app.js deve inicializar BpaEditorModule');

    const dynamicIds = new Set(['btnEditorPagePrev', 'btnEditorPageNext']);
    const referencedIds = new Set(
        [...editorJs.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)]
            .map(m => m[1])
            .filter(id => !dynamicIds.has(id))
    );
    for (const id of referencedIds) {
        assert.ok(html.includes(`id="${id}"`), `ID ${id} referenciado em bpa-editor-module.js deve existir no index.html`);
    }
});

test('validação SIGTAP de Serviço/Classificação assinala ALERTA apenas na linha divergente na mesma folha', () => {
    const l1 = buildSampleBpaIRow({ folha: '001', sequencia: '01', procedimento: '0302050027', servico: '135', classificacao: '011' });
    const l2 = buildSampleBpaIRow({ folha: '001', sequencia: '02', procedimento: '0301010048', servico: '', classificacao: '' });
    const l3 = buildSampleBpaIRow({ folha: '001', sequencia: '03', procedimento: '0302050027', servico: '', classificacao: '' });
    const l4 = buildSampleBpaIRow({ folha: '001', sequencia: '04', procedimento: '0301010048', servico: '135', classificacao: '011' });
    const header = '01#BPA#2026100000040000011111' + ' '.repeat(36) + '0'.repeat(14) + ' '.repeat(41) + 'D05.00';

    const state = BpaEditorCore.parseFile([header, l1, l2, l3, l4].join('\r\n') + '\r\n');
    const sigtapServices = {
        '202610:0302050027': {
            loaded: true,
            servicos: [{ servico: '135', classificacao: '011' }]
        },
        '202610:0301010048': {
            loaded: true,
            servicos: []
        }
    };

    const res = BpaEditorCore.validateAll(state.records, sigtapServices);
    assert.equal(res.errorsByRowId[state.records[0].rowId].length, 0, 'Linha 1 (0302050027 com 135/011) deve estar OK');
    assert.equal(res.errorsByRowId[state.records[1].rowId].length, 0, 'Linha 2 (0301010048 vazio) deve estar OK');
    assert.equal(res.errorsByRowId[state.records[2].rowId].length, 1, 'Linha 3 (0302050027 vazio) deve ter 1 alerta');
    assert.equal(res.errorsByRowId[state.records[2].rowId][0].severity, 'warning');
    assert.equal(res.errorsByRowId[state.records[3].rowId].length, 1, 'Linha 4 (0301010048 com 135/011) deve ter 1 alerta');
    assert.equal(res.errorsByRowId[state.records[3].rowId][0].severity, 'warning');
});
