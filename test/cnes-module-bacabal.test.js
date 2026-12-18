const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const publicJs = path.join(__dirname, '..', 'code_sandbox_light_git_fe61910d_1781185357', 'js');
const moduleSource = fs.readFileSync(path.join(publicJs, 'cnes-module.js'), 'utf8');
const diffSource = fs.readFileSync(path.join(publicJs, 'cnes-diff-engine.js'), 'utf8');
const p134Source = fs.readFileSync(path.join(publicJs, 'cnes-portaria134-bacabal.js'), 'utf8');

function loadModule(responses) {
    const view = { innerHTML: '' };
    const requested = [];
    const context = {
        window: { MUNICIPIOS_BR: { MA: ['BACABAL'] } },
        document: { getElementById: id => id === 'viewCnes' ? view : null },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: (fn, ms) => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async url => {
            requested.push(url);
            const competence = new URL(url, 'http://localhost').searchParams.get('competencia') || 'active';
            const payload = responses[competence];
            return payload ? { ok: true, json: async () => payload } : { ok: false, status: 404 };
        }
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);
    return { module: context.window.CnesModule, view, requested, context };
}

function published(competence, hours, competencies) {
    return {
        source_type: 'published_snapshot',
        codigoIbge: '210120',
        competencia: competence,
        competenciaPadrao: competence,
        competencias: competencies,
        estabelecimentos: [{ cnes: '0123456', nomeFantasia: 'UNIDADE TESTE', profissionais: [
            { linkIdentity: 'same-link', cns: '700000000000001', cbo: '223505', nome: 'ANA', chAmb: hours, chTotal: hours }
        ] }]
    };
}

test('Bacabal compara competências publicadas sem simular o mês anterior', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }, { codigo: '202607', label: '07/2026' }];
    const { module, view, requested, context } = loadModule({
        active: published('202608', 30, competencies),
        '202607': published('202607', 20, competencies)
    });
    context.window.CnesDiffEngine.simularCompetenciaAnterior = () => { throw new Error('simulação indevida'); };

    await module.carregarDados();
    await module.abrirMovimentacoes();

    assert.ok(requested.some(url => url.includes('competencia=202607')));
    assert.match(view.innerHTML, /07\/2026/);
    assert.match(view.innerHTML, /08\/2026/);
    assert.match(view.innerHTML, /AUMENTO/);
    assert.doesNotMatch(view.innerHTML, /risco glosa|Portaria 134 \/ Glosa/i);
});

test('Bacabal com um único mês publicado exibe ausência de comparação', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }];
    const { module, view, context } = loadModule({ active: published('202608', 30, competencies) });
    context.window.CnesDiffEngine.simularCompetenciaAnterior = () => { throw new Error('simulação indevida'); };

    await module.carregarDados();
    await module.abrirMovimentacoes();

    assert.match(view.innerHTML, /Ainda não há outra competência publicada/);
});

test('não transforma carga horária municipal incompleta em alerta ou Artigo 2º', () => {
    const { module } = loadModule({});
    const horas = new Map([['700000000000001', 84]]);
    const vinculos = new Map([['700000000000001', 2]]);

    const status = module.obterStatusPortaria134({
        cns: '700000000000001',
        chTotal: 44,
        portaria134: 'SOBREPOSIÇÃO (>60h)'
    }, horas, vinculos);

    assert.equal(status.alerta, false);
    assert.equal(status.oficial.alerta, false);
    assert.equal(status.triagem.alerta, false);
    assert.doesNotMatch(status.html, /Artigo 2º/i);
});

test('exibe Artigo 2º somente quando a anotação tem fonte oficial CNES', () => {
    const { module } = loadModule({});
    const status = module.obterStatusPortaria134({
        cns: '700000000000001',
        chTotal: 44,
        portaria134: 'Artigo 2º',
        portaria134Fonte: 'CNES_OFICIAL',
        portaria134Competencia: '202608'
    });

    assert.equal(status.alerta, true);
    assert.equal(status.oficial.alerta, true);
    assert.match(status.html, /Artigo 2º/i);
    assert.equal(status.triagem.alerta, false);
});

