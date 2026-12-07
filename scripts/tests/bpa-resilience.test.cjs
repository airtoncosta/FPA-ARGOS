const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '../../code_sandbox_light_git_fe61910d_1781185357/js/bpa-module.js'), 'utf8');

function setup(user = { username: 'airton', name: 'Airton', role: 'ADM' }) {
    const store = new Map();
    const session = new Map([['argos_user', JSON.stringify(user)]]);
    const storage = m => ({ getItem: k => m.get(k) || null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) });
    const ctx = {
        window: {},
        document: {
            getElementById: id => ({
                id,
                style: {},
                classList: { add() {}, remove() {}, toggle() {} },
                textContent: '',
                innerHTML: '',
                disabled: false,
                appendChild() {}
            }),
            createElement: tag => ({
                tagName: tag,
                style: {},
                classList: { add() {}, remove() {}, toggle() {} },
                textContent: '',
                value: '',
                appendChild() {}
            }),
            querySelectorAll: () => []
        },
        localStorage: storage(store),
        sessionStorage: storage(session),
        console: { error() {}, warn() {}, log() {} },
        alert() {},
        confirm: () => true,
        crypto: require('node:crypto').webcrypto
    };
    ctx.window.BpaAuditCore = require('../../code_sandbox_light_git_fe61910d_1781185357/js/bpa-audit-core.js');
    vm.createContext(ctx);
    vm.runInContext(source, ctx);
    const b = ctx.window.BpaModule;
    return { b, ctx, store, session };
}

test('resiliência: SDK do Supabase ausente (client null) cai em modo local e não zera unidades para ADM', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    // Supabase marcado como conectado conceitualmente, mas client é null (CDN falhou)
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => null
    };
    b.renderAll = () => {};
    await b.loadProducoes();

    assert.equal(b.accessLoadError, '', 'accessLoadError não deve travar o sistema em falha de conexão');
    assert.equal(b.persistenceMode, 'local', 'Deve entrar em modo local de contingência');
    assert.ok(b.getUnidadesSistema().length > 0, 'Unidades do sistema devem permanecer disponíveis');
});

test('resiliência: falha de rede (Failed to fetch) ao consultar configuracoes cai em modo local', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => ({
            from: () => ({
                select: () => ({
                    in: async () => ({ error: new Error('Failed to fetch') })
                })
            })
        })
    };
    b.renderAll = () => {};
    await b.loadProducoes();

    assert.equal(b.accessLoadError, '', 'Não deve travar a tela por erro de rede');
    assert.equal(b.persistenceMode, 'local');
    assert.ok(b.getUnidadesSistema().length > 0);
});

test('resiliência: ADM nunca tem upload.disabled = true e openUploadModal abre normalmente', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    let modalOpened = false;
    let alertCalled = false;
    ctx.alert = () => { alertCalled = true; };
    ctx.document.getElementById = id => {
        if (id === 'modalUploadBpa') {
            return {
                classList: {
                    remove(cls) { if (cls === 'hidden') modalOpened = true; },
                    add() {}
                }
            };
        }
        return {
            id,
            style: {},
            classList: { add() {}, remove() {}, toggle() {} },
            textContent: '',
            innerHTML: '',
            disabled: false,
            appendChild() {}
        };
    };

    b.accessLoadError = 'Falha na rede';
    b.openUploadModal();
    assert.equal(alertCalled, false, 'ADM não deve receber alerta de bloqueio');
    assert.equal(modalOpened, true, 'Modal de upload deve abrir para ADM');

    // assertUploadAccess também não deve disparar erro para ADM
    assert.doesNotThrow(() => {
        b.assertUploadAccess({ cnes: '2387412', estabelecimentoNome: 'HOSPITAL MARIA SOCORRO BRANDAO' });
    });
});

test('resiliência: erro qualquer do Supabase para ADM faz fallback local transparente sem setar accessLoadError', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => ({
            from: () => ({
                select: () => ({
                    in: async () => ({ error: { message: '500 Internal Server Error', code: '500' } }),
                    order: async () => ({ error: { message: '500 Internal Server Error', code: '500' } })
                })
            })
        })
    };
    b.renderAll = () => {};
    await b.loadProducoes();

    assert.equal(b.accessLoadError, '', 'ADM não deve receber mensagem de erro bloqueante');
    assert.equal(b.persistenceMode, 'local', 'Deve migrar para contingência local');
    assert.ok(b.getUnidadesSistema().length > 0, 'Unidades devem continuar disponíveis');
});

