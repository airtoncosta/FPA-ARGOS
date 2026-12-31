const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357');
const ApacOciEngine = require(path.join(ROOT, 'js/apac-oci-engine.js'));

const REAL_FILE_PATH = 'c:\\Users\\mathe\\Downloads\\RSINTESE APACS OUTUBRO 2026.OUT';
const SIGTAP_PATH = path.join(ROOT, 'sigtap_data/sigtap_vigente.json');
const CNES_PATH = path.join(ROOT, 'cnes_data/cnes_210120_202608.json');

function loadSigtapLookup() {
    if (!fs.existsSync(SIGTAP_PATH)) return () => null;
    const raw = fs.readFileSync(SIGTAP_PATH, 'utf8').replace(/^\uFEFF/, '');
    const sigtap = JSON.parse(raw);
    return (code) => sigtap[String(code || '').replace(/\D/g, '')] || null;
}

function loadCnesLookup() {
    if (!fs.existsSync(CNES_PATH)) return null;
    const raw = fs.readFileSync(CNES_PATH, 'utf8').replace(/^\uFEFF/, '');
    const cnesData = JSON.parse(raw);
    const estabs = cnesData.estabelecimentos || [];
    return (cns, cnesExec) => {
        const cleanCns = String(cns || '').replace(/\D/g, '');
        const cleanCnes = String(cnesExec || '').replace(/\D/g, '');
        if (!cleanCns) return null;

        let foundName = '';
        let linked = false;
        const cbosSet = new Set();

        for (const est of estabs) {
            const estCnes = String(est.cnes || '').replace(/\D/g, '');
            const matchesEst = cleanCnes && estCnes === cleanCnes;
            for (const p of (est.profissionais || [])) {
                const pCns = String(p.cns || p.cnsMaster || '').replace(/\D/g, '');
                if (pCns !== cleanCns) continue;
                if (!foundName && p.nome) foundName = p.nome;
                if (matchesEst) {
                    linked = true;
                    if (p.cbo) cbosSet.add(String(p.cbo).trim());
                }
            }
        }
        if (!foundName && !linked) return null;
        return {
            nome: foundName,
            cbos: Array.from(cbosSet),
            vinculadoUnidade: linked
        };
    };
}