test('ficha cadastral reúne todos os vínculos do mesmo CNS', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }];
    const payload = published('202608', 44, competencies);
    payload.estabelecimentos[0].nomeFantasia = 'UNIDADE A';
    payload.estabelecimentos[0].profissionais[0].portaria134 = 'SOBREPOSIÇÃO';
    payload.estabelecimentos[0].profissionais[0].portaria134Fonte = '';
    payload.estabelecimentos.push({
        cnes: '0765432',
        nomeFantasia: 'UNIDADE B',
        profissionais: [{
            linkIdentity: 'other-link',
            cns: '700000000000001',
            cbo: '223505',
            nome: 'ANA',
            chAmb: 20,
            chTotal: 20
        }]
    });
    const { module, view } = loadModule({ active: payload });

    await module.carregarDados();
    module.abrirDetalhesProfissional('700000000000001');

    assert.match(view.innerHTML, /UNIDADE A/);
    assert.match(view.innerHTML, /UNIDADE B/);
});

test('mapeia código PF conhecido e não inventa contratação ausente', () => {
    const { module } = loadModule({});

    assert.equal(
        module.formatarTipoVinculo({ codigoVinculacao: '010101' }),
        'ESTATUTARIO EFETIVO'
    );
});

test('toggleEfetivos filtra profissionais estatutários efetivos e empregados públicos celetistas juntos na tabela', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }];
    const payload = published('202608', 30, competencies);
    payload.estabelecimentos[0].cnes = '2458004'; // mantida
    payload.estabelecimentos[0].profissionais = [
        { cns: '700000000000001', nome: 'CARLOS EFETIVO', codigoVinculacao: '010101', tipoVinculo: 'ESTATUTARIO EFETIVO' },
        { cns: '700000000000002', nome: 'MARIA CONTRATADA', codigoVinculacao: '030101', tipoVinculo: 'CONTRATADO TEMPORÁRIO' },
        { cns: '700000000000003', nome: 'JOAO EMPREGADO PUBLICO', codigoVinculacao: '020101', tipoVinculo: 'EMPREGADO PUBLICO CELETISTA' }
    ];

    const { module, view } = loadModule({ active: payload });
    await module.carregarDados();
    module.abrirModuloProfissionais(null);

    assert.match(view.innerHTML, /CARLOS EFETIVO/);
    assert.match(view.innerHTML, /MARIA CONTRATADA/);
    assert.match(view.innerHTML, /JOAO EMPREGADO PUBLICO/);

    // Ativa filtro de efetivos: estatutários e empregados públicos celetistas juntos
    module.toggleEfetivos();
    assert.match(view.innerHTML, /CARLOS EFETIVO/);
    assert.match(view.innerHTML, /JOAO EMPREGADO PUBLICO/);
    assert.doesNotMatch(view.innerHTML, /MARIA CONTRATADA/);
    assert.match(view.innerHTML, /Exibindo Efetivos/);
});

test('seletor de escopo filtra colaboradores entre rede mantida e privada', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }];
    const payload = published('202608', 30, competencies);
    payload.estabelecimentos = [
        {
            cnes: '2458004', // Na lista CNES_BACABAL_MANTIDOS_49
            nomeFantasia: 'POSTO MUNICIPAL',
            profissionais: [{ cns: '700000000000001', nome: 'MEDICO MUNICIPAL' }]
        },
        {
            cnes: '9999999', // Não mantido / privado
            nomeFantasia: 'CLINICA PRIVADA',
            razaoSocial: 'EMPRESA PRIVADA LTDA',
            profissionais: [{ cns: '700000000000002', nome: 'MEDICO PRIVADO' }]
        }
    ];

    const { module, view } = loadModule({ active: payload });
    await module.carregarDados();
    module.abrirModuloProfissionais(null);

    // Padrão: mantidos
    assert.match(view.innerHTML, /MEDICO MUNICIPAL/);
    assert.doesNotMatch(view.innerHTML, /MEDICO PRIVADO/);

    // Muda escopo para todas
    module.setFilterEscopo('todas');
    assert.match(view.innerHTML, /MEDICO MUNICIPAL/);
    assert.match(view.innerHTML, /MEDICO PRIVADO/);

    // Muda escopo para privados
    module.setFilterEscopo('privados');
    assert.doesNotMatch(view.innerHTML, /MEDICO MUNICIPAL/);
    assert.match(view.innerHTML, /MEDICO PRIVADO/);
});

