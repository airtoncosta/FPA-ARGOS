const test = require('node:test');
const assert = require('node:assert/strict');

const {
    CATEGORY_DEFS,
    makeReleaseAssetName,
    parsePortalHtmlTable,
    collectLiveCatalog
} = require('../lib/siasus-portal-catalog');

test('CATEGORY_DEFS cobre todos os 9 menus oficiais do versao.php + CMD + Portarias + Notas Técnicas + Utilitários', () => {
    const slugs = CATEGORY_DEFS.map(c => c.slug);
    for (const expected of [
        'apac', 'bpa', 'de-para', 'fpo', 'raas', 'sia',
        'versia', 'equipes-brasil', 'autorizador', 'cmd', 'portarias-siasus',
        'notas-tecnicas', 'utilitarios'
    ]) {
        assert.ok(slugs.includes(expected), `Categoria ausente: ${expected}`);
    }
});

test('makeReleaseAssetName gera nomes únicos sem colisão entre categorias e sem espaços', () => {
    const a = makeReleaseAssetName('apac', 'LERNOTAS.TXT');
    const b = makeReleaseAssetName('sia', 'LERNOTAS.TXT');
    const c = makeReleaseAssetName('autorizador', 'Manual 6.5.0.0.pdf');
    assert.notEqual(a, b, 'LERNOTAS.TXT de APAC e SIA devem ter assetName distintos');
    assert.equal(c, 'autorizador__Manual_6.5.0.0.pdf');
});

test('parsePortalHtmlTable corrige href quebrado por espaço no HTML do DATASUS (Manual 6.5.0.0.pdf)', () => {
    const html = `
        <table>
            <tr><th>Descrição</th><th>Data</th><th>Tamanho</th></tr>
            <tr>
                <td><a href=ftp://arpoador.datasus.gov.br/siasus/autorizador/Manual 6.5.0.0.pdf>Manual 6.5.0.0.pdf</a></td>
                <td>15-Dec-2025</td>
                <td>4,3 MB</td>
            </tr>
            <tr>
                <td><a href="ftp://arpoador.datasus.gov.br/siasus/autorizador/AUTORIZADOR_VER6640.exe">AUTORIZADOR_VER6640.exe</a></td>
                <td>19-Nov-2026</td>
                <td>3,7 MB</td>
            </tr>
        </table>
    `;
    const rows = parsePortalHtmlTable(html, '/siasus/autorizador');
    assert.equal(rows.length, 2);
    assert.equal(rows[0].nome, 'Manual 6.5.0.0.pdf');
    assert.equal(rows[0].caminhoFtp, '/siasus/autorizador/Manual 6.5.0.0.pdf');
    assert.equal(rows[0].dataIso, '2025-12-15');
    assert.equal(rows[1].nome, 'AUTORIZADOR_VER6640.exe');
    assert.equal(rows[1].caminhoFtp, '/siasus/autorizador/AUTORIZADOR_VER6640.exe');
});