function buildSyntheticApacSpool() {
    return [
        '\x1b&l1o5.45C\x1b(s0p12H',
        'BDSIA202611a************************************************************ 06.12',
        ' BACABAL             SISTEMA DE INFORMACOES AMBULATORIAIS      SAS/DATASUS/0570',
        ' 15/12/2026         SINTESE DA PRODUCAO DO APAC - NOV/2026             09:10:00',
        ' ******************************************************************************\x1b&l1o5.45C\x1b(s0p16.66H',
        ' Estab.Exec. : 1234567 - HOSPITAL MUNICIPAL TESTE',
        ' Estab.Solic.: 7654321  Numero da APAC Anterior : 0000000000000  C.Atend.:01 ELETIVO',
        ' APAC: 212699900001-1      Validade: 01/11/2026 - 30/12/2026  Tipo:INICIAL',
        ' Proced.Princ:030402013 TRATAMENTO ONCOLOGICO',
        ' Processamento:11/2026  Producao:11/2026 Serv/Class:132/001',
        ' Mot.Saida/Perm.: 12 - ALTA MELHORADO                           Dt. Alta : 20/11/2026',
        ' ------------------------------------------------------------------',
        ' Paciente   : 700002651604105  - MARIA TESTE DA SILVA',
        ' Mae        : JOANA TESTE                     Nacion.: 010 BRASIL',
        ' Responsavel: JOANA TESTE                     Sexo : F Dt.Nasc.: 10/05/1980',
        ' Municipio  : 210120  BACABAL                                  CEP : 65700000',
        ' Logradouro : 081-RUA',
        ' Endereco   : DAS FLORES                     Numero : 100   Compl.: AP 2',
        ' Bairro     : CENTRO                         Telefone : (99) 99999-0000',
        ' E-Mail     : maria@teste.br                           Raca:01 BRANCA Etnia:',
        ' Fonte Or\xe7amentaria: FAEC',
        ' CID Principal: C509',
        ' CID Secundario: Z853',
        ' ------------------------------------------------------------------',
        ' MEDICO SOLICITANTE:                    DR SOLICITANTE TESTE',
        ' CNS: 700002617563701',
        ' AUTORIZADOR:                           DR AUTORIZADOR TESTE',
        ' CNS: 708404776393960  COD.ORG.EMISSOR : M210120217',
        ' CNS Profiss.Executante:709999999999999 INE:0001234567 Rms:2001 10/12/2026',
        ' SQ PROC.       CBO   Qt.Prz. Equipe       Cnes Terc.     Vl.Prz. Qt.Apvd    Vl.Apvd    SITUACAO\x1b&l1o5.45C\x1b(s0p12H',
        '\x0cBDSIA202611a************************************************************ 06.12',
        ' BACABAL             SISTEMA DE INFORMACOES AMBULATORIAIS      SAS/DATASUS/0570',
        ' 15/12/2026         SINTESE DA PRODUCAO DO APAC - NOV/2026             09:10:00',
        ' ******************************************************************************',
        '     APAC: 2126999000011  ANO MES: 202611 - CONTINUACAO\x1b&l1o5.45C\x1b(s0p16.66H',
        ' SQ PROC.       CBO   Qt.Prz. Equipe       Cnes Terc.     Vl.Prz. Qt.Apvd    Vl.Apvd    SITUACAO',
        ' 01 030402013-3 225121       1 0001234567 7654321          250,00      1    250,00 APROVADO TOTALMENTE',
        ' 02 020101056-9 225121       1                              70,00      0      0,00 PROCEDIMENTO REJEITADO',
        '                             2                             320,00      1    250,00',
        ' -------------------------------------------------------------------------------',
        ' Estab.Exec. : 7654321 - CLINICA SEGUNDA TESTE',
        ' Estab.Solic.: 7654321  Numero da APAC Anterior : 0000000000000  C.Atend.:01 ELETIVO',
        ' APAC: 212699900002-0      Validade: 01/11/2026 - 30/12/2026  Tipo:UNICA',
        ' Proced.Princ:030402013 TRATAMENTO ONCOLOGICO',
        ' Processamento:11/2026  Producao:11/2026 Serv/Class:   /',
        ' Mot.Saida/Perm.: 12 - ALTA MELHORADO                           Dt. Alta : 22/11/2026',
        ' ------------------------------------------------------------------',
        ' Paciente   : 700002651604105  - MARIA TESTE DA SILVA',
        ' Mae        : JOANA TESTE                     Nacion.: 010 BRASIL',
        ' Responsavel: JOANA TESTE                     Sexo : F Dt.Nasc.: 10/05/1980',
        ' Municipio  : 210120  BACABAL                                  CEP : 65700000',
        ' Logradouro : 081-RUA',
        ' Endereco   : DAS FLORES                     Numero : 100   Compl.:',
        ' Bairro     : CENTRO                         Telefone : (  )',
        ' E-Mail     :                                          Raca:01 BRANCA Etnia:',
        ' Fonte Or\xe7amentaria:',
        ' ------------------------------------------------------------------',
        ' MEDICO SOLICITANTE:                    DR SOLICITANTE TESTE',
        ' CNS: 700002617563701',
        ' AUTORIZADOR:                           DR AUTORIZADOR VARIANTE',
        ' CNS: 708404776393960  COD.ORG.EMISSOR : M210120217',
        ' CNS Profiss.Executante:709999999999999 INE:           Rms:2002 12/12/2026',
        ' SQ PROC.       CBO   Qt.Prz. Equipe       Cnes Terc.     Vl.Prz. Qt.Apvd    Vl.Apvd    SITUACAO',
        ' 01 030402013-3 225121       1                             250,00      1    250,00 APROVADO TOTALMENTE',
        '                             1                             250,00      1    250,00',
        ' -------------------------------------------------------------------------------\x12'
    ].join('\n');
}