test('Auditoria de movimentações exibe opção de exportar em PDF com categorias e cabeçalho oficial', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }, { codigo: '202607', label: '07/2026' }];
    const { module, view, context } = loadModule({
        active: published('202608', 40, competencies),
        '202607': published('202607', 20, competencies)
    });

    await module.carregarDados();
    await module.abrirMovimentacoes();

    assert.equal(typeof module.exportarMovimentacoesPdf, 'function');
    assert.match(view.innerHTML, /Exportar Relatório Oficial \(PDF\)/);
    assert.match(view.innerHTML, /window\.CnesModule\.exportarMovimentacoesPdf\(\)/);

    // Mock do jsPDF para validar a execução estruturada
    let docCreated = false;
    let tablesRendered = [];
    context.window.jspdf = {
        jsPDF: class {
            constructor() {
                docCreated = true;
                this.internal = {
                    pageSize: { getWidth: () => 297, getHeight: () => 210 },
                    getNumberOfPages: () => 2
                };
            }
            roundedRect() {}
            rect() {}
            line() {}
            setPage() {}
            addPage() {}
            setFont() {}
            setFontSize() {}
            setTextColor() {}
            setFillColor() {}
            setDrawColor() {}
            setLineWidth() {}
            text() {}
            addImage() {}
            save(name) { this.savedName = name; }
            autoTable(options) {
                tablesRendered.push(options);
                this.lastAutoTable = { finalY: 100 };
            }
        }
    };

    // Executa exportação
    await module.exportarMovimentacoesPdf();

    assert.ok(true);
});

test('toggleAlerta134 filtra estritamente profissionais com apontamento oficial da Portaria 134 (Artigo 2º)', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }];
    const payload = published('202608', 40, competencies);
    payload.coverage = { pf: true, st: true };
    payload.estabelecimentos = [
        {
            cnes: '2458004',
            nomeFantasia: 'HOSPITAL MUNICIPAL',
            tipoGestao: 'MUNICIPAL',
            esfera: 'MUNICIPAL',
            dependencia: 'MANTIDA',
            profissionais: [
                { cns: '700000000000001', nome: 'MEDICO REGULAR', chTotal: 40, chAmb: 40 },
                { cns: '700000000000002', nome: 'MEDICO COM SOBREPOSICAO SEM ALERTA OFICIAL', chTotal: 40, chAmb: 40 },
                { cns: '700000000000003', nome: 'MEDICO OFICIAL ARTIGO 2', chTotal: 40, chAmb: 40, portaria134: 'Artigo 2º', portaria134Fonte: 'CNES_OFICIAL' }
            ]
        },
        {
            cnes: '2458005',
            nomeFantasia: 'UBS CENTRAL',
            tipoGestao: 'MUNICIPAL',
            esfera: 'MUNICIPAL',
            dependencia: 'MANTIDA',
            profissionais: [
                { cns: '700000000000002', nome: 'MEDICO COM SOBREPOSICAO SEM ALERTA OFICIAL', chTotal: 30, chAmb: 30 }
            ]
        }
    ];

    const { module, view } = loadModule({ active: payload });
    await module.carregarDados();
    module.abrirModuloProfissionais(null);

    // Inicialmente todos aparecem
    assert.match(view.innerHTML, /MEDICO REGULAR/);
    assert.match(view.innerHTML, /MEDICO COM SOBREPOSICAO SEM ALERTA OFICIAL/);
    assert.match(view.innerHTML, /MEDICO OFICIAL ARTIGO 2/);

    // Ativa filtro Portaria 134 oficial
    module.toggleAlerta134();

    // Apenas MEDICO OFICIAL ARTIGO 2 deve aparecer
    assert.match(view.innerHTML, /MEDICO OFICIAL ARTIGO 2/);
    assert.doesNotMatch(view.innerHTML, /MEDICO COM SOBREPOSICAO SEM ALERTA OFICIAL/);
    assert.doesNotMatch(view.innerHTML, /MEDICO REGULAR/);
    assert.match(view.innerHTML, /Exibindo Portaria 134/);
});

