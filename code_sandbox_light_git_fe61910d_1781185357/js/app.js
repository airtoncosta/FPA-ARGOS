/**
 * ARGOS — app.js v4.0
 * Lógica principal da aplicação — SIA/SUS Multi-Município
 */

/* =========================================================
   INICIALIZAÇÃO E CONTROLE DE SESSÃO AUTENTICADA
   ========================================================= */
let _argosBootstrapPromise = null;
let _argosBootstrappedUserKey = null;

function getAuthenticatedUserSession() {
    if (window.LoginModule && typeof window.LoginModule.getAuthenticatedUser === 'function') {
        return window.LoginModule.getAuthenticatedUser();
    }
    try {
        const raw = sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user');
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && typeof parsed.username === 'string' && parsed.username.trim().length > 0) {
            return parsed;
        }
    } catch (e) {}
    return null;
}

function isUserSessionActive() {
    return !!(getAuthenticatedUserSession() && document.body && document.body.classList.contains('logged-in'));
}

window.resetArgosBootstrapState = function () {
    _argosBootstrapPromise = null;
    _argosBootstrappedUserKey = null;
};

async function bootstrapArgosAuthenticatedSession(explicitUser = null) {
    const userSession = explicitUser || getAuthenticatedUserSession();
    if (!userSession || !document.body || !document.body.classList.contains('logged-in')) {
        hideLoading();
        return false;
    }

    const sessionKey = String(userSession.username || '').trim().toLowerCase();
    if (_argosBootstrapPromise && _argosBootstrappedUserKey === sessionKey) {
        return _argosBootstrapPromise;
    }

    _argosBootstrappedUserKey = sessionKey;
    _argosBootstrapPromise = (async () => {
        // Inicializar módulos protegidos somente após autenticação confirmada
        if (window.BpaModule && typeof window.BpaModule.init === 'function') {
            window.BpaModule.init();
        }
        if (window.ComparativosModule && typeof window.ComparativosModule.init === 'function') {
            window.ComparativosModule.init();
        }
        if (window.ExploradorModule && typeof window.ExploradorModule.init === 'function') {
            window.ExploradorModule.init();
        }
        if (window.UsersModule && typeof window.UsersModule.loadUsers === 'function') {
            window.UsersModule.loadUsers().catch(err => console.error('Erro ao carregar usuários:', err));
        }
        if (window.ProducaoProfissionalModule && !window.ProducaoProfissionalModule.initialized && typeof window.ProducaoProfissionalModule.init === 'function') {
            window.ProducaoProfissionalModule.init().catch(err => console.warn('Falha ao iniciar Produção Profissional:', err));
        }

        // Carregar dados do banco de dados ou fallback para empty/demo
        try {
            const savedSigtap = await AppDB.getItem('SIGTAP_DB');
            if (savedSigtap) {
                window.SIGTAP = { ...(window.SIGTAP || {}), ...savedSigtap };
            }

            // Se conectado ao Supabase, tenta sincronizar SIGTAP e Logo antes de carregar o faturamento local
            if (SupabaseConfig.isConnected()) {
                try {
                    showToast('🔄 Sincronizando dados do Supabase...', 'info');
                    
                    // 1. Carregar Logo do Supabase
                    const cloudLogo = await SupabaseService.loadLogo();
                    if (cloudLogo) {
                        localStorage.setItem('argos_custom_logo', cloudLogo);
                        updateLogoPreview();
                    }

                    // Carregar Histórico de Logos do Supabase
                    const cloudHistory = await SupabaseService.loadLogoHistory();
                    if (cloudHistory && Array.isArray(cloudHistory) && cloudHistory.length > 0) {
                        let localHistory = await AppDB.getItem('logos_history') || [];
                        let merged = [...new Set([...cloudHistory, ...localHistory])].slice(0, 10);
                        await AppDB.setItem('logos_history', merged);
                        renderLogoHistory();
                    }

                    // 2. Carregar SIGTAP do Supabase
                    const cloudSigtap = await SupabaseService.loadSigtap();
                    if (cloudSigtap && Object.keys(cloudSigtap).length > 0) {
                        window.SIGTAP = { ...(window.SIGTAP || {}), ...cloudSigtap };
                        await AppDB.setItem('SIGTAP_DB', window.SIGTAP);
                        
                        const sigtapMeta = await AppDB.getItem('sigtap_meta') || { fileName: 'Nuvem Supabase', importDate: 'Sincronizado' };
                        await AppDB.setItem('sigtap_meta', sigtapMeta);
                    }

                    // 3. Carregar Portaria do Supabase
                    try {
                        const cloudPortaria = await SupabaseService.loadPortariaDb();
                        if (cloudPortaria && Object.keys(cloudPortaria).length > 0) {
                            const localPortaria = await AppDB.getItem('PORTARIA_DB') || {};
                            const mergedPortaria = { ...localPortaria, ...cloudPortaria };
                            await AppDB.setItem('PORTARIA_DB', mergedPortaria);
                        }
                    } catch (portariaCloudErr) {
                        console.error("Erro ao carregar portaria do Supabase na inicialização:", portariaCloudErr);
                    }

                    // Indica que o Supabase está conectado e ativo mudando a aparência do botão
                    const btnCloud = document.getElementById('btnConfigSupabase');
                    if (btnCloud) {
                        btnCloud.style.backgroundColor = 'rgba(16, 185, 129, 0.16)';
                        btnCloud.style.borderColor = 'rgba(52, 211, 153, 0.45)';
                    }
                } catch (cloudErr) {
                    console.error("Erro de sincronização inicial com Supabase:", cloudErr);
                    showToast('⚠️ Erro ao sincronizar dados da nuvem. Usando local...', 'warn');
                }
            }

            // Configurar aba de importação de portaria (visível para ADM ou Superintendente com perm_importar)
            const tabImportPortaria = document.getElementById('tabImportPortaria');
            if (tabImportPortaria) {
                if (userSession && (userSession.role === 'ADM' || (userSession.role === 'SUPERINTENDENTE' && userSession.perm_importar))) {
                    tabImportPortaria.classList.remove('hidden');
                } else {
                    tabImportPortaria.classList.add('hidden');
                }
            }

            // Inicializar UI multi-município (v4.0)
            if (window.MunicipioContext) {
                await MunicipioContext.initUI();
            }

            // CARREGAR DADOS: tentar município ativo do Supabase, senão fallback local
            let dadosCarregados = false;
            const uRole = (userSession && userSession.role ? userSession.role : '').toUpperCase().trim();
            const uName = (userSession && userSession.username ? userSession.username : '').toLowerCase().trim();
            const isAdmOrFrancileide = uRole === 'ADM' || uName === 'airton' || uName === 'francileide';

            const municipioAtivo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
            let autoLoadId = municipioAtivo ? municipioAtivo.id : null;

            // Para usuários não-isentos (todos exceto ADM e Francileide), auto-carregar sempre Bacabal-MA
            if (!isAdmOrFrancileide && userSession) {
                if (SupabaseConfig.isConnected()) {
                    try {
                        const bases = await SupabaseService.listarResumoBasesNuvem();
                        const bacabal = bases && bases.find(b => 
                            (b.nome && b.nome.toUpperCase().includes('BACABAL')) &&
                            (!b.uf || b.uf.toUpperCase() === 'MA')
                        );
                        if (bacabal) {
                            autoLoadId = bacabal.id;
                        } else {
                            autoLoadId = await SupabaseService.registrarMunicipio('Bacabal', 'MA');
                        }
                    } catch(e) {
                        console.error('Erro ao obter id do município Bacabal:', e);
                    }
                }
            } else if (!autoLoadId && userSession && userSession.role === 'GERENTE' && userSession.municipio_vinculado && SupabaseConfig.isConnected()) {
                 const parts = userSession.municipio_vinculado.split('-');
                 const nomeMun = parts[0].trim();
                 const ufMun = parts.length > 1 ? parts[1].trim() : '';
                 try {
                     autoLoadId = await SupabaseService.registrarMunicipio(nomeMun, ufMun);
                 } catch(e) {
                     console.error('Erro ao obter id do municipio vinculado', e);
                 }
            }

            if (autoLoadId && SupabaseConfig.isConnected()) {
                // Tentar carregar do município ativo previamente salvo ou de Bacabal
                try {
                    dadosCarregados = await MunicipioContext.carregarMunicipio(autoLoadId);
                } catch (ctxErr) {
                    console.error('Erro ao carregar município ativo do Supabase:', ctxErr);
                }
            }

            if (!dadosCarregados) {
                // Fallback: Carregar do IndexedDB local
                const savedDatasets = await AppDB.getItem('datasets');
                if (savedDatasets && savedDatasets.length > 0) {
                    window.datasets = savedDatasets;
                    if (typeof Parser !== 'undefined' && typeof Parser.repairDatasets === 'function') {
                        const repaired = Parser.repairDatasets(window.datasets);
                        if (repaired) {
                            await AppDB.setItem('datasets', window.datasets);
                        }
                    }
                    window.datasets.forEach(ds => {
                        if (ds && ds.procedimentos) enrichProcedimentosWithSigtap(ds.procedimentos);
                    });
                    const agg = buildAggregatedData(window.datasets);
                    await PortariaModule.loadPortariaForMunicipio(agg.municipio, agg.uf);
                    loadData(agg);
                    showToast(`✅ ${window.datasets.length} competência(s) carregada(s) do banco local!`, 'success');
                } else {
                    window.datasets = [];
                    loadData(getEmptyData());

                    const isVisitor = userSession && userSession.role === 'VISITANTE';
                    const hasVinculado = userSession && userSession.municipio_vinculado;
                    if (!isVisitor && !hasVinculado) {
                        showModal('modalImportar');
                        showToast('💡 Nenhum dado salvo. Importe um arquivo ou carregue os dados de demonstração.', 'info');
                    } else {
                        showToast('💡 Nenhum dado de faturamento foi encontrado no banco de dados local.', 'info');
                    }
                }
            }

            await renderArquivosManager();
            
            // Inicializar o estado visual correto da aba ativa
            navigateTo('teto-mac');
            return true;
        } catch(e) {
            console.error("Exceção na inicialização:", e);
            showToast('ℹ️ Verificação de cache local concluída.', 'info');
            return false;
        }
    })();

    return _argosBootstrapPromise;
}

window.bootstrapArgosAuthenticatedSession = bootstrapArgosAuthenticatedSession;

document.addEventListener('DOMContentLoaded', async () => {
    bindNavigation();
    bindFilters();
    bindImport();
    bindImportPortaria();
    bindArgosIA();
    bindModals();
    bindLimparDados();
    bindLogoUpload();
    bindReports();
    bindSupabase(); // Inicializa o controle do modal e ações do Supabase
    bindHeaderCompetenciaPopover();

    // Bloqueio estrito pré-login: não carregar dados nem exibir overlays antes da autenticação
    const userSession = getAuthenticatedUserSession();
    if (!userSession) {
        hideLoading();
        window.datasets = [];
        try { localStorage.removeItem('argos_municipio_ativo'); } catch (e) {}
        return;
    }

    if (document.body && !document.body.classList.contains('logged-in')) {
        document.body.classList.add('logged-in');
    }
    await bootstrapArgosAuthenticatedSession(userSession);
});

function bindLimparDados() {
    document.getElementById('btnLimparDados')?.addEventListener('click', async () => {
        if (confirm('Tem certeza que deseja apagar todos os dados de faturamento do banco local? Essa ação não pode ser desfeita.')) {
            // Limpar cache do município ativo (v4.0)
            const municipioAtivo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
            if (municipioAtivo && municipioAtivo.id) {
                await AppDB.removeItem('datasets_' + municipioAtivo.id);
            }
            await AppDB.removeItem('datasets');
            window.datasets = [];
            APP_STATE.data = null;
            APP_STATE.filteredData = null;
            
            try {
                await AppDB.setItem('imported_files', []);
                await renderArquivosManager();
            } catch (err) {
                console.error("Erro ao limpar histórico:", err);
            }
            
            loadData(getEmptyData());

            // MENSAGEM CORPORATIVA E PROFISSIONAL
            const overlay = document.createElement('div');
            overlay.className = 'premium-success-overlay';
            overlay.innerHTML = `
                <div class="corporate-success-card">
                    <div class="corporate-success-header">
                        <i class="fas fa-check-circle corporate-success-icon"></i>
                        <h3 class="corporate-success-title">Limpeza de Dados Concluída</h3>
                    </div>
                    <div class="corporate-success-body">
                        <p class="corporate-success-text">
                            O cache local de faturamento foi apagado com sucesso. Os registros antigos foram removidos do ambiente para garantir a integridade das novas análises.
                        </p>
                        <div class="corporate-success-step">
                            <i class="fas fa-info-circle"></i>
                            <span><strong>Próximo passo:</strong> Selecione um município a partir dos arquivos importados para carregar uma nova base de dados.</span>
                        </div>
                    </div>
                    <div class="corporate-success-footer">
                        <button id="btnPremiumContinue" class="btn-corporate-continue">
                            Avançar para Seleção <i class="fas fa-arrow-right"></i>
                        </button>
                    </div>
                </div>
                <style>
                    .premium-success-overlay {
                        position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
                        background: rgba(15, 23, 42, 0.65); backdrop-filter: blur(4px);
                        display: flex; align-items: center; justify-content: center; z-index: 999999;
                        animation: fadeInOverlay 0.3s ease forwards;
                    }
                    .corporate-success-card {
                        background: #ffffff;
                        border-radius: 10px;
                        width: 100%; max-width: 460px;
                        box-shadow: 0 20px 40px -10px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.05);
                        overflow: hidden;
                        font-family: 'Inter', sans-serif;
                        animation: slideUpCard 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards;
                    }
                    .corporate-success-header {
                        background: #f8fafc;
                        padding: 22px 24px 18px;
                        border-bottom: 1px solid #e2e8f0;
                        display: flex; align-items: center; gap: 12px;
                    }
                    .corporate-success-icon {
                        font-size: 26px; color: #10b981;
                    }
                    .corporate-success-title {
                        color: #0f172a; font-size: 1.2rem; font-weight: 700; margin: 0;
                        letter-spacing: -0.3px;
                    }
                    .corporate-success-body {
                        padding: 24px;
                    }
                    .corporate-success-text {
                        color: #475569; font-size: 0.95rem; line-height: 1.55; margin: 0 0 20px 0;
                    }
                    .corporate-success-step {
                        background: #f0f9ff; border: 1px solid #bae6fd; border-left: 3px solid #0ea5e9;
                        padding: 14px 16px; border-radius: 6px;
                        display: flex; align-items: flex-start; gap: 12px;
                        color: #0369a1; font-size: 0.9rem; line-height: 1.5;
                    }
                    .corporate-success-step i { margin-top: 3px; font-size: 1.1rem; }
                    .corporate-success-footer {
                        padding: 16px 24px; background: #f8fafc; border-top: 1px solid #e2e8f0;
                        display: flex; justify-content: flex-end;
                    }
                    .btn-corporate-continue {
                        background: #0A4B8C; color: white; border: none;
                        padding: 10px 22px; border-radius: 6px; font-size: 0.95rem; font-weight: 600;
                        cursor: pointer; transition: all 0.2s;
                        display: flex; align-items: center; gap: 8px;
                    }
                    .btn-corporate-continue:hover {
                        background: #083c70; transform: translateY(-1px); box-shadow: 0 4px 8px -1px rgba(10, 75, 140, 0.25);
                    }
                    @keyframes fadeInOverlay { from { opacity: 0; } to { opacity: 1; } }
                    @keyframes slideUpCard { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
                </style>
            `;
            document.body.appendChild(overlay);

            document.getElementById('btnPremiumContinue').addEventListener('click', () => {
                overlay.style.animation = 'fadeInOverlay 0.3s ease reverse forwards';
                setTimeout(() => {
                    overlay.remove();
                    showModal('modalImportar');
                }, 300);
            });
        }
    });
}

async function renderLogoHistory() {
    const list = document.getElementById('logoHistoryList');
    const container = document.getElementById('logoHistoryContainer');
    const titleEl = document.getElementById('logoHistoryTitle');
    if (!list || !container) return;

    try {
        // Verifica perfil do usuário logado
        const userStr = sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user');
        let isGerenteRestrito = false;
        if (userStr) {
            try {
                const currentUser = JSON.parse(userStr);
                if (currentUser.role === 'GERENTE' && !currentUser.acesso_multi_municipio && currentUser.municipio_vinculado) {
                    isGerenteRestrito = true;
                }
            } catch (e) {}
        }

        if (isGerenteRestrito) {
            container.style.display = 'none';
            return;
        }

        const isImgUrl = (s) => typeof s === 'string' && /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(s.trim());
        const ativo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
        const activeLogo = localStorage.getItem('argos_custom_logo');
        if (titleEl) {
            titleEl.textContent = (ativo && ativo.nome) ? `Histórico — ${ativo.nome}` : 'Histórico do Município';
        }

        // Buscar histórico específico do município na nuvem (deduplicado)
        let entries = [];
        let fromCloudMunicipio = false;
        if (SupabaseConfig.isConnected() && ativo && ativo.id && ativo.id !== 'local') {
            try {
                const cloudRows = await SupabaseService.loadLogoHistoryPorMunicipio(ativo.id);
                if (Array.isArray(cloudRows) && cloudRows.length > 0) {
                    const seen = new Set();
                    for (const row of cloudRows) {
                        if (row && isImgUrl(row.logo_base64) && !seen.has(row.logo_base64)) {
                            seen.add(row.logo_base64);
                            entries.push({ id: row.id || null, base64: row.logo_base64, source: 'cloud_mun' });
                        }
                    }
                    fromCloudMunicipio = entries.length > 0;
                }
            } catch (e) {}
        }

        // Fallback para histórico local caso não haja histórico próprio na nuvem ainda
        if (!fromCloudMunicipio) {
            const localHist = (await AppDB.getItem('logos_history') || []).filter(isImgUrl);
            const seen = new Set();
            if (isImgUrl(activeLogo)) {
                seen.add(activeLogo);
                entries.push({ id: null, base64: activeLogo, source: 'local' });
            }
            for (const b64 of localHist) {
                if (!seen.has(b64)) {
                    seen.add(b64);
                    entries.push({ id: null, base64: b64, source: 'local' });
                }
            }
        } else if (isImgUrl(activeLogo) && !entries.some(e => e.base64 === activeLogo)) {
            entries.unshift({ id: null, base64: activeLogo, source: 'cloud_mun' });
        }

        entries = entries.slice(0, 8);
        if (entries.length === 0) {
            container.style.display = 'none';
            return;
        }

        container.style.display = 'block';
        list.innerHTML = '';

        entries.forEach(entry => {
            const base64 = entry.base64;
            const wrapper = document.createElement('div');
            wrapper.className = 'logo-history-item-wrapper';

            const img = document.createElement('img');
            img.src = base64;
            img.className = 'logo-history-item';
            if (activeLogo === base64) img.classList.add('active');
            img.onerror = () => {
                const fallback = document.createElement('div');
                fallback.className = 'logo-history-fallback' + (activeLogo === base64 ? ' active' : '');
                fallback.title = 'Logomarca salva';
                fallback.innerHTML = '<i class="fas fa-image"></i>';
                fallback.addEventListener('click', () => img.click());
                img.replaceWith(fallback);
            };

            const btnDelete = document.createElement('div');
            btnDelete.className = 'logo-history-delete';
            btnDelete.innerHTML = '<i class="fas fa-times"></i>';

            btnDelete.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (!confirm('Tem certeza que deseja remover esta logomarca do histórico?')) return;

                if (entry.id && SupabaseConfig.isConnected()) {
                    try {
                        await SupabaseService.deleteLogoPorMunicipio(entry.id);
                    } catch (err) {
                        console.error('Erro ao excluir logo do município na nuvem:', err);
                    }
                }
                const localHist = (await AppDB.getItem('logos_history') || []).filter(h => h !== base64);
                await AppDB.setItem('logos_history', localHist);
                if (SupabaseConfig.isConnected() && !entry.id) {
                    try { await SupabaseService.saveLogoHistory(localHist); } catch (err) {}
                }
                renderLogoHistory();
            });

            img.addEventListener('click', async () => {
                localStorage.setItem('argos_custom_logo', base64);
                updateLogoPreview();
                renderLogoHistory();

                if (SupabaseConfig.isConnected()) {
                    showLoading('Ativando logomarca na nuvem...');
                    try {
                        const ativoAtual = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
                        if (ativoAtual && ativoAtual.id && ativoAtual.id !== 'local') {
                            await SupabaseService.saveLogoPorMunicipio(ativoAtual.id, base64);
                        } else {
                            await SupabaseService.saveLogo(base64);
                        }
                        const user = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || '{}');
                        if (user.username) {
                            await SupabaseService.logAction(user.username, 'ARQUIVOS', 'MUDANCA_LOGO', 'Logomarca do PDF alterada pelo histórico.');
                        }
                        hideLoading();
                        showToast('✅ Logomarca ativada para este município!', 'success');
                    } catch (err) {
                        console.error("Erro ao salvar logo no Supabase:", err);
                        hideLoading();
                        showToast('⚠️ Logo ativada LOCALMENTE, erro ao enviar para nuvem.', 'warn');
                    }
                } else {
                    showToast('✅ Logomarca ativada com sucesso LOCALMENTE!', 'success');
                }
            });

            wrapper.appendChild(img);
            wrapper.appendChild(btnDelete);
            list.appendChild(wrapper);
        });
    } catch (e) {
        console.error("Erro ao carregar histórico de logos", e);
        container.style.display = 'none';
    }
}

function updateLogoPreview() {
    const customLogo = localStorage.getItem('argos_custom_logo');
    const previewBox = document.getElementById('logoPreviewBox');
    const placeholder = document.getElementById('logoPreviewPlaceholder');
    const previewImg = document.getElementById('logoPreviewImage');
    const simImg = document.getElementById('logoPdfSimImg');
    const simFallback = document.getElementById('logoPdfSimFallback');
    const simTitle = document.getElementById('logoPdfSimTitle');

    const ativo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
    const munNome = (ativo && ativo.nome) || (window.datasets && window.datasets[0]?.municipio) || '';
    const munUf = (ativo && ativo.uf) || (window.datasets && window.datasets[0]?.uf) || '';
    if (simTitle) {
        simTitle.textContent = munNome
            ? `PREFEITURA DE ${String(munNome).toUpperCase()}${munUf ? ' — ' + String(munUf).toUpperCase() : ''}`
            : 'PREFEITURA MUNICIPAL';
    }

    if (previewBox && placeholder && previewImg) {
        if (customLogo) {
            previewImg.src = customLogo;
            previewImg.classList.remove('hidden');
            placeholder.classList.add('hidden');
        } else {
            previewImg.src = '';
            previewImg.classList.add('hidden');
            placeholder.classList.remove('hidden');
        }
    }

    if (simImg && simFallback) {
        if (customLogo) {
            simImg.src = customLogo;
            simImg.classList.remove('hidden');
            simFallback.classList.add('hidden');
        } else {
            simImg.src = '';
            simImg.classList.add('hidden');
            simFallback.classList.remove('hidden');
        }
    }
}

function bindLogoUpload() {
    const btnUpload = document.getElementById('btnUploadLogo');
    const btnExcluir = document.getElementById('btnExcluirLogo');
    const input = document.getElementById('fileLogoInput');
    if (!input) return;

    updateLogoPreview();
    renderLogoHistory();

    // v4.0: Abrir modal de seleção UF/Município antes do upload
    btnUpload?.addEventListener('click', () => {
        if (SupabaseConfig.isConnected() && window.MunicipioContext) {
            const userSession = MunicipioContext.getUserSession();
            const isGerenteRestrito = userSession && userSession.role === 'GERENTE' && !userSession.acesso_multi_municipio && userSession.municipio_vinculado;
            
            if (isGerenteRestrito) {
                // Usuário restrito: Pula o modal e vai direto para o upload usando o município vinculado
                const parts = userSession.municipio_vinculado.split('-');
                window._logoMunicipioSelecionado = { 
                    municipio: parts[0].trim(),
                    uf: parts.length > 1 ? parts[1].trim() : ''
                };
                input.click();
            } else {
                if (typeof MunicipioContext.syncLogoMunicipioModal === 'function') {
                    MunicipioContext.syncLogoMunicipioModal();
                }
                showModal('modalSelecionarMunicipioLogo');
            }
        } else {
            // Sem Supabase: comportamento legado
            input.click();
        }
    });


    btnExcluir?.addEventListener('click', async () => {
        if (confirm('Tem certeza que deseja excluir a logomarca do PDF?')) {
            localStorage.removeItem('argos_custom_logo');
            updateLogoPreview();
            renderLogoHistory();

            if (SupabaseConfig.isConnected()) {
                try {
                    const ativo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
                    if (ativo && ativo.id) {
                        await SupabaseService.clearLogoPorMunicipio(ativo.id);
                    } else {
                        await SupabaseService.deleteLogo();
                    }
                    const user = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || '{}');
                    if (user.username) {
                        await SupabaseService.logAction(user.username, 'ARQUIVOS', 'EXCLUSAO_LOGO', 'Logomarca do PDF excluída.');
                    }
                } catch (err) {
                    console.error("Erro ao excluir logo no Supabase:", err);
                }
            }

            showToast('✅ Logomarca removida com sucesso!', 'success');
        }
    });

    input.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const isImageFile = (file.type && file.type.startsWith('image/')) || /\.(png|jpe?g|webp|gif)$/i.test(file.name || '');
        if (!isImageFile) {
            showToast('⚠️ Selecione um arquivo de imagem válido (PNG ou JPG).', 'warn');
            input.value = '';
            return;
        }

        const reader = new FileReader();
        reader.onload = async (event) => {
            try {
                const base64 = event.target.result;
                if (typeof base64 !== 'string' || !/^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/i.test(base64.trim())) {
                    showToast('⚠️ O arquivo selecionado não é uma imagem válida.', 'warn');
                    return;
                }

                // Add to history
                let history = (await AppDB.getItem('logos_history') || [])
                    .filter(h => typeof h === 'string' && /^data:image\//i.test(h));
                history = history.filter(h => h !== base64);
                history.unshift(base64);
                if (history.length > 10) history.pop();
                await AppDB.setItem('logos_history', history);

                const ativo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
                const logoMunicipio = window._logoMunicipioSelecionado;
                let appliedToActive = !ativo || !ativo.id;

                if (logoMunicipio && logoMunicipio.municipio && ativo && ativo.nome) {
                    const normAtivo = typeof SupabaseService !== 'undefined'
                        ? SupabaseService.normalizeMunicipio(ativo.nome)
                        : ativo.nome.toUpperCase().trim();
                    const normTarget = typeof SupabaseService !== 'undefined'
                        ? SupabaseService.normalizeMunicipio(logoMunicipio.municipio)
                        : logoMunicipio.municipio.toUpperCase().trim();
                    if (normAtivo === normTarget && (!ativo.uf || !logoMunicipio.uf || ativo.uf.toUpperCase() === logoMunicipio.uf.toUpperCase())) {
                        appliedToActive = true;
                    }
                } else if (!logoMunicipio) {
                    appliedToActive = true;
                }

                if (appliedToActive) {
                    localStorage.setItem('argos_custom_logo', base64);
                    updateLogoPreview();
                }
                renderLogoHistory();

                // v4.0: Salvar logo vinculada ao município selecionado
                if (SupabaseConfig.isConnected()) {
                    showLoading('Salvando logomarca na nuvem...');
                    try {
                        if (logoMunicipio && logoMunicipio.uf && logoMunicipio.municipio) {
                            const municipioId = await MunicipioContext.registrarOuObterMunicipio(logoMunicipio.municipio, logoMunicipio.uf);
                            if (municipioId) {
                                await SupabaseService.saveLogoPorMunicipio(municipioId, base64);
                                if (ativo && ativo.id === municipioId) {
                                    localStorage.setItem('argos_custom_logo', base64);
                                    updateLogoPreview();
                                }
                            }
                            window._logoMunicipioSelecionado = null;
                        } else if (ativo && ativo.id && ativo.id !== 'local') {
                            await SupabaseService.saveLogoPorMunicipio(ativo.id, base64);
                        } else {
                            // Fallback: salvar na tabela global (comportamento legado)
                            await SupabaseService.saveLogo(base64);
                        }
                        await SupabaseService.saveLogoHistory(history);
                        const user = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || '{}');
                        if (user.username) {
                            const desc = logoMunicipio ? `Logo vinculada a ${logoMunicipio.municipio}-${logoMunicipio.uf}` : 'Nova logomarca enviada.';
                            await SupabaseService.logAction(user.username, 'ARQUIVOS', 'UPLOAD_LOGO', desc);
                        }
                        hideLoading();
                        const destinoTxt = logoMunicipio ? ` para ${logoMunicipio.municipio}-${logoMunicipio.uf}` : '';
                        showToast(`✅ Logomarca salva com sucesso na Nuvem${destinoTxt}!`, 'success');
                    } catch (err) {
                        console.error("Erro ao salvar logo no Supabase:", err);
                        hideLoading();
                        showToast('⚠️ Logo salva LOCALMENTE, erro ao enviar para nuvem.', 'warn');
                    }
                } else {
                    showToast('✅ Logomarca salva com sucesso LOCALMENTE!', 'success');
                }
            } catch(err) {
                console.error(err);
                showToast('❌ Erro: Imagem muito grande para salvar no navegador.', 'error');
            } finally {
                input.value = '';
            }
        };
        reader.readAsDataURL(file);
    });
}

/* =========================================================
   NAVEGAÇÃO ENTRE SEÇÕES
   ========================================================= */
function bindNavigation() {
    document.querySelectorAll('.nav-item[data-section]').forEach(item => {
        item.addEventListener('click', () => {
            const section = item.dataset.section;
            navigateTo(section);
        });
    });
}

function navigateTo(section) {
    if (!section) return;
    if (section === 'eficiencia') section = 'unidades';
    // Atualizar nav
    document.querySelectorAll('.nav-item[data-section]').forEach(i => i.classList.remove('active'));
    const navItem = document.querySelector(`.nav-item[data-section="${section}"]`);
    if (navItem) navItem.classList.add('active');

    // Atualizar seções
    document.querySelectorAll('.content-section').forEach(s => s.classList.remove('active'));
    const sectionEl = document.getElementById(`section-${section}`);
    if (sectionEl) sectionEl.classList.add('active');

    APP_STATE.activeSection = section;

    // Ocultar ou Mostrar a barra de filtros dependendo da seção
    const filterBar = document.getElementById('filter-bar');
    if (filterBar) {
        if (section === 'minha-conta' || section === 'usuarios' || section === 'relatorios' || section === 'arquivos' || section === 'sigtap' || section === 'producoes-bpa' || section === 'editor-bpa' || section === 'apac-oci' || section === 'conciliacao-fns' || section === 'cnes' || section === 'producao-profissional-cns' || section === 'download-sistema' || section === 'radar-blog' || section === 'comparativos' || section === 'explorador') {
            filterBar.style.display = 'none';
        } else {
            filterBar.style.display = 'flex';
        }
        
        // Ativar o modo sticky (deslizante) apenas no módulo Produção Ambulatorial
        if (section === 'producao-ambulatorial') {
            filterBar.classList.add('is-sticky');
        } else {
            filterBar.classList.remove('is-sticky');
        }
    }

    if (section === 'producoes-bpa' && window.BpaModule && typeof window.BpaModule.loadProducoes === 'function') {
        window.BpaModule.loadProducoes();
    }

    if (section === 'editor-bpa' && window.BpaEditorModule && typeof window.BpaEditorModule.init === 'function') {
        window.BpaEditorModule.init();
    }

    if (section === 'apac-oci' && window.ApacOciModule && typeof window.ApacOciModule.init === 'function') {
        setTimeout(() => window.ApacOciModule.init(), 50);
    }

    if (section === 'cnes' && window.CnesModule && typeof window.CnesModule.init === 'function') {
        setTimeout(() => window.CnesModule.init(), 50);
    }

    if (section === 'conciliacao-fns' && window.FnsModule && typeof window.FnsModule.init === 'function') {
        setTimeout(() => window.FnsModule.init(), 50);
    }

    if (section === 'producao-profissional-cns' && window.ProducaoProfissionalModule && typeof window.ProducaoProfissionalModule.init === 'function') {
        setTimeout(() => window.ProducaoProfissionalModule.init(), 50);
    }

    if (section === 'download-sistema' && window.DownloadSistemaModule && typeof window.DownloadSistemaModule.init === 'function') {
        setTimeout(() => window.DownloadSistemaModule.init(), 50);
    }

    if (section === 'radar-blog' && window.RadarBlogModule && typeof window.RadarBlogModule.init === 'function') {
        setTimeout(() => window.RadarBlogModule.init(), 50);
    }

    if (section === 'comparativos' && window.ComparativosModule && typeof window.ComparativosModule.init === 'function') {
        window.ComparativosModule.init();
    }

    if (section === 'explorador' && window.ExploradorModule) {
        if (typeof window.ExploradorModule.init === 'function') window.ExploradorModule.init();
        if (APP_STATE.data && typeof window.ExploradorModule.refreshBase === 'function') {
            window.ExploradorModule.refreshBase(APP_STATE.data, { silentRender: true });
        }
        if (typeof window.ExploradorModule.render === 'function') window.ExploradorModule.render();
    }

    // Re-renderizar gráficos se necessário
    if (APP_STATE.data) {
        const d = getFilteredData();
        if (section === 'unidades') {
            setTimeout(() => {
                ChartModule.renderEficienciaBar(d);
                ChartModule.renderStatusDist(d);
            }, 50);
        }
        if (section === 'regulacao') {
            setTimeout(() => ChartModule.renderRegulacao(d), 50);
        }
        if (section === 'cbo') {
            setTimeout(() => ChartModule.renderCbo(d), 50);
        }
        if (section === 'arquivos') {
            setTimeout(() => renderArquivosManager(), 50);
        }
        if (section === 'comparativos' && window.ComparativosModule) {
            setTimeout(() => {
                if (typeof window.ComparativosModule.init === 'function') window.ComparativosModule.init();
                if (typeof window.ComparativosModule.render === 'function') window.ComparativosModule.render(d);
            }, 50);
        }
    }
}