test('resiliência: saveProducao sobrevive a QuotaExceededError no localStorage', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    // Forçar QuotaExceededError ao tentar gravar no localStorage
    ctx.localStorage.setItem = (key, val) => {
        if (key.includes('argos_producoes_bpa')) {
            const err = new Error("Failed to execute 'setItem' on 'Storage': Setting the value of 'argos_producoes_bpa' exceeded the quota.");
            err.name = 'QuotaExceededError';
            throw err;
        }
    };
    ctx.window.SupabaseConfig = {
        isConnected: () => false
    };

    let rec = null;
    await assert.doesNotReject(async () => {
        rec = await b.saveProducao({
            nomeArquivo: 'PAECOELE.OUT',
            estabelecimentoNome: 'HOSPITAL MARIA SOCORRO BRANDAO',
            cnes: '2387412',
            competencia: '10/2026',
            tipoBpa: 'BPA-I',
            conteudo: 'CONTEUDO_GRANDE'.repeat(100),
            tamanhoBytes: 140000,
            status_auditoria: 'COM_APONTAMENTOS',
            total_apontamentos: 320
        });
    }, 'saveProducao não deve quebrar com QuotaExceededError');

    assert.ok(rec, 'Registro deve ser criado com sucesso mesmo com quota cheia');
    assert.equal(rec.nome_arquivo, 'PAECOELE.OUT');
});

test('resiliência: saveProducao recupera de PGRST204 (colunas de auditoria inexistentes no schema do Supabase)', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    let attempts = 0;
    let finalInserted = null;
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => ({
            from: table => {
                assert.equal(table, 'producoes_bpa');
                return {
                    insert: rows => ({
                        select: async () => {
                            attempts++;
                            const row = rows[0];
                            if (row.auditado_em || row.status_auditoria) {
                                return {
                                    error: {
                                        code: 'PGRST204',
                                        message: "Could not find the 'auditado_em' column of 'producoes_bpa' in the schema cache"
                                    }
                                };
                            }
                            finalInserted = row;
                            return { data: [{ ...row, id: 'uuid-gravado-nuvem' }] };
                        }
                    })
                };
            }
        })
    };

    const rec = await b.saveProducao({
        nomeArquivo: 'PAECOELE.OUT',
        estabelecimentoNome: 'HOSPITAL MARIA SOCORRO BRANDAO',
        cnes: '2387412',
        competencia: '10/2026',
        tipoBpa: 'BPA-I',
        conteudo: 'TESTE',
        status_auditoria: 'COM_APONTAMENTOS',
        total_apontamentos: 320,
        auditado_em: new Date().toISOString()
    });

    assert.equal(attempts, 2, 'Deve ter tentado e recuperado no retry');
    assert.equal(rec.id, 'uuid-gravado-nuvem', 'Deve ter gravado com sucesso no Supabase');
    assert.equal(rec._localOnly, undefined, 'Não deve ser localOnly');
});

test('resiliência: ADM nunca tem upload.disabled = true e openUploadModal abre normalmente', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    let modalOpened = false;
    let alertCalled = false;
    ctx.alert = () => { alertCalled = true; };
    ctx.document.getElementById = id => {
        if (id === 'modalUploadBpa') {
            return {
                classList: {
                    remove(cls) { if (cls === 'hidden') modalOpened = true; },
                    add() {}
                }
            };
        }
        return {
            id,
            style: {},
            classList: { add() {}, remove() {}, toggle() {} },
            textContent: '',
            innerHTML: '',
            disabled: false,
            appendChild() {}
        };
    };

    b.accessLoadError = 'Falha na rede';
    b.openUploadModal();
    assert.equal(alertCalled, false, 'ADM não deve receber alerta de bloqueio');
    assert.equal(modalOpened, true, 'Modal de upload deve abrir para ADM');

    // assertUploadAccess também não deve disparar erro para ADM
    assert.doesNotThrow(() => {
        b.assertUploadAccess({ cnes: '2387412', estabelecimentoNome: 'HOSPITAL MARIA SOCORRO BRANDAO' });
    });
});