test('collectLiveCatalog organiza 11 categorias, retém 6 BDSIA, acumula BPA, trata EQUIPES BRASIL offline e preserva URLs da Release', async () => {
    const mockFtpDirs = {
        '/siasus/APAC': [
            { nome: 'APACMAG_0404.exe', caminhoFtp: '/siasus/APAC/APACMAG_0404.exe', isDir: false, tamanhoBytes: 2113820, tamanhoFormatado: '2.0 MB', dataIso: '2026-11-23', dataFormatada: '23/11/2026' },
            { nome: 'layout_Exportacao_APAC.pdf', caminhoFtp: '/siasus/APAC/layout_Exportacao_APAC.pdf', isDir: false, tamanhoBytes: 425984, tamanhoFormatado: '416 KB', dataIso: '2026-07-09', dataFormatada: '09/07/2026' },
            { nome: 'LERNOTAS.TXT', caminhoFtp: '/siasus/APAC/LERNOTAS.TXT', isDir: false, tamanhoBytes: 99737, tamanhoFormatado: '97.4 KB', dataIso: '2026-11-23', dataFormatada: '23/11/2026' }
        ],
        '/siasus/BPA': [
            { nome: 'BPAMAG0501.exe', caminhoFtp: '/siasus/BPA/BPAMAG0501.exe', isDir: false, tamanhoBytes: 7759462, tamanhoFormatado: '7.4 MB', dataIso: '2026-11-25', dataFormatada: '25/11/2026' },
            { nome: 'BPA_LEIAME.txt', caminhoFtp: '/siasus/BPA/BPA_LEIAME.txt', isDir: false, tamanhoBytes: 68710, tamanhoFormatado: '67.1 KB', dataIso: '2026-11-25', dataFormatada: '25/11/2026' },
            { nome: 'Layout_Exportacao_BPA.pdf', caminhoFtp: '/siasus/BPA/Layout_Exportacao_BPA.pdf', isDir: false, tamanhoBytes: 313548, tamanhoFormatado: '306 KB', dataIso: '2026-07-09', dataFormatada: '09/07/2026' }
        ],
        '/siasus/DE-PARA': [
            { nome: 'dps18c.zip', caminhoFtp: '/siasus/DE-PARA/dps18c.zip', isDir: false, tamanhoBytes: 5976883, tamanhoFormatado: '5.7 MB', dataIso: '2008-04-24', dataFormatada: '24/04/2008' },
            { nome: 'adps0125.zip', caminhoFtp: '/siasus/DE-PARA/adps0125.zip', isDir: false, tamanhoBytes: 1048576, tamanhoFormatado: '1.0 MB', dataIso: '2013-04-29', dataFormatada: '29/04/2013' },
            { nome: 'ADPS0124.zip', caminhoFtp: '/siasus/DE-PARA/ADPS0124.zip', isDir: false, tamanhoBytes: 1048576, tamanhoFormatado: '1.0 MB', dataIso: '2012-07-30', dataFormatada: '30/07/2012' }
        ],
        '/siasus/FPO': [
            { nome: 'FPOMAG_Atualiza_0308.exe', caminhoFtp: '/siasus/FPO/FPOMAG_Atualiza_0308.exe', isDir: false, tamanhoBytes: 3670016, tamanhoFormatado: '3.5 MB', dataIso: '2026-11-21', dataFormatada: '21/11/2026' },
            { nome: 'FPOMAG_Instalador_0100.exe', caminhoFtp: '/siasus/FPO/FPOMAG_Instalador_0100.exe', isDir: false, tamanhoBytes: 6396313, tamanhoFormatado: '6.1 MB', dataIso: '2008-06-10', dataFormatada: '10/06/2008' }
        ],
        '/siasus/RAAS': [
            { nome: 'RAAS3_ATUALIZA_0303.exe', caminhoFtp: '/siasus/RAAS/RAAS3_ATUALIZA_0303.exe', isDir: false, tamanhoBytes: 4613734, tamanhoFormatado: '4.4 MB', dataIso: '2026-11-11', dataFormatada: '11/11/2026' },
            { nome: 'RAAS3_SETUP_0300.exe', caminhoFtp: '/siasus/RAAS/RAAS3_SETUP_0300.exe', isDir: false, tamanhoBytes: 33030144, tamanhoFormatado: '31.5 MB', dataIso: '2026-11-05', dataFormatada: '05/11/2026' },
            { nome: 'RAS_Mob_DESK_V1.2.0.exe', caminhoFtp: '/siasus/RAAS/RAS_Mob_DESK_V1.2.0.exe', isDir: false, tamanhoBytes: 41943040, tamanhoFormatado: '40.0 MB', dataIso: '2013-04-30', dataFormatada: '30/04/2013' }
        ],
        '/siasus/SIA': [
            { nome: 'SIA0610.exe', caminhoFtp: '/siasus/SIA/SIA0610.exe', isDir: false, tamanhoBytes: 7549747, tamanhoFormatado: '7.2 MB', dataIso: '2026-12-01', dataFormatada: '01/12/2026' },
            { nome: 'BDSIA202611a.exe', caminhoFtp: '/siasus/SIA/BDSIA202611a.exe', isDir: false, tamanhoBytes: 10171187, tamanhoFormatado: '9.7 MB', dataIso: '2026-11-12', dataFormatada: '12/11/2026' },
            { nome: 'BDSIA202610b.exe', caminhoFtp: '/siasus/SIA/BDSIA202610b.exe', isDir: false, tamanhoBytes: 10380902, tamanhoFormatado: '9.9 MB', dataIso: '2026-11-12', dataFormatada: '12/11/2026' },
            { nome: 'BDSIA202609c.exe', caminhoFtp: '/siasus/SIA/BDSIA202609c.exe', isDir: false, tamanhoBytes: 10171187, tamanhoFormatado: '9.7 MB', dataIso: '2026-11-06', dataFormatada: '06/11/2026' },
            { nome: 'BDSIA202608c.exe', caminhoFtp: '/siasus/SIA/BDSIA202608c.exe', isDir: false, tamanhoBytes: 9751756, tamanhoFormatado: '9.3 MB', dataIso: '2026-11-06', dataFormatada: '06/11/2026' },
            { nome: 'BDSIA202607c.exe', caminhoFtp: '/siasus/SIA/BDSIA202607c.exe', isDir: false, tamanhoBytes: 9856614, tamanhoFormatado: '9.4 MB', dataIso: '2026-11-06', dataFormatada: '06/11/2026' },
            { nome: 'BDSIA202606c.exe', caminhoFtp: '/siasus/SIA/BDSIA202606c.exe', isDir: false, tamanhoBytes: 9542041, tamanhoFormatado: '9.1 MB', dataIso: '2026-11-06', dataFormatada: '06/11/2026' },
            { nome: 'BDSIA202605d.exe', caminhoFtp: '/siasus/SIA/BDSIA202605d.exe', isDir: false, tamanhoBytes: 9437184, tamanhoFormatado: '9.0 MB', dataIso: '2026-06-01', dataFormatada: '01/06/2026' }
        ],
        '/siasus/VERSIA': [
            { nome: 'VERSIA_0325.exe', caminhoFtp: '/siasus/VERSIA/VERSIA_0325.exe', isDir: false, tamanhoBytes: 5452595, tamanhoFormatado: '5.2 MB', dataIso: '2016-08-11', dataFormatada: '11/08/2016' },
            { nome: 'BDVERSIA201606A.ZIP', caminhoFtp: '/siasus/VERSIA/BDVERSIA201606A.ZIP', isDir: false, tamanhoBytes: 48968499, tamanhoFormatado: '46.7 MB', dataIso: '2016-07-08', dataFormatada: '08/07/2016' },
            { nome: 'BDVERSIA201605A.ZIP', caminhoFtp: '/siasus/VERSIA/BDVERSIA201605A.ZIP', isDir: false, tamanhoBytes: 56098816, tamanhoFormatado: '53.5 MB', dataIso: '2016-06-09', dataFormatada: '09/06/2016' },
            { nome: 'BDVERSIA201604C.ZIP', caminhoFtp: '/siasus/VERSIA/BDVERSIA201604C.ZIP', isDir: false, tamanhoBytes: 47290777, tamanhoFormatado: '45.1 MB', dataIso: '2016-05-19', dataFormatada: '19/05/2016' },
            { nome: 'BDVERSIA201603A.ZIP', caminhoFtp: '/siasus/VERSIA/BDVERSIA201603A.ZIP', isDir: false, tamanhoBytes: 53372518, tamanhoFormatado: '50.9 MB', dataIso: '2016-04-07', dataFormatada: '07/04/2016' }
        ],
        '/siasus/autorizador': [
            { nome: 'AUTORIZADOR_VER6640.exe', caminhoFtp: '/siasus/autorizador/AUTORIZADOR_VER6640.exe', isDir: false, tamanhoBytes: 3879731, tamanhoFormatado: '3.7 MB', dataIso: '2026-11-19', dataFormatada: '19/11/2026' },
            { nome: 'AUTORIZADOR_SETUP.exe', caminhoFtp: '/siasus/autorizador/AUTORIZADOR_SETUP.exe', isDir: false, tamanhoBytes: 15309209, tamanhoFormatado: '14.6 MB', dataIso: '2025-11-10', dataFormatada: '10/11/2025' },
            { nome: 'Manual 6.5.0.0.pdf', caminhoFtp: '/siasus/autorizador/Manual 6.5.0.0.pdf', isDir: false, tamanhoBytes: 4508876, tamanhoFormatado: '4.3 MB', dataIso: '2025-12-15', dataFormatada: '15/12/2025' }
        ],
        '/siasus/sissa': [
            { nome: 'SISSA_VER4080.exe', caminhoFtp: '/siasus/sissa/SISSA_VER4080.exe', isDir: false, tamanhoBytes: 3670016, tamanhoFormatado: '3.5 MB', dataIso: '2025-06-10', dataFormatada: '10/06/2025' }
        ],
        '/siasus/download_diversos': [
            { nome: 'Firebird-1.5.5.4926-3-Win32.exe', caminhoFtp: '/siasus/download_diversos/Firebird-1.5.5.4926-3-Win32.exe', isDir: false, tamanhoBytes: 2865169, tamanhoFormatado: '2.7 MB', dataIso: '2013-05-06', dataFormatada: '06/05/2013' },
            { nome: 'midas.dll', caminhoFtp: '/siasus/download_diversos/midas.dll', isDir: false, tamanhoBytes: 383488, tamanhoFormatado: '375 KB', dataIso: '2013-05-06', dataFormatada: '06/05/2013' }
        ],
        '/siasus/Documentos/APAC': [
            { nome: 'Manual_Operacional_APAC_v_1_1.pdf', caminhoFtp: '/siasus/Documentos/APAC/Manual_Operacional_APAC_v_1_1.pdf', isDir: false, tamanhoBytes: 1500000, tamanhoFormatado: '1.4 MB', dataIso: '2024-11-13', dataFormatada: '13/11/2024' },
            { nome: 'Formulario_APAC_LAUDO.pdf', caminhoFtp: '/siasus/Documentos/APAC/Formulario_APAC_LAUDO.pdf', isDir: false, tamanhoBytes: 255566, tamanhoFormatado: '250 KB', dataIso: '2024-12-23', dataFormatada: '23/12/2024' }
        ],
        '/siasus/Documentos/BPA': [
            { nome: 'Manual_Operacional_BPA.pdf', caminhoFtp: '/siasus/Documentos/BPA/Manual_Operacional_BPA.pdf', isDir: false, tamanhoBytes: 1095000, tamanhoFormatado: '1.0 MB', dataIso: '2013-05-13', dataFormatada: '13/05/2013' },
            { nome: 'Layout_Exportacao_BPA.pdf', caminhoFtp: '/siasus/Documentos/BPA/Layout_Exportacao_BPA.pdf', isDir: false, tamanhoBytes: 313548, tamanhoFormatado: '306 KB', dataIso: '2026-07-09', dataFormatada: '09/07/2026' },
            { nome: 'Formulario_BPA_I.pdf', caminhoFtp: '/siasus/Documentos/BPA/Formulario_BPA_I.pdf', isDir: false, tamanhoBytes: 265177, tamanhoFormatado: '259 KB', dataIso: '2024-12-23', dataFormatada: '23/12/2024' }
        ],
        '/siasus/Documentos/raas': [
            { nome: 'Manual Operacional RAS V.1.5.pdf', caminhoFtp: '/siasus/Documentos/raas/Manual Operacional RAS V.1.5.pdf', isDir: false, tamanhoBytes: 3900000, tamanhoFormatado: '3.7 MB', dataIso: '2013-05-13', dataFormatada: '13/05/2013' },
            { nome: 'Formulario_Raas_AD.pdf', caminhoFtp: '/siasus/Documentos/raas/Formulario_Raas_AD.pdf', isDir: false, tamanhoBytes: 272357, tamanhoFormatado: '266 KB', dataIso: '2012-04-05', dataFormatada: '05/04/2012' }
        ],
        '/siasus/Documentos/sia': [
            { nome: 'Manual_Operacional_SIA_v2.pdf', caminhoFtp: '/siasus/Documentos/sia/Manual_Operacional_SIA_v2.pdf', isDir: false, tamanhoBytes: 2100000, tamanhoFormatado: '2.0 MB', dataIso: '2019-12-12', dataFormatada: '12/12/2019' }
        ],
        '/siasus/Documentos/CMD': [
            { nome: 'Modelo_de_InformacaoCMD-Parte1.pdf', caminhoFtp: '/siasus/Documentos/CMD/Modelo_de_InformacaoCMD-Parte1.pdf', isDir: false, tamanhoBytes: 2700000, tamanhoFormatado: '2.6 MB', dataIso: '2017-01-10', dataFormatada: '10/01/2017' },
            { nome: 'ApresentacaoDATASUS.pdf', caminhoFtp: '/siasus/Documentos/CMD/ApresentacaoDATASUS.pdf', isDir: false, tamanhoBytes: 1200000, tamanhoFormatado: '1.1 MB', dataIso: '2017-01-10', dataFormatada: '10/01/2017' }
        ],
        '/siasus/Documentos/portaria': [
            { nome: 'Passo_passo_PT1340.pdf', caminhoFtp: '/siasus/Documentos/portaria/Passo_passo_PT1340.pdf', isDir: false, tamanhoBytes: 512000, tamanhoFormatado: '500 KB', dataIso: '2012-08-27', dataFormatada: '27/08/2012' }
        ]
    };

    const existingCatalog = {
        bpa: [
            {
                arquivo: 'BPAMAG0500.exe',
                tipo: 'bpa',
                versao: '05.00',
                ordem: 500,
                tamanhoBytes: 7864320,
                tamanhoFormatado: '7.5 MB',
                urlEspelho: 'https://github.com/airtoncosta/FPA-ARGOS/releases/download/siasus-mirror-latest/bpa__BPAMAG0500.exe'
            }
        ],
        categorias: {
            raas: {
                itens: [
                    {
                        arquivo: 'RAAS3_SETUP_0300.exe',
                        caminhoFtp: '/siasus/RAAS/RAAS3_SETUP_0300.exe',
                        tamanhoBytes: 33030144,
                        dataIso: '2026-11-05',
                        urlEspelho: 'https://github.com/airtoncosta/FPA-ARGOS/releases/download/siasus-mirror-latest/raas__RAAS3_SETUP_0300.exe'
                    }
                ]
            }
        }
    };

    const mockHttpGet = async (url) => {
        if (url.includes('RenatoKR/SIGTAP')) {
            return '- [`nota_tecnica_cgsi_sigtap_2026_11.pdf`](...)\n- [`nota_tecnica_cgsi_sigtap_2026_10.pdf`](...)';
        }
        if (url.includes('listar_ftp_equipe-brasil.php')) {
            throw new Error('Timeout');
        }
        throw new Error('Not needed');
    };

    const cat = await collectLiveCatalog({
        existingCatalog,
        ftpListFn: async (dir) => mockFtpDirs[dir] || [],
        httpGetFn: mockHttpGet
    });

    // Compatibilidade legada preservada
    assert.equal(cat.bdsia.length, 6, 'Deve reter exatamente 6 BDSIA');
    assert.equal(cat.bdsia[0].arquivo, 'BDSIA202611a.exe');
    assert.equal(cat.bpa.length, 2, 'Deve acumular BPAMAG0501 + BPAMAG0500 do catálogo anterior');
    assert.equal(cat.bpa[0].arquivo, 'BPAMAG0501.exe');
    assert.equal(cat.bpa[0].isVigente, true);
    assert.equal(cat.notasTecnicas.length, 2);

    // Todas as 13 categorias presentes (9 sistemas + CMD + Portarias + Notas Técnicas + Utilitários)
    assert.equal(Object.keys(cat.categorias).length, 13);
    assert.equal(cat.categorias.apac.itens.length, 5, 'APAC deve incluir 3 arquivos de sistema + 2 documentos oficiais');
    assert.equal(cat.categorias.apac.totalDocumentos, 2, 'APAC deve contabilizar 2 documentos oficiais');
    assert.ok(
        cat.categorias.apac.itens.some(i => i.arquivo === 'Formulario_APAC_LAUDO.pdf' && i.subgrupo === 'documento_oficial'),
        'Documentos oficiais de APAC devem ter subgrupo documento_oficial'
    );
    assert.ok(
        cat.categorias.bpa.itens.some(i => i.arquivo === 'Formulario_BPA_I.pdf' && i.subgrupo === 'documento_oficial'),
        'BPA deve incluir formulários e manuais de /siasus/Documentos/BPA'
    );
    // Sem colisão de ID/assetName entre Layout_Exportacao_BPA.pdf do sistema e de Documentos
    const bpaLayouts = cat.categorias.bpa.itens.filter(i => i.arquivo === 'Layout_Exportacao_BPA.pdf');
    assert.equal(bpaLayouts.length, 2, 'Deve preservar ambos os arquivos sem colisão quando caminhos FTP diferem');
    assert.notEqual(bpaLayouts[0].id, bpaLayouts[1].id);
    assert.notEqual(bpaLayouts[0].assetName, bpaLayouts[1].assetName);

    assert.equal(cat.categorias.cmd.itens.length, 2, 'CMD deve listar documentos de /siasus/Documentos/CMD');
    assert.equal(cat.categorias['portarias-siasus'].itens.length, 1, 'Portarias SIASUS deve listar documentos de /siasus/Documentos/portaria');
    assert.equal(cat.categorias.autorizador.itens.length, 4, 'Deve unir Autorizador + SISSA');
    assert.equal(cat.categorias['equipes-brasil'].status, 'indisponivel_origem');

    // Classificação legado correta
    const raasMob = cat.categorias.raas.itens.find(i => i.arquivo === 'RAS_Mob_DESK_V1.2.0.exe');
    assert.equal(raasMob.legado, true, 'RAAS Mobile 2013 deve ser marcado como legado');
    const raasSetup = cat.categorias.raas.itens.find(i => i.arquivo === 'RAAS3_SETUP_0300.exe');
    assert.equal(raasSetup.legado, false);
    assert.equal(
        raasSetup.urlEspelho,
        'https://github.com/airtoncosta/FPA-ARGOS/releases/download/siasus-mirror-latest/raas__RAAS3_SETUP_0300.exe',
        'Deve preservar URL HTTPS da Release quando tamanho/data coincidem'
    );

    // VERSIA limita bases BDVERSIA a 3 mais recentes
    const bdversia = cat.categorias.versia.itens.filter(i => /^BDVERSIA/i.test(i.arquivo));
    assert.equal(bdversia.length, 3, 'VERSIA deve reter no máximo 3 bases BDVERSIA');

    // DE-PARA marca ADPS antigos como legado
    const adpsOld = cat.categorias['de-para'].itens.find(i => i.arquivo === 'ADPS0124.zip');
    assert.equal(adpsOld.legado, true);
});