test('isApacSinteseContent aceita RSINTESE APAC e rejeita BPA Síntese', () => {
    assert.equal(ApacOciEngine.isApacSinteseContent(buildSyntheticApacSpool()), true);

    const bpaSample = [
        'BDSIA202601a************************************************************ 06.12',
        ' BACABAL MA          SISTEMA DE INFORMACOES AMBULATORIAIS      SAS/DATASUS/0570',
        ' 03/06/2026             SINTESE DA PRODUCAO - JAN/2026                 12:23:42',
        ' UNIDADE  : 6922902 - HOSPITAL MATERNO INFANTIL',
        ' 01/2026 001 01 010103002-9 251605       1       0,00       1       0,00 APROVADO TOTALMENTE'
    ].join('\n');
    assert.equal(ApacOciEngine.isApacSinteseContent(bpaSample), false);
    assert.equal(ApacOciEngine.isApacSinteseContent(''), false);
});

test('Parser sintético: glosa parcial, continuação, Equipe/Cnes Terc., CNS 15d, CIDs, múltiplos CNES e duplicidade', () => {
    const mockCnes = (cns, est) => {
        if (cns === '709999999999999') return { nome: '', cbos: [], vinculadoUnidade: false };
        return null;
    };
    const lote = ApacOciEngine.parseApacSintese(buildSyntheticApacSpool(), {
        fileName: 'SYNTHETIC.OUT',
        sigtapLookup: () => null,
        cboLookup: (c) => (c === '225121' ? 'Médico oncologista clínico' : ''),
        cnesLookup: mockCnes,
        cnesBaseDisponivel: true
    });

    assert.equal(lote.apacs.length, 2);
    assert.equal(lote.meta.totalPaginas, 2);
    assert.equal(lote.meta.totalContinuacoes, 1);
    assert.equal(lote.resumo.valApresentado, 570);
    assert.equal(lote.resumo.valAprovado, 500);
    assert.equal(lote.resumo.valGlosado, 70);
    assert.equal(lote.resumo.estabelecimentos, 2);

    const a1 = lote.apacs[0];
    assert.equal(a1.numeroApac, '212699900001-1');
    assert.equal(a1.teveContinuacao, true);
    assert.equal(a1.integridadeOk, true);
    assert.equal(a1.paciente.tipoDocumento, 'CNS');
    assert.equal(a1.paciente.telefone, '(99) 99999-0000');
    assert.equal(a1.paciente.email, 'maria@teste.br');
    assert.equal(a1.fonteOrcamentaria, 'FAEC');
    assert.equal(a1.cidPrincipal, 'C509');
    assert.equal(a1.cidSecundario, 'Z853');
    assert.equal(a1.profissionais.ine, '0001234567');
    assert.equal(a1.situacaoGeral, 'APROVADO PARCIALMENTE');
    assert.equal(a1.procedimentos.length, 2);
    assert.equal(a1.procedimentos[0].equipe, '0001234567');
    assert.equal(a1.procedimentos[0].cnesTerceiro, '7654321');
    assert.equal(a1.procedimentos[1].qtdGlosada, 1);
    assert.equal(a1.procedimentos[1].valGlosado, 70);
    assert.equal(a1.procedimentos[1].situacao, 'PROCEDIMENTO REJEITADO');

    const codigos = new Set(lote.auditoria.achados.map(x => x.codigo));
    assert.equal(codigos.has('GLOSA_OU_REJEICAO_APAC'), true);
    assert.equal(codigos.has('VINCULO_CNES_EXECUTANTE'), true);
    assert.equal(codigos.has('DUPLICIDADE_PACIENTE_COMPETENCIA'), true);
    assert.equal(codigos.has('GRAFIA_DIVERGENTE_PROFISSIONAL'), true);

    const vinc = lote.auditoria.achados.find(x => x.codigo === 'VINCULO_CNES_EXECUTANTE');
    assert.equal(vinc.severidade, 'CRITICA');
    assert.equal(vinc.totalAfetadas, 2);

    // Busca full-text multi-termo
    const hits = ApacOciEngine.filterApacs(lote.apacs, { query: 'maria c509 2001' });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].numeroApac, '212699900001-1');
});