/* =========================================================
   CARREGAMENTO DE DADOS
   ========================================================= */
function getEmptyData() {
    return {
        unidades: [],
        faturamentoMensal: [],
        procedimentos: [],
        cbos: [],
        glosasDetalhadas: [],
        resumo: { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0, pctAprovacaoVal: 0, pctGlosaVal: 0 },
        competencia: 'Sem dados'
    };
}

function getFinanciamentoTooltip(codigo) {
    if (!codigo && codigo !== 0) return '';
    const clean = String(codigo).trim();
    const map = {
        '01': 'Financiamento: 01 — Atenção Básica (PAB)',
        '02': 'Financiamento: 02 — Assistência Farmacêutica',
        '04': 'Financiamento: 04 — Fundo de Ações Estratégicas e Compensação (FAEC)',
        '05': 'Financiamento: 05 — Incentivo MAC',
        '06': 'Financiamento: 06 — Média e Alta Complexidade (MAC)',
        '07': 'Financiamento: 07 — Vigilância em Saúde',
        '08': 'Financiamento: 08 — Gestão do SUS'
    };
    if (map[clean]) return map[clean];
    if (clean.includes('MAC')) return 'Financiamento: 06 — Média e Alta Complexidade (MAC)';
    if (clean.includes('PAB') || clean.includes('Básica')) return 'Financiamento: 01 — Atenção Básica (PAB)';
    if (clean.includes('FAEC')) return 'Financiamento: 04 — FAEC (Fundo de Ações Estratégicas e Compensação)';
    return `Financiamento SUS: ${clean}`;
}

function getComplexidadeTooltip(codigo) {
    if (!codigo && codigo !== 0) return '';
    const clean = String(codigo).trim();
    const map = {
        '0': 'Complexidade: 0 — Não se Aplica',
        '00': 'Complexidade: 00 — Não se Aplica',
        '1': 'Complexidade: 1 — Atenção Básica (Primária)',
        '01': 'Complexidade: 01 — Atenção Básica (Primária)',
        '2': 'Complexidade: 2 — Média Complexidade',
        '02': 'Complexidade: 02 — Média Complexidade',
        '3': 'Complexidade: 3 — Alta Complexidade',
        '03': 'Complexidade: 03 — Alta Complexidade'
    };
    if (map[clean]) return map[clean];
    if (clean.toLowerCase().includes('alta')) return 'Complexidade: 3 — Alta Complexidade';
    if (clean.toLowerCase().includes('média') || clean.toLowerCase().includes('media')) return 'Complexidade: 2 — Média Complexidade';
    if (clean.toLowerCase().includes('básica') || clean.toLowerCase().includes('basica')) return 'Complexidade: 1 — Atenção Básica';
    return `Nível de Complexidade: ${clean}`;
}

function enrichProcedimentosWithSigtap(procedimentos) {
    if (!procedimentos || !Array.isArray(procedimentos)) return procedimentos;
    procedimentos.forEach(p => {
        if (!p || !p.codigo) return;
        const cleanCode = String(p.codigo).replace(/\D/g, '');
        const sigtapInfo = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : (window.SIGTAP_TABELA ? window.SIGTAP_TABELA[cleanCode] : null);
        if (sigtapInfo) {
            if (!p.descricao || p.descricao.startsWith('Proc ')) {
                p.descricao = sigtapInfo.nome || p.descricao;
            }
            p.valTabela = (sigtapInfo.vl_sa !== undefined && sigtapInfo.vl_sa !== null) ? Number(sigtapInfo.vl_sa) : (p.valTabela || 0);
            p.financiamento = sigtapInfo.financiamento || p.financiamento || '';
            p.complexidade = sigtapInfo.complexidade || p.complexidade || '';
            p.valUnitario = p.valTabela;
        } else if (p.valTabela !== undefined && p.valTabela !== null && p.valTabela > 0) {
            p.valUnitario = Number(p.valTabela);
        } else if ((p.valUnitario === undefined || p.valUnitario === null || p.valUnitario === 0) && p.qtdAprovada > 0 && p.valAprovado > 0) {
            p.valUnitario = Math.round((p.valAprovado / p.qtdAprovada + Number.EPSILON) * 100) / 100;
        }
        p.valEsperadoTabela = Math.round((p.qtdAprovada * (p.valTabela !== undefined ? p.valTabela : (p.valUnitario || 0)) + Number.EPSILON) * 100) / 100;
    });
    return procedimentos;
}
window.getFinanciamentoTooltip = getFinanciamentoTooltip;
window.getComplexidadeTooltip = getComplexidadeTooltip;
window.enrichProcedimentosWithSigtap = enrichProcedimentosWithSigtap;

/**
 * Formata uma lista de competências ("JAN/2026, FEV/2026, ...") em intervalo compacto
 * para exibição na cápsula do cabeçalho, preservando a lista completa para o popover.
 */
function formatCompetenciaSummary(rawCompetencia) {
    const raw = String(rawCompetencia || '').trim();
    if (!raw || raw === 'Sem dados' || raw === 'Sem competência') {
        return { display: raw || 'Sem competência', items: [] };
    }

    const items = raw.split(',').map(s => s.trim()).filter(Boolean);
    if (items.length <= 1) {
        const single = items[0] || raw;
        const parts = single.split('/');
        const display = parts.length === 2 ? `${parts[0].trim()} / ${parts[1].trim()}` : single;
        return { display, items: items.length ? items : [raw] };
    }

    const firstParts = items[0].split('/');
    const lastParts = items[items.length - 1].split('/');
    let display;
    if (firstParts.length === 2 && lastParts.length === 2) {
        const [fMes, fAno] = firstParts.map(p => p.trim());
        const [lMes, lAno] = lastParts.map(p => p.trim());
        display = fAno === lAno ? `${fMes}–${lMes} / ${fAno}` : `${fMes}/${fAno} – ${lMes}/${lAno}`;
    } else {
        display = `${items[0]} – ${items[items.length - 1]}`;
    }

    return { display, items };
}

function updateHeaderCompetenciaUI(rawCompetencia) {
    const lblComp = document.getElementById('lblCompetencia');
    const lblCount = document.getElementById('lblCompetenciaCount');
    const chevron = document.getElementById('iconCompetenciaChevron');
    const btnComp = document.getElementById('headerCompetencia');
    const popover = document.getElementById('headerCompetenciaPopover');
    const listEl = document.getElementById('headerCompetenciaList');

    const { display, items } = formatCompetenciaSummary(rawCompetencia);
    if (lblComp) lblComp.textContent = display;

    const hasMultiple = items.length > 1;
    if (lblCount) {
        lblCount.textContent = hasMultiple ? `${items.length} comp.` : '';
        lblCount.classList.toggle('hidden', !hasMultiple);
    }
    if (chevron) {
        chevron.classList.toggle('hidden', !hasMultiple);
    }
    if (btnComp) {
        btnComp.title = hasMultiple ? items.join(', ') : display;
        if (!hasMultiple) btnComp.setAttribute('aria-expanded', 'false');
    }
    if (popover && !hasMultiple) {
        popover.classList.add('hidden');
    }
    if (listEl) {
        listEl.innerHTML = '';
        items.forEach((item, idx) => {
            const chip = document.createElement('span');
            chip.className = idx === items.length - 1 ? 'popover-comp-item latest' : 'popover-comp-item';
            chip.textContent = item;
            listEl.appendChild(chip);
        });
    }
}

function bindHeaderCompetenciaPopover() {
    const btnComp = document.getElementById('headerCompetencia');
    const popover = document.getElementById('headerCompetenciaPopover');
    const listEl = document.getElementById('headerCompetenciaList');
    if (!btnComp || !popover) return;

    const closePopover = () => {
        popover.classList.add('hidden');
        btnComp.setAttribute('aria-expanded', 'false');
    };

    btnComp.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!listEl || listEl.children.length <= 1) return;
        const willOpen = popover.classList.contains('hidden');
        popover.classList.toggle('hidden', !willOpen);
        btnComp.setAttribute('aria-expanded', String(willOpen));
    });

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.header-competencia-wrap')) {
            closePopover();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closePopover();
    });
}

function loadData(data) {
    if (data && data.procedimentos) {
        enrichProcedimentosWithSigtap(data.procedimentos);
    }
    APP_STATE.data = data;
    APP_STATE.filteredData = data;
    populateFilterUnidades(data);
    populateFilterProcedimentosCbo(data);
    populateFilterMesAno();
    renderAll(data);

    // Atualizar Unidades e Checklist do Módulo BPA com os dados do sistema
    if (window.BpaModule && typeof window.BpaModule.renderAll === 'function') {
        window.BpaModule.populateDatalistUnidades();
        window.BpaModule.renderAll();
    }

    // Atualizar Módulo de Conciliação FNS com os dados importados
    if (window.FnsModule && typeof window.FnsModule.render === 'function') {
        window.FnsModule.render();
    }

    // Reindexar base completa no Rastreio 360° / Consulta Reversa
    if (window.ExploradorModule && typeof window.ExploradorModule.refreshBase === 'function') {
        window.ExploradorModule.refreshBase(data);
    }

    updateHeaderCompetenciaUI(data.competencia);

    const lblMunicipio = document.getElementById('lblMunicipio');
    if (lblMunicipio) {
        if (!data.municipio || data.competencia === 'Sem dados') {
            lblMunicipio.textContent = 'SEM MUNICIPIO IMPORTADO';
        } else {
            lblMunicipio.textContent = `${data.municipio} — ${data.uf}`;
        }
    }

    const lblConsolidado = document.getElementById('lblConsolidadoGeral');
    if (lblConsolidado) {
        if (!data.municipio || data.competencia === 'Sem dados') {
            lblConsolidado.textContent = 'Consolidado Geral de Produção Ambulatorial — Sem Dados';
        } else {
            lblConsolidado.textContent = `Consolidado Geral de Produção Ambulatorial — ${data.municipio}/${data.uf} — ${data.competencia}`;
        }
    }

    const lblRanking = document.getElementById('lblRankingDesempenho');
    if (lblRanking) {
        if (data.competencia === 'Sem dados') {
            lblRanking.textContent = 'Ranking de Desempenho — Sem Dados';
        } else {
            lblRanking.textContent = `Ranking de Desempenho — ${data.competencia}`;
        }
    }
}

function setFilterStatus(status) {
    const el = document.getElementById('filterStatus');
    if (el) {
        setSelectSelectedValues('filterStatus', [status]);
        document.getElementById('btnAplicarFiltros')?.click();
        
        // Se estiver na tela Executivo e clicar no filtro, pode ser útil pular para a tela de unidades, ou apenas avisar
        showToast(`Filtro aplicado: Status ${status}`, 'info');
        // Rolar suavemente até o topo para ver que a tabela mudou ou apenas manter onde está.
    }
}

function normalizeFilterList(val) {
    if (Array.isArray(val)) {
        const seen = new Set();
        const out = [];
        val.forEach(item => {
            const s = String(item || '').trim();
            if (s && s !== 'all' && !seen.has(s)) {
                seen.add(s);
                out.push(s);
            }
        });
        return out;
    }
    const s = String(val || '').trim();
    if (!s || s === 'all') return [];
    return [s];
}

function getSelectedFilterValues(selectId) {
    const el = document.getElementById(selectId);
    if (!el || !el.options) return [];
    const selectedOpts = Array.from(el.options).filter(o => o.selected && o.value && o.value !== 'all');
    if (selectedOpts.length > 0) {
        return selectedOpts.map(o => o.value);
    }
    return normalizeFilterList(el.value);
}

function getSelectedFilterLabels(selectId) {
    const el = document.getElementById(selectId);
    if (!el || !el.options) return [];
    const selectedOpts = Array.from(el.options).filter(o => o.selected && o.value && o.value !== 'all');
    if (selectedOpts.length > 0) {
        return selectedOpts.map(o => String(o.text || o.value).trim());
    }
    const val = String(el.value || '').trim();
    if (val && val !== 'all') {
        const opt = Array.from(el.options).find(o => o.value === val) || el.options[el.selectedIndex];
        return [String((opt && opt.text) || val).trim()];
    }
    return [];
}

function setSelectSelectedValues(selectId, values) {
    const el = document.getElementById(selectId);
    if (!el || !el.options) return;
    const set = new Set(normalizeFilterList(values));
    Array.from(el.options).forEach(opt => {
        if (opt.value === 'all') {
            opt.selected = set.size === 0;
        } else {
            opt.selected = set.has(opt.value);
        }
    });
    if (typeof syncMultiSelectUI === 'function') {
        syncMultiSelectUI(selectId);
    }
}

if (typeof window !== 'undefined') {
    window.normalizeFilterList = normalizeFilterList;
    window.getSelectedFilterValues = getSelectedFilterValues;
    window.getSelectedFilterLabels = getSelectedFilterLabels;
}

function buildGlosasDetalhadas(linhas) {
    if (!Array.isArray(linhas) || linhas.length === 0) return [];
    const map = {};
    const round2 = (v) => Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;

    linhas.forEach(l => {
        if (!l) return;
        const qtdGlos = Number(l.qtdGlosada || 0);
        const valGlos = Number(l.valGlosado || 0);
        if (qtdGlos <= 0 && valGlos <= 0) return;

        const procCode = l.proc && String(l.proc).replace(/\D/g, '').length === 10 ? String(l.proc).trim() : '';
        const cboCode = l.cbo && String(l.cbo).trim().match(/^[a-zA-Z0-9]{6}$/) ? String(l.cbo).trim() : '';
        const motivoRaw = String(l.motivoGlosa || l.situacao || '').trim().replace(/\s+/g, ' ');
        const motivo = (motivoRaw && motivoRaw.toUpperCase() !== 'APROVADO TOTALMENTE') ? motivoRaw : '';
        const cmp = l.cmp || '';
        const key = `${l.uId || ''}::${cmp}::${procCode}::${cboCode}::${motivo}`;

        if (!map[key]) {
            const cleanProc = procCode.replace(/\D/g, '');
            const sigtapInfo = cleanProc && typeof window.getSigtapProcedimento === 'function'
                ? window.getSigtapProcedimento(cleanProc)
                : null;
            const procDesc = procCode
                ? (sigtapInfo?.nome || window.SIGTAP?.[cleanProc] || 'Procedimento ' + procCode)
                : 'Procedimento não especificado';
            const cboDesc = cboCode
                ? (window.CBO_DICTIONARY?.[cboCode] || 'CBO ' + cboCode)
                : 'CBO não informado';

            map[key] = {
                uId: l.uId || '',
                uCnes: l.uCnes || '',
                uNome: l.uNome || 'Unidade',
                cmp,
                mes: l.mes || (cmp ? cmp.split('/')[0] : ''),
                proc: procCode,
                procDesc,
                cbo: cboCode,
                cboDesc,
                situacao: String(l.situacao || '').trim(),
                motivo,
                qtdApresentada: 0,
                qtdAprovada: 0,
                qtdGlosada: 0,
                valApresentado: 0,
                valAprovado: 0,
                valGlosado: 0
            };
        }

        const item = map[key];
        item.qtdApresentada += Number(l.qtdApresentada || 0);
        item.qtdAprovada += Number(l.qtdAprovada || 0);
        item.qtdGlosada += qtdGlos;
        item.valApresentado = round2(item.valApresentado + Number(l.valApresentado || 0));
        item.valAprovado = round2(item.valAprovado + Number(l.valAprovado || 0));
        item.valGlosado = round2(item.valGlosado + valGlos);
    });

    return Object.values(map).sort((a, b) => b.valGlosado - a.valGlosado || b.qtdGlosada - a.qtdGlosada);
}

function aggregateLinhas(linhas, cmpFallback, anoFallback, municipioFallback, ufFallback) {
    let uMap = {};
    let mesMap = {};
    let pMap = {};
    let cboMap = {};
    
    let totalQtdApresentada = 0, totalQtdAprovada = 0, totalQtdGlosada = 0;
    let totalValApresentado = 0, totalValAprovado = 0, totalValGlosado = 0;

    linhas.forEach(l => {
        if (!uMap[l.uId]) uMap[l.uId] = { id: l.uId, cnes: l.uCnes, nome: l.uNome, tipo: 'Unidade', qtdApresentada:0, qtdAprovada:0, qtdGlosada:0, valApresentado:0, valAprovado:0, valGlosado:0, glosaPorMes:{} };
        uMap[l.uId].qtdApresentada += l.qtdApresentada;
        uMap[l.uId].qtdAprovada += l.qtdAprovada;
        uMap[l.uId].qtdGlosada += l.qtdGlosada;
        uMap[l.uId].valApresentado += l.valApresentado;
        uMap[l.uId].valAprovado += l.valAprovado;
        uMap[l.uId].valGlosado += l.valGlosado;
        uMap[l.uId].glosaPorMes[l.cmp] = (uMap[l.uId].glosaPorMes[l.cmp] || 0) + l.valGlosado;

        if (!mesMap[l.cmp]) mesMap[l.cmp] = { mes: l.mes, nomeMes: l.cmp, competencia: l.cmp, qtdApresentada:0, qtdAprovada:0, qtdGlosada:0, valApresentado:0, valAprovado:0, valGlosado:0, valoresPorUnidade:{} };
        mesMap[l.cmp].qtdApresentada += l.qtdApresentada;
        mesMap[l.cmp].valApresentado += l.valApresentado;
        mesMap[l.cmp].qtdAprovada += l.qtdAprovada;
        mesMap[l.cmp].valAprovado += l.valAprovado;
        mesMap[l.cmp].qtdGlosada += l.qtdGlosada;
        mesMap[l.cmp].valGlosado += l.valGlosado;
        
        const procValid = l.proc && String(l.proc).replace(/\D/g, '').length === 10;
        if (procValid) {
            if (!pMap[l.proc]) {
                const cleanCode = l.proc.replace(/\D/g, '');
                const sigtapInfo = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : null;
                const vlSa = (sigtapInfo && sigtapInfo.vl_sa !== undefined) ? Number(sigtapInfo.vl_sa) : 0;
                pMap[l.proc] = { 
                    codigo: l.proc, 
                    descricao: sigtapInfo?.nome || window.SIGTAP?.[cleanCode] || 'Proc '+l.proc, 
                    qtdApresentada: 0,
                    qtdAprovada: 0, 
                    qtdGlosada: 0,
                    valApresentado: 0,
                    valAprovado: 0, 
                    valGlosado: 0,
                    valUnitario: vlSa,
                    valTabela: vlSa,
                    financiamento: sigtapInfo?.financiamento || '',
                    complexidade: sigtapInfo?.complexidade || '',
                    subgrupo: sigtapInfo?.subgrupo || '',
                    valEsperadoTabela: 0,
                    cbos: {},
                    unidades: {},
                    valoresPorUnidade: {}
                };
            }
            pMap[l.proc].qtdApresentada += Number(l.qtdApresentada || 0);
            pMap[l.proc].qtdAprovada += l.qtdAprovada;
            pMap[l.proc].qtdGlosada += Number(l.qtdGlosada || 0);
            pMap[l.proc].valApresentado = Math.round((pMap[l.proc].valApresentado + Number(l.valApresentado || 0) + Number.EPSILON) * 100) / 100;
            pMap[l.proc].valAprovado = Math.round((pMap[l.proc].valAprovado + l.valAprovado + Number.EPSILON) * 100) / 100;
            pMap[l.proc].valGlosado = Math.round((pMap[l.proc].valGlosado + Number(l.valGlosado || 0) + Number.EPSILON) * 100) / 100;
            if (l.uId) {
                if (!pMap[l.proc].unidades[l.uId]) {
                    pMap[l.proc].unidades[l.uId] = {
                        uId: l.uId,
                        cnes: l.uCnes || '',
                        nome: l.uNome || 'Unidade',
                        qtdApresentada: 0,
                        qtdAprovada: 0,
                        qtdGlosada: 0,
                        valApresentado: 0,
                        valAprovado: 0,
                        valGlosado: 0
                    };
                }
                const pu = pMap[l.proc].unidades[l.uId];
                pu.qtdApresentada += Number(l.qtdApresentada || 0);
                pu.qtdAprovada += Number(l.qtdAprovada || 0);
                pu.qtdGlosada += Number(l.qtdGlosada || 0);
                pu.valApresentado = Math.round((pu.valApresentado + Number(l.valApresentado || 0) + Number.EPSILON) * 100) / 100;
                pu.valAprovado = Math.round((pu.valAprovado + Number(l.valAprovado || 0) + Number.EPSILON) * 100) / 100;
                pu.valGlosado = Math.round((pu.valGlosado + Number(l.valGlosado || 0) + Number.EPSILON) * 100) / 100;
                pMap[l.proc].valoresPorUnidade[l.uId] = { valAprovado: pu.valAprovado, qtdAprovada: pu.qtdAprovada };
            }
        }

        const cboCandidate = (!procValid && l.proc && String(l.proc).trim().match(/^[a-zA-Z0-9]{6}$/) && !l.cbo)
            ? String(l.proc).trim()
            : l.cbo;

        if (cboCandidate && cboCandidate.match(/^[a-zA-Z0-9]{6}$/)) {
            const cboCode = cboCandidate;
            if (procValid) {
                if (!pMap[l.proc].cbos[cboCode]) {
                    const descCbo = window.CBO_DICTIONARY?.[cboCode] || 'CBO ' + cboCode;
                    pMap[l.proc].cbos[cboCode] = { codigo: cboCode, descricao: descCbo, qtdAprovada: 0, valAprovado: 0 };
                }
                pMap[l.proc].cbos[cboCode].qtdAprovada += l.qtdAprovada;
                pMap[l.proc].cbos[cboCode].valAprovado = Math.round((pMap[l.proc].cbos[cboCode].valAprovado + l.valAprovado + Number.EPSILON) * 100) / 100;
            }

            if (!cboMap[cboCode]) {
                cboMap[cboCode] = { 
                    codigo: cboCode, 
                    descricao: window.CBO_DICTIONARY?.[cboCode] || 'CBO '+cboCode, 
                    qtdApresentada: 0,
                    qtdAprovada: 0, 
                    qtdGlosada: 0,
                    valApresentado: 0,
                    valAprovado: 0, 
                    valGlosado: 0,
                    procedimentos: {},
                    unidades: {},
                    valoresPorUnidade: {}
                };
            }
            cboMap[cboCode].qtdApresentada += Number(l.qtdApresentada || 0);
            cboMap[cboCode].qtdAprovada += l.qtdAprovada;
            cboMap[cboCode].qtdGlosada += Number(l.qtdGlosada || 0);
            cboMap[cboCode].valApresentado = Math.round((cboMap[cboCode].valApresentado + Number(l.valApresentado || 0) + Number.EPSILON) * 100) / 100;
            cboMap[cboCode].valAprovado = Math.round((cboMap[cboCode].valAprovado + l.valAprovado + Number.EPSILON) * 100) / 100;
            cboMap[cboCode].valGlosado = Math.round((cboMap[cboCode].valGlosado + Number(l.valGlosado || 0) + Number.EPSILON) * 100) / 100;
            if (l.uId) {
                if (!cboMap[cboCode].unidades[l.uId]) {
                    cboMap[cboCode].unidades[l.uId] = {
                        uId: l.uId,
                        cnes: l.uCnes || '',
                        nome: l.uNome || 'Unidade',
                        qtdApresentada: 0,
                        qtdAprovada: 0,
                        qtdGlosada: 0,
                        valApresentado: 0,
                        valAprovado: 0,
                        valGlosado: 0
                    };
                }
                const cu = cboMap[cboCode].unidades[l.uId];
                cu.qtdApresentada += Number(l.qtdApresentada || 0);
                cu.qtdAprovada += Number(l.qtdAprovada || 0);
                cu.qtdGlosada += Number(l.qtdGlosada || 0);
                cu.valApresentado = Math.round((cu.valApresentado + Number(l.valApresentado || 0) + Number.EPSILON) * 100) / 100;
                cu.valAprovado = Math.round((cu.valAprovado + Number(l.valAprovado || 0) + Number.EPSILON) * 100) / 100;
                cu.valGlosado = Math.round((cu.valGlosado + Number(l.valGlosado || 0) + Number.EPSILON) * 100) / 100;
                cboMap[cboCode].valoresPorUnidade[l.uId] = { valAprovado: cu.valAprovado, qtdAprovada: cu.qtdAprovada };
            }
            
            if (procValid) {
                if (!cboMap[cboCode].procedimentos[l.proc]) {
                    const cleanCode = l.proc.replace(/\D/g, '');
                    const sigtapInfo = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : null;
                    const descProc = sigtapInfo?.nome || window.SIGTAP?.[cleanCode] || 'Proc ' + l.proc;
                    cboMap[cboCode].procedimentos[l.proc] = { 
                        codigo: l.proc, 
                        descricao: descProc, 
                        qtdAprovada: 0, 
                        valAprovado: 0,
                        valTabela: (sigtapInfo && sigtapInfo.vl_sa !== undefined) ? sigtapInfo.vl_sa : 0,
                        financiamento: sigtapInfo?.financiamento || '',
                        complexidade: sigtapInfo?.complexidade || ''
                    };
                }
                cboMap[cboCode].procedimentos[l.proc].qtdAprovada += l.qtdAprovada;
                cboMap[cboCode].procedimentos[l.proc].valAprovado = Math.round((cboMap[cboCode].procedimentos[l.proc].valAprovado + l.valAprovado + Number.EPSILON) * 100) / 100;
            }
        }

        totalQtdApresentada += l.qtdApresentada;
        totalQtdAprovada += l.qtdAprovada;
        totalQtdGlosada += l.qtdGlosada;
        totalValApresentado = Math.round((totalValApresentado + l.valApresentado + Number.EPSILON) * 100) / 100;
        totalValAprovado = Math.round((totalValAprovado + l.valAprovado + Number.EPSILON) * 100) / 100;
        totalValGlosado = Math.round((totalValGlosado + l.valGlosado + Number.EPSILON) * 100) / 100;
    });

    let unidades = Object.values(uMap);
    unidades.forEach(u => {
        u.valApresentado = Math.round((u.valApresentado + Number.EPSILON) * 100) / 100;
        u.valAprovado = Math.round((u.valAprovado + Number.EPSILON) * 100) / 100;
        u.valGlosado = Math.round((u.valGlosado + Number.EPSILON) * 100) / 100;
        u.pctAprovacaoQtd = u.qtdApresentada > 0 ? (u.qtdAprovada / u.qtdApresentada * 100) : 0;
        u.pctAprovacaoVal = u.valApresentado > 0 ? (u.valAprovado / u.valApresentado * 100) : (u.qtdAprovada > 0 ? 100 : 0);
    });
    unidades.sort((a,b) => b.valAprovado - a.valAprovado);
    unidades.forEach((u,i) => { u.rank = i+1; u.pctDoTotal = totalValAprovado > 0 ? (u.valAprovado/totalValAprovado*100) : 0; });

    let faturamentoMensal = Object.values(mesMap).sort((a,b) => getCompetenciaSortValue(a.competencia) - getCompetenciaSortValue(b.competencia));
    faturamentoMensal.forEach(m => {
        m.valApresentado = Math.round((m.valApresentado + Number.EPSILON) * 100) / 100;
        m.valAprovado = Math.round((m.valAprovado + Number.EPSILON) * 100) / 100;
        m.valGlosado = Math.round((m.valGlosado + Number.EPSILON) * 100) / 100;
        m.pctAprovado = m.valApresentado > 0 ? (m.valAprovado / m.valApresentado * 100) : 0;
    });

    let procedimentos = Object.values(pMap).map(p => {
        p.cbos = Object.values(p.cbos).sort((a,b) => b.valAprovado - a.valAprovado);
        p.unidades = Object.values(p.unidades || {}).sort((a,b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));
        p.valAprovado = Math.round((p.valAprovado + Number.EPSILON) * 100) / 100;
        const cleanCode = p.codigo.replace(/\D/g, '');
        const sigtapInfo = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : null;
        const vlSa = (sigtapInfo && sigtapInfo.vl_sa !== undefined) ? Number(sigtapInfo.vl_sa) : (p.valTabela !== undefined ? Number(p.valTabela) : 0);
        p.valTabela = vlSa;
        p.valUnitario = (vlSa > 0 || sigtapInfo) ? vlSa : (p.qtdAprovada > 0 ? Math.round((p.valAprovado / p.qtdAprovada + Number.EPSILON) * 100) / 100 : 0);
        p.valEsperadoTabela = Math.round((p.qtdAprovada * vlSa + Number.EPSILON) * 100) / 100;
        return p;
    }).sort((a,b) => b.valAprovado - a.valAprovado);

    let cbos = Object.values(cboMap).map(c => {
        c.procedimentos = Object.values(c.procedimentos).sort((a,b) => b.valAprovado - a.valAprovado);
        c.unidades = Object.values(c.unidades || {}).sort((a,b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));
        c.valAprovado = Math.round((c.valAprovado + Number.EPSILON) * 100) / 100;
        return c;
    }).sort((a,b) => b.valAprovado - a.valAprovado);

    const resumo = {
        qtdApresentada: totalQtdApresentada, qtdAprovada: totalQtdAprovada, qtdGlosada: totalQtdGlosada,
        valApresentado: totalValApresentado, valAprovado: totalValAprovado, valGlosado: totalValGlosado,
        pctAprovacaoQtd: totalQtdApresentada > 0 ? (totalQtdAprovada/totalQtdApresentada*100):0,
        pctGlosaQtd: totalQtdApresentada > 0 ? (totalQtdGlosada/totalQtdApresentada*100):0,
        pctAprovacaoVal: totalValApresentado > 0 ? (totalValAprovado/totalValApresentado*100):0,
        pctGlosaVal: totalValApresentado > 0 ? (totalValGlosado/totalValApresentado*100):0,
        totalUnidades: unidades.length
    };

    return {
        competencia: cmpFallback,
        ano: anoFallback,
        municipio: municipioFallback,
        uf: ufFallback,
        unidades, faturamentoMensal, procedimentos, cbos, resumo,
        linhas,
        glosasDetalhadas: buildGlosasDetalhadas(linhas)
    };
}