test('resiliência: erro qualquer do Supabase para ADM faz fallback local transparente sem setar accessLoadError', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => ({
            from: () => ({
                select: () => ({
                    in: async () => ({ error: { message: '500 Internal Server Error', code: '500' } }),
                    order: async () => ({ error: { message: '500 Internal Server Error', code: '500' } })
                })
            })
        })
    };
    b.renderAll = () => {};
    await b.loadProducoes();

    assert.equal(b.accessLoadError, '', 'ADM não deve receber mensagem de erro bloqueante');
    assert.equal(b.persistenceMode, 'local', 'Deve migrar para contingência local');
    assert.ok(b.getUnidadesSistema().length > 0, 'Unidades devem continuar disponíveis');
});

test('resiliência: saveProducao sobrevive a QuotaExceededError no localStorage', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    // Forçar QuotaExceededError ao tentar gravar no localStorage
    ctx.localStorage.setItem = (key, val) => {
        if (key.includes('argos_producoes_bpa')) {
            const err = new Error("Failed to execute 'setItem' on 'Storage': Setting the value of 'argos_producoes_bpa' exceeded the quota.");
            err.name = 'QuotaExceededError';
            throw err;
        }
    };
    ctx.window.SupabaseConfig = {
        isConnected: () => false
    };

    let rec = null;
    await assert.doesNotReject(async () => {
        rec = await b.saveProducao({
            nomeArquivo: 'PAECOELE.OUT',
            estabelecimentoNome: 'HOSPITAL MARIA SOCORRO BRANDAO',
            cnes: '2387412',
            competencia: '10/2026',
            tipoBpa: 'BPA-I',
            conteudo: 'CONTEUDO_GRANDE'.repeat(100),
            tamanhoBytes: 140000,
            status_auditoria: 'COM_APONTAMENTOS',
            total_apontamentos: 320
        });
    }, 'saveProducao não deve quebrar com QuotaExceededError');

    assert.ok(rec, 'Registro deve ser criado com sucesso mesmo com quota cheia');
    assert.equal(rec.nome_arquivo, 'PAECOELE.OUT');
});

test('resiliência: saveProducao recupera de PGRST204 (colunas de auditoria inexistentes no schema do Supabase)', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    let attempts = 0;
    let finalInserted = null;
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => ({
            from: table => {
                assert.equal(table, 'producoes_bpa');
                return {
                    insert: rows => ({
                        select: async () => {
                            attempts++;
                            const row = rows[0];
                            if (row.auditado_em || row.status_auditoria) {
                                return {
                                    error: {
                                        code: 'PGRST204',
                                        message: "Could not find the 'auditado_em' column of 'producoes_bpa' in the schema cache"
                                    }
                                };
                            }
                            finalInserted = row;
                            return { data: [{ ...row, id: 'uuid-gravado-nuvem' }] };
                        }
                    })
                };
            }
        })
    };

    const rec = await b.saveProducao({
        nomeArquivo: 'PAECOELE.OUT',
        estabelecimentoNome: 'HOSPITAL MARIA SOCORRO BRANDAO',
        cnes: '2387412',
        competencia: '10/2026',
        tipoBpa: 'BPA-I',
        conteudo: 'TESTE',
        status_auditoria: 'COM_APONTAMENTOS',
        total_apontamentos: 320,
        auditado_em: new Date().toISOString()
    });

    assert.equal(attempts, 2, 'Deve ter tentado e recuperado no retry');
    assert.equal(rec.id, 'uuid-gravado-nuvem', 'Deve ter gravado com sucesso no Supabase');
    assert.equal(rec._localOnly, undefined, 'Não deve ser localOnly');
});