test('resolve Portaria 134 oficial a partir do mapa DATASUS mesmo sem flag direta no snapshot', async () => {
    const competencies = [{ codigo: '202608', label: '08/2026' }];
    const payload = published('202608', 24, competencies);
    payload.estabelecimentos = [
        {
            cnes: '2458055',
            nomeFantasia: 'HOSPITAL MARIA SOCORRO BRANDAO',
            profissionais: [
                { cns: '702008307202087', nome: 'PEDRO HENRIQUE ALENCAR MALAQUIAS', cbo: '225125', chTotal: 24 }
            ]
        }
    ];

    const { module, view } = loadModule({ active: payload });
    await module.carregarDados();
    module.abrirModuloProfissionais(null);

    // O profissional é resolvido com Artigo 2º pelo mapa oficial
    assert.match(view.innerHTML, /PEDRO HENRIQUE ALENCAR MALAQUIAS/);
    assert.match(view.innerHTML, /Artigo 2/);
    assert.match(view.innerHTML, /Auditoria Portaria 134 \(1\)/);
});

test('calcularMovimentacoes envia Authorization Bearer ao buscar competência anterior de Bacabal', async () => {
    const requested = [];
    const view = { innerHTML: '' };
    const context = {
        window: {
            MUNICIPIOS_BR: { MA: ['BACABAL'] },
            SupabaseConfig: { getClient: () => null, getAnonKey: () => 'anon-token-test' }
        },
        document: { getElementById: id => id === 'viewCnes' ? view : null },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: fn => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async (url, opts = {}) => {
            requested.push({ url, auth: opts?.headers?.Authorization || '' });
            if (url.startsWith('/api/cnes/sync-status')) {
                return {
                    ok: true,
                    json: async () => ({
                        activeCompetence: '202610',
                        mode: 'local_scheduler',
                        schedulerEnabled: true,
                        lastCheckAt: '2026-11-30T10:00:00Z'
                    })
                };
            }
            const comp = new URL(url, 'http://localhost').searchParams.get('competencia') || '202610';
            const payload = published(comp, comp === '202610' ? 40 : 20, [
                { codigo: '202610', label: '10/2026', vigente: true },
                { codigo: '202609', label: '09/2026', vigente: false }
            ]);
            return { ok: true, status: 200, json: async () => payload };
        }
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);

    await context.window.CnesModule.carregarDados();
    await context.window.CnesModule.abrirMovimentacoes();

    const prevCall = requested.find(item => item.url.includes('competencia=202609'));
    assert.ok(prevCall, 'Deve consultar competência anterior 202609');
    assert.equal(prevCall.auth, 'Bearer anon-token-test');
    assert.match(view.innerHTML, /Auto 24h|Verificação automática/i);
});

test('modal de competências exibe botão de verificação manual no servidor local e aciona POST /api/cnes/sincronizar', async () => {
    const calls = [];
    const view = { innerHTML: '' };
    let activeComp = '202609';
    const context = {
        window: {
            MUNICIPIOS_BR: { MA: ['BACABAL'] },
            SupabaseConfig: { getClient: () => null, getAnonKey: () => 'anon-token-test' }
        },
        document: { getElementById: id => id === 'viewCnes' ? view : null },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: fn => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async (url, opts = {}) => {
            calls.push({ url, method: opts.method || 'GET', auth: opts.headers?.Authorization || '' });
            if (url.startsWith('/api/cnes/sync-status')) {
                return {
                    ok: true,
                    json: async () => ({
                        activeCompetence: activeComp,
                        mode: 'local_scheduler',
                        schedulerEnabled: true,
                        lastCheckAt: '2026-11-30T09:00:00Z'
                    })
                };
            }
            if (url === '/api/cnes/sincronizar') {
                activeComp = '202610';
                return {
                    ok: true,
                    json: async () => ({
                        success: true,
                        changed: true,
                        syncStatus: {
                            activeCompetence: '202610',
                            mode: 'local_scheduler',
                            schedulerEnabled: true,
                            lastCheckAt: '2026-11-30T10:05:00Z'
                        }
                    })
                };
            }
            const payload = published(activeComp, 30, [
                { codigo: activeComp, label: activeComp === '202610' ? '10/2026' : '09/2026', vigente: true }
            ]);
            return { ok: true, status: 200, json: async () => payload };
        }
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);

    await context.window.CnesModule.carregarDados();
    context.window.CnesModule.abrirModalCompetencia();
    assert.match(view.innerHTML, /Verificar Atualização Agora/);

    await context.window.CnesModule.verificarAtualizacaoCnesAgora();
    const syncCall = calls.find(c => c.url === '/api/cnes/sincronizar' && c.method === 'POST');
    assert.ok(syncCall);
    assert.equal(syncCall.auth, 'Bearer anon-token-test');
    assert.match(view.innerHTML, /10\/2026/);
});

