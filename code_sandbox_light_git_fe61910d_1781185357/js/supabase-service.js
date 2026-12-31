const SupabaseService = {
    client: null,

    init() {
        this.client = window.SupabaseConfig.getClient();
        return this.client !== null;
    },

    async _rpc(name, params = {}) {
        if (!this.init()) throw new Error('Supabase não configurado.');
        const { data, error } = await this.client.rpc(name, params);
        if (error) throw error;
        if (typeof data === 'string' && (data.startsWith('[') || data.startsWith('{'))) {
            try { return JSON.parse(data); } catch(e) { return data; }
        }
        return data;
    },

    async testConnection() {
        try {
            await this._rpc('fn_testar_conexao');
            return { success: true, message: 'Conectado com sucesso ao Supabase!' };
        } catch (e) {
            return { success: false, message: 'Erro ao conectar: ' + (e.message || e.details || JSON.stringify(e)) };
        }
    },

    /* =========================================================
       GERENCIAMENTO DE USUÁRIOS (RPC SECURITY DEFINER)
       ========================================================= */

    async authLogin(login, password) {
        try {
            const passwordHash = await CryptoUtils.sha256(password);
            try {
                const edgeUrl = `${window.SupabaseConfig.getUrl()}/functions/v1/sign-in`;
                const edgeResponse = await fetch(edgeUrl, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Authorization': `Bearer ${window.SupabaseConfig.getAnonKey()}`
                    },
                    body: JSON.stringify({ username: login, password_hash: passwordHash })
                });
                if (edgeResponse.ok) {
                    const result = await edgeResponse.json();
                    if (result.success && result.session) {
                        await this.client.auth.setSession({
                            access_token: result.session.access_token,
                            refresh_token: result.session.refresh_token
                        });
                        return { success: true, user: result.user, session: true };
                    }
                    if (!result.success) {
                        return {
                            success: false, message: result.message,
                            isPasswordWrong: result.isPasswordWrong || false,
                            user: result.isPasswordWrong ? { username: login } : null,
                            failedAttempts: result.failedAttempts || 0
                        };
                    }
                }
            } catch (edgeErr) {
                console.warn('Edge Function indisponível, usando RPC fallback:', edgeErr);
            }

            const result = await this._rpc('fn_verify_login', {
                p_username: login,
                p_password_hash: passwordHash
            });
            if (!result.success) {
                return {
                    success: false, message: result.message,
                    isPasswordWrong: result.isPasswordWrong || false,
                    user: result.isPasswordWrong ? { username: login } : null,
                    failedAttempts: result.failedAttempts || 0
                };
            }
            return { success: true, user: result.user };
        } catch (e) {
            console.error('Erro ao autenticar usuário:', e);
            throw e;
        }
    },

    async updateUserStatus(username, status) {
        return await this._rpc('fn_update_user_status', { p_username: username, p_status: status });
    },

    async getUsers() {
        try {
            const result = await this._rpc('fn_listar_usuarios');
            return result || [];
        } catch (e) {
            console.error('Erro ao buscar usuários:', e);
            return [];
        }
    },

    async upsertUser(user) {
        const userData = {
            username: user.username,
            email: user.email,
            name: user.name,
            password: user.password || '',
            role: user.role || 'GERENTE',
            status: user.status || 'ATIVO',
            acesso_multi_municipio: user.acesso_multi_municipio || false,
            municipio_vinculado: user.municipio_vinculado || 'Bacabal-MA',
            perm_usuarios: user.perm_usuarios || false,
            perm_importar: user.perm_importar || false,
            perm_limpar_db: user.perm_limpar_db || false,
            perm_config_supabase: user.perm_config_supabase || false
        };
        if (userData.password && userData.password.length !== 64) {
            userData.password = await CryptoUtils.sha256(userData.password);
        }
        return await this._rpc('fn_upsert_usuario', { p_user_data: userData });
    },

    async deleteUser(username) {
        return await this._rpc('fn_delete_usuario', { p_username: username });
    },

    async resetPassword(username, newPassword) {
        const passwordHash = await CryptoUtils.sha256(newPassword);
        return await this._rpc('fn_reset_password', { p_username: username, p_new_password_hash: passwordHash });
    },

    async resetFailedAttempts(username) {
        return await this._rpc('fn_reset_failed_attempts', { p_username: username });
    },

    /* =========================================================
       LOGS E HISTÓRICO DE AÇÕES
       ========================================================= */

    async logAction(username, action, moduleName, description) {
        if (!this.init()) return false;
        try {
            const { error } = await this.client
                .from('historico_acoes')
                .insert({ usuario_login: username, acao: action, modulo: moduleName, descricao: description });
            if (error) throw error;
            return true;
        } catch (e) {
            console.error('Erro ao registrar log de ação:', e);
            return false;
        }
    },

    async getUserActionHistory(username) {
        if (!this.init()) return [];
        try {
            const { data, error } = await this.client
                .from('historico_acoes')
                .select('*')
                .eq('usuario_login', username)
                .order('created_at', { ascending: false })
                .limit(100);
            if (error) throw error;
            return (data || []).map(d => ({
                date: d.created_at, user: d.usuario_login,
                action: d.acao, module: d.modulo, desc: d.descricao
            }));
        } catch (e) {
            console.error('Erro ao buscar histórico de ações:', e);
            return [];
        }
    },

    /* =========================================================
       CONFIGURAÇÕES (RPC) — logo, portaria, etc.
       ========================================================= */

    async saveConfig(chave, valor) {
        const strVal = typeof valor === 'string' ? valor : JSON.stringify(valor);
        try {
            return await this._rpc('fn_salvar_config', { p_chave: chave, p_valor: strVal });
        } catch (e) {
            console.warn(`RPC fn_salvar_config falhou para "${chave}", tentando fallback upsert:`, e);
            if (!this.init()) throw e;
            const { error } = await this.client.from('configuracoes').upsert({
                chave: chave,
                valor: strVal,
                updated_at: new Date().toISOString()
            }, { onConflict: 'chave' });
            if (error) throw error;
            return { success: true };
        }
    },

    async loadConfig(chave) {
        try {
            const val = await this._rpc('fn_carregar_config', { p_chave: chave });
            return val;
        } catch (e) {
            if (this.init()) {
                const { data, error } = await this.client.from('configuracoes').select('valor').eq('chave', chave).maybeSingle();
                if (!error && data) return data.valor;
            }
            return null;
        }
    },

    async deleteConfig(chave) {
        try {
            return await this._rpc('fn_excluir_config', { p_chave: chave });
        } catch (e) {
            if (this.init()) {
                const { error } = await this.client.from('configuracoes').delete().eq('chave', chave);
                if (!error) return { success: true };
            }
            return { success: false, error: e };
        }
    },

    isValidLogoDataUrl(str) {
        return typeof str === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(str.trim());
    },

    async saveLogo(base64Image) {
        if (!this.isValidLogoDataUrl(base64Image)) throw new Error('Formato de imagem inválido para logomarca.');
        return await this.saveConfig('logo_pdf', base64Image);
    },

    async loadLogo() {
        const val = await this.loadConfig('logo_pdf');
        return this.isValidLogoDataUrl(val) ? val : null;
    },

    async saveLogoHistory(historyArray) {
        const clean = Array.isArray(historyArray) ? historyArray.filter(item => this.isValidLogoDataUrl(item)) : [];
        return await this.saveConfig('logo_history_array', JSON.stringify(clean));
    },

    async loadLogoHistory() {
        try {
            const val = await this.loadConfig('logo_history_array');
            const parsed = val ? JSON.parse(val) : null;
            return Array.isArray(parsed) ? parsed.filter(item => this.isValidLogoDataUrl(item)) : null;
        } catch (e) { return null; }
    },

    async deleteLogo() {
        return await this.deleteConfig('logo_pdf');
    },

    /* =========================================================
       SIGTAP (RPC)
       ========================================================= */

    async uploadSigtap(sigtapTabelaOrMap, onProgress = () => {}) {
        if (!this.init()) throw new Error('Supabase não configurado.');
        const items = Object.entries(sigtapTabelaOrMap || {});
        if (items.length === 0) return;
        onProgress('Enviando SIGTAP para a nuvem...');
        const dados = items.map(([codigo, val]) => {
            const descricao = typeof val === 'object' ? (val.nome || val.descricao) : val;
            const valor_unitario = typeof val === 'object' ? (val.vl_sa || 0.00) : 0.00;
            return { codigo, descricao, valor_unitario };
        });
        
        const batchSize = 500;
        for (let i = 0; i < dados.length; i += batchSize) {
            const batch = dados.slice(i, i + batchSize);
            const { error } = await this.client.from('procedimentos').upsert(batch, { onConflict: 'codigo' });
            if (error) console.error("Erro ao salvar lote SIGTAP:", error);
            onProgress(`Processando ${Math.min(i + batchSize, dados.length)} de ${dados.length}...`);
        }
        onProgress(`Sincronização concluída! ${dados.length} itens sincronizados.`);
    },

    async loadSigtap() {
        try {
            if (!this.init()) return null;
            const { data, error } = await this.client
                .from('procedimentos')
                .select('codigo, descricao, valor_unitario');
            
            if (error || !data || data.length === 0) {
                const rpcData = await this._rpc('fn_carregar_procedimentos');
                if (!rpcData || rpcData.length === 0) return null;
                const map = {};
                rpcData.forEach(p => {
                    map[p.codigo] = p.descricao;
                    if (window.SIGTAP_TABELA && window.SIGTAP_TABELA[p.codigo] && p.valor_unitario !== undefined) {
                        window.SIGTAP_TABELA[p.codigo].vl_sa = parseFloat(p.valor_unitario) || window.SIGTAP_TABELA[p.codigo].vl_sa;
                    }
                });
                return map;
            }

            const map = {};
            data.forEach(p => {
                map[p.codigo] = p.descricao;
                if (!window.SIGTAP_TABELA) window.SIGTAP_TABELA = {};
                if (!window.SIGTAP_TABELA[p.codigo]) {
                    window.SIGTAP_TABELA[p.codigo] = {
                        codigo: p.codigo,
                        nome: p.descricao,
                        vl_sa: parseFloat(p.valor_unitario) || 0,
                        vl_sh: 0,
                        vl_sp: 0,
                        financiamento: '06',
                        complexidade: '2'
                    };
                } else {
                    window.SIGTAP_TABELA[p.codigo].vl_sa = parseFloat(p.valor_unitario) || window.SIGTAP_TABELA[p.codigo].vl_sa;
                }
            });
            return map;
        } catch (e) {
            console.error("Erro ao carregar SIGTAP do Supabase:", e);
            return null;
        }
    },

    async savePortariaDb(portariaData) {
        return await this._rpc('fn_salvar_config', { p_chave: 'portaria_db_data', p_valor: JSON.stringify(portariaData) });
    },

    async loadPortariaDb() {
        try {
            const val = await this._rpc('fn_carregar_config', { p_chave: 'portaria_db_data' });
            return val ? JSON.parse(val) : null;
        } catch (e) { return null; }
    },

    /* =========================================================
       MULTI-MUNICÍPIO (RPC)
       ========================================================= */

    normalizeMunicipio(str) {
        if (!str) return '';
        return str.normalize('NFD').replace(/[\u0300-\u036f]/g, "").toUpperCase().trim();
    },

    async registrarMunicipio(nome, uf) {
        return await this._rpc('fn_registrar_municipio', {
            p_nome: this.normalizeMunicipio(nome),
            p_uf: uf.trim().toUpperCase()
        });
    },

    async listarMunicipios() {
        try { return await this._rpc('fn_listar_municipios') || []; } catch (e) { return []; }
    },

    async listarResumoBasesNuvem() {
        try {
            const data = await this._rpc('fn_listar_resumo_bases') || [];
            const mesesMap = {
                'JAN':1,'FEV':2,'MAR':3,'ABR':4,'MAI':5,'JUN':6,
                'JUL':7,'AGO':8,'SET':9,'OUT':10,'NOV':11,'DEZ':12
            };
            data.forEach(m => {
                if (m.competencias && Array.isArray(m.competencias)) {
                    m.competencias.sort((a, b) => {
                        const pc = (c) => { const [me, an] = c.split('/'); return (parseInt(an)*100)+(mesesMap[me.toUpperCase()]||0); };
                        return pc(a) - pc(b);
                    });
                }
            });
            return data;
        } catch (e) { return []; }
    },

    async saveProducaoSia(municipioId, competencia, nomeArquivo, dadosJson, importadoPor) {
        return await this._rpc('fn_salvar_producao_sia', {
            p_municipio_id: municipioId,
            p_competencia: competencia,
            p_nome_arquivo: nomeArquivo,
            p_dados_json: typeof dadosJson === 'string' ? JSON.parse(dadosJson) : dadosJson,
            p_importado_por: importadoPor
        });
    },

    async _withRetry(fn, options = {}) {
        const maxAttempts = Math.max(1, Number(options.maxAttempts || 3));
        const baseDelay = Math.max(0, Number(options.retryDelayMs ?? 600));
        let lastErr = null;
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            try {
                return await fn(attempt);
            } catch (err) {
                lastErr = err;
                if (attempt < maxAttempts) {
                    const waitMs = baseDelay * attempt;
                    if (waitMs > 0) {
                        await new Promise(resolve => setTimeout(resolve, waitMs));
                    }
                }
            }
        }
        throw lastErr;
    },

    async loadProducaoSia(municipioId, options = {}) {
        if (!this.init()) throw new Error('Supabase não configurado.');

        const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;
        const forceRefresh = options.forceRefresh === true;
        const retryOpts = {
            maxAttempts: options.maxAttempts || 3,
            retryDelayMs: options.retryDelayMs ?? 600
        };

        const cacheByComp = new Map();
        if (!forceRefresh && Array.isArray(options.cachedRows)) {
            options.cachedRows.forEach(row => {
                if (row && row.competencia && row.dados_json) {
                    cacheByComp.set(row.competencia, row);
                }
            });
        }

        // 1. Caminho otimizado: buscar metadados leves e baixar 1 competência por vez
        //    Evita agregação monolítica >35MB em uma única chamada RPC (HTTP 520/521/timeout em municípios grandes como Bacabal-MA)
        let metaRows = null;
        let restMetaErr = null;

        try {
            metaRows = await this._withRetry(async () => {
                const { data, error } = await this.client
                    .from('producao_sia')
                    .select('id, municipio_id, competencia, nome_arquivo, importado_em, importado_por')
                    .eq('municipio_id', municipioId)
                    .order('competencia', { ascending: true });
                if (error) throw new Error(error.message || 'Falha ao consultar metadados da produção SIA/SUS');
                return Array.isArray(data) ? data : [];
            }, retryOpts);
        } catch (err) {
            restMetaErr = err;
            console.warn('Consulta REST de metadados producao_sia falhou, tentando fallback RPC:', err);
        }

        if (Array.isArray(metaRows)) {
            if (metaRows.length === 0) return [];

            const results = [];
            const total = metaRows.length;

            for (let i = 0; i < total; i++) {
                const meta = metaRows[i];
                const cached = cacheByComp.get(meta.competencia);
                const cacheHit = !forceRefresh && cached &&
                    cached.id === meta.id &&
                    cached.importado_em === meta.importado_em &&
                    cached.dados_json;

                if (cacheHit) {
                    results.push(cached);
                    if (onProgress) {
                        onProgress({ loaded: i + 1, total, competencia: meta.competencia, fromCache: true });
                    }
                    continue;
                }

                const fullRow = await this._withRetry(async () => {
                    const { data, error } = await this.client
                        .from('producao_sia')
                        .select('id, municipio_id, competencia, nome_arquivo, dados_json, importado_em, importado_por')
                        .eq('id', meta.id)
                        .maybeSingle();
                    if (error) throw new Error(error.message || `Falha ao carregar competência ${meta.competencia}`);
                    if (!data) throw new Error(`Competência ${meta.competencia} retornou vazia`);
                    return data;
                }, retryOpts);

                results.push(fullRow);
                if (onProgress) {
                    onProgress({ loaded: i + 1, total, competencia: meta.competencia, fromCache: false });
                }
            }

            return results;
        }

        // 2. Fallback para RPC apenas se REST direto estiver indisponível/bloqueado
        try {
            const rpcData = await this._withRetry(
                () => this._rpc('fn_carregar_producao_sia', { p_municipio_id: municipioId }),
                retryOpts
            );
            return Array.isArray(rpcData) ? rpcData : [];
        } catch (rpcErr) {
            console.error('Erro ao carregar produção SIA/SUS (REST e RPC):', restMetaErr, rpcErr);
            throw new Error(rpcErr?.message || restMetaErr?.message || 'Falha ao carregar base de dados na nuvem');
        }
    },

    async deleteProducaoSia(municipioId, competencia) {
        return await this._rpc('fn_excluir_producao_sia', { p_municipio_id: municipioId, p_competencia: competencia });
    },

    async deleteAllProducaoSia(municipioId) {
        return await this._rpc('fn_excluir_todas_producao_sia', { p_municipio_id: municipioId });
    },

    async saveLogoPorMunicipio(municipioId, base64) {
        return await this._rpc('fn_salvar_logo_municipio', { p_municipio_id: municipioId, p_base64: base64 });
    },

    async loadLogoPorMunicipio(municipioId) {
        try {
            const res = await this._rpc('fn_carregar_logo_municipio', { p_municipio_id: municipioId });
            if (res && res.logo_base64 && !this.isValidLogoDataUrl(res.logo_base64)) {
                return null;
            }
            return res;
        } catch (e) { return null; }
    },

    async loadLogoHistoryPorMunicipio(municipioId) {
        try { return await this._rpc('fn_carregar_historico_logos', { p_municipio_id: municipioId }) || []; } catch (e) { return []; }
    },

    async deleteLogoPorMunicipio(logoId) {
        return await this._rpc('fn_excluir_logo_municipio', { p_logo_id: logoId });
    },

    async clearLogoPorMunicipio(municipioId) {
        return await this._rpc('fn_limpar_logo_municipio', { p_municipio_id: municipioId });
    },

    /* =========================================================
       ARQUIVOS APAC & OCI (RSINTESE APAC — COMPARTILHADO)
       ========================================================= */

    isMissingApacOciMigrationError(error) {
        const msg = String(error?.message || error?.details || error?.hint || '').toLowerCase();
        const code = String(error?.code || '');
        return code === 'PGRST202' || code === '42883' || msg.includes('fn_listar_arquivos_apac_oci') || msg.includes('arquivos_apac_oci');
    },

    async saveApacOciFile(payload, user = null) {
        const meta = payload?.meta || {};
        const res = payload?.resumo || {};
        const u = user || {};
        const username = u.username || payload?.importadoPorUsername || '';
        const nomeUsuario = u.name || payload?.importadoPorNome || username;

        return await this._rpc('fn_salvar_arquivo_apac_oci', {
            p_fingerprint: String(payload.fingerprint || meta.fingerprint || ''),
            p_nome_arquivo: String(meta.fileName || payload.nomeArquivo || 'RSINTESE_APAC.OUT'),
            p_tamanho_bytes: Number(payload.tamanhoBytes ?? meta.tamanhoBytes ?? 0),
            p_municipio_nome: String(meta.municipio || ''),
            p_uf: String(meta.uf || ''),
            p_cnes_principal: String(meta.cnesPrincipal || (meta.estabelecimentos?.[0]?.cnes) || ''),
            p_estabelecimentos: Array.isArray(meta.estabelecimentos) ? meta.estabelecimentos : [],
            p_competencia: String(meta.competencia || ''),
            p_competencia_iso: String(meta.competenciaIso || ''),
            p_bdsia: String(meta.bdsia || ''),
            p_data_geracao: String(meta.dataGeracao || ''),
            p_hora_geracao: String(meta.horaGeracao || ''),
            p_total_paginas: Number(meta.totalPaginas ?? 0),
            p_total_continuacoes: Number(meta.totalContinuacoes ?? 0),
            p_total_apacs: Number(res.totalApacs ?? 0),
            p_total_procedimentos: Number(res.totalProcedimentos ?? 0),
            p_val_aprovado: Number(res.valAprovado ?? 0),
            p_val_glosado: Number(res.valGlosado ?? 0),
            p_integridade_falhas: Number(res.integridadeFalhas ?? 0),
            p_conteudo_base64: String(payload.conteudoBase64 || ''),
            p_username: String(username),
            p_nome_usuario: String(nomeUsuario)
        });
    },

    async listApacOciFiles(username = null) {
        const res = await this._rpc('fn_listar_arquivos_apac_oci', {
            p_username: username ? String(username) : null
        });
        return Array.isArray(res) ? res : [];
    },

    async downloadApacOciFile(cloudId, username, mode = 'download') {
        return await this._rpc('fn_baixar_arquivo_apac_oci', {
            p_id: cloudId,
            p_username: String(username || ''),
            p_modo: mode === 'view' ? 'view' : 'download'
        });
    },

    async deleteApacOciFile(cloudId, username) {
        return await this._rpc('fn_excluir_arquivo_apac_oci', {
            p_id: cloudId,
            p_username: String(username || '')
        });
    }
};

window.SupabaseService = SupabaseService;