function getFilteredData() {
    if (!APP_STATE.data) return null;
    if (!window.datasets || window.datasets.length === 0) return APP_STATE.data;
    
    const f = APP_STATE.filters || {};
    const anosSel = normalizeFilterList(f.ano);
    const mesesSel = normalizeFilterList(f.mes);
    const unidadesSel = normalizeFilterList(f.unidade);
    const procedimentosSel = normalizeFilterList(f.procedimento);
    const cbosSel = normalizeFilterList(f.cbo);
    const statusesSel = normalizeFilterList(f.status).map(s => s.toUpperCase());

    const hasLinhas = window.datasets.some(d => d.linhas && d.linhas.length > 0);
    const needsLinhas = (procedimentosSel.length > 0 || cbosSel.length > 0);

    if (needsLinhas && !hasLinhas) {
        showToast('Para usar filtros de Procedimento ou CBO, limpe a base de dados e reimporte o arquivo TXT.', 'warning');
    }

    const emptyFilterResult = () => ({
        competencia: mesesSel.length > 0 ? `${mesesSel.join(',')}/${anosSel.length > 0 ? anosSel.join(',') : (window.datasets[0] ? window.datasets[0].ano : '')}` : '',
        ano: anosSel.length > 0 ? anosSel.join(', ') : 'all',
        municipio: window.datasets[0] ? window.datasets[0].municipio : '',
        uf: window.datasets[0] ? window.datasets[0].uf : '',
        unidades: [], faturamentoMensal: [], procedimentos: [], cbos: [],
        linhas: [],
        glosasDetalhadas: [],
        resumo: { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0 }
    });

    if (hasLinhas) {
        const anosSet = new Set(anosSel);
        const mesesSet = new Set(mesesSel);
        const unidadesSet = new Set(unidadesSel);
        const procedimentosSet = new Set(procedimentosSel);
        const cbosSet = new Set(cbosSel);

        let linhas = [];
        window.datasets.forEach(d => {
            let dtLinhas = d.linhas || [];
            
            if (anosSet.size > 0) {
                dtLinhas = dtLinhas.filter(l => {
                    const lAno = l.cmp ? l.cmp.split('/')[1] : String(d.ano);
                    return anosSet.has(String(lAno));
                });
            }

            if (mesesSet.size > 0) {
                dtLinhas = dtLinhas.filter(l => {
                    const lMes = l.mes || (l.cmp ? l.cmp.split('/')[0] : '');
                    return mesesSet.has(String(lMes));
                });
            }
            if (dtLinhas.length > 0) {
                linhas = linhas.concat(dtLinhas);
            }
        });

        if (linhas.length === 0) {
            return emptyFilterResult();
        }

        if (unidadesSet.size > 0) linhas = linhas.filter(l => unidadesSet.has(String(l.uId)));
        if (procedimentosSet.size > 0) linhas = linhas.filter(l => procedimentosSet.has(String(l.proc)));
        if (cbosSet.size > 0) linhas = linhas.filter(l => cbosSet.has(String(l.cbo)));

        if (linhas.length === 0) {
            return emptyFilterResult();
        }

        const uniqueCmps = Array.from(new Set(linhas.map(l => l.cmp).filter(Boolean))).sort(
            (a, b) => getCompetenciaSortValue(a) - getCompetenciaSortValue(b)
        );
        const cmpRef = uniqueCmps.length > 0 ? uniqueCmps.join(', ') : (window.datasets[0] ? window.datasets[0].competencia : '');
        const anoRef = linhas[0].cmp ? linhas[0].cmp.split('/')[1] : (window.datasets[0] ? window.datasets[0].ano : '');
        let agg = aggregateLinhas(linhas, cmpRef, anoRef, window.datasets[0] ? window.datasets[0].municipio : '', window.datasets[0] ? window.datasets[0].uf : '');
        
        if (statusesSel.length > 0) {
            const statusSet = new Set(statusesSel);
            const statusMatchUnits = agg.unidades.filter(u => statusSet.has(classificarStatus(u.pctAprovacaoVal).status)).map(u => u.id);
            const statusMatchSet = new Set(statusMatchUnits);
            const newLinhas = linhas.filter(l => statusMatchSet.has(l.uId));
            
            if (newLinhas.length !== linhas.length) {
                if (newLinhas.length === 0) {
                    agg.unidades = [];
                    agg.faturamentoMensal = [];
                    agg.procedimentos = [];
                    agg.cbos = [];
                    agg.linhas = [];
                    agg.glosasDetalhadas = [];
                    agg.resumo = { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0 };
                } else {
                    const filteredCmps = Array.from(new Set(newLinhas.map(l => l.cmp).filter(Boolean))).sort(
                        (a, b) => getCompetenciaSortValue(a) - getCompetenciaSortValue(b)
                    );
                    const filteredCmpRef = filteredCmps.length > 0 ? filteredCmps.join(', ') : cmpRef;
                    agg = aggregateLinhas(newLinhas, filteredCmpRef, anoRef, window.datasets[0] ? window.datasets[0].municipio : '', window.datasets[0] ? window.datasets[0].uf : '');
                }
            }
        }
        return agg;
    }

    // Fallback original (sem linhas detalhadas)
    let dts = window.datasets;
    if (mesesSel.length > 0) {
        const mesesSet = new Set(mesesSel);
        dts = dts.filter(d => {
            return d.faturamentoMensal && d.faturamentoMensal.some(m => {
                const mesVal = m.mes || (m.nomeMes ? m.nomeMes.split('/')[0] : '');
                return mesesSet.has(String(mesVal));
            });
        });
    }
    if (anosSel.length > 0) {
        const anosSet = new Set(anosSel);
        dts = dts.filter(d => {
            const dAnoMatch = anosSet.has(String(d.ano)) || (d.competencia && anosSel.some(a => d.competencia.endsWith('/' + a)));
            if (dAnoMatch) return true;
            if (d.faturamentoMensal && d.faturamentoMensal.length > 0) {
                return d.faturamentoMensal.some(m => {
                    const mAno = m.competencia ? m.competencia.split('/')[1] : (m.nomeMes && m.nomeMes.includes('/') ? m.nomeMes.split('/')[1] : '');
                    return anosSet.has(String(mAno));
                });
            }
            return false;
        });
    }
    
    let agg = buildAggregatedData(dts);
    if (!agg) agg = { ...APP_STATE.data, unidades: [], faturamentoMensal: [], procedimentos: [], cbos: [], resumo: { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0 }};

    let unidades = [...agg.unidades];
    let faturamento = [...agg.faturamentoMensal];
    let procedimentos = [...agg.procedimentos];
    let cbos = [...(agg.cbos || [])];

    let validUnitIds = null;
    
    if (statusesSel.length > 0) {
        const statusSet = new Set(statusesSel);
        validUnitIds = unidades.filter(u => statusSet.has(classificarStatus(u.pctAprovacaoVal).status)).map(u => u.id);
    }
    
    if (unidadesSel.length > 0) {
        const unitSet = new Set(unidadesSel);
        if (validUnitIds === null) {
            validUnitIds = unidades.filter(u => unitSet.has(u.id)).map(u => u.id);
            if (validUnitIds.length === 0) validUnitIds = [...unidadesSel];
        } else {
            validUnitIds = validUnitIds.filter(id => unitSet.has(id));
        }
    }

    if (validUnitIds !== null) {
        unidades = unidades.filter(u => validUnitIds.includes(u.id));

        faturamento = faturamento.map(m => {
            let val = { valApresentado: 0, valAprovado: 0, valGlosado: 0, qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0 };
            validUnitIds.forEach(uId => {
                if (m.valoresPorUnidade && m.valoresPorUnidade[uId]) {
                    val.valApresentado += m.valoresPorUnidade[uId].valApresentado || 0;
                    val.valAprovado += m.valoresPorUnidade[uId].valAprovado || 0;
                    val.valGlosado += m.valoresPorUnidade[uId].valGlosado || 0;
                    val.qtdApresentada += m.valoresPorUnidade[uId].qtdApresentada || 0;
                    val.qtdAprovada += m.valoresPorUnidade[uId].qtdAprovada || 0;
                    val.qtdGlosada += m.valoresPorUnidade[uId].qtdGlosada || 0;
                }
            });
            return { ...m, ...val, pctAprovado: val.valApresentado > 0 ? (val.valAprovado / val.valApresentado * 100) : 0 };
        });

        procedimentos = procedimentos.map(p => {
            let val = { valAprovado: 0, qtdAprovada: 0 };
            validUnitIds.forEach(uId => {
                if (p.valoresPorUnidade && p.valoresPorUnidade[uId]) {
                    val.valAprovado += p.valoresPorUnidade[uId].valAprovado || 0;
                    val.qtdAprovada += p.valoresPorUnidade[uId].qtdAprovada || 0;
                }
            });
            return { ...p, ...val };
        }).filter(p => p.valAprovado > 0 || p.qtdAprovada > 0).sort((a,b) => b.valAprovado - a.valAprovado);

        cbos = cbos.map(c => {
            let val = { valAprovado: 0, qtdAprovada: 0 };
            validUnitIds.forEach(uId => {
                if (c.valoresPorUnidade && c.valoresPorUnidade[uId]) {
                    val.valAprovado += c.valoresPorUnidade[uId].valAprovado || 0;
                    val.qtdAprovada += c.valoresPorUnidade[uId].qtdAprovada || 0;
                }
            });
            return { ...c, ...val };
        }).filter(c => c.valAprovado > 0 || c.qtdAprovada > 0).sort((a,b) => b.valAprovado - a.valAprovado);
    }

    let glosasDetalhadas = Array.isArray(agg.glosasDetalhadas) ? [...agg.glosasDetalhadas] : [];
    if (validUnitIds !== null) {
        const unitIdSet = new Set(validUnitIds);
        glosasDetalhadas = glosasDetalhadas.filter(g => unitIdSet.has(g.uId));
    }

    const resumo = calcularResumo(unidades, faturamento);
    return { ...agg, unidades, faturamentoMensal: faturamento, procedimentos, cbos, resumo, linhas: Array.isArray(agg.linhas) ? agg.linhas : [], glosasDetalhadas };
}

function calcularResumo(unidades, faturamento) {
    const r = {
        qtdApresentada: unidades.reduce((s, u) => s + u.qtdApresentada, 0),
        qtdAprovada:    unidades.reduce((s, u) => s + u.qtdAprovada, 0),
        qtdGlosada:     unidades.reduce((s, u) => s + u.qtdGlosada, 0),
        valApresentado: unidades.reduce((s, u) => s + u.valApresentado, 0),
        valAprovado:    unidades.reduce((s, u) => s + u.valAprovado, 0),
        valGlosado:     unidades.reduce((s, u) => s + u.valGlosado, 0),
        totalUnidades:  unidades.length
    };
    r.pctAprovacaoQtd = r.qtdApresentada > 0 ? (r.qtdAprovada / r.qtdApresentada * 100) : 0;
    r.pctGlosaQtd     = r.qtdApresentada > 0 ? (r.qtdGlosada  / r.qtdApresentada * 100) : 0;
    r.pctAprovacaoVal = r.valApresentado > 0 ? (r.valAprovado / r.valApresentado * 100) : (r.valAprovado > 0 ? 100 : 0);
    r.pctGlosaVal     = r.valApresentado > 0 ? (r.valGlosado  / r.valApresentado * 100) : 0;
    return r;
}

/* =========================================================
   RENDER PRINCIPAL
   ========================================================= */
function renderAll(data) {
    const d = data || getFilteredData();
    if (!d) return;

    APP_STATE.filteredData = d;

    renderDashboardTetoMac(d);
    renderDashboardProducaoAmbulatorial(d);
    renderDashboardFaturamento(d);
    renderDashboardUnidades(d);
    renderDashboardProcedimentos(d);
    renderDashboardCbo(d);
    renderDashboardGlosas(d);
    renderDashboardAuditoria(d);
    renderDashboardRegulacao(d);

    if (window.ComparativosModule && typeof window.ComparativosModule.render === 'function') {
        window.ComparativosModule.render(d);
    }

    setTimeout(() => ChartModule.renderAll(d), 100);
}

/* =========================================================
   DASHBOARD PRODUÇÃO AMBULATORIAL
   ========================================================= */
function renderDashboardProducaoAmbulatorial(d) {
    const r = d.resumo;

    setEl('kpiApresentados',  fmt.numero(r.qtdApresentada));
    setEl('kpiAprovados',     fmt.numero(r.qtdAprovada));
    setEl('kpiGlosados',      fmt.numero(r.qtdGlosada));
    setEl('kpiUnidades',      fmt.numero(r.totalUnidades));
    setEl('kpiValApresentado', fmt.moeda(r.valApresentado));
    setEl('kpiValAprovado',    fmt.moeda(r.valAprovado));
    setEl('kpiValGlosado',     fmt.moeda(r.valGlosado));
    setEl('kpiTaxaAprovacao',  fmt.pct(r.pctAprovacaoQtd));
    setEl('kpiTaxaGlosa',      fmt.pct(r.pctGlosaQtd));

    const ticketMedio = r.qtdAprovada > 0 ? r.valAprovado / r.qtdAprovada : 0;
    setEl('kpiTicketMedio', fmt.moeda(ticketMedio));

    // Top Procedimento KPI
    const topProc = d.procedimentos.length > 0 ? d.procedimentos[0] : null;
    if (topProc) {
        setEl('kpiTopProcNome', topProc.codigo.replace(/-/g, '\u2011'));
        const el = document.getElementById('kpiTopProcNome');
        if (el) el.title = topProc.descricao;
        setEl('kpiTopProcVal', fmt.moeda(topProc.valAprovado));
        setEl('kpiTopProcQtd', fmt.numero(topProc.qtdAprovada));
    } else {
        setEl('kpiTopProcNome', '-');
        setEl('kpiTopProcVal', 'R$ 0,00');
        setEl('kpiTopProcQtd', '0');
    }

    // Top Profissional (CBO) KPI
    const topCbo = d.cbos.length > 0 ? d.cbos[0] : null;
    if (topCbo) {
        const nomeCbo = topCbo.codigo + ' - ' + topCbo.descricao;
        setEl('kpiTopCboNome', nomeCbo);
        const el = document.getElementById('kpiTopCboNome');
        if (el) el.title = nomeCbo;
        setEl('kpiTopCboVal', fmt.moeda(topCbo.valAprovado));
        setEl('kpiTopCboQtd', fmt.numero(topCbo.qtdAprovada));
    } else {
        setEl('kpiTopCboNome', '-');
        setEl('kpiTopCboVal', 'R$ 0,00');
        setEl('kpiTopCboQtd', '0');
    }

    // Progress bar
    const barEl = document.getElementById('barTaxaAprovacao');
    if (barEl) barEl.style.width = Math.min(r.pctAprovacaoQtd, 100) + '%';

    // Contadores de status
    const counts = { EXCELENTE: 0, BOA: 0, REGULAR: 0, CRITICA: 0 };
    d.unidades.forEach(u => {
        const s = classificarStatus(u.pctAprovacaoVal);
        counts[s.status]++;
    });
    setEl('cntExcelente', counts.EXCELENTE);
    setEl('cntBoa',       counts.BOA);
    setEl('cntRegular',   counts.REGULAR);
    setEl('cntCritica',   counts.CRITICA);

}

/* =========================================================
   DASHBOARD TETO DA MAC
   ========================================================= */
function renderDashboardTetoMac(d) {
    const portaria = APP_STATE.portariaData;
    const tetoSection = document.getElementById('tetoMacSection');
    
    if (portaria && d.competencia !== 'Sem dados') {
        if (tetoSection) tetoSection.style.display = 'block';
        
        const tetoAnual = portaria.tetoMacSemSamu;
        const tetoMensal = tetoAnual / 12;
        
        const anoCorrente = String(d.ano || '2026');
        
        // CORREÇÃO: Considerar apenas a produção do ano corrente para os indicadores do Teto MAC anual
        const fatAnoCorrente = d.faturamentoMensal.filter(m => {
            const cmp = String(m.competencia || m.nomeMes || '');
            return cmp.includes(anoCorrente) || cmp.endsWith(anoCorrente);
        });

        const faturamentoAprovado = fatAnoCorrente.reduce((acc, m) => acc + m.valAprovado, 0);
        const restanteAnual = tetoAnual - faturamentoAprovado;
        
        const numMeses = fatAnoCorrente.length || 1;
        
        const utilizacaoPct = tetoAnual > 0 ? (faturamentoAprovado / tetoAnual * 100) : 0;
        const mediaMensal = faturamentoAprovado / numMeses;
        const projecaoAnual = mediaMensal * 12;
        const projecaoPct = tetoAnual > 0 ? (projecaoAnual / tetoAnual * 100) : 0;

        // Calcular Saldo Acumulado MAC (Global do Ano)
        let perdaAcumuladaGlobal = 0;
        if (d.faturamentoMensal) {
            d.faturamentoMensal.forEach(m => {
                if (String(m.competencia || '').includes(anoCorrente)) {
                    perdaAcumuladaGlobal += (m.valAprovado - tetoMensal);
                }
            });
        }

        // Produção do último mês do ano corrente
        const ultimoMes = fatAnoCorrente.length > 0 
            ? fatAnoCorrente[fatAnoCorrente.length - 1] 
            : null;
        const prodMes = ultimoMes ? ultimoMes.valAprovado : 0;
        const folgaMes = prodMes - tetoMensal;

        // ===== LINHA 1 — Indicadores Executivos =====
        setEl('lblTetoMacMunicipio', `${portaria.name} — ${portaria.uf} (${portaria.gestao})`);
        setEl('valTetoMacAnual', fmt.moeda(tetoAnual));
        setEl('valTetoMacAprovado', fmt.moeda(faturamentoAprovado));
        setEl('descTetoMacAprovado', `Produção aprovada — ${numMeses} ${numMeses === 1 ? 'mês' : 'meses'}`);
        setEl('valTetoMacUtilizacao', fmt.pct(utilizacaoPct));
        setEl('valTetoMacRestante', fmt.moeda(restanteAnual));

        // ===== BARRA DE PROGRESSO CENTRAL =====
        const progressBar = document.getElementById('macProgressBar');
        const progressPct = document.getElementById('macProgressPct');
        if (progressBar) {
            progressBar.style.width = Math.min(utilizacaoPct, 100) + '%';
        }
        if (progressPct) progressPct.textContent = fmt.pct(utilizacaoPct);
        
        // Target percentage up to the latest competence month
        const progressMeta = document.getElementById('macProgressMeta');
        if (progressMeta) {
            if (ultimoMes && numMeses > 0) {
                const targetPct = Math.round((numMeses / 12) * 100);
                const compStr = ultimoMes.competencia || 'atual';
                progressMeta.textContent = `Meta até ${compStr}: ${targetPct}%`;
            } else {
                progressMeta.textContent = '';
            }
        }

        // ===== LINHA 2 — Indicadores Analíticos =====
        setEl('valTetoMacMensal', fmt.moeda(tetoMensal));
        setEl('valTetoMacProdMes', fmt.moeda(prodMes));
        if (ultimoMes) {
            setEl('descTetoMacProdMes', `Competência: ${ultimoMes.nomeMes || ultimoMes.competencia}`);
        }
        setEl('valTetoMacFolgaMes', fmt.moeda(Math.abs(folgaMes)));
        const folgaEl = document.getElementById('valTetoMacFolgaMes');
        if (folgaEl) {
            if (folgaMes >= 0) {
                folgaEl.textContent = fmt.moeda(folgaMes);
                folgaEl.style.color = '#059669'; // Verde
                setEl('descTetoMacFolgaMes', 'Produção acima do teto mensal');
            } else {
                folgaEl.textContent = '- ' + fmt.moeda(Math.abs(folgaMes));
                folgaEl.style.color = '#dc2626'; // Vermelho
                setEl('descTetoMacFolgaMes', 'Produção abaixo do teto mensal');
            }
        }
        // KPI: Saldo Acumulado MAC
        const cardSaldo = document.getElementById('cardTetoMacSaldo');
        const iconSaldo = document.getElementById('iconTetoMacSaldo');
        const valSaldo = document.getElementById('valTetoMacSaldo');
        const descSaldo = document.getElementById('descTetoMacSaldo');
        const badgeSaldo = document.getElementById('badgeTetoMacSaldo');
        
        if (cardSaldo && valSaldo && descSaldo && iconSaldo) {
            valSaldo.textContent = (perdaAcumuladaGlobal >= 0 ? '+' : '-') + ' ' + fmt.moeda(Math.abs(perdaAcumuladaGlobal));
            
            iconSaldo.className = ''; // Reset
            
            if (perdaAcumuladaGlobal >= 0) {
                iconSaldo.className = 'fas fa-check-circle mac-impact-icon';
                cardSaldo.classList.remove('mac-impact-highlight-red');
                cardSaldo.classList.add('mac-impact-highlight-green');
                valSaldo.style.color = ''; 
                descSaldo.textContent = 'VALOR GANHO TETO MAC';
                descSaldo.style.color = '';
                cardSaldo.style.borderColor = '';
                if(badgeSaldo) badgeSaldo.textContent = 'Positivo';
            } else {
                iconSaldo.className = 'fas fa-times-circle mac-impact-icon';
                cardSaldo.classList.remove('mac-impact-highlight-green');
                cardSaldo.classList.add('mac-impact-highlight-red');
                valSaldo.style.color = ''; 
                descSaldo.textContent = 'PERDA ACUMULADA MAC';
                descSaldo.style.color = '';
                cardSaldo.style.borderColor = '';
                if(badgeSaldo) badgeSaldo.textContent = 'Negativo';
            }
        }
        setEl('descTetoMacProjecao', `Projeção de uso: ${fmt.pct(projecaoPct)} do Teto MAC`);
        
        // Colorir a projeção conforme o risco
        const projecaoValEl = document.getElementById('valTetoMacProjecao');
        if (projecaoValEl) {
            if (projecaoPct >= 100) {
                projecaoValEl.innerHTML = '✔ ' + fmt.moeda(projecaoAnual);
                projecaoValEl.style.color = '#059669'; // Verde
            } else if (projecaoPct >= 85) {
                projecaoValEl.innerHTML = '⚠️ ' + fmt.moeda(projecaoAnual);
                projecaoValEl.style.color = '#d97706'; // Amarelo
            } else {
                projecaoValEl.innerHTML = '🛑 ' + fmt.moeda(projecaoAnual);
                projecaoValEl.style.color = '#dc2626'; // Vermelho
            }
        }

        // ===== STATUS / SEMÁFORO =====
        const statusTextEl = document.getElementById('txtTetoMacStatus');
        const descStatusEl = document.getElementById('descTetoMacStatus');
        const semaforoVerde = document.querySelector('.semaforo-verde');
        const semaforoAmarelo = document.querySelector('.semaforo-amarelo');
        const semaforoVermelho = document.querySelector('.semaforo-vermelho');

        // Reset semáforo
        [semaforoVerde, semaforoAmarelo, semaforoVermelho].forEach(d => { if(d) d.classList.remove('active'); });

        // Determinar estado (verde/amarelo/vermelho) baseado na PROJEÇÃO
        let macState = 'verde';
        if (projecaoPct >= 100) {
            macState = 'verde';
            if (statusTextEl) {
                statusTextEl.textContent = '🟢 RITMO IDEAL';
                statusTextEl.style.color = '#059669';
            }
            if (descStatusEl) descStatusEl.textContent = `Ritmo de execução: Alto`;
            if (semaforoVerde) semaforoVerde.classList.add('active');
        } else if (projecaoPct >= 85) {
            macState = 'amarelo';
            if (statusTextEl) {
                statusTextEl.textContent = '🟡 RITMO MODERADO';
                statusTextEl.style.color = '#d97706';
            }
            if (descStatusEl) descStatusEl.textContent = `Ritmo de execução: Moderado`;
            if (semaforoAmarelo) semaforoAmarelo.classList.add('active');
        } else {
            macState = 'vermelho';
            if (statusTextEl) {
                statusTextEl.textContent = '🔴 RITMO BAIXO (RISCO)';
                statusTextEl.style.color = '#dc2626';
            }
            if (descStatusEl) descStatusEl.textContent = `Ritmo de execução: Baixo`;
            if (semaforoVermelho) semaforoVermelho.classList.add('active');
        }

        // Aplicar classe de estado no dashboard
        if (tetoSection) {
            tetoSection.classList.remove('mac-state-verde', 'mac-state-amarelo', 'mac-state-vermelho');
            tetoSection.classList.add(`mac-state-${macState}`);
        }

        renderTabelaTetoMacMensal(d, tetoMensal, tetoAnual);

    } else {
        if (tetoSection) tetoSection.style.display = 'none';
    }
}

function renderTabelaTetoMacMensal(d, tetoMensal, tetoAnual) {
    const tbody = document.getElementById('tbodyTetoMacMensal');
    if (!tbody) return;

    if (!d || !d.faturamentoMensal || d.faturamentoMensal.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">Sem dados para exibição</td></tr>';
        return;
    }

    // Filtrar meses para não exibir informações anteriores a JAN/2026
    const mesesFiltrados = d.faturamentoMensal.filter(m => {
        if (!m.competencia) return false;
        const parts = m.competencia.split('/');
        const year = parseInt(parts[parts.length - 1], 10);
        return year >= 2026;
    });

    if (mesesFiltrados.length === 0) {
        tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted">Sem dados para exibição a partir de JAN/2026</td></tr>';
        return;
    }

    let prodAcumulada = 0;
    let perdaAcumulada = 0;
    const anoCorrente = String(d.ano || '2026');

    tbody.innerHTML = mesesFiltrados.map(m => {
        const prod = m.valAprovado;
        const situacao = prod - tetoMensal;
        const pctAlcance = tetoMensal > 0 ? (prod / tetoMensal) * 100 : 0;
        
        prodAcumulada += prod;
        
        const corSituacao = situacao >= 0 ? 'text-green' : 'text-red';
        const sinalSituacao = situacao > 0 ? '+' : '';
        
        let txtPerdaAcumulada = '-';
        let corPerda = '';
        
        const compStr = String(m.competencia || '');
        if (compStr.includes(anoCorrente)) {
            perdaAcumulada += situacao;
            corPerda = perdaAcumulada >= 0 ? 'text-green' : 'text-red';
            txtPerdaAcumulada = fmt.moeda(perdaAcumulada);
            if (perdaAcumulada > 0) txtPerdaAcumulada = '+ ' + txtPerdaAcumulada;
        }

        let statusSelo = '';
        if (pctAlcance >= 100) statusSelo = '<span class="status-badge-cell badge-excelente">🟢 ATINGIU TETO</span>';
        else if (pctAlcance >= 85) statusSelo = '<span class="status-badge-cell badge-boa">🟡 MODERADO</span>';
        else statusSelo = '<span class="status-badge-cell badge-critica">🔴 BAIXO</span>';

        return `<tr>
            <td class="text-center"><strong>${m.nomeMes || m.competencia}</strong></td>
            <td class="text-center mono">${fmt.moeda(tetoMensal)}</td>
            <td class="text-center mono">${fmt.moeda(prod)}</td>
            <td class="text-center mono fw-bold ${corSituacao}">${sinalSituacao} ${fmt.moeda(situacao)}</td>
            <td class="text-center mono fw-bold ${corPerda}">${txtPerdaAcumulada}</td>
            <td class="text-center mono fw-bold">${fmt.pct(pctAlcance)}</td>
            <td class="text-center mono">${fmt.moeda(prodAcumulada)}</td>
            <td class="text-center">${statusSelo}</td>
        </tr>`;
    }).join('');
}

/* =========================================================
   DASHBOARD FATURAMENTO
   ========================================================= */
function renderDashboardFaturamento(d) {
    const tbody = document.getElementById('tbodyFaturamento');
    const tfoot = document.getElementById('tfootFaturamento');
    if (!tbody) return;

    const meses = d.faturamentoMensal;
    if (!meses.length) { tbody.innerHTML = '<tr><td colspan="9" class="text-center text-muted">Sem dados</td></tr>'; return; }

    let prevPct = null;
    tbody.innerHTML = meses.map((m, i) => {
        let trend = '';
        if (prevPct !== null) {
            if (m.pctAprovado > prevPct) trend = '<span class="trend-up">↑</span>';
            else if (m.pctAprovado < prevPct) trend = '<span class="trend-down">↓</span>';
            else trend = '<span class="trend-flat">→</span>';
        }
        prevPct = m.pctAprovado;
        const pctColor = m.pctAprovado >= 99 ? 'text-green' : m.pctAprovado >= 97 ? '' : 'text-orange';

        return `<tr>
            <td><strong>${m.nomeMes} / ${m.competencia ? m.competencia.replace(/^0?\d+\//, '') : d.ano || ''}</strong></td>
            <td class="text-right mono">${fmt.numero(m.qtdApresentada)}</td>
            <td class="text-right mono">${fmt.numero(m.qtdAprovada)}</td>
            <td class="text-right mono text-red">${fmt.numero(m.qtdGlosada)}</td>
            <td class="text-right mono">${fmt.moeda(m.valApresentado)}</td>
            <td class="text-right mono fw-bold text-green">${fmt.moeda(m.valAprovado)}</td>
            <td class="text-right mono text-red">${fmt.moeda(m.valGlosado)}</td>
            <td class="text-right mono ${pctColor} fw-bold">${fmt.pct(m.pctAprovado)}</td>
            <td class="text-center">${trend || '<span class="trend-flat">–</span>'}</td>
        </tr>`;
    }).join('');

    // Totais
    const totQtdApres = meses.reduce((s,m) => s + m.qtdApresentada, 0);
    const totQtdAprov = meses.reduce((s,m) => s + m.qtdAprovada, 0);
    const totQtdGlos  = meses.reduce((s,m) => s + m.qtdGlosada, 0);
    const totValApres = meses.reduce((s,m) => s + m.valApresentado, 0);
    const totValAprov = meses.reduce((s,m) => s + m.valAprovado, 0);
    const totValGlos  = meses.reduce((s,m) => s + m.valGlosado, 0);
    const pctGeral    = totQtdApres > 0 ? (totQtdAprov / totQtdApres * 100) : 0;

    tfoot.innerHTML = `<tr>
        <td><strong>TOTAL GERAL</strong></td>
        <td class="text-right mono">${fmt.numero(totQtdApres)}</td>
        <td class="text-right mono">${fmt.numero(totQtdAprov)}</td>
        <td class="text-right mono">${fmt.numero(totQtdGlos)}</td>
        <td class="text-right mono">${fmt.moeda(totValApres)}</td>
        <td class="text-right mono">${fmt.moeda(totValAprov)}</td>
        <td class="text-right mono">${fmt.moeda(totValGlos)}</td>
        <td class="text-right mono">${fmt.pct(pctGeral)}</td>
        <td></td>
    </tr>`;

    // KPIs faturamento
    const mediaApres = meses.length > 0 ? totValApres / meses.length : 0;
    const mediaAprov = meses.length > 0 ? totValAprov / meses.length : 0;
    setEl('kpiMediaApres', fmt.moeda(mediaApres));
    setEl('kpiMediaAprov', fmt.moeda(mediaAprov));
    setEl('kpiProjecaoAnual', fmt.moeda(mediaAprov * 12));

    if (meses.length >= 2) {
        const cresc = ((meses[meses.length-1].valAprovado - meses[0].valAprovado) / meses[0].valAprovado * 100);
        const crescEl = document.getElementById('kpiCrescimento');
        if (crescEl) {
            crescEl.textContent = (cresc >= 0 ? '+' : '') + fmt.pct(cresc);
            crescEl.className = 'kpi-value ' + (cresc >= 0 ? 'text-green' : 'text-red');
        }
    }

    // Busca
    bindSearch('searchFaturamento', 'tableFaturamento');
}

/* =========================================================
   DASHBOARD UNIDADES (UNIFICADO COM EFICIÊNCIA)
   ========================================================= */
let UNIDADES_SORT_ORDER = 'valAprovado';

window.toggleSortUnidades = function(field) {
    UNIDADES_SORT_ORDER = field;
    const d = APP_STATE.filteredData || APP_STATE.data;
    if (d) {
        renderDashboardUnidades(d);
    }
};

function applyUnidadesFilters() {
    const searchEl = document.getElementById('searchUnidade');
    const statusEl = document.getElementById('filterEficienciaStatus');
    const q = (searchEl ? searchEl.value : '').trim().toLowerCase();
    const statusVal = statusEl ? statusEl.value : 'all';

    document.querySelectorAll('#unidadeCardGrid .unidade-card').forEach(card => {
        const textMatch = !q || card.textContent.toLowerCase().includes(q);
        const badge = card.querySelector('.status-badge-cell');
        const statusMatch = statusVal === 'all' || (badge && badge.textContent.toUpperCase().includes(statusVal.toUpperCase()));
        card.style.display = (textMatch && statusMatch) ? '' : 'none';
    });

    document.querySelectorAll('#tableEficiencia tbody tr').forEach(row => {
        const textMatch = !q || row.textContent.toLowerCase().includes(q);
        const badge = row.querySelector('.status-badge-cell');
        const statusMatch = statusVal === 'all' || (badge && badge.textContent.toUpperCase().includes(statusVal.toUpperCase()));
        row.style.display = (textMatch && statusMatch) ? '' : 'none';
    });
}

function renderDashboardUnidades(d) {
    const grid = document.getElementById('unidadeCardGrid');
    if (!grid) return;

    const sortedCards = [...d.unidades].sort((a,b) => b.valAprovado - a.valAprovado);

    grid.innerHTML = sortedCards.map(u => {
        const s = classificarStatus(u.pctAprovacaoVal);
        const statusCardClass = {
            'EXCELENTE': 'status-excelente-card',
            'BOA':       'status-boa-card',
            'REGULAR':   'status-regular-card',
            'CRITICA':   'status-critica-card'
        }[s.status];

        return `<div class="unidade-card ${statusCardClass}" onclick="abrirUnidadeDetalhe('${u.id}')">
            <div class="unidade-card-name">${u.nome}</div>
            <div class="unidade-card-stats">
                <div class="u-stat"><span class="u-stat-label">Aprovado</span><span class="u-stat-value text-green">${fmt.moeda(u.valAprovado)}</span></div>
                <div class="u-stat"><span class="u-stat-label">% Qtd</span><span class="u-stat-value">${fmt.pct(u.pctAprovacaoQtd)}</span></div>
                <div class="u-stat"><span class="u-stat-label">Status</span><span class="u-stat-value"><span class="status-badge-cell ${s.cls}" style="font-size:.65rem">${s.label}</span></span></div>
            </div>
        </div>`;
    }).join('');

    const tbody = document.getElementById('tbodyEficiencia');
    if (tbody) {
        const thAprovado = document.getElementById('thUnidadeValAprovado');
        const thPctAprov = document.getElementById('thUnidadePctAprovacao');
        if (thAprovado && thPctAprov) {
            const iconAprovado = thAprovado.querySelector('i');
            const iconPctAprov = thPctAprov.querySelector('i');

            if (UNIDADES_SORT_ORDER === 'pctAprovacao') {
                if (iconPctAprov) iconPctAprov.style.opacity = '1';
                if (iconAprovado) iconAprovado.style.opacity = '0.3';
                thPctAprov.style.color = '#1565C0';
                thAprovado.style.color = '';
            } else {
                if (iconPctAprov) iconPctAprov.style.opacity = '0.3';
                if (iconAprovado) iconAprovado.style.opacity = '1';
                thPctAprov.style.color = '';
                thAprovado.style.color = '#1565C0';
            }
        }

        const sortedTable = [...d.unidades];
        if (UNIDADES_SORT_ORDER === 'pctAprovacao') {
            sortedTable.sort((a, b) => (b.pctAprovacaoVal || 0) - (a.pctAprovacaoVal || 0));
        } else {
            sortedTable.sort((a, b) => b.valAprovado - a.valAprovado);
        }

        tbody.innerHTML = sortedTable.map((u, i) => {
            const s = classificarStatus(u.pctAprovacaoVal);
            const pctQtd = u.pctAprovacaoQtd;
            const pctVal = u.pctAprovacaoVal;

            const pctBarQtd = `<div class="pct-bar-wrap">
                <div class="pct-bar"><div class="pct-bar-fill ${s.fillCls}" style="width:${Math.min(pctQtd,100)}%"></div></div>
                <span class="${pctQtd < 95 ? 'text-red fw-bold' : ''}">${fmt.pct(pctQtd)}</span>
            </div>`;

            const rankClass = i === 0 ? 'rank-1' : i === 1 ? 'rank-2' : i === 2 ? 'rank-3' : '';

            return `<tr onclick="abrirUnidadeDetalhe('${u.id}')" style="cursor: pointer;" title="Clique para ver evolução mensal da unidade">
                <td class="text-center" data-label="Ranking"><span class="${rankClass}">${i+1}º</span></td>
                <td data-label="Unidade"><strong>${u.nome}</strong><button type="button" class="btn-unit-raiox-inline" onclick="event.stopPropagation(); if (window.ExploradorModule) ExploradorModule.openEntity('unidade', '${u.id}');" title="Abrir Rastreio 360° desta unidade"><i class="fas fa-crosshairs"></i> Rastreio 360°</button><br><span class="text-muted" style="font-size:.7rem;">${u.tipo || ''} ${u.cnes ? '· CNES: ' + u.cnes : ''}</span></td>
                <td class="text-right mono" data-label="Qtd. Apresentada">${fmt.numero(u.qtdApresentada)}</td>
                <td class="text-right mono" data-label="Qtd. Aprovada">${fmt.numero(u.qtdAprovada)}</td>
                <td class="text-right" data-label="% Aprovação (Qtd)">${pctBarQtd}</td>
                <td class="text-right mono" data-label="Valor Apresentado">${fmt.moeda(u.valApresentado)}</td>
                <td class="text-right mono fw-bold" data-label="Valor Aprovado">${fmt.moeda(u.valAprovado)}</td>
                <td class="text-right mono ${pctVal < 95 ? 'text-red fw-bold' : pctVal >= 99 ? 'text-green' : ''}" data-label="% Financeiro">${fmt.pct(pctVal)}</td>
                <td class="text-right mono text-red" data-label="Glosa (R$)">${fmt.moeda(u.valGlosado)}</td>
                <td class="text-center" data-label="Status"><span class="status-badge-cell ${s.cls}">${s.label}</span></td>
            </tr>`;
        }).join('');
    }

    const search = document.getElementById('searchUnidade');
    if (search) {
        const currentValue = search.value;
        const newSearch = search.cloneNode(true);
        newSearch.value = currentValue;
        search.parentNode.replaceChild(newSearch, search);

        const debouncedUnidadeSearch = (typeof debounce === 'function' ? debounce : (fn) => fn)(applyUnidadesFilters, 250);
        newSearch.addEventListener('input', debouncedUnidadeSearch);
    }

    const statusSel = document.getElementById('filterEficienciaStatus');
    if (statusSel) {
        statusSel.onchange = applyUnidadesFilters;
    }

    applyUnidadesFilters();
}