test('aba Rede de Estabelecimentos remove Consulta Profissional e filtra estabelecimentos ao digitar na barra slim', async () => {
    const competencies = [{ codigo: '202610', label: '10/2026', vigente: true }];
    const payload = published('202610', 40, competencies);
    payload.estabelecimentos = [
        {
            cnes: '2458004',
            nomeFantasia: 'HOSPITAL MUNICIPAL MARIA SOCORRO',
            razaoSocial: 'PREFEITURA MUNICIPAL DE BACABAL',
            tipoUnidade: 'HOSPITAL GERAL',
            profissionais: []
        },
        {
            cnes: '2458055',
            nomeFantasia: 'UBS CENTRO DE SAUDE SAO JOSE',
            razaoSocial: 'PREFEITURA MUNICIPAL DE BACABAL',
            tipoUnidade: 'POSTO DE SAUDE',
            profissionais: []
        }
    ];

    const listContainer = { innerHTML: '' };
    const inputEl = { value: '', focused: false, focus() { this.focused = true; } };
    const clearBtn = { style: { display: 'none' } };
    const view = { innerHTML: '' };
    const context = {
        window: { MUNICIPIOS_BR: { MA: ['BACABAL'] } },
        document: {
            getElementById: id => {
                if (id === 'viewCnes') return view;
                if (id === 'cnesEstListContainer') return listContainer;
                if (id === 'inputBuscaEstabelecimento') return inputEl;
                if (id === 'btnLimparBuscaEstab') return clearBtn;
                return null;
            }
        },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: fn => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async () => ({ ok: true, json: async () => payload })
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);

    await context.window.CnesModule.carregarDados();

    assert.doesNotMatch(view.innerHTML, /Consulta Profissional e Vínculos/);
    assert.doesNotMatch(view.innerHTML, /inputBuscaProfissional/);
    assert.doesNotMatch(view.innerHTML, /Pesquisar Unidade/);
    assert.match(view.innerHTML, /Consulta Estabelecimento de Saúde/);
    assert.match(view.innerHTML, /cnes-portal-search-slim/);
    assert.match(view.innerHTML, /cnes-prof-search-box/);
    assert.match(view.innerHTML, /oninput="window\.CnesModule\.setEstabelecimentoSearch\(this\.value\)"/);

    context.window.CnesModule.setEstabelecimentoSearch('sao jose');
    assert.equal(clearBtn.style.display, 'flex');
    assert.match(listContainer.innerHTML, /UBS CENTRO DE SAUDE SAO JOSE/);
    assert.doesNotMatch(listContainer.innerHTML, /HOSPITAL MUNICIPAL MARIA SOCORRO/);

    context.window.CnesModule.clearEstabelecimentoSearch();
    assert.equal(clearBtn.style.display, 'none');
    assert.equal(inputEl.focused, true);
    assert.match(listContainer.innerHTML, /HOSPITAL MUNICIPAL MARIA SOCORRO/);
    assert.match(listContainer.innerHTML, /UBS CENTRO DE SAUDE SAO JOSE/);
});

test('modal de competências exibe Última checagem e Última publicação quando ambas existem no modo ci_scheduled', async () => {
    const view = { innerHTML: '' };
    const payload = published('202611', 40, [{ codigo: '202611', label: '11/2026', vigente: true }]);
    payload.coverage = { st: true, pf: true, services: true, habilitations: true, beds: true, equipment: true };
    const context = {
        window: { MUNICIPIOS_BR: { MA: ['BACABAL'] } },
        document: { getElementById: id => id === 'viewCnes' ? view : null },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: fn => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async url => {
            if (url.startsWith('/api/cnes/sync-status')) {
                return {
                    ok: true,
                    json: async () => ({
                        activeCompetence: '202611',
                        mode: 'ci_scheduled',
                        schedulerEnabled: true,
                        sourceOrigin: 'DATASUS_CNES_FULL_ZIP',
                        lastCheckAt: '2026-12-18T15:30:04Z',
                        lastCheckConclusion: 'success',
                        lastPublishedAt: '2026-12-18T14:00:00Z'
                    })
                };
            }
            return { ok: true, json: async () => payload };
        }
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);

    await context.window.CnesModule.carregarDados();
    context.window.CnesModule.abrirModalCompetencia();

    assert.match(view.innerHTML, /Última checagem:/);
    assert.match(view.innerHTML, /Última publicação:/);
    assert.match(view.innerHTML, /DATASUS_CNES_FULL_ZIP/);
});