test('resiliência: confirmEmailSend conclui envio e confirma no sistema mesmo com QuotaExceededError no localStorage', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    const alertBox = {
        id: 'alertEmailFeedbackBpa',
        style: {},
        classList: { add() {}, remove() {}, toggle() {} },
        innerHTML: ''
    };
    ctx.document.getElementById = id => {
        if (id === 'alertEmailFeedbackBpa') return alertBox;
        if (id === 'emailBpaDestinatario') return { value: 'auditoriabacabal@gmail.com' };
        if (id === 'emailBpaCc') return { value: '' };
        if (id === 'emailBpaAssunto') return { value: 'Assunto Teste' };
        return {
            id,
            style: {},
            classList: { add() {}, remove() {}, toggle() {} },
            textContent: '',
            innerHTML: '',
            value: '',
            disabled: false,
            appendChild() {}
        };
    };
    ctx.fetch = async () => ({
        ok: true,
        status: 200,
        json: async () => ({ success: true, method: 'smtp' })
    });
    ctx.btoa = s => Buffer.from(s, 'binary').toString('base64');
    ctx.localStorage.setItem = key => {
        if (key.includes('argos_producoes_bpa')) {
            const err = new Error("Failed to execute 'setItem' on 'Storage': Setting the value of 'argos_producoes_bpa:airton' exceeded the quota.");
            err.name = 'QuotaExceededError';
            throw err;
        }
    };

    const prod = {
        id: 'prod-tfd-1',
        nome_arquivo: 'PAtfd011.NOV',
        estabelecimento_nome: 'UNIDADE DE TRATAMENTO FORA DO DOMICILIO TFD',
        cnes: '0000001',
        competencia: '11/2026',
        tipo_bpa: 'BPA-I',
        conteudo_arquivo: 'CONTEUDO_TFD',
        tamanho_formatado: '964K',
        digitador_nome: 'Airton Costa',
        digitador_username: 'airton',
        criado_em: '2026-12-07T10:40:00.000Z'
    };
    b.producoes = [prod];
    b.pendingEmailProducao = prod;

    let modalClosed = false;
    let rendered = false;
    let toastArgs = null;
    b.closeEmailModal = () => { modalClosed = true; };
    b.renderAll = () => { rendered = true; };
    b.showToast = (msg, type) => { toastArgs = { msg, type }; };

    await b.confirmEmailSend();

    assert.equal(prod.email_status, 'ENVIADO');
    assert.equal(prod.email_destinatario, 'auditoriabacabal@gmail.com');
    assert.equal(modalClosed, true, 'Modal deve fechar após envio bem-sucedido');
    assert.equal(rendered, true, 'Tabela deve atualizar para exibir status ENVIADO');
    assert.equal(toastArgs && toastArgs.type, 'success');
    assert.equal(alertBox.innerHTML.includes('Erro no envio'), false, 'Não deve exibir Erro no envio');
});

test('resiliência: downloadEmlFile e openGmailWeb sobrevivem a QuotaExceededError no localStorage', () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    const origGetById = ctx.document.getElementById;
    const origCreateEl = ctx.document.createElement;
    ctx.document.getElementById = id => ({ ...origGetById(id), value: '' });
    ctx.document.createElement = tag => ({ ...origCreateEl(tag), click() {} });
    ctx.document.body = { appendChild() {}, removeChild() {} };
    ctx.URL = { createObjectURL: () => 'blob:mock', revokeObjectURL() {} };
    ctx.Blob = class MockBlob {};
    ctx.setTimeout = () => {};
    ctx.window.open = () => {};
    ctx.btoa = s => Buffer.from(s, 'binary').toString('base64');
    ctx.localStorage.setItem = key => {
        if (key.includes('argos_producoes_bpa')) {
            const err = new Error("Setting the value of 'argos_producoes_bpa:airton' exceeded the quota.");
            err.name = 'QuotaExceededError';
            throw err;
        }
    };

    const prod = {
        id: 'prod-tfd-2',
        nome_arquivo: 'PAtfd011.NOV',
        estabelecimento_nome: 'UNIDADE DE TRATAMENTO FORA DO DOMICILIO TFD',
        cnes: '0000001',
        competencia: '11/2026',
        tipo_bpa: 'BPA-I',
        conteudo_arquivo: 'CONTEUDO_TFD',
        tamanho_formatado: '964K',
        digitador_nome: 'Airton Costa',
        digitador_username: 'airton',
        criado_em: '2026-12-07T10:40:00.000Z'
    };
    b.producoes = [prod];
    b.pendingEmailProducao = prod;
    b.renderAll = () => {};
    b.showToast = () => {};

    assert.doesNotThrow(() => b.downloadEmlFile());
    assert.equal(prod.email_status, 'EML_GERADO');

    assert.doesNotThrow(() => b.openGmailWeb());
    assert.equal(prod.email_status, 'GMAIL_ABERTO');
});