function abrirUnidadeDetalhe(unidadeId) {
    const d = APP_STATE.data;
    if (!d) return;
    const u = d.unidades.find(u => u.id === unidadeId);
    if (!u) return;

    const s = classificarStatus(u.pctAprovacaoVal);

    setEl('detalheUnidadeNome', u.nome);
    setEl('dQtdApres',  fmt.numero(u.qtdApresentada));
    setEl('dQtdAprov',  fmt.numero(u.qtdAprovada));
    setEl('dQtdGlos',   fmt.numero(u.qtdGlosada));
    setEl('dValAprov',  fmt.moeda(u.valAprovado));
    setEl('dPctAprov',  fmt.pct(u.pctAprovacaoVal));

    const badge = document.getElementById('detalheStatusBadge');
    if (badge) {
        badge.className = `status-badge-cell ${s.cls}`;
        badge.textContent = s.label;
    }

    document.getElementById('unidadeSelector').classList.add('hidden');
    document.getElementById('unidadeDetalhe').classList.remove('hidden');

    setTimeout(() => ChartModule.renderUnidadeDetalhe(unidadeId, d), 80);
}

document.addEventListener('click', e => {
    if (e.target.id === 'btnVoltarUnidades') {
        document.getElementById('unidadeDetalhe').classList.add('hidden');
        document.getElementById('unidadeSelector').classList.remove('hidden');
    }
});

/* =========================================================
   DASHBOARD PROCEDIMENTOS
   ========================================================= */
window.toggleProcDetails = function(procCode) {
    const detailsRow = document.getElementById('details-proc-' + procCode);
    const icon = document.getElementById('icon-proc-' + procCode);
    if (detailsRow) {
        const isHidden = detailsRow.classList.contains('hidden');
        if (isHidden) {
            detailsRow.classList.remove('hidden');
            if (icon) icon.style.transform = 'rotate(90deg)';
        } else {
            detailsRow.classList.add('hidden');
            if (icon) icon.style.transform = 'rotate(0deg)';
        }
    }
};

let PROCEDIMENTO_SORT_ORDER = 'valAprovado';

window.toggleSortProcedimentos = function(field) {
    PROCEDIMENTO_SORT_ORDER = field;
    const d = APP_STATE.filteredData || APP_STATE.data;
    if (d) {
        renderDashboardProcedimentos(d);
    }
};

window.switchProcDetailTab = function(procCode, tab) {
    const safeKey = String(procCode || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const paneUni = document.getElementById('proc-pane-unidades-' + safeKey);
    const paneCbo = document.getElementById('proc-pane-cbos-' + safeKey);
    const tabUni = document.getElementById('proc-tab-unidades-' + safeKey);
    const tabCbo = document.getElementById('proc-tab-cbos-' + safeKey);
    if (paneUni && paneCbo) {
        paneUni.classList.toggle('hidden', tab !== 'unidades');
        paneCbo.classList.toggle('hidden', tab !== 'cbos');
    }
    if (tabUni && tabCbo) {
        tabUni.classList.toggle('active', tab === 'unidades');
        tabCbo.classList.toggle('active', tab === 'cbos');
    }
};

function resolveItemUnidadesList(item, allUnits) {
    if (Array.isArray(item.unidades) && item.unidades.length > 0) {
        return item.unidades;
    }
    if (item && item.valoresPorUnidade && typeof item.valoresPorUnidade === 'object') {
        const lookup = new Map((allUnits || []).map(u => [String(u.id), u]));
        return Object.entries(item.valoresPorUnidade)
            .map(([uId, v]) => {
                const u = lookup.get(String(uId));
                return {
                    uId,
                    cnes: u ? String(u.cnes || '') : uId.replace(/^u_/, ''),
                    nome: u ? String(u.nome || uId) : uId,
                    qtdAprovada: Number(v.qtdAprovada || 0),
                    valAprovado: Number(v.valAprovado || 0),
                    valGlosado: Number(v.valGlosado || 0)
                };
            })
            .filter(u => u.qtdAprovada > 0 || u.valAprovado > 0)
            .sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));
    }
    return [];
}