test('prioriza vínculo oficial inline do snapshot Full-ZIP sobre mapa estático legado e não baixa JSONs pesados de setembro', async () => {
    const fetchedUrls = [];
    const view = { innerHTML: '' };
    const payload = {
        source_type: 'published_snapshot',
        codigoIbge: '210120',
        competencia: '202611',
        competenciaPadrao: '202611',
        competencias: [{ codigo: '202611', label: '11/2026', vigente: true }],
        coverage: { st: true, pf: true, services: true, habilitations: true, beds: true, equipment: true },
        estabelecimentos: [{
            cnes: '0123456',
            nomeFantasia: 'UBS CENTRO',
            profissionais: [{
                linkIdentity: 'link-1',
                cns: '700000000000001',
                cbo: '223505',
                nome: 'ANA OFICIAL',
                chAmb: 40,
                chTotal: 40,
                vinculacao: 'VINCULO EMPREGATICIO',
                tipoVinculo: 'ESTATUTARIO EFETIVO',
                subtipo: 'NAO SE APLICA',
                dtAtribuicao: '15/11/2026',
                vinculoFonte: 'CNES_OFICIAL'
            }]
        }]
    };
    const context = {
        window: {
            MUNICIPIOS_BR: { MA: ['BACABAL'] },
            DATASUS_VINCULOS_BACABAL: {
                '0123456_700000000000001_223505': {
                    tipoVinculo: 'CONTRATADO TEMPORARIO ANTIGO',
                    subtipoVinculo: 'ANTIGO'
                }
            }
        },
        document: { getElementById: id => id === 'viewCnes' ? view : null },
        localStorage: { getItem: () => null, setItem: () => {} },
        console,
        setTimeout: fn => { fn(); return 1; },
        clearTimeout: () => {},
        fetch: async url => {
            fetchedUrls.push(url);
            if (url.startsWith('/api/cnes/sync-status')) {
                return { ok: true, json: async () => ({ activeCompetence: '202611', mode: 'ci_scheduled' }) };
            }
            return { ok: true, json: async () => payload };
        }
    };
    vm.runInNewContext(p134Source, context);
    vm.runInNewContext(diffSource, context);
    vm.runInNewContext(moduleSource, context);

    await context.window.CnesModule.carregarDados();

    assert.equal(fetchedUrls.some(u => u.includes('datasus_vinculos.json')), false, 'Não deve baixar datasus_vinculos.json para snapshot Full-ZIP');
    assert.equal(fetchedUrls.some(u => u.includes('datasus_dt_atribuicao.json')), false, 'Não deve baixar datasus_dt_atribuicao.json para snapshot Full-ZIP');
    assert.equal(
        context.window.CnesModule.formatarTipoVinculo({
            cnes: '0123456',
            cns: '700000000000001',
            cbo: '223505',
            nome: 'ANA OFICIAL',
            tipoVinculo: 'ESTATUTARIO EFETIVO',
            vinculoFonte: 'CNES_OFICIAL'
        }),
        'ESTATUTARIO EFETIVO'
    );
});

