/**
 * ARGOS — explorador-module.js
 * Controlador da UI do Rastreio 360° / Consulta Reversa Multidimensional
 * Inclui Omnibox, Evolução Mês a Mês (Tabela + Matriz Pivô + Gráficos) e Command Palette (Ctrl+K).
 */
window.ExploradorModule = (function () {
    'use strict';

    const RECENT_STORAGE_KEY = 'argos_explorador_recentes';
    const TYPE_LABELS = {
        cbo: 'CBO',
        cbo_familia: 'FAMÍLIA CBO',
        procedimento: 'PROCEDIMENTO',
        subgrupo: 'SUBGRUPO',
        unidade: 'UNIDADE'
    };

    const state = {
        initialized: false,
        data: null,
        index: null,
        selectedTarget: null, // { type, code }
        lastResult: null,
        omniboxType: 'all',
        omniboxHighlight: -1,
        omniboxItems: [],
        qsType: 'all',
        qsHighlight: 0,
        qsItems: [],
        activeTab: 'unidades', // 'unidades' | 'matriz' | 'graficos' (ou 'cbos' | 'procedimentos' | 'graficos' se unidade)
        displayMode: 'both', // 'both' | 'val' | 'qtd'
        sortBy: 'val_desc', // 'val_desc' | 'qtd_desc' | 'glosa_desc' | 'delta_down' | 'nome_asc'
        filters: {
            ano: 'all',
            competencia: 'all',
            situacao: 'all',
            onlyZerados: false,
            unitSearch: ''
        },
        expandedUnits: new Set(),
        cnesData: null,
        cnesLoading: false,
        cnesEscopo: 'mantidos', // 'mantidos' | 'todas'
        cnesFilter: 'all', // 'all' | 'ociosas' | 'sem_vinculo' | 'conformes'
        expandedCnesKeys: new Set(),
        lastCnesCross: null,
        charts: {
            temporal: null,
            topUnidades: null
        }
    };

    function esc(v) {
        return String(v ?? '').replace(/[&<>"']/g, ch => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[ch]));
    }

    function fmtMoeda(v) {
        if (window.fmt && typeof window.fmt.moeda === 'function') return window.fmt.moeda(v);
        return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtNum(v) {
        if (window.fmt && typeof window.fmt.numero === 'function') return window.fmt.numero(v);
        return Number(v || 0).toLocaleString('pt-BR');
    }

    function fmtPct(v) {
        if (window.fmt && typeof window.fmt.pct === 'function') return window.fmt.pct(v);
        return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
    }

    function fmtCompetenciaCnes(compStr) {
        const s = String(compStr || '').replace(/\D/g, '');
        if (s.length === 6) return `${s.slice(4, 6)}/${s.slice(0, 4)}`;
        return String(compStr || 'N/I');
    }

    function mascararCns(cns) {
        const num = String(cns || '').replace(/\D/g, '');
        if (num.length === 15) return `${num.slice(0, 3)}*********${num.slice(-3)}`;
        return num || '—';
    }

    function sanitizeFilenamePart(str) {
        return String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-zA-Z0-9_-]+/g, '_')
            .replace(/^_+|_+$/g, '')
            .slice(0, 40) || 'ARGOS';
    }

    function getSyncCnesData() {
        const base = getBaseData();
        const activeMun = window.ExploradorEngine
            ? window.ExploradorEngine.normalizeText((base && base.municipio) || '')
            : String((base && base.municipio) || '').toUpperCase().trim();

        const matchesMun = (cnesObj) => {
            if (!cnesObj) return false;
            if (!activeMun) return true;
            const cMun = window.ExploradorEngine
                ? window.ExploradorEngine.normalizeText(cnesObj.municipio || '')
                : String(cnesObj.municipio || '').toUpperCase().trim();
            return !cMun || cMun === activeMun || cMun.includes(activeMun) || activeMun.includes(cMun);
        };

        if (window.CnesModule && typeof window.CnesModule.getEstabelecimentos === 'function') {
            const estabs = window.CnesModule.getEstabelecimentos();
            if (Array.isArray(estabs) && estabs.length > 0) {
                const munInfo = typeof window.CnesModule.getMunicipioAtivo === 'function' ? window.CnesModule.getMunicipioAtivo() : {};
                const cand = {
                    municipio: munInfo.municipio || '',
                    uf: munInfo.uf || '',
                    competencia: typeof window.CnesModule.getCompetenciaAtiva === 'function' ? window.CnesModule.getCompetenciaAtiva() : '',
                    estabelecimentos: estabs
                };
                if (matchesMun(cand)) return cand;
            }
        }
        if (window.ArgosCnesBase && Array.isArray(window.ArgosCnesBase.estabelecimentos) && window.ArgosCnesBase.estabelecimentos.length > 0) {
            if (matchesMun(window.ArgosCnesBase)) return window.ArgosCnesBase;
        }
        if (window.BpaModule && window.BpaModule.cnesBaseCache && Array.isArray(window.BpaModule.cnesBaseCache.estabelecimentos) && window.BpaModule.cnesBaseCache.estabelecimentos.length > 0) {
            if (matchesMun(window.BpaModule.cnesBaseCache)) return window.BpaModule.cnesBaseCache;
        }
        if (state.cnesData && Array.isArray(state.cnesData.estabelecimentos) && state.cnesData.estabelecimentos.length > 0) {
            if (matchesMun(state.cnesData)) return state.cnesData;
        }
        return null;
    }

    async function ensureCnesBase() {
        const syncData = getSyncCnesData();
        if (syncData) {
            state.cnesData = syncData;
            return syncData;
        }
        if (state.cnesLoading || typeof fetch !== 'function') return null;

        const base = getBaseData();
        const munNorm = window.ExploradorEngine
            ? window.ExploradorEngine.normalizeText((base && base.municipio) || '')
            : String((base && base.municipio) || '').toUpperCase().trim();
        if (munNorm && !munNorm.includes('BACABAL')) {
            return null;
        }

        state.cnesLoading = true;
        try {
            const headers = {};
            if (window.SupabaseConfig) {
                if (typeof window.SupabaseConfig.getClient === 'function') {
                    const client = window.SupabaseConfig.getClient();
                    if (client && client.auth && typeof client.auth.getSession === 'function') {
                        const sessionRes = await client.auth.getSession().catch(() => null);
                        const token = sessionRes && sessionRes.data && sessionRes.data.session && sessionRes.data.session.access_token;
                        if (token) headers.Authorization = `Bearer ${token}`;
                    }
                }
                if (!headers.Authorization && typeof window.SupabaseConfig.getAnonKey === 'function') {
                    const anon = window.SupabaseConfig.getAnonKey();
                    if (anon) headers.Authorization = `Bearer ${anon}`;
                }
            }
            const res = await fetch('/api/cnes/bacabal', { headers }).catch(() => null);
            if (res && res.ok) {
                const txt = await res.text();
                const parsed = JSON.parse(txt.replace(/^\uFEFF/, ''));
                if (parsed && Array.isArray(parsed.estabelecimentos) && parsed.estabelecimentos.length > 0) {
                    state.cnesData = parsed;
                    window.ArgosCnesBase = parsed;
                    if (state.selectedTarget && window.APP_STATE && window.APP_STATE.activeSection === 'explorador') {
                        render();
                    }
                    return parsed;
                }
            }
        } catch (_e) {
            // Falha silenciosa: a aba CNES exibirá aviso amigável
        } finally {
            state.cnesLoading = false;
        }
        return null;
    }

    function supportsCnesCross(targetType) {
        return targetType === 'cbo' || targetType === 'cbo_familia' || targetType === 'unidade';
    }

    function computeCnesCross(res) {
        if (!res || !res.target || !supportsCnesCross(res.target.type) || !window.ExploradorEngine || typeof window.ExploradorEngine.crossWithCnes !== 'function') {
            return null;
        }
        const cnesData = getSyncCnesData();
        if (!cnesData) {
            ensureCnesBase();
            return {
                disponivel: false,
                escopo: state.cnesEscopo,
                competenciaCnes: '',
                resumo: { totalConformes: 0, totalOciosas: 0, totalSemVinculo: 0, totalProfissionaisCnes: 0, chAmbTotalCnes: 0 },
                conformes: [], ociosasSemProducao: [], semVinculoCnes: [], porCnes: {},
                cbosConformes: [], cbosOciososSemProducao: [], cbosSemVinculoCnes: []
            };
        }
        return window.ExploradorEngine.crossWithCnes(res, cnesData, { escopo: state.cnesEscopo });
    }

    function setCnesEscopo(escopo) {
        state.cnesEscopo = escopo === 'todas' ? 'todas' : 'mantidos';
        if (state.lastResult) {
            state.lastCnesCross = computeCnesCross(state.lastResult);
            renderEntityHeaderAndKpis(state.lastResult);
            renderResultBody();
        }
    }

    function setCnesFilter(filter) {
        state.cnesFilter = filter || 'all';
        renderResultBody();
    }

    function toggleCnesExpand(key) {
        if (state.expandedCnesKeys.has(key)) state.expandedCnesKeys.delete(key);
        else state.expandedCnesKeys.add(key);
        renderResultBody();
    }

    function loadRecent() {
        try {
            const raw = localStorage.getItem(RECENT_STORAGE_KEY);
            const arr = raw ? JSON.parse(raw) : [];
            return Array.isArray(arr) ? arr : [];
        } catch (e) {
            return [];
        }
    }

    function saveRecent(item) {
        if (!item || !item.type || !item.code) return;
        try {
            const list = loadRecent().filter(r => !(r.type === item.type && String(r.code) === String(item.code)));
            list.unshift({
                type: item.type,
                code: item.code,
                label: item.label || item.title || item.code,
                subtitle: item.subtitle || ''
            });
            localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(list.slice(0, 6)));
        } catch (e) {}
    }

    function getBaseData() {
        if (state.data) return state.data;
        if (typeof window !== 'undefined' && window.APP_STATE && window.APP_STATE.data) {
            return window.APP_STATE.data;
        }
        return null;
    }

    function ensureIndex() {
        const base = getBaseData();
        if (!base || !window.ExploradorEngine) return null;
        if (!state.index) {
            state.index = window.ExploradorEngine.buildSearchIndex(base);
        }
        return state.index;
    }

    function init() {
        if (!state.initialized) {
            state.initialized = true;
            bindEvents();
        }
        const base = getBaseData();
        if (base) {
            refreshBase(base, { silentRender: true });
        }
    }

    function refreshBase(data, opts = {}) {
        const prevMun = state.data && window.ExploradorEngine
            ? window.ExploradorEngine.normalizeText(`${state.data.municipio || ''}|${state.data.uf || ''}`)
            : '';
        const nextMun = data && window.ExploradorEngine
            ? window.ExploradorEngine.normalizeText(`${data.municipio || ''}|${data.uf || ''}`)
            : '';
        const munChanged = Boolean(prevMun && nextMun && prevMun !== nextMun) || (!data && Boolean(state.data));

        state.data = data || null;
        state.index = (data && window.ExploradorEngine)
            ? window.ExploradorEngine.buildSearchIndex(data)
            : null;

        if (munChanged) {
            state.selectedTarget = null;
            state.lastResult = null;
            state.lastCnesCross = null;
            state.cnesData = null;
            state.filters = { ano: 'all', competencia: 'all', situacao: 'all', onlyZerados: false, unitSearch: '' };
            state.expandedUnits.clear();
            state.expandedCnesKeys.clear();
            const omniInput = document.getElementById('expOmniboxInput');
            const omniClear = document.getElementById('btnExpOmniboxClear');
            const unitInput = document.getElementById('expUnitSearch');
            if (omniInput) omniInput.value = '';
            if (omniClear) omniClear.classList.add('hidden');
            if (unitInput) unitInput.value = '';
        }

        populatePeriodControls();

        if (munChanged || (!opts.silentRender && typeof window !== 'undefined' && window.APP_STATE && window.APP_STATE.activeSection === 'explorador')) {
            render();
        }
    }

    function bindEvents() {
        // Atalho global Ctrl+K / Cmd+K
        document.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'k') {
                const loggedIn = document.body && document.body.classList.contains('logged-in');
                if (!loggedIn) return;
                e.preventDefault();
                openQuickSearch();
            } else if (e.key === 'Escape') {
                const modal = document.getElementById('modalQuickSearch');
                if (modal && !modal.classList.contains('hidden')) {
                    closeQuickSearch();
                } else {
                    hideOmniboxDropdown();
                }
            }
        });

        // Botão header
        const btnHeader = document.getElementById('btnOpenQuickSearch');
        if (btnHeader) {
            btnHeader.addEventListener('click', () => openQuickSearch());
        }

        // Modal Quick Search (Ctrl+K)
        const qsOverlay = document.getElementById('modalQuickSearch');
        const qsInput = document.getElementById('qsSearchInput');
        const qsClose = document.getElementById('btnCloseQuickSearch');
        if (qsOverlay) {
            qsOverlay.addEventListener('click', (e) => {
                if (e.target === qsOverlay) closeQuickSearch();
            });
        }
        if (qsClose) {
            qsClose.addEventListener('click', () => closeQuickSearch());
        }
        if (qsInput) {
            qsInput.addEventListener('input', () => {
                state.qsHighlight = 0;
                renderQuickSearchResults();
            });
            qsInput.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (state.qsItems.length > 0) {
                        state.qsHighlight = (state.qsHighlight + 1) % state.qsItems.length;
                        renderQuickSearchResults();
                    }
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (state.qsItems.length > 0) {
                        state.qsHighlight = (state.qsHighlight - 1 + state.qsItems.length) % state.qsItems.length;
                        renderQuickSearchResults();
                    }
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const picked = state.qsItems[state.qsHighlight] || state.qsItems[0];
                    if (picked) {
                        closeQuickSearch();
                        openEntity(picked.type, picked.code);
                    }
                }
            });
        }

        document.querySelectorAll('#qsTypeChips .exp-chip').forEach(btn => {
            btn.addEventListener('click', () => {
                state.qsType = btn.dataset.type || 'all';
                state.qsHighlight = 0;
                document.querySelectorAll('#qsTypeChips .exp-chip').forEach(b => b.classList.toggle('active', b === btn));
                renderQuickSearchResults();
                if (qsInput) qsInput.focus();
            });
        });

        // Omnibox dentro da seção Rastreio 360°
        const omniInput = document.getElementById('expOmniboxInput');
        const omniClear = document.getElementById('btnExpOmniboxClear');
        if (omniInput) {
            omniInput.addEventListener('focus', () => renderOmniboxDropdown());
            omniInput.addEventListener('input', () => {
                state.omniboxHighlight = 0;
                if (omniClear) omniClear.classList.toggle('hidden', !omniInput.value.trim());
                renderOmniboxDropdown();
            });
            omniInput.addEventListener('keydown', (e) => {
                if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    if (state.omniboxItems.length > 0) {
                        state.omniboxHighlight = (state.omniboxHighlight + 1) % state.omniboxItems.length;
                        renderOmniboxDropdown();
                    }
                } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    if (state.omniboxItems.length > 0) {
                        state.omniboxHighlight = (state.omniboxHighlight - 1 + state.omniboxItems.length) % state.omniboxItems.length;
                        renderOmniboxDropdown();
                    }
                } else if (e.key === 'Enter') {
                    e.preventDefault();
                    const picked = state.omniboxItems[state.omniboxHighlight] || state.omniboxItems[0];
                    if (picked) {
                        hideOmniboxDropdown();
                        selectTarget(picked.type, picked.code);
                    }
                }
            });
        }
        if (omniClear) {
            omniClear.addEventListener('click', () => {
                if (omniInput) omniInput.value = '';
                omniClear.classList.add('hidden');
                state.selectedTarget = null;
                state.lastResult = null;
                state.expandedUnits.clear();
                render();
                if (omniInput) omniInput.focus();
            });
        }

        document.querySelectorAll('#expTypeChips .exp-chip').forEach(btn => {
            btn.addEventListener('click', () => {
                state.omniboxType = btn.dataset.type || 'all';
                state.omniboxHighlight = 0;
                document.querySelectorAll('#expTypeChips .exp-chip').forEach(b => b.classList.toggle('active', b === btn));
                renderOmniboxDropdown();
                if (omniInput) omniInput.focus();
            });
        });

        document.addEventListener('click', (e) => {
            if (!e.target.closest('.exp-omnibox-card')) {
                hideOmniboxDropdown();
            }
        });

        // Controles de refino
        const selAno = document.getElementById('expFilterAno');
        if (selAno) {
            selAno.addEventListener('change', (e) => {
                state.filters.ano = e.target.value || 'all';
                state.filters.competencia = 'all';
                populatePeriodControls();
                render();
            });
        }
        const selCmp = document.getElementById('expFilterCmp');
        if (selCmp) {
            selCmp.addEventListener('change', (e) => {
                state.filters.competencia = e.target.value || 'all';
                render();
            });
        }
        const selSit = document.getElementById('expFilterSituacao');
        if (selSit) {
            selSit.addEventListener('change', (e) => {
                state.filters.situacao = e.target.value || 'all';
                render();
            });
        }
        const selDisp = document.getElementById('expDisplayMode');
        if (selDisp) {
            selDisp.addEventListener('change', (e) => {
                state.displayMode = e.target.value || 'both';
                render();
            });
        }
        const selSort = document.getElementById('expSortBy');
        if (selSort) {
            selSort.addEventListener('change', (e) => {
                state.sortBy = e.target.value || 'val_desc';
                render();
            });
        }
        const inpUnitSearch = document.getElementById('expUnitSearch');
        if (inpUnitSearch) {
            inpUnitSearch.addEventListener('input', (e) => {
                state.filters.unitSearch = e.target.value || '';
                render();
            });
        }
        const btnZerados = document.getElementById('btnExpOnlyZerados');
        if (btnZerados) {
            btnZerados.addEventListener('click', () => {
                state.filters.onlyZerados = !state.filters.onlyZerados;
                render();
            });
        }
    }

    function populatePeriodControls() {
        const index = ensureIndex();
        const selAno = document.getElementById('expFilterAno');
        const selCmp = document.getElementById('expFilterCmp');
        if (!index) return;

        if (selAno) {
            const curAno = state.filters.ano;
            selAno.innerHTML = `<option value="all">Todos os anos</option>` +
                index.anosDisponiveis.map(a => `<option value="${esc(a)}">${esc(a)}</option>`).join('');
            selAno.value = index.anosDisponiveis.includes(curAno) ? curAno : 'all';
            state.filters.ano = selAno.value;
        }
        if (selCmp) {
            const cmps = state.filters.ano === 'all'
                ? index.competenciasDisponiveis
                : index.competenciasDisponiveis.filter(c => c.endsWith('/' + state.filters.ano));
            const curCmp = state.filters.competencia;
            selCmp.innerHTML = `<option value="all">Todas (${cmps.length})</option>` +
                cmps.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
            selCmp.value = cmps.includes(curCmp) ? curCmp : 'all';
            state.filters.competencia = selCmp.value;
        }
    }

    function openQuickSearch(initialQuery = '') {
        init();
        const modal = document.getElementById('modalQuickSearch');
        const input = document.getElementById('qsSearchInput');
        if (!modal) return;
        modal.classList.remove('hidden');
        state.qsHighlight = 0;
        if (input) {
            input.value = initialQuery || '';
            setTimeout(() => input.focus(), 20);
        }
        renderQuickSearchResults();
    }

    function closeQuickSearch() {
        const modal = document.getElementById('modalQuickSearch');
        if (modal) modal.classList.add('hidden');
    }

    function renderQuickSearchResults() {
        const container = document.getElementById('qsResultsList');
        const input = document.getElementById('qsSearchInput');
        if (!container) return;

        const index = ensureIndex();
        if (!index || index.all.length === 0) {
            state.qsItems = [];
            container.innerHTML = `<div class="exp-ac-empty">Nenhum dado de produção SIA/SUS carregado no momento.</div>`;
            return;
        }

        const q = input ? input.value.trim() : '';
        if (!q && state.qsType === 'all') {
            const recents = loadRecent();
            const seenKeys = new Set(recents.map(r => `${r.type}::${r.code}`));
            const topCbos = index.sugestoes.cbos.filter(it => !seenKeys.has(`${it.type}::${it.code}`)).slice(0, 4);
            topCbos.forEach(it => seenKeys.add(`${it.type}::${it.code}`));
            const topProcs = index.sugestoes.procedimentos.filter(it => !seenKeys.has(`${it.type}::${it.code}`)).slice(0, 4);
            const combined = [...recents, ...topCbos, ...topProcs];
            state.qsItems = combined;

            let html = '';
            let idx = 0;
            if (recents.length > 0) {
                html += `<div class="qs-section-label">Buscas Recentes</div>`;
                recents.forEach(item => {
                    html += renderAutocompleteRow(item, idx, 'qs');
                    idx++;
                });
            }
            if (topCbos.length > 0) {
                html += `<div class="qs-section-label">CBOs com Maior Produção</div>`;
                topCbos.forEach(item => {
                    html += renderAutocompleteRow(item, idx, 'qs');
                    idx++;
                });
            }
            if (topProcs.length > 0) {
                html += `<div class="qs-section-label">Procedimentos com Maior Produção</div>`;
                topProcs.forEach(item => {
                    html += renderAutocompleteRow(item, idx, 'qs');
                    idx++;
                });
            }
            container.innerHTML = html || `<div class="exp-ac-empty">Digite um código CBO, Procedimento, Subgrupo ou Unidade...</div>`;
            return;
        }

        const matches = window.ExploradorEngine.searchIndex(index, q, { type: state.qsType, limit: 20 });
        state.qsItems = matches;
        if (matches.length === 0) {
            container.innerHTML = `<div class="exp-ac-empty">Nenhum resultado para <strong>${esc(q)}</strong>. Tente código CBO (6 dígitos), código SIGTAP ou parte do nome.</div>`;
            return;
        }

        container.innerHTML = matches.map((item, i) => renderAutocompleteRow(item, i, 'qs')).join('');
    }

    function renderOmniboxDropdown() {
        const dropdown = document.getElementById('expOmniboxDropdown');
        const input = document.getElementById('expOmniboxInput');
        if (!dropdown || !input) return;

        const index = ensureIndex();
        if (!index || index.all.length === 0) {
            dropdown.classList.add('hidden');
            return;
        }

        const q = input.value.trim();
        const matches = window.ExploradorEngine.searchIndex(index, q, { type: state.omniboxType, limit: 18 });
        state.omniboxItems = matches;

        if (matches.length === 0) {
            dropdown.innerHTML = `<div class="exp-ac-empty">Nenhum resultado encontrado para <strong>${esc(q)}</strong>.</div>`;
            dropdown.classList.remove('hidden');
            return;
        }

        dropdown.innerHTML = matches.map((item, i) => renderAutocompleteRow(item, i, 'omni')).join('');
        dropdown.classList.remove('hidden');
    }

    function hideOmniboxDropdown() {
        const dropdown = document.getElementById('expOmniboxDropdown');
        if (dropdown) dropdown.classList.add('hidden');
    }

    function renderAutocompleteRow(item, idx, source) {
        const isActive = source === 'qs' ? (idx === state.qsHighlight) : (idx === state.omniboxHighlight);
        const typeLabel = TYPE_LABELS[item.type] || item.type;
        const valText = item.valAprovado !== undefined ? fmtMoeda(item.valAprovado) : '';
        const metaText = item.qtdUnidades !== undefined
            ? `${item.qtdUnidades} unidade${item.qtdUnidades === 1 ? '' : 's'}`
            : (item.qtdAprovada !== undefined ? `${fmtNum(item.qtdAprovada)} qtd` : '');

        return `<div class="exp-ac-item ${isActive ? 'is-active' : ''}" onclick="ExploradorModule._pickAutocomplete('${esc(source)}', ${idx})">
            <div class="exp-ac-left">
                <span class="exp-type-badge exp-badge-${esc(item.type)}">${esc(typeLabel)}</span>
                <div class="exp-ac-texts">
                    <div class="exp-ac-title">${esc(item.label || item.code)}</div>
                    <div class="exp-ac-sub">${esc(item.subtitle || item.code)}</div>
                </div>
            </div>
            <div class="exp-ac-right">
                ${valText ? `<div class="exp-ac-val">${valText}</div>` : ''}
                ${metaText ? `<div class="exp-ac-meta">${esc(metaText)}</div>` : ''}
            </div>
        </div>`;
    }

    function _pickAutocomplete(source, idx) {
        const list = source === 'qs' ? state.qsItems : state.omniboxItems;
        const item = list[idx];
        if (!item) return;
        if (source === 'qs') {
            closeQuickSearch();
            openEntity(item.type, item.code);
        } else {
            hideOmniboxDropdown();
            selectTarget(item.type, item.code);
        }
    }

    function openEntity(type, code) {
        init();
        if (typeof window.navigateTo === 'function') {
            window.navigateTo('explorador');
        }
        selectTarget(type, code);
    }

    function selectTarget(type, code) {
        if (!type || !code) return;
        state.selectedTarget = { type, code: String(code) };
        state.expandedUnits.clear();
        state.filters.onlyZerados = false;
        state.filters.unitSearch = '';
        const inpUnit = document.getElementById('expUnitSearch');
        if (inpUnit) inpUnit.value = '';

        state.activeTab = (type === 'unidade') ? 'cbos' : 'unidades';
        render();

        if (state.lastResult && state.lastResult.target) {
            const t = state.lastResult.target;
            saveRecent({ type: t.type, code: t.code, label: t.title, subtitle: t.subtitle });
            const omniInput = document.getElementById('expOmniboxInput');
            const omniClear = document.getElementById('btnExpOmniboxClear');
            if (omniInput) omniInput.value = `${t.code} — ${t.title}`;
            if (omniClear) omniClear.classList.remove('hidden');
        }
    }

    function setTab(tab) {
        state.activeTab = tab;
        renderResultBody();
    }

    function toggleUnitExpand(uId) {
        if (state.expandedUnits.has(uId)) {
            state.expandedUnits.delete(uId);
        } else {
            state.expandedUnits.add(uId);
        }
        renderResultBody();
    }

    function formatDeltaBadge(v) {
        if (!v || !v.anteriorCmp) {
            return `<span class="exp-delta exp-delta-flat">1 período</span>`;
        }
        if (v.zerouNoUltimo) {
            return `<span class="exp-delta exp-delta-zero" title="Tinha produção anterior e zerou em ${esc(v.ultimoCmp)}"><i class="fas fa-exclamation-triangle"></i> Zerou (${esc(v.ultimoCmp)})</span>`;
        }
        if (v.novoNoUltimo) {
            return `<span class="exp-delta exp-delta-new" title="Iniciou produção em ${esc(v.ultimoCmp)}"><i class="fas fa-star"></i> Novo</span>`;
        }
        const useQtd = state.displayMode === 'qtd' || (v.deltaVal === 0 && v.deltaQtd !== 0);
        const delta = useQtd ? v.deltaQtd : v.deltaVal;
        const pct = useQtd ? v.deltaQtdPct : v.deltaValPct;

        if (delta > 0) {
            const pctStr = pct !== null ? ` (+${fmtPct(pct)})` : '';
            return `<span class="exp-delta exp-delta-up" title="${esc(v.anteriorCmp)} → ${esc(v.ultimoCmp)}">▲ ${useQtd ? fmtNum(delta) : fmtMoeda(delta)}${pctStr}</span>`;
        }
        if (delta < 0) {
            const pctStr = pct !== null ? ` (${fmtPct(pct)})` : '';
            return `<span class="exp-delta exp-delta-down" title="${esc(v.anteriorCmp)} → ${esc(v.ultimoCmp)}">▼ ${useQtd ? fmtNum(delta) : fmtMoeda(delta)}${pctStr}</span>`;
        }
        return `<span class="exp-delta exp-delta-flat">= Estável</span>`;
    }

    function sortUnits(unidades) {
        const list = [...unidades];
        switch (state.sortBy) {
            case 'qtd_desc':
                return list.sort((a, b) => (b.qtdAprovada - a.qtdAprovada) || (b.valAprovado - a.valAprovado));
            case 'glosa_desc':
                return list.sort((a, b) => (b.valGlosado - a.valGlosado) || (b.qtdGlosada - a.qtdGlosada));
            case 'delta_down':
                return list.sort((a, b) =>
                    ((a.variacaoUltimoMes?.deltaVal || 0) - (b.variacaoUltimoMes?.deltaVal || 0)) ||
                    ((a.variacaoUltimoMes?.deltaQtd || 0) - (b.variacaoUltimoMes?.deltaQtd || 0))
                );
            case 'nome_asc':
                return list.sort((a, b) => a.nome.localeCompare(b.nome));
            case 'val_desc':
            default:
                return list.sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));
        }
    }

    function render() {
        const emptyWrap = document.getElementById('expEmptyState');
        const resultWrap = document.getElementById('expResultState');
        if (!emptyWrap || !resultWrap) return;

        const base = getBaseData();
        const index = ensureIndex();

        if (!base || !index || index.all.length === 0) {
            emptyWrap.classList.remove('hidden');
            resultWrap.classList.add('hidden');
            emptyWrap.innerHTML = `<div class="exp-suggest-card" style="text-align:center; padding: 2rem;">
                <i class="fas fa-database" style="font-size: 2rem; color: var(--gray-400); margin-bottom: 0.6rem;"></i>
                <h4 style="justify-content:center;">Nenhuma base SIA/SUS carregada</h4>
                <p style="font-size:0.84rem; color:var(--gray-500);">Importe arquivos TXT do SIA/SUS ou selecione um município ativo para usar o Rastreio 360° / Consulta Reversa.</p>
            </div>`;
            return;
        }

        if (!state.selectedTarget) {
            emptyWrap.classList.remove('hidden');
            resultWrap.classList.add('hidden');
            renderEmptySuggestions(index);
            return;
        }

        const result = window.ExploradorEngine.queryEntity(base, state.selectedTarget, {
            anos: state.filters.ano !== 'all' ? [state.filters.ano] : [],
            competencias: state.filters.competencia !== 'all' ? [state.filters.competencia] : [],
            situacao: state.filters.situacao,
            onlyZerados: state.filters.onlyZerados,
            unitSearch: state.filters.unitSearch
        });

        state.lastResult = result;
        state.lastCnesCross = computeCnesCross(result);
        emptyWrap.classList.add('hidden');
        resultWrap.classList.remove('hidden');

        renderEntityHeaderAndKpis(result);
        renderResultBody();
    }

    function renderEmptySuggestions(index) {
        const emptyWrap = document.getElementById('expEmptyState');
        if (!emptyWrap) return;
        const recents = loadRecent();

        const makeCard = (title, icon, items) => {
            if (!items || items.length === 0) return '';
            return `<div class="exp-suggest-card">
                <h4><i class="${icon}" style="color:var(--sus-blue-mid);"></i> ${title}</h4>
                <div class="exp-suggest-list">
                    ${items.map(it => `
                        <button type="button" class="exp-suggest-btn" onclick="ExploradorModule.selectTarget('${esc(it.type)}', '${esc(it.code)}')">
                            <div style="min-width:0; display:flex; align-items:center; gap:0.45rem;">
                                <span class="exp-type-badge exp-badge-${esc(it.type)}">${esc(TYPE_LABELS[it.type] || it.type)}</span>
                                <span class="exp-suggest-btn-label" title="${esc(it.label)}">${esc(it.code)} — ${esc(it.label)}</span>
                            </div>
                            <span class="exp-suggest-btn-meta">${it.qtdUnidades !== undefined ? `${it.qtdUnidades} un.` : (it.valAprovado !== undefined ? fmtMoeda(it.valAprovado) : '')}</span>
                        </button>
                    `).join('')}
                </div>
            </div>`;
        };

        emptyWrap.innerHTML = `<div class="exp-empty-grid">
            ${recents.length > 0 ? makeCard('Buscas Recentes', 'fas fa-history', recents) : ''}
            ${makeCard('Top CBOs — Ver Unidades por Ocupação', 'fas fa-user-md', index.sugestoes.cbos)}
            ${makeCard('Top Procedimentos — Ver Unidades Executoras', 'fas fa-stethoscope', index.sugestoes.procedimentos)}
            ${makeCard('Principais Subgrupos SIGTAP', 'fas fa-layer-group', index.sugestoes.subgrupos)}
        </div>`;
    }

    function renderEntityHeaderAndKpis(res) {
        const fallbackBanner = document.getElementById('expFallbackBanner');
        if (fallbackBanner) {
            fallbackBanner.classList.toggle('hidden', !res.isFallback);
        }

        const bannerEl = document.getElementById('expEntityBanner');
        if (bannerEl) {
            const t = res.target;
            const pills = [];
            if (t.meta && t.meta.vlSa !== undefined) pills.push(`Tabela SIGTAP (VL_SA): ${fmtMoeda(t.meta.vlSa)}`);
            if (t.meta && t.meta.financiamento) pills.push(`Financiamento: ${t.meta.financiamento}`);
            if (t.meta && t.meta.complexidade) pills.push(`Complexidade: ${t.meta.complexidade}`);
            if (res.competencias.length > 0) pills.push(`${res.competencias.length} competência(s): ${res.competencias[0]}${res.competencias.length > 1 ? ' → ' + res.competencias[res.competencias.length - 1] : ''}`);

            bannerEl.innerHTML = `
                <div>
                    <div class="exp-entity-title-row">
                        <span class="exp-type-badge exp-badge-${esc(t.type)}">${esc(TYPE_LABELS[t.type] || t.type)}</span>
                        <span class="exp-entity-title">${esc(t.title)}</span>
                    </div>
                    <div class="exp-entity-sub">
                        <span>${esc(t.subtitle)}</span>
                        ${pills.map(p => `<span class="exp-entity-pill">${esc(p)}</span>`).join('')}
                    </div>
                </div>
                <div class="exp-entity-actions">
                    <button type="button" class="btn-exp-export btn-exp-pdf" id="btnExpExportPDF" onclick="ExploradorModule.exportPDF()" title="Exportar Rastreio 360° em PDF institucional">
                        <i class="fas fa-file-pdf"></i><span>PDF Rastreio 360°</span>
                    </button>
                    <button type="button" class="btn-exp-export btn-exp-excel" id="btnExpExportExcel" onclick="ExploradorModule.exportExcel()" title="Exportar planilha estruturada em Excel (.xlsx)">
                        <i class="fas fa-file-excel"></i><span>Excel (.xlsx)</span>
                    </button>
                    <button type="button" class="btn-quick-search-header" onclick="ExploradorModule.openQuickSearch()">
                        <i class="fas fa-exchange-alt"></i> Trocar consulta <kbd>Ctrl+K</kbd>
                    </button>
                </div>
            `;
        }

        const kpiEl = document.getElementById('expKpiGrid');
        if (kpiEl) {
            const r = res.resumo;
            const isUni = res.target.type === 'unidade';
            const card1 = isUni
                ? {
                    label: 'CBOs / Procedimentos',
                    val: `${fmtNum(res.cbosUnidade.length)} / ${fmtNum(res.procedimentosUnidade.length)}`,
                    sub: 'Ocupações e procedimentos distintos'
                }
                : {
                    label: 'Unidades com Produção',
                    val: `${fmtNum(r.totalUnidadesComProducao)} de ${fmtNum(r.totalUnidadesBase)}`,
                    sub: r.totalUnidadesBase > 0
                        ? `${fmtPct((r.totalUnidadesComProducao / r.totalUnidadesBase) * 100)} da rede municipal`
                        : 'Rede analisada'
                };

            kpiEl.innerHTML = `
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">${card1.label}</span>
                    <span class="exp-kpi-value" style="color:var(--sus-blue);">${card1.val}</span>
                    <span class="exp-kpi-sub">${card1.sub}</span>
                </div>
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Quantidade Aprovada</span>
                    <span class="exp-kpi-value">${fmtNum(r.qtdAprovada)}</span>
                    <span class="exp-kpi-sub">de ${fmtNum(r.qtdApresentada)} apres. (${fmtPct(r.pctAprovacaoQtd)})</span>
                </div>
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Valor Aprovado</span>
                    <span class="exp-kpi-value" style="color:var(--sus-green);">${fmtMoeda(r.valAprovado)}</span>
                    <span class="exp-kpi-sub">de ${fmtMoeda(r.valApresentado)} apres. (${fmtPct(r.pctAprovacaoVal)})</span>
                </div>
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Glosa no Período</span>
                    <span class="exp-kpi-value" style="color:${r.valGlosado > 0 || r.qtdGlosada > 0 ? 'var(--sus-red)' : 'var(--gray-700)'};">${fmtMoeda(r.valGlosado)}</span>
                    <span class="exp-kpi-sub">${fmtNum(r.qtdGlosada)} procedimentos glosados</span>
                </div>
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Último Mês vs Anterior</span>
                    <div style="margin-top:0.2rem;">${formatDeltaBadge(r.variacaoGeral)}</div>
                    <span class="exp-kpi-sub">${r.variacaoGeral.anteriorCmp ? `${esc(r.variacaoGeral.anteriorCmp)} → ${esc(r.variacaoGeral.ultimoCmp)}` : 'Competência única'}</span>
                </div>
            `;
        }

        const btnZerados = document.getElementById('btnExpOnlyZerados');
        const zeradosCount = document.getElementById('expZeradosCount');
        if (zeradosCount) zeradosCount.textContent = String(res.matrizMensal.alertasZeradosCount || 0);
        if (btnZerados) {
            btnZerados.classList.toggle('active', Boolean(state.filters.onlyZerados));
            btnZerados.classList.toggle('hidden', res.target.type === 'unidade' || res.competencias.length < 2);
        }

        // Renderizar barra de abas conforme tipo de entidade
        const tabsBar = document.getElementById('expTabsContainer');
        if (tabsBar) {
            const isUni = res.target.type === 'unidade';
            const cnesCross = state.lastCnesCross;
            const cnesAlerts = cnesCross && cnesCross.disponivel
                ? (Number(cnesCross.resumo.totalOciosas || 0) + Number(cnesCross.resumo.totalSemVinculo || 0))
                : 0;
            const cnesTabLabel = cnesAlerts > 0
                ? `Cruzamento CNES (${cnesAlerts} alerta${cnesAlerts === 1 ? '' : 's'})`
                : 'Cruzamento CNES';

            const tabs = isUni
                ? [
                    { id: 'cbos', icon: 'fas fa-user-md', label: `CBOs da Unidade (${res.cbosUnidade.length})` },
                    { id: 'procedimentos', icon: 'fas fa-stethoscope', label: `Procedimentos (${res.procedimentosUnidade.length})` },
                    { id: 'cnes', icon: 'fas fa-hospital-user', label: cnesTabLabel },
                    { id: 'graficos', icon: 'fas fa-chart-line', label: 'Evolução Mensal' }
                ]
                : [
                    { id: 'unidades', icon: 'fas fa-hospital', label: `Unidades (${res.unidades.length})` },
                    { id: 'matriz', icon: 'fas fa-table', label: `Matriz Mês a Mês (${res.competencias.length} comp.)` },
                    ...(supportsCnesCross(res.target.type) ? [{ id: 'cnes', icon: 'fas fa-hospital-user', label: cnesTabLabel }] : []),
                    { id: 'graficos', icon: 'fas fa-chart-area', label: 'Gráficos' }
                ];

            if (!tabs.some(t => t.id === state.activeTab)) {
                state.activeTab = tabs[0].id;
            }

            tabsBar.innerHTML = tabs.map(t => `
                <button type="button" class="exp-tab-btn ${state.activeTab === t.id ? 'active' : ''}" onclick="ExploradorModule.setTab('${t.id}')">
                    <i class="${t.icon}"></i> ${esc(t.label)}
                </button>
            `).join('');
        }
    }

    function destroyCharts() {
        if (state.charts.temporal) {
            try { state.charts.temporal.destroy(); } catch (e) {}
            state.charts.temporal = null;
        }
        if (state.charts.topUnidades) {
            try { state.charts.topUnidades.destroy(); } catch (e) {}
            state.charts.topUnidades = null;
        }
    }

    function renderResultBody() {
        const body = document.getElementById('expResultBody');
        const res = state.lastResult;
        if (!body || !res) return;

        // Atualizar classe active nas abas
        document.querySelectorAll('#expTabsContainer .exp-tab-btn').forEach(btn => {
            const onclick = btn.getAttribute('onclick') || '';
            btn.classList.toggle('active', onclick.includes(`'${state.activeTab}'`));
        });

        destroyCharts();

        if (res.target.type === 'unidade') {
            if (state.activeTab === 'cbos') {
                body.innerHTML = renderUnidadeCbosTable(res);
            } else if (state.activeTab === 'procedimentos') {
                body.innerHTML = renderUnidadeProcsTable(res);
            } else if (state.activeTab === 'cnes') {
                body.innerHTML = renderCnesAuditTab(res);
            } else {
                body.innerHTML = renderChartsHtml(res);
                setTimeout(() => mountCharts(res), 20);
            }
            return;
        }

        if (state.activeTab === 'unidades') {
            body.innerHTML = renderUnitsAccordionTable(res);
        } else if (state.activeTab === 'matriz') {
            body.innerHTML = renderMatrizMensal(res);
        } else if (state.activeTab === 'cnes') {
            body.innerHTML = renderCnesAuditTab(res);
        } else {
            body.innerHTML = renderChartsHtml(res);
            setTimeout(() => mountCharts(res), 20);
        }
    }

    function renderUnitsAccordionTable(res) {
        const unidades = sortUnits(res.unidades);
        if (unidades.length === 0) {
            return `<div class="table-container" style="padding:2rem; text-align:center; color:var(--gray-500);">
                <i class="fas fa-search" style="font-size:1.5rem; margin-bottom:0.5rem;"></i>
                <div>Nenhuma unidade encontrada para os filtros selecionados.</div>
            </div>`;
        }

        const isCboTarget = res.target.type === 'cbo' || res.target.type === 'cbo_familia';
        const detailHeading = isCboTarget
            ? '<i class="fas fa-stethoscope"></i> Procedimentos realizados por este CBO nesta unidade'
            : '<i class="fas fa-user-md"></i> Profissões (CBO) que executaram nesta unidade';

        const rows = unidades.map((u, idx) => {
            const expanded = state.expandedUnits.has(u.uId);
            const totalCmps = res.competencias.length;
            const freqText = totalCmps > 0 ? `${u.mesesComProducao}/${totalCmps} m` : '—';

            let drillHtml = '';
            if (expanded) {
                const miniMonthsHtml = res.competencias.length > 0
                    ? `<div class="exp-drilldown-block">
                        <h5><i class="fas fa-calendar-alt"></i> Evolução Mês a Mês — ${esc(u.nome)}</h5>
                        <div class="exp-mini-months">
                            ${u.serieMensal.map(m => {
                                const isZero = m.qtdAprovada === 0 && m.valAprovado === 0;
                                return `<div class="exp-mini-month-card ${isZero ? 'is-zero' : ''}">
                                    <span class="exp-mini-month-cmp">${esc(m.cmp)}</span>
                                    <span class="exp-mini-month-val">${fmtMoeda(m.valAprovado)}</span>
                                    <span class="exp-mini-month-qtd">${fmtNum(m.qtdAprovada)} aprov. ${m.qtdGlosada > 0 ? `· <span class="text-red">${fmtNum(m.qtdGlosada)} glos.</span>` : ''}</span>
                                </div>`;
                            }).join('')}
                        </div>
                    </div>`
                    : '';

                const detalhesHtml = u.detalhes && u.detalhes.length > 0
                    ? `<div class="exp-drilldown-block">
                        <h5>${detailHeading} (${u.detalhes.length})</h5>
                        <table class="data-table" style="font-size:0.78rem; background:#fff;">
                            <thead>
                                <tr>
                                    <th>${isCboTarget ? 'Procedimento (clique para pivotar)' : 'CBO / Profissão (clique para pivotar)'}</th>
                                    <th class="text-right">Qtd. Aprovada</th>
                                    <th class="text-right">Valor Aprovado</th>
                                    <th class="text-right">Glosa (R$)</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${u.detalhes.slice(0, 30).map(d => `
                                    <tr>
                                        <td>
                                            ${d.code && d.code !== '—'
                                                ? `<button type="button" class="exp-pivot-link" onclick="ExploradorModule.selectTarget('${esc(d.type)}', '${esc(d.code)}')"><strong>${esc(d.code)}</strong> — ${esc(d.label)}</button>`
                                                : `<strong>${esc(d.code)}</strong> — ${esc(d.label)}`}
                                        </td>
                                        <td class="text-right mono">${fmtNum(d.qtdAprovada)}</td>
                                        <td class="text-right mono fw-bold">${fmtMoeda(d.valAprovado)}</td>
                                        <td class="text-right mono ${d.valGlosado > 0 ? 'text-red' : ''}">${fmtMoeda(d.valGlosado)}</td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                        ${u.detalhes.length > 30 ? `<div style="font-size:0.72rem; color:var(--gray-500); margin-top:0.35rem;">Exibindo top 30 de ${u.detalhes.length} itens.</div>` : ''}
                    </div>`
                    : '';

                const glosasHtml = u.motivosGlosa && u.motivosGlosa.length > 0
                    ? `<div class="exp-drilldown-block">
                        <h5><i class="fas fa-exclamation-triangle" style="color:var(--sus-red);"></i> Motivos de Glosa nesta Unidade</h5>
                        <div style="display:flex; gap:0.45rem; flex-wrap:wrap;">
                            ${u.motivosGlosa.slice(0, 5).map(g => `
                                <span class="badge" style="background:#fef2f2; color:#991b1b; border:1px solid #fecaca; padding:0.25rem 0.55rem; border-radius:6px; font-size:0.73rem;">
                                    ${esc(g.motivo)} · <strong>${fmtMoeda(g.valGlosado)}</strong> (${fmtNum(g.qtdGlosada)} qtd)
                                </span>
                            `).join('')}
                        </div>
                    </div>`
                    : '';

                drillHtml = `<tr>
                    <td colspan="9" class="exp-drilldown-cell">
                        <div class="exp-drilldown-wrap">
                            ${miniMonthsHtml}
                            ${detalhesHtml}
                            ${glosasHtml}
                            ${(!miniMonthsHtml && !detalhesHtml) ? `<div style="font-size:0.78rem; color:var(--gray-500);">Sem detalhamento adicional disponível para esta base.</div>` : ''}
                        </div>
                    </td>
                </tr>`;
            }

            const normCnes = window.ExploradorEngine && typeof window.ExploradorEngine.normalizeCnesCode === 'function'
                ? window.ExploradorEngine.normalizeCnesCode(u.cnes || u.uId)
                : '';
            const cnesUnitInfo = (state.lastCnesCross && state.lastCnesCross.disponivel && normCnes && state.lastCnesCross.porCnes)
                ? state.lastCnesCross.porCnes[normCnes]
                : null;
            const cnesInlineBadge = cnesUnitInfo
                ? (cnesUnitInfo.status === 'CONFORME'
                    ? `<span class="exp-cnes-badge exp-cnes-ok" title="Lotação confirmada no CNES vigente (${esc(cnesUnitInfo.cnes)}): ${cnesUnitInfo.qtdProfissionais} profissional(is), ${cnesUnitInfo.chAmbTotal}h amb./sem"><i class="fas fa-check-circle"></i> ${cnesUnitInfo.qtdProfissionais} prof. CNES (${cnesUnitInfo.chAmbTotal}h)${normCnes && normCnes !== cnesUnitInfo.cnes ? ` · ${esc(cnesUnitInfo.cnes)}` : ''}</span>`
                    : `<span class="exp-cnes-badge exp-cnes-risco" title="Produção faturada no SIA sem profissional ativo neste CBO no CNES vigente"><i class="fas fa-exclamation-triangle"></i> Sem vínculo CNES</span>`)
                : '';

            return `<tr class="exp-unit-row" onclick="ExploradorModule.toggleUnitExpand('${esc(u.uId)}')">
                <td class="text-center fw-bold">
                    <i class="fas fa-chevron-${expanded ? 'down' : 'right'}" style="margin-right:6px; color:var(--sus-blue-mid);"></i>${idx + 1}
                </td>
                <td>
                    <strong>${esc(u.nome)}</strong>
                    <div style="font-size:0.71rem; color:var(--gray-500); display:flex; align-items:center; gap:0.4rem; flex-wrap:wrap; margin-top:2px;">
                        <span>CNES: ${esc(u.cnes || '—')}</span>
                        ${cnesInlineBadge}
                        <button type="button" class="btn-unit-raiox-inline" onclick="event.stopPropagation(); ExploradorModule.selectTarget('unidade', '${esc(u.uId)}')" title="Abrir Rastreio 360° desta unidade">Rastreio 360°</button>
                    </div>
                </td>
                <td class="text-right mono">${fmtNum(u.qtdAprovada)}</td>
                <td class="text-right mono fw-bold">${fmtMoeda(u.valAprovado)}</td>
                <td class="text-right mono ${u.valGlosado > 0 ? 'text-red fw-bold' : ''}">${fmtMoeda(u.valGlosado)}</td>
                <td class="text-right mono">${fmtPct(u.pctAprovacaoVal)}</td>
                <td class="text-right mono">${fmtPct(u.pctParticipacaoVal)}</td>
                <td class="text-center mono" title="Meses com produção / Total de competências">${esc(freqText)}</td>
                <td class="text-center">${formatDeltaBadge(u.variacaoUltimoMes)}</td>
            </tr>${drillHtml}`;
        }).join('');

        return `<div class="table-container">
            <div class="table-header-bar">
                <span><i class="fas fa-hospital"></i> Unidades com Produção (${unidades.length}) — Clique em uma unidade para expandir mês a mês e detalhamento</span>
            </div>
            <table class="data-table">
                <thead>
                    <tr>
                        <th class="text-center">#</th>
                        <th>Unidade / CNES</th>
                        <th class="text-right">Qtd. Aprovada</th>
                        <th class="text-right">Valor Aprovado</th>
                        <th class="text-right">Glosa (R$)</th>
                        <th class="text-right">% Aprov.</th>
                        <th class="text-right">% Partic.</th>
                        <th class="text-center">Freq.</th>
                        <th class="text-center">Último Mês</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
        </div>`;
    }

    function renderMatrizMensal(res) {
        const cmps = res.competencias || [];
        const unidades = sortUnits(res.unidades);
        if (cmps.length === 0) {
            return `<div class="table-container" style="padding:2rem; text-align:center; color:var(--gray-500);">
                A Matriz Mês a Mês requer uma base importada com linhas detalhadas por competência.
            </div>`;
        }
        if (unidades.length === 0) {
            return `<div class="table-container" style="padding:2rem; text-align:center; color:var(--gray-500);">
                Nenhuma unidade encontrada para os filtros selecionados.
            </div>`;
        }

        // Calcular valor máximo de célula para sombreamento suave
        // Se todos os valores financeiros forem zero (ex.: procedimentos APS com vl_sa = 0), usar quantidade.
        let useQtyHeat = state.displayMode === 'qtd';
        if (!useQtyHeat) {
            const hasAnyVal = unidades.some(u => u.serieMensal.some(m => m.valAprovado > 0));
            if (!hasAnyVal) useQtyHeat = true;
        }
        let maxCell = 0;
        unidades.forEach(u => {
            u.serieMensal.forEach(m => {
                const v = useQtyHeat ? m.qtdAprovada : m.valAprovado;
                if (v > maxCell) maxCell = v;
            });
        });

        const fmtCell = (m) => {
            if (state.displayMode === 'val') return fmtMoeda(m.valAprovado);
            if (state.displayMode === 'qtd') return fmtNum(m.qtdAprovada);
            return `${fmtMoeda(m.valAprovado)}<span class="exp-cell-sub">${fmtNum(m.qtdAprovada)} qtd</span>`;
        };

        const headerCols = cmps.map(c => `<th class="text-right">${esc(c)}</th>`).join('');
        const bodyRows = unidades.map(u => {
            const cells = u.serieMensal.map((m, idx) => {
                const metricVal = useQtyHeat ? m.qtdAprovada : m.valAprovado;
                const isLast = idx === u.serieMensal.length - 1;
                const isZeroAlert = isLast && u.variacaoUltimoMes && u.variacaoUltimoMes.zerouNoUltimo;
                const intensity = maxCell > 0 && metricVal > 0 ? Math.min(0.24, 0.04 + (metricVal / maxCell) * 0.2) : 0;
                const bgStyle = (!isZeroAlert && intensity > 0) ? `style="background: rgba(21, 101, 192, ${intensity.toFixed(3)});"` : '';
                const zeroCls = isZeroAlert ? 'exp-cell-zero-alert' : '';
                const text = (m.qtdAprovada === 0 && m.valAprovado === 0) ? (isZeroAlert ? '⚠️ 0' : '—') : fmtCell(m);
                return `<td class="text-right mono ${zeroCls}" ${bgStyle}>${text}</td>`;
            }).join('');

            const totalHtml = state.displayMode === 'val'
                ? fmtMoeda(u.valAprovado)
                : (state.displayMode === 'qtd' ? fmtNum(u.qtdAprovada) : `${fmtMoeda(u.valAprovado)}<span class="exp-cell-sub">${fmtNum(u.qtdAprovada)} qtd</span>`);

            return `<tr>
                <td class="exp-sticky-col">
                    <strong>${esc(u.nome)}</strong>
                    <div style="font-size:0.69rem; color:var(--gray-500);">CNES ${esc(u.cnes || '—')}</div>
                </td>
                ${cells}
                <td class="text-right mono fw-bold">${totalHtml}</td>
                <td class="text-center">${formatDeltaBadge(u.variacaoUltimoMes)}</td>
            </tr>`;
        }).join('');

        const footCols = cmps.map(cmp => {
            const tot = res.matrizMensal.totaisPorCompetencia[cmp] || { valAprovado: 0, qtdAprovada: 0 };
            return `<td class="text-right mono">${fmtCell(tot)}</td>`;
        }).join('');

        const footGrandTotal = state.displayMode === 'val'
            ? fmtMoeda(res.resumo.valAprovado)
            : (state.displayMode === 'qtd' ? fmtNum(res.resumo.qtdAprovada) : `${fmtMoeda(res.resumo.valAprovado)}<span class="exp-cell-sub">${fmtNum(res.resumo.qtdAprovada)} qtd</span>`);

        return `<div class="table-container">
            <div class="table-header-bar">
                <span><i class="fas fa-table"></i> Matriz Mês a Mês — Unidade × Competência (${unidades.length} unidades · ${cmps.length} competências)</span>
            </div>
            <div class="exp-matrix-scroll">
                <table class="exp-matrix-table">
                    <thead>
                        <tr>
                            <th class="exp-sticky-col">Unidade / CNES</th>
                            ${headerCols}
                            <th class="text-right">Total</th>
                            <th class="text-center">Δ Último Mês</th>
                        </tr>
                    </thead>
                    <tbody>${bodyRows}</tbody>
                    <tfoot>
                        <tr>
                            <td class="exp-sticky-col">TOTAL GERAL</td>
                            ${footCols}
                            <td class="text-right mono">${footGrandTotal}</td>
                            <td class="text-center">${formatDeltaBadge(res.resumo.variacaoGeral)}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>
        </div>`;
    }

    function renderUnidadeCbosTable(res) {
        const list = res.cbosUnidade || [];
        if (list.length === 0) {
            return `<div class="table-container" style="padding:2rem; text-align:center; color:var(--gray-500);">Nenhum CBO registrado nesta unidade para o período selecionado.</div>`;
        }
        return `<div class="table-container">
            <div class="table-header-bar">
                <span><i class="fas fa-user-md"></i> CBOs com Produção em ${esc(res.target.title)} (${list.length}) — Clique em um CBO para ver todas as unidades da rede</span>
            </div>
            <table class="data-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>CBO / Profissão</th>
                        <th class="text-right">Procs Distintos</th>
                        <th class="text-right">Qtd. Aprovada</th>
                        <th class="text-right">Valor Aprovado</th>
                        <th class="text-right">Glosa (R$)</th>
                        <th class="text-center">Último Mês</th>
                    </tr>
                </thead>
                <tbody>
                    ${list.map((c, i) => `
                        <tr>
                            <td class="text-center fw-bold">${i + 1}</td>
                            <td>
                                <button type="button" class="exp-pivot-link" onclick="ExploradorModule.selectTarget('cbo', '${esc(c.code)}')">
                                    <strong>CBO ${esc(c.code)}</strong> — ${esc(c.label)}
                                </button>
                            </td>
                            <td class="text-right mono">${fmtNum(c.qtdProcedimentos)}</td>
                            <td class="text-right mono">${fmtNum(c.qtdAprovada)}</td>
                            <td class="text-right mono fw-bold">${fmtMoeda(c.valAprovado)}</td>
                            <td class="text-right mono ${c.valGlosado > 0 ? 'text-red' : ''}">${fmtMoeda(c.valGlosado)}</td>
                            <td class="text-center">${formatDeltaBadge(c.variacaoUltimoMes)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>`;
    }

    function renderUnidadeProcsTable(res) {
        const list = res.procedimentosUnidade || [];
        if (list.length === 0) {
            return `<div class="table-container" style="padding:2rem; text-align:center; color:var(--gray-500);">Nenhum procedimento registrado nesta unidade para o período selecionado.</div>`;
        }
        return `<div class="table-container">
            <div class="table-header-bar">
                <span><i class="fas fa-stethoscope"></i> Procedimentos em ${esc(res.target.title)} (${list.length}) — Clique em um procedimento para ver todas as unidades executoras</span>
            </div>
            <table class="data-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Procedimento SIGTAP</th>
                        <th class="text-right">CBOs</th>
                        <th class="text-right">Qtd. Aprovada</th>
                        <th class="text-right">Valor Aprovado</th>
                        <th class="text-right">Glosa (R$)</th>
                        <th class="text-center">Último Mês</th>
                    </tr>
                </thead>
                <tbody>
                    ${list.map((p, i) => `
                        <tr>
                            <td class="text-center fw-bold">${i + 1}</td>
                            <td>
                                <button type="button" class="exp-pivot-link" onclick="ExploradorModule.selectTarget('procedimento', '${esc(p.code)}')">
                                    <strong>${esc(p.code)}</strong> — ${esc(p.label)}
                                </button>
                            </td>
                            <td class="text-right mono">${fmtNum(p.qtdCbos)}</td>
                            <td class="text-right mono">${fmtNum(p.qtdAprovada)}</td>
                            <td class="text-right mono fw-bold">${fmtMoeda(p.valAprovado)}</td>
                            <td class="text-right mono ${p.valGlosado > 0 ? 'text-red' : ''}">${fmtMoeda(p.valGlosado)}</td>
                            <td class="text-center">${formatDeltaBadge(p.variacaoUltimoMes)}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>`;
    }

    function renderChartsHtml(res) {
        const isUni = res.target.type === 'unidade';
        return `<div class="exp-charts-grid">
            <div class="chart-card">
                <div class="chart-header">
                    <span><i class="fas fa-chart-line"></i> Evolução Mensal — Valor Aprovado & Quantidade</span>
                </div>
                <div style="height:22rem;"><canvas id="expChartTemporal"></canvas></div>
            </div>
            <div class="chart-card">
                <div class="chart-header">
                    <span><i class="fas fa-trophy"></i> ${isUni ? 'Top 10 CBOs da Unidade' : 'Top 10 Unidades com Produção'}</span>
                </div>
                <div style="height:22rem;"><canvas id="expChartTopUnidades"></canvas></div>
            </div>
        </div>`;
    }

    function renderCnesAuditTab(res) {
        const cross = state.lastCnesCross;
        if (!cross || !cross.disponivel) {
            return `<div class="table-container" style="padding:2rem; text-align:center; color:var(--gray-500);">
                <i class="fas fa-hospital-user" style="font-size:1.8rem; color:var(--gray-400); margin-bottom:0.6rem;"></i>
                <h4 style="color:var(--gray-800); margin-bottom:0.35rem;">Base CNES Oficial não carregada para este município</h4>
                <p style="font-size:0.83rem; max-width:34rem; margin:0 auto;">Abra a aba <strong>CNES & Vínculos</strong> ou selecione o município com snapshot CNES publicado para cruzar profissionais lotados com a produção SIA/SUS.</p>
            </div>`;
        }

        const isUni = res.target.type === 'unidade';
        const r = cross.resumo;
        const compLabel = fmtCompetenciaCnes(cross.competenciaCnes);

        const statusBadge = (st) => {
            if (st === 'CONFORME') return `<span class="exp-cnes-badge exp-cnes-ok"><i class="fas fa-check-circle"></i> Conforme (CNES + SIA)</span>`;
            if (st === 'OCIOSO_SEM_PRODUCAO') return `<span class="exp-cnes-badge exp-cnes-ocioso"><i class="fas fa-exclamation-circle"></i> Lotado sem Produção</span>`;
            return `<span class="exp-cnes-badge exp-cnes-risco"><i class="fas fa-exclamation-triangle"></i> Produção sem Vínculo CNES</span>`;
        };

        const renderProfsSubtable = (profs) => {
            if (!profs || profs.length === 0) {
                return `<div style="font-size:0.78rem; color:var(--gray-500); font-style:italic;">Nenhum profissional ativo com este CBO localizado no snapshot CNES vigente.</div>`;
            }
            return `<table class="data-table" style="font-size:0.77rem; background:#fff;">
                <thead>
                    <tr>
                        <th>Profissional (CNES)</th>
                        <th>CNS</th>
                        <th>CBO</th>
                        <th class="text-right">CH Amb.</th>
                        <th class="text-right">CH Total</th>
                        <th>Vínculo</th>
                    </tr>
                </thead>
                <tbody>
                    ${profs.map(p => `
                        <tr>
                            <td><strong>${esc(p.nome)}</strong>${p.portaria134 ? ` <span class="exp-cnes-badge exp-cnes-risco" style="font-size:0.64rem;">Portaria 134</span>` : ''}</td>
                            <td class="mono">${esc(mascararCns(p.cns))}</td>
                            <td class="mono">${esc(p.cbo)}</td>
                            <td class="text-right mono">${fmtNum(p.chAmb)}h</td>
                            <td class="text-right mono">${fmtNum(p.chTotal)}h</td>
                            <td>${esc(p.tipoVinculo || '—')}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>`;
        };

        const itemsAll = isUni
            ? [...cross.cbosOciososSemProducao, ...cross.cbosSemVinculoCnes, ...cross.cbosConformes]
            : [...cross.ociosasSemProducao, ...cross.semVinculoCnes, ...cross.conformes];

        const filtered = itemsAll.filter(it => {
            if (state.cnesFilter === 'ociosas') return it.status === 'OCIOSO_SEM_PRODUCAO';
            if (state.cnesFilter === 'sem_vinculo') return it.status === 'SEM_VINCULO_CNES';
            if (state.cnesFilter === 'conformes') return it.status === 'CONFORME';
            return true;
        });

        const rowsHtml = filtered.length === 0
            ? `<tr><td colspan="8" style="text-align:center; padding:1.5rem; color:var(--gray-500);">Nenhum registro nesta categoria de auditoria.</td></tr>`
            : filtered.map((it) => {
                const key = isUni ? `cbo_${it.cbo}` : `u_${it.cnes}`;
                const expanded = state.expandedCnesKeys.has(key);
                const titleHtml = isUni
                    ? `<strong>CBO ${esc(it.cbo)}</strong> — ${esc(it.descricao)}`
                    : `<strong>${esc(it.nome)}</strong><div style="font-size:0.71rem; color:var(--gray-500);">CNES: ${esc(it.cnes)}${it.tipoUnidade ? ` · ${esc(it.tipoUnidade)}` : ''}</div>`;

                const drillRow = expanded
                    ? `<tr><td colspan="8" class="exp-drilldown-cell">
                        <div class="exp-drilldown-wrap">
                            <div class="exp-drilldown-block">
                                <h5><i class="fas fa-id-badge"></i> Profissionais Ativos no CNES (${(it.profissionais || []).length})</h5>
                                ${renderProfsSubtable(it.profissionais)}
                            </div>
                        </div>
                    </td></tr>`
                    : '';

                return `<tr class="exp-unit-row" onclick="ExploradorModule.toggleCnesExpand('${esc(key)}')">
                    <td><i class="fas fa-chevron-${expanded ? 'down' : 'right'}" style="margin-right:6px; color:var(--sus-blue-mid);"></i>${statusBadge(it.status)}</td>
                    <td>${titleHtml}</td>
                    <td class="text-right mono fw-bold">${fmtNum(it.qtdProfissionais)}</td>
                    <td class="text-right mono">${fmtNum(it.chAmbTotal)}h</td>
                    <td class="text-right mono">${fmtNum(it.qtdAprovada)}</td>
                    <td class="text-right mono fw-bold">${fmtMoeda(it.valAprovado)}</td>
                    <td class="text-right mono">${it.qtdProfissionais > 0 ? fmtNum(it.qtdPorProfissional || 0) : '—'}</td>
                    <td class="text-right mono">${it.qtdProfissionais > 0 ? fmtMoeda(it.valPorProfissional || 0) : '—'}</td>
                </tr>${drillRow}`;
            }).join('');

        return `
            <div class="exp-cnes-toolbar">
                <div class="exp-cnes-filter-pills">
                    <button type="button" class="exp-chip ${state.cnesFilter === 'all' ? 'active' : ''}" onclick="ExploradorModule.setCnesFilter('all')">Todos (${itemsAll.length})</button>
                    <button type="button" class="exp-chip ${state.cnesFilter === 'ociosas' ? 'active' : ''}" onclick="ExploradorModule.setCnesFilter('ociosas')">
                        <i class="fas fa-exclamation-circle" style="color:#d97706;"></i> Lotados sem Produção (${r.totalOciosas})
                    </button>
                    <button type="button" class="exp-chip ${state.cnesFilter === 'sem_vinculo' ? 'active' : ''}" onclick="ExploradorModule.setCnesFilter('sem_vinculo')">
                        <i class="fas fa-exclamation-triangle" style="color:#dc2626;"></i> Sem Vínculo CNES (${r.totalSemVinculo})
                    </button>
                    <button type="button" class="exp-chip ${state.cnesFilter === 'conformes' ? 'active' : ''}" onclick="ExploradorModule.setCnesFilter('conformes')">
                        <i class="fas fa-check-circle" style="color:#16a34a;"></i> Conformes (${r.totalConformes})
                    </button>
                </div>
                <div class="exp-cnes-scope-wrap">
                    <span class="exp-cnes-comp-pill"><i class="fas fa-calendar-check"></i> CNES ${esc(compLabel)}</span>
                    ${!isUni ? `
                    <div class="exp-cnes-scope-toggle">
                        <button type="button" class="exp-chip ${state.cnesEscopo === 'mantidos' ? 'active' : ''}" onclick="ExploradorModule.setCnesEscopo('mantidos')">Unidades Mantidas</button>
                        <button type="button" class="exp-chip ${state.cnesEscopo === 'todas' ? 'active' : ''}" onclick="ExploradorModule.setCnesEscopo('todas')">Todas do CNES</button>
                    </div>` : ''}
                </div>
            </div>

            <div class="exp-kpi-grid" style="margin-bottom:1rem;">
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Conformes (CNES + SIA)</span>
                    <span class="exp-kpi-value" style="color:#15803d;">${fmtNum(r.totalConformes)}</span>
                    <span class="exp-kpi-sub">${isUni ? 'CBOs lotados com produção' : 'Unidades lotadas com produção'}</span>
                </div>
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Lotados sem Produção</span>
                    <span class="exp-kpi-value" style="color:#b45309;">${fmtNum(r.totalOciosas)}</span>
                    <span class="exp-kpi-sub">Alerta de ociosidade / BPA não enviado</span>
                </div>
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Produção sem Vínculo CNES</span>
                    <span class="exp-kpi-value" style="color:#b91c1c;">${fmtNum(r.totalSemVinculo)}</span>
                    <span class="exp-kpi-sub">Risco de glosa / cadastro desatualizado</span>
                </div>
                <div class="exp-kpi-card">
                    <span class="exp-kpi-label">Força de Trabalho no CNES</span>
                    <span class="exp-kpi-value" style="color:var(--sus-blue);">${fmtNum(r.totalProfissionaisCnes)} prof.</span>
                    <span class="exp-kpi-sub">${fmtNum(r.chAmbTotalCnes)}h ambulatoriais/sem</span>
                </div>
            </div>

            <div class="table-container">
                <div class="table-header-bar">
                    <span><i class="fas fa-hospital-user"></i> Auditoria SIA × CNES — Clique em uma linha para inspecionar os profissionais lotados no CNES</span>
                </div>
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>Status Auditoria</th>
                            <th>${isUni ? 'CBO / Ocupação' : 'Unidade / CNES'}</th>
                            <th class="text-right">Prof. CNES</th>
                            <th class="text-right">CH Amb.</th>
                            <th class="text-right">Qtd. SIA</th>
                            <th class="text-right">Valor SIA (R$)</th>
                            <th class="text-right">Qtd/Prof</th>
                            <th class="text-right">R$/Prof</th>
                        </tr>
                    </thead>
                    <tbody>${rowsHtml}</tbody>
                </table>
            </div>
        `;
    }

    async function exportPDF() {
        if (!window.jspdf || !window.jspdf.jsPDF) {
            if (typeof window.showToast === 'function') window.showToast('Biblioteca jsPDF não carregada.', 'error');
            return;
        }
        const res = state.lastResult;
        if (!res) {
            if (typeof window.showToast === 'function') window.showToast('Selecione um CBO, Procedimento, Subgrupo ou Unidade antes de exportar.', 'warning');
            return;
        }

        const base = getBaseData() || {};
        const cross = state.lastCnesCross;
        const doc = new window.jspdf.jsPDF('l', 'mm', 'a4');
        const pageW = doc.internal.pageSize.getWidth();
        const margin = 12;
        const t = res.target;
        const tipoLabel = TYPE_LABELS[t.type] || String(t.type || '').toUpperCase();

        const extraFilterParts = [
            `Consulta: ${tipoLabel} ${t.code} — ${t.title}`,
            state.filters.ano !== 'all' ? `Ano: ${state.filters.ano}` : '',
            state.filters.competencia !== 'all' ? `Competência: ${state.filters.competencia}` : '',
            state.filters.situacao !== 'all' ? `Situação: ${state.filters.situacao}` : ''
        ].filter(Boolean).join(' | ');

        let curY = 38;
        if (window.PDFExport && typeof window.PDFExport.drawUnifiedHeader === 'function') {
            const hInfo = await window.PDFExport.drawUnifiedHeader(
                doc,
                base,
                `RASTREIO 360° — ${tipoLabel}`,
                pageW,
                margin,
                { customLine3: `${t.code} — ${t.title}`, extraFilterText: extraFilterParts }
            );
            curY = Math.max(36, (hInfo && hInfo.headerBottomY ? hInfo.headerBottomY : 34) + 5);
        }

        // Resumo KPIs
        const r = res.resumo;
        doc.autoTable({
            startY: curY,
            margin: { left: margin, right: margin },
            head: [['Unidades c/ Produção', 'Qtd. Apresentada', 'Qtd. Aprovada', 'Valor Aprovado (R$)', 'Glosa (R$)', '% Aprovação']],
            body: [[
                `${r.totalUnidadesComProducao} de ${r.totalUnidadesBase}`,
                fmtNum(r.qtdApresentada),
                fmtNum(r.qtdAprovada),
                fmtMoeda(r.valAprovado),
                fmtMoeda(r.valGlosado),
                fmtPct(r.pctAprovacaoVal)
            ]],
            styles: { fontSize: 8.5, halign: 'center' },
            headStyles: { fillColor: [10, 75, 140], textColor: 255, fontStyle: 'bold' }
        });

        curY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : curY + 20) + 6;

        // Tabela 1: Unidades (ou CBOs + Procedimentos se Unidade)
        if (t.type === 'unidade') {
            doc.autoTable({
                startY: curY,
                margin: { left: margin, right: margin },
                head: [['#', 'CBO', 'Ocupação', 'Procs', 'Qtd. Aprovada', 'Valor Aprovado', 'Glosa (R$)']],
                body: (res.cbosUnidade || []).map((c, i) => [
                    i + 1, c.code, c.label, fmtNum(c.qtdProcedimentos), fmtNum(c.qtdAprovada), fmtMoeda(c.valAprovado), fmtMoeda(c.valGlosado)
                ]),
                styles: { fontSize: 7.5 },
                headStyles: { fillColor: [21, 101, 192], textColor: 255 }
            });

            if (Array.isArray(res.procedimentosUnidade) && res.procedimentosUnidade.length > 0) {
                curY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : curY + 30) + 8;
                if (curY > 165) { doc.addPage(); curY = 18; }
                doc.autoTable({
                    startY: curY,
                    margin: { left: margin, right: margin },
                    head: [['#', 'Código', 'Procedimento SIGTAP', 'CBOs', 'Qtd. Aprovada', 'Valor Aprovado', 'Glosa (R$)']],
                    body: res.procedimentosUnidade.slice(0, 60).map((p, i) => [
                        i + 1, p.code, p.label, fmtNum(p.qtdCbos), fmtNum(p.qtdAprovada), fmtMoeda(p.valAprovado), fmtMoeda(p.valGlosado)
                    ]),
                    styles: { fontSize: 7.0 },
                    headStyles: { fillColor: [15, 76, 129], textColor: 255 }
                });
            }
        } else {
            const unidades = sortUnits(res.unidades);
            const hasCnes = Boolean(cross && cross.disponivel);
            const headRow = hasCnes
                ? ['#', 'CNES', 'Unidade', 'Qtd. Aprovada', 'Valor Aprovado', 'Glosa (R$)', '% Part.', 'CNES Prof./Status']
                : ['#', 'CNES', 'Unidade', 'Qtd. Aprovada', 'Valor Aprovado', 'Glosa (R$)', '% Part.', 'Freq.'];

            const bodyRows = unidades.map((u, i) => {
                const cnesKey = window.ExploradorEngine.normalizeCnesCode(u.cnes || u.uId);
                const cInfo = hasCnes && cross.porCnes ? cross.porCnes[cnesKey] : null;
                const lastCol = hasCnes
                    ? (cInfo && cInfo.status === 'CONFORME' ? `${cInfo.qtdProfissionais} prof. (${cInfo.chAmbTotal}h)` : 'Sem vínculo CNES')
                    : `${u.mesesComProducao}/${res.competencias.length}m`;
                return [
                    i + 1,
                    u.cnes || '—',
                    u.nome,
                    fmtNum(u.qtdAprovada),
                    fmtMoeda(u.valAprovado),
                    fmtMoeda(u.valGlosado),
                    fmtPct(u.pctParticipacaoVal),
                    lastCol
                ];
            });

            doc.autoTable({
                startY: curY,
                margin: { left: margin, right: margin },
                head: [headRow],
                body: bodyRows,
                styles: { fontSize: 7.5 },
                headStyles: { fillColor: [21, 101, 192], textColor: 255 }
            });

            // Tabela 2: Matriz Mês a Mês
            if (res.competencias && res.competencias.length > 0 && unidades.length > 0) {
                curY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : curY + 30) + 8;
                if (curY > 165) { doc.addPage(); curY = 18; }
                const cmps = res.competencias.slice(-10);
                if (res.competencias.length > cmps.length) {
                    doc.setFontSize(7.5);
                    doc.setTextColor(100, 116, 139);
                    doc.text(`Matriz Mês a Mês exibindo as últimas ${cmps.length} de ${res.competencias.length} competências (baixe o Excel para todas).`, margin, curY - 2);
                }
                const matHead = ['Unidade', ...cmps, 'Total (R$)'];
                const matBody = unidades.map(u => [
                    u.nome,
                    ...cmps.map(c => {
                        const cell = u.porCompetencia && u.porCompetencia[c];
                        return cell ? `${fmtMoeda(cell.valAprovado)} (${fmtNum(cell.qtdAprovada)})` : '—';
                    }),
                    fmtMoeda(u.valAprovado)
                ]);
                doc.autoTable({
                    startY: curY,
                    margin: { left: margin, right: margin },
                    head: [matHead],
                    body: matBody,
                    styles: { fontSize: 6.8 },
                    headStyles: { fillColor: [15, 76, 129], textColor: 255 }
                });
            }
        }

        // Tabela 3: Auditoria SIA × CNES (Ociosas + Sem Vínculo)
        if (cross && cross.disponivel) {
            const auditRows = t.type === 'unidade'
                ? [...cross.cbosOciososSemProducao, ...cross.cbosSemVinculoCnes]
                : [...cross.ociosasSemProducao, ...cross.semVinculoCnes];

            if (auditRows.length > 0) {
                curY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : curY + 30) + 8;
                if (curY > 165) { doc.addPage(); curY = 18; }
                doc.autoTable({
                    startY: curY,
                    margin: { left: margin, right: margin },
                    head: [['Auditoria SIA × CNES', t.type === 'unidade' ? 'CBO' : 'CNES / Unidade', 'Prof. CNES', 'CH Amb.', 'Qtd. SIA', 'Valor SIA']],
                    body: auditRows.map(it => [
                        it.status === 'OCIOSO_SEM_PRODUCAO' ? 'Lotado sem Produção' : 'Produção sem Vínculo CNES',
                        t.type === 'unidade' ? `${it.cbo} — ${it.descricao}` : `${it.cnes} — ${it.nome}`,
                        fmtNum(it.qtdProfissionais),
                        `${fmtNum(it.chAmbTotal)}h`,
                        fmtNum(it.qtdAprovada),
                        fmtMoeda(it.valAprovado)
                    ]),
                    styles: { fontSize: 7.5 },
                    headStyles: { fillColor: [180, 83, 9], textColor: 255 }
                });
            }
        }

        const fileName = `ARGOS_Rastreio360_${sanitizeFilenamePart(t.type).toUpperCase()}_${sanitizeFilenamePart(t.code)}_${sanitizeFilenamePart(base.municipio || 'Municipio')}.pdf`;
        doc.save(fileName);
        if (typeof window.showToast === 'function') window.showToast(`✅ PDF exportado: ${fileName}`, 'success');
    }

    async function exportExcel() {
        if (!window.ExcelJS || !window.ExcelJS.Workbook) {
            if (typeof window.showToast === 'function') window.showToast('Biblioteca ExcelJS não carregada.', 'error');
            return;
        }
        const res = state.lastResult;
        if (!res) {
            if (typeof window.showToast === 'function') window.showToast('Selecione um CBO, Procedimento, Subgrupo ou Unidade antes de exportar.', 'warning');
            return;
        }

        const base = getBaseData() || {};
        const cross = state.lastCnesCross;
        const t = res.target;
        const tipoLabel = TYPE_LABELS[t.type] || String(t.type || '').toUpperCase();

        const wb = new window.ExcelJS.Workbook();
        wb.creator = 'FPA ARGOS';
        wb.lastModifiedBy = 'FPA ARGOS';
        wb.created = new Date();

        const logoId = (window.ArgosExcelHeader && typeof window.ArgosExcelHeader.registerLogo === 'function')
            ? window.ArgosExcelHeader.registerLogo(wb)
            : null;

        const applySheetHeader = (ws, colCount, reportTitle) => {
            const sub = `${tipoLabel}: ${t.code} — ${t.title} | Município: ${base.municipio || '—'}/${base.uf || ''} | Período: ${res.competencias.join(', ') || 'Consolidado'}`;
            if (window.ArgosExcelHeader && typeof window.ArgosExcelHeader.applyHeader === 'function') {
                const h = window.ArgosExcelHeader.applyHeader(ws, logoId, { colCount, reportTitle, subtitle: sub });
                if (typeof window.ArgosExcelHeader.ensureLogoColumnWidth === 'function') {
                    window.ArgosExcelHeader.ensureLogoColumnWidth(ws);
                }
                return h.tableStartRow || 6;
            }
            ws.addRow([reportTitle]);
            ws.addRow([sub]);
            return 3;
        };

        const styleHeaderRow = (row) => {
            if (!row) return;
            row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
            row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A4B8C' } };
        };

        // Aba 1: Resumo_e_Unidades
        const ws1 = wb.addWorksheet('Resumo_e_Unidades');
        applySheetHeader(ws1, 9, `RASTREIO 360° — ${tipoLabel}`);
        const unidades = sortUnits(res.unidades);
        const h1 = ws1.addRow(['CNES', 'Unidade', 'Qtd. Apresentada', 'Qtd. Aprovada', 'Qtd. Glosada', 'Valor Apresentado (R$)', 'Valor Aprovado (R$)', 'Valor Glosado (R$)', '% Participação']);
        styleHeaderRow(h1);
        unidades.forEach(u => {
            ws1.addRow([u.cnes || '', u.nome, u.qtdApresentada, u.qtdAprovada, u.qtdGlosada, u.valApresentado, u.valAprovado, u.valGlosado, u.pctParticipacaoVal]);
        });
        ws1.addRow(['TOTAL', `${unidades.length} unidade(s)`, res.resumo.qtdApresentada, res.resumo.qtdAprovada, res.resumo.qtdGlosada, res.resumo.valApresentado, res.resumo.valAprovado, res.resumo.valGlosado, 100]);

        // Aba 2 e 3: adaptadas conforme tipo (Unidade 360° vs CBO/Procedimento/Subgrupo)
        const cmps = res.competencias || [];
        if (t.type === 'unidade') {
            const wsCbos = wb.addWorksheet('CBOs_da_Unidade');
            applySheetHeader(wsCbos, Math.max(7, cmps.length + 5), `CBOs DA UNIDADE — ${t.title}`);
            const hCbo = wsCbos.addRow(['CBO', 'Ocupação', 'Procs Distintos', ...cmps.map(c => `${c} (R$)`), 'Total Aprovado (R$)', 'Total Qtd.', 'Glosa (R$)']);
            styleHeaderRow(hCbo);
            (res.cbosUnidade || []).forEach(c => {
                wsCbos.addRow([
                    c.code, c.label, c.qtdProcedimentos,
                    ...cmps.map(cmp => (c.porCompetencia && c.porCompetencia[cmp]) ? c.porCompetencia[cmp].valAprovado : 0),
                    c.valAprovado, c.qtdAprovada, c.valGlosado
                ]);
            });

            const wsProcs = wb.addWorksheet('Procedimentos_da_Unidade');
            applySheetHeader(wsProcs, Math.max(7, cmps.length + 5), `PROCEDIMENTOS DA UNIDADE — ${t.title}`);
            const hProc = wsProcs.addRow(['Código', 'Procedimento SIGTAP', 'CBOs', ...cmps.map(c => `${c} (R$)`), 'Total Aprovado (R$)', 'Total Qtd.', 'Glosa (R$)']);
            styleHeaderRow(hProc);
            (res.procedimentosUnidade || []).forEach(p => {
                wsProcs.addRow([
                    p.code, p.label, p.qtdCbos,
                    ...cmps.map(cmp => (p.porCompetencia && p.porCompetencia[cmp]) ? p.porCompetencia[cmp].valAprovado : 0),
                    p.valAprovado, p.qtdAprovada, p.valGlosado
                ]);
            });
        } else {
            // Aba 2: Matriz_Mes_a_Mes
            const ws2 = wb.addWorksheet('Matriz_Mes_a_Mes');
            applySheetHeader(ws2, Math.max(7, cmps.length + 4), `MATRIZ MÊS A MÊS — ${tipoLabel}`);
            const h2 = ws2.addRow(['CNES', 'Unidade', ...cmps.map(c => `${c} (R$)`), 'Total Aprovado (R$)', 'Total Qtd.']);
            styleHeaderRow(h2);
            unidades.forEach(u => {
                ws2.addRow([
                    u.cnes || '',
                    u.nome,
                    ...cmps.map(c => (u.porCompetencia && u.porCompetencia[c]) ? u.porCompetencia[c].valAprovado : 0),
                    u.valAprovado,
                    u.qtdAprovada
                ]);
            });
            ws2.addRow([
                'TOTAL',
                'TOTAL GERAL',
                ...cmps.map(c => (res.matrizMensal.totaisPorCompetencia[c] ? res.matrizMensal.totaisPorCompetencia[c].valAprovado : 0)),
                res.resumo.valAprovado,
                res.resumo.qtdAprovada
            ]);

            // Aba 3: Detalhamento_Interno
            const ws3 = wb.addWorksheet('Detalhamento_Interno');
            const isCboTarget = t.type === 'cbo' || t.type === 'cbo_familia';
            applySheetHeader(ws3, 7, `DETALHAMENTO INTERNO POR UNIDADE — ${tipoLabel}`);
            const h3 = ws3.addRow(['CNES', 'Unidade', isCboTarget ? 'Código Procedimento' : 'Código CBO', isCboTarget ? 'Procedimento' : 'Ocupação / CBO', 'Qtd. Aprovada', 'Valor Aprovado (R$)', 'Valor Glosado (R$)']);
            styleHeaderRow(h3);
            unidades.forEach(u => {
                (u.detalhes || []).forEach(d => {
                    ws3.addRow([u.cnes || '', u.nome, d.code || '', d.label || '', d.qtdAprovada, d.valAprovado, d.valGlosado]);
                });
            });
        }

        // Aba 4: Auditoria_SIA_x_CNES (quando disponível)
        if (cross && cross.disponivel) {
            const ws4 = wb.addWorksheet('Auditoria_SIA_x_CNES');
            applySheetHeader(ws4, 9, `AUDITORIA SIA × CNES (CNES ${fmtCompetenciaCnes(cross.competenciaCnes)})`);
            const h4 = ws4.addRow(['Status Auditoria', t.type === 'unidade' ? 'CBO' : 'CNES', t.type === 'unidade' ? 'Ocupação' : 'Unidade', 'Prof. CNES', 'CH Amb. (h)', 'Qtd. SIA', 'Valor SIA (R$)', 'Qtd/Prof', 'Profissionais Lotados (CNES)']);
            styleHeaderRow(h4);
            const allAudit = t.type === 'unidade'
                ? [...cross.cbosOciososSemProducao, ...cross.cbosSemVinculoCnes, ...cross.cbosConformes]
                : [...cross.ociosasSemProducao, ...cross.semVinculoCnes, ...cross.conformes];
            allAudit.forEach(it => {
                const stTxt = it.status === 'CONFORME' ? 'Conforme (CNES + SIA)' : (it.status === 'OCIOSO_SEM_PRODUCAO' ? 'Lotado sem Produção' : 'Produção sem Vínculo CNES');
                const profNames = (it.profissionais || []).map(p => `${p.nome} (${p.chAmb}h)`).join('; ');
                ws4.addRow([
                    stTxt,
                    t.type === 'unidade' ? it.cbo : it.cnes,
                    t.type === 'unidade' ? it.descricao : it.nome,
                    it.qtdProfissionais,
                    it.chAmbTotal,
                    it.qtdAprovada,
                    it.valAprovado,
                    it.qtdPorProfissional || 0,
                    profNames
                ]);
            });
        }

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new window.Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        const fileName = `ARGOS_Rastreio360_${sanitizeFilenamePart(t.type).toUpperCase()}_${sanitizeFilenamePart(t.code)}_${sanitizeFilenamePart(base.municipio || 'Municipio')}.xlsx`;
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => window.URL.revokeObjectURL(url), 1000);
        if (typeof window.showToast === 'function') window.showToast(`✅ Excel exportado: ${fileName}`, 'success');
    }

    function mountCharts(res) {
        if (typeof window.Chart !== 'function') return;
        const ctxTemp = document.getElementById('expChartTemporal');
        const ctxTop = document.getElementById('expChartTopUnidades');

        if (ctxTemp && res.serieMensal && res.serieMensal.length > 0) {
            state.charts.temporal = new window.Chart(ctxTemp, {
                type: 'bar',
                data: {
                    labels: res.serieMensal.map(m => m.cmp),
                    datasets: [
                        {
                            label: 'Valor Aprovado (R$)',
                            data: res.serieMensal.map(m => m.valAprovado),
                            backgroundColor: 'rgba(21, 101, 192, 0.78)',
                            borderRadius: 6,
                            yAxisID: 'y'
                        },
                        {
                            type: 'line',
                            label: 'Qtd. Aprovada',
                            data: res.serieMensal.map(m => m.qtdAprovada),
                            borderColor: '#00796B',
                            backgroundColor: 'rgba(0, 121, 107, 0.14)',
                            borderWidth: 2.5,
                            tension: 0.25,
                            pointRadius: 4,
                            yAxisID: 'y1'
                        }
                    ]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    interaction: { mode: 'index', intersect: false },
                    scales: {
                        y: { beginAtZero: true, position: 'left', title: { display: true, text: 'R$' } },
                        y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Qtd.' } }
                    }
                }
            });
        }

        if (ctxTop) {
            const isUni = res.target.type === 'unidade';
            const topItems = isUni
                ? (res.cbosUnidade || []).slice(0, 10)
                : sortUnits(res.unidades).slice(0, 10);

            if (topItems.length > 0) {
                state.charts.topUnidades = new window.Chart(ctxTop, {
                    type: 'bar',
                    data: {
                        labels: topItems.map(it => {
                            const raw = isUni ? `${it.code} ${it.label}` : it.nome;
                            return raw.length > 34 ? raw.slice(0, 32) + '…' : raw;
                        }),
                        datasets: [{
                            label: state.displayMode === 'qtd' ? 'Qtd. Aprovada' : 'Valor Aprovado (R$)',
                            data: topItems.map(it => state.displayMode === 'qtd' ? it.qtdAprovada : it.valAprovado),
                            backgroundColor: 'rgba(10, 75, 140, 0.85)',
                            borderRadius: 5
                        }]
                    },
                    options: {
                        indexAxis: 'y',
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { display: false } },
                        scales: { x: { beginAtZero: true } }
                    }
                });
            }
        }
    }

    return {
        init,
        refreshBase,
        render,
        openEntity,
        selectTarget,
        openQuickSearch,
        closeQuickSearch,
        setTab,
        toggleUnitExpand,
        setCnesEscopo,
        setCnesFilter,
        toggleCnesExpand,
        exportPDF,
        exportExcel,
        _pickAutocomplete
    };
})();