function renderDashboardProcedimentos(d) {
    const tbody = document.getElementById('tbodyProcedimentos');
    if (!tbody || !d.procedimentos.length) return;

    // Atualizar visual do cabeçalho ativo
    const thAprovado = document.getElementById('thValAprovado');
    const thUnitario = document.getElementById('thValUnitario');
    if (thAprovado && thUnitario) {
        const iconAprovado = thAprovado.querySelector('i');
        const iconUnitario = thUnitario.querySelector('i');
        
        if (PROCEDIMENTO_SORT_ORDER === 'valUnitario') {
            if (iconUnitario) iconUnitario.style.opacity = '1';
            if (iconAprovado) iconAprovado.style.opacity = '0.3';
            thUnitario.style.color = '#1565C0';
            thAprovado.style.color = '';
        } else {
            if (iconUnitario) iconUnitario.style.opacity = '0.3';
            if (iconAprovado) iconAprovado.style.opacity = '1';
            thUnitario.style.color = '';
            thAprovado.style.color = '#1565C0';
        }
    }

    // Garantir que todos os procedimentos utilizam valores fidedignos da tabela oficial SIGTAP
    enrichProcedimentosWithSigtap(d.procedimentos);

    // Ordenar cópia do array
    let sortedProcs = [...d.procedimentos];
    if (PROCEDIMENTO_SORT_ORDER === 'valUnitario') {
        sortedProcs.sort((a, b) => (b.valUnitario || 0) - (a.valUnitario || 0));
    } else {
        sortedProcs.sort((a, b) => b.valAprovado - a.valAprovado);
    }

    const total = sortedProcs.reduce((s, p) => s + p.valAprovado, 0);

    tbody.innerHTML = sortedProcs.map((p, i) => {
        const pct = total > 0 ? (p.valAprovado / total * 100) : 0;
        const barW = Math.min(pct * 3, 100);
        const safeKey = String(p.codigo || '').replace(/[^a-zA-Z0-9_-]/g, '');
        const procUnidades = resolveItemUnidadesList(p, d.unidades);

        return `<tr class="proc-row" onclick="toggleProcDetails('${p.codigo}')" style="cursor: pointer;">
            <td class="text-center fw-bold"><i id="icon-proc-${p.codigo}" class="fas fa-chevron-right" style="transition: transform 0.2s; margin-right: 6px;"></i>${i+1}</td>
            <td class="table-code" style="font-size:.75rem; white-space: nowrap;">${p.codigo.replace(/-/g, '\u2011')}</td>
            <td>
                <div><strong>${p.descricao}</strong></div>
                ${(p.financiamento || p.complexidade) ? `
                <div style="margin-top: 4px; display: inline-flex; gap: 6px; flex-wrap: wrap; align-items: center;">
                    ${p.financiamento ? `<span class="badge" style="font-size: 0.68rem; padding: 2px 6px; background: #fef7e0; color: #b06000; border: 1px solid #feefc3; border-radius: 4px; font-weight: 600; cursor: help;" title="${getFinanciamentoTooltip(p.financiamento)}"><i class="fas fa-coins" style="margin-right: 3px; font-size: 0.65rem;"></i>${p.financiamento}</span>` : ''}
                    ${p.complexidade ? `<span class="badge" style="font-size: 0.68rem; padding: 2px 6px; background: #f1f3f4; color: #5f6368; border-radius: 4px; font-weight: 500; cursor: help;" title="${getComplexidadeTooltip(p.complexidade)}">${p.complexidade}</span>` : ''}
                </div>` : ''}
            </td>
            <td class="text-right mono">${fmt.numero(p.qtdAprovada)}</td>
            <td class="text-right mono fw-bold">${fmt.moeda(p.valAprovado)}</td>
            <td class="text-right mono" title="Valor Unitário Ambulatorial Oficial da Tabela SIGTAP (VL_SA): ${fmt.moeda(p.valUnitario || 0)}">${fmt.moeda(p.valUnitario || 0)}</td>
            <td class="text-right mono">${fmt.pct(pct)}</td>
            <td class="text-center">
                <div style="height:6px;background:#E2E8F0;border-radius:3px;width:80px;display:inline-block;">
                    <div style="height:100%;width:${barW}%;background:#1565C0;border-radius:3px;"></div>
                </div>
            </td>
        </tr>
        <tr id="details-proc-${p.codigo}" class="hidden" style="background-color: #f8fafc;">
            <td colspan="8" style="padding: 12px 24px;">
                <div class="proc-details-container" style="border-left: 3px solid #1565C0; padding-left: 15px; text-align: left;">
                    <div class="argos-detail-header">
                        <div class="argos-detail-tabs">
                            <button type="button" id="proc-tab-unidades-${safeKey}" class="argos-detail-tab active" onclick="event.stopPropagation(); switchProcDetailTab('${p.codigo}', 'unidades')">
                                <i class="fas fa-hospital"></i> Unidades que Executaram (${procUnidades.length})
                            </button>
                            <button type="button" id="proc-tab-cbos-${safeKey}" class="argos-detail-tab" onclick="event.stopPropagation(); switchProcDetailTab('${p.codigo}', 'cbos')">
                                <i class="fas fa-user-md"></i> Profissões / CBO (${(p.cbos || []).length})
                            </button>
                        </div>
                        <button type="button" class="btn-open-raiox" onclick="event.stopPropagation(); if (window.ExploradorModule) ExploradorModule.openEntity('procedimento', '${p.codigo}');">
                            <i class="fas fa-crosshairs"></i> Abrir no Rastreio 360° (Mês a Mês)
                        </button>
                    </div>
                    <div id="proc-pane-unidades-${safeKey}">
                        ${procUnidades.length > 0 ? `
                        <table class="data-table" style="width: 100%; margin-top: 5px; font-size: 0.8rem; background: white; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                            <thead>
                                <tr style="background-color: #f1f5f9; border-bottom: 2px solid #e2e8f0;">
                                    <th style="padding: 6px 12px; text-align: left; background: #e2e8f0; color: #1e293b;">Unidade / CNES</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Quantidade Aprovada</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Valor Aprovado</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">% do Procedimento</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${procUnidades.map(u => {
                                    const uPct = p.valAprovado > 0 ? (u.valAprovado / p.valAprovado * 100) : (p.qtdAprovada > 0 ? (u.qtdAprovada / p.qtdAprovada * 100) : 0);
                                    return `
                                    <tr style="border-bottom: 1px solid #f1f5f9;">
                                        <td style="padding: 6px 12px; text-align: left;"><strong>${u.nome}</strong>${u.cnes ? ` <span class="text-muted" style="font-size:0.72rem;">· CNES ${u.cnes}</span>` : ''}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.numero(u.qtdAprovada)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono fw-bold">${fmt.moeda(u.valAprovado)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.pct(uPct)}</td>
                                    </tr>`;
                                }).join('')}
                            </tbody>
                        </table>
                        ` : `<p style="margin: 0; color: #64748b; font-style: italic; font-size: 0.8rem;">Nenhuma unidade detalhada disponível para este procedimento.</p>`}
                    </div>
                    <div id="proc-pane-cbos-${safeKey}" class="hidden">
                        ${p.cbos && p.cbos.length > 0 ? `
                        <table class="data-table" style="width: 100%; margin-top: 5px; font-size: 0.8rem; background: white; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                            <thead>
                                <tr style="background-color: #f1f5f9; border-bottom: 2px solid #e2e8f0;">
                                    <th style="padding: 6px 12px; text-align: left; background: #e2e8f0; color: #1e293b;">Profissão / CBO</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Quantidade Aprovada</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Valor Aprovado</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">% do Faturamento</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${p.cbos.map(c => {
                                    const cboPct = p.valAprovado > 0 ? (c.valAprovado / p.valAprovado * 100) : 0;
                                    return `
                                    <tr style="border-bottom: 1px solid #f1f5f9;">
                                        <td style="padding: 6px 12px; text-align: left;"><strong>CBO ${c.codigo}</strong> — ${c.descricao}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.numero(c.qtdAprovada)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono fw-bold">${fmt.moeda(c.valAprovado)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.pct(cboPct)}</td>
                                    </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                        ` : `<p style="margin: 0; color: #64748b; font-style: italic; font-size: 0.8rem;">Nenhum profissional registrado realizando este procedimento.</p>`}
                    </div>
                </div>
            </td>
        </tr>`;
    }).join('');

    bindSearch('searchProc', 'tableProcedimentos');
    
    // Reaplicar filtros se houver ao re-renderizar (ex: ordenação)
    setTimeout(() => {
        const searchProc = document.getElementById('searchProc');
        if (searchProc && searchProc.value) {
            searchProc.dispatchEvent(new Event('input'));
        }
        const filterSubgrupo = document.getElementById('filterSubgrupoPDF');
        if (filterSubgrupo && filterSubgrupo.value) {
            filterSubgrupo.dispatchEvent(new Event('change'));
        }
    }, 10);
}

/* =========================================================
   DASHBOARD CBO (PROFISSÕES)
   ========================================================= */
window.toggleCboDetails = function(cboCode) {
    const detailsRow = document.getElementById('details-cbo-' + cboCode);
    const icon = document.getElementById('icon-cbo-' + cboCode);
    if (detailsRow) {
        const isHidden = detailsRow.classList.contains('hidden');
        if (isHidden) {
            detailsRow.classList.remove('hidden');
            if (icon) icon.style.transform = 'rotate(90deg)';
        } else {
            detailsRow.classList.add('hidden');
            if (icon) icon.style.transform = 'rotate(0deg)';
        }
    }
};

window.switchCboDetailTab = function(cboCode, tab) {
    const safeKey = String(cboCode || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const paneUni = document.getElementById('cbo-pane-unidades-' + safeKey);
    const paneProc = document.getElementById('cbo-pane-procedimentos-' + safeKey);
    const tabUni = document.getElementById('cbo-tab-unidades-' + safeKey);
    const tabProc = document.getElementById('cbo-tab-procedimentos-' + safeKey);
    if (paneUni && paneProc) {
        paneUni.classList.toggle('hidden', tab !== 'unidades');
        paneProc.classList.toggle('hidden', tab !== 'procedimentos');
    }
    if (tabUni && tabProc) {
        tabUni.classList.toggle('active', tab === 'unidades');
        tabProc.classList.toggle('active', tab === 'procedimentos');
    }
};

function renderDashboardCbo(d) {
    const tbody = document.getElementById('tbodyCbo');
    if (!tbody || !d.cbos || !d.cbos.length) return;

    const total = d.cbos.reduce((s, c) => s + c.valAprovado, 0);

    tbody.innerHTML = d.cbos.map((c, i) => {
        const pct = total > 0 ? (c.valAprovado / total * 100) : 0;
        const barW = Math.min(pct * 3, 100);
        const safeKey = String(c.codigo || '').replace(/[^a-zA-Z0-9_-]/g, '');
        const cboUnidades = resolveItemUnidadesList(c, d.unidades);

        return `<tr class="cbo-row" onclick="toggleCboDetails('${c.codigo}')" style="cursor: pointer;">
            <td class="text-center fw-bold"><i id="icon-cbo-${c.codigo}" class="fas fa-chevron-right" style="transition: transform 0.2s; margin-right: 6px;"></i>${i+1}</td>
            <td class="table-code" style="font-size:.75rem">CBO ${c.codigo}</td>
            <td><strong>${c.descricao}</strong></td>
            <td class="text-right mono">${fmt.numero(c.qtdAprovada)}</td>
            <td class="text-right mono fw-bold">${fmt.moeda(c.valAprovado)}</td>
            <td class="text-right mono">${fmt.pct(pct)}</td>
            <td class="text-center">
                <div style="height:6px;background:#E2E8F0;border-radius:3px;width:80px;display:inline-block;">
                    <div style="height:100%;width:${barW}%;background:#1565C0;border-radius:3px;"></div>
                </div>
            </td>
        </tr>
        <tr id="details-cbo-${c.codigo}" class="hidden" style="background-color: #f8fafc;">
            <td colspan="7" style="padding: 12px 24px;">
                <div class="cbo-details-container" style="border-left: 3px solid #1565C0; padding-left: 15px; text-align: left;">
                    <div class="argos-detail-header">
                        <div class="argos-detail-tabs">
                            <button type="button" id="cbo-tab-unidades-${safeKey}" class="argos-detail-tab active" onclick="event.stopPropagation(); switchCboDetailTab('${c.codigo}', 'unidades')">
                                <i class="fas fa-hospital"></i> Unidades com Produção (${cboUnidades.length})
                            </button>
                            <button type="button" id="cbo-tab-procedimentos-${safeKey}" class="argos-detail-tab" onclick="event.stopPropagation(); switchCboDetailTab('${c.codigo}', 'procedimentos')">
                                <i class="fas fa-stethoscope"></i> Procedimentos Realizados (${(c.procedimentos || []).length})
                            </button>
                        </div>
                        <button type="button" class="btn-open-raiox" onclick="event.stopPropagation(); if (window.ExploradorModule) ExploradorModule.openEntity('cbo', '${c.codigo}');">
                            <i class="fas fa-crosshairs"></i> Abrir no Rastreio 360° (Mês a Mês)
                        </button>
                    </div>
                    <div id="cbo-pane-unidades-${safeKey}">
                        ${cboUnidades.length > 0 ? `
                        <table class="data-table" style="width: 100%; margin-top: 5px; font-size: 0.8rem; background: white; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                            <thead>
                                <tr style="background-color: #f1f5f9; border-bottom: 2px solid #e2e8f0;">
                                    <th style="padding: 6px 12px; text-align: left; background: #e2e8f0; color: #1e293b;">Unidade / CNES</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Quantidade Aprovada</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Valor Aprovado</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">% do CBO</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${cboUnidades.map(u => {
                                    const uPct = c.valAprovado > 0 ? (u.valAprovado / c.valAprovado * 100) : (c.qtdAprovada > 0 ? (u.qtdAprovada / c.qtdAprovada * 100) : 0);
                                    return `
                                    <tr style="border-bottom: 1px solid #f1f5f9;">
                                        <td style="padding: 6px 12px; text-align: left;"><strong>${u.nome}</strong>${u.cnes ? ` <span class="text-muted" style="font-size:0.72rem;">· CNES ${u.cnes}</span>` : ''}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.numero(u.qtdAprovada)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono fw-bold">${fmt.moeda(u.valAprovado)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.pct(uPct)}</td>
                                    </tr>`;
                                }).join('')}
                            </tbody>
                        </table>
                        ` : `<p style="margin: 0; color: #64748b; font-style: italic; font-size: 0.8rem;">Nenhuma unidade detalhada disponível para este CBO.</p>`}
                    </div>
                    <div id="cbo-pane-procedimentos-${safeKey}" class="hidden">
                        ${c.procedimentos && c.procedimentos.length > 0 ? `
                        <table class="data-table" style="width: 100%; margin-top: 5px; font-size: 0.8rem; background: white; border-radius: 4px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                            <thead>
                                <tr style="background-color: #f1f5f9; border-bottom: 2px solid #e2e8f0;">
                                    <th style="padding: 6px 12px; text-align: left; background: #e2e8f0; color: #1e293b;">Procedimento</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Quantidade Aprovada</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Valor Aprovado</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">Valor Unitário</th>
                                    <th style="padding: 6px 12px; text-align: right; background: #e2e8f0; color: #1e293b;">% do Faturamento do CBO</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${c.procedimentos.map(p => {
                                    const procPct = c.valAprovado > 0 ? (p.valAprovado / c.valAprovado * 100) : 0;
                                    const cleanCode = String(p.codigo).replace(/\D/g, '');
                                    const sigtapItem = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : null;
                                    const valUnit = (sigtapItem && sigtapItem.vl_sa !== undefined) ? Number(sigtapItem.vl_sa) : (p.valUnitario !== undefined ? Number(p.valUnitario) : (p.qtdAprovada > 0 ? (p.valAprovado / p.qtdAprovada) : 0));
                                    return `
                                    <tr style="border-bottom: 1px solid #f1f5f9;">
                                        <td style="padding: 6px 12px; text-align: left;"><strong style="white-space: nowrap;">${p.codigo}</strong> — ${p.descricao}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.numero(p.qtdAprovada)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono fw-bold">${fmt.moeda(p.valAprovado)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono" title="Valor Unitário Ambulatorial Oficial SIGTAP">${fmt.moeda(valUnit)}</td>
                                        <td style="padding: 6px 12px; text-align: right;" class="mono">${fmt.pct(procPct)}</td>
                                    </tr>
                                    `;
                                }).join('')}
                            </tbody>
                        </table>
                        ` : `<p style="margin: 0; color: #64748b; font-style: italic; font-size: 0.8rem;">Nenhum procedimento registrado para esta CBO.</p>`}
                    </div>
                </div>
            </td>
        </tr>`;
    }).join('');

    bindSearch('searchCbo', 'tableCbo');
}

/* =========================================================
   DASHBOARD GLOSAS
   ========================================================= */
function renderDashboardGlosas(d) {
    if (typeof window !== 'undefined' && window.GlosasModule && typeof window.GlosasModule.render === 'function') {
        window.GlosasModule.render(d);
        return;
    }

    const r = d.resumo;
    setEl('gKpiValGlosado', fmt.moeda(r.valGlosado));
    setEl('gKpiQtdGlosada', fmt.numero(r.qtdGlosada));
    setEl('gKpiTaxa',       fmt.pct(r.pctGlosaQtd));

    const comGlosa = d.unidades.filter(u => u.valGlosado > 0);
    setEl('gKpiUnidades', comGlosa.length);

    // Tabela de glosas
    const tbody = document.getElementById('tbodyGlosas');
    if (!tbody) return;

    const sorted = [...comGlosa].sort((a,b) => b.valGlosado - a.valGlosado);
    const totalGlos = sorted.reduce((s, u) => s + u.valGlosado, 0);

    tbody.innerHTML = sorted.map((u, i) => {
        const pct = totalGlos > 0 ? (u.valGlosado / totalGlos * 100) : 0;
        const impacto = u.valApresentado > 0 ? (u.valGlosado / u.valApresentado * 100) : 0;
        return `<tr>
            <td class="text-center">${i+1}</td>
            <td><strong>${u.nome}</strong></td>
            <td class="text-right mono">${fmt.numero(u.qtdGlosada)}</td>
            <td class="text-right mono text-red fw-bold">${fmt.moeda(u.valGlosado)}</td>
            <td class="text-right mono">${fmt.pct(pct)}</td>
            <td class="text-center">
                <div class="pct-bar-wrap" style="justify-content:center">
                    <div class="pct-bar" style="width:80px"><div class="pct-bar-fill fill-critical" style="width:${Math.min(impacto*5,100)}%"></div></div>
                    <span class="${impacto > 5 ? 'text-red fw-bold' : ''}">${fmt.pct(impacto)}</span>
                </div>
            </td>
        </tr>`;
    }).join('');

    // Heatmap
    renderHeatmapGlosas(d);
}

function renderHeatmapGlosas(d) {
    const container = document.getElementById('heatmapGlosas');
    if (!container) return;

    const meses = d.faturamentoMensal.map(m => m.nomeMes);
    const comGlosa = d.unidades.filter(u => u.valGlosado > 0).slice(0, 10);

    if (!comGlosa.length || !meses.length) {
        container.innerHTML = '<p class="text-muted" style="padding:16px">Sem dados de glosa disponíveis.</p>';
        return;
    }

    const maxGlosa = Math.max(...comGlosa.map(u => u.valGlosado));

    let html = '<table class="heatmap-table"><thead><tr><th>Unidade</th>';
    meses.forEach(m => { html += `<th>${m}</th>`; });
    html += '</tr></thead><tbody>';

    comGlosa.forEach(u => {
        html += `<tr><td style="text-align:left;font-weight:600">${u.nome.length > 25 ? u.nome.substring(0,23)+'…' : u.nome}</td>`;
        meses.forEach(m => {
            // Buscar o valor real de glosa da unidade para o mês específico
            const val = (u.glosaPorMes && u.glosaPorMes[m]) ? u.glosaPorMes[m] : 0;
            const intensity = maxGlosa > 0 ? val / maxGlosa : 0;
            const r = Math.round(198 + (intensity * 30));
            const g = Math.round(255 - (intensity * 230));
            const b = Math.round(255 - (intensity * 255));
            const textColor = intensity > 0.5 ? '#fff' : '#333';
            html += `<td class="heatmap-cell" style="background:rgb(${r},${g},${b});color:${textColor}">${val > 0 ? 'R$' + val.toFixed(0) : '–'}</td>`;
        });
        html += '</tr>';
    });

    html += '</tbody></table>';
    container.innerHTML = html;
}

/* =========================================================
   DASHBOARD AUDITORIA
   ========================================================= */
function renderDashboardAuditoria(d) {
    const alertas = gerarAlertasAuditoria(d);
    const grid = document.getElementById('alertasAuditoria');
    const tbody = document.getElementById('tbodyAuditoria');

    if (grid) {
        grid.innerHTML = alertas.map(a => `
            <div class="alerta-card alerta-${a.severidade.toLowerCase()}">
                <div class="alerta-icon"><i class="${a.icone}"></i></div>
                <div class="alerta-body">
                    <div class="alerta-title">${a.titulo}</div>
                    <div class="alerta-desc">${a.descricao}</div>
                    ${a.unidade ? `<div class="alerta-unidade"><i class="fas fa-hospital"></i> ${a.unidade}</div>` : ''}
                </div>
            </div>
        `).join('');
    }

    if (tbody) {
        tbody.innerHTML = alertas.map(a => `<tr>
            <td><span class="status-badge-cell ${a.badgeCls}">${a.severidadeLabel}</span></td>
            <td>${a.tipo}</td>
            <td>${a.unidade || '—'}</td>
            <td>${a.competencia || d.competencia || '—'}</td>
            <td>${a.descricao}</td>
            <td class="text-right mono ${a.valor > 0 ? 'text-red' : ''}">${a.valor > 0 ? fmt.moeda(a.valor) : '—'}</td>
        </tr>`).join('');
    }
}

function gerarAlertasAuditoria(d) {
    const alertas = [];

    d.unidades.forEach(u => {
        const s = classificarStatus(u.pctAprovacaoVal);

        if (s.status === 'CRITICA') {
            alertas.push({
                severidade: 'CRITICO', severidadeLabel: '🔴 Crítico', badgeCls: 'badge-critica',
                icone: 'fas fa-times-circle',
                tipo: 'Taxa de Aprovação Crítica',
                titulo: `❌ Glosa Crítica — ${u.nome}`,
                descricao: `Taxa de aprovação financeira de ${fmt.pct(u.pctAprovacaoVal)}, abaixo do mínimo aceitável de 95%.`,
                unidade: u.nome, competencia: d.competencia,
                valor: u.valGlosado
            });
        }

        if (s.status === 'REGULAR') {
            alertas.push({
                severidade: 'ATENCAO', severidadeLabel: '🟠 Atenção', badgeCls: 'badge-regular',
                icone: 'fas fa-exclamation-triangle',
                tipo: 'Taxa de Aprovação Regular',
                titulo: `⚠️ Atenção — ${u.nome}`,
                descricao: `Taxa de aprovação financeira de ${fmt.pct(u.pctAprovacaoVal)}, entre 95% e 97%. Recomenda-se revisão.`,
                unidade: u.nome, competencia: d.competencia,
                valor: u.valGlosado
            });
        }

        if (u.qtdAprovada === 0 && u.qtdApresentada > 100) {
            alertas.push({
                severidade: 'CRITICO', severidadeLabel: '🔴 Crítico', badgeCls: 'badge-critica',
                icone: 'fas fa-ban',
                tipo: 'Produção Zerada',
                titulo: `🚫 Produção Zerada — ${u.nome}`,
                descricao: `Unidade apresentou ${fmt.numero(u.qtdApresentada)} procedimentos mas não teve nenhum aprovado financeiramente.`,
                unidade: u.nome, competencia: d.competencia,
                valor: u.valApresentado
            });
        }

        if (u.pctDoTotal > 40) {
            alertas.push({
                severidade: 'MODERADO', severidadeLabel: '🟡 Moderado', badgeCls: 'badge-boa',
                icone: 'fas fa-chart-pie',
                tipo: 'Concentração de Produção',
                titulo: `📊 Alta Concentração — ${u.nome}`,
                descricao: `Unidade concentra ${fmt.pct(u.pctDoTotal)} do faturamento total aprovado, indicando alta dependência produtiva.`,
                unidade: u.nome, competencia: d.competencia,
                valor: u.valAprovado
            });
        }
    });

    // Verificar crescimento anormal de glosa
    if (d.faturamentoMensal.length >= 2) {
        const meses = d.faturamentoMensal;
        const ultimo = meses[meses.length - 1];
        const penultimo = meses[meses.length - 2];
        if (penultimo.valGlosado > 0) {
            const crescGlosa = ((ultimo.valGlosado - penultimo.valGlosado) / penultimo.valGlosado * 100);
            if (crescGlosa > 200) {
                alertas.push({
                    severidade: 'CRITICO', severidadeLabel: '🔴 Crítico', badgeCls: 'badge-critica',
                    icone: 'fas fa-chart-line',
                    tipo: 'Crescimento Anormal de Glosa',
                    titulo: `📈 Crescimento Anormal de Glosa`,
                    descricao: `O valor glosado em ${ultimo.nomeMes} cresceu ${fmt.pct(crescGlosa)} em relação ao mês anterior. Requer investigação imediata.`,
                    unidade: 'Geral', competencia: ultimo.nomeMes,
                    valor: ultimo.valGlosado
                });
            }
        }
    }

    if (!alertas.length) {
        alertas.push({
            severidade: 'OK', severidadeLabel: '✅ Normal', badgeCls: 'badge-excelente',
            icone: 'fas fa-check-circle',
            tipo: 'Sistema Normal',
            titulo: '✅ Produção dentro do padrão',
            descricao: 'Nenhuma irregularidade significativa detectada no período analisado.',
            unidade: '', competencia: d.competencia, valor: 0
        });
    }

    return alertas;
}

/* =========================================================
   AUDITORIA - DIVERGÊNCIA DE QUANTITATIVOS
   ========================================================= */
window.switchAuditoriaTab = function(tab) {
    document.getElementById('tabAuditoriaGeral').classList.remove('active');
    document.getElementById('tabAuditoriaDivergencia').classList.remove('active');
    document.getElementById('tabAuditoriaGeral').style.borderBottomColor = 'transparent';
    document.getElementById('tabAuditoriaDivergencia').style.borderBottomColor = 'transparent';
    document.getElementById('tabAuditoriaGeral').style.color = 'var(--gray-500)';
    document.getElementById('tabAuditoriaDivergencia').style.color = 'var(--gray-500)';

    if (tab === 'geral') {
        document.getElementById('tabAuditoriaGeral').classList.add('active');
        document.getElementById('tabAuditoriaGeral').style.borderBottomColor = 'var(--sus-blue)';
        document.getElementById('tabAuditoriaGeral').style.color = 'var(--sus-blue)';
        document.getElementById('auditoriaViewGeral').style.display = 'block';
        document.getElementById('auditoriaViewDivergencia').style.display = 'none';
    } else {
        document.getElementById('tabAuditoriaDivergencia').classList.add('active');
        document.getElementById('tabAuditoriaDivergencia').style.borderBottomColor = 'var(--sus-blue)';
        document.getElementById('tabAuditoriaDivergencia').style.color = 'var(--sus-blue)';
        document.getElementById('auditoriaViewGeral').style.display = 'none';
        document.getElementById('auditoriaViewDivergencia').style.display = 'block';
        if (document.getElementById('filterDivergenciaSubgrupo').options.length <= 1) {
            popularFiltroSubgrupoDivergencia();
        }
    }
}

function popularFiltroSubgrupoDivergencia() {
    if (!window.datasets || window.datasets.length === 0) return;
    
    const subgrupos = new Set();
    window.datasets.forEach(ds => {
        if (ds.procedimentos) {
            ds.procedimentos.forEach(p => {
                if (p.codigo && p.codigo.length >= 4) {
                    const sub = p.codigo.substring(0, 4);
                    subgrupos.add(sub);
                }
            });
        }
    });

    const select = document.getElementById('filterDivergenciaSubgrupo');
    select.innerHTML = '<option value="all">Todos os Subgrupos</option>';
    
    Array.from(subgrupos).sort().forEach(sub => {
        select.innerHTML += `<option value="${sub}">Subgrupo ${sub}</option>`;
    });
}

window.calcularDivergencias = function() {
    if (!window.datasets || window.datasets.length < 2) {
        showToast('É necessário importar dados de pelo menos 2 competências diferentes para analisar divergências.', 'warn');
        return;
    }

    const minVar = parseFloat(document.getElementById('filterDivergenciaMinVar').value) || 30;
    const subgrupo = document.getElementById('filterDivergenciaSubgrupo').value;

    const monthMap = { 'JAN':1, 'FEV':2, 'MAR':3, 'ABR':4, 'MAI':5, 'JUN':6, 'JUL':7, 'AGO':8, 'SET':9, 'OUT':10, 'NOV':11, 'DEZ':12 };
    const sortedDatasets = [...window.datasets].sort((a, b) => {
        if (!a.competencia || !b.competencia) return 0;
        const [mA, aA] = a.competencia.split('/');
        const [mB, aB] = b.competencia.split('/');
        if (aA !== aB) return parseInt(aA) - parseInt(aB);
        const numA = monthMap[mA.toUpperCase()] || parseInt(mA) || 0;
        const numB = monthMap[mB.toUpperCase()] || parseInt(mB) || 0;
        return numA - numB;
    });

    const meses = sortedDatasets.map(d => d.competencia);
    const procMap = {};

    sortedDatasets.forEach((ds, dsIndex) => {
        if (!ds.procedimentos) return;
        ds.procedimentos.forEach(p => {
            if (subgrupo !== 'all' && (!p.codigo || !p.codigo.startsWith(subgrupo))) return;
            
            if (!procMap[p.codigo]) {
                procMap[p.codigo] = {
                    codigo: p.codigo,
                    descricao: p.descricao,
                    valores: new Array(meses.length).fill(0)
                };
            }
            procMap[p.codigo].valores[dsIndex] = p.qtdAprovada || 0;
        });
    });

    const divergencias = [];

    Object.values(procMap).forEach(p => {
        let soma = 0;
        p.valores.forEach(v => { soma += v; });

        const media = soma / (p.valores.length || 1);
        
        let temDivergencia = false;
        let variacoes = p.valores.map(v => {
            let varPct = 0;
            if (media === 0) {
                if (v > 0) varPct = 100;
            } else {
                varPct = ((v - media) / media) * 100;
            }
            if (Math.abs(varPct) >= minVar && (media >= 10 || v >= 10)) {
                temDivergencia = true;
            }
            return varPct;
        });

        if (temDivergencia) {
            let maxAbsVar = 0;
            let variacaoPrincipal = 0;
            variacoes.forEach(v => {
                if (Math.abs(v) > maxAbsVar) {
                    maxAbsVar = Math.abs(v);
                    variacaoPrincipal = v;
                }
            });

            divergencias.push({
                codigo: p.codigo,
                descricao: p.descricao,
                historico: p.valores,
                variacoes: variacoes,
                media: media,
                ultimoValor: p.valores[p.valores.length - 1],
                variacao: variacaoPrincipal
            });
        }
    });

    divergencias.sort((a, b) => Math.abs(b.variacao) - Math.abs(a.variacao));
    renderTableDivergencias(divergencias, meses, minVar);
}

function renderTableDivergencias(divergencias, meses, minVar) {
    window.divergenciasExportData = { divergencias, meses, minVar };
    window.divergenciasSort = window.divergenciasSort || { column: 'variacao', dir: 'desc' };
    
    _renderSortedDivergencias();
}

window.sortDivergencias = function(col) {
    if (window.divergenciasSort.column === col) {
        window.divergenciasSort.dir = window.divergenciasSort.dir === 'asc' ? 'desc' : 'asc';
    } else {
        window.divergenciasSort.column = col;
        window.divergenciasSort.dir = 'desc';
    }
    _renderSortedDivergencias();
}

function _renderSortedDivergencias() {
    const data = window.divergenciasExportData;
    if (!data) return;
    
    let { divergencias, meses, minVar } = data;
    const { column, dir } = window.divergenciasSort;
    
    divergencias.sort((a, b) => {
        let valA, valB;
        if (column === 'codigo') { valA = a.codigo; valB = b.codigo; }
        else if (column === 'descricao') { valA = a.descricao; valB = b.descricao; }
        else if (column === 'media') { valA = a.media; valB = b.media; }
        else if (column === 'variacao' || column === 'status') { valA = a.variacao; valB = b.variacao; }
        else if (typeof column === 'number') { valA = a.historico[column]; valB = b.historico[column]; }
        
        if (valA < valB) return dir === 'asc' ? -1 : 1;
        if (valA > valB) return dir === 'asc' ? 1 : -1;
        return 0;
    });

    const theadRow = document.getElementById('theadDivergenciaRow');
    const tbody = document.getElementById('tbodyDivergencia');

    const getIcon = (col) => {
        if (column === col) return dir === 'asc' ? ' <i class="fas fa-sort-up"></i>' : ' <i class="fas fa-sort-down"></i>';
        return ' <i class="fas fa-sort" style="color:var(--gray-300);"></i>';
    };

    let theadHtml = `<th style="cursor:pointer;" onclick="sortDivergencias('codigo')">Código${getIcon('codigo')}</th>
                     <th style="cursor:pointer;" onclick="sortDivergencias('descricao')">Descrição${getIcon('descricao')}</th>`;
    meses.forEach((m, idx) => {
        theadHtml += `<th class="text-right" style="cursor:pointer;" onclick="sortDivergencias(${idx})">${m}${getIcon(idx)}</th>`;
    });
    theadHtml += `<th class="text-right" style="cursor:pointer;" onclick="sortDivergencias('media')">Média${getIcon('media')}</th>
                  <th class="text-right" style="cursor:pointer;" onclick="sortDivergencias('variacao')">Variação${getIcon('variacao')}</th>
                  <th class="text-center" style="cursor:pointer;" onclick="sortDivergencias('status')">Status${getIcon('status')}</th>`;
    theadRow.innerHTML = theadHtml;

    if (divergencias.length === 0) {
        tbody.innerHTML = `<tr><td colspan="${5 + meses.length}" class="text-center" style="padding: 2rem;">Nenhuma divergência encontrada com a variação mínima especificada (${minVar}%).</td></tr>`;
        return;
    }

    let tbodyHtml = '';
    divergencias.forEach(d => {
        let status = '';
        if (d.variacao <= -50) {
            status = `<span class="status-badge-cell badge-critica"><i class="fas fa-arrow-down"></i> Queda Abrupta</span>`;
        } else if (d.variacao < 0) {
            status = `<span class="status-badge-cell badge-regular"><i class="fas fa-arrow-down"></i> Queda</span>`;
        } else if (d.variacao >= 50) {
            status = `<span class="status-badge-cell badge-boa"><i class="fas fa-arrow-up"></i> Aumento Abrupto</span>`;
        } else {
            status = `<span class="status-badge-cell badge-excelente"><i class="fas fa-arrow-up"></i> Aumento</span>`;
        }

        let rowHtml = `<tr>
            <td style="font-weight: 700;">${d.codigo}</td>
            <td style="max-width: 250px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${d.descricao}">${d.descricao}</td>`;
        
        d.historico.forEach((val, idx) => {
            const varCell = d.variacoes[idx];
            let style = '';
            if (Math.abs(varCell) >= minVar && (d.media >= 10 || val >= 10)) {
                if (varCell < 0) {
                    style = 'font-weight: bold; color: #ef4444; background: rgba(239, 68, 68, 0.1); border-radius: 4px;';
                } else {
                    style = 'font-weight: bold; color: #10b981; background: rgba(16, 185, 129, 0.1); border-radius: 4px;';
                }
            }
            rowHtml += `<td class="text-right"><div style="padding: 2px 4px; display: inline-block; ${style}">${fmt.numero(val)}</div></td>`;
        });

        const colorVar = d.variacao < 0 ? '#ef4444' : '#10b981';
        
        rowHtml += `
            <td class="text-right" style="color: var(--gray-600);">${fmt.numero(Math.round(d.media))}</td>
            <td class="text-right" style="color: ${colorVar}; font-weight: bold;">${d.variacao > 0 ? '+' : ''}${d.variacao.toFixed(1)}%</td>
            <td class="text-center">${status}</td>
        </tr>`;

        tbodyHtml += rowHtml;
    });

    tbody.innerHTML = tbodyHtml;
}

window.exportDivergenciasPDF = function() {
    if (!window.divergenciasExportData || !window.divergenciasExportData.divergencias.length) {
        showToast('Não há dados de divergência para exportar. Analise primeiro.', 'warn');
        return;
    }

    showLoading('Gerando PDF de Divergências...');

    setTimeout(async () => {
        try {
            const scaarImg = window.SCAAR_LOGO_BASE64 || null;
            const { jsPDF } = window.jspdf;
            const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
            
            const pageW = doc.internal.pageSize.getWidth();
            const pageH = doc.internal.pageSize.getHeight();
            const margin = 14;

            const d = APP_STATE.data || {};
            const filterMinVar = document.getElementById('filterDivergenciaMinVar').value;
            
            // Re-use the existing header logic if possible
            let divergenciasStartY = 38;
            if (window.PDFExport && window.PDFExport.drawUnifiedHeader) {
                const headerInfo = await window.PDFExport.drawUnifiedHeader(doc, d, 'RELATÓRIO DE PROCEDIMENTOS COM DIVERGÊNCIA DE QUANTITATIVOS', pageW, margin);
                divergenciasStartY = Math.max(38, Math.ceil((headerInfo ? headerInfo.headerBottomY : 30) + 8));
            }

            const data = window.divergenciasExportData;
            const rows = [];
            
            const thead = ['Código', 'Descrição', ...data.meses, 'Média', 'Variação', 'Status'];

            data.divergencias.forEach(item => {
                let statusTxt = '';
                if (item.variacao <= -50) statusTxt = 'Queda Abrupta';
                else if (item.variacao < 0) statusTxt = 'Queda';
                else if (item.variacao >= 50) statusTxt = 'Aumento Abrupto';
                else statusTxt = 'Aumento';

                const historicoFormatado = item.historico.map(v => fmt.numero(v));
                
                rows.push([
                    item.codigo,
                    item.descricao.length > 50 ? item.descricao.substring(0, 47) + '...' : item.descricao,
                    ...historicoFormatado,
                    fmt.numero(Math.round(item.media)),
                    (item.variacao > 0 ? '+' : '') + item.variacao.toFixed(1) + '%',
                    statusTxt
                ]);
            });

            doc.autoTable({
                startY: divergenciasStartY,
                margin: { left: margin, right: margin },
                head: [thead],
                body: rows,
                styles: { fontSize: 7, cellPadding: 1.5, halign: 'center', lineWidth: 0.1, lineColor: [200, 200, 200], textColor: 0 },
                headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center', lineWidth: 0.1, lineColor: [200, 200, 200] },
                columnStyles: {
                    0: { halign: 'center', fontStyle: 'bold' },
                    1: { halign: 'left', cellWidth: 70 },
                },
                alternateRowStyles: { fillColor: [245, 248, 250] },
                didParseCell: dataRow => {
                    // Pintar a variação e o status
                    if (dataRow.section === 'body') {
                        const colIdx = dataRow.column.index;
                        const rowData = data.divergencias[dataRow.row.index];
                        
                        const isVariacao = colIdx === thead.length - 2;
                        const isStatus = colIdx === thead.length - 1;
                        
                        if (isVariacao || isStatus) {
                            const valStr = String(dataRow.cell.raw);
                            if (valStr.includes('-') || valStr.includes('Queda')) {
                                dataRow.cell.styles.textColor = [220, 38, 38]; // red
                                dataRow.cell.styles.fontStyle = 'bold';
                            } else if (valStr.includes('+') || valStr.includes('Aumento')) {
                                dataRow.cell.styles.textColor = [5, 150, 105]; // green
                                dataRow.cell.styles.fontStyle = 'bold';
                            }
                        }
                        
                        // Pintar apenas as celulas dos meses que tiveram divergencia real
                        const firstMonthIdx = 2;
                        const lastMonthIdx = firstMonthIdx + data.meses.length - 1;
                        if (colIdx >= firstMonthIdx && colIdx <= lastMonthIdx) {
                            const monthIndex = colIdx - firstMonthIdx;
                            const varCell = rowData.variacoes[monthIndex];
                            if (Math.abs(varCell) >= filterMinVar && (rowData.media >= 10 || rowData.historico[monthIndex] >= 10)) {
                                if (varCell < 0) {
                                    dataRow.cell.styles.fillColor = [254, 226, 226]; // light red
                                    dataRow.cell.styles.textColor = [220, 38, 38]; // red text
                                } else {
                                    dataRow.cell.styles.fillColor = [209, 250, 229]; // light green
                                    dataRow.cell.styles.textColor = [5, 150, 105]; // green text
                                }
                                dataRow.cell.styles.fontStyle = 'bold';
                            }
                        }
                    }
                },
                didDrawPage: dataInfo => {
                    // Footer
                    if (window.PDFExport && window.PDFExport.addFooter) {
                        window.PDFExport.addFooter(doc, pageW, pageH, doc.internal.getNumberOfPages(), doc.internal.getNumberOfPages(), scaarImg);
                    }
                }
            });

            doc.save(`ARGOS_Divergencias_${d.municipio || 'Bacabal'}_Var${filterMinVar}pct.pdf`);
            showToast('✅ PDF exportado com sucesso!', 'success');
        } catch (e) {
            console.error(e);
            showToast('❌ Erro ao exportar PDF: ' + e.message, 'error');
        } finally {
            hideLoading();
        }
    }, 500);
};

/* =========================================================
   DASHBOARD REGULAÇÃO
   ========================================================= */
function renderDashboardRegulacao(d) {
    const r = d.resumo;
    setEl('regKpiProd',      fmt.numero(r.qtdAprovada));
    setEl('regKpiCobertura', fmt.pct(r.pctAprovacaoQtd));
    setEl('regKpiDemanda',   fmt.numero(r.qtdGlosada));
    setEl('regKpiAtivas',    fmt.numero(r.totalUnidades));

    const tbody = document.getElementById('tbodyRegulacao');
    if (!tbody) return;

    tbody.innerHTML = [...d.unidades]
        .sort((a,b) => b.qtdAprovada - a.qtdAprovada)
        .slice(0, 15)
        .map(u => {
            const meta  = Math.round(u.qtdApresentada * 1.02);
            const exec  = u.qtdAprovada > 0 ? (u.qtdAprovada / meta * 100) : 0;
            const diff  = u.qtdAprovada - meta;
            const s     = exec >= 98 ? 'badge-excelente' : exec >= 95 ? 'badge-boa' : 'badge-critica';
            const label = exec >= 98 ? '✅ Meta Atingida' : exec >= 95 ? '⚠️ Parcial' : '❌ Abaixo';
            return `<tr>
                <td><strong>${u.nome}</strong></td>
                <td class="text-right mono">${fmt.numero(meta)}</td>
                <td class="text-right mono">${fmt.numero(u.qtdAprovada)}</td>
                <td class="text-right mono ${exec < 95 ? 'text-red' : 'text-green'} fw-bold">${fmt.pct(exec)}</td>
                <td class="text-right mono ${diff < 0 ? 'text-red' : 'text-green'}">${diff >= 0 ? '+' : ''}${fmt.numero(diff)}</td>
                <td class="text-center"><span class="status-badge-cell ${s}">${label}</span></td>
            </tr>`;
        }).join('');
}

/* =========================================================
   FILTROS
   ========================================================= */
const MULTI_FILTER_IDS = ['filterAno', 'filterMes', 'filterUnidade', 'filterProcedimento', 'filterCbo', 'filterStatus'];
const MULTI_FILTER_REGISTRY = new Map();

function normalizeSearchStr(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function closeAllMultiSelects(exceptId = null) {
    MULTI_FILTER_REGISTRY.forEach((entry, id) => {
        if (id !== exceptId) {
            entry.root.classList.remove('open');
            entry.dropdown.classList.add('hidden');
            entry.trigger.setAttribute('aria-expanded', 'false');
        }
    });
}

function updateMultiSelectTrigger(selectId) {
    const entry = MULTI_FILTER_REGISTRY.get(selectId);
    const el = document.getElementById(selectId);
    if (!entry || !el) return;

    const allOpt = Array.from(el.options).find(o => o.value === 'all');
    const defaultLabel = allOpt ? allOpt.text : 'Todos';
    const labels = getSelectedFilterLabels(selectId);

    if (labels.length === 0) {
        entry.triggerText.textContent = defaultLabel;
        entry.trigger.title = defaultLabel;
    } else if (labels.length === 1) {
        entry.triggerText.textContent = labels[0];
        entry.trigger.title = labels[0];
    } else {
        entry.triggerText.textContent = `${labels.length} selecionados`;
        entry.trigger.title = labels.join(', ');
    }
}

function syncMultiSelectUI(selectId) {
    const entry = MULTI_FILTER_REGISTRY.get(selectId);
    const el = document.getElementById(selectId);
    if (!entry || !el) return;

    const selectedSet = new Set(getSelectedFilterValues(selectId));
    const searchTerm = normalizeSearchStr(entry.searchInput ? entry.searchInput.value : '');
    const listEl = entry.optionsList;
    listEl.innerHTML = '';

    const items = Array.from(el.options).filter(o => o.value && o.value !== 'all');
    let visibleCount = 0;

    items.forEach(opt => {
        const labelTxt = String(opt.text || opt.value).trim();
        const matches = !searchTerm || normalizeSearchStr(labelTxt).includes(searchTerm);
        const itemLabel = document.createElement('label');
        itemLabel.className = 'ms-option-item' + (selectedSet.has(opt.value) ? ' is-selected' : '');
        if (!matches) {
            itemLabel.style.display = 'none';
        } else {
            visibleCount++;
        }

        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.value = opt.value;
        cb.checked = selectedSet.has(opt.value);

        cb.addEventListener('change', () => {
            opt.selected = cb.checked;
            const currentSelected = getSelectedFilterValues(selectId);
            const allOpt = Array.from(el.options).find(o => o.value === 'all');
            if (allOpt) allOpt.selected = currentSelected.length === 0;
            itemLabel.classList.toggle('is-selected', cb.checked);
            updateMultiSelectTrigger(selectId);
            updateFilterSummary();
        });

        const span = document.createElement('span');
        span.className = 'ms-option-label';
        span.textContent = labelTxt;

        itemLabel.appendChild(cb);
        itemLabel.appendChild(span);
        listEl.appendChild(itemLabel);
    });

    if (visibleCount === 0) {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'ms-empty-msg';
        emptyDiv.textContent = 'Nenhuma opção encontrada';
        listEl.appendChild(emptyDiv);
    }

    updateMultiSelectTrigger(selectId);
}

function initMultiSelectFilters() {
    if (typeof document === 'undefined' || !document.createElement) return;

    MULTI_FILTER_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (!el || !el.parentElement || MULTI_FILTER_REGISTRY.has(id)) return;

        el.multiple = true;
        el.classList.add('ms-native-select');
        const arrow = el.parentElement.querySelector ? el.parentElement.querySelector('.select-arrow') : null;
        if (arrow) arrow.classList.add('ms-hidden-arrow');

        const root = document.createElement('div');
        root.className = 'ms-filter';
        root.setAttribute('data-filter-id', id);

        const trigger = document.createElement('button');
        trigger.type = 'button';
        trigger.className = 'ms-trigger';
        trigger.setAttribute('aria-expanded', 'false');

        const triggerText = document.createElement('span');
        triggerText.className = 'ms-trigger-text';
        const chevron = document.createElement('i');
        chevron.className = 'fas fa-chevron-down ms-chevron';
        trigger.appendChild(triggerText);
        trigger.appendChild(chevron);

        const dropdown = document.createElement('div');
        dropdown.className = 'ms-dropdown hidden';

        const searchBox = document.createElement('div');
        searchBox.className = 'ms-search-box';
        const searchIcon = document.createElement('i');
        searchIcon.className = 'fas fa-search';
        const searchInput = document.createElement('input');
        searchInput.type = 'text';
        searchInput.className = 'ms-search-input';
        searchInput.placeholder = 'Buscar...';
        searchBox.appendChild(searchIcon);
        searchBox.appendChild(searchInput);

        const actionsBar = document.createElement('div');
        actionsBar.className = 'ms-actions';
        const btnAll = document.createElement('button');
        btnAll.type = 'button';
        btnAll.className = 'ms-action-btn';
        btnAll.textContent = 'Marcar todos';
        const btnClear = document.createElement('button');
        btnClear.type = 'button';
        btnClear.className = 'ms-action-btn';
        btnClear.textContent = 'Limpar';
        actionsBar.appendChild(btnAll);
        actionsBar.appendChild(btnClear);

        const optionsList = document.createElement('div');
        optionsList.className = 'ms-options-list';

        dropdown.appendChild(searchBox);
        dropdown.appendChild(actionsBar);
        dropdown.appendChild(optionsList);
        root.appendChild(trigger);
        root.appendChild(dropdown);
        el.parentElement.appendChild(root);

        MULTI_FILTER_REGISTRY.set(id, { root, trigger, triggerText, dropdown, searchInput, optionsList });

        trigger.addEventListener('click', (e) => {
            e.stopPropagation();
            const willOpen = dropdown.classList.contains('hidden');
            closeAllMultiSelects(willOpen ? id : null);
            dropdown.classList.toggle('hidden', !willOpen);
            root.classList.toggle('open', willOpen);
            trigger.setAttribute('aria-expanded', String(willOpen));
            if (willOpen && searchInput) {
                setTimeout(() => searchInput.focus(), 10);
            }
        });

        dropdown.addEventListener('click', (e) => e.stopPropagation());
        searchInput.addEventListener('input', () => syncMultiSelectUI(id));

        btnAll.addEventListener('click', () => {
            const term = normalizeSearchStr(searchInput.value);
            const vals = Array.from(el.options)
                .filter(o => o.value && o.value !== 'all' && (!term || normalizeSearchStr(o.text || o.value).includes(term)))
                .map(o => o.value);
            const existing = getSelectedFilterValues(id);
            setSelectSelectedValues(id, [...existing, ...vals]);
            updateFilterSummary();
        });

        btnClear.addEventListener('click', () => {
            if (searchInput) searchInput.value = '';
            setSelectSelectedValues(id, []);
            updateFilterSummary();
        });

        syncMultiSelectUI(id);
    });

    if (!initMultiSelectFilters._globalBound) {
        initMultiSelectFilters._globalBound = true;
        document.addEventListener('click', () => closeAllMultiSelects(null));
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') closeAllMultiSelects(null);
        });
    }
}

function bindFilters() {
    document.getElementById('btnAplicarFiltros')?.addEventListener('click', aplicarFiltros);
    document.getElementById('btnLimparFiltros')?.addEventListener('click', limparFiltros);
    
    initMultiSelectFilters();
    MULTI_FILTER_IDS.forEach(id => {
        document.getElementById(id)?.addEventListener('change', () => {
            syncMultiSelectUI(id);
            updateFilterSummary();
        });
    });

    updateFilterSummary();
}

function aplicarFiltros() {
    const readFilterState = (id) => {
        const vals = getSelectedFilterValues(id);
        return vals.length > 0 ? vals : 'all';
    };
    APP_STATE.filters.ano          = readFilterState('filterAno');
    APP_STATE.filters.mes          = readFilterState('filterMes');
    APP_STATE.filters.unidade      = readFilterState('filterUnidade');
    APP_STATE.filters.procedimento = readFilterState('filterProcedimento');
    APP_STATE.filters.cbo          = readFilterState('filterCbo');
    APP_STATE.filters.status       = readFilterState('filterStatus');
    closeAllMultiSelects(null);
    const d = getFilteredData();
    renderAll(d);
    updateFilterSummary();
    showToast('Filtros aplicados!', 'success');
}

function limparFiltros() {
    APP_STATE.filters = { ano: 'all', mes: 'all', unidade: 'all', procedimento: 'all', cbo: 'all', status: 'all' };
    MULTI_FILTER_IDS.forEach(id => {
        const entry = MULTI_FILTER_REGISTRY.get(id);
        if (entry && entry.searchInput) entry.searchInput.value = '';
        setSelectSelectedValues(id, []);
    });
    closeAllMultiSelects(null);
    renderAll(getFilteredData());
    updateFilterSummary();
    showToast('Filtros limpos.', 'success');
}

function updateFilterSummary() {
    const container = document.getElementById('filterSelectedPillsContainer');
    const badge = document.getElementById('filter-active-count');
    if (!container) return;

    let activeCount = 0;
    let html = '<i class="fas fa-tag"></i> Selecionado: ';
    
    const filters = [
        { id: 'filterAno', name: 'Ano', icon: 'fa-calendar-alt' },
        { id: 'filterMes', name: 'Competência', icon: 'fa-calendar-check' },
        { id: 'filterUnidade', name: 'Unidade', icon: 'fa-hospital' },
        { id: 'filterProcedimento', name: 'Procedimento', icon: 'fa-stethoscope' },
        { id: 'filterCbo', name: 'Profissional', icon: 'fa-user-circle' },
        { id: 'filterStatus', name: 'Status', icon: 'fa-star' }
    ];

    let activePills = [];

    filters.forEach(f => {
        const labels = getSelectedFilterLabels(f.id);
        if (labels.length > 0) {
            activeCount++;
            activePills.push(`<span class="selected-pill-item"><i class="fas ${f.icon}"></i> <b>${f.name}:</b> ${labels.join(', ')}</span>`);
        }
    });

    if (activePills.length > 0) {
        html += activePills.join(' ');
    } else {
        html += '<span class="text-muted" style="font-size: 0.8rem; margin-left: 6px;">Nenhum filtro ativo</span>';
    }

    container.innerHTML = html;
    if (badge) {
        badge.textContent = `${activeCount} ${activeCount === 1 ? 'ativo' : 'ativos'}`;
        if (activeCount > 0) {
            badge.style.display = 'inline-block';
        } else {
            badge.style.display = 'none';
        }
    }
}

function populateFilterUnidades(data) {
    const sel = document.getElementById('filterUnidade');
    if (sel) {
        const prev = getSelectedFilterValues('filterUnidade');
        sel.innerHTML = '<option value="all">Todas</option>' +
            data.unidades.map(u => `<option value="${u.id}">${u.nome}</option>`).join('');
        const validSet = new Set(data.unidades.map(u => String(u.id)));
        const preserved = prev.filter(v => validSet.has(String(v)));
        setSelectSelectedValues('filterUnidade', preserved);
    }
    
    const rSel = document.getElementById('reportUnidade');
    if (rSel) {
        rSel.innerHTML = '<option value="all">Todas as Unidades</option>' +
            data.unidades.map(u => `<option value="${u.id}">${u.nome}</option>`).join('');
    }
    updateFilterSummary();
}

function populateFilterProcedimentosCbo(data) {
    const selProc = document.getElementById('filterProcedimento');
    if (selProc && data.procedimentos) {
        const prevProc = getSelectedFilterValues('filterProcedimento');
        selProc.innerHTML = '<option value="all">Todos</option>' +
            data.procedimentos.map(p => `<option value="${p.codigo}">${p.codigo} - ${p.descricao}</option>`).join('');
        const validProc = new Set(data.procedimentos.map(p => String(p.codigo)));
        setSelectSelectedValues('filterProcedimento', prevProc.filter(v => validProc.has(String(v))));
    }
    const selCbo = document.getElementById('filterCbo');
    if (selCbo && data.cbos) {
        const prevCbo = getSelectedFilterValues('filterCbo');
        selCbo.innerHTML = '<option value="all">Todos</option>' +
            data.cbos.map(c => `<option value="${c.codigo}">${c.codigo} - ${c.descricao}</option>`).join('');
        const validCbo = new Set(data.cbos.map(c => String(c.codigo)));
        setSelectSelectedValues('filterCbo', prevCbo.filter(v => validCbo.has(String(v))));
    }
    updateFilterSummary();
}

function populateFilterMesAno() {
    const selAno = document.getElementById('filterAno');
    const selMes = document.getElementById('filterMes');
    if (!selAno || !selMes) return;

    if (!window.datasets || window.datasets.length === 0) {
        selAno.innerHTML = '<option value="all">Todos</option>';
        selMes.innerHTML = '<option value="all">Todos</option>';
        setSelectSelectedValues('filterAno', []);
        setSelectSelectedValues('filterMes', []);
        updateFilterSummary();
        return;
    }

    const anos = new Set();
    const meses = new Map();
    const monthNames = {
        '01': 'Janeiro', '02': 'Fevereiro', '03': 'Março', '04': 'Abril',
        '05': 'Maio', '06': 'Junho', '07': 'Julho', '08': 'Agosto',
        '09': 'Setembro', '10': 'Outubro', '11': 'Novembro', '12': 'Dezembro'
    };

    window.datasets.forEach(d => {
        if (d.ano) anos.add(String(d.ano));
        if (d.faturamentoMensal && d.faturamentoMensal.length > 0) {
            d.faturamentoMensal.forEach(m => {
                const p = (m.nomeMes || '').split('/');
                if (p.length === 2) {
                    anos.add(p[1]);
                    meses.set(p[0], monthNames[p[0]] || p[0]);
                } else if (m.mes) {
                    meses.set(m.mes, monthNames[m.mes] || m.mes);
                }
            });
        }
    });

    const anosArr = Array.from(anos).sort((a,b) => b.localeCompare(a));
    selAno.innerHTML = '<option value="all">Todos</option>' + (anosArr.length > 0 
        ? anosArr.map(a => `<option value="${a}">${a}</option>`).join('')
        : '');

    const mesesArr = Array.from(meses.entries()).sort((a,b) => a[0].localeCompare(b[0]));
    selMes.innerHTML = '<option value="all">Todos</option>' + 
        mesesArr.map(m => `<option value="${m[0]}">${m[1]}</option>`).join('');

    // Preencher também filtros da aba Relatórios
    const rAno = document.getElementById('reportAno');
    const rMes = document.getElementById('reportMes');
    if (rAno && rMes) {
        rAno.innerHTML = '<option value="all">Todos</option>' + (anosArr.length > 0 
            ? anosArr.map(a => `<option value="${a}">${a}</option>`).join('')
            : '');
        rMes.innerHTML = '<option value="all">Todos</option>' + 
            mesesArr.map(m => `<option value="${m[0]}">${m[1]}</option>`).join('');
    }
        
    // Preservar apenas valores válidos após recarregar competências
    const prevMes = normalizeFilterList(APP_STATE.filters.mes).filter(m => meses.has(m));
    const prevAno = normalizeFilterList(APP_STATE.filters.ano).filter(a => anosArr.includes(a));
    APP_STATE.filters.mes = prevMes.length > 0 ? prevMes : 'all';
    APP_STATE.filters.ano = prevAno.length > 0 ? prevAno : 'all';
    
    setSelectSelectedValues('filterAno', prevAno);
    setSelectSelectedValues('filterMes', prevMes);
    updateFilterSummary();
}

/* =========================================================
   IMPORTAÇÃO
   ========================================================= */
function bindImport() {
    // Botões importar
    document.getElementById('btnImportar')?.addEventListener('click', () => {
        showModal('modalImportar');
    });
    document.getElementById('btnImportarArquivosPage')?.addEventListener('click', () => {
        showModal('modalImportar');
    });

    // File input
    const fileInput = document.getElementById('fileInput');
    const dropzone  = document.getElementById('dropzone');

    if (fileInput) {
        fileInput.addEventListener('change', e => {
            if (e.target.files && e.target.files.length > 0) {
                processFiles(e.target.files);
            }
        });
    }

    if (dropzone) {
        dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('drag-over'); });
        dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
        dropzone.addEventListener('drop', e => {
            e.preventDefault();
            dropzone.classList.remove('drag-over');
            if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                processFiles(e.dataTransfer.files);
            }
        });
    }

    // Processar manual
    document.getElementById('btnProcessarManual')?.addEventListener('click', () => {
        const txt = document.getElementById('txtManualInput')?.value;
        if (!txt || !txt.trim()) { showToast('⚠️ Nenhum texto informado.', 'warn'); return; }
        processContent(txt, 'Entrada Manual');
    });

    // Demo
    document.getElementById('btnCarregarDemo')?.addEventListener('click', async () => {
        showLoading('Salvando dados demo no banco...');
        try {
            if (!window.datasets) window.datasets = [];
            
            // Check duplicidade demo
            if (window.datasets.some(d => d.competencia === DEMO_DATA.competencia)) {
                showToast(`⚠️ Os dados de ${DEMO_DATA.competencia} já foram importados.`, 'warn');
                hideModal('modalImportar');
                hideLoading();
                return;
            }
            
            window.datasets.push(DEMO_DATA);
            await AppDB.setItem('datasets', window.datasets);
            await registerImport('Dados de Demonstração', 'SIA/SUS', DEMO_DATA.competencia);
            const agg = buildAggregatedData(window.datasets);
            await PortariaModule.loadPortariaForMunicipio(agg.municipio, agg.uf);
            loadData(agg);
            hideModal('modalImportar');
            showToast('✅ Dados demo salvos e carregados no banco!', 'success');
        } catch(e) {
            showToast('❌ Erro ao salvar dados no banco.', 'error');
        } finally {
            hideLoading();
        }
    });

    // Import tabs
    document.querySelectorAll('.import-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            document.querySelectorAll('.import-tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.import-tab-content').forEach(c => c.classList.remove('active'));
            tab.classList.add('active');
            document.getElementById('importTab' + capitalize(tab.dataset.tab))?.classList.add('active');
        });
    });
}

function bindImportPortaria() {
    const input = document.getElementById('filePortariaInput');
    const msgEl = document.getElementById('portariaProgressMsg');
    if (!input) return;

    input.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const userSession = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || 'null');
        const isAdminOrAuthorized = userSession && (userSession.role === 'ADM' || (userSession.role === 'SUPERINTENDENTE' && userSession.perm_importar));
        if (!isAdminOrAuthorized) {
            showToast('❌ Permissão Negada: Apenas administradores podem importar a portaria.', 'error');
            return;
        }

        showLoading('Processando Portaria PDF...');
        if (msgEl) msgEl.textContent = 'Lendo e estruturando páginas do PDF...';

        try {
            const municipalities = await PortariaModule.parsePDF(file, (msg) => {
                if (msgEl) msgEl.textContent = msg;
            });

            if (Object.keys(municipalities).length === 0) {
                throw new Error("Nenhum município foi encontrado no PDF. Verifique se o arquivo corresponde à Portaria GM/MS 10.146/2026.");
            }

            await AppDB.setItem('PORTARIA_DB', municipalities);

            if (SupabaseConfig.isConnected()) {
                if (msgEl) msgEl.textContent = 'Enviando banco de portarias para a nuvem...';
                await SupabaseService.savePortariaDb(municipalities);
                
                const user = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || '{}');
                if (user.username) {
                    await SupabaseService.logAction(user.username, 'ARQUIVOS', 'IMPORTACAO_PORTARIA', `Portaria PDF (${file.name}) importada com ${Object.keys(municipalities).length} municípios e sincronizada na nuvem.`);
                }
            }

            if (msgEl) msgEl.textContent = '';
            hideLoading();
            showToast(`✅ Portaria importada com sucesso! ${Object.keys(municipalities).length} municípios carregados no banco de dados.`, 'success');
            
            if (APP_STATE.data) {
                const agg = buildAggregatedData(window.datasets);
                await PortariaModule.loadPortariaForMunicipio(agg.municipio, agg.uf);
                loadData(agg);
            }
            hideModal('modalImportar');
        } catch (err) {
            console.error("Erro ao importar portaria:", err);
            if (msgEl) msgEl.textContent = '';
            hideLoading();
            showToast('❌ Erro ao processar PDF: ' + err.message, 'error');
        } finally {
            input.value = '';
        }
    });
}

function readFileAsTextPromise(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error || new Error('Falha na leitura do arquivo'));
        reader.onload = e => resolve(e.target.result);
        reader.readAsText(file, 'UTF-8');
    });
}

function processFile(file) {
    if (!file) return;
    processFiles([file]);
}

async function processFiles(fileList) {
    const files = Array.from(fileList || []).filter(Boolean);
    if (files.length === 0) return;

    if (files.length === 1) {
        try {
            showLoading('Lendo arquivo...');
            const text = await readFileAsTextPromise(files[0]);
            hideLoading();
            await processContentAsync(text, files[0].name, null, files[0]);
        } catch (err) {
            hideLoading();
            showToast('❌ Erro ao ler arquivo: ' + (err.message || err), 'error');
        }
        return;
    }

    // Importação em lote sequencial
    const previewEl = document.getElementById('importPreview');
    const batchCtx = {
        isBatch: true,
        saveToCloud: null,
        resolvedByRaw: {},
        switchConfirmed: false,
        importedCount: 0,
        skippedCount: 0,
        errorCount: 0,
        cancelled: false,
        lastParsed: null
    };

    try {
        for (let i = 0; i < files.length; i++) {
            const file = files[i];
            const msg = `Importando lote (${i + 1}/${files.length}): ${file.name}`;
            showLoading(msg);
            if (previewEl) {
                previewEl.classList.remove('hidden');
                previewEl.innerHTML = `<div style="padding:0.65rem 0.85rem; border-radius:0.5rem; background:#f0f9ff; border:1px solid #bae6fd; font-size:0.8rem; color:#0369a1;">
                    <strong><i class="fas fa-layer-group"></i> Processando lote:</strong> ${i + 1} de ${files.length} — <span>${escapeInlineArg(file.name)}</span>
                </div>`;
            }

            try {
                const text = await readFileAsTextPromise(file);
                await processContentAsync(text, file.name, batchCtx, file);
                if (batchCtx.cancelled) break;
            } catch (fileErr) {
                console.error(`Erro no arquivo ${file.name}:`, fileErr);
                batchCtx.errorCount++;
            }
        }

        if (batchCtx.importedCount > 0 && window.datasets && window.datasets.length > 0) {
            showLoading('Consolidando painel e carregando Portaria...');
            const agg = buildAggregatedData(window.datasets);
            await PortariaModule.loadPortariaForMunicipio(agg.municipio, agg.uf);
            loadData(agg);
            await renderArquivosManager();
        }
    } finally {
        hideLoading();
        if (previewEl) {
            previewEl.classList.add('hidden');
            previewEl.innerHTML = '';
        }
    }

    if (batchCtx.cancelled) {
        showToast('Importação em lote cancelada.', 'info');
        return;
    }

    hideModal('modalImportar');
    const resumoPartes = [`${batchCtx.importedCount} importado(s)`];
    if (batchCtx.skippedCount > 0) resumoPartes.push(`${batchCtx.skippedCount} já existente(s)`);
    if (batchCtx.errorCount > 0) resumoPartes.push(`${batchCtx.errorCount} com erro`);
    showToast(`✅ Lote concluído: ${resumoPartes.join(' • ')}`, batchCtx.importedCount > 0 ? 'success' : 'warn');

    if (batchCtx.lastParsed && typeof batchCtx.lastParsed.conteudo === 'string' && (window.PenteFinoEngine || window.MalhaFinaEngine)) {
        const engine = window.PenteFinoEngine || window.MalhaFinaEngine;
        setTimeout(() => {
            if (typeof engine.executarComAnimacao3D === 'function') {
                engine.executarComAnimacao3D(batchCtx.lastParsed);
            } else {
                engine.executar(batchCtx.lastParsed);
            }
        }, 350);
    }
}

function processContent(content, fileName = 'arquivo') {
    return processContentAsync(content, fileName, null, null);
}

async function processContentAsync(content, fileName = 'arquivo', batchCtx = null, rawFile = null) {
    const isBatch = Boolean(batchCtx && batchCtx.isBatch);
    showLoading(isBatch ? `Processando ${fileName}...` : 'Processando e salvando dados SIA/SUS...');
    await new Promise(r => setTimeout(r, isBatch ? 20 : 250));

    try {
        // Redirecionamento inteligente de relatórios RSINTESE APAC / OCI
        if (window.ApacOciEngine && window.ApacOciEngine.isApacSinteseContent(content) && window.ApacOciModule) {
            let apacText = content;
            let rawBytesBase64 = '';
            let tamanhoBytes = 0;
            if (rawFile && typeof FileReader !== 'undefined') {
                try {
                    const readRes = await new Promise((resolve, reject) => {
                        const r = new FileReader();
                        r.onerror = () => reject(r.error || new Error('Falha ao ler arquivo APAC'));
                        r.onload = (ev) => {
                            try {
                                const u8 = new Uint8Array(ev.target.result || 0);
                                const b64 = typeof window.ApacOciEngine.uint8ToBase64 === 'function'
                                    ? window.ApacOciEngine.uint8ToBase64(u8)
                                    : '';
                                const txt = typeof window.ApacOciEngine.decodeLatin1Bytes === 'function'
                                    ? window.ApacOciEngine.decodeLatin1Bytes(u8)
                                    : content;
                                resolve({ txt, b64, tamanhoBytes: u8.length });
                            } catch (convErr) {
                                reject(convErr);
                            }
                        };
                        r.readAsArrayBuffer(rawFile);
                    });
                    apacText = readRes.txt || content;
                    rawBytesBase64 = readRes.b64 || '';
                    tamanhoBytes = readRes.tamanhoBytes || 0;
                } catch (e) {
                    apacText = content;
                }
            }
            const loteApac = await window.ApacOciModule.importFromText(apacText, fileName, {
                navigateOnSuccess: !isBatch,
                rawBytesBase64,
                tamanhoBytes
            });
            if (loteApac) {
                if (isBatch) {
                    batchCtx.importedCount++;
                } else {
                    hideModal('modalImportar');
                    hideLoading();
                }
                return;
            }
        }

        const parsed = Parser.parseTXT(content);
        if (!(parsed && parsed.unidades && parsed.unidades.length > 0)) {
            if (isBatch) {
                batchCtx.errorCount++;
            } else {
                showToast('⚠️ Não foi possível reconhecer o formato do arquivo.', 'warn');
                hideLoading();
            }
            return;
        }

        parsed.conteudoOriginal = content;
        if (!window.datasets) window.datasets = [];

        // Desambiguar município caso o cabeçalho SIA/SUS venha truncado (ex.: SMS-IGARAP, SMS-SAO JO)
        if (parsed.isMunicipioAmbiguous && Array.isArray(parsed.municipioCandidates) && parsed.municipioCandidates.length > 0) {
            const rawKey = `${parsed.municipioRaw || parsed.municipio}_${parsed.uf}`;
            if (isBatch && batchCtx.resolvedByRaw[rawKey]) {
                parsed.municipio = batchCtx.resolvedByRaw[rawKey].municipio;
                parsed.uf = batchCtx.resolvedByRaw[rawKey].uf;
                parsed.isMunicipioAmbiguous = false;
            } else {
                const norm = (s) => typeof SupabaseService !== 'undefined'
                    ? SupabaseService.normalizeMunicipio(s)
                    : String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
                const candSet = new Set(parsed.municipioCandidates.map(norm));

                const activeName = (window.datasets[0]?.municipio) || (window.MunicipioContext?.getAtivo()?.nome) || '';
                const activeCand = parsed.municipioCandidates.find(c => norm(c) === norm(activeName));
                if (activeCand) {
                    parsed.municipio = activeCand;
                    parsed.isMunicipioAmbiguous = false;
                } else if (SupabaseConfig.isConnected()) {
                    const bases = await SupabaseService.listarResumoBasesNuvem();
                    const cloudMatches = (bases || []).filter(b => candSet.has(norm(b.nome)) && (!b.uf || b.uf.toUpperCase() === parsed.uf));
                    if (cloudMatches.length === 1) {
                        const matchedCat = parsed.municipioCandidates.find(c => norm(c) === norm(cloudMatches[0].nome));
                        parsed.municipio = matchedCat || cloudMatches[0].nome;
                        parsed.isMunicipioAmbiguous = false;
                    }
                }

                if (parsed.isMunicipioAmbiguous) {
                    hideLoading();
                    const escolhido = await window.promptConfirmarMunicipioImportacao(parsed);
                    if (!escolhido) {
                        if (isBatch) batchCtx.cancelled = true;
                        else showToast('Importação cancelada.', 'info');
                        return;
                    }
                    parsed.municipio = escolhido.municipio;
                    parsed.uf = escolhido.uf;
                    parsed.isMunicipioAmbiguous = false;
                    if (isBatch) batchCtx.resolvedByRaw[rawKey] = escolhido;
                    showLoading(`Processando ${fileName}...`);
                }
            }
        }

        // v4.0: VERIFICAÇÃO MULTI-MUNICÍPIO
        const userSession = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || 'null');
        const temAcessoMulti = window.MunicipioContext ? MunicipioContext.temAcessoMulti(userSession) : false;
        const municipioAtivo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;

        if (window.datasets.length > 0) {
            const municipioExistente = window.datasets[0].municipio;
            const normMun = (s) => typeof SupabaseService !== 'undefined'
                ? SupabaseService.normalizeMunicipio(s)
                : String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
            if (parsed.municipio && municipioExistente && normMun(parsed.municipio) !== normMun(municipioExistente)) {
                hideLoading();

                if (!temAcessoMulti) {
                    showPermissionDeniedModal(parsed.municipio);
                    showToast('❌ Você não tem permissão para importar dados de outro município.', 'error');
                    if (isBatch) batchCtx.cancelled = true;
                    return;
                }

                const confirmed = await new Promise((resolve) => {
                    showContextSwitchModal(parsed.municipio, municipioExistente, () => resolve(true), () => resolve(false));
                });
                if (!confirmed) {
                    if (isBatch) batchCtx.cancelled = true;
                    return;
                }
                window.datasets = [];
                await AppDB.removeItem('datasets');
                if (municipioAtivo && municipioAtivo.id) {
                    await AppDB.removeItem('datasets_' + municipioAtivo.id);
                }
                showLoading(`Processando ${fileName}...`);
            }
        }

        // Evitar Duplicidade
        if (window.datasets.some(d => d.competencia === parsed.competencia)) {
            if (isBatch) {
                batchCtx.skippedCount++;
            } else {
                showToast(`⚠️ A competência ${parsed.competencia} já foi importada anteriormente!`, 'warn');
                hideLoading();
            }
            return;
        }

        const finalizarImportacao = async (salvarNaNuvem) => {
            showLoading(isBatch ? `Salvando ${parsed.competencia} (${fileName})...` : 'Processando e salvando dados SIA/SUS...');
            try {
                window.datasets.push(parsed);
                await AppDB.setItem('datasets', window.datasets);

                if (salvarNaNuvem && SupabaseConfig.isConnected() && window.MunicipioContext) {
                    try {
                        const municipioId = await MunicipioContext.registrarOuObterMunicipio(parsed.municipio, parsed.uf);
                        if (municipioId) {
                            MunicipioContext.setAtivo(municipioId, parsed.municipio, parsed.uf);
                            const user = userSession || {};
                            await SupabaseService.saveProducaoSia(municipioId, parsed.competencia, fileName, parsed, user.username || 'sistema');
                            await SupabaseService.logAction(user.username || 'sistema', 'ARQUIVOS', 'IMPORTACAO_SIA', `${fileName} (${parsed.competencia}) de ${parsed.municipio}-${parsed.uf} importado e salvo na nuvem.`);

                            try {
                                const logo = await SupabaseService.loadLogoPorMunicipio(municipioId);
                                if (logo && SupabaseService.isValidLogoDataUrl(logo.logo_base64)) {
                                    localStorage.setItem('argos_custom_logo', logo.logo_base64);
                                } else {
                                    localStorage.removeItem('argos_custom_logo');
                                }
                                if (typeof updateLogoPreview === 'function') updateLogoPreview();
                                if (!isBatch && typeof renderLogoHistory === 'function') renderLogoHistory();
                            } catch (logoErr) {
                                console.error('Erro ao carregar logo após importação:', logoErr);
                            }
                        }
                    } catch (cloudErr) {
                        console.error('Erro ao salvar produção no Supabase:', cloudErr);
                        if (!isBatch) showToast('⚠️ Dados salvos localmente. Erro ao sincronizar com nuvem.', 'warn');
                    }
                }

                await registerImport(fileName, 'SIA/SUS', parsed.competencia);

                if (isBatch) {
                    batchCtx.importedCount++;
                    batchCtx.lastParsed = parsed;
                    return;
                }

                const agg = buildAggregatedData(window.datasets);
                await PortariaModule.loadPortariaForMunicipio(agg.municipio, agg.uf);
                loadData(agg);

                hideModal('modalImportar');
                showToast(`✅ ${parsed.competencia} — ${parsed.municipio}-${parsed.uf} importado com sucesso!`, 'success');

                if (typeof parsed.conteudo === 'string' && (window.PenteFinoEngine || window.MalhaFinaEngine)) {
                    const engine = window.PenteFinoEngine || window.MalhaFinaEngine;
                    setTimeout(() => {
                        if (typeof engine.executarComAnimacao3D === 'function') {
                            engine.executarComAnimacao3D(parsed);
                        } else {
                            engine.executar(parsed);
                        }
                    }, 400);
                }
            } catch (err) {
                if (isBatch) batchCtx.errorCount++;
                else showToast('❌ Erro na finalização do processamento: ' + err.message, 'error');
            } finally {
                if (!isBatch) hideLoading();
            }
        };

        let salvarNuvemDecisao = SupabaseConfig.isConnected();
        if (isBatch && batchCtx.saveToCloud !== null) {
            salvarNuvemDecisao = batchCtx.saveToCloud;
            await finalizarImportacao(salvarNuvemDecisao);
            return;
        }

        let jaExisteNaNuvem = false;
        if (SupabaseConfig.isConnected()) {
            const bases = await SupabaseService.listarResumoBasesNuvem();
            const normMun = (s) => SupabaseService.normalizeMunicipio(s);
            jaExisteNaNuvem = bases.some(b => normMun(b.nome) === normMun(parsed.municipio));
        }

        if (!isBatch) hideLoading();

        if (SupabaseConfig.isConnected() && !jaExisteNaNuvem) {
            hideLoading();
            const escolhaNuvem = await new Promise((resolve) => {
                window.showCloudOrLocalModal(parsed.municipio, () => resolve(true), () => resolve(false));
            });
            if (isBatch) batchCtx.saveToCloud = escolhaNuvem;
            await finalizarImportacao(escolhaNuvem);
        } else {
            if (isBatch) batchCtx.saveToCloud = salvarNuvemDecisao;
            await finalizarImportacao(salvarNuvemDecisao);
        }
    } catch (e) {
        if (isBatch) {
            batchCtx.errorCount++;
        } else {
            showToast('❌ Erro ao processar: ' + e.message, 'error');
            hideLoading();
        }
    }
}

/**
 * Exibe o modal de decisão Nuvem vs Local
 */
window.showCloudOrLocalModal = function(municipioNome, onSalvarNuvem, onApenasLocal) {
    const modal = document.getElementById('modalCloudOrLocal');
    const lbl = document.getElementById('lblCloudOrLocalMunicipio');
    const btnSalvar = document.getElementById('btnCloudOrLocalSalvarNuvem');
    const btnLocal = document.getElementById('btnCloudOrLocalApenasLocal');
    
    if (modal && lbl && btnSalvar && btnLocal) {
        lbl.textContent = municipioNome;
        
        // Remove listeners antigos clonando o botão (hack simples)
        const novoSalvar = btnSalvar.cloneNode(true);
        btnSalvar.parentNode.replaceChild(novoSalvar, btnSalvar);
        const novoLocal = btnLocal.cloneNode(true);
        btnLocal.parentNode.replaceChild(novoLocal, btnLocal);
        
        novoSalvar.addEventListener('click', () => {
            hideModal('modalCloudOrLocal');
            if (onSalvarNuvem) onSalvarNuvem();
        });
        
        novoLocal.addEventListener('click', () => {
            hideModal('modalCloudOrLocal');
            if (onApenasLocal) onApenasLocal();
        });
        
        showModal('modalCloudOrLocal');
    }
}

/**
 * Solicita confirmação do município oficial quando o arquivo SIA/SUS traz cabeçalho truncado/ambíguo
 */
window.promptConfirmarMunicipioImportacao = function(parsed) {
    return new Promise((resolve) => {
        const existing = document.getElementById('modalConfirmarMunicipioImport');
        if (existing) existing.remove();

        const ufs = Object.keys(window.MUNICIPIOS_BR || {}).sort();
        const initialUf = (parsed.uf && window.MUNICIPIOS_BR && window.MUNICIPIOS_BR[parsed.uf]) ? parsed.uf : 'MA';
        const candidates = Array.isArray(parsed.municipioCandidates) && parsed.municipioCandidates.length > 0
            ? parsed.municipioCandidates
            : ((window.MUNICIPIOS_BR && window.MUNICIPIOS_BR[initialUf]) || []);

        const overlay = document.createElement('div');
        overlay.id = 'modalConfirmarMunicipioImport';
        overlay.className = 'modal-overlay';
        overlay.innerHTML = `
            <div class="modal-card" style="max-width: 460px;">
                <div class="modal-header">
                    <h3><i class="fas fa-map-marker-alt"></i> Confirmar Município do Arquivo</h3>
                    <button type="button" class="modal-close" id="btnFecharConfirmarMun">&times;</button>
                </div>
                <div class="modal-body" style="display:flex; flex-direction:column; gap:0.85rem;">
                    <p style="font-size:0.84rem; color:var(--gray-600); line-height:1.45; margin:0;">
                        O cabeçalho deste arquivo SIA/SUS veio abreviado como <strong>${escapeInlineArg(parsed.municipioRaw || parsed.municipio)}</strong>.
                        Selecione o município oficial para evitar cadastros truncados:
                    </p>
                    <div>
                        <label style="display:block; font-size:0.75rem; font-weight:700; color:var(--gray-500); margin-bottom:0.25rem;">UF</label>
                        <select id="confirmMunUf" class="select-municipio-carregar" style="width:100%;">
                            ${ufs.map(u => `<option value="${u}" ${u === initialUf ? 'selected' : ''}>${u}</option>`).join('')}
                        </select>
                    </div>
                    <div>
                        <label style="display:block; font-size:0.75rem; font-weight:700; color:var(--gray-500); margin-bottom:0.25rem;">Município Oficial</label>
                        <select id="confirmMunNome" class="select-municipio-carregar" style="width:100%;"></select>
                    </div>
                </div>
                <div class="modal-footer" style="display:flex; justify-content:flex-end; gap:0.5rem; margin-top:1rem;">
                    <button type="button" class="btn-secondary" id="btnCancelarConfirmarMun">Cancelar</button>
                    <button type="button" class="btn-primary" id="btnSalvarConfirmarMun">Confirmar Município</button>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);

        const selUf = overlay.querySelector('#confirmMunUf');
        const selNome = overlay.querySelector('#confirmMunNome');

        const fillCities = (uf, preferList) => {
            const fullList = (window.MUNICIPIOS_BR && window.MUNICIPIOS_BR[uf]) || [];
            const sugestoes = Array.isArray(preferList) && preferList.length > 0 && uf === initialUf
                ? preferList
                : [];
            const rest = fullList.filter(m => !sugestoes.includes(m));
            let html = '';
            if (sugestoes.length > 0) {
                html += `<optgroup label="Sugestões correspondentes">${sugestoes.map(m => `<option value="${m}">${m}</option>`).join('')}</optgroup>`;
            }
            html += `<optgroup label="Todos os municípios (${uf})">${rest.map(m => `<option value="${m}">${m}</option>`).join('')}</optgroup>`;
            selNome.innerHTML = html;
        };

        fillCities(initialUf, candidates);
        selUf.addEventListener('change', () => fillCities(selUf.value, []));

        const finish = (val) => {
            overlay.remove();
            resolve(val);
        };
        overlay.querySelector('#btnFecharConfirmarMun').onclick = () => finish(null);
        overlay.querySelector('#btnCancelarConfirmarMun').onclick = () => finish(null);
        overlay.querySelector('#btnSalvarConfirmarMun').onclick = () => {
            if (!selNome.value) return;
            finish({ municipio: selNome.value, uf: selUf.value });
        };
    });
};