test('resiliência: loadProducoes e deleteProducao sobrevivem a QuotaExceededError no localStorage', async () => {
    const { b, ctx } = setup({ username: 'ewerton', name: 'Ewerton', role: 'DIGITADOR' });
    const cloudProd = {
        id: 'cloud-tfd-1',
        nome_arquivo: 'PAtfd011.NOV',
        estabelecimento_nome: 'UNIDADE DE TRATAMENTO FORA DO DOMIC',
        cnes: '0000001',
        competencia: '11/2026',
        tipo_bpa: 'BPA-I',
        conteudo_arquivo: 'CONTEUDO_GRANDE',
        digitador_username: 'ewerton',
        digitador_nome: 'Ewerton',
        criado_em: '2026-12-07T10:40:00.000Z'
    };
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => ({
            from: table => {
                if (table === 'configuracoes') {
                    return {
                        select: () => ({
                            in: async () => ({
                                data: [{
                                    chave: 'bpa_responsaveis',
                                    valor: { '0000001': 'ewerton', 'UNIDADE DE TRATAMENTO FORA DO DOMIC': 'ewerton' }
                                }],
                                error: null
                            })
                        })
                    };
                }
                const q = {
                    select: () => q,
                    in: () => q,
                    is: () => q,
                    eq: () => q,
                    order: () => q,
                    then: (resolve, reject) => Promise.resolve({ data: [cloudProd], error: null }).then(resolve, reject)
                };
                return {
                    ...q,
                    delete: () => ({ eq: async () => ({ error: null }) })
                };
            }
        })
    };
    const origSetItem = ctx.localStorage.setItem;
    ctx.localStorage.setItem = (key, val) => {
        if (key.includes('argos_producoes_bpa')) {
            const err = new Error("Setting the value of 'argos_producoes_bpa:ewerton' exceeded the quota.");
            err.name = 'QuotaExceededError';
            throw err;
        }
        return origSetItem(key, val);
    };
    b.renderAll = () => {};
    b.showToast = () => {};

    await b.loadProducoes();
    assert.equal(b.accessLoadError, '', 'Quota cheia no cache não deve exibir erro de carregamento');
    assert.equal(b.persistenceMode, 'cloud', 'Deve manter modo cloud quando Supabase respondeu');
    assert.equal(b.producoes.length, 1);

    const deleted = await b.deleteProducao('cloud-tfd-1');
    assert.equal(deleted, true, 'deleteProducao deve concluir mesmo com quota cheia no cache');
    assert.equal(b.producoes.length, 0);
});

test('resiliência: safeSetItem usa payload compactado ao tentar novamente após remover argos_custom_logo', () => {
    const { b, ctx, store } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    store.set('argos_custom_logo', 'data:image/png;base64,LOGO_GRANDE');
    let writes = [];
    ctx.localStorage.setItem = (key, val) => {
        writes.push({ key, val });
        if (key === b.storageKey && (val.includes('CONTEUDO_GIGANTE') || store.has('argos_custom_logo'))) {
            const err = new Error('Quota exceeded');
            err.name = 'QuotaExceededError';
            throw err;
        }
        store.set(key, val);
    };

    const payload = JSON.stringify([
        { id: '1', nome_arquivo: 'A.NOV', conteudo_arquivo: 'CONTEUDO_GIGANTE' }
    ]);
    const ok = b.safeSetItem(b.storageKey, payload);

    assert.equal(ok, true, 'Deve conseguir gravar versão compactada após remover argos_custom_logo');
    assert.equal(store.has('argos_custom_logo'), false);
    const saved = JSON.parse(store.get(b.storageKey));
    assert.equal(saved[0].conteudo_arquivo, undefined);
});