test('Arquivo real RSINTESE APACS OUTUBRO 2026.OUT: extração integral, SIGTAP, CNES e auditoria', {
    skip: !fs.existsSync(REAL_FILE_PATH)
}, () => {
    const raw = fs.readFileSync(REAL_FILE_PATH, 'latin1');
    assert.equal(ApacOciEngine.isApacSinteseContent(raw), true);

    const lote = ApacOciEngine.parseApacSintese(raw, {
        fileName: 'RSINTESE APACS OUTUBRO 2026.OUT',
        sigtapLookup: loadSigtapLookup(),
        cboLookup: (c) => (c === '225250' ? 'Médico ginecologista e obstetra' : ''),
        cnesLookup: loadCnesLookup(),
        cnesBaseDisponivel: fs.existsSync(CNES_PATH)
    });

    assert.equal(lote.meta.bdsia, 'BDSIA202610b');
    assert.equal(lote.meta.competencia, 'OUT/2026');
    assert.equal(lote.meta.totalPaginas, 275);
    assert.equal(lote.meta.totalContinuacoes, 274);
    assert.equal(lote.resumo.totalApacs, 548);
    assert.equal(lote.resumo.ociCount, 548);
    assert.equal(lote.resumo.convCount, 0);
    assert.equal(lote.resumo.totalProcedimentos, 1644);
    assert.equal(lote.resumo.valApresentado, 109572.6);
    assert.equal(lote.resumo.valAprovado, 109572.6);
    assert.equal(lote.resumo.valGlosado, 0);
    assert.equal(lote.resumo.integridadeFalhas, 0);

    // Verifica integridade linha a linha em todas as 548 APACs
    assert.equal(lote.apacs.every(a => a.integridadeOk === true), true);
    assert.equal(lote.apacs.every(a => a.procedimentos.length === 3), true);
    assert.equal(lote.apacs.every(a => a.isOci === true && a.financiamentoCodigo === '04' && a.financiamentoLabel === 'FAEC'), true);

    // Verifica a última APAC quebrada entre páginas 274 e 275
    const last = lote.apacs.find(a => a.numeroApac === '212670600798-7');
    assert.ok(last);
    assert.equal(last.teveContinuacao, true);
    assert.equal(last.paciente.nome, 'KEVYLLA NNICOLE VALE DE CASTRO');
    assert.equal(last.paciente.tipoDocumento, 'CPF');
    assert.equal(last.paciente.documento, '63545022340');
    assert.equal(last.procedimentos.length, 3);
    assert.equal(last.totalAprovadoVal, 199.95);
    assert.equal(last.paciente.idade, 9);

    // Verifica resolução CNES dos 4 executantes
    const execNames = new Set(lote.agregacoes.porExecutante.map(e => e.nome));
    assert.equal(lote.agregacoes.porExecutante.length, 4);
    assert.equal(lote.agregacoes.porExecutante.every(e => e.vinculadoUnidade === true), true);
    assert.equal(execNames.has('PAULO LUIS RIBEIRO AGUIAR'), true);
    assert.equal(execNames.has('FRANCISCO DE ASSIS FRANCA DE MEDEIROS'), true);
    assert.equal(execNames.has('ANDERSON PEREIRA SOUSA'), true);
    assert.equal(execNames.has('HUMBERTO CARLOS VALE FEITOSA'), true);

    // Verifica achados esperados de auditoria
    const findAchado = (cod) => lote.auditoria.achados.find(x => x.codigo === cod);

    const sexo = findAchado('SEXO_INCOMPATIVEL_OCI');
    assert.ok(sexo);
    assert.equal(sexo.apacNumeros.includes('212670600418-1'), true);

    const grafias = findAchado('GRAFIA_DIVERGENTE_PROFISSIONAL');
    assert.ok(grafias);
    const autDetail = grafias.detalhes.find(d => d.cns === '708404776393960');
    assert.ok(autDetail);
    assert.equal(autDetail.quantidadeGrafias, 9);

    const intermun = findAchado('REFERENCIA_INTERMUNICIPAL');
    assert.ok(intermun);
    assert.equal(intermun.totalAfetadas, 3);

    const etaria = findAchado('FAIXA_ETARIA_ATIPICA');
    assert.ok(etaria);
    assert.equal(etaria.apacNumeros.includes('212670600798-7'), true);
    assert.equal(etaria.apacNumeros.includes('212670600756-9'), true);

    // Sem falsos positivos de vínculo CNES ou glosa
    assert.equal(findAchado('VINCULO_CNES_EXECUTANTE'), undefined);
    assert.equal(findAchado('GLOSA_OU_REJEICAO_APAC'), undefined);
    assert.equal(findAchado('INTEGRIDADE_TOTAL_APAC'), undefined);

    // Busca full-text em múltiplos campos
    assert.equal(ApacOciEngine.filterApacs(lote.apacs, { query: 'CLARYSSA' }).length, 1);
    assert.equal(ApacOciEngine.filterApacs(lote.apacs, { query: '06791976306' }).length, 1);
    assert.equal(ApacOciEngine.filterApacs(lote.apacs, { query: 'MARCILEA DA COSTA NOBRE' }).length, 1);
    assert.equal(ApacOciEngine.filterApacs(lote.apacs, { query: 'CIDADE JARDINS' }).length, 2);
    assert.equal(ApacOciEngine.filterApacs(lote.apacs, { query: '212670600798-7' }).length, 1);
    assert.equal(ApacOciEngine.filterApacs(lote.apacs, { query: 'PAULO LUIS' }).length, 389);
    assert.equal(ApacOciEngine.filterApacs(lote.apacs, { query: '020502016' }).length, 73);

    // Estabelecimento em meta para exibição em evidência
    assert.equal(Array.isArray(lote.meta.estabelecimentos), true);
    assert.equal(lote.meta.estabelecimentos.length, 1);
    assert.equal(lote.meta.estabelecimentos[0].cnes, '6922902');
    assert.equal(lote.meta.estabelecimentos[0].nome, 'HOSPITAL MATERNO INFANTIL');

    // Comparativo OCI vs Produção Individual (SIGTAP)
    const comp = ApacOciEngine.buildOciVsIndividualComparison(lote.apacs);
    assert.equal(comp.totalApacs, 548);
    assert.equal(comp.ociApacsCount, 548);
    assert.equal(comp.totalOciFaturado, 109572.6);
    assert.equal(comp.totalIndividualEquivalente, 18741.6);
    assert.equal(comp.totalSigtapBaseOci, 48443.2);
    assert.equal(comp.diferencaLiquida, 90831);
    assert.equal(comp.alivioTetoMac, 18741.6);
    assert.equal(comp.porPacoteOci.length, 2);
    assert.equal(comp.porExameIndividual.length, 3);
    assert.equal(comp.porExecutante.length, 4);
    assert.equal(comp.porEstabelecimento.length, 1);

    const usgTv = comp.porExameIndividual.find(x => x.codigoLimpo === '0205020186');
    assert.ok(usgTv);
    assert.equal(usgTv.qtdExecutada, 475);
    assert.equal(usgTv.totalSeIndividual, 11495);

    const consulta = comp.porExameIndividual.find(x => x.codigoLimpo === '0301010072');
    assert.ok(consulta);
    assert.equal(consulta.qtdExecutada, 548);
    assert.equal(consulta.totalSeIndividual, 5480);

    // Série acumulada diária (curva spline) e equação unitária
    assert.equal(comp.proporcaoIndividualPct, 17.1);
    assert.equal(Array.isArray(comp.serieAcumuladaDiaria), true);
    assert.equal(comp.serieAcumuladaDiaria.length, 27);
    assert.equal(comp.serieAcumuladaDiaria[0].data, '01/10/2026');
    assert.equal(comp.serieAcumuladaDiaria[0].labelCurta, '01/10');
    const ultimoPonto = comp.serieAcumuladaDiaria[comp.serieAcumuladaDiaria.length - 1];
    assert.equal(ultimoPonto.data, '31/10/2026');
    assert.equal(ultimoPonto.qtdAcumulada, 548);
    assert.equal(ultimoPonto.ociAcumulado, 109572.6);
    assert.equal(ultimoPonto.indAcumulado, 18741.6);
    assert.equal(ultimoPonto.ganhoAcumulado, 90831);

    assert.ok(comp.equacaoUnitaria);
    assert.equal(comp.equacaoUnitaria.somaIndividualUnit, 34.2);
    assert.equal(comp.equacaoUnitaria.valorOciUnit, 199.95);
    assert.equal(comp.equacaoUnitaria.diferencaUnit, 165.75);
    assert.equal(comp.equacaoUnitaria.itensIndividuais.length >= 2, true);
});