/* =========================================================
   AGREGADOR DE MÚLTIPLOS MESES
   ========================================================= */
function buildAggregatedData(datasets) {
    if (!datasets || datasets.length === 0) return null;
    
    const sortedDatasets = [...datasets].sort(
        (a, b) => getCompetenciaSortValue(a.competencia) - getCompetenciaSortValue(b.competencia)
    );
    
    const agg = {
        municipio: sortedDatasets[0].municipio,
        uf: sortedDatasets[0].uf,
        sistema: sortedDatasets[0].sistema,
        competencia: sortedDatasets.map(d => d.competencia).join(', '),
        ano: sortedDatasets[0].ano,
        resumo: { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0 },
        faturamentoMensal: [],
        unidades: [],
        procedimentos: [],
        cbos: [],
        linhas: [],
        glosasDetalhadas: []
    };
    
    let uMap = {};
    let pMap = {};
    let mMap = {};
    let cboMap = {};
    let allLinhas = [];
    
    sortedDatasets.forEach(d => {
        if (Array.isArray(d.linhas) && d.linhas.length > 0) {
            allLinhas = allLinhas.concat(d.linhas);
        }
        d.faturamentoMensal.forEach(m => {
            if (!mMap[m.nomeMes]) {
                mMap[m.nomeMes] = { ...m, valoresPorUnidade: {} };
            } else {
                mMap[m.nomeMes].qtdApresentada += m.qtdApresentada;
                mMap[m.nomeMes].qtdAprovada += m.qtdAprovada;
                mMap[m.nomeMes].qtdGlosada += m.qtdGlosada;
                mMap[m.nomeMes].valApresentado += m.valApresentado;
                mMap[m.nomeMes].valAprovado += m.valAprovado;
                mMap[m.nomeMes].valGlosado += m.valGlosado;
            }
            if (m.valoresPorUnidade) {
                Object.keys(m.valoresPorUnidade).forEach(uid => {
                    if (!mMap[m.nomeMes].valoresPorUnidade[uid]) {
                        mMap[m.nomeMes].valoresPorUnidade[uid] = { valApresentado: 0, valAprovado: 0, valGlosado: 0, qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0 };
                    }
                    mMap[m.nomeMes].valoresPorUnidade[uid].valApresentado += m.valoresPorUnidade[uid].valApresentado;
                    mMap[m.nomeMes].valoresPorUnidade[uid].valAprovado += m.valoresPorUnidade[uid].valAprovado;
                    mMap[m.nomeMes].valoresPorUnidade[uid].valGlosado += m.valoresPorUnidade[uid].valGlosado;
                    mMap[m.nomeMes].valoresPorUnidade[uid].qtdApresentada += m.valoresPorUnidade[uid].qtdApresentada;
                    mMap[m.nomeMes].valoresPorUnidade[uid].qtdAprovada += m.valoresPorUnidade[uid].qtdAprovada;
                    mMap[m.nomeMes].valoresPorUnidade[uid].qtdGlosada += m.valoresPorUnidade[uid].qtdGlosada;
                });
            }
        });
        
        d.unidades.forEach(u => {
            CryptoUtils.sanitizeData(u, ['nome']);
            const cleanName = u.nome.replace(/&l[0-9a-zA-Z.]+/gi, '')
                                    .replace(/\(s[0-9a-zA-Z.]+/gi, '')
                                    .replace(/\([0-9]+[a-zA-Z]/gi, '')
                                    .replace(/[^A-Za-z0-9ÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç\s\-\/\.,\(\)]/g, '')
                                    .replace(/\s{2,}/g, ' ')
                                    .replace(/^[-\s]+|[-\s]+$/g, '')
                                    .trim();
            u.nome = cleanName;
            
            if (!uMap[u.id]) {
                uMap[u.id] = { ...u, qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, glosaPorMes: {} };
            }
            uMap[u.id].qtdApresentada += u.qtdApresentada;
            uMap[u.id].qtdAprovada += u.qtdAprovada;
            uMap[u.id].qtdGlosada += u.qtdGlosada;
            uMap[u.id].valApresentado += u.valApresentado;
            uMap[u.id].valAprovado += u.valAprovado;
            uMap[u.id].valGlosado += u.valGlosado;
            
            // Gravar glosa no mês correspondente
            const mesNome = (d.faturamentoMensal && d.faturamentoMensal.length > 0) ? d.faturamentoMensal[0].nomeMes : (d.competencia || '');
            if (mesNome) {
                uMap[u.id].glosaPorMes[mesNome] = (uMap[u.id].glosaPorMes[mesNome] || 0) + u.valGlosado;
            }
        });
        
        d.procedimentos.forEach(p => {
            CryptoUtils.sanitizeData(p, ['descricao']);
            const cleanCode = p.codigo.replace(/\D/g, '');
            const sigtapInfo = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : null;
            const correctDesc = sigtapInfo?.nome || (window.SIGTAP && window.SIGTAP[cleanCode]) || p.descricao;
            const vlSa = (sigtapInfo && sigtapInfo.vl_sa !== undefined) ? Number(sigtapInfo.vl_sa) : (p.valTabela !== undefined ? Number(p.valTabela) : (p.valUnitario || 0));
            if (!pMap[p.codigo]) {
                pMap[p.codigo] = { 
                    ...p, 
                    descricao: correctDesc, 
                    valTabela: vlSa,
                    valUnitario: vlSa,
                    financiamento: sigtapInfo?.financiamento || p.financiamento || '',
                    complexidade: sigtapInfo?.complexidade || p.complexidade || '',
                    qtdAprovada: 0, 
                    valAprovado: 0, 
                    cbos: {}, 
                    valoresPorUnidade: {} 
                };
            }
            pMap[p.codigo].descricao = correctDesc; // Garantir atualização
            pMap[p.codigo].valTabela = vlSa;
            pMap[p.codigo].valUnitario = (vlSa > 0 || sigtapInfo) ? vlSa : (pMap[p.codigo].valUnitario || 0);
            if (sigtapInfo?.financiamento) pMap[p.codigo].financiamento = sigtapInfo.financiamento;
            if (sigtapInfo?.complexidade) pMap[p.codigo].complexidade = sigtapInfo.complexidade;
            pMap[p.codigo].qtdAprovada += p.qtdAprovada;
            pMap[p.codigo].valAprovado = Math.round((pMap[p.codigo].valAprovado + p.valAprovado + Number.EPSILON) * 100) / 100;
            if (!sigtapInfo && (pMap[p.codigo].valUnitario === undefined || pMap[p.codigo].valUnitario === null || pMap[p.codigo].valUnitario === 0) && pMap[p.codigo].valAprovado > 0 && pMap[p.codigo].qtdAprovada > 0) {
                pMap[p.codigo].valUnitario = Math.round((pMap[p.codigo].valAprovado / pMap[p.codigo].qtdAprovada + Number.EPSILON) * 100) / 100;
            }
            pMap[p.codigo].valEsperadoTabela = Math.round((pMap[p.codigo].qtdAprovada * (pMap[p.codigo].valTabela || 0) + Number.EPSILON) * 100) / 100;
            if (p.valoresPorUnidade) {
                Object.keys(p.valoresPorUnidade).forEach(uid => {
                    if (!pMap[p.codigo].valoresPorUnidade[uid]) pMap[p.codigo].valoresPorUnidade[uid] = { valAprovado: 0, qtdAprovada: 0 };
                    pMap[p.codigo].valoresPorUnidade[uid].valAprovado += p.valoresPorUnidade[uid].valAprovado;
                    pMap[p.codigo].valoresPorUnidade[uid].qtdAprovada += p.valoresPorUnidade[uid].qtdAprovada;
                });
            }

            if (p.cbos) {
                const cboList = Array.isArray(p.cbos) ? p.cbos : Object.values(p.cbos);
                cboList.forEach(c => {
                    if (!pMap[p.codigo].cbos[c.codigo]) {
                        pMap[p.codigo].cbos[c.codigo] = { ...c, qtdAprovada: 0, valAprovado: 0 };
                    }
                    pMap[p.codigo].cbos[c.codigo].qtdAprovada += c.qtdAprovada;
                    pMap[p.codigo].cbos[c.codigo].valAprovado += c.valAprovado;
                });
            }
        });

        const currentCbos = d.cbos || [];
        currentCbos.forEach(c => {
            CryptoUtils.sanitizeData(c, ['descricao']);
            const correctDesc = (window.CBO_DICTIONARY && window.CBO_DICTIONARY[c.codigo]) || c.descricao;
            if (!cboMap[c.codigo]) {
                cboMap[c.codigo] = { ...c, descricao: correctDesc, qtdAprovada: 0, valAprovado: 0, procedimentos: {}, valoresPorUnidade: {} };
            }
            cboMap[c.codigo].descricao = correctDesc; // Garantir atualização
            cboMap[c.codigo].qtdAprovada += c.qtdAprovada;
            cboMap[c.codigo].valAprovado += c.valAprovado;
            
            if (c.valoresPorUnidade) {
                Object.keys(c.valoresPorUnidade).forEach(uid => {
                    if (!cboMap[c.codigo].valoresPorUnidade[uid]) cboMap[c.codigo].valoresPorUnidade[uid] = { valAprovado: 0, qtdAprovada: 0 };
                    cboMap[c.codigo].valoresPorUnidade[uid].valAprovado += c.valoresPorUnidade[uid].valAprovado;
                    cboMap[c.codigo].valoresPorUnidade[uid].qtdAprovada += c.valoresPorUnidade[uid].qtdAprovada;
                });
            }

            if (c.procedimentos) {
                const procList = Array.isArray(c.procedimentos) ? c.procedimentos : Object.values(c.procedimentos);
                procList.forEach(p => {
                    if (!cboMap[c.codigo].procedimentos[p.codigo]) {
                        cboMap[c.codigo].procedimentos[p.codigo] = { ...p, qtdAprovada: 0, valAprovado: 0 };
                    }
                    cboMap[c.codigo].procedimentos[p.codigo].qtdAprovada += p.qtdAprovada;
                    cboMap[c.codigo].procedimentos[p.codigo].valAprovado += p.valAprovado;
                });
            }
        });
    });
    
    // final calculations
    agg.unidades = Object.values(uMap);
    let totalValAprov = 0;
    agg.unidades.forEach(u => {
        u.pctAprovacaoQtd = u.qtdApresentada > 0 ? (u.qtdAprovada / u.qtdApresentada * 100) : 0;
        u.pctAprovacaoVal = u.valApresentado > 0 ? (u.valAprovado / u.valApresentado * 100) : (u.qtdAprovada > 0 ? 100 : 0);
        if (u.valAprovado > 0 && u.valApresentado === 0) u.pctAprovacaoVal = 100;
        
        totalValAprov = Math.round((totalValAprov + u.valAprovado + Number.EPSILON) * 100) / 100;
        
        agg.resumo.qtdApresentada += u.qtdApresentada;
        agg.resumo.qtdAprovada += u.qtdAprovada;
        agg.resumo.qtdGlosada += u.qtdGlosada;
        agg.resumo.valApresentado = Math.round((agg.resumo.valApresentado + u.valApresentado + Number.EPSILON) * 100) / 100;
        agg.resumo.valAprovado = Math.round((agg.resumo.valAprovado + u.valAprovado + Number.EPSILON) * 100) / 100;
        agg.resumo.valGlosado = Math.round((agg.resumo.valGlosado + u.valGlosado + Number.EPSILON) * 100) / 100;
    });
    
    agg.unidades.sort((a,b) => b.valAprovado - a.valAprovado);
    agg.unidades.forEach((u, i) => {
        u.rank = i+1;
        u.pctDoTotal = totalValAprov > 0 ? (u.valAprovado / totalValAprov * 100) : 0;
    });
    
    agg.resumo.totalUnidades = agg.unidades.length;
    agg.resumo.pctAprovacaoQtd = agg.resumo.qtdApresentada > 0 ? (agg.resumo.qtdAprovada / agg.resumo.qtdApresentada * 100) : 0;
    agg.resumo.pctGlosaQtd = agg.resumo.qtdApresentada > 0 ? (agg.resumo.qtdGlosada / agg.resumo.qtdApresentada * 100) : 0;

    // Ordenar e recalcular faturamento mensal
    agg.faturamentoMensal = Object.values(mMap).sort((a, b) =>
        getCompetenciaSortValue(a.competencia || a.nomeMes) - getCompetenciaSortValue(b.competencia || b.nomeMes)
    );
    
    agg.faturamentoMensal.forEach(m => {
        m.valApresentado = Math.round((m.valApresentado + Number.EPSILON) * 100) / 100;
        m.valAprovado = Math.round((m.valAprovado + Number.EPSILON) * 100) / 100;
        m.valGlosado = Math.round((m.valGlosado + Number.EPSILON) * 100) / 100;
        m.pctAprovado = m.valApresentado > 0 ? (m.valAprovado / m.valApresentado * 100) : (m.valAprovado > 0 ? 100 : 0);
    });

    const totalAprov = agg.resumo.valAprovado;
    
    agg.unidades = Object.values(uMap).sort((a,b) => b.valAprovado - a.valAprovado);
    agg.procedimentos = Object.values(pMap).map(p => {
        p.cbos = Object.values(p.cbos || {}).sort((a,b) => b.valAprovado - a.valAprovado);
        p.valAprovado = Math.round((p.valAprovado + Number.EPSILON) * 100) / 100;
        const cleanCode = p.codigo.replace(/\D/g, '');
        const sigtapInfo = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : null;
        const vlSa = (sigtapInfo && sigtapInfo.vl_sa !== undefined) ? Number(sigtapInfo.vl_sa) : (p.valTabela !== undefined ? Number(p.valTabela) : 0);
        p.valTabela = vlSa;
        p.valUnitario = (vlSa > 0 || sigtapInfo) ? vlSa : (p.qtdAprovada > 0 ? Math.round((p.valAprovado / p.qtdAprovada + Number.EPSILON) * 100) / 100 : 0);
        p.valEsperadoTabela = Math.round((p.qtdAprovada * vlSa + Number.EPSILON) * 100) / 100;
        return p;
    }).sort((a,b) => b.valAprovado - a.valAprovado);
    agg.cbos = Object.values(cboMap).map(c => {
        c.procedimentos = Object.values(c.procedimentos || {}).sort((a,b) => b.valAprovado - a.valAprovado);
        c.valAprovado = Math.round((c.valAprovado + Number.EPSILON) * 100) / 100;
        return c;
    }).sort((a,b) => b.valAprovado - a.valAprovado);
    
    agg.linhas = allLinhas;
    agg.glosasDetalhadas = buildGlosasDetalhadas(allLinhas);
    return agg;
}

/* =========================================================
   ARGOS IA
   ========================================================= */
function bindArgosIA() {
    document.getElementById('btnArgosAI')?.addEventListener('click', () => showModal('modalArgosIA'));
    document.getElementById('btnAnalisarArgos')?.addEventListener('click', gerarAnaliseArgos);
}

function gerarAnaliseArgos() {
    const d = APP_STATE.data;
    if (!d) { showToast('⚠️ Carregue os dados primeiro.', 'warn'); return; }

    showLoading('ARGOS IA analisando produção...');

    setTimeout(() => {
        hideLoading();
        const r = d.resumo;
        const top1 = [...d.unidades].sort((a,b) => b.valAprovado - a.valAprovado)[0];
        const critica = d.unidades.filter(u => classificarStatus(u.pctAprovacaoVal).status === 'CRITICA');
        const comGlosa = d.unidades.filter(u => u.valGlosado > 0);
        const ticketMedio = r.qtdAprovada > 0 ? r.valAprovado / r.qtdAprovada : 0;
        const meses = d.faturamentoMensal;
        const crescimento = meses.length >= 2
            ? ((meses[meses.length-1].valAprovado - meses[0].valAprovado) / meses[0].valAprovado * 100)
            : 0;

        const resultado = document.getElementById('argosResult');
        if (!resultado) return;

        resultado.innerHTML = `
            <h4><i class="fas fa-robot"></i> Relatório ARGOS IA — ${d.competencia}</h4>
            <p><strong>📊 Visão Geral:</strong> No período de ${d.competencia}, o município de ${d.municipio}/${d.uf} apresentou <strong>${fmt.numero(r.qtdApresentada)}</strong> procedimentos ao SIA/SUS, dos quais <strong>${fmt.numero(r.qtdAprovada)}</strong> foram aprovados (<strong>${fmt.pct(r.pctAprovacaoQtd)}</strong> de aprovação), gerando um faturamento líquido de <strong>${fmt.moeda(r.valAprovado)}</strong>.</p>

            <p><strong>🏆 Maior Produtor:</strong> O ${top1 ? top1.nome : '—'} concentrou <strong>${fmt.pct(top1?.pctDoTotal || 0)}</strong> do faturamento aprovado, totalizando <strong>${fmt.moeda(top1?.valAprovado || 0)}</strong>. Essa concentração sugere dependência estratégica desta unidade para o cumprimento das metas ambulatoriais.</p>

            <p><strong>💰 Eficiência Financeira:</strong> O valor glosado total foi de <strong>${fmt.moeda(r.valGlosado)}</strong> (<strong>${fmt.pct(r.pctGlosaQtd)}</strong>), distribuído em <strong>${comGlosa.length}</strong> unidades. O ticket médio por procedimento aprovado é de <strong>${fmt.moeda(ticketMedio)}</strong>.</p>

            ${crescimento !== 0 ? `<p><strong>📈 Tendência:</strong> O faturamento apresentou <strong>${crescimento >= 0 ? 'crescimento' : 'queda'} de ${fmt.pct(Math.abs(crescimento))}</strong> entre ${meses[0]?.nomeMes} e ${meses[meses.length-1]?.nomeMes}, indicando ${crescimento >= 0 ? 'expansão da oferta de serviços' : 'redução da produção ambulatorial'}.</p>` : ''}

            ${critica.length > 0 ? `<p><strong>🔴 Alertas Críticos:</strong> ${critica.length} unidade(s) apresentaram taxa de aprovação financeira abaixo de 95%: <strong>${critica.map(u => u.nome).join(', ')}</strong>. Recomenda-se auditoria específica nestas unidades.</p>` : '<p><strong>✅ Conformidade:</strong> Todas as unidades com faturamento ativo apresentam taxas de aprovação financeira adequadas (≥ 97%).</p>'}

            <p><strong>📋 Recomendações ARGOS:</strong></p>
            <ul>
                ${critica.length > 0 ? `<li>Realizar auditoria imediata nas unidades com status CRÍTICO</li>` : ''}
                <li>Monitorar mensalmente as unidades com taxa de glosa crescente</li>
                <li>${top1?.pctDoTotal > 40 ? `Avaliar diversificação da oferta para reduzir dependência do ${top1?.nome}` : 'Manter o equilíbrio atual de produção entre unidades'}</li>
                <li>Revisar codificação SIGTAP dos procedimentos mais glosados</li>
                <li>Capacitar equipes de faturamento das unidades com glosa recorrente</li>
            </ul>
        `;
        resultado.classList.remove('hidden');
    }, 1800);
}

/* =========================================================
   MODAIS
   ========================================================= */
function bindModals() {
    document.getElementById('btnFecharImportar')?.addEventListener('click', () => hideModal('modalImportar'));
    document.getElementById('btnFecharArgos')?.addEventListener('click', () => hideModal('modalArgosIA'));
    
    // Novo modal de exclusão
    document.getElementById('btnFecharConfirmarExclusao')?.addEventListener('click', () => hideModal('modalConfirmarExclusao'));
    document.getElementById('btnConfirmarExclusaoCancelar')?.addEventListener('click', () => hideModal('modalConfirmarExclusao'));
    
    document.getElementById('btnConfirmarExclusaoOk')?.addEventListener('click', async () => {
        if (!window.pendingDelete) return;
        const { id, fileName, competencia } = window.pendingDelete;
        
        hideModal('modalConfirmarExclusao');
        showLoading('Excluindo faturamento...');
        
        try {
            let imports = await AppDB.getItem('imported_files') || [];
            imports = imports.filter(i => i.id !== id);
            await AppDB.setItem('imported_files', imports);
            
            if (window.datasets) {
                window.datasets = window.datasets.filter(d => d.competencia !== competencia);
                await AppDB.setItem('datasets', window.datasets);
            }

            if (SupabaseConfig.isConnected()) {
                try {
                    const user = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || '{}');
                    if (user.username) {
                        await SupabaseService.logAction(user.username, 'ARQUIVOS', 'EXCLUSAO_SIA', `Competência de faturamento ${competencia} excluída localmente.`);
                    }
                } catch (cloudErr) {
                    console.error("Erro ao salvar log de exclusão no Supabase:", cloudErr);
                }
            }
            
            if (!window.datasets || window.datasets.length === 0) {
                window.datasets = [];
                loadData(getEmptyData());
                showModal('modalImportar');
            } else {
                const agg = buildAggregatedData(window.datasets);
                await PortariaModule.loadPortariaForMunicipio(agg.municipio, agg.uf);
                loadData(agg);
            }
            
            showToast(`✅ Arquivo ${fileName} excluído com sucesso!`, 'success');
        } catch (err) {
            console.error("Erro ao excluir arquivo:", err);
            showToast('❌ Erro ao excluir faturamento.', 'error');
        } finally {
            hideLoading();
            window.pendingDelete = null;
            await renderArquivosManager();
        }
    });

    document.querySelectorAll('.modal-overlay').forEach(m => {
        m.addEventListener('click', e => {
            if (e.target === m) hideModal(m.id);
        });
    });
}

function showModal(id) {
    if (!isUserSessionActive()) return;
    document.getElementById(id)?.classList.remove('hidden');
}
function hideModal(id) { document.getElementById(id)?.classList.add('hidden'); }

/* =========================================================
   BUSCA NAS TABELAS
   ========================================================= */
function bindSearch(inputId, tableId) {
    const input = document.getElementById(inputId);
    const table = document.getElementById(tableId);
    if (!input || !table) return;

    // Remover listener anterior
    const newInput = input.cloneNode(true);
    input.parentNode.replaceChild(newInput, input);

    const debouncedTableFilter = (typeof debounce === 'function' ? debounce : (fn) => fn)(() => {
        const q = newInput.value.toLowerCase();
        table.querySelectorAll('tbody tr').forEach(row => {
            row.style.display = row.textContent.toLowerCase().includes(q) ? '' : 'none';
        });
    }, 250);
    newInput.addEventListener('input', debouncedTableFilter);
}

/* =========================================================
   UTILITÁRIOS
   ========================================================= */
function setEl(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
}

function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

function showToast(msg, type = '') {
    const loginContainer = document.getElementById('login-container');
    if (!isUserSessionActive() || (loginContainer && !loginContainer.classList.contains('hidden'))) {
        // Ignora toasts de carregamento de fundo se não houver sessão autenticada ou a tela de login estiver visível
        return;
    }

    const toast = document.getElementById('toast');
    if (!toast) return;
    toast.textContent = msg;
    toast.className = `toast ${type ? 'toast-' + type : ''}`;
    toast.classList.remove('hidden');
    clearTimeout(toast._timer);
    toast._timer = setTimeout(() => toast.classList.add('hidden'), 3500);
}

function getLoadingSubtitle(msg) {
    const text = String(msg || '').toLowerCase();
    if (text.includes('município') || text.includes('municipio')) return 'Sincronizando base SIA/SUS e competências';
    if (text.includes('argos ia') || text.includes('analisando')) return 'Auditando regras SIGTAP e teto financeiro';
    if (text.includes('pdf')) return 'Compilando tabelas executivas e indicadores';
    if (text.includes('excel')) return 'Estruturando planilha corporativa oficial';
    if (text.includes('sia/sus') || text.includes('portaria')) return 'Validando registros na plataforma ARGOS';
    if (text.includes('logomarca') || text.includes('nuvem') || text.includes('base') || text.includes('competência')) return 'Sincronizando dados na nuvem';
    return 'Sincronizando plataforma inteligente';
}

function showLoading(msg = 'Carregando...', sub) {
    if (!isUserSessionActive()) {
        hideLoading();
        return;
    }
    const ov = document.getElementById('loadingOverlay');
    const lbl = document.getElementById('loadingMsg');
    const subEl = document.getElementById('loadingSub');
    if (ov) { ov.classList.remove('hidden'); }
    if (lbl) { lbl.textContent = msg; }
    if (subEl) { subEl.textContent = sub || getLoadingSubtitle(msg); }
}

function hideLoading() {
    document.getElementById('loadingOverlay')?.classList.add('hidden');
}

/* =========================================================
   ABAS DE RELATÓRIO E EXPORTAÇÃO PARAMETRIZADA
   ========================================================= */
function bindReports() {
    // Marcar todos os checkboxes
    document.getElementById('btnReportCheckAll')?.addEventListener('click', () => {
        document.querySelectorAll('.checkbox-list input[type="checkbox"]').forEach(chk => chk.checked = true);
    });
    
    // Desmarcar todos os checkboxes
    document.getElementById('btnReportUncheckAll')?.addEventListener('click', () => {
        document.querySelectorAll('.checkbox-list input[type="checkbox"]').forEach(chk => chk.checked = false);
    });
    
    // Evento de clique para o botão PDF do Relatório
    document.getElementById('btnReportPDF')?.addEventListener('click', () => {
        PDFExport.exportExecutivo();
    });
    
    // Evento de clique para o botão Excel do Relatório
    document.getElementById('btnReportExcel')?.addEventListener('click', () => {
        ExcelExport.export();
    });

    // Eventos de clique para exportação PDF de tabelas específicas
    document.getElementById('btnExportProcPDF')?.addEventListener('click', () => {
        PDFExport.exportProcedimentosPDF();
    });

    document.getElementById('btnExportCboPDF')?.addEventListener('click', () => {
        PDFExport.exportCboPDF();
    });

    document.getElementById('btnExportUnidadesPDF')?.addEventListener('click', () => {
        PDFExport.exportUnidadesPDF();
    });

    document.getElementById('btnExportTetoMacPDF')?.addEventListener('click', () => {
        PDFExport.exportTetoMacPDF();
    });

    // Preencher combobox de subgrupos e adicionar listener
    const comboSubgrupo = document.getElementById('filterSubgrupoPDF');
    if (comboSubgrupo && window.SIGTAP_SUBGRUPOS) {
        Object.keys(window.SIGTAP_SUBGRUPOS).sort().forEach(key => {
            const opt = document.createElement('option');
            opt.value = key;
            opt.textContent = `${key} — ${window.SIGTAP_SUBGRUPOS[key]}`;
            comboSubgrupo.appendChild(opt);
        });

        comboSubgrupo.addEventListener('change', () => {
            const subgrupo = comboSubgrupo.value;
            const table = document.getElementById('tableProcedimentos');
            if (!table) return;

            table.querySelectorAll('tbody tr.proc-row').forEach(row => {
                const codeCell = row.querySelector('.table-code');
                if (!codeCell) return;
                const procCode = codeCell.textContent.replace(/\D/g, '');
                
                if (!subgrupo || procCode.startsWith(subgrupo)) {
                    row.style.display = '';
                } else {
                    row.style.display = 'none';
                    // Hide details if open
                    const detailsRow = row.nextElementSibling;
                    if (detailsRow && detailsRow.id && detailsRow.id.startsWith('details-proc-')) {
                        detailsRow.classList.add('hidden');
                        const icon = row.querySelector('i');
                        if (icon) icon.style.transform = 'rotate(0deg)';
                    }
                }
            });
        });
    }

    document.getElementById('btnExportSubgrupoPDF')?.addEventListener('click', () => {
        const sel = document.getElementById('filterSubgrupoPDF')?.value || 'all';
        if (PDFExport.exportRelatorioMensalSubgrupoPDF) {
            PDFExport.exportRelatorioMensalSubgrupoPDF(sel);
        } else {
            showToast('❌ Erro: Função de exportação não implementada.', 'error');
        }
    });

    document.getElementById('btnExportSubgrupoUnidadePDF')?.addEventListener('click', () => {
        const sel = document.getElementById('filterSubgrupoPDF')?.value || 'all';
        if (PDFExport.exportRelatorioMensalSubgrupoUnidadePDF) {
            PDFExport.exportRelatorioMensalSubgrupoUnidadePDF(sel);
        } else {
            showToast('❌ Erro: Função de exportação por unidade não implementada.', 'error');
        }
    });
}

function getReportFilteredData() {
    if (!APP_STATE.data) return null;
    if (!window.datasets || window.datasets.length === 0) return APP_STATE.data;
    
    const f = {
        ano: document.getElementById('reportAno')?.value || 'all',
        mes: document.getElementById('reportMes')?.value || 'all',
        unidade: document.getElementById('reportUnidade')?.value || 'all',
        status: 'all'
    };
    
    const hasLinhas = window.datasets.some(d => d.linhas && d.linhas.length > 0);
    
    if (hasLinhas) {
        let linhas = [];
        let activeDatasets = [];
        
        window.datasets.forEach(d => {
            let dMes = d.competencia ? d.competencia.split('/')[0] : '';
            const monthMap = {'JAN':'01','FEV':'02','MAR':'03','ABR':'04','MAI':'05','JUN':'06','JUL':'07','AGO':'08','SET':'09','OUT':'10','NOV':'11','DEZ':'12'};
            if (monthMap[dMes.toUpperCase()]) dMes = monthMap[dMes.toUpperCase()];
            
            if (f.mes !== 'all' && dMes !== f.mes) return;
            
            if (f.ano !== 'all' && String(d.ano) !== String(f.ano) && (!d.competencia || !d.competencia.endsWith('/' + f.ano))) return;
            
            activeDatasets.push(d);
            
            if (d.linhas) {
                let dtLinhas = d.linhas;
                if (f.ano !== 'all') {
                    dtLinhas = dtLinhas.filter(l => {
                        const lAno = l.cmp ? l.cmp.split('/')[1] : String(d.ano);
                        return String(lAno) === String(f.ano);
                    });
                }
                if (f.mes !== 'all') {
                    dtLinhas = dtLinhas.filter(l => {
                        const lMes = l.mes || (l.cmp ? l.cmp.split('/')[0] : '');
                        return String(lMes) === String(f.mes);
                    });
                }
                linhas = linhas.concat(dtLinhas);
            }
        });

        if (f.unidade !== 'all') {
            linhas = linhas.filter(l => String(l.uId) === String(f.unidade));
        }

        if (linhas.length === 0) {
            return {
                competencia: f.mes !== 'all' ? `${f.mes}/${f.ano !== 'all' ? f.ano : (window.datasets[0] ? window.datasets[0].ano : '')}` : '',
                ano: f.ano,
                municipio: window.datasets[0] ? window.datasets[0].municipio : '',
                uf: window.datasets[0] ? window.datasets[0].uf : '',
                unidades: [], faturamentoMensal: [], procedimentos: [], cbos: [],
                resumo: { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0 }
            };
        }

        const sortedActive = [...activeDatasets].sort(
            (a, b) => getCompetenciaSortValue(a.competencia) - getCompetenciaSortValue(b.competencia)
        );
        const cmpString = sortedActive.length > 0 ? sortedActive.map(d => d.competencia).join(', ') : window.datasets[0].competencia;
        const anoString = sortedActive.length > 0 ? sortedActive[0].ano : window.datasets[0].ano;

        const agg = aggregateLinhas(linhas, cmpString, anoString);
        return agg;
    }
    
    // Fallback original (dados demo / legados sem linhas)
    let dts = window.datasets;
    if (f.ano !== 'all') {
        dts = dts.filter(d => String(d.ano) === String(f.ano) || (d.competencia && d.competencia.endsWith('/' + f.ano)));
    }
    
    let agg = buildAggregatedData(dts);
    if (!agg) {
        agg = { ...APP_STATE.data, unidades: [], faturamentoMensal: [], procedimentos: [], cbos: [], resumo: { qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0, valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0 }};
    }

    let unidades = [...agg.unidades];
    let faturamento = [...agg.faturamentoMensal];
    let procedimentos = [...agg.procedimentos];
    let cbos = [...(agg.cbos || [])];

    // Filtrar faturamentoMensal no fallback (útil para dados com múltiplos meses na mesma competência)
    if (f.mes !== 'all') {
        faturamento = faturamento.filter(m => {
            const mMes = m.mes || (m.competencia ? m.competencia.split('/')[0] : (m.nomeMes ? m.nomeMes.split('/')[0] : ''));
            return String(mMes) === String(f.mes);
        });
    }

    if (f.ano !== 'all') {
        faturamento = faturamento.filter(m => {
            const mAno = m.competencia ? m.competencia.split('/')[1] : (m.nomeMes && m.nomeMes.includes('/') ? m.nomeMes.split('/')[1] : '');
            return !mAno || String(mAno) === String(f.ano);
        });
    }

    if (f.unidade !== 'all') {
        const uId = String(f.unidade);
        unidades = unidades.filter(u => String(u.id) === uId);
        
        faturamento = faturamento.map(m => {
            const val = m.valoresPorUnidade && m.valoresPorUnidade[uId] ? m.valoresPorUnidade[uId] : { valApresentado: 0, valAprovado: 0, valGlosado: 0, qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0 };
            return { ...m, ...val, pctAprovado: val.valApresentado > 0 ? (val.valAprovado / val.valApresentado * 100) : 0 };
        });

        procedimentos = procedimentos.map(p => {
            const val = p.valoresPorUnidade && p.valoresPorUnidade[uId] ? p.valoresPorUnidade[uId] : { valAprovado: 0, qtdAprovada: 0 };
            return { ...p, ...val };
        }).filter(p => p.valAprovado > 0 || p.qtdAprovada > 0).sort((a,b) => b.valAprovado - a.valAprovado);

        cbos = cbos.map(c => {
            const val = c.valoresPorUnidade && c.valoresPorUnidade[uId] ? c.valoresPorUnidade[uId] : { valAprovado: 0, qtdAprovada: 0 };
            return { ...c, ...val };
        }).filter(c => c.valAprovado > 0 || c.qtdAprovada > 0).sort((a,b) => b.valAprovado - a.valAprovado);
    }

    let glosasDetalhadas = Array.isArray(agg.glosasDetalhadas) ? [...agg.glosasDetalhadas] : [];
    if (f.unidade !== 'all') {
        const uId = String(f.unidade);
        glosasDetalhadas = glosasDetalhadas.filter(g => String(g.uId) === uId);
    }

    const resumo = calcularResumo(unidades, faturamento);
    return { ...agg, unidades, faturamentoMensal: faturamento, procedimentos, cbos, resumo, linhas: Array.isArray(agg.linhas) ? agg.linhas : [], glosasDetalhadas };
}

window.getReportFilteredData = getReportFilteredData;

/* =========================================================
   INTEGRAÇÃO SUPABASE (NUVEM)
   ========================================================= */
function bindSupabase() {
    const btnConfig = document.getElementById('btnConfigSupabase');
    const modal = document.getElementById('modalSupabase');
    const btnFechar = document.getElementById('btnFecharSupabase');
    const btnTestar = document.getElementById('btnTestarConexaoSupabase');
    const btnSalvar = document.getElementById('btnSalvarSupabase');
    const inpUrl = document.getElementById('supabaseUrl');
    const inpKey = document.getElementById('supabaseAnonKey');
    const divResult = document.getElementById('supabaseTestResult');

    if (!btnConfig || !modal) return;

    // Ajusta o botão de salvar para atuar como "Fechar" já que as chaves são gerenciadas automaticamente
    if (btnSalvar) {
        btnSalvar.innerHTML = '<i class="fas fa-check"></i> Fechar';
        btnSalvar.style.backgroundColor = '#64748b';
        btnSalvar.style.borderColor = '#64748b';
    }

    btnConfig.addEventListener('click', () => {
        inpUrl.value = SupabaseConfig.getUrl();
        inpKey.value = SupabaseConfig.getAnonKey();
        inpUrl.disabled = true;
        inpKey.disabled = true;
        
        // Explicação amigável de que a conexão é automática e compartilhada
        const pDesc = modal.querySelector('p');
        if (pDesc) {
            pDesc.innerHTML = 'As credenciais do banco de dados Supabase estão configuradas de forma automática e integrada para todos os usuários. Use a opção de teste abaixo para verificar o status do servidor.';
            pDesc.style.color = '#0284c7';
        }
        
        divResult.style.display = 'none';
        modal.classList.remove('hidden');
    });

    btnFechar.addEventListener('click', () => {
        modal.classList.add('hidden');
    });

    btnTestar.addEventListener('click', async () => {
        divResult.style.display = 'block';
        divResult.style.backgroundColor = '#eff6ff';
        divResult.style.color = '#1e40af';
        divResult.textContent = 'Testando conexão...';

        const res = await SupabaseService.testConnection();

        if (res.success) {
            divResult.style.backgroundColor = '#dcfce7';
            divResult.style.color = '#166534';
            divResult.innerHTML = `<i class="fas fa-check-circle"></i> ${res.message}`;
            if (window.BpaModule && typeof window.BpaModule.loadProducoes === 'function') {
                window.BpaModule.loadProducoes().catch(() => {});
            }
        } else {
            divResult.style.backgroundColor = '#fee2e2';
            divResult.style.color = '#991b1b';
            divResult.innerHTML = `<i class="fas fa-exclamation-triangle"></i> ${res.message}`;
        }
    });

    btnSalvar.addEventListener('click', () => {
        modal.classList.add('hidden');
        if (window.BpaModule && typeof window.BpaModule.loadProducoes === 'function') {
            window.BpaModule.loadProducoes().catch(() => {});
        }
    });
}

/* =========================================================
   HISTÓRICO DE IMPORTAÇÕES - CENTRAL DE ARQUIVOS
   ========================================================= */
async function registerImport(fileName, type, competencia) {
    try {
        let imports = await AppDB.getItem('imported_files') || [];
        
        // Evitar duplicados no histórico para o mesmo arquivo e competência
        imports = imports.filter(i => !(i.fileName === fileName && i.competencia === competencia));
        
        const now = new Date();
        const dateStr = now.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }) + ' ' +
                        now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        
        imports.unshift({
            id: type.toLowerCase() + '_' + Date.now(),
            fileName,
            importDate: dateStr,
            type,
            competencia
        });
        
        // Limitar histórico a 15 itens
        if (imports.length > 15) {
            imports = imports.slice(0, 15);
        }
        
        await AppDB.setItem('imported_files', imports);
        await renderArquivosManager();
    } catch (e) {
        console.error("Erro ao registrar importação no histórico:", e);
    }
}

