const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'code_sandbox_light_git_fe61910d_1781185357', 'js', 'cnes-diff-engine.js'), 'utf8');
const context = { window: {} };
vm.runInNewContext(source, context);
const engine = context.window.CnesDiffEngine;

test('preserva vínculos distintos do mesmo CNS e CBO na comparação mensal', () => {
    const previous = [{ cnes: '0123456', profissionais: [
        { linkIdentity: 'link-a', cns: '700000000000001', cbo: '223505', chTotal: 20, nome: 'ANA' },
        { linkIdentity: 'link-b', cns: '700000000000001', cbo: '223505', chTotal: 10, nome: 'ANA' }
    ] }];
    const current = [{ cnes: '0123456', profissionais: [
        { linkIdentity: 'link-a', cns: '700000000000001', cbo: '223505', chTotal: 30, nome: 'ANA' },
        { linkIdentity: 'link-b', cns: '700000000000001', cbo: '223505', chTotal: 10, nome: 'ANA' }
    ] }];
    const result = engine.compararCompetencias(previous, current);

    assert.equal(result.totalAnterior, 2);
    assert.equal(result.totalAtual, 2);
    assert.equal(result.resumo.entradas, 0);
    assert.equal(result.resumo.saidas, 0);
    assert.equal(result.resumo.alteracoesCargaHoraria, 1);
});

test('não publica alerta Portaria 134 inferido por soma municipal sem fonte oficial', () => {
    const previous = [{ cnes: '0123456', profissionais: [
        { linkIdentity: 'link-a', cns: '700000000000001', cbo: '223505', chTotal: 40, nome: 'ANA' },
        { linkIdentity: 'link-b', cns: '700000000000001', cbo: '223505', chTotal: 20, nome: 'ANA' }
    ] }];
    const current = [{ cnes: '0123456', profissionais: [
        { linkIdentity: 'link-a', cns: '700000000000001', cbo: '223505', chTotal: 44, nome: 'ANA' },
        { linkIdentity: 'link-b', cns: '700000000000001', cbo: '223505', chTotal: 20, nome: 'ANA' }
    ] }];

    const result = engine.compararCompetencias(previous, current);

    assert.equal(result.resumo.alertasPortaria134, 0);
    assert.equal(result.detalhes.alertasPortaria134.length, 0);
    assert.equal(result.detalhes.alteracoesCargaHoraria[0].portaria134, '');
    assert.match(result.detalhes.alteracoesCargaHoraria[0].triagem || '', />40h/);
});

test('preserva observação oficial da Portaria 134 somente com proveniência CNES', () => {
    const current = [{ cnes: '0123456', profissionais: [{
        linkIdentity: 'link-a', cns: '700000000000001', cbo: '223505', chTotal: 44,
        nome: 'ANA', portaria134: 'Artigo 2º', portaria134Fonte: 'CNES_OFICIAL', portaria134Competencia: '202608'
    }] }];
    const result = engine.compararCompetencias([], current);

    assert.equal(result.resumo.alertasPortaria134, 1);
    assert.equal(result.detalhes.alertasPortaria134[0].portaria134, 'Artigo 2º');
});

test('alinha vínculos idênticos entre competência DBC (codigoVinculacao 6 dígitos) e Full-ZIP (códigos separados) sem gerar entradas/saídas falsas', () => {
    const previous = [{
        cnes: '2458004',
        nomeFantasia: 'HOSPITAL MUNICIPAL',
        profissionais: [
            {
                linkIdentity: 'dbc-hash-permanece',
                cns: '702406010931220',
                cbo: '322430',
                codigoVinculacao: '010301',
                codigoVinculo: '',
                codigoSubVinculo: '',
                chAmb: 40,
                chTotal: 40,
                nome: 'PERMANECE IGUAL'
            },
            {
                linkIdentity: 'dbc-hash-altera-ch',
                cns: '702406010931221',
                cbo: '223505',
                codigoVinculacao: '010100',
                codigoVinculo: '',
                codigoSubVinculo: '',
                chAmb: 40,
                chTotal: 40,
                nome: 'ALTEROU CARGA'
            },
            {
                linkIdentity: 'dbc-hash-saiu',
                cns: '702406010931222',
                cbo: '225125',
                codigoVinculacao: '010301',
                codigoVinculo: '',
                codigoSubVinculo: '',
                chAmb: 20,
                chTotal: 20,
                nome: 'DESLIGADO REAL'
            }
        ]
    }];

    const current = [{
        cnes: '2458004',
        nomeFantasia: 'HOSPITAL MUNICIPAL',
        profissionais: [
            {
                linkIdentity: 'fullzip-hash-permanece-diferente',
                cns: '702406010931220',
                cbo: '322430',
                codigoVinculacao: '01',
                codigoVinculo: '03',
                codigoSubVinculo: '01',
                chAmb: 40,
                chTotal: 40,
                nome: 'PERMANECE IGUAL'
            },
            {
                linkIdentity: 'fullzip-hash-altera-ch-diferente',
                cns: '702406010931221',
                cbo: '223505',
                codigoVinculacao: '01',
                codigoVinculo: '01',
                codigoSubVinculo: '00',
                chAmb: 30,
                chTotal: 30,
                nome: 'ALTEROU CARGA'
            },
            {
                linkIdentity: 'fullzip-hash-novo',
                cns: '702406010931223',
                cbo: '223505',
                codigoVinculacao: '01',
                codigoVinculo: '03',
                codigoSubVinculo: '01',
                chAmb: 40,
                chTotal: 40,
                nome: 'NOVO VINCULO REAL'
            }
        ]
    }];

    const result = engine.compararCompetencias(previous, current);

    assert.equal(result.resumo.entradas, 1);
    assert.equal(result.detalhes.entradas[0].nome, 'NOVO VINCULO REAL');
    assert.equal(result.resumo.saidas, 1);
    assert.equal(result.detalhes.saidas[0].nome, 'DESLIGADO REAL');
    assert.equal(result.resumo.alteracoesCargaHoraria, 1);
    assert.equal(result.detalhes.alteracoesCargaHoraria[0].nome, 'ALTEROU CARGA');
    assert.equal(result.detalhes.alteracoesCargaHoraria[0].diferencaCh, -10);
});