test('Comparativo OCI x Individual: unitOverrides e cruzamento com produção BPA carregada', () => {
    const raw = [
        'BDSIA202610b************************************************************ 06.12',
        ' BACABAL             SISTEMA DE INFORMACOES AMBULATORIAIS      SAS/DATASUS/0570',
        ' 29/12/2026         SINTESE DA PRODUCAO DO APAC - OUT/2026             14:01:18',
        ' ******************************************************************************',
        ' Estab.Exec. : 6922902 - HOSPITAL MATERNO INFANTIL',
        ' Estab.Solic.: 6922902  Numero da APAC Anterior : 0000000000000  C.Atend.:01 ELETIVO',
        ' APAC: 212670400909-0      Validade: 05/10/2026 - 30/11/2026  Tipo:UNICA',
        ' Proced.Princ:090601001 GIN1 - AVALIACAO DIAGNOSTICA INICIAL',
        ' Processamento:10/2026  Producao:10/2026 Serv/Class:   /',
        ' Mot.Saida/Perm.: 12 - ALTA MELHORADO                           Dt. Alta : 05/10/2026',
        ' Paciente   : 06791976306  - PACIENTE TESTE',
        ' Mae        : MAE TESTE                      Nacion.: 010 BRASIL',
        ' Responsavel: MAE TESTE                      Sexo : F Dt.Nasc.: 06/06/2000',
        ' Municipio  : 210120  BACABAL                                  CEP : 65700000',
        ' Endereco   : RUA A                          Numero : 10    Compl.:',
        ' Bairro     : CENTRO                         Telefone : (  )',
        ' E-Mail     :                                          Raca:03 PARDA Etnia:',
        ' MEDICO SOLICITANTE:                    MEDICO A',
        ' CNS: 700002617563701',
        ' AUTORIZADOR:                           AUTORIZADOR A',
        ' CNS: 708404776393960  COD.ORG.EMISSOR : M210120217',
        ' CNS Profiss.Executante:700002651604105 INE:           Rms:1156 26/12/2026',
        ' SQ PROC.       CBO   Qt.Prz. Equipe       Cnes Terc.     Vl.Prz. Qt.Apvd    Vl.Apvd    SITUACAO',
        ' 01 090601001-2 225250       1                             199,95      1    199,95 APROVADO TOTALMENTE',
        ' 02 020502018-6 225250       1                               0,00      1      0,00 APROVADO TOTALMENTE',
        ' 03 030101007-2 225250       1                               0,00      1      0,00 APROVADO TOTALMENTE',
        '                             3                             199,95      3    199,95'
    ].join('\n');

    const lote = ApacOciEngine.parseApacSintese(raw, {
        sigtapLookup: loadSigtapLookup()
    });

    const bpaMock = {
        competencia: 'OUT/2026',
        linhas: [
            { uCnes: '6922902', proc: '020502018-6', qtdAprovada: 100, valAprovado: 2420 },
            { uCnes: '6922902', proc: '030101007-2', qtdAprovada: 200, valAprovado: 2000 }
        ]
    };

    const comp = ApacOciEngine.buildOciVsIndividualComparison(lote.apacs, {
        bpaData: bpaMock,
        unitOverrides: { '0205020186': 30 }
    });

    assert.equal(comp.totalOciFaturado, 199.95);
    assert.equal(comp.totalIndividualEquivalente, 40); // 30 (override) + 10 (SIGTAP)
    assert.equal(comp.diferencaLiquida, 159.95);
    assert.equal(comp.bpaCruzamento.disponivel, true);
    assert.equal(comp.bpaCruzamento.totalQtdNoBpa, 300);
    assert.equal(comp.bpaCruzamento.totalValNoBpa, 4420);
});