async function renderArquivosManager() {
    updateLogoPreview();

    // Atualizar Resumo do Contexto (KPI Rail)
    const kpiAnoEl = document.getElementById('arquivosKpiAno');
    const kpiCompEl = document.getElementById('arquivosKpiCompetencias');
    const kpiProcEl = document.getElementById('arquivosKpiProcedimentos');
    const kpiValEl = document.getElementById('arquivosKpiValor');
    const countSubEl = document.getElementById('arquivosCountSubtitle');

    const datasetsList = Array.isArray(window.datasets) ? window.datasets : [];
    const totalProcs = datasetsList.reduce((acc, d) => acc + Number(d?.resumo?.qtdAprovada || 0), 0);
    const totalValor = datasetsList.reduce((acc, d) => acc + Number(d?.resumo?.valAprovado || 0), 0);
    const anosSet = new Set(
        datasetsList
            .map(d => String(d?.competencia || '').split('/')[1])
            .filter(y => y && /^\d{4}$/.test(y))
    );
    const anosOrdenados = Array.from(anosSet).sort();

    if (kpiAnoEl) kpiAnoEl.textContent = anosOrdenados.length ? anosOrdenados.join('–') : '—';
    if (kpiCompEl) kpiCompEl.textContent = `${datasetsList.length} ${datasetsList.length === 1 ? 'mês' : 'meses'}`;
    if (kpiProcEl) kpiProcEl.textContent = totalProcs.toLocaleString('pt-BR');
    if (kpiValEl) {
        kpiValEl.textContent = 'R$ ' + totalValor.toLocaleString('pt-BR', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });
    }

    // Bind busca rápida e ferramentas em lote da tabela (uma única vez)
    const filtroInput = document.getElementById('filtroHistoricoArquivos');
    if (filtroInput && !filtroInput.hasAttribute('data-bound')) {
        filtroInput.addEventListener('input', () => {
            const termo = filtroInput.value.trim().toLowerCase();
            const rows = document.querySelectorAll('#tbodyHistoricoArquivos tr[data-search]');
            rows.forEach(tr => {
                const match = !termo || tr.dataset.search.includes(termo);
                tr.style.display = match ? '' : 'none';
            });
        });
        filtroInput.setAttribute('data-bound', 'true');
    }

    const btnBaixarTodos = document.getElementById('btnBaixarTodosArquivos');
    if (btnBaixarTodos && !btnBaixarTodos.hasAttribute('data-bound')) {
        btnBaixarTodos.addEventListener('click', () => downloadAllImportedFiles());
        btnBaixarTodos.setAttribute('data-bound', 'true');
    }

    const btnExportarInventario = document.getElementById('btnExportarInventarioArquivos');
    if (btnExportarInventario && !btnExportarInventario.hasAttribute('data-bound')) {
        btnExportarInventario.addEventListener('click', () => exportarInventarioArquivos());
        btnExportarInventario.setAttribute('data-bound', 'true');
    }

    // Tabela de Histórico de Arquivos de Faturamento SIA/SUS
    const tbody = document.getElementById('tbodyHistoricoArquivos');
    if (tbody) {
        const imports = await AppDB.getItem('imported_files') || [];
        // Filtrar apenas arquivos SIA/SUS e que correspondam a alguma competência carregada localmente (window.datasets)
        const faturamentos = imports
            .filter(i => {
                if (i.type !== 'SIA/SUS') return false;
                if (!window.datasets || window.datasets.length === 0) return false;
                return window.datasets.some(d => d.competencia === i.competencia);
            })
            .sort((a, b) => getCompetenciaSortValue(a.competencia) - getCompetenciaSortValue(b.competencia));

        window._arquivosFaturamentosAtuais = faturamentos;
        if (btnBaixarTodos) btnBaixarTodos.disabled = faturamentos.length === 0;
        if (btnExportarInventario) btnExportarInventario.disabled = faturamentos.length === 0;

        if (countSubEl) {
            countSubEl.textContent = faturamentos.length > 0
                ? `${faturamentos.length} ${faturamentos.length === 1 ? 'arquivo carregado' : 'arquivos carregados'} no contexto atual`
                : 'Nenhum arquivo carregado para este município';
        }

        if (faturamentos.length === 0) {
            tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding: 1.25rem;">Nenhum arquivo local correspondente a este município</td></tr>`;
        } else {
            const termoAtual = (filtroInput?.value || '').trim().toLowerCase();
            tbody.innerHTML = faturamentos.map(item => {
                let totalQtd = '—';
                let totalVal = 'R$ —';

                if (window.datasets) {
                    const ds = window.datasets.find(d => d.competencia === item.competencia);
                    if (ds && ds.resumo) {
                        totalQtd = ds.resumo.qtdAprovada.toLocaleString('pt-BR');
                        totalVal = 'R$ ' + ds.resumo.valAprovado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
                    }
                }

                // Ocultar botão de exclusão para Visitante ou Gerente
                const userSession = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || 'null');
                const hideDelete = userSession && (userSession.role === 'VISITANTE' || userSession.role === 'GERENTE');
                const safeCompetencia = escapeInlineArg(item.competencia || '');
                const safeFileName = escapeInlineArg(item.fileName || 'arquivo.txt');
                const searchKey = `${item.fileName || ''} ${item.competencia || ''} ${item.importDate || ''}`.toLowerCase().replace(/"/g, '&quot;');
                const hiddenStyle = (termoAtual && !searchKey.includes(termoAtual)) ? ' style="display:none;"' : '';
                const downloadBtnHtml = `
                    <button class="btn-download-file" onclick="downloadImportedFile('${safeCompetencia}', '${safeFileName}')" title="Baixar arquivo">
                        <i class="fas fa-download"></i>
                    </button>
                `;
                const deleteBtnHtml = hideDelete ? '' : `
                    <button class="btn-delete-file" onclick="confirmDeleteImport('${escapeInlineArg(item.id)}', '${safeFileName}', '${escapeInlineArg(item.importDate)}', '${safeCompetencia}')" title="Excluir arquivo">
                        <i class="fas fa-trash-alt"></i>
                    </button>
                `;

                return `
                    <tr data-search="${searchKey}"${hiddenStyle}>
                        <td><strong>${item.fileName}</strong></td>
                        <td class="mono">${item.importDate}</td>
                        <td><span class="status-badge-cell badge-boa" style="font-size: 0.72rem; padding: 2px 8px;">${item.competencia}</span></td>
                        <td class="text-right mono">${totalQtd}</td>
                        <td class="text-right mono fw-bold text-green">${totalVal}</td>
                        <td class="text-center">
                            <div class="file-actions-group">
                                ${downloadBtnHtml}
                                ${deleteBtnHtml}
                            </div>
                        </td>
                    </tr>
                `;
            }).join('');
        }
    }

    // Atualizar Painel de Bases na Nuvem
    renderPainelBasesNuvem();
}

