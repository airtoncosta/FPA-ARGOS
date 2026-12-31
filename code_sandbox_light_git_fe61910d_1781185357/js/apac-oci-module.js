/**
 * ARGOS — Módulo Dedicado: APAC & OCI (SIA/SUS · RSINTESE APAC / PMAE)
 * Interface Data-Dense Dashboard com pesquisa nominal integral, gráficos Chart.js,
 * cruzamento SIGTAP/CNES, auditoria diagnóstica, Slide-Over Drawer e exportação XLSX/CSV.
 */
window.ApacOciModule = (function () {
    'use strict';

    const STORAGE_KEY = 'argos_apac_oci_lotes';
    const PAGE_SIZE = 50;

    const CHART_PALETTE = [
        '#0A4B8C',
        '#00796B',
        '#1565C0',
        '#E65100',
        '#6A1B9A',
        '#283593',
        '#2E7D32',
        '#42A5F5'
    ];

    const state = {
        initialized: false,
        eventsBound: false,
        lotes: [],
        cloudFiles: [],
        cloudSyncing: false,
        cloudError: '',
        cloudMigrationPending: false,
        cloudLastSyncAt: '',
        pendingDeleteEntry: null,
        pendingActionBusyKey: '',
        activeLoteId: '__all__',
        activeTab: 'visao-geral', // 'visao-geral' | 'comparativo' | 'consulta' | 'profissionais' | 'auditoria' | 'lotes'
        compMode: 'total', // 'total' | 'unitario'
        compUnitOverrides: {},
        page: 1,
        preset: 'all', // 'all' | 'alertas' | 'oci' | 'continuacao' | 'intermun' | 'glosadas'
        filters: {
            query: '',
            estabExec: 'all',
            tipoOci: 'all',
            procPrincipal: 'all',
            executanteCns: 'all',
            remessa: 'all',
            sexo: 'all',
            municipioPaciente: 'all',
            situacao: 'all',
            alertaCodigo: 'all'
        },
        sigtapCache: null,
        cnesCache: null,
        charts: {},
        drawerApacNumber: null,
        lastTriggerEl: null,
        searchTimer: null,
        basesLoaded: false,
        currentView: null
    };

    function getCurrentUser() {
        try {
            const raw = sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user');
            if (!raw) return null;
            const parsed = JSON.parse(raw);
            return parsed && typeof parsed === 'object' ? parsed : null;
        } catch (e) {
            return null;
        }
    }

    function canManage() {
        if (!window.ApacOciEngine || typeof window.ApacOciEngine.canManageApacFiles !== 'function') return false;
        return window.ApacOciEngine.canManageApacFiles(getCurrentUser());
    }

    function canView() {
        if (!window.ApacOciEngine || typeof window.ApacOciEngine.canViewApacFiles !== 'function') return true;
        const user = getCurrentUser();
        return user ? window.ApacOciEngine.canViewApacFiles(user) : false;
    }

    function formatBytes(bytes) {
        const b = Number(bytes || 0);
        if (!b || b <= 0) return '—';
        if (b < 1024) return `${b} B`;
        if (b < 1024 * 1024) return `${(b / 1024).toFixed(1).replace('.', ',')} KB`;
        return `${(b / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
    }

    function formatDateTimePtBr(iso) {
        if (!iso) return '—';
        try {
            const d = new Date(iso);
            if (Number.isNaN(d.getTime())) return String(iso);
            return d.toLocaleString('pt-BR', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit'
            });
        } catch (e) {
            return String(iso);
        }
    }

    function esc(v) {
        return String(v ?? '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[c]));
    }

    function fmtMoeda(v) {
        const n = Number(v || 0);
        if (typeof window !== 'undefined' && window.fmt && typeof window.fmt.moeda === 'function') {
            return window.fmt.moeda(n);
        }
        return 'R$ ' + n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function fmtNum(v) {
        const n = Number(v || 0);
        if (typeof window !== 'undefined' && window.fmt && typeof window.fmt.numero === 'function') {
            return window.fmt.numero(n);
        }
        return n.toLocaleString('pt-BR');
    }

    function fmtPct(v) {
        return Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%';
    }

    function fmtCpfCns(doc, tipo) {
        const d = String(doc || '').replace(/\D/g, '');
        if (tipo === 'CPF' && d.length === 11) {
            return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
        }
        return d || '—';
    }

    function toast(msg, type = 'info') {
        if (typeof window !== 'undefined' && typeof window.showToast === 'function') {
            window.showToast(msg, type);
        }
    }

    function sevMeta(sev) {
        switch (sev) {
            case 'CRITICA': return { cls: 'apac-badge-critica', icon: 'fa-times-circle', label: 'CRÍTICA' };
            case 'ALTA': return { cls: 'apac-badge-alta', icon: 'fa-exclamation-triangle', label: 'ALTA' };
            case 'MEDIA': return { cls: 'apac-badge-media', icon: 'fa-exclamation-circle', label: 'MÉDIA' };
            default: return { cls: 'apac-badge-info', icon: 'fa-info-circle', label: 'INFO' };
        }
    }

    function readFileLatin1(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(reader.error || new Error('Falha ao ler arquivo'));
            reader.onload = (e) => resolve(e.target.result);
            reader.readAsText(file, 'ISO-8859-1');
        });
    }

    function readFileWithBytes(file) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = () => reject(reader.error || new Error('Falha ao ler bytes do arquivo'));
            reader.onload = (e) => {
                try {
                    const u8 = new Uint8Array(e.target.result || 0);
                    const engine = window.ApacOciEngine;
                    const rawBase64 = engine && typeof engine.uint8ToBase64 === 'function'
                        ? engine.uint8ToBase64(u8)
                        : '';
                    const rawText = engine && typeof engine.decodeLatin1Bytes === 'function'
                        ? engine.decodeLatin1Bytes(u8)
                        : '';
                    resolve({ rawText, rawBase64, tamanhoBytes: u8.length });
                } catch (err) {
                    reject(err);
                }
            };
            reader.readAsArrayBuffer(file);
        });
    }

    function getAllEstabsCnes() {
        const list = [];
        try {
            if (window.CnesModule?.state?.estabelecimentos && Array.isArray(window.CnesModule.state.estabelecimentos)) {
                list.push(...window.CnesModule.state.estabelecimentos);
            }
        } catch (e) {}
        if (state.cnesCache && Array.isArray(state.cnesCache.estabelecimentos)) {
            list.push(...state.cnesCache.estabelecimentos);
        }
        if (window.ArgosCnesBase && Array.isArray(window.ArgosCnesBase.estabelecimentos)) {
            list.push(...window.ArgosCnesBase.estabelecimentos);
        }
        if (window.BpaModule?.cnesBaseCache && Array.isArray(window.BpaModule.cnesBaseCache.estabelecimentos)) {
            list.push(...window.BpaModule.cnesBaseCache.estabelecimentos);
        }
        return list;
    }

    function hasCnesBase() {
        return getAllEstabsCnes().length > 0;
    }

    function makeSigtapLookup() {
        return (code) => {
            const clean = String(code || '').replace(/\D/g, '');
            if (clean.length !== 10) return null;
            if (typeof window.getSigtapProcedimento === 'function') {
                const found = window.getSigtapProcedimento(clean);
                if (found) return found;
            }
            if (window.SIGTAP_TABELA && window.SIGTAP_TABELA[clean]) return window.SIGTAP_TABELA[clean];
            if (state.sigtapCache && state.sigtapCache[clean]) return state.sigtapCache[clean];
            return null;
        };
    }

    function makeCboLookup() {
        return (code) => {
            const clean = String(code || '').trim();
            return (window.CBO_DICTIONARY && window.CBO_DICTIONARY[clean]) || '';
        };
    }

    function makeCnesLookup() {
        if (!hasCnesBase()) return null;
        const estabs = getAllEstabsCnes();
        return (cns, cnesExec) => {
            const cleanCns = String(cns || '').replace(/\D/g, '');
            const cleanCnes = String(cnesExec || '').replace(/\D/g, '');
            if (!cleanCns) return null;

            let foundName = '';
            let linked = false;
            const cbosSet = new Set();

            for (let i = 0; i < estabs.length; i++) {
                const est = estabs[i];
                if (!est) continue;
                const estCnes = String(est.cnes || '').replace(/\D/g, '');
                const matchesEst = cleanCnes && (
                    estCnes === cleanCnes ||
                    (Array.isArray(est.aliases) && est.aliases.some(a => String(a).replace(/\D/g, '') === cleanCnes))
                );
                const profs = Array.isArray(est.profissionais) ? est.profissionais : [];
                for (let j = 0; j < profs.length; j++) {
                    const p = profs[j];
                    if (!p) continue;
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

    async function loadBases() {
        if (!state.sigtapCache && !window.SIGTAP_TABELA && typeof fetch === 'function') {
            try {
                const res = await fetch('/sigtap_data/sigtap_vigente.json').catch(() => null);
                if (res && res.ok) {
                    const txt = await res.text();
                    state.sigtapCache = JSON.parse(txt.replace(/^\uFEFF/, ''));
                }
            } catch (e) {
                console.warn('APAC/OCI: falha ao carregar SIGTAP JSON:', e);
            }
        }

        if (!hasCnesBase() && typeof fetch === 'function') {
            try {
                const headers = {};
                if (window.SupabaseConfig) {
                    if (typeof window.SupabaseConfig.getClient === 'function') {
                        const client = window.SupabaseConfig.getClient();
                        if (client?.auth && typeof client.auth.getSession === 'function') {
                            const sessionResult = await client.auth.getSession().catch(() => null);
                            const token = sessionResult?.data?.session?.access_token;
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
                    state.cnesCache = JSON.parse(txt.replace(/^\uFEFF/, ''));
                    window.ArgosCnesBase = state.cnesCache;
                }
            } catch (e) {
                console.warn('APAC/OCI: falha ao carregar CNES API:', e);
            }
        }
        state.basesLoaded = true;
    }

    function sanitizeLotesForCurrentRole(lotes) {
        const allowRaw = canManage();
        return (Array.isArray(lotes) ? lotes : []).map((l) => {
            if (!l || typeof l !== 'object') return l;
            if (!l.meta) l.meta = {};
            if (!l.meta.fingerprint && window.ApacOciEngine && typeof window.ApacOciEngine.computeApacFingerprint === 'function') {
                l.meta.fingerprint = window.ApacOciEngine.computeApacFingerprint(l);
            }
            if (!allowRaw && l._rawBase64) {
                const clone = { ...l };
                delete clone._rawBase64;
                return clone;
            }
            return l;
        });
    }

    async function loadLotes() {
        try {
            if (window.AppDB && typeof window.AppDB.getItem === 'function') {
                const saved = await window.AppDB.getItem(STORAGE_KEY);
                if (Array.isArray(saved)) {
                    state.lotes = sanitizeLotesForCurrentRole(saved);
                }
            }
        } catch (e) {
            console.warn('APAC/OCI: falha ao ler AppDB:', e);
        }
    }

    async function saveLotes() {
        try {
            state.lotes = sanitizeLotesForCurrentRole(state.lotes);
            if (window.AppDB && typeof window.AppDB.setItem === 'function') {
                await window.AppDB.setItem(STORAGE_KEY, state.lotes);
            }
        } catch (e) {
            console.warn('APAC/OCI: falha ao salvar no AppDB:', e);
        }
    }

    function getMergedCatalog() {
        if (!window.ApacOciEngine || typeof window.ApacOciEngine.mergeCloudAndLocalCatalog !== 'function') {
            return [];
        }
        return window.ApacOciEngine.mergeCloudAndLocalCatalog(state.cloudFiles, state.lotes);
    }

    function findCatalogEntry(key) {
        if (!key) return null;
        return getMergedCatalog().find(it =>
            it.key === key || it.cloudId === key || it.localLoteId === key || it.fingerprint === key
        ) || null;
    }

    function isCloudAvailable() {
        return Boolean(
            window.SupabaseService &&
            window.SupabaseConfig &&
            typeof window.SupabaseConfig.isConnected === 'function' &&
            window.SupabaseConfig.isConnected()
        );
    }

    function parseAndMergeLote(rawText, fileName, extraMeta = {}) {
        const lote = window.ApacOciEngine.parseApacSintese(rawText, {
            fileName,
            sigtapLookup: makeSigtapLookup(),
            cboLookup: makeCboLookup(),
            cnesLookup: makeCnesLookup(),
            cnesBaseDisponivel: hasCnesBase()
        });

        const estabs = (lote.meta?.estabelecimentos && lote.meta.estabelecimentos.length)
            ? lote.meta.estabelecimentos
            : (lote.agregacoes?.porEstabelecimento || []);
        lote.meta.cnesPrincipal = extraMeta.cnesPrincipal || lote.meta.cnesPrincipal || (estabs[0]?.cnes) || '';
        lote.meta.tamanhoBytes = Number(extraMeta.tamanhoBytes || lote.meta.tamanhoBytes || rawText.length || 0);
        lote.meta.fingerprint = extraMeta.fingerprint || window.ApacOciEngine.computeApacFingerprint(lote);
        lote.meta.importedAt = extraMeta.importedAt || lote.meta.importedAt || new Date().toISOString();
        if (extraMeta.importadoPorUsername) lote.meta.importadoPorUsername = extraMeta.importadoPorUsername;
        if (extraMeta.importadoPorNome) lote.meta.importadoPorNome = extraMeta.importadoPorNome;
        if (extraMeta.cloudId) lote.meta.cloudId = extraMeta.cloudId;
        if (extraMeta.cloudUpdatedAt) lote.meta.cloudUpdatedAt = extraMeta.cloudUpdatedAt;
        if (canManage() && extraMeta.rawBase64) {
            lote._rawBase64 = extraMeta.rawBase64;
        }

        const existingIdx = state.lotes.findIndex(l =>
            l.id === lote.id ||
            (l.meta?.fingerprint && l.meta.fingerprint === lote.meta.fingerprint) ||
            (lote.meta.cloudId && l.meta?.cloudId === lote.meta.cloudId)
        );
        if (existingIdx >= 0) {
            const prev = state.lotes[existingIdx];
            if (!lote.meta.cloudId && prev.meta?.cloudId) lote.meta.cloudId = prev.meta.cloudId;
            if (!lote.meta.cloudUpdatedAt && prev.meta?.cloudUpdatedAt) lote.meta.cloudUpdatedAt = prev.meta.cloudUpdatedAt;
            if (canManage() && !lote._rawBase64 && prev._rawBase64) lote._rawBase64 = prev._rawBase64;
            state.lotes[existingIdx] = lote;
        } else {
            state.lotes.unshift(lote);
        }
        return lote;
    }

    async function hydrateCloudEntry(entry, { mode = 'view', setActive = false, silent = false } = {}) {
        if (!entry || !entry.cloudId) return null;
        if (!isCloudAvailable()) {
            if (!silent) toast('Conexão com o Supabase indisponível no momento.', 'warn');
            return null;
        }
        const user = getCurrentUser();
        if (!user || !user.username) {
            if (!silent) toast('Sessão de usuário necessária para carregar dados da nuvem.', 'warn');
            return null;
        }

        const payload = await window.SupabaseService.downloadApacOciFile(entry.cloudId, user.username, mode);
        if (!payload || !payload.conteudo_base64) {
            throw new Error('Conteúdo do arquivo vazio na resposta da nuvem.');
        }

        const bytes = window.ApacOciEngine.base64ToUint8(payload.conteudo_base64);
        const rawText = window.ApacOciEngine.decodeLatin1Bytes(bytes);

        const lote = parseAndMergeLote(rawText, payload.nome_arquivo || entry.nomeArquivo, {
            fingerprint: payload.fingerprint || entry.fingerprint,
            tamanhoBytes: payload.tamanho_bytes || entry.tamanhoBytes || bytes.length,
            cloudId: payload.id || entry.cloudId,
            cloudUpdatedAt: payload.atualizado_em || payload.importado_em || entry.atualizadoEm,
            importedAt: payload.importado_em || entry.importadoEm,
            importadoPorUsername: payload.importado_por_username || entry.importadoPorUsername,
            importadoPorNome: payload.importado_por_nome || entry.importadoPorNome,
            rawBase64: canManage() ? payload.conteudo_base64 : undefined
        });

        await saveLotes();
        if (setActive || !state.activeLoteId) {
            state.activeLoteId = lote.id;
        }
        return lote;
    }

    async function uploadLoteToCloud(lote, rawBase64Override = '') {
        if (!lote) return { ok: false, reason: 'NO_LOTE' };
        if (!canManage()) {
            return { ok: false, reason: 'FORBIDDEN' };
        }
        if (!isCloudAvailable()) {
            return { ok: false, reason: 'OFFLINE' };
        }

        const user = getCurrentUser();
        const b64 = rawBase64Override || lote._rawBase64;
        if (!b64) {
            return { ok: false, reason: 'NO_RAW_BYTES' };
        }

        try {
            const fp = window.ApacOciEngine.computeApacFingerprint(lote);
            const saved = await window.SupabaseService.saveApacOciFile({
                fingerprint: fp,
                tamanhoBytes: lote.meta?.tamanhoBytes || 0,
                meta: { ...lote.meta, fingerprint: fp },
                resumo: lote.resumo,
                conteudoBase64: b64
            }, user);

            if (saved && saved.id) {
                lote.meta.cloudId = saved.id;
                lote.meta.cloudUpdatedAt = saved.atualizado_em || saved.importado_em || new Date().toISOString();
                lote.meta.fingerprint = saved.fingerprint || fp;
                lote.meta.importadoPorUsername = saved.importado_por_username || user?.username || '';
                lote.meta.importadoPorNome = saved.importado_por_nome || user?.name || user?.username || '';
                lote._rawBase64 = b64;
                await saveLotes();
            }

            if (typeof window.SupabaseService.logAction === 'function' && user?.username) {
                window.SupabaseService.logAction(
                    user.username,
                    'IMPORTAR_APAC_OCI',
                    'APAC & OCI',
                    `Importou ${lote.meta?.fileName || 'RSINTESE APAC'} (${lote.meta?.competencia || '—'} · ${lote.resumo?.totalApacs || 0} APACs)`
                );
            }
            state.cloudMigrationPending = false;
            state.cloudError = '';
            return { ok: true, saved };
        } catch (err) {
            console.warn('APAC/OCI: falha ao enviar lote para Supabase:', err);
            if (window.SupabaseService.isMissingApacOciMigrationError && window.SupabaseService.isMissingApacOciMigrationError(err)) {
                state.cloudMigrationPending = true;
                return { ok: false, reason: 'MIGRATION_PENDING', error: err };
            }
            state.cloudError = err?.message || 'Falha ao gravar no Supabase.';
            return { ok: false, reason: 'ERROR', error: err };
        }
    }

    async function syncCloudCatalog({ autoHydrate = true, silent = true } = {}) {
        if (!isCloudAvailable()) {
            state.cloudSyncing = false;
            return { synced: 0, hydrated: 0 };
        }
        const user = getCurrentUser();
        if (!user || !user.username) return { synced: 0, hydrated: 0 };

        state.cloudSyncing = true;
        state.cloudError = '';
        let hydratedCount = 0;

        try {
            const list = await window.SupabaseService.listApacOciFiles(user.username);
            state.cloudFiles = Array.isArray(list) ? list : [];
            state.cloudMigrationPending = false;
            state.cloudLastSyncAt = new Date().toISOString();

            // Reconciliar cloudId nos lotes locais existentes por fingerprint
            const cloudByFp = new Map(state.cloudFiles.map(c => [String(c.fingerprint || ''), c]));
            let localDirty = false;
            state.lotes.forEach((l) => {
                const fp = window.ApacOciEngine.computeApacFingerprint(l);
                const match = fp && cloudByFp.get(fp);
                if (match && l.meta?.cloudId !== match.id) {
                    l.meta.cloudId = match.id;
                    localDirty = true;
                }
            });
            if (localDirty) await saveLotes();

            if (autoHydrate) {
                const catalog = getMergedCatalog();
                const toHydrate = catalog.filter(it => it.syncStatus === 'cloud_only' || it.syncStatus === 'outdated_local');
                for (const item of toHydrate) {
                    try {
                        await hydrateCloudEntry(item, { mode: 'view', setActive: state.lotes.length === 0, silent: true });
                        hydratedCount++;
                    } catch (hydErr) {
                        console.warn('APAC/OCI: falha ao hidratar arquivo da nuvem:', item.nomeArquivo, hydErr);
                    }
                }
            }

            if (!silent) {
                toast(
                    hydratedCount > 0
                        ? `Nuvem sincronizada: ${state.cloudFiles.length} arquivo(s), ${hydratedCount} carregado(s).`
                        : `Nuvem sincronizada: ${state.cloudFiles.length} arquivo(s) no Supabase.`,
                    'success'
                );
            }
            return { synced: state.cloudFiles.length, hydrated: hydratedCount };
        } catch (err) {
            console.warn('APAC/OCI: falha ao listar arquivos no Supabase:', err);
            if (window.SupabaseService.isMissingApacOciMigrationError && window.SupabaseService.isMissingApacOciMigrationError(err)) {
                state.cloudMigrationPending = true;
            } else {
                state.cloudError = err?.message || 'Erro ao consultar catálogo na nuvem.';
            }
            if (!silent && !state.cloudMigrationPending) {
                toast('Não foi possível sincronizar com o Supabase: ' + state.cloudError, 'warn');
            }
            return { synced: 0, hydrated: 0, error: err };
        } finally {
            state.cloudSyncing = false;
        }
    }

    function refreshCnesEnrichment() {
        if (!window.ApacOciEngine || !state.lotes.length) return;
        const lookup = makeCnesLookup();
        if (!lookup) return;
        state.lotes.forEach((lote) => {
            window.ApacOciEngine.enrichWithCnesAndAudit(lote, {
                cnesLookup: lookup,
                cnesBaseDisponivel: true
            });
        });
    }

    function getActiveView() {
        if (!state.lotes.length) return null;
        if (state.activeLoteId === '__all__' && state.lotes.length > 1) {
            return window.ApacOciEngine.consolidateLotes(state.lotes);
        }
        const exact = state.lotes.find(l => l.id === state.activeLoteId);
        return exact || state.lotes[0];
    }

    function getFilteredApacs(view) {
        if (!view || !Array.isArray(view.apacs)) return [];
        let list = window.ApacOciEngine.filterApacs(view.apacs, state.filters);
        if (state.preset === 'alertas') {
            list = list.filter(a => Array.isArray(a.alertas) && a.alertas.length > 0);
        } else if (state.preset === 'oci') {
            list = list.filter(a => a.isOci);
        } else if (state.preset === 'continuacao') {
            list = list.filter(a => a.teveContinuacao);
        } else if (state.preset === 'intermun') {
            list = list.filter(a => (a.alertas || []).some(al => al.codigo === 'REFERENCIA_INTERMUNICIPAL'));
        } else if (state.preset === 'glosadas') {
            list = list.filter(a => a.situacaoGeral !== 'APROVADO TOTALMENTE');
        }
        return list;
    }

    function destroyCharts() {
        Object.keys(state.charts).forEach((k) => {
            if (state.charts[k] && typeof state.charts[k].destroy === 'function') {
                state.charts[k].destroy();
            }
            delete state.charts[k];
        });
    }

    function resetFilters() {
        state.preset = 'all';
        state.page = 1;
        state.filters = {
            query: '',
            estabExec: 'all',
            tipoOci: 'all',
            procPrincipal: 'all',
            executanteCns: 'all',
            remessa: 'all',
            sexo: 'all',
            municipioPaciente: 'all',
            situacao: 'all',
            alertaCodigo: 'all'
        };
    }

    async function init() {
        const root = document.getElementById('section-apac-oci');
        if (!root) return;

        if (!state.initialized) {
            state.initialized = true;
            await loadLotes();
            await loadBases();
            refreshCnesEnrichment();
            bindGlobalEvents();
        } else {
            state.lotes = sanitizeLotesForCurrentRole(state.lotes);
            if (!hasCnesBase()) {
                await loadBases();
            }
            refreshCnesEnrichment();
        }

        if (state.lotes.length === 1) {
            state.activeLoteId = state.lotes[0].id;
        }

        if (state.lotes.length === 0 && isCloudAvailable()) {
            state.cloudSyncing = true;
            render();
            await syncCloudCatalog({ autoHydrate: true, silent: true });
            if (state.lotes.length === 1) {
                state.activeLoteId = state.lotes[0].id;
            }
            render();
            return;
        }

        render();
        if (isCloudAvailable()) {
            syncCloudCatalog({ autoHydrate: true, silent: true }).then((syncRes) => {
                if (syncRes && (syncRes.hydrated > 0 || syncRes.synced >= 0)) {
                    render();
                }
            }).catch(() => {});
        }
    }

    function bindGlobalEvents() {
        if (state.eventsBound) return;
        state.eventsBound = true;

        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape') {
                if (state.pendingDeleteEntry) {
                    state.pendingDeleteEntry = null;
                    render();
                    return;
                }
                if (state.drawerApacNumber) {
                    closeDrawer();
                    return;
                }
            }
            if (e.key === '/' && window.APP_STATE?.activeSection === 'apac-oci' && state.activeTab === 'consulta') {
                const tag = (e.target && e.target.tagName || '').toLowerCase();
                if (tag !== 'input' && tag !== 'textarea' && tag !== 'select') {
                    const input = document.getElementById('apacSearchInput');
                    if (input) {
                        e.preventDefault();
                        input.focus();
                    }
                }
            }
        });
    }

    async function handleFiles(fileList) {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem importar ou editar arquivos APAC/OCI.', 'warn');
            return;
        }

        const files = Array.from(fileList || []).filter(Boolean);
        if (!files.length) return;

        let imported = 0;
        let syncedCloud = 0;
        let errors = 0;
        for (let i = 0; i < files.length; i++) {
            const f = files[i];
            try {
                const { rawText, rawBase64, tamanhoBytes } = await readFileWithBytes(f);
                const res = await importFromText(rawText, f.name, {
                    navigateOnSuccess: false,
                    silent: true,
                    rawBytesBase64: rawBase64,
                    tamanhoBytes
                });
                if (res) {
                    imported++;
                    if (res.meta?.cloudId) syncedCloud++;
                } else {
                    errors++;
                }
            } catch (err) {
                console.error('APAC/OCI: erro ao importar arquivo:', f.name, err);
                errors++;
            }
        }

        if (imported > 0) {
            const cloudNote = syncedCloud > 0
                ? ` e salvo(s) no Supabase (${syncedCloud})`
                : (state.cloudMigrationPending ? ' localmente (execute a migration v11 no Supabase)' : '');
            toast(`${imported} arquivo(s) APAC/OCI importado(s)${cloudNote}.`, 'success');
        }
        if (errors > 0) {
            toast(`${errors} arquivo(s) não reconhecido(s) como RSINTESE APAC.`, 'warn');
        }
        render();
    }

    async function importFromText(rawText, fileName = 'RSINTESE_APAC.OUT', options = {}) {
        if (!canManage()) {
            if (!options.silent) {
                toast('Acesso restrito: apenas ADM e Francileide podem importar ou editar arquivos APAC/OCI.', 'warn');
            }
            return null;
        }

        if (!window.ApacOciEngine || !window.ApacOciEngine.isApacSinteseContent(rawText)) {
            if (!options.silent) toast('O arquivo não corresponde ao layout RSINTESE APAC.', 'warn');
            return null;
        }

        if (!state.basesLoaded) {
            await loadBases();
        }
        if (!state.initialized) {
            await loadLotes();
            state.initialized = true;
            bindGlobalEvents();
        }

        const user = getCurrentUser();
        const rawBase64 = options.rawBytesBase64 || window.ApacOciEngine.textToLatin1Base64(rawText);
        const lote = parseAndMergeLote(rawText, fileName, {
            rawBase64,
            tamanhoBytes: options.tamanhoBytes || (rawBase64 ? Math.floor(rawBase64.length * 0.75) : rawText.length),
            importadoPorUsername: user?.username || '',
            importadoPorNome: user?.name || user?.username || ''
        });

        state.activeLoteId = lote.id;
        resetFilters();
        await saveLotes();

        let cloudMsg = '';
        if (!options.skipCloudUpload) {
            const uploadRes = await uploadLoteToCloud(lote, rawBase64);
            if (uploadRes.ok) {
                await syncCloudCatalog({ autoHydrate: false, silent: true });
                cloudMsg = ' · Salvo no Supabase para toda a equipe';
            } else if (uploadRes.reason === 'MIGRATION_PENDING') {
                cloudMsg = ' · Salvo local (execute migration_v11 no Supabase para nuvem)';
            } else if (uploadRes.reason === 'OFFLINE' || uploadRes.reason === 'ERROR') {
                cloudMsg = ' · Salvo local (nuvem indisponível no momento)';
            }
        }

        if (!options.silent) {
            toast(
                `APAC & OCI carregado: ${fmtNum(lote.resumo.totalApacs)} APACs · ${fmtMoeda(lote.resumo.valAprovado)} (${lote.meta.competencia || 'lote'})${cloudMsg}`,
                'success'
            );
        }

        if (options.navigateOnSuccess && typeof window.navigateTo === 'function') {
            window.navigateTo('apac-oci');
        } else {
            render();
        }
        return lote;
    }

    async function openCatalogEntry(entryKey) {
        const entry = findCatalogEntry(entryKey);
        if (!entry) return;

        if (entry.localLoteId && entry.syncStatus !== 'outdated_local') {
            state.activeLoteId = entry.localLoteId;
            state.activeTab = 'visao-geral';
            resetFilters();
            render();
            return;
        }

        if (entry.cloudId) {
            state.pendingActionBusyKey = entry.key;
            render();
            try {
                const lote = await hydrateCloudEntry(entry, { mode: 'view', setActive: true });
                if (lote) {
                    state.activeTab = 'visao-geral';
                    resetFilters();
                    toast(`Arquivo "${entry.nomeArquivo}" carregado da nuvem.`, 'success');
                }
            } catch (err) {
                toast('Falha ao carregar arquivo da nuvem: ' + (err?.message || err), 'error');
            } finally {
                state.pendingActionBusyKey = '';
                render();
            }
        }
    }

    function triggerBytesDownload(base64Str, fileName) {
        const bytes = window.ApacOciEngine.base64ToUint8(base64Str);
        const blob = new Blob([bytes], { type: 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName || 'RSINTESE_APAC.OUT';
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
    }

    async function downloadOriginalEntry(entryKey) {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem baixar arquivos originais.', 'warn');
            return;
        }
        const entry = findCatalogEntry(entryKey);
        if (!entry) return;
        const user = getCurrentUser();

        state.pendingActionBusyKey = entry.key;
        render();
        try {
            let b64 = entry.localLote?._rawBase64 || '';
            if (entry.cloudId && (!b64 || entry.syncStatus === 'outdated_local')) {
                const payload = await window.SupabaseService.downloadApacOciFile(entry.cloudId, user?.username, 'download');
                b64 = payload?.conteudo_base64 || '';
            }
            if (!b64) {
                toast('Este lote local antigo não possui cópia bruta do arquivo. Reimporte o .OUT uma vez para habilitar o download/nuvem.', 'warn');
                return;
            }
            triggerBytesDownload(b64, entry.nomeArquivo);
            if (isCloudAvailable() && typeof window.SupabaseService.logAction === 'function' && user?.username) {
                window.SupabaseService.logAction(
                    user.username,
                    'DOWNLOAD_APAC_OCI',
                    'APAC & OCI',
                    `Baixou arquivo original ${entry.nomeArquivo} (${entry.competencia || '—'})`
                );
            }
            toast(`Download iniciado: ${entry.nomeArquivo}`, 'success');
        } catch (err) {
            toast('Erro ao baixar arquivo: ' + (err?.message || err), 'error');
        } finally {
            state.pendingActionBusyKey = '';
            render();
        }
    }

    async function redownloadEntryFromCloud(entryKey) {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem rebaixar arquivos da nuvem.', 'warn');
            return;
        }
        const entry = findCatalogEntry(entryKey);
        if (!entry || !entry.cloudId) {
            toast('Este arquivo ainda não está salvo no Supabase.', 'warn');
            return;
        }

        const user = getCurrentUser();
        state.pendingActionBusyKey = entry.key;
        render();
        try {
            const payload = await window.SupabaseService.downloadApacOciFile(entry.cloudId, user?.username, 'download');
            if (!payload || !payload.conteudo_base64) {
                throw new Error('Arquivo sem conteúdo na nuvem.');
            }
            const bytes = window.ApacOciEngine.base64ToUint8(payload.conteudo_base64);
            const rawText = window.ApacOciEngine.decodeLatin1Bytes(bytes);

            const lote = parseAndMergeLote(rawText, payload.nome_arquivo || entry.nomeArquivo, {
                fingerprint: payload.fingerprint || entry.fingerprint,
                tamanhoBytes: payload.tamanho_bytes || entry.tamanhoBytes || bytes.length,
                cloudId: payload.id || entry.cloudId,
                cloudUpdatedAt: payload.atualizado_em || payload.importado_em || entry.atualizadoEm,
                importedAt: payload.importado_em || entry.importadoEm,
                importadoPorUsername: payload.importado_por_username || entry.importadoPorUsername,
                importadoPorNome: payload.importado_por_nome || entry.importadoPorNome,
                rawBase64: payload.conteudo_base64
            });
            state.activeLoteId = lote.id;
            await saveLotes();
            triggerBytesDownload(payload.conteudo_base64, payload.nome_arquivo || entry.nomeArquivo);

            if (typeof window.SupabaseService.logAction === 'function' && user?.username) {
                window.SupabaseService.logAction(
                    user.username,
                    'REBAIXAR_APAC_OCI',
                    'APAC & OCI',
                    `Rebaixou e reprocessou ${entry.nomeArquivo} da nuvem Supabase`
                );
            }
            toast(`Arquivo "${entry.nomeArquivo}" rebaixado da nuvem e cache local atualizado.`, 'success');
        } catch (err) {
            toast('Falha ao rebaixar da nuvem: ' + (err?.message || err), 'error');
        } finally {
            state.pendingActionBusyKey = '';
            render();
        }
    }

    async function pushLocalEntryToCloud(entryKey) {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem enviar arquivos para a nuvem.', 'warn');
            return;
        }
        const entry = findCatalogEntry(entryKey);
        if (!entry || !entry.localLote) return;

        if (!entry.localLote._rawBase64) {
            toast('Lote importado antes da ativação da nuvem: selecione o arquivo .OUT novamente para enviá-lo ao Supabase.', 'info');
            const input = document.getElementById('apacOciFileInput');
            if (input) input.click();
            return;
        }

        state.pendingActionBusyKey = entry.key;
        render();
        try {
            const res = await uploadLoteToCloud(entry.localLote);
            if (res.ok) {
                await syncCloudCatalog({ autoHydrate: false, silent: true });
                toast(`"${entry.nomeArquivo}" enviado ao Supabase e liberado para a equipe.`, 'success');
            } else if (res.reason === 'MIGRATION_PENDING') {
                toast('Execute supabase/migration_v11_apac_oci_arquivos.sql no Supabase SQL Editor antes de enviar.', 'warn');
            } else {
                toast('Falha ao enviar para o Supabase: ' + (res.error?.message || res.reason), 'error');
            }
        } finally {
            state.pendingActionBusyKey = '';
            render();
        }
    }

    function requestDeleteEntry(entryKey) {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem excluir arquivos APAC/OCI.', 'warn');
            return;
        }
        const entry = findCatalogEntry(entryKey);
        if (!entry) return;
        state.pendingDeleteEntry = entry;
        render();
    }

    async function executeDeleteEntry(scope = 'both') {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem excluir arquivos APAC/OCI.', 'warn');
            state.pendingDeleteEntry = null;
            render();
            return;
        }
        const entry = state.pendingDeleteEntry;
        if (!entry) return;

        const user = getCurrentUser();
        state.pendingActionBusyKey = entry.key;
        render();

        try {
            if (scope === 'both' && entry.cloudId) {
                if (!isCloudAvailable()) {
                    throw new Error('Sem conexão com o Supabase para excluir da nuvem.');
                }
                await window.SupabaseService.deleteApacOciFile(entry.cloudId, user?.username);
                state.cloudFiles = state.cloudFiles.filter(c => c.id !== entry.cloudId);
                if (typeof window.SupabaseService.logAction === 'function' && user?.username) {
                    window.SupabaseService.logAction(
                        user.username,
                        'EXCLUIR_APAC_OCI',
                        'APAC & OCI',
                        `Excluiu ${entry.nomeArquivo} (${entry.competencia || '—'}) do Supabase`
                    );
                }
            }

            if (entry.localLoteId) {
                state.lotes = state.lotes.filter(l => l.id !== entry.localLoteId);
                if (state.activeLoteId === entry.localLoteId) {
                    state.activeLoteId = state.lotes.length > 1 ? '__all__' : (state.lotes[0]?.id || '__all__');
                }
                await saveLotes();
            }

            if (scope === 'both' && entry.cloudId) {
                await syncCloudCatalog({ autoHydrate: false, silent: true });
            }

            state.pendingDeleteEntry = null;
            resetFilters();
            toast(
                scope === 'both' && entry.cloudId
                    ? `Arquivo "${entry.nomeArquivo}" excluído da nuvem (Supabase) e do navegador.`
                    : `Arquivo "${entry.nomeArquivo}" removido apenas do cache local.`,
                'info'
            );
        } catch (err) {
            toast('Erro ao excluir arquivo: ' + (err?.message || err), 'error');
        } finally {
            state.pendingActionBusyKey = '';
            render();
        }
    }

    async function deleteLote(loteId) {
        requestDeleteEntry(loteId);
    }

    function renderCloudStatusBanner() {
        const allowManage = canManage();
        const catalog = getMergedCatalog();
        const cloudCount = state.cloudFiles.length;
        const connected = isCloudAvailable();

        let statusClass = 'is-ok';
        let statusIcon = 'fa-cloud';
        let statusText = connected
            ? (state.cloudSyncing
                ? 'Sincronizando arquivos APAC & OCI com o Supabase...'
                : `Supabase Conectado · ${fmtNum(cloudCount)} arquivo(s) compartilhado(s) na nuvem`)
            : 'Modo Local · Supabase indisponível no momento';

        if (state.cloudMigrationPending) {
            statusClass = 'is-warn';
            statusIcon = 'fa-database';
            statusText = 'Tabela compartilhada pendente: execute supabase/migration_v11_apac_oci_arquivos.sql no SQL Editor do Supabase para liberar o compartilhamento em equipe.';
        } else if (state.cloudError) {
            statusClass = 'is-warn';
            statusIcon = 'fa-exclamation-triangle';
            statusText = `Aviso na sincronização: ${state.cloudError}`;
        }

        return `
            <div class="apac-cloud-banner ${statusClass}" role="status">
                <div class="apac-cloud-banner-left">
                    <span class="apac-cloud-icon"><i class="fas ${statusIcon} ${state.cloudSyncing ? 'fa-spin' : ''}" aria-hidden="true"></i></span>
                    <div>
                        <div class="apac-cloud-title">${esc(statusText)}</div>
                        <div class="apac-cloud-sub">
                            ${allowManage
                                ? 'Seu perfil (<strong>ADM / Francileide</strong>) possui controle total: importar, editar, baixar original (.OUT), rebaixar e excluir.'
                                : 'Seu perfil possui <strong>acesso somente para visualização</strong>: você pode abrir e auditar todos os arquivos compartilhados pela equipe.'}
                            ${state.cloudLastSyncAt ? ` · Última sincronização: ${esc(formatDateTimePtBr(state.cloudLastSyncAt))}` : ''}
                            · Total no catálogo: <strong>${fmtNum(catalog.length)}</strong>
                        </div>
                    </div>
                </div>
                <div class="apac-cloud-banner-actions">
                    <button type="button" id="btnApacSyncCloud" class="apac-btn apac-btn-sm" ${state.cloudSyncing ? 'disabled' : ''}>
                        <i class="fas fa-sync-alt ${state.cloudSyncing ? 'fa-spin' : ''}" aria-hidden="true"></i>
                        Sincronizar Nuvem
                    </button>
                </div>
            </div>
        `;
    }

    function renderDeleteModal() {
        const entry = state.pendingDeleteEntry;
        if (!entry) return '';
        const ests = Array.isArray(entry.estabelecimentos) ? entry.estabelecimentos : [];
        const estLabel = ests.map(e => `${e.cnes} - ${e.nome}`).join(' | ') || entry.cnesPrincipal || '—';
        const isBusy = state.pendingActionBusyKey === entry.key;

        return `
            <div class="apac-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="apacDeleteModalTitle">
                <div class="apac-modal-card">
                    <div class="apac-modal-header">
                        <div class="apac-modal-icon-danger"><i class="fas fa-trash-alt" aria-hidden="true"></i></div>
                        <div>
                            <h3 id="apacDeleteModalTitle">Confirmar exclusão de arquivo APAC/OCI</h3>
                            <p>Ação controlada exclusiva de ADM e Francileide</p>
                        </div>
                    </div>
                    <div class="apac-modal-body">
                        <div class="apac-modal-filebox">
                            <div><strong>Arquivo:</strong> <span class="apac-mono">${esc(entry.nomeArquivo)}</span></div>
                            <div><strong>Estabelecimento:</strong> ${esc(estLabel)}</div>
                            <div><strong>Competência:</strong> ${esc(entry.competencia || '—')} · <strong>APACs:</strong> ${fmtNum(entry.totalApacs)} · <strong>Valor:</strong> ${fmtMoeda(entry.valAprovado)}</div>
                            <div><strong>Enviado por:</strong> ${esc(entry.importadoPorNome || '—')} ${entry.importadoEm ? `em ${esc(formatDateTimePtBr(entry.importadoEm))}` : ''}</div>
                        </div>
                        <p class="apac-modal-warn-text">
                            ${entry.cloudId
                                ? 'Ao excluir da Nuvem (Supabase), todos os usuários da equipe deixarão de visualizar este arquivo.'
                                : 'Este arquivo existe somente no cache local deste navegador e será removido permanentemente.'}
                        </p>
                    </div>
                    <div class="apac-modal-footer">
                        <button type="button" id="btnApacCancelDelete" class="apac-btn apac-btn-sm" ${isBusy ? 'disabled' : ''}>
                            Cancelar
                        </button>
                        ${entry.localLoteId && entry.cloudId ? `
                            <button type="button" id="btnApacConfirmDeleteLocal" class="apac-btn apac-btn-sm" ${isBusy ? 'disabled' : ''}>
                                <i class="fas fa-desktop" aria-hidden="true"></i> Limpar só deste navegador
                            </button>
                        ` : ''}
                        <button type="button" id="btnApacConfirmDeleteBoth" class="apac-btn apac-btn-sm apac-btn-danger" ${isBusy ? 'disabled' : ''}>
                            <i class="fas fa-trash" aria-hidden="true"></i>
                            ${entry.cloudId ? 'Excluir do Supabase e Navegador' : 'Excluir Arquivo Local'}
                        </button>
                    </div>
                </div>
            </div>
        `;
    }

    function render() {
        const root = document.getElementById('section-apac-oci');
        if (!root) return;

        destroyCharts();
        const view = getActiveView();
        state.currentView = view;
        const allowManage = canManage();

        const hasData = Boolean(view && view.apacs && view.apacs.length > 0);
        const lotOptions = [];
        if (state.lotes.length > 1) {
            lotOptions.push(`<option value="__all__" ${state.activeLoteId === '__all__' ? 'selected' : ''}>Todos os lotes (${state.lotes.length})</option>`);
        }
        state.lotes.forEach((l) => {
            const label = `${l.meta?.competencia || 'Lote'} — ${fmtNum(l.resumo?.totalApacs || 0)} APACs (${l.meta?.bdsia || 'SIA'})`;
            lotOptions.push(`<option value="${esc(l.id)}" ${state.activeLoteId === l.id || state.lotes.length === 1 ? 'selected' : ''}>${esc(label)}</option>`);
        });

        root.innerHTML = `
            <input type="file" id="apacOciFileInput" multiple accept=".out,.txt,.jan,.fev,.mar,.abr,.mai,.jun,.jul,.ago,.set,.nov,.dez" class="apac-sr-only">
            <div class="apac-stack">
                <header class="apac-header">
                    <div>
                        <div class="apac-eyebrow">
                            <i class="fas fa-notes-medical" aria-hidden="true"></i>
                            SIA/SUS · BDSIA · PMAE / OCI (Grupo 09)
                        </div>
                        <h2 class="apac-title">APAC &amp; OCI</h2>
                        <p class="apac-subtitle">
                            ${hasData
                                ? `${esc(view.meta?.municipio || 'Município')} · Competência <strong>${esc(view.meta?.competencia || '—')}</strong> · ${esc(view.meta?.bdsia || '')}${view.meta?.dataGeracao ? ` · Gerado em ${esc(view.meta.dataGeracao)} ${esc(view.meta.horaGeracao || '')}` : ''}`
                                : 'Importação, consulta nominal integral e auditoria inteligente de relatórios RSINTESE APAC (.OUT / .TXT).'}
                        </p>
                    </div>
                    <div class="apac-header-actions">
                        ${state.lotes.length > 0 ? `
                            <div class="apac-lote-select-wrap">
                                <label for="apacLoteSelect" class="apac-sr-only">Selecionar lote</label>
                                <select id="apacLoteSelect" class="apac-select apac-lote-select">${lotOptions.join('')}</select>
                            </div>
                        ` : ''}
                        <button type="button" id="btnApacSyncHeader" class="apac-btn" ${state.cloudSyncing ? 'disabled' : ''} title="Atualizar lista de arquivos salvos no Supabase">
                            <i class="fas fa-cloud-download-alt ${state.cloudSyncing ? 'fa-spin' : ''}" aria-hidden="true"></i> Nuvem (${fmtNum(state.cloudFiles.length)})
                        </button>
                        ${allowManage ? `
                            <button type="button" id="btnApacImport" class="apac-btn apac-btn-primary">
                                <i class="fas fa-file-upload" aria-hidden="true"></i> Importar RSINTESE
                            </button>
                            <button type="button" id="btnApacExportXlsx" class="apac-btn apac-btn-success" ${hasData ? '' : 'disabled'}>
                                <i class="fas fa-file-excel" aria-hidden="true"></i> Excel
                            </button>
                            <button type="button" id="btnApacExportCsv" class="apac-btn" ${hasData ? '' : 'disabled'}>
                                <i class="fas fa-file-csv" aria-hidden="true"></i> CSV
                            </button>
                        ` : `
                            <span class="apac-role-lock-pill" title="Somente ADM e Francileide podem importar, editar, baixar ou excluir arquivos">
                                <i class="fas fa-lock" aria-hidden="true"></i> Modo Visualização
                            </span>
                        `}
                    </div>
                </header>

                ${hasData ? renderMainContent(view) : renderEmptyState()}
            </div>
            <div id="apacDrawerOverlay" class="apac-drawer-overlay" aria-hidden="true"></div>
            <div id="apacDeleteModalRoot">${renderDeleteModal()}</div>
        `;

        bindShellEvents(root);

        if (hasData) {
            bindDynamicEvents(root, view);
            if (state.activeTab === 'visao-geral') {
                requestAnimationFrame(() => renderCharts(view));
            } else if (state.activeTab === 'comparativo') {
                const comp = getActiveComparison(view);
                requestAnimationFrame(() => renderComparisonCharts(comp));
            }
            if (state.drawerApacNumber) {
                openDrawer(state.drawerApacNumber, true);
            }
        } else {
            bindCatalogEvents(root);
        }
    }

    function getActiveComparison(view) {
        if (!view || !window.ApacOciEngine) return null;
        return window.ApacOciEngine.buildOciVsIndividualComparison(view.apacs, {
            bpaData: (typeof window !== 'undefined' && window.APP_STATE && window.APP_STATE.data) ? window.APP_STATE.data : null,
            unitOverrides: state.compUnitOverrides,
            sigtapLookup: makeSigtapLookup()
        });
    }

    function getInitials(name) {
        const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
        if (!parts.length) return '??';
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }

    function renderEfficiencyGaugeSvg(multiplicador) {
        const mult = Math.max(0, Number(multiplicador || 0));
        // Visual fill scales smoothly up to 8x (5.85x fills ~78% of the arc)
        const ratio = Math.min(1, Math.max(0.08, mult / 7.5));
        const radius = 84;
        const circumference = Math.PI * radius; // semicircle length
        const dashOffset = circumference * (1 - ratio);

        return `
            <div class="apac-gauge-wrap" aria-label="Eficiência financeira ${mult.toFixed(2)} vezes">
                <svg class="apac-gauge-svg" viewBox="0 0 210 122" role="img" aria-hidden="true">
                    <defs>
                        <linearGradient id="apacGaugeGrad" x1="0%" y1="50%" x2="100%" y2="0%">
                            <stop offset="0%" stop-color="#10B981" />
                            <stop offset="55%" stop-color="#059669" />
                            <stop offset="100%" stop-color="#047857" />
                        </linearGradient>
                    </defs>
                    <path
                        d="M 21 106 A 84 84 0 0 1 189 106"
                        fill="none"
                        stroke="#E2E8F0"
                        stroke-width="16"
                        stroke-linecap="round"
                    />
                    <path
                        d="M 21 106 A 84 84 0 0 1 189 106"
                        fill="none"
                        stroke="url(#apacGaugeGrad)"
                        stroke-width="16"
                        stroke-linecap="round"
                        stroke-dasharray="${circumference.toFixed(2)}"
                        stroke-dashoffset="${dashOffset.toFixed(2)}"
                    />
                </svg>
                <div class="apac-gauge-center">
                    <span class="apac-gauge-mult">${mult.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}×</span>
                    <span class="apac-gauge-cap">Eficiência OCI vs Individual</span>
                </div>
            </div>
        `;
    }

    function renderOriginStrip(view) {
        const estabs = (view.meta && Array.isArray(view.meta.estabelecimentos) && view.meta.estabelecimentos.length)
            ? view.meta.estabelecimentos
            : (view.agregacoes?.porEstabelecimento || []);
        const r = view.resumo || {};

        return `
            <div class="apac-origin-strip" role="region" aria-label="Estabelecimento de origem do arquivo">
                <div class="apac-origin-units">
                    ${estabs.length ? estabs.map(e => `
                        <button type="button" class="apac-origin-pill" data-origin-cnes="${esc(e.cnes)}" title="Filtrar Consulta Nominal por CNES ${esc(e.cnes)}">
                            <span class="apac-live-dot" aria-hidden="true"></span>
                            <span class="apac-mono">CNES ${esc(e.cnes || '—')}</span>
                            <span>— ${esc(e.nome || 'Sem descrição')}</span>
                            ${view.meta?.municipio ? `<span style="color:var(--apac-fg-muted);font-weight:600;">· ${esc(view.meta.municipio)}/${esc(view.meta.uf || '')}</span>` : ''}
                        </button>
                    `).join('') : '<span class="apac-badge apac-badge-neutral">CNES não identificado</span>'}
                    <span class="apac-badge apac-badge-ok">
                        <i class="fas fa-check-circle" aria-hidden="true"></i>
                        ${esc(view.meta?.competencia || '—')} · ${fmtNum(r.totalApacs || 0)} APACs · ${fmtPct(r.pctAprovacaoVal || 0)} Aprovado
                    </span>
                </div>
                <div class="apac-origin-file">
                    <span class="apac-file-pill" title="Arquivo importado">
                        <i class="fas fa-file-alt" aria-hidden="true"></i>
                        ${esc(view.meta?.fileName || '—')}
                    </span>
                </div>
            </div>
        `;
    }

    function renderEmptyState() {
        const allowManage = canManage();
        const catalog = getMergedCatalog();

        return `
            ${renderCloudStatusBanner()}
            ${allowManage ? `
                <div id="apacDropzone" class="apac-dropzone" role="region" aria-label="Importar arquivo RSINTESE APAC">
                    <div class="apac-dropzone-icon">
                        <i class="fas fa-file-medical" aria-hidden="true"></i>
                    </div>
                    <h3>Arraste seu relatório RSINTESE APAC aqui</h3>
                    <p>
                        Suporta arquivos spool oficiais do SIA/SUS (<strong>.OUT</strong>, <strong>.TXT</strong>, <strong>.JAN–.DEZ</strong>)
                        emitidos pelo <code>SAS/DATASUS/0570</code> em codificação Latin-1 com quebras de página (<code>- CONTINUACAO</code>).
                        Os arquivos são salvos no <strong>Supabase</strong> para toda a equipe visualizar com controle de download e exclusão.
                    </p>
                    <button type="button" id="btnApacDropImport" class="apac-btn apac-btn-primary">
                        <i class="fas fa-folder-open" aria-hidden="true"></i> Selecionar Arquivo (.OUT / .TXT)
                    </button>
                    <div class="apac-dropzone-hints">
                        <span class="apac-badge apac-badge-oci"><i class="fas fa-layer-group" aria-hidden="true"></i> OCI / Grupo 09 (FAEC)</span>
                        <span class="apac-badge apac-badge-info"><i class="fas fa-cloud" aria-hidden="true"></i> Nuvem Compartilhada Supabase</span>
                        <span class="apac-badge apac-badge-ok"><i class="fas fa-hospital-user" aria-hidden="true"></i> Cruzamento CNES &amp; SIGTAP</span>
                        <span class="apac-badge apac-badge-alta"><i class="fas fa-shield-alt" aria-hidden="true"></i> 9 Regras de Auditoria</span>
                    </div>
                </div>
            ` : `
                <div class="apac-dropzone" role="region" aria-label="Aguardando arquivos APAC e OCI">
                    <div class="apac-dropzone-icon">
                        <i class="fas fa-cloud" aria-hidden="true"></i>
                    </div>
                    <h3>${state.cloudSyncing ? 'Carregando arquivos da nuvem...' : 'Nenhum arquivo APAC/OCI carregado ainda'}</h3>
                    <p>
                        Seu perfil possui permissão de <strong>visualização</strong>. Assim que o Administrador (ADM) ou a Francileide
                        importar um arquivo <code>RSINTESE APAC</code>, ele aparecerá automaticamente aqui para consulta.
                    </p>
                </div>
            `}
            ${catalog.length > 0 ? renderTabLotes() : ''}
        `;
    }

    function renderMainContent(view) {
        const r = view.resumo;
        const aud = view.auditoria;
        const allowManage = canManage();
        const catalogCount = getMergedCatalog().length;
        const sevCounts = aud.resumoPorSeveridade || { CRITICA: 0, ALTA: 0, MEDIA: 0, INFO: 0 };
        const totalAlertasAcionaveis = sevCounts.CRITICA + sevCounts.ALTA + sevCounts.MEDIA;
        const finKeys = Object.keys(r.financiamentoDistribuicao || {}).join(' · ') || '—';
        const ociPct = r.totalApacs > 0 ? fmtPct((r.ociCount / r.totalApacs) * 100) : '0,0%';
        const filtered = getFilteredApacs(view);
        const compQuick = getActiveComparison(view);
        const compBadge = compQuick && compQuick.diferencaPct > 0
            ? `+${fmtPct(compQuick.diferencaPct)}`
            : '';

        return `
            ${renderOriginStrip(view)}

            ${allowManage ? `
                <div id="apacDropzone" class="apac-dropzone-compact">
                    <span>
                        <i class="fas fa-inbox" aria-hidden="true"></i>
                        Arraste outro arquivo <strong>RSINTESE APAC</strong> aqui para adicionar ou atualizar na nuvem (Supabase).
                    </span>
                    <span class="apac-mono" style="font-size:0.74rem;">
                        ${fmtNum(r.totalPaginas)} págs · ${fmtNum(r.continuacoesReconciliadas)} continuações · ${r.integridadeFalhas === 0 ? '100% íntegro' : `${r.integridadeFalhas} divergência(s)`}
                    </span>
                </div>
            ` : ''}

            <section class="apac-kpi-grid" aria-label="Indicadores executivos APAC e OCI">
                <div class="apac-kpi" data-tone="blue">
                    <div class="apac-kpi-top">
                        <span class="apac-kpi-label">Total de APACs</span>
                        <span class="apac-kpi-icon"><i class="fas fa-file-medical-alt" aria-hidden="true"></i></span>
                    </div>
                    <div class="apac-kpi-value">${fmtNum(r.totalApacs)}</div>
                    <div class="apac-kpi-sub">${fmtNum(r.ociCount)} OCI (${ociPct}) · ${fmtNum(r.convCount)} conv.</div>
                </div>

                <div class="apac-kpi" data-tone="teal">
                    <div class="apac-kpi-top">
                        <span class="apac-kpi-label">Valor Aprovado</span>
                        <span class="apac-kpi-icon"><i class="fas fa-coins" aria-hidden="true"></i></span>
                    </div>
                    <div class="apac-kpi-value">${fmtMoeda(r.valAprovado)}</div>
                    <div class="apac-kpi-sub">Bloco: ${esc(finKeys)}</div>
                </div>

                <div class="apac-kpi" data-tone="${r.valGlosado > 0 ? 'red' : 'green'}">
                    <div class="apac-kpi-top">
                        <span class="apac-kpi-label">Aprovação / Glosa</span>
                        <span class="apac-kpi-icon"><i class="fas ${r.valGlosado > 0 ? 'fa-exclamation-triangle' : 'fa-check-circle'}" aria-hidden="true"></i></span>
                    </div>
                    <div class="apac-kpi-value">${fmtPct(r.pctAprovacaoVal)}</div>
                    <div class="apac-kpi-sub">${r.valGlosado > 0 ? `${fmtMoeda(r.valGlosado)} glosado` : 'Sem glosas no lote'}</div>
                </div>

                <div class="apac-kpi" data-tone="indigo">
                    <div class="apac-kpi-top">
                        <span class="apac-kpi-label">Procedimentos (SQ)</span>
                        <span class="apac-kpi-icon"><i class="fas fa-stethoscope" aria-hidden="true"></i></span>
                    </div>
                    <div class="apac-kpi-value">${fmtNum(r.totalProcedimentos)}</div>
                    <div class="apac-kpi-sub">${fmtNum(r.procedimentosPrincipaisDistintos)} código(s) principal(is)</div>
                </div>

                <div class="apac-kpi" data-tone="blue">
                    <div class="apac-kpi-top">
                        <span class="apac-kpi-label">Pacientes Únicos</span>
                        <span class="apac-kpi-icon"><i class="fas fa-users" aria-hidden="true"></i></span>
                    </div>
                    <div class="apac-kpi-value">${fmtNum(r.pacientesUnicos)}</div>
                    <div class="apac-kpi-sub">${fmtNum(r.municipiosPacientes)} município(s) · ${fmtNum(r.estabelecimentos)} CNES</div>
                </div>

                <button type="button" class="apac-kpi" id="btnApacKpiAudit" data-tone="${sevCounts.CRITICA > 0 ? 'red' : (totalAlertasAcionaveis > 0 ? 'orange' : 'green')}">
                    <div class="apac-kpi-top">
                        <span class="apac-kpi-label">Auditoria</span>
                        <span class="apac-kpi-icon"><i class="fas fa-shield-alt" aria-hidden="true"></i></span>
                    </div>
                    <div class="apac-kpi-value">${fmtNum(aud.achados.length)}</div>
                    <div class="apac-kpi-sub">${fmtNum(totalAlertasAcionaveis)} alerta(s) · Ver detalhes</div>
                </button>
            </section>

            <nav class="apac-tabs" role="tablist" aria-label="Visões do módulo APAC e OCI">
                ${renderTabBtn('visao-geral', 'fa-chart-bar', 'Visão Geral', '')}
                ${renderTabBtn('comparativo', 'fa-balance-scale', 'Comparativo OCI × Individual', compBadge)}
                ${renderTabBtn('consulta', 'fa-search', 'Consulta Nominal', filtered.length)}
                ${renderTabBtn('profissionais', 'fa-user-md', 'Profissionais & CNES', view.agregacoes.porExecutante.length)}
                ${renderTabBtn('auditoria', 'fa-shield-alt', 'Auditoria APAC/OCI', aud.achados.length)}
                ${renderTabBtn('lotes', 'fa-cloud', 'Arquivos & Nuvem', catalogCount)}
            </nav>

            <div class="apac-tabpanel" role="tabpanel" id="apacTabPanel">
                ${state.activeTab === 'visao-geral' ? renderTabVisaoGeral(view) : ''}
                ${state.activeTab === 'comparativo' ? renderTabComparativo(view, compQuick) : ''}
                ${state.activeTab === 'consulta' ? renderTabConsulta(view, filtered) : ''}
                ${state.activeTab === 'profissionais' ? renderTabProfissionais(view) : ''}
                ${state.activeTab === 'auditoria' ? renderTabAuditoria(view) : ''}
                ${state.activeTab === 'lotes' ? renderTabLotes() : ''}
            </div>
        `;
    }

    function renderTabBtn(id, icon, label, count) {
        const selected = state.activeTab === id;
        const badgeHtml = count !== ''
            ? `<span class="apac-tab-count">${typeof count === 'number' ? fmtNum(count) : esc(count)}</span>`
            : '';
        return `
            <button type="button" class="apac-tab" role="tab" data-tab="${id}" aria-selected="${selected}">
                <i class="fas ${icon}" aria-hidden="true"></i>
                <span>${esc(label)}</span>
                ${badgeHtml}
            </button>
        `;
    }

    function renderTabComparativo(view, comp) {
        if (!comp) return '';
        const isUnit = state.compMode === 'unitario';
        const valOci = isUnit ? comp.unitOciMedio : comp.totalOciFaturado;
        const valInd = isUnit ? comp.unitIndividualMedio : comp.totalIndividualEquivalente;
        const valDif = isUnit ? comp.unitDiferencaMedia : comp.diferencaLiquida;
        const valBase = isUnit ? comp.unitSigtapBaseMedio : comp.totalSigtapBaseOci;
        const estabResumo = (comp.porEstabelecimento || [])
            .map(e => `CNES ${e.cnes} — ${e.nome}`)
            .join(' · ') || 'Estabelecimento não identificado';

        const bpa = comp.bpaCruzamento || {};
        const hasOverrides = Object.keys(state.compUnitOverrides || {}).length > 0;
        const propIndPct = Math.min(100, Math.max(0, Number(comp.proporcaoIndividualPct || 0)));
        const eq = comp.equacaoUnitaria || { itensIndividuais: [], somaIndividualUnit: 0, valorOciUnit: 0, diferencaUnit: 0, diferencaPct: 0, pacotesCodigos: [] };
        const maxExecOci = Math.max(1, ...(comp.porExecutante || []).map(x => x.totalOci));

        return `
            <div class="apac-stack">
                <div class="apac-comp-topbar">
                    <div style="font-size:0.82rem;color:var(--apac-fg-muted);font-weight:600;">
                        <i class="fas fa-balance-scale" aria-hidden="true" style="color:var(--apac-accent);"></i>
                        Fusão <strong>Executive Spatial Bento</strong> · ${esc(estabResumo)}
                    </div>
                    <div class="apac-segmented" role="group" aria-label="Modo de exibição dos valores">
                        <button type="button" data-comp-mode="total" aria-pressed="${!isUnit}">Total do Lote (R$)</button>
                        <button type="button" data-comp-mode="unitario" aria-pressed="${isUnit}">Por Paciente (R$/APAC)</button>
                    </div>
                </div>

                <!-- ROW 1: ASYMMETRIC EXECUTIVE BENTO (48% + 28% + 24%) -->
                <section class="apac-spatial-hero" aria-label="Comparativo financeiro executivo">
                    <article class="apac-bento-card">
                        <div>
                            <h3 class="apac-bento-title">
                                <i class="fas fa-chart-area" aria-hidden="true" style="color:#047857;"></i>
                                Comparativo Financeiro: OCI (FAEC) vs Produção Individual (MAC)
                            </h3>
                            <p class="apac-bento-sub">Análise consolidada do pacote PMAE contra a soma individual SIGTAP</p>

                            <div class="apac-hero-nums">
                                <div>
                                    <div class="apac-hero-num-val is-oci">${fmtMoeda(valOci)}</div>
                                    <div class="apac-hero-num-cap">Faturado em OCI · ${fmtMoeda(comp.unitOciMedio)}/pac.</div>
                                </div>
                                <div>
                                    <div class="apac-hero-num-val is-ind">${fmtMoeda(valInd)}</div>
                                    <div class="apac-hero-num-cap">Se Exames Individuais · ${fmtMoeda(comp.unitIndividualMedio)}/pac.</div>
                                </div>
                            </div>

                            <div class="apac-gain-pill-center">
                                <span class="apac-gain-pill">
                                    <i class="fas fa-arrow-trend-up" aria-hidden="true"></i>
                                    ${valDif >= 0 ? '+' : ''}${fmtMoeda(valDif)} (${comp.diferencaPct >= 0 ? '+' : ''}${fmtPct(comp.diferencaPct)} · ${comp.multiplicador.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}× maior)
                                </span>
                            </div>
                        </div>

                        <div class="apac-prop-bars">
                            <div class="apac-prop-row">
                                <div class="apac-prop-labels">
                                    <span>Faturamento OCI: ${fmtMoeda(valOci)} (100%)</span>
                                    <span style="color:#047857;">FAEC Extra-Teto</span>
                                </div>
                                <div class="apac-prop-track"><div class="apac-prop-fill is-oci" style="width:100%;"></div></div>
                            </div>
                            <div class="apac-prop-row">
                                <div class="apac-prop-labels">
                                    <span>Individual (MAC): ${fmtMoeda(valInd)} (${fmtPct(propIndPct)})</span>
                                    <span style="color:#1565C0;">Tabela SIGTAP</span>
                                </div>
                                <div class="apac-prop-track"><div class="apac-prop-fill is-ind" style="width:${propIndPct}%;"></div></div>
                            </div>
                        </div>
                    </article>

                    <article class="apac-bento-card apac-hero-gauge">
                        <div style="width:100%;text-align:left;">
                            <h3 class="apac-bento-title"><i class="fas fa-tachometer-alt" aria-hidden="true" style="color:#047857;"></i> Eficiência Financeira OCI</h3>
                            <p class="apac-bento-sub">Multiplicador de retorno assistencial</p>
                        </div>
                        ${renderEfficiencyGaugeSvg(comp.multiplicador)}
                        <div class="apac-badge apac-badge-ok" style="padding:0.35rem 0.75rem;font-size:0.74rem;white-space:normal;text-align:center;">
                            <i class="fas fa-shield-alt" aria-hidden="true"></i>
                            100% FAEC Extra-Teto · ${fmtMoeda(comp.alivioTetoMac)} poupados do Teto MAC
                        </div>
                    </article>

                    <div class="apac-hero-stack">
                        <article class="apac-mini-tile">
                            <span class="apac-mini-tile-label">
                                <i class="fas ${bpa.disponivel ? 'fa-exchange-alt' : 'fa-shield-alt'}" aria-hidden="true" style="color:#047857;"></i>
                                ${bpa.disponivel ? 'Produção BPA Carregada' : 'Alívio no Teto MAC'}
                            </span>
                            <div class="apac-mini-tile-val is-teal">${bpa.disponivel ? fmtMoeda(bpa.totalValNoBpa) : fmtMoeda(comp.alivioTetoMac)}</div>
                            <span class="apac-mini-tile-sub">${bpa.disponivel ? `${fmtNum(bpa.totalQtdNoBpa)} itens em BPA (${bpa.competencia || 'ativo'})` : 'Migrado integralmente para FAEC'}</span>
                        </article>

                        <article class="apac-mini-tile">
                            <span class="apac-mini-tile-label">
                                <i class="fas fa-book-medical" aria-hidden="true" style="color:var(--apac-brand);"></i>
                                Referência SIGTAP Base
                            </span>
                            <div class="apac-mini-tile-val">${fmtMoeda(valBase)}</div>
                            <span class="apac-mini-tile-sub">vl_sa ${fmtMoeda(comp.unitSigtapBaseMedio)} · ${fmtNum(comp.totalApacs)} APACs</span>
                        </article>
                    </div>
                </section>

                <!-- ROW 2: VISUAL EQUATION STRIP -->
                <section class="apac-equation-strip" aria-label="Equação comparativa por paciente">
                    <div class="apac-eq-group">
                        <strong style="color:var(--apac-fg-primary);">Produção Individual (SIGTAP):</strong>
                        ${eq.itensIndividuais.map((it, idx) => `
                            ${idx > 0 ? '<span class="apac-eq-op">+</span>' : ''}
                            <span class="apac-eq-chip">${esc(it.nomeCurto)} <strong>${fmtMoeda(it.valUnitario)}</strong></span>
                        `).join('')}
                        <span class="apac-eq-op">=</span>
                        <span class="apac-eq-total-ind">${fmtMoeda(eq.somaIndividualUnit)} / pac.</span>
                    </div>

                    <div class="apac-eq-arrow">
                        <i class="fas fa-long-arrow-alt-right" aria-hidden="true"></i>
                        <span class="apac-eq-arrow-pill">${eq.diferencaUnit >= 0 ? '+' : ''}${fmtMoeda(eq.diferencaUnit)} por paciente (+${fmtPct(eq.diferencaPct)})</span>
                        <i class="fas fa-long-arrow-alt-right" aria-hidden="true"></i>
                    </div>

                    <div class="apac-eq-oci-pill">
                        <i class="fas fa-layer-group" aria-hidden="true"></i>
                        Pacote OCI (${esc((eq.pacotesCodigos || []).join(' / '))}) = ${fmtMoeda(eq.valorOciUnit)} / pac.
                    </div>
                </section>

                <!-- ROW 3: DUAL SPLINE AREA CURVE (62%) + BY OCI PACKAGE (38%) -->
                <section class="apac-analytics-split" aria-label="Curva comparativa acumulada e pacotes OCI">
                    <article class="apac-card">
                        <div class="apac-card-header">
                            <div>
                                <h3 class="apac-card-title"><i class="fas fa-chart-line" aria-hidden="true" style="color:#047857;"></i> Curva Comparativa de Faturamento Acumulado</h3>
                                <span class="apac-card-sub">Evolução real por Data de Alta (${comp.serieAcumuladaDiaria?.length || 0} dias na competência)</span>
                            </div>
                            <span class="apac-spline-callout">
                                <i class="fas fa-coins" aria-hidden="true"></i>
                                +${fmtMoeda(comp.diferencaLiquida)} de Ganho Líquido (+${fmtPct(comp.diferencaPct)})
                            </span>
                        </div>
                        <div class="apac-card-body">
                            <div class="apac-spline-wrap"><canvas id="apacChartCompSpline" aria-label="Curva spline comparativa de faturamento acumulado OCI versus Individual"></canvas></div>
                        </div>
                    </article>

                    <article class="apac-card">
                        <div class="apac-card-header">
                            <div>
                                <h3 class="apac-card-title"><i class="fas fa-cubes" aria-hidden="true" style="color:#1565C0;"></i> Comparativo por Pacote OCI</h3>
                                <span class="apac-card-sub">OCI (FAEC) × Individual (MAC) (${isUnit ? 'R$/APAC' : 'Total R$'})</span>
                            </div>
                        </div>
                        <div class="apac-card-body">
                            <div class="apac-spline-wrap"><canvas id="apacChartCompPacotes" aria-label="Gráfico comparativo por pacote OCI"></canvas></div>
                        </div>
                    </article>
                </section>

                <!-- ROW 4: CLINICIANS (50%) + PACKAGES & INDIVIDUAL EXAMS MATRIX (50%) -->
                <section class="apac-bottom-split" aria-label="Corpo clínico e matriz detalhada">
                    <article class="apac-card">
                        <div class="apac-card-header">
                            <div>
                                <h3 class="apac-card-title"><i class="fas fa-user-md" aria-hidden="true" style="color:var(--apac-brand);"></i> Corpo Clínico Executante (${esc(comp.porEstabelecimento?.[0]?.cnes ? 'CNES ' + comp.porEstabelecimento[0].cnes : 'CNES')})</h3>
                                <span class="apac-card-sub">Clique em um profissional para filtrar a Consulta Nominal</span>
                            </div>
                            <span class="apac-badge apac-badge-info">${fmtNum(comp.porExecutante.length)} médico(s)</span>
                        </div>
                        <div class="apac-card-body">
                            <div class="apac-clinician-list">
                                ${comp.porExecutante.map((ex, idx) => {
                                    const barPct = Math.round((ex.totalOci / maxExecOci) * 100);
                                    const valDisplay = isUnit
                                        ? (ex.qtdApacs > 0 ? ex.diferencaLiquida / ex.qtdApacs : 0)
                                        : ex.diferencaLiquida;
                                    return `
                                        <div class="apac-clinician-row" tabindex="0" data-filter-exec="${esc(ex.cns)}" title="Filtrar APACs de ${esc(ex.nome)}">
                                            <span class="apac-avatar" data-idx="${idx % 4}">${esc(getInitials(ex.nome))}</span>
                                            <span class="apac-clinician-name">${esc(ex.nome)}</span>
                                            <span class="apac-clinician-apacs">${fmtNum(ex.qtdApacs)} APACs</span>
                                            <span class="apac-clinician-gain">+${fmtMoeda(valDisplay)}</span>
                                            <div class="apac-capsule-track" aria-hidden="true">
                                                <div class="apac-capsule-fill" style="width:${barPct}%;"></div>
                                            </div>
                                        </div>
                                    `;
                                }).join('')}
                            </div>
                        </div>
                    </article>

                    <article class="apac-card">
                        <div class="apac-card-header">
                            <div>
                                <h3 class="apac-card-title"><i class="fas fa-table" aria-hidden="true" style="color:#047857;"></i> Detalhamento por Pacote &amp; Exame Individual</h3>
                                <span class="apac-card-sub">Pacotes faturados vs itens avulsos SIGTAP</span>
                            </div>
                        </div>
                        <div class="apac-table-wrap">
                            <table class="apac-table">
                                <thead>
                                    <tr>
                                        <th>Código / Procedimento</th>
                                        <th class="num">Qtd / Unit.</th>
                                        <th class="num">Total</th>
                                        <th>Financiamento</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${comp.porPacoteOci.map(pk => `
                                        <tr>
                                            <td>
                                                <span class="apac-code-pill is-teal">${esc(pk.codigo)}</span>
                                                <span class="apac-cell-sub">${esc(pk.descricao.slice(0, 42))}${pk.descricao.length > 42 ? '…' : ''}</span>
                                            </td>
                                            <td class="num">
                                                <strong>${fmtNum(pk.qtdApacs)} APACs</strong>
                                                <span class="apac-cell-sub">${fmtMoeda(pk.unitOci)}/un</span>
                                            </td>
                                            <td class="num apac-td-ok">${fmtMoeda(pk.totalOci)}</td>
                                            <td><span class="apac-badge apac-badge-oci">${esc(pk.financiamentoLabel || 'FAEC')} · OCI</span></td>
                                        </tr>
                                    `).join('')}
                                    ${comp.porExameIndividual.map(ex => `
                                        <tr>
                                            <td>
                                                <span class="apac-code-pill">${esc(ex.codigo)}</span>
                                                <span class="apac-cell-sub">${esc(ex.descricao.slice(0, 42))}${ex.descricao.length > 42 ? '…' : ''}</span>
                                            </td>
                                            <td class="num">
                                                <strong>${fmtNum(ex.qtdExecutada)}×</strong>
                                                <span class="apac-cell-sub">${fmtMoeda(ex.valUnitarioAplicado)}/un</span>
                                            </td>
                                            <td class="num apac-td-info">${fmtMoeda(ex.totalSeIndividual)}</td>
                                            <td>
                                                <span class="apac-badge apac-badge-info">${esc(ex.financiamentoLabel || 'MAC')} · Individual</span>
                                                ${bpa.disponivel ? `<span class="apac-cell-sub">BPA: ${fmtNum(ex.bpaQtdAprovada)} (${fmtMoeda(ex.bpaValAprovado)})</span>` : ''}
                                            </td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </article>
                </section>

                <article class="apac-card">
                    <div class="apac-card-body">
                        <details ${hasOverrides ? 'open' : ''}>
                            <summary style="cursor:pointer;font-weight:700;font-size:0.86rem;color:var(--apac-brand);display:flex;align-items:center;gap:0.45rem;">
                                <i class="fas fa-sliders-h" aria-hidden="true"></i>
                                Simulador de Valores Unitários Individuais ("E se?")
                                ${hasOverrides ? '<span class="apac-badge apac-badge-info">Simulação ativa</span>' : ''}
                                ${!canManage() ? '<span class="apac-badge apac-badge-neutral">Somente leitura (ADM / Francileide editam)</span>' : ''}
                            </summary>
                            <div class="apac-sim-grid">
                                ${comp.porExameIndividual.map(ex => `
                                    <div class="apac-sim-item">
                                        <label for="sim_${esc(ex.codigoLimpo)}">${esc(ex.codigo)} — ${esc(ex.descricao.slice(0, 34))}${ex.descricao.length > 34 ? '…' : ''}</label>
                                        <span>SIGTAP oficial: ${fmtMoeda(ex.valUnitarioSigtap)} · Executados: ${fmtNum(ex.qtdExecutada)}</span>
                                        <input type="number" step="0.01" min="0" id="sim_${esc(ex.codigoLimpo)}" class="apac-input" data-sim-proc="${esc(ex.codigoLimpo)}" value="${Number(ex.valUnitarioAplicado).toFixed(2)}" ${canManage() ? '' : 'disabled'}>
                                    </div>
                                `).join('')}
                            </div>
                            ${canManage() ? `
                                <div style="margin-top:0.75rem;display:flex;gap:0.5rem;flex-wrap:wrap;">
                                    <button type="button" id="btnApacApplySim" class="apac-btn apac-btn-sm apac-btn-primary">
                                        <i class="fas fa-calculator" aria-hidden="true"></i> Recalcular Comparativo
                                    </button>
                                    <button type="button" id="btnApacResetSim" class="apac-btn apac-btn-sm" ${hasOverrides ? '' : 'disabled'}>
                                        <i class="fas fa-undo" aria-hidden="true"></i> Restaurar SIGTAP Oficial
                                    </button>
                                </div>
                            ` : ''}
                        </details>
                    </div>
                </article>
            </div>
        `;
    }

    function renderTabVisaoGeral(view) {
        const ag = view.agregacoes;
        return `
            <div class="apac-stack">
                <div class="apac-charts-grid">
                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-layer-group" aria-hidden="true"></i> APACs por Procedimento Principal</h3>
                            <span class="apac-card-sub">Quantidade por código / OCI</span>
                        </div>
                        <div class="apac-card-body">
                            <div class="apac-chart-box"><canvas id="apacChartProcs" aria-label="Gráfico de APACs por procedimento principal"></canvas></div>
                        </div>
                    </article>

                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-user-md" aria-hidden="true"></i> Produção por Executante (CNES)</h3>
                            <span class="apac-card-sub">Agrupado por CNS</span>
                        </div>
                        <div class="apac-card-body">
                            <div class="apac-chart-box"><canvas id="apacChartExec" aria-label="Gráfico de produção por profissional executante"></canvas></div>
                        </div>
                    </article>

                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-calendar-alt" aria-hidden="true"></i> Volume por Data de Alta</h3>
                            <span class="apac-card-sub">Distribuição diária na competência</span>
                        </div>
                        <div class="apac-card-body">
                            <div class="apac-chart-box"><canvas id="apacChartDataAlta" aria-label="Gráfico de volume diário por data de alta"></canvas></div>
                        </div>
                    </article>

                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-users" aria-hidden="true"></i> Distribuição por Faixa Etária</h3>
                            <span class="apac-card-sub">Idade calculada na data de alta</span>
                        </div>
                        <div class="apac-card-body">
                            <div class="apac-chart-box"><canvas id="apacChartFaixa" aria-label="Gráfico de distribuição por faixa etária"></canvas></div>
                        </div>
                    </article>
                </div>

                <div class="apac-charts-grid">
                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-shipping-fast" aria-hidden="true" style="color:var(--apac-brand);"></i> Resumo por Remessa</h3>
                            <span class="apac-badge apac-badge-info">${fmtNum(ag.porRemessa.length)} remessa(s) · Clique para filtrar</span>
                        </div>
                        <div class="apac-table-wrap">
                            <table class="apac-table">
                                <thead>
                                    <tr>
                                        <th>Remessa</th>
                                        <th>Data</th>
                                        <th>Procedimentos</th>
                                        <th class="num">APACs</th>
                                        <th class="num">Valor Aprovado</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${ag.porRemessa.map(r => `
                                        <tr class="apac-row-clickable" tabindex="0" data-filter-remessa="${esc(r.remessa)}" title="Filtrar APACs da remessa ${esc(r.remessa)}">
                                            <td><span class="apac-code-pill">${esc(r.remessa)}</span></td>
                                            <td class="apac-tabular">${esc(r.data)}</td>
                                            <td><span class="apac-code-pill is-teal">${esc(r.procedimentosPrincipais.join(', '))}</span></td>
                                            <td class="num"><strong>${fmtNum(r.qtdApacs)}</strong></td>
                                            <td class="num apac-td-ok">${fmtMoeda(r.valAprovado)}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                                ${ag.porRemessa.length > 0 ? `
                                    <tfoot>
                                        <tr>
                                            <td colspan="3">TOTAL DAS REMESSAS</td>
                                            <td class="num">${fmtNum(ag.porRemessa.reduce((s, r) => s + r.qtdApacs, 0))}</td>
                                            <td class="num apac-td-ok">${fmtMoeda(ag.porRemessa.reduce((s, r) => s + r.valAprovado, 0))}</td>
                                        </tr>
                                    </tfoot>
                                ` : ''}
                            </table>
                        </div>
                    </article>

                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-list-ul" aria-hidden="true" style="color:#047857;"></i> Procedimentos Secundários (SQ &ge; 02)</h3>
                            <span class="apac-badge apac-badge-oci">Vinculados ao pacote OCI</span>
                        </div>
                        <div class="apac-table-wrap">
                            <table class="apac-table">
                                <thead>
                                    <tr>
                                        <th>Código</th>
                                        <th>Descrição SIGTAP</th>
                                        <th class="num">Qtd.</th>
                                        <th class="num">vl_sa SIGTAP</th>
                                        <th class="num">Faturado OCI</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${ag.porProcedimentoSecundario.length ? ag.porProcedimentoSecundario.map(p => `
                                        <tr>
                                            <td><span class="apac-code-pill">${esc(p.codigo)}</span></td>
                                            <td><strong style="color:#0F172A;">${esc(p.descricao)}</strong></td>
                                            <td class="num"><strong>${fmtNum(p.qtdAprovada)}</strong></td>
                                            <td class="num apac-td-info">${fmtMoeda(p.vlSaSigtap)}</td>
                                            <td class="num apac-td-muted">
                                                ${p.valAprovado > 0 ? fmtMoeda(p.valAprovado) : `<span class="apac-badge apac-badge-neutral">R$ 0,00 (Empacotado)</span>`}
                                            </td>
                                        </tr>
                                    `).join('') : '<tr><td colspan="5" class="apac-empty-row">Nenhum procedimento secundário neste lote.</td></tr>'}
                                </tbody>
                                ${ag.porProcedimentoSecundario.length > 0 ? `
                                    <tfoot>
                                        <tr>
                                            <td colspan="2">TOTAL DE ITENS SECUNDÁRIOS</td>
                                            <td class="num">${fmtNum(ag.porProcedimentoSecundario.reduce((s, p) => s + p.qtdAprovada, 0))}</td>
                                            <td class="num apac-td-info">${fmtMoeda(ag.porProcedimentoSecundario.reduce((s, p) => s + (p.qtdAprovada * p.vlSaSigtap), 0))}</td>
                                            <td class="num">${fmtMoeda(ag.porProcedimentoSecundario.reduce((s, p) => s + p.valAprovado, 0))}</td>
                                        </tr>
                                    </tfoot>
                                ` : ''}
                            </table>
                        </div>
                    </article>
                </div>
            </div>
        `;
    }

    function renderTabConsulta(view, filtered) {
        const f = state.filters;
        const ag = view.agregacoes;
        const total = filtered.length;
        const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
        if (state.page > totalPages) state.page = totalPages;
        if (state.page < 1) state.page = 1;
        const startIdx = (state.page - 1) * PAGE_SIZE;
        const slice = filtered.slice(startIdx, startIdx + PAGE_SIZE);

        const chips = buildActiveChips(view);
        const presets = [
            { id: 'all', label: 'Todas', icon: 'fa-list' },
            { id: 'alertas', label: 'Com Alertas', icon: 'fa-exclamation-triangle' },
            { id: 'oci', label: 'OCI / FAEC', icon: 'fa-layer-group' },
            { id: 'continuacao', label: 'Continuação pág.', icon: 'fa-file-alt' },
            { id: 'intermun', label: 'Outro Município', icon: 'fa-map-marker-alt' },
            { id: 'glosadas', label: 'Glosadas', icon: 'fa-ban' }
        ];

        const alertaOptions = (view.auditoria.achados || []).filter(a => a.totalAfetadas > 0);

        return `
            <div class="apac-stack">
                <section class="apac-toolbar" aria-label="Busca e filtros da consulta nominal">
                    <div class="apac-search-row">
                        <div class="apac-search-wrap">
                            <i class="fas fa-search apac-search-icon" aria-hidden="true"></i>
                            <label for="apacSearchInput" class="apac-sr-only">Pesquisar em todos os campos da APAC</label>
                            <input
                                type="search"
                                id="apacSearchInput"
                                class="apac-search-input"
                                value="${esc(f.query)}"
                                placeholder="Pesquise por nome, CPF/CNS, mãe, endereço, bairro, nº APAC, médico, procedimento, remessa..."
                                autocomplete="off"
                            >
                            ${f.query ? `<button type="button" id="btnApacClearSearch" class="apac-search-clear" aria-label="Limpar busca"><i class="fas fa-times" aria-hidden="true"></i></button>` : ''}
                            <span class="apac-search-kbd" aria-hidden="true">/</span>
                        </div>
                        <div class="apac-hit-counter" aria-live="polite">
                            <strong>${fmtNum(total)}</strong> de ${fmtNum(view.apacs.length)} APAC(s)
                        </div>
                        <button type="button" id="btnApacResetFilters" class="apac-btn apac-btn-sm">
                            <i class="fas fa-undo" aria-hidden="true"></i> Limpar filtros
                        </button>
                    </div>

                    <div class="apac-presets" role="group" aria-label="Atalhos rápidos de filtro">
                        ${presets.map(p => `
                            <button type="button" class="apac-preset-btn ${state.preset === p.id ? 'is-active' : ''}" data-preset="${p.id}">
                                <i class="fas ${p.icon}" aria-hidden="true"></i> ${esc(p.label)}
                            </button>
                        `).join('')}
                    </div>

                    <div class="apac-filters-grid">
                        <div class="apac-filter-field">
                            <label for="apacFEstab">Estabelecimento (CNES)</label>
                            <select id="apacFEstab" class="apac-select" data-filter="estabExec">
                                <option value="all">Todos</option>
                                ${ag.porEstabelecimento.map(e => `<option value="${esc(e.cnes)}" ${f.estabExec === e.cnes ? 'selected' : ''}>${esc(e.cnes)} - ${esc(e.nome)} (${e.qtdApacs})</option>`).join('')}
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFTipo">Modalidade</label>
                            <select id="apacFTipo" class="apac-select" data-filter="tipoOci">
                                <option value="all" ${f.tipoOci === 'all' ? 'selected' : ''}>Todas</option>
                                <option value="oci" ${f.tipoOci === 'oci' ? 'selected' : ''}>OCI (Grupo 09)</option>
                                <option value="convencional" ${f.tipoOci === 'convencional' ? 'selected' : ''}>APAC Convencional</option>
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFProc">Procedimento Principal</label>
                            <select id="apacFProc" class="apac-select" data-filter="procPrincipal">
                                <option value="all">Todos</option>
                                ${ag.porProcedimentoPrincipal.map(p => `<option value="${esc(p.codigoLimpo)}" ${f.procPrincipal === p.codigoLimpo ? 'selected' : ''}>${esc(p.codigo)} (${p.qtdApacs})</option>`).join('')}
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFExec">Profissional Executante</label>
                            <select id="apacFExec" class="apac-select" data-filter="executanteCns">
                                <option value="all">Todos</option>
                                ${ag.porExecutante.map(e => `<option value="${esc(e.cns)}" ${f.executanteCns === e.cns ? 'selected' : ''}>${esc(e.nome || e.cns)} (${e.qtdApacs})</option>`).join('')}
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFRemessa">Remessa</label>
                            <select id="apacFRemessa" class="apac-select" data-filter="remessa">
                                <option value="all">Todas</option>
                                ${ag.porRemessa.map(r => `<option value="${esc(r.remessa)}" ${f.remessa === r.remessa ? 'selected' : ''}>Rms ${esc(r.remessa)} (${r.data})</option>`).join('')}
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFSexo">Sexo</label>
                            <select id="apacFSexo" class="apac-select" data-filter="sexo">
                                <option value="all" ${f.sexo === 'all' ? 'selected' : ''}>Todos</option>
                                <option value="F" ${f.sexo === 'F' ? 'selected' : ''}>Feminino (F)</option>
                                <option value="M" ${f.sexo === 'M' ? 'selected' : ''}>Masculino (M)</option>
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFMun">Município do Paciente</label>
                            <select id="apacFMun" class="apac-select" data-filter="municipioPaciente">
                                <option value="all">Todos</option>
                                ${ag.porMunicipioPaciente.map(m => `<option value="${esc(m.codigo)}" ${f.municipioPaciente === m.codigo ? 'selected' : ''}>${esc(m.codigo)} - ${esc(m.nome)} (${m.qtdApacs})</option>`).join('')}
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFSit">Situação</label>
                            <select id="apacFSit" class="apac-select" data-filter="situacao">
                                <option value="all" ${f.situacao === 'all' ? 'selected' : ''}>Todas</option>
                                <option value="aprovado" ${f.situacao === 'aprovado' ? 'selected' : ''}>Aprovado Totalmente</option>
                                <option value="glosado" ${f.situacao === 'glosado' ? 'selected' : ''}>Com Glosa / Rejeição</option>
                            </select>
                        </div>

                        <div class="apac-filter-field">
                            <label for="apacFAlerta">Alerta de Auditoria</label>
                            <select id="apacFAlerta" class="apac-select" data-filter="alertaCodigo">
                                <option value="all">Todos</option>
                                ${alertaOptions.map(a => `<option value="${esc(a.codigo)}" ${f.alertaCodigo === a.codigo ? 'selected' : ''}>[${esc(a.severidade)}] ${esc(a.titulo)} (${a.totalAfetadas})</option>`).join('')}
                            </select>
                        </div>
                    </div>

                    ${chips.length > 0 ? `
                        <div class="apac-active-chips" aria-label="Filtros ativos">
                            <span style="font-size:0.72rem;font-weight:700;color:var(--apac-fg-muted);">Filtros ativos:</span>
                            ${chips.map(c => `
                                <span class="apac-chip">
                                    ${esc(c.label)}
                                    <button type="button" data-remove-chip="${esc(c.key)}" aria-label="Remover filtro ${esc(c.label)}">
                                        <i class="fas fa-times" aria-hidden="true"></i>
                                    </button>
                                </span>
                            `).join('')}
                        </div>
                    ` : ''}
                </section>

                <article class="apac-card">
                    <div class="apac-table-wrap">
                        <table class="apac-table">
                            <thead>
                                <tr>
                                    <th>Nº APAC</th>
                                    <th>Paciente / Documento</th>
                                    <th>Município / Bairro</th>
                                    <th>Procedimento Principal</th>
                                    <th>Executante (CNES)</th>
                                    <th>Remessa / Alta</th>
                                    <th class="num">SQ</th>
                                    <th class="num">Valor Apvd.</th>
                                    <th>Status &amp; Alertas</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${slice.length ? slice.map(a => {
                                    const critAlert = (a.alertas || []).find(al => al.severidade === 'CRITICA')
                                        || (a.alertas || []).find(al => al.severidade === 'ALTA')
                                        || (a.alertas || []).find(al => al.severidade === 'MEDIA')
                                        || (a.alertas || [])[0];
                                    return `
                                        <tr class="apac-row-clickable" tabindex="0" data-open-apac="${esc(a.numeroApac)}" aria-label="Abrir ficha completa da APAC ${esc(a.numeroApac)} de ${esc(a.paciente.nome)}">
                                            <td>
                                                <span class="apac-cell-main apac-mono">${esc(a.numeroApac)}</span>
                                                <div class="apac-cell-badges">
                                                    ${a.isOci ? `<span class="apac-badge apac-badge-oci">OCI ${esc(a.ociSigla)}</span>` : `<span class="apac-badge apac-badge-neutral">APAC</span>`}
                                                    ${a.teveContinuacao ? `<span class="apac-badge apac-badge-neutral" title="Quebra de página reconciliada">CONT.</span>` : ''}
                                                </div>
                                            </td>
                                            <td>
                                                <span class="apac-cell-main">${esc(a.paciente.nome)}</span>
                                                <span class="apac-cell-sub apac-mono">
                                                    ${esc(a.paciente.tipoDocumento)}: ${esc(fmtCpfCns(a.paciente.documento, a.paciente.tipoDocumento))}
                                                    · ${esc(a.paciente.sexo || '?')} · ${a.paciente.idade !== null ? a.paciente.idade + 'a' : '—'}
                                                </span>
                                                <span class="apac-cell-sub" title="Nome da mãe">Mãe: ${esc(a.paciente.mae || '—')}</span>
                                            </td>
                                            <td>
                                                <span class="apac-cell-main">${esc(a.paciente.municipioNome || '—')}</span>
                                                <span class="apac-cell-sub">${esc(a.paciente.bairro || '—')}</span>
                                            </td>
                                            <td>
                                                <span class="apac-cell-main apac-mono">${esc(a.procPrincipalCodigo)}</span>
                                                <span class="apac-cell-sub" title="${esc(a.procPrincipalDescricaoSigtap)}">${esc((a.procPrincipalDescricaoSigtap || a.procPrincipalResumo).slice(0, 44))}${(a.procPrincipalDescricaoSigtap || '').length > 44 ? '…' : ''}</span>
                                            </td>
                                            <td>
                                                <span class="apac-cell-main">${esc(a.profissionais.executanteNome || 'Não resolvido')}</span>
                                                <span class="apac-cell-sub apac-mono">${esc(a.profissionais.executanteCns)}</span>
                                            </td>
                                            <td>
                                                <span class="apac-cell-main apac-tabular">Rms ${esc(a.remessaNumero || '—')}</span>
                                                <span class="apac-cell-sub apac-tabular">Alta: ${esc(a.dataAlta || '—')}</span>
                                            </td>
                                            <td class="num">${a.procedimentos.length}</td>
                                            <td class="num">
                                                <strong>${fmtMoeda(a.totalAprovadoVal)}</strong>
                                                ${a.totalGlosadoVal > 0 ? `<span class="apac-cell-sub" style="color:var(--apac-critica-fg);">-${fmtMoeda(a.totalGlosadoVal)}</span>` : ''}
                                            </td>
                                            <td>
                                                <div class="apac-cell-badges">
                                                    ${a.situacaoGeral === 'APROVADO TOTALMENTE'
                                                        ? `<span class="apac-badge apac-badge-ok"><i class="fas fa-check" aria-hidden="true"></i> Aprov.</span>`
                                                        : `<span class="apac-badge apac-badge-alta"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i> ${esc(a.situacaoGeral)}</span>`}
                                                    ${critAlert ? (() => {
                                                        const sm = sevMeta(critAlert.severidade);
                                                        return `<span class="apac-badge ${sm.cls}" title="${esc(critAlert.titulo)}"><i class="fas ${sm.icon}" aria-hidden="true"></i> ${a.alertas.length}</span>`;
                                                    })() : ''}
                                                </div>
                                            </td>
                                        </tr>
                                    `;
                                }).join('') : `
                                    <tr>
                                        <td colspan="9" class="apac-empty-row">
                                            <i class="fas fa-search" aria-hidden="true"></i> Nenhuma APAC encontrada com os filtros atuais.
                                        </td>
                                    </tr>
                                `}
                            </tbody>
                        </table>
                    </div>

                    <footer class="apac-pagination">
                        <span>Exibindo <strong>${total ? fmtNum(startIdx + 1) : 0}–${fmtNum(Math.min(startIdx + PAGE_SIZE, total))}</strong> de <strong>${fmtNum(total)}</strong></span>
                        <div class="apac-pagination-btns">
                            <button type="button" class="apac-btn apac-btn-sm" data-page="1" ${state.page <= 1 ? 'disabled' : ''} aria-label="Primeira página"><i class="fas fa-angle-double-left" aria-hidden="true"></i></button>
                            <button type="button" class="apac-btn apac-btn-sm" data-page="${state.page - 1}" ${state.page <= 1 ? 'disabled' : ''} aria-label="Página anterior"><i class="fas fa-angle-left" aria-hidden="true"></i></button>
                            <span style="padding:0 0.5rem;font-weight:700;">${state.page} / ${totalPages}</span>
                            <button type="button" class="apac-btn apac-btn-sm" data-page="${state.page + 1}" ${state.page >= totalPages ? 'disabled' : ''} aria-label="Próxima página"><i class="fas fa-angle-right" aria-hidden="true"></i></button>
                            <button type="button" class="apac-btn apac-btn-sm" data-page="${totalPages}" ${state.page >= totalPages ? 'disabled' : ''} aria-label="Última página"><i class="fas fa-angle-double-right" aria-hidden="true"></i></button>
                        </div>
                    </footer>
                </article>
            </div>
        `;
    }

    function buildActiveChips(view) {
        const f = state.filters;
        const chips = [];
        if (state.preset !== 'all') chips.push({ key: 'preset', label: `Atalho: ${state.preset}` });
        if (f.query) chips.push({ key: 'query', label: `Busca: "${f.query}"` });
        if (f.estabExec !== 'all') chips.push({ key: 'estabExec', label: `CNES: ${f.estabExec}` });
        if (f.tipoOci !== 'all') chips.push({ key: 'tipoOci', label: `Tipo: ${f.tipoOci.toUpperCase()}` });
        if (f.procPrincipal !== 'all') chips.push({ key: 'procPrincipal', label: `Proc.: ${f.procPrincipal}` });
        if (f.executanteCns !== 'all') {
            const ex = view.agregacoes.porExecutante.find(e => e.cns === f.executanteCns);
            chips.push({ key: 'executanteCns', label: `Executante: ${ex?.nome || f.executanteCns}` });
        }
        if (f.remessa !== 'all') chips.push({ key: 'remessa', label: `Remessa: ${f.remessa}` });
        if (f.sexo !== 'all') chips.push({ key: 'sexo', label: `Sexo: ${f.sexo}` });
        if (f.municipioPaciente !== 'all') chips.push({ key: 'municipioPaciente', label: `Município IBGE: ${f.municipioPaciente}` });
        if (f.situacao !== 'all') chips.push({ key: 'situacao', label: `Situação: ${f.situacao}` });
        if (f.alertaCodigo !== 'all') chips.push({ key: 'alertaCodigo', label: `Alerta: ${f.alertaCodigo}` });
        return chips;
    }

    function renderTabProfissionais(view) {
        const ag = view.agregacoes;
        const cnesOk = Boolean(view.meta?.cnesBaseDisponivel);

        return `
            <div class="apac-stack">
                <article class="apac-card">
                    <div class="apac-card-header">
                        <h3 class="apac-card-title"><i class="fas fa-user-md" aria-hidden="true"></i> Profissionais Executantes (CNS × CNES)</h3>
                        <span class="apac-badge ${cnesOk ? 'apac-badge-ok' : 'apac-badge-info'}">
                            <i class="fas ${cnesOk ? 'fa-check-circle' : 'fa-info-circle'}" aria-hidden="true"></i>
                            ${cnesOk ? 'Base CNES conectada' : 'Base CNES pendente'}
                        </span>
                    </div>
                    <div class="apac-table-wrap">
                        <table class="apac-table">
                            <thead>
                                <tr>
                                    <th>Profissional (CNES)</th>
                                    <th>CNS</th>
                                    <th>Vínculo Unidade</th>
                                    <th>CBO Faturado</th>
                                    <th>CBOs CNES</th>
                                    <th class="num">APACs</th>
                                    <th class="num">Valor Aprovado</th>
                                    <th>Ação</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${ag.porExecutante.map(e => `
                                    <tr>
                                        <td><span class="apac-cell-main">${esc(e.nome || 'Não encontrado no CNES')}</span></td>
                                        <td class="apac-mono">${esc(e.cns || '—')}</td>
                                        <td>
                                            ${e.vinculadoUnidade === true
                                                ? `<span class="apac-badge apac-badge-ok"><i class="fas fa-check" aria-hidden="true"></i> Vinculado</span>`
                                                : (e.vinculadoUnidade === false
                                                    ? `<span class="apac-badge apac-badge-critica"><i class="fas fa-times" aria-hidden="true"></i> Sem vínculo</span>`
                                                    : `<span class="apac-badge apac-badge-neutral">Pendente</span>`)}
                                        </td>
                                        <td class="apac-mono">${esc(e.cbosFaturados.join(', ') || '—')}</td>
                                        <td class="apac-mono">${esc(e.cbosCnes.join(', ') || '—')}</td>
                                        <td class="num">${fmtNum(e.qtdApacs)}</td>
                                        <td class="num">${fmtMoeda(e.valAprovado)}</td>
                                        <td>
                                            <button type="button" class="apac-btn apac-btn-sm" data-filter-exec="${esc(e.cns)}">
                                                <i class="fas fa-filter" aria-hidden="true"></i> Ver APACs
                                            </button>
                                        </td>
                                    </tr>
                                `).join('')}
                            </tbody>
                        </table>
                    </div>
                </article>

                <div class="apac-charts-grid">
                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-user-check" aria-hidden="true"></i> Autorizadores</h3>
                            <span class="apac-card-sub">Agrupados por CNS com detecção de grafias</span>
                        </div>
                        <div class="apac-table-wrap">
                            <table class="apac-table">
                                <thead>
                                    <tr>
                                        <th>Nome Canônico / Variações</th>
                                        <th>CNS / Órgão</th>
                                        <th class="num">APACs</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${ag.porAutorizador.map(au => `
                                        <tr>
                                            <td class="apac-variants">
                                                <span class="apac-cell-main">${esc(au.nomeCanonico || '—')}</span>
                                                ${au.grafias.length > 1 ? `
                                                    <span class="apac-badge apac-badge-media" style="margin-top:0.25rem;">
                                                        <i class="fas fa-spell-check" aria-hidden="true"></i> ${au.grafias.length} grafias distintas
                                                    </span>
                                                    <details style="margin-top:0.25rem;">
                                                        <summary>Ver variações digitadas</summary>
                                                        <ul>
                                                            ${au.grafias.map(g => `<li><span>${esc(g.nome)}</span><strong class="apac-tabular">${fmtNum(g.qtd)}</strong></li>`).join('')}
                                                        </ul>
                                                    </details>
                                                ` : ''}
                                            </td>
                                            <td>
                                                <span class="apac-mono">${esc(au.cns || '—')}</span>
                                                <span class="apac-cell-sub apac-mono">${esc(au.orgaoEmissor || '')}</span>
                                            </td>
                                            <td class="num">${fmtNum(au.qtdApacs)}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </article>

                    <article class="apac-card">
                        <div class="apac-card-header">
                            <h3 class="apac-card-title"><i class="fas fa-notes-medical" aria-hidden="true"></i> Médicos Solicitantes</h3>
                            <span class="apac-card-sub">Agrupados por CNS</span>
                        </div>
                        <div class="apac-table-wrap">
                            <table class="apac-table">
                                <thead>
                                    <tr>
                                        <th>Nome Canônico / Variações</th>
                                        <th>CNS</th>
                                        <th class="num">APACs</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${ag.porSolicitante.map(s => `
                                        <tr>
                                            <td class="apac-variants">
                                                <span class="apac-cell-main">${esc(s.nomeCanonico || '—')}</span>
                                                ${s.grafias.length > 1 ? `
                                                    <details style="margin-top:0.2rem;">
                                                        <summary>${s.grafias.length} grafias</summary>
                                                        <ul>
                                                            ${s.grafias.map(g => `<li><span>${esc(g.nome)}</span><strong>${fmtNum(g.qtd)}</strong></li>`).join('')}
                                                        </ul>
                                                    </details>
                                                ` : ''}
                                            </td>
                                            <td class="apac-mono">${esc(s.cns || '—')}</td>
                                            <td class="num">${fmtNum(s.qtdApacs)}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                            </table>
                        </div>
                    </article>
                </div>
            </div>
        `;
    }

    function renderTabAuditoria(view) {
        const aud = view.auditoria;
        const sc = aud.resumoPorSeveridade || { CRITICA: 0, ALTA: 0, MEDIA: 0, INFO: 0 };

        return `
            <div class="apac-stack">
                <section class="apac-audit-summary" aria-label="Resumo de achados por severidade">
                    <div class="apac-audit-stat">
                        <div>
                            <span class="apac-badge apac-badge-critica"><i class="fas fa-times-circle" aria-hidden="true"></i> CRÍTICA</span>
                            <div style="font-size:0.74rem;color:var(--apac-fg-muted);margin-top:0.25rem;">Bloqueio / vínculo</div>
                        </div>
                        <span class="apac-audit-stat-val" style="color:var(--apac-critica-fg);">${fmtNum(sc.CRITICA)}</span>
                    </div>
                    <div class="apac-audit-stat">
                        <div>
                            <span class="apac-badge apac-badge-alta"><i class="fas fa-exclamation-triangle" aria-hidden="true"></i> ALTA</span>
                            <div style="font-size:0.74rem;color:var(--apac-fg-muted);margin-top:0.25rem;">Risco de glosa / regra</div>
                        </div>
                        <span class="apac-audit-stat-val" style="color:var(--apac-alta-fg);">${fmtNum(sc.ALTA)}</span>
                    </div>
                    <div class="apac-audit-stat">
                        <div>
                            <span class="apac-badge apac-badge-media"><i class="fas fa-exclamation-circle" aria-hidden="true"></i> MÉDIA</span>
                            <div style="font-size:0.74rem;color:var(--apac-fg-muted);margin-top:0.25rem;">Qualidade / revisão</div>
                        </div>
                        <span class="apac-audit-stat-val" style="color:var(--apac-media-fg);">${fmtNum(sc.MEDIA)}</span>
                    </div>
                    <div class="apac-audit-stat">
                        <div>
                            <span class="apac-badge apac-badge-info"><i class="fas fa-info-circle" aria-hidden="true"></i> INFO</span>
                            <div style="font-size:0.74rem;color:var(--apac-fg-muted);margin-top:0.25rem;">Contexto técnico</div>
                        </div>
                        <span class="apac-audit-stat-val" style="color:var(--apac-info-fg);">${fmtNum(sc.INFO)}</span>
                    </div>
                </section>

                <div class="apac-audit-list">
                    ${aud.achados.length ? aud.achados.map(a => {
                        const sm = sevMeta(a.severidade);
                        return `
                            <article class="apac-audit-card" data-sev="${esc(a.severidade)}">
                                <div class="apac-audit-head">
                                    <div>
                                        <div style="display:flex;flex-wrap:wrap;gap:0.35rem;align-items:center;">
                                            <span class="apac-badge ${sm.cls}"><i class="fas ${sm.icon}" aria-hidden="true"></i> ${sm.label}</span>
                                            <span class="apac-badge apac-badge-neutral">${esc(a.categoria)}</span>
                                            <span class="apac-mono" style="font-size:0.7rem;color:var(--apac-fg-muted);">${esc(a.codigo)}</span>
                                        </div>
                                        <h3 class="apac-audit-title">${esc(a.titulo)}</h3>
                                    </div>
                                    ${a.totalAfetadas > 0 ? `
                                        <div style="text-align:right;">
                                            <strong class="apac-tabular" style="font-size:1.05rem;color:var(--apac-fg-primary);">${fmtNum(a.totalAfetadas)} APAC(s)</strong>
                                            ${a.valorImpactado > 0 ? `<div class="apac-tabular" style="font-size:0.75rem;color:var(--apac-fg-muted);">${fmtMoeda(a.valorImpactado)}</div>` : ''}
                                        </div>
                                    ` : ''}
                                </div>
                                <p class="apac-audit-desc">${esc(a.descricao)}</p>
                                <p class="apac-audit-action"><strong><i class="fas fa-tools" aria-hidden="true"></i> Ação recomendada:</strong> ${esc(a.acaoCorretiva)}</p>
                                ${a.totalAfetadas > 0 ? `
                                    <div class="apac-audit-foot">
                                        <span class="apac-mono" style="font-size:0.73rem;color:var(--apac-fg-muted);">
                                            Exemplos: ${esc(a.apacNumeros.slice(0, 4).join(', '))}${a.apacNumeros.length > 4 ? ` (+${a.apacNumeros.length - 4})` : ''}
                                        </span>
                                        <button type="button" class="apac-btn apac-btn-sm apac-btn-primary" data-audit-jump="${esc(a.codigo)}">
                                            <i class="fas fa-search" aria-hidden="true"></i> Ver APACs afetadas
                                        </button>
                                    </div>
                                ` : ''}
                            </article>
                        `;
                    }).join('') : `
                        <div class="apac-card"><div class="apac-card-body apac-empty-row"><i class="fas fa-check-circle" aria-hidden="true"></i> Nenhum achado de auditoria registrado neste lote.</div></div>
                    `}
                </div>
            </div>
        `;
    }

    function renderTabLotes() {
        const allowManage = canManage();
        const catalog = getMergedCatalog();

        const renderSyncBadge = (entry) => {
            switch (entry.syncStatus) {
                case 'synced':
                    return `<span class="apac-badge apac-badge-ok"><i class="fas fa-cloud" aria-hidden="true"></i> Nuvem + Local</span>`;
                case 'outdated_local':
                    return `<span class="apac-badge apac-badge-alta"><i class="fas fa-sync-alt" aria-hidden="true"></i> Atualização Nuvem</span>`;
                case 'cloud_only':
                    return `<span class="apac-badge apac-badge-info"><i class="fas fa-cloud-download-alt" aria-hidden="true"></i> Apenas Nuvem</span>`;
                default:
                    return `<span class="apac-badge apac-badge-neutral"><i class="fas fa-laptop" aria-hidden="true"></i> Somente Local</span>`;
            }
        };

        return `
            <div class="apac-stack">
                ${renderCloudStatusBanner()}

                <article class="apac-card">
                    <div class="apac-card-header">
                        <h3 class="apac-card-title"><i class="fas fa-folder-open" aria-hidden="true"></i> Controle de Arquivos Importados (Supabase + Cache Local)</h3>
                        <span class="apac-card-sub">
                            ${allowManage
                                ? 'ADM e Francileide: baixar .OUT original, rebaixar/reprocessar, enviar p/ nuvem e excluir'
                                : 'Visualização liberada · Download e exclusão restritos a ADM e Francileide'}
                        </span>
                    </div>
                    <div class="apac-table-wrap">
                        <table class="apac-table">
                            <thead>
                                <tr>
                                    <th>Arquivo &amp; Tamanho</th>
                                    <th>Status Nuvem</th>
                                    <th>Estabelecimento (CNES)</th>
                                    <th>Competência</th>
                                    <th>Enviado por</th>
                                    <th class="num">APACs</th>
                                    <th class="num">Valor Aprovado</th>
                                    <th>Ações de Controle</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${catalog.length ? catalog.map(entry => {
                                    const ests = Array.isArray(entry.estabelecimentos) ? entry.estabelecimentos : [];
                                    const estText = ests.map(e => `${e.cnes} - ${e.nome}`).join(' | ') || entry.cnesPrincipal || '—';
                                    const isActive = Boolean(entry.localLoteId && state.activeLoteId === entry.localLoteId);
                                    const isBusy = state.pendingActionBusyKey === entry.key;

                                    return `
                                    <tr class="${isActive ? 'apac-row-selected' : ''}">
                                        <td>
                                            <span class="apac-cell-main">${esc(entry.nomeArquivo)}</span>
                                            <span class="apac-cell-sub apac-mono">
                                                ${esc(formatBytes(entry.tamanhoBytes))} · ${esc(entry.municipio || '—')}${entry.bdsia ? ` · ${esc(entry.bdsia)}` : ''}
                                            </span>
                                        </td>
                                        <td>
                                            ${renderSyncBadge(entry)}
                                            <span class="apac-cell-sub">
                                                ${entry.integridadeFalhas === 0 ? '100% íntegro' : `${entry.integridadeFalhas} div.`}
                                            </span>
                                        </td>
                                        <td>
                                            <span class="apac-cell-main">${esc(ests[0]?.nome || 'Estabelecimento CNES')}</span>
                                            <span class="apac-cell-sub apac-mono">${esc(estText)}</span>
                                        </td>
                                        <td class="apac-tabular">
                                            <strong>${esc(entry.competencia || '—')}</strong>
                                            ${isActive ? '<span class="apac-cell-sub" style="color:var(--apac-brand);font-weight:700;">Ativo no painel</span>' : ''}
                                        </td>
                                        <td>
                                            <span class="apac-cell-main">${esc(entry.importadoPorNome || '—')}</span>
                                            <span class="apac-cell-sub apac-tabular">${esc(formatDateTimePtBr(entry.atualizadoEm || entry.importadoEm))}</span>
                                        </td>
                                        <td class="num"><strong>${fmtNum(entry.totalApacs)}</strong></td>
                                        <td class="num apac-td-ok">${fmtMoeda(entry.valAprovado)}</td>
                                        <td>
                                            <div class="apac-file-actions">
                                                <button type="button" class="apac-btn apac-btn-sm ${isActive ? 'apac-btn-primary' : ''}" data-open-entry="${esc(entry.key)}" ${isBusy ? 'disabled' : ''} title="Abrir e visualizar painel deste arquivo">
                                                    <i class="fas ${isBusy ? 'fa-spinner fa-spin' : 'fa-eye'}" aria-hidden="true"></i>
                                                    ${entry.syncStatus === 'cloud_only' ? 'Carregar e Abrir' : 'Abrir'}
                                                </button>
                                                ${allowManage ? `
                                                    <button type="button" class="apac-btn apac-btn-sm" data-download-entry="${esc(entry.key)}" ${isBusy ? 'disabled' : ''} title="Baixar arquivo original (.OUT)">
                                                        <i class="fas fa-download" aria-hidden="true"></i> Baixar
                                                    </button>
                                                    ${entry.cloudId ? `
                                                        <button type="button" class="apac-btn apac-btn-sm" data-redownload-entry="${esc(entry.key)}" ${isBusy ? 'disabled' : ''} title="Rebaixar da nuvem Supabase e atualizar cache local">
                                                            <i class="fas fa-cloud-download-alt" aria-hidden="true"></i> Rebaixar
                                                        </button>
                                                    ` : `
                                                        <button type="button" class="apac-btn apac-btn-sm apac-btn-success" data-upload-entry="${esc(entry.key)}" ${isBusy ? 'disabled' : ''} title="${entry.canUploadToCloud ? 'Enviar este arquivo para o Supabase' : 'Reimportar arquivo para enviar ao Supabase'}">
                                                            <i class="fas fa-cloud-upload-alt" aria-hidden="true"></i> Enviar Nuvem
                                                        </button>
                                                    `}
                                                    <button type="button" class="apac-btn apac-btn-sm apac-btn-danger" data-delete-entry="${esc(entry.key)}" ${isBusy ? 'disabled' : ''} aria-label="Excluir arquivo ${esc(entry.nomeArquivo)}" title="Excluir arquivo">
                                                        <i class="fas fa-trash" aria-hidden="true"></i> Excluir
                                                    </button>
                                                ` : `
                                                    <span class="apac-badge apac-badge-neutral" title="Baixar e excluir são exclusivos para ADM e Francileide">
                                                        <i class="fas fa-lock" aria-hidden="true"></i> Somente leitura
                                                    </span>
                                                `}
                                            </div>
                                        </td>
                                    </tr>
                                `;
                                }).join('') : `
                                    <tr><td colspan="8" class="apac-empty-row">Nenhum arquivo APAC/OCI encontrado localmente ou no Supabase.</td></tr>
                                `}
                            </tbody>
                        </table>
                    </div>
                </article>
            </div>
        `;
    }

    function renderCharts(view) {
        if (typeof window.Chart !== 'function') return;
        const ag = view.agregacoes;

        const baseOpts = {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: { display: false },
                tooltip: {
                    backgroundColor: '#0F172A',
                    padding: 10,
                    titleFont: { family: 'Inter, sans-serif', size: 12, weight: '700' },
                    bodyFont: { family: 'Inter, sans-serif', size: 12 }
                }
            },
            scales: {
                x: { grid: { color: '#E2E8F0' }, ticks: { color: '#475569', font: { size: 11 } } },
                y: { grid: { display: false }, ticks: { color: '#334155', font: { size: 11 } } }
            }
        };

        const cProcs = document.getElementById('apacChartProcs');
        if (cProcs && ag.porProcedimentoPrincipal.length) {
            state.charts.procs = new window.Chart(cProcs, {
                type: 'bar',
                data: {
                    labels: ag.porProcedimentoPrincipal.slice(0, 8).map(p => `${p.codigo}${p.ociSigla ? ` (${p.ociSigla})` : ''}`),
                    datasets: [{
                        label: 'APACs',
                        data: ag.porProcedimentoPrincipal.slice(0, 8).map(p => p.qtdApacs),
                        backgroundColor: CHART_PALETTE,
                        borderRadius: 5
                    }]
                },
                options: { ...baseOpts, indexAxis: 'y' }
            });
        }

        const cExec = document.getElementById('apacChartExec');
        if (cExec && ag.porExecutante.length) {
            state.charts.exec = new window.Chart(cExec, {
                type: 'bar',
                data: {
                    labels: ag.porExecutante.slice(0, 8).map(e => {
                        const nm = e.nome || e.cns;
                        return nm.length > 26 ? nm.slice(0, 26) + '…' : nm;
                    }),
                    datasets: [{
                        label: 'APACs',
                        data: ag.porExecutante.slice(0, 8).map(e => e.qtdApacs),
                        backgroundColor: '#00796B',
                        borderRadius: 5
                    }]
                },
                options: { ...baseOpts, indexAxis: 'y' }
            });
        }

        const cData = document.getElementById('apacChartDataAlta');
        if (cData && ag.porDataAlta.length) {
            state.charts.data = new window.Chart(cData, {
                type: 'bar',
                data: {
                    labels: ag.porDataAlta.map(d => d.data.length === 10 ? d.data.slice(0, 5) : d.data),
                    datasets: [{
                        label: 'APACs por dia',
                        data: ag.porDataAlta.map(d => d.qtdApacs),
                        backgroundColor: '#1565C0',
                        borderRadius: 4
                    }]
                },
                options: {
                    ...baseOpts,
                    scales: {
                        x: { grid: { display: false }, ticks: { color: '#475569', font: { size: 10 }, maxRotation: 45 } },
                        y: { beginAtZero: true, grid: { color: '#E2E8F0' }, ticks: { color: '#475569', font: { size: 11 } } }
                    }
                }
            });
        }

        const cFaixa = document.getElementById('apacChartFaixa');
        if (cFaixa && ag.porFaixaEtaria.length) {
            const nonZero = ag.porFaixaEtaria.filter(f => f.qtdApacs > 0);
            state.charts.faixa = new window.Chart(cFaixa, {
                type: 'bar',
                data: {
                    labels: nonZero.map(f => f.faixa),
                    datasets: [{
                        label: 'Pacientes',
                        data: nonZero.map(f => f.qtdApacs),
                        backgroundColor: '#283593',
                        borderRadius: 5
                    }]
                },
                options: {
                    ...baseOpts,
                    scales: {
                        x: { grid: { display: false }, ticks: { color: '#334155', font: { size: 11 } } },
                        y: { beginAtZero: true, grid: { color: '#E2E8F0' }, ticks: { color: '#475569', font: { size: 11 } } }
                    }
                }
            });
        }
    }

    function renderComparisonCharts(comp) {
        if (!comp || typeof window.Chart !== 'function') return;
        const isUnit = state.compMode === 'unitario';

        const moneyFmt = (v) => fmtMoeda(v);
        const commonOpts = {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
                legend: {
                    display: true,
                    position: 'top',
                    labels: { usePointStyle: true, boxWidth: 10, font: { family: 'Inter, sans-serif', size: 11, weight: '600' }, color: '#334155' }
                },
                tooltip: {
                    backgroundColor: '#0F172A',
                    padding: 10,
                    callbacks: {
                        label: (ctx) => `${ctx.dataset.label}: ${moneyFmt(ctx.parsed.y ?? ctx.parsed.x ?? 0)}`
                    }
                }
            },
            scales: {
                x: { grid: { color: '#E2E8F0' }, ticks: { color: '#475569', font: { size: 11 } } },
                y: {
                    beginAtZero: true,
                    grid: { color: '#E2E8F0' },
                    ticks: {
                        color: '#334155',
                        font: { size: 11 },
                        callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR')
                    }
                }
            }
        };

        // 1. Curva Comparativa de Faturamento Acumulado (Dual Spline Area)
        const cSpline = document.getElementById('apacChartCompSpline');
        if (cSpline && Array.isArray(comp.serieAcumuladaDiaria) && comp.serieAcumuladaDiaria.length) {
            const ctx2d = cSpline.getContext('2d');
            const gradOci = ctx2d.createLinearGradient(0, 0, 0, 290);
            gradOci.addColorStop(0, 'rgba(16, 185, 129, 0.28)');
            gradOci.addColorStop(1, 'rgba(16, 185, 129, 0.03)');

            const gradInd = ctx2d.createLinearGradient(0, 0, 0, 290);
            gradInd.addColorStop(0, 'rgba(21, 101, 192, 0.14)');
            gradInd.addColorStop(1, 'rgba(21, 101, 192, 0.01)');

            const serie = comp.serieAcumuladaDiaria;
            state.charts.compSpline = new window.Chart(cSpline, {
                type: 'line',
                data: {
                    labels: serie.map(d => d.labelCurta),
                    datasets: [
                        {
                            label: 'OCI PMAE (FAEC)',
                            data: serie.map(d => isUnit && d.qtdAcumulada > 0 ? Math.round((d.ociAcumulado / d.qtdAcumulada) * 100) / 100 : d.ociAcumulado),
                            borderColor: '#059669',
                            backgroundColor: gradOci,
                            borderWidth: 2.8,
                            tension: 0.36,
                            pointRadius: 2.5,
                            pointHoverRadius: 6,
                            pointBackgroundColor: '#059669',
                            fill: '+1'
                        },
                        {
                            label: 'Se Exames Individuais (SIGTAP/MAC)',
                            data: serie.map(d => isUnit && d.qtdAcumulada > 0 ? Math.round((d.indAcumulado / d.qtdAcumulada) * 100) / 100 : d.indAcumulado),
                            borderColor: '#1565C0',
                            backgroundColor: gradInd,
                            borderWidth: 2.4,
                            borderDash: [6, 5],
                            tension: 0.36,
                            pointRadius: 2,
                            pointHoverRadius: 5,
                            pointBackgroundColor: '#1565C0',
                            fill: 'origin'
                        }
                    ]
                },
                options: {
                    ...commonOpts,
                    interaction: { mode: 'index', intersect: false },
                    plugins: {
                        ...commonOpts.plugins,
                        tooltip: {
                            backgroundColor: '#0F172A',
                            padding: 12,
                            callbacks: {
                                title: (items) => {
                                    const idx = items[0]?.dataIndex ?? 0;
                                    const pt = serie[idx];
                                    return pt ? `Até ${pt.data} (${fmtNum(pt.qtdAcumulada)} APACs acum.)` : '';
                                },
                                label: (ctx) => `${ctx.dataset.label}: ${moneyFmt(ctx.parsed.y ?? 0)}`,
                                afterBody: (items) => {
                                    const idx = items[0]?.dataIndex ?? 0;
                                    const pt = serie[idx];
                                    if (!pt) return [];
                                    return [`Ganho acumulado: +${moneyFmt(pt.ganhoAcumulado)}`];
                                }
                            }
                        }
                    },
                    scales: {
                        x: { grid: { display: false }, ticks: { color: '#475569', font: { size: 10 }, maxTicksLimit: 10 } },
                        y: {
                            beginAtZero: true,
                            grid: { color: '#E2E8F0' },
                            ticks: {
                                color: '#334155',
                                font: { size: 11 },
                                callback: (v) => 'R$ ' + Number(v).toLocaleString('pt-BR')
                            }
                        }
                    }
                }
            });
        }

        // 2. Comparativo por Pacote OCI
        const cPac = document.getElementById('apacChartCompPacotes');
        if (cPac && comp.porPacoteOci.length) {
            state.charts.compPacotes = new window.Chart(cPac, {
                type: 'bar',
                data: {
                    labels: comp.porPacoteOci.map(p => `${p.codigo} (${p.qtdApacs})`),
                    datasets: [
                        {
                            label: 'OCI (FAEC)',
                            data: comp.porPacoteOci.map(p => isUnit ? p.unitOci : p.totalOci),
                            backgroundColor: '#059669',
                            borderRadius: 6
                        },
                        {
                            label: 'Individual (MAC)',
                            data: comp.porPacoteOci.map(p => isUnit ? p.unitIndividual : p.totalIndividual),
                            backgroundColor: '#1565C0',
                            borderRadius: 6
                        }
                    ]
                },
                options: commonOpts
            });
        }
    }

    function openDrawer(apacNumber, silentRestore = false) {
        const view = state.currentView || getActiveView();
        if (!view) return;
        const apac = view.apacs.find(a => a.numeroApac === apacNumber);
        if (!apac) return;

        const overlay = document.getElementById('apacDrawerOverlay');
        if (!overlay) return;

        if (!silentRestore) {
            state.lastTriggerEl = document.activeElement;
        }
        state.drawerApacNumber = apacNumber;

        const p = apac.paciente;
        const pr = apac.profissionais;
        const autDivergente = pr.autorizadorNome && pr.autorizadorNomeCanonico && pr.autorizadorNome !== pr.autorizadorNomeCanonico;

        overlay.innerHTML = `
            <div class="apac-drawer" role="dialog" aria-modal="true" aria-labelledby="apacDrawerTitle">
                <header class="apac-drawer-header">
                    <div>
                        <h3 id="apacDrawerTitle">APAC ${esc(apac.numeroApac)}</h3>
                        <div class="apac-drawer-sub">
                            ${apac.isOci ? `<span class="apac-badge apac-badge-oci">OCI ${esc(apac.ociSigla)}</span>` : `<span class="apac-badge apac-badge-neutral">APAC</span>`}
                            ${apac.financiamentoLabel ? `<span class="apac-badge apac-badge-info">${esc(apac.financiamentoLabel)}</span>` : ''}
                            ${apac.teveContinuacao ? `<span class="apac-badge apac-badge-neutral">CONTINUAÇÃO RECONCILIADA</span>` : ''}
                            <span>${esc(apac.situacaoGeral)}</span>
                        </div>
                    </div>
                    <button type="button" id="btnApacDrawerClose" class="apac-drawer-close" aria-label="Fechar ficha detalhada">
                        <i class="fas fa-times" aria-hidden="true"></i>
                    </button>
                </header>

                <div class="apac-drawer-body">
                    ${apac.alertas && apac.alertas.length ? `
                        <section class="apac-card">
                            <div class="apac-card-header">
                                <h4 class="apac-card-title"><i class="fas fa-shield-alt" aria-hidden="true"></i> Alertas desta APAC (${apac.alertas.length})</h4>
                            </div>
                            <div class="apac-card-body" style="display:flex;flex-wrap:wrap;gap:0.4rem;">
                                ${apac.alertas.map(al => {
                                    const sm = sevMeta(al.severidade);
                                    return `<span class="apac-badge ${sm.cls}"><i class="fas ${sm.icon}" aria-hidden="true"></i> ${sm.label}: ${esc(al.titulo)}</span>`;
                                }).join('')}
                            </div>
                        </section>
                    ` : ''}

                    <section class="apac-card">
                        <div class="apac-card-header">
                            <h4 class="apac-card-title"><i class="fas fa-user" aria-hidden="true"></i> Dados Completos do Paciente</h4>
                        </div>
                        <div class="apac-card-body">
                            <dl class="apac-dl-grid">
                                <div class="apac-dl-item full">
                                    <dt>Nome do Paciente</dt>
                                    <dd>${esc(p.nome || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>${esc(p.tipoDocumento || 'Documento')}</dt>
                                    <dd class="apac-mono">
                                        ${esc(fmtCpfCns(p.documento, p.tipoDocumento))}
                                        ${p.documento ? `<button type="button" class="apac-copy-btn" data-copy="${esc(p.documento)}" title="Copiar documento"><i class="fas fa-copy" aria-hidden="true"></i></button>` : ''}
                                    </dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Sexo / Nascimento / Idade</dt>
                                    <dd class="apac-tabular">${esc(p.sexo || '—')} · ${esc(p.dataNascimento || '—')}${p.idade !== null ? ` (${p.idade} anos)` : ''}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Nome da Mãe</dt>
                                    <dd>${esc(p.mae || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Responsável</dt>
                                    <dd>${esc(p.responsavel || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Município / IBGE</dt>
                                    <dd>${esc(p.municipioCodigo || '')} ${esc(p.municipioNome || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>CEP / Nacionalidade</dt>
                                    <dd class="apac-tabular">${esc(p.cep || '—')} · ${esc(p.nacionalidade || '—')}</dd>
                                </div>
                                <div class="apac-dl-item full">
                                    <dt>Endereço Completo</dt>
                                    <dd>${esc([p.logradouroTipo, p.endereco, p.numero ? 'Nº ' + p.numero : '', p.complemento, p.bairro].filter(Boolean).join(', ') || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Telefone / E-mail</dt>
                                    <dd>${esc(p.telefone || 'Não informado')} · ${esc(p.email || 'Não informado')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Raça / Cor / Etnia</dt>
                                    <dd>${esc(p.raca || '—')}${p.etnia ? ` · Etnia: ${esc(p.etnia)}` : ''}</dd>
                                </div>
                            </dl>
                        </div>
                    </section>

                    <section class="apac-card">
                        <div class="apac-card-header">
                            <h4 class="apac-card-title"><i class="fas fa-hospital" aria-hidden="true"></i> Identificação &amp; Autorização</h4>
                        </div>
                        <div class="apac-card-body">
                            <dl class="apac-dl-grid">
                                <div class="apac-dl-item full">
                                    <dt>Estabelecimento Executante</dt>
                                    <dd><span class="apac-mono">${esc(apac.estabExecCnes)}</span> — ${esc(apac.estabExecNome)}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Estab. Solicitante / Caráter</dt>
                                    <dd class="apac-mono">${esc(apac.estabSolicCnes || '—')} · ${esc(apac.caraterAtendimento || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Tipo / APAC Anterior</dt>
                                    <dd>${esc(apac.tipoApac || '—')} · <span class="apac-mono">${esc(apac.apacAnterior || '—')}</span></dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Validade</dt>
                                    <dd class="apac-tabular">${esc(apac.validadeInicio || '—')} a ${esc(apac.validadeFim || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Processamento / Produção</dt>
                                    <dd class="apac-tabular">${esc(apac.competenciaProcessamento || '—')} / ${esc(apac.competenciaProducao || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Motivo Saída / Alta</dt>
                                    <dd>${esc(apac.motivoSaida || '—')} · ${esc(apac.dataAlta || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Remessa / Órgão Emissor</dt>
                                    <dd class="apac-mono">Rms ${esc(apac.remessaNumero || '—')} (${esc(apac.remessaData || '—')}) · ${esc(pr.orgaoEmissor || '—')}</dd>
                                </div>
                                ${(apac.cidPrincipal || apac.cidSecundario) ? `
                                    <div class="apac-dl-item full">
                                        <dt>CIDs Registrados</dt>
                                        <dd class="apac-mono">Principal: ${esc(apac.cidPrincipal || '—')} · Secundário: ${esc(apac.cidSecundario || '—')} · Assoc.: ${esc(apac.cidCausasAssociadas || '—')}</dd>
                                    </div>
                                ` : ''}
                                <div class="apac-dl-item">
                                    <dt>Serviço/Class. / Fonte</dt>
                                    <dd>${esc(apac.servicoClassificacao || 'Não informado')} · ${esc(apac.fonteOrcamentaria || 'Não informado')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Conferência de Totais</dt>
                                    <dd>
                                        ${apac.integridadeOk
                                            ? `<span class="apac-badge apac-badge-ok"><i class="fas fa-check" aria-hidden="true"></i> Conferido</span>`
                                            : `<span class="apac-badge apac-badge-critica"><i class="fas fa-times" aria-hidden="true"></i> Divergente</span>`}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </section>

                    <section class="apac-card">
                        <div class="apac-card-header">
                            <h4 class="apac-card-title"><i class="fas fa-user-md" aria-hidden="true"></i> Cadeia de Profissionais &amp; CNES</h4>
                        </div>
                        <div class="apac-card-body">
                            <dl class="apac-dl-grid">
                                <div class="apac-dl-item">
                                    <dt>Médico Solicitante</dt>
                                    <dd>${esc(pr.solicitanteNomeCanonico || pr.solicitanteNome || '—')}</dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>CNS Solicitante</dt>
                                    <dd class="apac-mono">
                                        ${esc(pr.solicitanteCns || '—')}
                                        ${pr.solicitanteCns ? `<button type="button" class="apac-copy-btn" data-copy="${esc(pr.solicitanteCns)}" title="Copiar CNS"><i class="fas fa-copy" aria-hidden="true"></i></button>` : ''}
                                    </dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Autorizador (Canônico)</dt>
                                    <dd>
                                        ${esc(pr.autorizadorNomeCanonico || pr.autorizadorNome || '—')}
                                        ${autDivergente ? `<span class="apac-cell-sub">No arquivo: "${esc(pr.autorizadorNome)}"</span>` : ''}
                                    </dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>CNS Autorizador</dt>
                                    <dd class="apac-mono">
                                        ${esc(pr.autorizadorCns || '—')}
                                        ${pr.autorizadorCns ? `<button type="button" class="apac-copy-btn" data-copy="${esc(pr.autorizadorCns)}" title="Copiar CNS"><i class="fas fa-copy" aria-hidden="true"></i></button>` : ''}
                                    </dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>Profissional Executante (CNES)</dt>
                                    <dd>
                                        ${esc(pr.executanteNome || 'Não resolvido')}
                                        ${pr.executanteVinculadoUnidade === true ? `<span class="apac-badge apac-badge-ok">CNES OK</span>` : ''}
                                        ${pr.executanteVinculadoUnidade === false ? `<span class="apac-badge apac-badge-critica">Sem vínculo</span>` : ''}
                                    </dd>
                                </div>
                                <div class="apac-dl-item">
                                    <dt>CNS Executante / INE</dt>
                                    <dd class="apac-mono">
                                        ${esc(pr.executanteCns || '—')}${pr.ine ? ` · INE ${esc(pr.ine)}` : ''}
                                        ${pr.executanteCns ? `<button type="button" class="apac-copy-btn" data-copy="${esc(pr.executanteCns)}" title="Copiar CNS"><i class="fas fa-copy" aria-hidden="true"></i></button>` : ''}
                                    </dd>
                                </div>
                            </dl>
                        </div>
                    </section>

                    <section class="apac-card">
                        <div class="apac-card-header">
                            <h4 class="apac-card-title"><i class="fas fa-list-ol" aria-hidden="true"></i> Procedimentos (SQ 01..${String(apac.procedimentos.length).padStart(2, '0')})</h4>
                        </div>
                        <div class="apac-table-wrap">
                            <table class="apac-table">
                                <thead>
                                    <tr>
                                        <th>SQ</th>
                                        <th>Procedimento</th>
                                        <th>CBO</th>
                                        <th class="num">Qt. Prz/Apv</th>
                                        <th class="num">Vl. Apvd.</th>
                                        <th>Situação</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${apac.procedimentos.map(sp => `
                                        <tr>
                                            <td class="apac-mono">${esc(sp.sq)}</td>
                                            <td>
                                                <span class="apac-cell-main apac-mono">${esc(sp.codigo)}</span>
                                                <span class="apac-cell-sub">${esc(sp.descricaoSigtap || '—')}${sp.vlSaSigtap > 0 ? ` · SIGTAP ${fmtMoeda(sp.vlSaSigtap)}` : ''}</span>
                                                ${(sp.equipe || sp.cnesTerceiro) ? `<span class="apac-cell-sub apac-mono">Equipe: ${esc(sp.equipe || '—')} · Terc.: ${esc(sp.cnesTerceiro || '—')}</span>` : ''}
                                            </td>
                                            <td class="apac-mono">${esc(sp.cbo)}</td>
                                            <td class="num">${sp.qtdApresentada} / ${sp.qtdAprovada}</td>
                                            <td class="num">${fmtMoeda(sp.valAprovado)}</td>
                                            <td>
                                                <span class="apac-badge ${sp.aprovadoTotalmente ? 'apac-badge-ok' : 'apac-badge-alta'}">${esc(sp.situacao)}</span>
                                            </td>
                                        </tr>
                                    `).join('')}
                                    <tr style="background:var(--apac-bg-subtle);font-weight:700;">
                                        <td colspan="3">TOTAL DA APAC</td>
                                        <td class="num">${apac.totalApresentadoQtd} / ${apac.totalAprovadoQtd}</td>
                                        <td class="num">${fmtMoeda(apac.totalAprovadoVal)}</td>
                                        <td class="apac-mono" style="font-size:0.72rem;">${apac.totalImpresso ? `Impresso: ${fmtMoeda(apac.totalImpresso.valAprovado)}` : '—'}</td>
                                    </tr>
                                </tbody>
                            </table>
                        </div>
                    </section>

                    <section class="apac-card">
                        <div class="apac-card-body">
                            <details>
                                <summary style="cursor:pointer;font-weight:700;font-size:0.82rem;color:var(--apac-brand);">
                                    <i class="fas fa-code" aria-hidden="true"></i> Ver trecho bruto original do arquivo (.OUT)
                                </summary>
                                <pre class="apac-raw-pre">${esc(apac.rawTextBlock || '')}</pre>
                            </details>
                        </div>
                    </section>
                </div>
            </div>
        `;

        overlay.setAttribute('aria-hidden', 'false');
        overlay.classList.add('is-open');

        overlay.onclick = (e) => {
            if (e.target === overlay) closeDrawer();
        };
        const closeBtn = document.getElementById('btnApacDrawerClose');
        if (closeBtn) {
            closeBtn.onclick = () => closeDrawer();
            closeBtn.focus();
        }
        overlay.querySelectorAll('[data-copy]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const text = btn.getAttribute('data-copy');
                if (navigator.clipboard && text) {
                    navigator.clipboard.writeText(text).then(() => toast('Copiado: ' + text, 'success')).catch(() => {});
                }
            });
        });
    }

    function closeDrawer() {
        const overlay = document.getElementById('apacDrawerOverlay');
        if (overlay) {
            overlay.classList.remove('is-open');
            overlay.setAttribute('aria-hidden', 'true');
        }
        state.drawerApacNumber = null;
        if (state.lastTriggerEl && typeof state.lastTriggerEl.focus === 'function') {
            state.lastTriggerEl.focus();
        }
        state.lastTriggerEl = null;
    }

    function bindCatalogEvents(root) {
        const triggerSync = async () => {
            state.cloudSyncing = true;
            render();
            await syncCloudCatalog({ autoHydrate: true, silent: false });
            render();
        };

        const btnSync = document.getElementById('btnApacSyncCloud');
        if (btnSync) btnSync.addEventListener('click', triggerSync);

        const btnSyncHeader = document.getElementById('btnApacSyncHeader');
        if (btnSyncHeader) btnSyncHeader.addEventListener('click', triggerSync);

        root.querySelectorAll('[data-open-entry]').forEach((btn) => {
            btn.addEventListener('click', () => openCatalogEntry(btn.getAttribute('data-open-entry')));
        });
        root.querySelectorAll('[data-download-entry]').forEach((btn) => {
            btn.addEventListener('click', () => downloadOriginalEntry(btn.getAttribute('data-download-entry')));
        });
        root.querySelectorAll('[data-redownload-entry]').forEach((btn) => {
            btn.addEventListener('click', () => redownloadEntryFromCloud(btn.getAttribute('data-redownload-entry')));
        });
        root.querySelectorAll('[data-upload-entry]').forEach((btn) => {
            btn.addEventListener('click', () => pushLocalEntryToCloud(btn.getAttribute('data-upload-entry')));
        });
        root.querySelectorAll('[data-delete-entry]').forEach((btn) => {
            btn.addEventListener('click', () => requestDeleteEntry(btn.getAttribute('data-delete-entry')));
        });

        const btnCancelDel = document.getElementById('btnApacCancelDelete');
        if (btnCancelDel) {
            btnCancelDel.addEventListener('click', () => {
                state.pendingDeleteEntry = null;
                render();
            });
        }
        const btnConfirmBoth = document.getElementById('btnApacConfirmDeleteBoth');
        if (btnConfirmBoth) {
            btnConfirmBoth.addEventListener('click', () => executeDeleteEntry('both'));
        }
        const btnConfirmLocal = document.getElementById('btnApacConfirmDeleteLocal');
        if (btnConfirmLocal) {
            btnConfirmLocal.addEventListener('click', () => executeDeleteEntry('local'));
        }
    }

    function bindShellEvents(root) {
        const fileInput = document.getElementById('apacOciFileInput');
        const btnImport = document.getElementById('btnApacImport');
        const btnDropImport = document.getElementById('btnApacDropImport');

        const openPicker = () => {
            if (!canManage()) {
                toast('Acesso restrito: apenas ADM e Francileide podem importar arquivos APAC/OCI.', 'warn');
                return;
            }
            if (fileInput) fileInput.click();
        };
        if (btnImport) btnImport.addEventListener('click', openPicker);
        if (btnDropImport) btnDropImport.addEventListener('click', openPicker);
        if (fileInput) {
            fileInput.addEventListener('change', (e) => {
                handleFiles(e.target.files);
                fileInput.value = '';
            });
        }

        const dropzone = document.getElementById('apacDropzone');
        if (dropzone && canManage()) {
            ['dragenter', 'dragover'].forEach(evt => {
                dropzone.addEventListener(evt, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropzone.classList.add('is-dragover');
                });
            });
            ['dragleave', 'drop'].forEach(evt => {
                dropzone.addEventListener(evt, (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropzone.classList.remove('is-dragover');
                });
            });
            dropzone.addEventListener('drop', (e) => {
                if (e.dataTransfer && e.dataTransfer.files) {
                    handleFiles(e.dataTransfer.files);
                }
            });
        }

        const loteSelect = document.getElementById('apacLoteSelect');
        if (loteSelect) {
            loteSelect.addEventListener('change', (e) => {
                state.activeLoteId = e.target.value;
                resetFilters();
                render();
            });
        }

        const btnXlsx = document.getElementById('btnApacExportXlsx');
        if (btnXlsx) btnXlsx.addEventListener('click', () => exportExcel());
        const btnCsv = document.getElementById('btnApacExportCsv');
        if (btnCsv) btnCsv.addEventListener('click', () => exportCsv());

        bindCatalogEvents(root);
    }

    function bindDynamicEvents(root, view) {
        const kpiAudit = document.getElementById('btnApacKpiAudit');
        if (kpiAudit) {
            kpiAudit.addEventListener('click', () => {
                state.activeTab = 'auditoria';
                render();
            });
        }

        root.querySelectorAll('.apac-tab[data-tab]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.activeTab = btn.getAttribute('data-tab');
                render();
            });
        });

        const searchInput = document.getElementById('apacSearchInput');
        if (searchInput) {
            searchInput.addEventListener('input', (e) => {
                const val = e.target.value;
                clearTimeout(state.searchTimer);
                state.searchTimer = setTimeout(() => {
                    state.filters.query = val;
                    state.page = 1;
                    const caretPos = searchInput.selectionStart;
                    render();
                    const nextInput = document.getElementById('apacSearchInput');
                    if (nextInput) {
                        nextInput.focus();
                        try { nextInput.setSelectionRange(caretPos, caretPos); } catch (err) {}
                    }
                }, 150);
            });
        }

        const btnClearSearch = document.getElementById('btnApacClearSearch');
        if (btnClearSearch) {
            btnClearSearch.addEventListener('click', () => {
                state.filters.query = '';
                state.page = 1;
                render();
            });
        }

        const btnReset = document.getElementById('btnApacResetFilters');
        if (btnReset) {
            btnReset.addEventListener('click', () => {
                resetFilters();
                render();
            });
        }

        root.querySelectorAll('[data-preset]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.preset = btn.getAttribute('data-preset');
                state.page = 1;
                render();
            });
        });

        root.querySelectorAll('select[data-filter]').forEach((sel) => {
            sel.addEventListener('change', (e) => {
                const key = sel.getAttribute('data-filter');
                state.filters[key] = e.target.value;
                state.page = 1;
                render();
            });
        });

        root.querySelectorAll('[data-remove-chip]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const key = btn.getAttribute('data-remove-chip');
                if (key === 'preset') state.preset = 'all';
                else if (key === 'query') state.filters.query = '';
                else state.filters[key] = 'all';
                state.page = 1;
                render();
            });
        });

        root.querySelectorAll('[data-page]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const pg = Number(btn.getAttribute('data-page'));
                if (Number.isFinite(pg) && pg >= 1) {
                    state.page = pg;
                    render();
                }
            });
        });

        const bindRowOpen = (row) => {
            const num = row.getAttribute('data-open-apac');
            if (!num) return;
            row.addEventListener('click', () => openDrawer(num));
            row.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    openDrawer(num);
                }
            });
        };
        root.querySelectorAll('tr[data-open-apac]').forEach(bindRowOpen);

        root.querySelectorAll('[data-filter-remessa]').forEach((row) => {
            const go = () => {
                const rem = row.getAttribute('data-filter-remessa');
                resetFilters();
                state.filters.remessa = rem;
                state.activeTab = 'consulta';
                render();
            };
            row.addEventListener('click', go);
            row.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    go();
                }
            });
        });

        root.querySelectorAll('[data-filter-exec]').forEach((btn) => {
            const goExec = () => {
                resetFilters();
                state.filters.executanteCns = btn.getAttribute('data-filter-exec');
                state.activeTab = 'consulta';
                render();
            };
            btn.addEventListener('click', goExec);
            btn.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    goExec();
                }
            });
        });

        root.querySelectorAll('[data-audit-jump]').forEach((btn) => {
            btn.addEventListener('click', () => {
                resetFilters();
                state.filters.alertaCodigo = btn.getAttribute('data-audit-jump');
                state.activeTab = 'consulta';
                render();
            });
        });

        root.querySelectorAll('[data-select-lote]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.activeLoteId = btn.getAttribute('data-select-lote');
                state.activeTab = 'visao-geral';
                resetFilters();
                render();
            });
        });

        root.querySelectorAll('[data-origin-cnes]').forEach((btn) => {
            btn.addEventListener('click', () => {
                resetFilters();
                state.filters.estabExec = btn.getAttribute('data-origin-cnes');
                state.activeTab = 'consulta';
                render();
            });
        });

        root.querySelectorAll('[data-comp-mode]').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.compMode = btn.getAttribute('data-comp-mode') || 'total';
                render();
            });
        });

        const btnApplySim = document.getElementById('btnApacApplySim');
        if (btnApplySim) {
            btnApplySim.addEventListener('click', () => {
                if (!canManage()) {
                    toast('Acesso restrito: apenas ADM e Francileide podem editar valores simulados.', 'warn');
                    return;
                }
                const overrides = {};
                root.querySelectorAll('input[data-sim-proc]').forEach((inp) => {
                    const code = inp.getAttribute('data-sim-proc');
                    const val = parseFloat(inp.value);
                    if (code && Number.isFinite(val) && val >= 0) {
                        overrides[code] = val;
                    }
                });
                state.compUnitOverrides = overrides;
                render();
            });
        }

        const btnResetSim = document.getElementById('btnApacResetSim');
        if (btnResetSim) {
            btnResetSim.addEventListener('click', () => {
                if (!canManage()) return;
                state.compUnitOverrides = {};
                render();
            });
        }

        root.querySelectorAll('[data-delete-lote]').forEach((btn) => {
            btn.addEventListener('click', () => deleteLote(btn.getAttribute('data-delete-lote')));
        });
    }

    function exportCsv() {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem baixar ou exportar arquivos APAC/OCI.', 'warn');
            return;
        }
        const view = state.currentView || getActiveView();
        if (!view) return;
        const rows = getFilteredApacs(view);
        const headers = [
            'NUMERO_APAC', 'TIPO_APAC', 'MODALIDADE', 'FINANCIAMENTO', 'COMP_PRODUCAO', 'COMP_PROCESSAMENTO',
            'VALIDADE_INICIO', 'VALIDADE_FIM', 'DATA_ALTA', 'MOTIVO_SAIDA', 'ESTAB_EXEC_CNES', 'ESTAB_EXEC_NOME',
            'ESTAB_SOLIC_CNES', 'PROC_PRINCIPAL', 'OCI_SIGLA', 'DESCRICAO_SIGTAP', 'REMESSA', 'REMESSA_DATA',
            'PACIENTE_DOC_TIPO', 'PACIENTE_DOC', 'PACIENTE_NOME', 'PACIENTE_SEXO', 'PACIENTE_NASC', 'PACIENTE_IDADE',
            'PACIENTE_MAE', 'PACIENTE_RESPONSAVEL', 'MUNICIPIO_IBGE', 'MUNICIPIO_NOME', 'CEP', 'ENDERECO', 'NUMERO',
            'COMPLEMENTO', 'BAIRRO', 'TELEFONE', 'EMAIL', 'RACA', 'ETNIA', 'SOLICITANTE_CNS', 'SOLICITANTE_NOME',
            'AUTORIZADOR_CNS', 'AUTORIZADOR_NOME_CANONICO', 'ORGAO_EMISSOR', 'EXECUTANTE_CNS', 'EXECUTANTE_NOME_CNES',
            'QTD_APRES', 'VAL_APRES', 'QTD_APROV', 'VAL_APROV', 'VAL_GLOSADO', 'SITUACAO', 'ALERTAS'
        ];
        const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
        const lines = [headers.join(';')];
        rows.forEach((a) => {
            const p = a.paciente;
            const pr = a.profissionais;
            lines.push([
                a.numeroApac, a.tipoApac, a.isOci ? 'OCI' : 'APAC', a.financiamentoLabel, a.competenciaProducao,
                a.competenciaProcessamento, a.validadeInicio, a.validadeFim, a.dataAlta, a.motivoSaida,
                a.estabExecCnes, a.estabExecNome, a.estabSolicCnes, a.procPrincipalCodigo, a.ociSigla,
                a.procPrincipalDescricaoSigtap, a.remessaNumero, a.remessaData, p.tipoDocumento, p.documento,
                p.nome, p.sexo, p.dataNascimento, p.idade ?? '', p.mae, p.responsavel, p.municipioCodigo,
                p.municipioNome, p.cep, `${p.logradouroTipo} ${p.endereco}`.trim(), p.numero, p.complemento,
                p.bairro, p.telefone, p.email, p.raca, p.etnia, pr.solicitanteCns, pr.solicitanteNomeCanonico,
                pr.autorizadorCns, pr.autorizadorNomeCanonico, pr.orgaoEmissor, pr.executanteCns, pr.executanteNome,
                a.totalApresentadoQtd, a.totalApresentadoVal.toFixed(2).replace('.', ','), a.totalAprovadoQtd,
                a.totalAprovadoVal.toFixed(2).replace('.', ','), a.totalGlosadoVal.toFixed(2).replace('.', ','),
                a.situacaoGeral, (a.alertas || []).map(x => x.codigo).join('|')
            ].map(q).join(';'));
        });

        const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ARGOS_APAC_OCI_${(view.meta?.competenciaIso || 'lote').replace(/[^0-9A-Za-z_-]/g, '_')}.csv`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        toast(`CSV exportado com ${fmtNum(rows.length)} APAC(s).`, 'success');
    }

    async function exportExcel() {
        if (!canManage()) {
            toast('Acesso restrito: apenas ADM e Francileide podem baixar ou exportar arquivos APAC/OCI.', 'warn');
            return;
        }
        const view = state.currentView || getActiveView();
        if (!view) return;
        const rows = getFilteredApacs(view);
        const safeName = `ARGOS_APAC_OCI_${(view.meta?.competenciaIso || 'lote').replace(/[^0-9A-Za-z_-]/g, '_')}.xlsx`;

        if (typeof window.ExcelJS === 'undefined') {
            exportCsv();
            return;
        }

        const wb = new window.ExcelJS.Workbook();
        wb.creator = 'FPA-ARGOS';
        wb.created = new Date();

        const styleHeader = (sheet, rowIdx = 1) => {
            const row = sheet.getRow(rowIdx);
            row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
            row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A4B8C' } };
            row.alignment = { vertical: 'middle', horizontal: 'left' };
            row.height = 24;
        };

        // 1. Resumo Executivo
        const wsRes = wb.addWorksheet('Resumo Executivo');
        wsRes.columns = [{ header: 'Indicador', key: 'k', width: 38 }, { header: 'Valor', key: 'v', width: 32 }];
        styleHeader(wsRes);
        const r = view.resumo;
        [
            ['Município', `${view.meta?.municipio || ''} (${view.meta?.uf || ''})`],
            ['Competência', view.meta?.competencia || ''],
            ['BDSIA / Módulo', `${view.meta?.bdsia || ''} / ${view.meta?.codigoModulo || ''}`],
            ['Total de APACs', r.totalApacs],
            ['APACs OCI (Grupo 09)', r.ociCount],
            ['APACs Convencionais', r.convCount],
            ['Total de Procedimentos (SQ)', r.totalProcedimentos],
            ['Valor Apresentado (R$)', r.valApresentado],
            ['Valor Aprovado (R$)', r.valAprovado],
            ['Valor Glosado (R$)', r.valGlosado],
            ['Pacientes Únicos', r.pacientesUnicos],
            ['Municípios de Pacientes', r.municipiosPacientes],
            ['Continuações Reconciliadas', r.continuacoesReconciliadas],
            ['Falhas de Integridade', r.integridadeFalhas]
        ].forEach(([k, v]) => wsRes.addRow({ k, v }));

        // 2. APACs Detalhadas
        const wsApac = wb.addWorksheet('APACs Detalhadas');
        wsApac.columns = [
            { header: 'Nº APAC', key: 'num', width: 17 },
            { header: 'OCI', key: 'oci', width: 10 },
            { header: 'Financ.', key: 'fin', width: 10 },
            { header: 'Proc. Principal', key: 'proc', width: 15 },
            { header: 'Remessa', key: 'rms', width: 10 },
            { header: 'Alta', key: 'alta', width: 12 },
            { header: 'Tipo Doc', key: 'tdoc', width: 9 },
            { header: 'Documento', key: 'doc', width: 17 },
            { header: 'Paciente', key: 'nome', width: 32 },
            { header: 'Sexo', key: 'sexo', width: 7 },
            { header: 'Nasc.', key: 'nasc', width: 12 },
            { header: 'Idade', key: 'idade', width: 8 },
            { header: 'Mãe', key: 'mae', width: 30 },
            { header: 'Município', key: 'mun', width: 20 },
            { header: 'Bairro', key: 'bairro', width: 20 },
            { header: 'Executante (CNES)', key: 'exec', width: 32 },
            { header: 'Autorizador (Canônico)', key: 'aut', width: 30 },
            { header: 'Vl. Aprovado', key: 'val', width: 15 },
            { header: 'Situação', key: 'sit', width: 22 },
            { header: 'Alertas', key: 'alt', width: 28 }
        ];
        styleHeader(wsApac);
        rows.forEach((a) => wsApac.addRow({
            num: a.numeroApac,
            oci: a.isOci ? a.ociSigla : 'NÃO',
            fin: a.financiamentoLabel,
            proc: a.procPrincipalCodigo,
            rms: a.remessaNumero,
            alta: a.dataAlta,
            tdoc: a.paciente.tipoDocumento,
            doc: a.paciente.documento,
            nome: a.paciente.nome,
            sexo: a.paciente.sexo,
            nasc: a.paciente.dataNascimento,
            idade: a.paciente.idade ?? '',
            mae: a.paciente.mae,
            mun: `${a.paciente.municipioCodigo} ${a.paciente.municipioNome}`.trim(),
            bairro: a.paciente.bairro,
            exec: a.profissionais.executanteNome || a.profissionais.executanteCns,
            aut: a.profissionais.autorizadorNomeCanonico,
            val: a.totalAprovadoVal,
            sit: a.situacaoGeral,
            alt: (a.alertas || []).map(x => x.codigo).join(', ')
        }));
        wsApac.getColumn('val').numFmt = 'R$ #,##0.00';

        // 3. Procedimentos (SQ)
        const wsSq = wb.addWorksheet('Procedimentos SQ');
        wsSq.columns = [
            { header: 'Nº APAC', key: 'num', width: 17 },
            { header: 'SQ', key: 'sq', width: 6 },
            { header: 'Código', key: 'cod', width: 14 },
            { header: 'Descrição SIGTAP', key: 'desc', width: 42 },
            { header: 'CBO', key: 'cbo', width: 10 },
            { header: 'Qt. Prz', key: 'qp', width: 9 },
            { header: 'Vl. Prz', key: 'vp', width: 13 },
            { header: 'Qt. Apvd', key: 'qa', width: 9 },
            { header: 'Vl. Apvd', key: 'va', width: 13 },
            { header: 'Situação', key: 'sit', width: 22 }
        ];
        styleHeader(wsSq);
        rows.forEach((a) => (a.procedimentos || []).forEach((p) => wsSq.addRow({
            num: a.numeroApac,
            sq: p.sq,
            cod: p.codigo,
            desc: p.descricaoSigtap,
            cbo: p.cbo,
            qp: p.qtdApresentada,
            vp: p.valApresentado,
            qa: p.qtdAprovada,
            va: p.valAprovado,
            sit: p.situacao
        })));
        wsSq.getColumn('vp').numFmt = 'R$ #,##0.00';
        wsSq.getColumn('va').numFmt = 'R$ #,##0.00';

        // 4. Profissionais (CNES)
        const wsProf = wb.addWorksheet('Profissionais CNES');
        wsProf.columns = [
            { header: 'Papel', key: 'papel', width: 15 },
            { header: 'Nome Canônico', key: 'nome', width: 36 },
            { header: 'CNS', key: 'cns', width: 18 },
            { header: 'Vínculo CNES', key: 'vinc', width: 14 },
            { header: 'APACs', key: 'qtd', width: 10 },
            { header: 'Valor Aprovado', key: 'val', width: 15 },
            { header: 'Variações Grafia', key: 'var', width: 16 }
        ];
        styleHeader(wsProf);
        view.agregacoes.porExecutante.forEach(e => wsProf.addRow({
            papel: 'Executante', nome: e.nome, cns: e.cns,
            vinc: e.vinculadoUnidade === true ? 'SIM' : (e.vinculadoUnidade === false ? 'NÃO' : 'PENDENTE'),
            qtd: e.qtdApacs, val: e.valAprovado, var: 1
        }));
        view.agregacoes.porAutorizador.forEach(au => wsProf.addRow({
            papel: 'Autorizador', nome: au.nomeCanonico, cns: au.cns,
            vinc: '—', qtd: au.qtdApacs, val: au.valAprovado, var: au.grafias.length
        }));
        view.agregacoes.porSolicitante.forEach(s => wsProf.addRow({
            papel: 'Solicitante', nome: s.nomeCanonico, cns: s.cns,
            vinc: '—', qtd: s.qtdApacs, val: s.valAprovado, var: s.grafias.length
        }));
        wsProf.getColumn('val').numFmt = 'R$ #,##0.00';

        // 5. Auditoria
        const wsAud = wb.addWorksheet('Auditoria APAC-OCI');
        wsAud.columns = [
            { header: 'Severidade', key: 'sev', width: 12 },
            { header: 'Código', key: 'cod', width: 28 },
            { header: 'Categoria', key: 'cat', width: 26 },
            { header: 'Título', key: 'tit', width: 40 },
            { header: 'APACs Afetadas', key: 'qtd', width: 14 },
            { header: 'Valor Impactado', key: 'val', width: 16 },
            { header: 'Descrição', key: 'desc', width: 55 },
            { header: 'Ação Recomendada', key: 'acao', width: 55 }
        ];
        styleHeader(wsAud);
        view.auditoria.achados.forEach(a => wsAud.addRow({
            sev: a.severidade, cod: a.codigo, cat: a.categoria, tit: a.titulo,
            qtd: a.totalAfetadas, val: a.valorImpactado, desc: a.descricao, acao: a.acaoCorretiva
        }));
        wsAud.getColumn('val').numFmt = 'R$ #,##0.00';

        // 6. Comparativo OCI x Individual
        const comp = getActiveComparison(view);
        if (comp) {
            const wsComp = wb.addWorksheet('Comparativo OCI x Ind');
            wsComp.columns = [
                { header: 'Código OCI', key: 'cod', width: 16 },
                { header: 'Descrição', key: 'desc', width: 44 },
                { header: 'APACs', key: 'qtd', width: 10 },
                { header: 'Unit. OCI (R$)', key: 'uoci', width: 15 },
                { header: 'Unit. Indiv. (R$)', key: 'uind', width: 16 },
                { header: 'Dif. Unit. (R$)', key: 'udif', width: 15 },
                { header: 'Total OCI (FAEC)', key: 'toci', width: 18 },
                { header: 'Total Indiv. (MAC)', key: 'tind', width: 18 },
                { header: 'Diferença Total (R$)', key: 'tdif', width: 20 },
                { header: 'Diferença (%)', key: 'pct', width: 14 }
            ];
            styleHeader(wsComp);
            comp.porPacoteOci.forEach((pk) => wsComp.addRow({
                cod: pk.codigo, desc: pk.descricao, qtd: pk.qtdApacs,
                uoci: pk.unitOci, uind: pk.unitIndividual, udif: pk.unitDiferenca,
                toci: pk.totalOci, tind: pk.totalIndividual, tdif: pk.diferencaTotal,
                pct: pk.diferencaPct / 100
            }));
            wsComp.addRow({
                cod: 'TOTAL', desc: 'CONSOLIDADO DO LOTE', qtd: comp.totalApacs,
                uoci: comp.unitOciMedio, uind: comp.unitIndividualMedio, udif: comp.unitDiferencaMedia,
                toci: comp.totalOciFaturado, tind: comp.totalIndividualEquivalente,
                tdif: comp.diferencaLiquida, pct: comp.diferencaPct / 100
            });
            ['uoci', 'uind', 'udif', 'toci', 'tind', 'tdif'].forEach(k => {
                wsComp.getColumn(k).numFmt = 'R$ #,##0.00';
            });
            wsComp.getColumn('pct').numFmt = '0.00%';
        }

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = safeName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        toast(`Excel exportado (${fmtNum(rows.length)} APACs · 5 abas).`, 'success');
    }

    return {
        STORAGE_KEY,
        init,
        render,
        handleFiles,
        importFromText,
        syncCloudCatalog,
        openDrawer,
        closeDrawer,
        exportExcel,
        exportCsv,
        getLotes: () => state.lotes.slice()
    };
})();