test('resiliência: confirmEmailSend envia payload enxuto sem Base64 para produção na nuvem e usa confirmação do servidor', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    let sentBody = null;
    let clientUpdateCalls = 0;

    ctx.document.getElementById = id => {
        if (id === 'emailBpaDestinatario') return { value: 'auditoriabacabal@gmail.com' };
        if (id === 'emailBpaCc') return { value: '' };
        if (id === 'emailBpaAssunto') return { value: 'Assunto Enxuto' };
        return {
            id,
            style: {},
            classList: { add() {}, remove() {}, toggle() {} },
            textContent: '',
            innerHTML: '',
            value: '',
            disabled: false,
            appendChild() {}
        };
    };
    ctx.window.SupabaseConfig = {
        isConnected: () => true,
        getClient: () => ({
            from: () => ({
                update: () => {
                    clientUpdateCalls++;
                    return { eq: async () => ({ error: null }) };
                }
            })
        })
    };
    ctx.fetch = async (url, init) => {
        sentBody = JSON.parse(init.body);
        return {
            ok: true,
            status: 200,
            json: async () => ({
                success: true,
                method: 'smtp',
                cloudConfirmed: true,
                email_status: 'ENVIADO',
                email_destinatario: 'auditoriabacabal@gmail.com',
                email_enviado_em: '2026-12-07T14:00:00.000Z'
            })
        };
    };
    ctx.btoa = s => Buffer.from(s, 'binary').toString('base64');

    const prod = {
        id: 'cloud-prod-99',
        nome_arquivo: 'PAtfd011.NOV',
        estabelecimento_nome: 'UNIDADE DE TRATAMENTO FORA DO DOMIC',
        cnes: '0000001',
        competencia: '11/2026',
        tipo_bpa: 'BPA-I',
        conteudo_arquivo: 'CONTEUDO_ENORME_QUE_NAO_DEVE_IR_NO_POST',
        tamanho_formatado: '964K',
        digitador_nome: 'Airton Costa',
        digitador_username: 'airton',
        criado_em: '2026-12-07T10:40:00.000Z'
    };
    b.producoes = [prod];
    b.pendingEmailProducao = prod;
    b.closeEmailModal = () => {};
    b.renderAll = () => {};
    b.showToast = () => {};

    await b.confirmEmailSend();

    assert.equal(sentBody.producaoId, 'cloud-prod-99');
    assert.equal(sentBody.conteudoBase64, undefined, 'Produção da nuvem não deve mandar conteudoBase64 no POST');
    assert.equal(clientUpdateCalls, 0, 'Não deve duplicar UPDATE no Supabase quando cloudConfirmed=true');
    assert.equal(prod.email_enviado_em, '2026-12-07T14:00:00.000Z');
    assert.equal(prod.email_status, 'ENVIADO');
});

test('resiliência: confirmEmailSend pede confirmação para reenvio quando já está ENVIADO ao mesmo destinatário', async () => {
    const { b, ctx } = setup({ username: 'airton', name: 'Airton', role: 'ADM' });
    let fetchCalls = 0;
    let sentBody = null;
    let confirmAnswer = false;
    ctx.confirm = () => confirmAnswer;
    ctx.document.getElementById = id => {
        if (id === 'emailBpaDestinatario') return { value: 'auditoriabacabal@gmail.com' };
        if (id === 'emailBpaCc') return { value: '' };
        if (id === 'emailBpaAssunto') return { value: 'Assunto' };
        return {
            id,
            style: {},
            classList: { add() {}, remove() {}, toggle() {} },
            textContent: '',
            innerHTML: '',
            value: '',
            disabled: false,
            appendChild() {}
        };
    };
    ctx.fetch = async (url, init) => {
        fetchCalls++;
        sentBody = JSON.parse(init.body);
        return {
            ok: true,
            status: 200,
            json: async () => ({ success: true, method: 'smtp', cloudConfirmed: true })
        };
    };
    ctx.btoa = s => Buffer.from(s, 'binary').toString('base64');

    const prod = {
        id: 'cloud-prod-100',
        nome_arquivo: 'PAtfd011.NOV',
        estabelecimento_nome: 'UNIDADE DE TRATAMENTO FORA DO DOMIC',
        cnes: '0000001',
        competencia: '11/2026',
        tipo_bpa: 'BPA-I',
        conteudo_arquivo: 'X',
        tamanho_formatado: '1K',
        digitador_nome: 'Airton Costa',
        digitador_username: 'airton',
        email_status: 'ENVIADO',
        email_destinatario: 'auditoriabacabal@gmail.com',
        email_enviado_em: '2026-12-07T10:43:00.000Z'
    };
    b.producoes = [prod];
    b.pendingEmailProducao = prod;
    b.closeEmailModal = () => {};
    b.renderAll = () => {};
    b.showToast = () => {};

    await b.confirmEmailSend();
    assert.equal(fetchCalls, 0, 'Cancelar confirmação não deve disparar fetch');

    confirmAnswer = true;
    await b.confirmEmailSend();
    assert.equal(fetchCalls, 1);
    assert.equal(sentBody.forceResend, true, 'Confirmar reenvio deve enviar forceResend: true');
});