window._nuvemUiState = window._nuvemUiState || {
    expandedId: null,
    yearByMun: {},
    basesCache: []
};

window.toggleNuvemMunicipio = function(municipioId) {
    window._nuvemUiState.expandedId = (window._nuvemUiState.expandedId === municipioId) ? null : municipioId;
    renderListaBasesNuvemFromCache();
};

window.selectNuvemYear = function(municipioId, ano) {
    window._nuvemUiState.yearByMun[municipioId] = ano;
    renderListaBasesNuvemFromCache();
};

function renderListaBasesNuvemFromCache() {
    const listEl = document.getElementById('listaBasesNuvem');
    if (!listEl) return;
    const basesToRender = window._nuvemUiState.basesCache || [];
    if (basesToRender.length === 0) return;

    const ativoId = window.MunicipioContext ? MunicipioContext.getAtivo()?.id : null;
    const loadedDatasets = Array.isArray(window.datasets) ? window.datasets : [];
    const normMun = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().trim();
    const loadedMunNorm = loadedDatasets.length > 0 ? normMun(loadedDatasets[0]?.municipio) : '';
    const loadedUfNorm = loadedDatasets.length > 0 ? normMun(loadedDatasets[0]?.uf) : '';
    const userStr = sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user');
    let isGerente = false;
    if (userStr) {
        try { isGerente = JSON.parse(userStr).role === 'GERENTE'; } catch (e) {}
    }

    const mesesOrdem = ['JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ'];

    // Garante um município expandido por padrão (prioriza o ativo)
    if (window._nuvemUiState.expandedId === undefined ||
        (window._nuvemUiState.expandedId !== null && !basesToRender.some(b => b.id === window._nuvemUiState.expandedId))) {
        window._nuvemUiState.expandedId = ativoId && basesToRender.some(b => b.id === ativoId)
            ? ativoId
            : basesToRender[0].id;
    }

    listEl.innerHTML = basesToRender.map(b => {
        const isActive = ativoId === b.id;
        const baseMunNorm = normMun(b.nome);
        const baseUfNorm = normMun(b.uf);
        const matchesLoadedDataset = loadedDatasets.length > 0 && (
            !loadedMunNorm ||
            (loadedMunNorm === baseMunNorm && (!loadedUfNorm || !baseUfNorm || loadedUfNorm === baseUfNorm))
        );
        const isActuallyLoaded = isActive && matchesLoadedDataset;
        const isExpanded = window._nuvemUiState.expandedId === b.id;
        const competencias = Array.isArray(b.competencias) ? b.competencias : [];
        const safeNome = escapeInlineArg(b.nome || '');
        const safeId = escapeInlineArg(b.id || '');

        // Descobrir anos presentes nas competências
        const anosSet = new Set();
        competencias.forEach(c => {
            const parts = String(c).split('/');
            if (parts.length === 2 && /^\d{4}$/.test(parts[1].trim())) {
                anosSet.add(parts[1].trim());
            }
        });
        const anosDisponiveis = Array.from(anosSet).sort();
        if (anosDisponiveis.length === 0) {
            anosDisponiveis.push(String(new Date().getFullYear()));
        }
        const anoSelecionado = window._nuvemUiState.yearByMun[b.id] && anosDisponiveis.includes(window._nuvemUiState.yearByMun[b.id])
            ? window._nuvemUiState.yearByMun[b.id]
            : anosDisponiveis[anosDisponiveis.length - 1];
        const anoCurto = anoSelecionado.slice(-2);

        const compSetAno = new Set(
            competencias
                .map(c => String(c).trim().toUpperCase())
                .filter(c => c.endsWith('/' + anoSelecionado))
        );

        const yearTabsHtml = anosDisponiveis.length > 1
            ? `<div class="nuvem-year-tabs" onclick="event.stopPropagation()">
                ${anosDisponiveis.map(ano => `
                    <button type="button" class="nuvem-year-pill ${ano === anoSelecionado ? 'active' : ''}" onclick="selectNuvemYear('${safeId}', '${ano}')">${ano}</button>
                `).join('')}
               </div>`
            : '';

        const tilesHtml = mesesOrdem.map(mes => {
            const fullComp = `${mes}/${anoSelecionado}`;
            const labelCurto = `${mes}/${anoCurto}`;
            const loaded = compSetAno.has(fullComp);
            if (loaded) {
                return `
                    <div class="nuvem-month-tile loaded">
                        <span class="nuvem-month-label">${labelCurto}</span>
                        <span class="nuvem-month-status"><i class="fas fa-check"></i> OK</span>
                        ${!isGerente ? `
                        <button type="button" class="nuvem-tile-delete" title="Excluir competência ${fullComp}" onclick="event.stopPropagation(); confirmarExclusaoCompetenciaNuvem('${safeId}', '${safeNome}', '${fullComp}')">&times;</button>
                        ` : ''}
                    </div>
                `;
            }
            if (isGerente) {
                return `
                    <div class="nuvem-month-tile empty readonly">
                        <span class="nuvem-month-label">${labelCurto}</span>
                        <span class="nuvem-month-cta">Sem envio</span>
                    </div>
                `;
            }
            return `
                <button type="button" class="nuvem-month-tile empty" title="Importar competência ${fullComp}" onclick="event.stopPropagation(); adicionarMaisArquivos('${safeId}')">
                    <span class="nuvem-month-label">${labelCurto}</span>
                    <span class="nuvem-month-cta">+ Enviar</span>
                </button>
            `;
        }).join('');

        return `
            <div class="db-nuvem-item ${isActuallyLoaded ? 'is-active' : ''}">
                <div class="db-nuvem-row-header" onclick="${isActuallyLoaded ? `toggleNuvemMunicipio('${safeId}')` : `carregarBaseNuvem('${safeId}')`}">
                    <div class="db-nuvem-title-wrap">
                        <div class="db-nuvem-title">
                            <span>${b.nome} — ${b.uf}</span>
                            ${isActuallyLoaded ? '<span class="db-nuvem-status-pill">Nuvem Sincronizada</span>' : ''}
                        </div>
                        <span class="db-nuvem-subtext">${competencias.length} ${competencias.length === 1 ? 'competência disponível' : 'competências disponíveis'}</span>
                    </div>
                    <div class="db-nuvem-actions">
                        ${!isActuallyLoaded ? `
                        <button type="button" class="btn-nuvem-load-chip" onclick="event.stopPropagation(); carregarBaseNuvem('${safeId}')">
                            Carregar
                        </button>
                        ` : `
                        <button type="button" class="btn-nuvem-load-chip" title="Recarregar dados atualizados da nuvem" onclick="event.stopPropagation(); carregarBaseNuvem('${safeId}', { forceRefresh: true })">
                            <i class="fas fa-sync-alt"></i> Recarregar
                        </button>
                        `}
                        ${!isGerente ? `
                        <button type="button" class="btn-nuvem-add-txt" title="Adicionar arquivo TXT para ${safeNome}" onclick="event.stopPropagation(); adicionarMaisArquivos('${safeId}')">
                            <i class="fas fa-plus"></i> Adicionar TXT
                        </button>
                        <button type="button" class="btn-nuvem-action btn-trash" title="Excluir toda a base de ${safeNome}" onclick="event.stopPropagation(); confirmarExclusaoBaseNuvem('${safeId}', '${safeNome}')">
                            <i class="fas fa-trash-alt"></i>
                        </button>
                        ` : ''}
                        <button type="button" class="btn-nuvem-action btn-toggle" title="${isExpanded ? 'Recolher mapa anual' : 'Expandir mapa anual'}" onclick="event.stopPropagation(); toggleNuvemMunicipio('${safeId}')">
                            <i class="fas fa-chevron-${isExpanded ? 'up' : 'down'}"></i>
                        </button>
                    </div>
                </div>
                ${isExpanded ? `
                <div class="db-nuvem-map-panel">
                    <div class="nuvem-map-toolbar">
                        <span class="nuvem-map-hint">Mapa anual ${anoSelecionado} — ${isGerente ? 'competências disponíveis na nuvem' : 'clique em meses vazios para importar ou no X para remover'}</span>
                        ${yearTabsHtml}
                    </div>
                    <div class="nuvem-month-grid">
                        ${tilesHtml}
                    </div>
                </div>
                ` : ''}
            </div>
        `;
    }).join('');
}

/**
 * Renderiza o novo painel de Bases de Dados na Nuvem na seção de Arquivos
 */
async function renderPainelBasesNuvem() {
    const listEl = document.getElementById('listaBasesNuvem');
    const btnRefresh = document.getElementById('btnAtualizarBasesNuvem');
    const resumoSubEl = document.getElementById('nuvemResumoSubtitle');

    if (!listEl) return;

    window._renderBasesNuvemSeq = (window._renderBasesNuvemSeq || 0) + 1;
    const renderSeq = window._renderBasesNuvemSeq;

    // Anexar evento de refresh se não estiver anexado
    if (btnRefresh && !btnRefresh.hasAttribute('data-bound')) {
        btnRefresh.addEventListener('click', () => {
            renderPainelBasesNuvem();
        });
        btnRefresh.setAttribute('data-bound', 'true');
    }

    if (!SupabaseConfig.isConnected()) {
        listEl.innerHTML = `<div class="text-center text-muted" style="padding: 20px;"><i class="fas fa-cloud-slash" style="font-size: 1.5rem; margin-bottom: 8px;"></i><br><span style="font-size: 0.8rem;">Supabase não conectado</span></div>`;
        return;
    }

    if (!window._nuvemUiState.basesCache || window._nuvemUiState.basesCache.length === 0) {
        listEl.innerHTML = `<div class="text-center text-muted" style="padding: 20px;"><i class="fas fa-spinner fa-spin" style="margin-bottom: 8px;"></i><br><span style="font-size: 0.8rem;">Buscando bases...</span></div>`;
    }

    try {
        const bases = await SupabaseService.listarResumoBasesNuvem();
        if (renderSeq !== window._renderBasesNuvemSeq) return;

        if (!bases || bases.length === 0) {
            listEl.innerHTML = `<div class="text-center text-muted" style="padding: 20px;"><i class="fas fa-folder-open" style="font-size: 1.5rem; margin-bottom: 8px;"></i><br><span style="font-size: 0.8rem;">Nenhuma base processada na nuvem</span></div>`;
            return;
        }

        // Verifica perfil do usuário logado
        const userStr = sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user');
        let isGerente = false;
        let currentUser = null;
        if (userStr) {
            try {
                currentUser = JSON.parse(userStr);
                isGerente = currentUser.role === 'GERENTE';
            } catch (e) {}
        }

        let basesToRender = bases;
        if (isGerente && currentUser && !currentUser.acesso_multi_municipio && currentUser.municipio_vinculado) {
            const vinculado = currentUser.municipio_vinculado.toUpperCase();
            basesToRender = bases.filter(b => {
                const bString = `${b.nome}-${b.uf}`.toUpperCase();
                return bString === vinculado;
            });
        }

        if (basesToRender.length === 0) {
            listEl.innerHTML = `<div class="text-center text-muted" style="padding: 20px;"><i class="fas fa-folder-open" style="font-size: 1.5rem; margin-bottom: 8px;"></i><br><span style="font-size: 0.8rem;">Nenhuma base acessível na nuvem</span></div>`;
            return;
        }

        if (resumoSubEl) {
            resumoSubEl.textContent = `${basesToRender.length} ${basesToRender.length === 1 ? 'município sincronizado' : 'municípios sincronizados'} • Clique para alternar ou gerenciar meses`;
        }

        const ativoId = window.MunicipioContext ? MunicipioContext.getAtivo()?.id : null;
        // Ordenar mantendo o município ativo no topo da lista
        const basesOrdenadas = [...basesToRender].sort((a, b) => {
            if (a.id === ativoId) return -1;
            if (b.id === ativoId) return 1;
            return String(a.nome || '').localeCompare(String(b.nome || ''), 'pt-BR');
        });

        window._nuvemUiState.basesCache = basesOrdenadas;
        if (ativoId && basesOrdenadas.some(b => b.id === ativoId)) {
            window._nuvemUiState.expandedId = ativoId;
        } else {
            window._nuvemUiState.expandedId = basesOrdenadas[0].id;
        }

        renderListaBasesNuvemFromCache();
    } catch (e) {
        console.error("Erro ao renderizar bases na nuvem:", e);
        listEl.innerHTML = `<div class="text-center text-red" style="padding: 20px;"><i class="fas fa-exclamation-triangle" style="margin-bottom: 8px;"></i><br><span style="font-size: 0.8rem;">Erro ao carregar bases</span></div>`;
    }
}

/**
 * Função para carregar instantaneamente um município da nuvem a partir do clique no painel
 */
window.carregarBaseNuvem = async function(municipioId, options = {}) {
    if (!window.MunicipioContext) return;
    try {
        await MunicipioContext.carregarMunicipio(municipioId, options);
    } catch (e) {
        console.error('Erro em carregarBaseNuvem:', e);
        showToast('❌ Erro ao carregar base', 'error');
        hideLoading();
    }
}

/**
 * Função para adicionar mais arquivos de um município pela nuvem
 */
window.adicionarMaisArquivos = async function(municipioId) {
    if (!window.MunicipioContext) return;
    try {
        const ativoId = MunicipioContext.getAtivo()?.id;
        // Se já não for o atual, carrega primeiro
        if (ativoId !== municipioId) {
            showLoading('Carregando base...');
            await MunicipioContext.carregarMunicipio(municipioId);
            hideLoading();
        }
        // Abre o modal de importação (o sistema não deixará importar outro município)
        showModal('modalImportar');
    } catch (e) {
        hideLoading();
        showToast('Erro ao preparar importação.', 'error');
    }
}

/**
 * Função para excluir todas as competências de um município na nuvem
 */
window.confirmarExclusaoBaseNuvem = async function(municipioId, nome) {
    if (!confirm(`Tem certeza que deseja excluir TODA a base de dados de ${nome} na nuvem? Essa ação não pode ser desfeita.`)) return;

    showLoading('Excluindo base...');
    try {
        await SupabaseService.deleteAllProducaoSia(municipioId);
        showToast(`Base de ${nome} excluída com sucesso.`, 'success');
        
        // Se o município excluído for o ativo localmente, avisa o usuário (pode limpar depois se necessário)
        if (window.MunicipioContext && MunicipioContext.getAtivo()?.id === municipioId) {
            showToast('A base ativa foi excluída da nuvem.', 'warning');
            // opcionalmente: limpar local
        }
        
        // Atualiza painel
        renderPainelBasesNuvem();
    } catch (e) {
        console.error("Erro ao excluir base:", e);
        showToast('Erro ao excluir base de dados.', 'error');
    } finally {
        hideLoading();
    }
}

/**
 * Função para excluir uma competência de produção de um município na nuvem
 */
window.confirmarExclusaoCompetenciaNuvem = async function(municipioId, nome, competencia) {
    if (!confirm(`Excluir a competência ${competencia} de ${nome}?`)) return;

    showLoading('Excluindo competência...');
    try {
        await SupabaseService.deleteProducaoSia(municipioId, competencia);
        showToast(`Competência ${competencia} excluída.`, 'success');
        
        // Atualiza painel
        renderPainelBasesNuvem();

        // Se for do município ativo, recarrega
        if (window.MunicipioContext && MunicipioContext.getAtivo()?.id === municipioId) {
            await MunicipioContext.carregarMunicipio(municipioId);
        }
    } catch (e) {
        console.error("Erro ao excluir competência:", e);
        showToast('Erro ao excluir competência.', 'error');
    } finally {
        hideLoading();
    }
}

function getCompetenciaSortValue(competencia) {
    const mesesMap = {
        JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6,
        JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12
    };
    const parts = String(competencia || '').trim().split('/');
    if (parts.length !== 2) return Number.MAX_SAFE_INTEGER;
    const mesToken = parts[0].trim().toUpperCase();
    const ano = parseInt(parts[1].trim(), 10);
    const mes = mesesMap[mesToken] || parseInt(mesToken, 10);
    if (!Number.isFinite(ano) || !Number.isFinite(mes) || mes < 1 || mes > 12) {
        return Number.MAX_SAFE_INTEGER;
    }
    return (ano * 100) + mes;
}

function escapeInlineArg(val) {
    return String(val ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/'/g, "\\'")
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

/**
 * Monta o conteúdo de um dataset SIA/SUS para download:
 * prioriza o conteúdo bruto original quando disponível e reconstrói para importações antigas.
 */
function buildSiaFileContentForDownload(dataset) {
    if (!dataset) return null;

    if (typeof dataset.conteudoOriginal === 'string' && dataset.conteudoOriginal.length > 0) {
        return {
            content: dataset.conteudoOriginal,
            isReconstructed: false,
            mimeType: 'text/plain;charset=utf-8'
        };
    }

    const formatIntPt = (n) => Math.round(Number(n || 0)).toLocaleString('pt-BR');
    const formatMoneyPt = (n) => Number(n || 0).toLocaleString('pt-BR', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    });
    const mesesNum = {
        JAN: '01', FEV: '02', MAR: '03', ABR: '04', MAI: '05', JUN: '06',
        JUL: '07', AGO: '08', SET: '09', OUT: '10', NOV: '11', DEZ: '12'
    };
    const resolveNumericCmp = (cmp, competencia) => {
        if (cmp && /^\d{2}\/\d{4}$/.test(String(cmp).trim())) return String(cmp).trim();
        const parts = String(competencia || '').toUpperCase().split('/');
        const mes = mesesNum[parts[0]] || '01';
        const ano = parts[1] || dataset.ano || '2026';
        return `${mes}/${ano}`;
    };

    if (Array.isArray(dataset.linhas) && dataset.linhas.length > 0) {
        const municipio = dataset.municipio || 'MUNICIPIO';
        const uf = dataset.uf || 'MA';
        const competencia = dataset.competencia || 'JAN/2026';
        const ano = dataset.ano || competencia.split('/')[1] || '2026';

        const outLines = [
            `${municipio} ${uf}                    SISTEMA DE INFORMACOES AMBULATORIAIS`,
            `01/01/${ano}             SINTESE DA PRODUCAO - ${competencia}`
        ];

        const unitGroups = new Map();
        dataset.linhas.forEach(l => {
            const cnes = l.uCnes || '0000000';
            const nome = l.uNome || 'UNIDADE';
            const key = `${cnes}::${nome}`;
            if (!unitGroups.has(key)) {
                unitGroups.set(key, { cnes, nome, linhas: [] });
            }
            unitGroups.get(key).linhas.push(l);
        });

        unitGroups.forEach(group => {
            outLines.push(`UNIDADE  : ${group.cnes} - ${group.nome}`);
            group.linhas.forEach(l => {
                const cmpNum = resolveNumericCmp(l.cmp, competencia);
                const cboPart = l.cbo ? ` ${l.cbo}` : '';
                const hasGlosa = Number(l.qtdGlosada || 0) > 0 || Number(l.valGlosado || 0) > 0;
                const statusTxt = hasGlosa ? 'GLOSA PARCIAL' : 'APROVADO TOTALMENTE';
                outLines.push(
                    `${cmpNum} 001 01 ${l.proc || '0000000000'}${cboPart} ` +
                    `${formatIntPt(l.qtdApresentada)} ${formatMoneyPt(l.valApresentado)} ` +
                    `${formatIntPt(l.qtdAprovada)} ${formatMoneyPt(l.valAprovado)} ${statusTxt}`
                );
            });
        });

        return {
            content: outLines.join('\n'),
            isReconstructed: true,
            mimeType: 'text/plain;charset=utf-8'
        };
    }

    if (Array.isArray(dataset.unidades) && dataset.unidades.length > 0) {
        const csvLines = [
            'CNES;Unidade;Qtd. Apresentada;Qtd. Aprovada;Qtd. Glosada;Valor Apresentado;Valor Aprovado;Valor Glosado;% Aprovação'
        ];
        dataset.unidades.forEach(u => {
            csvLines.push([
                u.cnes || '',
                u.nome || '',
                formatIntPt(u.qtdApresentada),
                formatIntPt(u.qtdAprovada),
                formatIntPt(u.qtdGlosada),
                formatMoneyPt(u.valApresentado),
                formatMoneyPt(u.valAprovado),
                formatMoneyPt(u.valGlosado),
                formatMoneyPt(u.pctAprovacaoVal)
            ].join(';'));
        });

        return {
            content: csvLines.join('\n'),
            isReconstructed: true,
            mimeType: 'text/csv;charset=utf-8'
        };
    }

    return null;
}

window.buildSiaFileContentForDownload = buildSiaFileContentForDownload;

window.downloadImportedFile = async function(competencia, fileName) {
    try {
        let datasets = window.datasets;
        if (!datasets || datasets.length === 0) {
            datasets = (await AppDB.getItem('datasets')) || [];
        }

        const dataset = datasets.find(d => d.competencia === competencia);
        const built = buildSiaFileContentForDownload(dataset);

        if (!built) {
            showToast('❌ Não foi possível localizar os dados deste arquivo para download.', 'error');
            return false;
        }

        const targetName = fileName || `SIA_${String(competencia || 'arquivo').replace('/', '_')}.txt`;
        const blob = new Blob([built.content], { type: built.mimeType });
        const url = URL.createObjectURL(blob);

        const a = document.createElement('a');
        a.href = url;
        a.download = targetName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);

        if (SupabaseConfig.isConnected()) {
            try {
                const user = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || '{}');
                if (user.username) {
                    SupabaseService.logAction(
                        user.username,
                        'ARQUIVOS',
                        'DOWNLOAD_SIA',
                        `Download do arquivo ${targetName} (${competencia}).`
                    ).catch(() => {});
                }
            } catch (e) {}
        }

        if (built.isReconstructed) {
            showToast(`✅ Download iniciado (reconstruído a partir dos dados salvos): ${targetName}`, 'info');
        } else {
            showToast(`✅ Download iniciado: ${targetName}`, 'success');
        }
        return true;
    } catch (err) {
        console.error('Erro ao baixar arquivo:', err);
        showToast('❌ Erro ao gerar download do arquivo.', 'error');
        return false;
    }
};

window.downloadAllImportedFiles = async function() {
    const lista = Array.isArray(window._arquivosFaturamentosAtuais) ? window._arquivosFaturamentosAtuais : [];
    if (lista.length === 0) {
        showToast('⚠️ Nenhum arquivo disponível para download.', 'warn');
        return;
    }
    const datasets = window.datasets || (await AppDB.getItem('datasets')) || [];
    let baixados = 0;
    showToast(`⬇️ Iniciando download de ${lista.length} arquivo(s)...`, 'info');
    for (let i = 0; i < lista.length; i++) {
        const item = lista[i];
        const ds = datasets.find(d => d.competencia === item.competencia);
        const built = buildSiaFileContentForDownload(ds);
        if (built) {
            const targetName = item.fileName || `SIA_${String(item.competencia || 'arquivo').replace('/', '_')}.txt`;
            const blob = new Blob([built.content], { type: built.mimeType });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = targetName;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            baixados++;
            if (i < lista.length - 1) {
                await new Promise(r => setTimeout(r, 260));
            }
        }
    }
    if (SupabaseConfig.isConnected() && baixados > 0) {
        try {
            const user = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || '{}');
            if (user.username) {
                SupabaseService.logAction(user.username, 'ARQUIVOS', 'DOWNLOAD_LOTE_SIA', `Download em lote de ${baixados} arquivo(s) SIA/SUS.`).catch(() => {});
            }
        } catch (e) {}
    }
    showToast(`✅ ${baixados} arquivo(s) enviado(s) para download.`, 'success');
};

window.exportarInventarioArquivos = async function() {
    const lista = Array.isArray(window._arquivosFaturamentosAtuais) ? window._arquivosFaturamentosAtuais : [];
    if (lista.length === 0) {
        showToast('⚠️ Nenhum arquivo para exportar inventário.', 'warn');
        return;
    }
    if (typeof XLSX === 'undefined') {
        showToast('❌ Biblioteca Excel (XLSX) não carregada.', 'error');
        return;
    }

    const datasets = window.datasets || (await AppDB.getItem('datasets')) || [];
    const ativo = window.MunicipioContext ? MunicipioContext.getAtivo() : null;
    const munNome = (ativo && ativo.nome) || (datasets[0]?.municipio) || 'MUNICIPIO';
    const munUf = (ativo && ativo.uf) || (datasets[0]?.uf) || '';

    let totQtdApres = 0, totQtdAprov = 0, totQtdGlos = 0;
    let totValApres = 0, totValAprov = 0, totValGlos = 0;

    const rows = lista.map(item => {
        const ds = datasets.find(d => d.competencia === item.competencia);
        const r = ds?.resumo || {};
        const qApres = Number(r.qtdApresentada || 0);
        const qAprov = Number(r.qtdAprovada || 0);
        const qGlos = Number(r.qtdGlosada || 0);
        const vApres = Number(r.valApresentado || 0);
        const vAprov = Number(r.valAprovado || 0);
        const vGlos = Number(r.valGlosado || 0);
        const pct = vApres > 0 ? Number(((vAprov / vApres) * 100).toFixed(2)) : (vAprov > 0 ? 100 : 0);

        totQtdApres += qApres;
        totQtdAprov += qAprov;
        totQtdGlos += qGlos;
        totValApres += vApres;
        totValAprov += vAprov;
        totValGlos += vGlos;

        return {
            'Município': munNome,
            'UF': munUf,
            'Nome do Arquivo': item.fileName || '',
            'Competência': item.competencia || '',
            'Data de Importação': item.importDate || '',
            'Qtd. Apresentada': qApres,
            'Qtd. Aprovada': qAprov,
            'Qtd. Glosada': qGlos,
            'Valor Apresentado (R$)': Number(vApres.toFixed(2)),
            'Valor Aprovado (R$)': Number(vAprov.toFixed(2)),
            'Valor Glosado (R$)': Number(vGlos.toFixed(2)),
            '% Aprovação': pct
        };
    });

    rows.push({
        'Município': munNome,
        'UF': munUf,
        'Nome do Arquivo': `TOTAL CONSOLIDADO (${lista.length} arquivos)`,
        'Competência': '—',
        'Data de Importação': '—',
        'Qtd. Apresentada': totQtdApres,
        'Qtd. Aprovada': totQtdAprov,
        'Qtd. Glosada': totQtdGlos,
        'Valor Apresentado (R$)': Number(totValApres.toFixed(2)),
        'Valor Aprovado (R$)': Number(totValAprov.toFixed(2)),
        'Valor Glosado (R$)': Number(totValGlos.toFixed(2)),
        '% Aprovação': totValApres > 0 ? Number(((totValAprov / totValApres) * 100).toFixed(2)) : 100
    });

    const ws = XLSX.utils.json_to_sheet(rows);
    ws['!cols'] = [
        { wch: 24 }, { wch: 5 }, { wch: 34 }, { wch: 13 }, { wch: 16 },
        { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 22 }, { wch: 22 }, { wch: 20 }, { wch: 13 }
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventario_SIA_SUS');
    const safeSlug = String(munNome).replace(/[^A-Za-z0-9_-]+/g, '_');
    XLSX.writeFile(wb, `ARGOS_Inventario_Arquivos_${safeSlug}.xlsx`);
    showToast('✅ Inventário Excel exportado com sucesso!', 'success');
};

window.confirmDeleteImport = function(id, fileName, importDate, competencia) {
    window.pendingDelete = { id, fileName, importDate, competencia };
    
    const nameEl = document.getElementById('delConfirmName');
    const dateEl = document.getElementById('delConfirmDate');
    if (nameEl) nameEl.textContent = fileName;
    if (dateEl) dateEl.textContent = importDate;
    
    showModal('modalConfirmarExclusao');
};

/* =========================================================
   ALERTA DE SEGURANÇA MUNICÍPIO (v4.0 — Reescrito)
   ========================================================= */

/**
 * Modal de confirmação de troca de contexto (para users com acesso multi)
 */
function showContextSwitchModal(municipioTentado, municipioExistente, onConfirm, onCancel = null) {
    const existing = document.getElementById('securityAlertModalOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'securityAlertModalOverlay';
    Object.assign(overlay.style, { position:'fixed', top:'0', left:'0', width:'100vw', height:'100vh', backgroundColor:'rgba(0,0,0,0.85)', zIndex:'999999', display:'flex', justifyContent:'center', alignItems:'center', backdropFilter:'blur(4px)' });

    const modalBox = document.createElement('div');
    Object.assign(modalBox.style, { backgroundColor:'#1a1d24', border:'2px solid #f59e0b', borderRadius:'12px', padding:'30px', maxWidth:'600px', width:'90%', color:'#fff', boxShadow:'0 0 40px rgba(245,158,11,0.4)', textAlign:'center', fontFamily:'Inter, system-ui, sans-serif' });

    modalBox.innerHTML = `
        <div style="font-size: 3rem; margin-bottom: 10px;">🔄</div>
        <h2 style="color: #f59e0b; margin-top: 0; font-size: 1.5rem; font-weight: 800;">Troca de Município</h2>
        <p style="font-size: 1rem; color: #ced4da; margin-bottom: 12px;">O arquivo importado pertence a:</p>
        <div style="background: rgba(245,158,11,0.1); border: 1px dashed #f59e0b; padding: 12px; border-radius: 8px; margin-bottom: 18px;">
            <span style="font-size: 1.6rem; font-weight: 800; color: #f59e0b;">${municipioTentado}</span>
        </div>
        <p style="font-size: 1rem; color: #ced4da; margin-bottom: 12px;">Mas o contexto ativo é:</p>
        <div style="background: rgba(46,204,113,0.1); border: 1px dashed #2ecc71; padding: 12px; border-radius: 8px; margin-bottom: 18px;">
            <span style="font-size: 1.6rem; font-weight: 800; color: #2ecc71;">${municipioExistente}</span>
        </div>
        <p style="font-size: 0.9rem; color: #adb5bd; margin-bottom: 25px;">Deseja limpar os dados atuais e trocar para o novo município?</p>
        <div style="display: flex; gap: 12px; justify-content: center;">
            <button id="btnContextSwitchConfirm" style="background-color: #f59e0b; color: #000; border: none; padding: 12px 30px; font-size: 1rem; font-weight: bold; border-radius: 8px; cursor: pointer;">TROCAR E IMPORTAR</button>
            <button id="btnContextSwitchCancel" style="background-color: #475569; color: #fff; border: none; padding: 12px 30px; font-size: 1rem; font-weight: bold; border-radius: 8px; cursor: pointer;">CANCELAR</button>
        </div>
    `;

    overlay.appendChild(modalBox);
    document.body.appendChild(overlay);

    const closeOverlay = () => { overlay.style.transition='opacity 0.2s'; overlay.style.opacity='0'; setTimeout(()=>overlay.remove(),200); };
    document.getElementById('btnContextSwitchCancel').addEventListener('click', () => { closeOverlay(); if (onCancel) onCancel(); });
    document.getElementById('btnContextSwitchConfirm').addEventListener('click', () => { closeOverlay(); if (onConfirm) onConfirm(); });

    if (typeof modalBox.animate === 'function') {
        modalBox.animate([{ transform:'scale(0.8)', opacity:0 },{ transform:'scale(1)', opacity:1 }], { duration:300, easing:'cubic-bezier(0.175,0.885,0.32,1.275)' });
    }
}

/**
 * Modal de permissão negada (para users sem acesso multi)
 */
function showPermissionDeniedModal(municipioTentado) {
    const existing = document.getElementById('securityAlertModalOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'securityAlertModalOverlay';
    Object.assign(overlay.style, { position:'fixed', top:'0', left:'0', width:'100vw', height:'100vh', backgroundColor:'rgba(0,0,0,0.85)', zIndex:'999999', display:'flex', justifyContent:'center', alignItems:'center', backdropFilter:'blur(4px)' });

    const modalBox = document.createElement('div');
    Object.assign(modalBox.style, { backgroundColor:'#1a1d24', border:'2px solid #e74c3c', borderRadius:'12px', padding:'30px', maxWidth:'600px', width:'90%', color:'#fff', boxShadow:'0 0 40px rgba(231,76,60,0.4)', textAlign:'center', fontFamily:'Inter, system-ui, sans-serif' });

    modalBox.innerHTML = `
        <div style="font-size: 3rem; margin-bottom: 10px;">🚫</div>
        <h2 style="color: #e74c3c; margin-top: 0; font-size: 1.5rem; text-transform: uppercase; font-weight: 800;">Acesso Negado</h2>
        <p style="font-size: 1rem; color: #ced4da; margin-bottom: 12px;">Você tentou importar dados do município:</p>
        <div style="background: rgba(231,76,60,0.1); border: 1px dashed #e74c3c; padding: 12px; border-radius: 8px; margin-bottom: 20px;">
            <span style="font-size: 1.6rem; font-weight: 800; color: #e74c3c;">${municipioTentado}</span>
        </div>
        <p style="font-size: 0.9rem; color: #adb5bd; margin-bottom: 25px; line-height: 1.5;">Seu perfil não tem acesso multi-município. Apenas dados do seu município vinculado podem ser importados.<br>Contate o administrador do sistema para obter acesso.</p>
        <button id="btnPermissionDeniedOk" style="background-color: #e74c3c; color: #fff; border: none; padding: 12px 30px; font-size: 1rem; font-weight: bold; border-radius: 8px; cursor: pointer;">ENTENDI</button>
    `;

    overlay.appendChild(modalBox);
    document.body.appendChild(overlay);

    document.getElementById('btnPermissionDeniedOk').addEventListener('click', () => {
        overlay.style.transition = 'opacity 0.2s'; overlay.style.opacity = '0'; setTimeout(() => overlay.remove(), 200);
    });

    if (typeof modalBox.animate === 'function') {
        modalBox.animate([{ transform:'scale(0.8)', opacity:0 },{ transform:'scale(1)', opacity:1 }], { duration:300, easing:'cubic-bezier(0.175,0.885,0.32,1.275)' });
    }
}