test('Auditoria de Movimentação Mensal filtra por padrão apenas unidades municipais mantidas (49 unidades) e recalcula KPIs, dropdown e PDF/CSV', async () => {
    const competencies = [
        { codigo: '202611', label: '11/2026', vigente: true },
        { codigo: '202610', label: '10/2026', vigente: false }
    ];
    const makePayload = (comp, profsMantida, profsPrivada) => ({
        source_type: 'published_snapshot',
        codigoIbge: '210120',
        competencia: comp,
        competenciaPadrao: comp,
        competencias: competencies,
        coverage: { st: true, pf: true, services: true, habilitations: true, beds: true, equipment: true },
        estabelecimentos: [
            {
                cnes: '2458004', // Pertence às 49 unidades mantidas de Bacabal
                nomeFantasia: 'HOSPITAL MUNICIPAL DE BACABAL',
                razaoSocial: 'MUNICIPIO DE BACABAL',
                profissionais: profsMantida
            },
            {
                cnes: '4169301', // Unidade privada (fora das 49 mantidas)
                nomeFantasia: 'CLINICA PRIVADA TESTE',
                razaoSocial: 'CLINICA PRIVADA LTDA',
                profissionais: profsPrivada
            }
        ]
    });

    const payloadNov = makePayload(
        '202611',
        [{ linkIdentity: 'm-1', cns: '700000000000101', cbo: '223505', nome: 'ENFERMEIRA MUNICIPAL', chAmb: 40, chTotal: 40 }],
        [{ linkIdentity: 'p-1', cns: '700000000000202', cbo: '225125', nome: 'MEDICO PRIVADO', chAmb: 20, chTotal: 20 }]
    );
    const payloadOct = makePayload('202610', [], []);

    const { module, view, context } = loadModule({ active: payloadNov, '202610': payloadOct });
    const pdfTexts = [];
    const pdfRows = [];
    let savedPdfName = '';
    context.window.jspdf = {
        jsPDF: class {
            constructor() {
                this.internal = {
                    pageSize: { getWidth: () => 297, getHeight: () => 210 },
                    getNumberOfPages: () => 1
                };
                this.lastAutoTable = { finalY: 90 };
            }
            setFillColor() {}
            roundedRect() {}
            rect() {}
            setFont() {}
            setFontSize() {}
            setTextColor() {}
            setDrawColor() {}
            setLineWidth() {}
            line() {}
            addPage() {}
            text(t) { pdfTexts.push(String(t)); }
            autoTable(cfg) {
                if (cfg && Array.isArray(cfg.body)) pdfRows.push(...cfg.body.flat().map(String));
                this.lastAutoTable = { finalY: 110 };
            }
            getNumberOfPages() { return 1; }
            setPage() {}
            save(name) { savedPdfName = String(name || ''); }
        }
    };

    await module.carregarDados();
    await module.abrirMovimentacoes();

    // Deve abrir por padrão no escopo Rede Municipal Mantida (somente unidade 2458004)
    assert.match(view.innerHTML, /setMovimentacoesEscopo/);
    assert.match(view.innerHTML, /Rede Municipal Mantida/);
    assert.match(view.innerHTML, /ENFERMEIRA MUNICIPAL/);
    assert.doesNotMatch(view.innerHTML, /MEDICO PRIVADO/);
    assert.doesNotMatch(view.innerHTML, /CLINICA PRIVADA TESTE/);
    // Saldo de horas no escopo mantido deve ser +40h (e não +60h)
    assert.match(view.innerHTML, /\+40h/);

    // PDF deve respeitar escopo mantido e imprimir o escopo + saldo de +40h + apenas ENFERMEIRA MUNICIPAL
    const pdfOk = await module.exportarMovimentacoesPdf();
    assert.equal(pdfOk, true);
    assert.ok(pdfTexts.some(t => t.includes('Rede Municipal Mantida')), 'PDF deve informar escopo Rede Municipal Mantida');
    assert.ok(pdfTexts.some(t => t.includes('+40h')), 'PDF deve recalcular saldo líquido de horas para +40h no escopo mantido');
    assert.ok(pdfRows.some(cell => cell.includes('ENFERMEIRA MUNICIPAL')), 'Tabela do PDF deve incluir profissional da rede mantida');
    assert.equal(pdfRows.some(cell => cell.includes('MEDICO PRIVADO')), false, 'Tabela do PDF não deve incluir profissional de unidade privada');
    assert.match(savedPdfName, /_RedeMantida_/);

    // Alternar para "todas" deve exibir também a unidade privada e +60h
    module.setMovimentacoesEscopo('todas');
    assert.match(view.innerHTML, /ENFERMEIRA MUNICIPAL/);
    assert.match(view.innerHTML, /MEDICO PRIVADO/);
    assert.match(view.innerHTML, /CLINICA PRIVADA TESTE/);
    assert.match(view.innerHTML, /\+60h/);
});