test('Controle de acesso APAC/OCI: visualização para todos logados; baixar/editar/excluir só ADM e Francileide', () => {
    assert.equal(typeof ApacOciEngine.canManageApacFiles, 'function');
    assert.equal(typeof ApacOciEngine.canViewApacFiles, 'function');

    const admUser = { username: 'airton', name: 'AIRTON/ARGOS', role: 'ADM' };
    const franUser = { username: 'francileide', name: 'Francileide', role: 'SUPERINTENDENTE' };
    const otherAdm = { username: 'coord_adm', name: 'Coordenador', role: 'ADM' };
    const gerenteUser = { username: 'jessica', name: 'Jessica', role: 'GERENTE' };
    const visitanteUser = { username: 'visitante', name: 'Visitante', role: 'VISITANTE' };

    assert.equal(ApacOciEngine.canViewApacFiles(admUser), true);
    assert.equal(ApacOciEngine.canViewApacFiles(franUser), true);
    assert.equal(ApacOciEngine.canViewApacFiles(gerenteUser), true);
    assert.equal(ApacOciEngine.canViewApacFiles(visitanteUser), true);
    assert.equal(ApacOciEngine.canViewApacFiles(null), false);

    assert.equal(ApacOciEngine.canManageApacFiles(admUser), true);
    assert.equal(ApacOciEngine.canManageApacFiles(franUser), true);
    assert.equal(ApacOciEngine.canManageApacFiles(otherAdm), true);
    assert.equal(ApacOciEngine.canManageApacFiles(gerenteUser), false);
    assert.equal(ApacOciEngine.canManageApacFiles(visitanteUser), false);
    assert.equal(ApacOciEngine.canManageApacFiles(null), false);
});

test('Preservação fiel de bytes (.OUT Latin-1 + códigos HP PCL) via Base64 roundtrip', () => {
    assert.equal(typeof ApacOciEngine.uint8ToBase64, 'function');
    assert.equal(typeof ApacOciEngine.base64ToUint8, 'function');
    assert.equal(typeof ApacOciEngine.decodeLatin1Bytes, 'function');

    const originalBytes = new Uint8Array([0x1b, 0x26, 0x6c, 0x31, 0x4f, 0x0c, 0x42, 0x41, 0x43, 0x41, 0x42, 0x41, 0x4c, 0xe7, 0xe3, 0x80, 0x0a]);
    const b64 = ApacOciEngine.uint8ToBase64(originalBytes);
    const decodedBytes = ApacOciEngine.base64ToUint8(b64);

    assert.deepEqual(Array.from(decodedBytes), Array.from(originalBytes));
    const txt = ApacOciEngine.decodeLatin1Bytes(decodedBytes);
    assert.match(txt, /BACABAL/);
    assert.ok(txt.includes('\x1b&l1O'));
    assert.ok(txt.includes('\x0c'));
});

test('Fingerprint estável e mesclagem de catálogo Nuvem (Supabase) x Cache Local', () => {
    assert.equal(typeof ApacOciEngine.computeApacFingerprint, 'function');
    assert.equal(typeof ApacOciEngine.mergeCloudAndLocalCatalog, 'function');

    const loteLocalSynced = {
        id: 'apac_2026-10_BDSIA202610b_abc',
        meta: {
            fileName: 'RSINTESE APACS OUTUBRO 2026.OUT',
            municipio: 'BACABAL',
            competencia: 'OUT/2026',
            competenciaIso: '2026-10',
            bdsia: 'BDSIA202610b',
            estabelecimentos: [{ cnes: '6922902', nome: 'HOSPITAL MATERNO INFANTIL' }],
            cloudUpdatedAt: '2026-12-30T20:00:00Z'
        },
        resumo: {
            totalApacs: 548,
            totalProcedimentos: 1644,
            valAprovado: 109572.60,
            valGlosado: 0,
            integridadeFalhas: 0
        }
    };

    const fp1 = ApacOciEngine.computeApacFingerprint(loteLocalSynced);
    const fp2 = ApacOciEngine.computeApacFingerprint(JSON.parse(JSON.stringify(loteLocalSynced)));
    assert.equal(fp1, fp2);
    assert.ok(fp1.includes('2026-10'));
    assert.ok(fp1.includes('6922902'));

    const loteLocalOnly = {
        id: 'apac_local_only_1',
        meta: {
            fileName: 'APAC_NOV_2026.OUT',
            municipio: 'BACABAL',
            competencia: 'NOV/2026',
            competenciaIso: '2026-11',
            bdsia: 'BDSIA202611a',
            estabelecimentos: [{ cnes: '6922902', nome: 'HOSPITAL MATERNO INFANTIL' }]
        },
        resumo: { totalApacs: 120, valAprovado: 24000, integridadeFalhas: 0 },
        _rawBase64: 'QUJD'
    };

    const cloudList = [
        {
            id: 'uuid-cloud-1',
            fingerprint: fp1,
            nome_arquivo: 'RSINTESE APACS OUTUBRO 2026.OUT',
            competencia: 'OUT/2026',
            competencia_iso: '2026-10',
            bdsia: 'BDSIA202610b',
            cnes_principal: '6922902',
            estabelecimentos: [{ cnes: '6922902', nome: 'HOSPITAL MATERNO INFANTIL' }],
            total_apacs: 548,
            val_aprovado: 109572.60,
            importado_por_username: 'francileide',
            importado_por_nome: 'Francileide',
            importado_em: '2026-12-30T20:00:00Z',
            atualizado_em: '2026-12-30T20:00:00Z'
        },
        {
            id: 'uuid-cloud-2',
            fingerprint: 'fp_set_2026_6922902',
            nome_arquivo: 'RSINTESE APACS SETEMBRO 2026.OUT',
            competencia: 'SET/2026',
            competencia_iso: '2026-09',
            bdsia: 'BDSIA202609a',
            cnes_principal: '6922902',
            estabelecimentos: [{ cnes: '6922902', nome: 'HOSPITAL MATERNO INFANTIL' }],
            total_apacs: 410,
            val_aprovado: 82000,
            importado_por_username: 'airton',
            importado_por_nome: 'AIRTON/ARGOS',
            importado_em: '2026-12-30T19:00:00Z',
            atualizado_em: '2026-12-30T19:00:00Z'
        }
    ];

    const catalog = ApacOciEngine.mergeCloudAndLocalCatalog(cloudList, [loteLocalSynced, loteLocalOnly]);
    assert.equal(catalog.length, 3);

    const syncedEntry = catalog.find(c => c.fingerprint === fp1);
    assert.equal(syncedEntry.syncStatus, 'synced');
    assert.equal(syncedEntry.cloudId, 'uuid-cloud-1');
    assert.equal(syncedEntry.localLoteId, loteLocalSynced.id);
    assert.equal(syncedEntry.importadoPorNome, 'Francileide');

    const cloudOnlyEntry = catalog.find(c => c.cloudId === 'uuid-cloud-2');
    assert.equal(cloudOnlyEntry.syncStatus, 'cloud_only');
    assert.equal(cloudOnlyEntry.localLoteId, null);

    const localOnlyEntry = catalog.find(c => c.localLoteId === 'apac_local_only_1');
    assert.equal(localOnlyEntry.syncStatus, 'local_only');
    assert.equal(localOnlyEntry.canUploadToCloud, true);
});
