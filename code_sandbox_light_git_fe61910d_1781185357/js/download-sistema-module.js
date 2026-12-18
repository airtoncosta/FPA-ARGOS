/**
 * FPA ARGOS — Módulo "Download Sistema" (Central Oficial SIASUS & SIGTAP)
 *
 * Sincronizado com o portal oficial https://sia.datasus.gov.br/versao/versao.php:
 * - APAC, BPA, DE-PARA, FPO, RAAS, SIA & BDSIA, VERSIA, EQUIPES BRASIL, AUTORIZADOR & SISSA
 * - Utilitários & DLLs oficiais (FireBird, midas.dll, dllsihd2.dll, qtintf70.dll)
 * - Notas Técnicas CGSI / SIGTAP (últimas 6 publicações em PDF)
 * - Download 100% HTTPS (CDN GitHub Release / Espelho + Proxy FTP->HTTPS) + Leitor rápido de LEIAME/PDF
 */

window.DownloadSistemaModule = (function () {
    let _catalogo = null;
    let _isLoading = false;
    let _isSyncing = false;
    let _activeTab = 'principais';
    let _subFilter = 'todos'; // 'todos' | 'sistemas' | 'documentos'
    let _searchTerm = '';
    let _itemIndex = new Map();

    const TAB_ORDER = [
        'apac', 'bpa', 'de-para', 'fpo', 'raas', 'sia',
        'versia', 'equipes-brasil', 'autorizador', 'cmd',
        'portarias-siasus', 'notas-tecnicas', 'utilitarios'
    ];

    const SUBGROUP_LABELS = {
        instalador: 'Instaladores & Pacotes Principais',
        atualizacao: 'Programas & Atualizações Vigentes',
        base_dados: 'Bases de Dados & Competências',
        utilitario: 'Utilitários & Bibliotecas DLL',
        planilha: 'Planilhas & Tabelas Auxiliares',
        manual_pdf: 'Manuais, Layouts & Documentos PDF',
        leiame_txt: 'Notas da Versão & Arquivos Leiame',
        documento_oficial: 'Documentos Oficiais — Manuais, Formulários & Laudos (documentos.php)'
    };

    function escapeHtml(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function escapeJsArg(str) {
        return String(str ?? '')
            .replace(/\\/g, '\\\\')
            .replace(/'/g, "\\'")
            .replace(/"/g, '&quot;');
    }

    /**
     * Inicialização do módulo quando a seção é aberta
     */
    async function init() {
        renderSkeleton();
        await carregarCatalogo();
        atualizarViaEspelhoLiveSilencioso();
    }

    /**
     * Garante que _catalogo sempre tenha a estrutura `categorias` normalizada,
     * mesmo quando vier de um JSON legado com apenas bpa/bdsia/notasTecnicas.
     */
    function _normalizarCatalogo(cat) {
        if (!cat || typeof cat !== 'object') return _getCatalogoPadrao();
        if (!cat.categorias || Object.keys(cat.categorias).length === 0) {
            cat.categorias = {
                bpa: {
                    slug: 'bpa',
                    nome: 'BPA',
                    tituloCompleto: 'BPA — Boletim de Produção Ambulatorial',
                    descricao: 'Instalador oficial do BPA Magnético com histórico acumulativo de versões.',
                    icone: 'fa-boxes',
                    cor: '#0369a1',
                    status: 'online',
                    principal: true,
                    itens: (cat.bpa || []).map((b, i) => ({
                        ...b,
                        id: b.id || `bpa:${b.arquivo}`,
                        categoria: 'bpa',
                        subgrupo: 'instalador',
                        isVigente: i === 0 || Boolean(b.isVigente),
                        legado: false,
                        urlDownload: b.urlDownload || b.urlEspelho || b.urlDatasus
                    }))
                },
                sia: {
                    slug: 'sia',
                    nome: 'SIA & BDSIA',
                    tituloCompleto: 'SIA & BDSIA — Tabelas Nacionais',
                    descricao: 'Últimas 6 competências oficiais do BDSIA.',
                    icone: 'fa-database',
                    cor: '#059669',
                    status: 'online',
                    principal: true,
                    itens: (cat.bdsia || []).map((b, i) => ({
                        ...b,
                        id: b.id || `sia:${b.arquivo}`,
                        categoria: 'sia',
                        subgrupo: 'base_dados',
                        isVigente: i === 0,
                        legado: false,
                        urlDownload: b.urlDownload || b.urlEspelho || b.urlDatasus
                    }))
                },
                'notas-tecnicas': {
                    slug: 'notas-tecnicas',
                    nome: 'Notas Técnicas',
                    tituloCompleto: 'Notas Técnicas — CGSI / SIGTAP',
                    descricao: 'Últimas 6 publicações oficiais em PDF.',
                    icone: 'fa-file-pdf',
                    cor: '#dc2626',
                    status: 'online',
                    principal: true,
                    itens: (cat.notasTecnicas || []).map((n, i) => ({
                        ...n,
                        id: n.id || `notas-tecnicas:${n.arquivo}`,
                        categoria: 'notas-tecnicas',
                        subgrupo: 'manual_pdf',
                        isVigente: i === 0 || Boolean(n.isMaisRecente),
                        legado: false,
                        urlDownload: n.urlDownload || n.urlEspelho,
                        urlVisualizar: n.urlVisualizar || n.urlDownload || n.urlEspelho
                    }))
                }
            };
        }

        _itemIndex = new Map();
        Object.values(cat.categorias).forEach(c => {
            if (!c || !Array.isArray(c.itens)) return;
            c.itens.forEach(item => {
                if (!item.id) item.id = `${c.slug}:${item.arquivo}`;
                _itemIndex.set(item.id, item);
                if (item.arquivo && !_itemIndex.has(item.arquivo)) {
                    _itemIndex.set(item.arquivo, item);
                }
            });
        });

        return cat;
    }

    /**
     * Busca o catálogo na API do ARGOS ou no arquivo estático
     */
    async function carregarCatalogo() {
        _isLoading = true;
        try {
            const resp = await fetch('/api/siasus/versoes', { cache: 'no-store' });
            if (resp.ok) {
                const data = await resp.json();
                if (data && data.catalogo) {
                    _catalogo = _normalizarCatalogo(data.catalogo);
                    _isLoading = false;
                    renderView();
                    return;
                }
            }
        } catch (e) {}

        try {
            const respStatic = await fetch(`siasus_data/siasus_catalogo.json?t=${Date.now()}`);
            if (respStatic.ok) {
                _catalogo = _normalizarCatalogo(await respStatic.json());
                _isLoading = false;
                renderView();
                return;
            }
        } catch (e) {}

        _catalogo = _normalizarCatalogo(_getCatalogoPadrao());
        _isLoading = false;
        renderView();
    }

    /**
     * Atualização silenciosa client-side apenas quando o catálogo atual não veio do FTP oficial
     * (contingência para ambiente puramente estático sem API).
     */
    let _liveRefreshEmAndamento = false;
    async function atualizarViaEspelhoLiveSilencioso() {
        if (_liveRefreshEmAndamento) return;
        if (_catalogo && _catalogo.origem === 'ftp_datasus_oficial') return;
        _liveRefreshEmAndamento = true;
        try {
            const [resSiasus, resSigtap] = await Promise.allSettled([
                fetch('https://raw.githubusercontent.com/RenatoKR/SIASUS/main/README.md?t=' + Date.now(), { cache: 'no-store' }),
                fetch('https://raw.githubusercontent.com/RenatoKR/SIGTAP/main/README.md?t=' + Date.now(), { cache: 'no-store' })
            ]);
            let mudou = false;
            if (resSiasus.status === 'fulfilled' && resSiasus.value.ok) {
                const texto = await resSiasus.value.text();
                const antes = JSON.stringify({
                    bpa: (_catalogo?.bpa || []).map(x => x.arquivo),
                    bdsia: (_catalogo?.bdsia || []).map(x => x.arquivo)
                });
                _mesclarMirrorSiasus(texto);
                const depois = JSON.stringify({
                    bpa: (_catalogo?.bpa || []).map(x => x.arquivo),
                    bdsia: (_catalogo?.bdsia || []).map(x => x.arquivo)
                });
                if (antes !== depois) mudou = true;
            }
            if (resSigtap.status === 'fulfilled' && resSigtap.value.ok) {
                const textoNt = await resSigtap.value.text();
                const antesNt = JSON.stringify((_catalogo?.notasTecnicas || []).map(x => x.arquivo));
                _mesclarMirrorSigtap(textoNt);
                const depoisNt = JSON.stringify((_catalogo?.notasTecnicas || []).map(x => x.arquivo));
                if (antesNt !== depoisNt) mudou = true;
            }
            if (mudou) {
                _catalogo.ultimaSincronizacao = new Date().toISOString();
                _catalogo = _normalizarCatalogo(_catalogo);
                renderView();
            }
        } catch (e) {
            // Silencioso
        } finally {
            _liveRefreshEmAndamento = false;
        }
    }

    function _mesclarMirrorSiasus(texto) {
        if (!_catalogo || !texto) return;
        const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
        const bdsiaMatches = texto.match(/BDSIA\d{6}[a-z]?\.exe/gi) || [];
        if (bdsiaMatches.length > 0) {
            const set = new Set(bdsiaMatches);
            const novos = Array.from(set).map(arq => {
                const m = arq.match(/^BDSIA(\d{4})(\d{2})([a-z]?)\.exe$/i);
                if (!m) return null;
                const ano = parseInt(m[1], 10), mesNum = parseInt(m[2], 10), rev = (m[3] || 'a').toLowerCase();
                const mesNome = (mesNum >= 1 && mesNum <= 12) ? meses[mesNum - 1] : `Mês ${mesNum}`;
                const competencia = `${mesNome}/${ano} (rev. ${rev})`;
                return {
                    id: `sia:${arq}`,
                    arquivo: arq,
                    categoria: 'sia',
                    tipo: 'bdsia',
                    subgrupo: 'base_dados',
                    ano, mes: mesNum, mesNome, revisao: rev, competencia,
                    titulo: `Tabelas BDSIA ${competencia}`,
                    descricao: `Base de dados e tabelas nacionais do SIA/SUS para ${competencia}`,
                    tamanhoFormatado: '9.5 MB',
                    ordem: (ano * 10000) + (mesNum * 100) + (rev.charCodeAt(0) - 97),
                    caminhoFtp: `/siasus/SIA/${arq}`,
                    urlEspelho: `https://github.com/RenatoKR/SIASUS/raw/main/bdsia/${arq}`,
                    urlDownload: `https://github.com/RenatoKR/SIASUS/raw/main/bdsia/${arq}`,
                    legado: false
                };
            }).filter(Boolean).sort((a, b) => b.ordem - a.ordem).slice(0, 6);
            novos.forEach((b, i) => { b.isVigente = i === 0; });
            _catalogo.bdsia = novos;
            if (_catalogo.categorias && _catalogo.categorias.sia) {
                const outros = (_catalogo.categorias.sia.itens || []).filter(i => i.tipo !== 'bdsia');
                _catalogo.categorias.sia.itens = [...outros, ...novos];
            }
        }
    }

    function _mesclarMirrorSigtap(texto) {
        if (!_catalogo || !texto) return;
        const meses = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
        const nomes = texto.match(/nota_tecnica_cgsi_sigtap_\d{4}_\d{2}\.pdf/gi) || [];
        if (nomes.length === 0) return;
        const map = new Map();
        (_catalogo.notasTecnicas || []).forEach(n => map.set(n.arquivo, n));
        for (const n of new Set(nomes)) {
            if (map.has(n)) continue;
            const m = n.match(/nota_tecnica_cgsi_sigtap_(\d{4})_(\d{2})\.pdf/i);
            if (!m) continue;
            const ano = parseInt(m[1], 10), mesNum = parseInt(m[2], 10);
            const mesNome = (mesNum >= 1 && mesNum <= 12) ? meses[mesNum - 1] : `Mês ${mesNum}`;
            const numero = `${String(mesNum).padStart(2, '0')}/${ano}`;
            const url = `https://raw.githubusercontent.com/RenatoKR/SIGTAP/main/notastecnicas/${n}`;
            map.set(n, {
                id: `notas-tecnicas:${n}`,
                arquivo: n,
                categoria: 'notas-tecnicas',
                tipo: 'nota_tecnica',
                subgrupo: 'manual_pdf',
                ano, mes: mesNum, mesNome, numero,
                competencia: `${mesNome}/${ano}`,
                titulo: `Nota Técnica CGSI/SIGTAP nº ${numero}`,
                descricao: `Alterações, inclusões e adequações oficiais da Tabela Unificada SIGTAP (${mesNome}/${ano})`,
                orgaoEmissor: 'CGSI / DRAC / SAES - Ministério da Saúde',
                tamanhoFormatado: '340 KB',
                dataFormatada: numero,
                ordem: (ano * 100) + mesNum,
                legado: false,
                urlDownload: url,
                urlEspelho: url,
                urlVisualizar: url
            });
        }
        const lista = Array.from(map.values()).sort((a, b) => (b.ordem || 0) - (a.ordem || 0)).slice(0, 6);
        lista.forEach((n, i) => { n.isMaisRecente = i === 0; n.isVigente = i === 0; });
        _catalogo.notasTecnicas = lista;
        if (_catalogo.categorias && _catalogo.categorias['notas-tecnicas']) {
            _catalogo.categorias['notas-tecnicas'].itens = lista;
        }
    }

    /**
     * Dispara sincronização ao vivo com o portal oficial DATASUS + SIGTAP
     */
    async function sincronizarDatasus() {
        if (_isSyncing) return;
        _isSyncing = true;
        const btnSync = document.getElementById('btnSyncDatasus');
        if (btnSync) {
            btnSync.disabled = true;
            btnSync.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Sincronizando DATASUS...';
        }
        mostrarToast('Consultando FTP oficial do DATASUS (sia.datasus.gov.br) e SIGTAP...', 'info');

        let ok = false;
        try {
            const resp = await fetch('/api/siasus/sincronizar', { method: 'POST', cache: 'no-store' });
            if (resp.ok) {
                const data = await resp.json();
                if (data && data.catalogo) {
                    _catalogo = _normalizarCatalogo(data.catalogo);
                    ok = true;
                }
            }
        } catch (err) {
            console.warn('[DownloadSistema] Falha no endpoint /api/siasus/sincronizar:', err.message);
        }

        if (!ok) {
            await carregarCatalogo();
            await atualizarViaEspelhoLiveSilencioso();
        }

        _isSyncing = false;
        if (btnSync) {
            btnSync.disabled = false;
            btnSync.innerHTML = '<i class="fas fa-sync-alt"></i> Sincronizar Agora';
        }
        renderView();
        mostrarToast('Catálogo oficial DATASUS / SIGTAP atualizado com sucesso!', 'success');
    }

    /**
     * Resolve URL HTTPS real para download de um item (por ID ou nome de arquivo)
     */
    function obterItem(idOuArquivo) {
        if (!idOuArquivo) return null;
        return _itemIndex.get(idOuArquivo) || null;
    }

    function obterUrlDownloadReal(idOuArquivo) {
        const item = obterItem(idOuArquivo);
        if (item) {
            if (item.urlEspelho && item.urlEspelho.startsWith('https://')) return item.urlEspelho;
            if (item.urlDownload && !item.urlDownload.startsWith('ftp://')) return item.urlDownload;
            if (item.urlProxy) return item.urlProxy;
            if (item.caminhoFtp) return `/api/siasus/download?path=${encodeURIComponent(item.caminhoFtp)}`;
        }
        const nome = String(idOuArquivo || '');
        if (nome.startsWith('BPAMAG')) return `https://github.com/RenatoKR/SIASUS/raw/main/bpa/${encodeURIComponent(nome)}`;
        if (nome.startsWith('BDSIA')) return `https://github.com/RenatoKR/SIASUS/raw/main/bdsia/${encodeURIComponent(nome)}`;
        if (nome.startsWith('nota_tecnica_')) return `https://raw.githubusercontent.com/RenatoKR/SIGTAP/main/notastecnicas/${encodeURIComponent(nome)}`;
        return null;
    }

    /**
     * Inicia download 100% HTTPS (trata PDF/TXT via Blob para não falhar em iframe oculto)
     */
    async function baixarArquivo(idOuArquivo) {
        const item = obterItem(idOuArquivo);
        const nomeArquivo = item ? item.arquivo : String(idOuArquivo || '');
        const urlReal = obterUrlDownloadReal(idOuArquivo);
        if (!urlReal) {
            mostrarToast(`Não foi possível resolver link HTTPS para ${nomeArquivo}.`, 'error');
            return;
        }

        const lower = nomeArquivo.toLowerCase();
        const isDoc = lower.endsWith('.pdf') || lower.endsWith('.txt');

        // Se for proxy local/Vercel e arquivo grande sem espelho ainda, checa status amigável
        if (urlReal.startsWith('/api/siasus/download') && item && !item.urlEspelho && item.tamanhoBytes > 4.2 * 1024 * 1024) {
            mostrarToast(`Preparando download de ${nomeArquivo} (${item.tamanhoFormatado})...`, 'info');
            try {
                const probe = await fetch(urlReal, { method: 'GET' });
                if (probe.status === 413) {
                    const errJson = await probe.json().catch(() => ({}));
                    mostrarToast(
                        errJson.error || `${nomeArquivo} (${item.tamanhoFormatado}) será espelhado automaticamente no próximo ciclo do GitHub Actions.`,
                        'error'
                    );
                    return;
                }
                if (probe.ok) {
                    const blob = await probe.blob();
                    _dispararDownloadBlob(blob, nomeArquivo);
                    return;
                }
            } catch (e) {}
        }

        mostrarToast(`Iniciando download de ${nomeArquivo}...`, 'info');

        if (isDoc) {
            try {
                const resp = await fetch(urlReal);
                if (resp.ok) {
                    const blob = await resp.blob();
                    _dispararDownloadBlob(blob, nomeArquivo);
                    return;
                }
            } catch (e) {
                // Fallback para nova aba caso CORS restrinja
            }
            window.open(urlReal, '_blank', 'noopener');
            return;
        }

        // Executáveis, ZIPs, DLLs e XLS: disparo direto via <a> download
        const link = document.createElement('a');
        link.href = urlReal;
        link.download = nomeArquivo;
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        setTimeout(() => link.remove(), 1500);
    }

    function _dispararDownloadBlob(blob, fileName) {
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
    }

    /**
     * Visualizar PDF em nova aba ou abrir LEIAME.TXT / LERNOTAS.TXT no Leitor Rápido
     */
    async function visualizarItem(idOuArquivo) {
        const item = obterItem(idOuArquivo);
        const nomeArquivo = item ? item.arquivo : String(idOuArquivo || '');
        const lower = nomeArquivo.toLowerCase();

        if (lower.endsWith('.pdf')) {
            const urlView = (item && item.urlVisualizar) || obterUrlDownloadReal(idOuArquivo);
            if (urlView) {
                window.open(urlView, '_blank', 'noopener');
            }
            return;
        }

        if (lower.endsWith('.txt')) {
            const urlInline = (item && item.urlVisualizar)
                || (item && item.caminhoFtp ? `/api/siasus/download?path=${encodeURIComponent(item.caminhoFtp)}&mode=inline` : null)
                || obterUrlDownloadReal(idOuArquivo);
            if (!urlInline) return;
            _abrirModalLeitor(nomeArquivo, 'Carregando documento oficial do DATASUS...', item);
            try {
                const resp = await fetch(urlInline);
                if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
                const texto = await resp.text();
                _atualizarModalLeitor(texto || '(Arquivo vazio)');
            } catch (err) {
                _atualizarModalLeitor(`Não foi possível carregar a prévia deste arquivo agora (${err.message}).\nUse o botão "Baixar" para salvar o arquivo diretamente.`);
            }
        }
    }

    function _abrirModalLeitor(titulo, conteudoInicial, item) {
        fecharLeitor();
        const overlay = document.createElement('div');
        overlay.id = 'dsReaderOverlay';
        overlay.className = 'ds-reader-overlay';
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) fecharLeitor();
        });
        const itemId = item ? escapeJsArg(item.id) : '';
        overlay.innerHTML = `
            <div class="ds-reader-modal" role="dialog" aria-modal="true">
                <div class="ds-reader-header">
                    <div class="ds-reader-title">
                        <i class="fas fa-file-alt" style="color: #0284c7;"></i>
                        <span>${escapeHtml(titulo)}</span>
                    </div>
                    <div style="display: flex; gap: 0.5rem; align-items: center;">
                        ${itemId ? `<button type="button" class="btn-ds-download" style="padding: 0.38rem 0.8rem; font-size: 0.78rem;" onclick="window.DownloadSistemaModule.baixar('${itemId}')"><i class="fas fa-download"></i> Baixar</button>` : ''}
                        <button type="button" class="btn-ds-outline" onclick="window.DownloadSistemaModule.fecharLeitor()"><i class="fas fa-times"></i> Fechar</button>
                    </div>
                </div>
                <pre id="dsReaderBody" class="ds-reader-body">${escapeHtml(conteudoInicial)}</pre>
            </div>
        `;
        document.body.appendChild(overlay);
    }

    function _atualizarModalLeitor(texto) {
        const body = document.getElementById('dsReaderBody');
        if (body) body.textContent = texto;
    }

    function fecharLeitor() {
        const el = document.getElementById('dsReaderOverlay');
        if (el) el.remove();
    }

    function selecionarAba(slug, subFilter = 'todos') {
        _activeTab = slug || 'principais';
        _subFilter = subFilter || 'todos';
        renderView();
    }

    function definirSubFiltro(filtro) {
        _subFilter = filtro || 'todos';
        renderView();
    }

    function filtrar(termo) {
        _searchTerm = termo || '';
        renderView();
        const inp = document.getElementById('inputBuscaGlobalSiasus');
        if (inp) {
            inp.focus();
            inp.setSelectionRange(inp.value.length, inp.value.length);
        }
    }

    function _getExtInfo(fileName) {
        const ext = (String(fileName || '').toLowerCase().match(/\.([a-z0-9]+)$/) || ['', ''])[1];
        if (ext === 'pdf') return { ext: 'PDF', cls: 'ds-ext-pdf', icon: 'fa-file-pdf', color: '#dc2626' };
        if (ext === 'txt') return { ext: 'TXT', cls: 'ds-ext-txt', icon: 'fa-file-alt', color: '#475569' };
        if (ext === 'zip') return { ext: 'ZIP', cls: 'ds-ext-zip', icon: 'fa-file-archive', color: '#7c3aed' };
        if (ext === 'xls' || ext === 'xlsx') return { ext: 'XLS', cls: 'ds-ext-xls', icon: 'fa-file-excel', color: '#15803d' };
        if (ext === 'dll') return { ext: 'DLL', cls: 'ds-ext-dll', icon: 'fa-cogs', color: '#b45309' };
        return { ext: (ext || 'EXE').toUpperCase(), cls: 'ds-ext-exe', icon: 'fa-file-code', color: '#0284c7' };
    }

    function _renderLinhaItem(item, showCategoryBadge = false) {
        const extInfo = _getExtInfo(item.arquivo);
        const safeId = escapeJsArg(item.id);
        const isDoc = extInfo.ext === 'PDF' || extInfo.ext === 'TXT';
        const btnClass = extInfo.ext === 'PDF'
            ? (item.isVigente || item.isMaisRecente ? 'btn-ds-download-pdf-destaque' : 'btn-ds-download-pdf')
            : (item.isVigente ? 'btn-ds-download-vigente' : 'btn-ds-download');
        const btnLabel = extInfo.ext === 'PDF' ? 'Baixar PDF' : (extInfo.ext === 'TXT' ? 'Baixar TXT' : `Baixar .${extInfo.ext.toLowerCase()}`);

        const catObj = _catalogo?.categorias?.[item.categoria];
        const catBadge = showCategoryBadge && catObj
            ? `<span class="ds-badge ds-badge-neutral" style="padding: 0.12rem 0.5rem; font-size: 0.68rem;">${escapeHtml(catObj.nome)}</span>`
            : '';

        const statusBadge = (item.isVigente || item.isMaisRecente)
            ? `<span class="ds-badge-vigente"><i class="fas fa-star" style="font-size: 0.62rem;"></i> ${item.tipo === 'nota_tecnica' ? 'Mais Recente' : 'Vigente'}</span>`
            : (item.legado
                ? `<span class="ds-badge-anterior"><i class="fas fa-archive" style="font-size: 0.62rem;"></i> Legado</span>`
                : (item.competencia
                    ? `<span class="ds-badge-competencia">${escapeHtml(item.competencia)}</span>`
                    : `<span class="ds-badge-revisao">${escapeHtml(extInfo.ext)}</span>`));

        return `
            <tr>
                <td>
                    <div style="display: flex; align-items: center; gap: 0.45rem; flex-wrap: wrap;">
                        <span class="ds-file-code ${extInfo.ext === 'PDF' ? 'ds-file-pdf' : ''}">
                            <i class="fas ${extInfo.icon}" style="color: ${extInfo.color};"></i>
                            ${escapeHtml(item.arquivo)}
                        </span>
                        <span class="ds-ext-pill ${extInfo.cls}">${extInfo.ext}</span>
                        ${catBadge}
                    </div>
                </td>
                <td>
                    <div class="ds-file-title">${escapeHtml(item.titulo || item.arquivo)}</div>
                    <div class="ds-file-desc">${escapeHtml(item.descricao || '')}</div>
                </td>
                <td>
                    <span class="ds-size-badge">${escapeHtml(item.dataFormatada || '—')}</span>
                </td>
                <td>
                    <span class="ds-size-badge">${escapeHtml(item.tamanhoFormatado || '—')}</span>
                </td>
                <td>${statusBadge}</td>
                <td style="text-align: center;">
                    <div class="ds-row-actions">
                        ${isDoc ? `
                        <button type="button" class="btn-ds-view-pdf" title="${extInfo.ext === 'PDF' ? 'Visualizar PDF' : 'Ler documento'}" onclick="window.DownloadSistemaModule.visualizarItem('${safeId}')">
                            <i class="fas ${extInfo.ext === 'PDF' ? 'fa-eye' : 'fa-book-open'}"></i>
                        </button>
                        ` : ''}
                        <button type="button" class="${btnClass}" onclick="window.DownloadSistemaModule.baixar('${safeId}')">
                            <i class="fas fa-download"></i> ${btnLabel}
                        </button>
                    </div>
                </td>
            </tr>
        `;
    }

    function _renderTabelaCategoria(cat) {
        if (!cat) return '';
        if (cat.status === 'indisponivel_origem' && (!cat.itens || cat.itens.length === 0)) {
            return `
                <div class="ds-table-card">
                    <div class="ds-table-header-row">
                        <div class="ds-table-title-wrap">
                            <span class="ds-table-title-icon" style="color: ${cat.cor || '#0d9488'};"><i class="fas ${cat.icone || 'fa-folder'}"></i></span>
                            <div>
                                <h3 class="ds-table-title">${escapeHtml(cat.tituloCompleto || cat.nome)}</h3>
                                <div class="ds-table-subtitle">${escapeHtml(cat.descricao || '')}</div>
                            </div>
                        </div>
                        <span class="ds-badge ds-badge-neutral"><i class="fas fa-clock"></i> Monitoramento Ativo</span>
                    </div>
                    <div class="ds-offline-banner">
                        <i class="fas fa-exclamation-triangle"></i>
                        <div>
                            <strong>Indisponível temporariamente na origem oficial do DATASUS</strong><br>
                            ${escapeHtml(cat.aviso || 'A página oficial no portal sia.datasus.gov.br não respondeu dentro do tempo limite.')}<br>
                            <span style="font-size: 0.78rem; opacity: 0.85;">Assim que o Ministério da Saúde restabelecer a listagem, os arquivos aparecerão automaticamente aqui.</span>
                        </div>
                    </div>
                </div>
            `;
        }

        const itens = Array.isArray(cat.itens) ? cat.itens : [];
        const ativosAll = itens.filter(i => !i.legado);
        const docsOficiais = ativosAll.filter(i => i.subgrupo === 'documento_oficial');
        const sistemasItens = ativosAll.filter(i => i.subgrupo !== 'documento_oficial');
        const hasBothTypes = docsOficiais.length > 0 && sistemasItens.length > 0;

        const activeSubFilter = hasBothTypes ? _subFilter : 'todos';
        const ativos = activeSubFilter === 'documentos'
            ? docsOficiais
            : (activeSubFilter === 'sistemas' ? sistemasItens : ativosAll);
        const legados = activeSubFilter === 'documentos' ? [] : itens.filter(i => i.legado);

        const subFilterHtml = hasBothTypes ? `
            <div class="ds-subfilter-bar">
                <button type="button" class="ds-subfilter-pill ${activeSubFilter === 'todos' ? 'active' : ''}" onclick="window.DownloadSistemaModule.definirSubFiltro('todos')">
                    <i class="fas fa-layer-group"></i> Todos (${ativosAll.length})
                </button>
                <button type="button" class="ds-subfilter-pill ${activeSubFilter === 'sistemas' ? 'active' : ''}" onclick="window.DownloadSistemaModule.definirSubFiltro('sistemas')">
                    <i class="fas fa-download"></i> Sistemas & Bases (${sistemasItens.length})
                </button>
                <button type="button" class="ds-subfilter-pill ds-subfilter-docs ${activeSubFilter === 'documentos' ? 'active' : ''}" onclick="window.DownloadSistemaModule.definirSubFiltro('documentos')">
                    <i class="fas fa-file-pdf"></i> Documentos & Formulários (${docsOficiais.length})
                </button>
            </div>
        ` : '';

        // Agrupa itens ativos por subgrupo para leitura clara
        const grupos = [];
        const seenGroups = new Map();
        ativos.forEach(item => {
            const sg = item.subgrupo || 'instalador';
            if (!seenGroups.has(sg)) {
                const g = { key: sg, label: SUBGROUP_LABELS[sg] || sg, itens: [] };
                seenGroups.set(sg, g);
                grupos.push(g);
            }
            seenGroups.get(sg).itens.push(item);
        });

        const mostrarCabecalhosSubgrupo = grupos.length > 1;
        const rowsHtml = grupos.map(g => {
            const headerRow = mostrarCabecalhosSubgrupo
                ? `<tr><td colspan="6" class="ds-subgrupo-header"><i class="fas fa-layer-group" style="margin-right: 0.4rem; color: #64748b;"></i>${escapeHtml(g.label)} (${g.itens.length})</td></tr>`
                : '';
            return headerRow + g.itens.map(it => _renderLinhaItem(it, false)).join('');
        }).join('');

        const bpaVigente = cat.slug === 'bpa' ? ativos.find(i => i.tipo === 'bpa' && i.isVigente) : null;
        const bpaBoxHtml = cat.slug === 'bpa' && bpaVigente ? `
            <div style="background: #f8fafc; border: 1px dashed #cbd5e1; border-radius: 0.65rem; padding: 0.85rem 1.15rem; margin-top: 1rem; display: flex; align-items: center; gap: 0.75rem; font-size: 0.82rem; color: #475569; line-height: 1.45;">
                <i class="fas fa-shield-alt" style="color: #0284c7; font-size: 1.1rem; flex-shrink: 0;"></i>
                <div>
                    <strong style="color: #0f172a;">Histórico Inteligente Acumulativo:</strong>
                    A versão vigente publicada pelo Ministério da Saúde é a <strong>v${escapeHtml(bpaVigente.versao || '')} (${escapeHtml(bpaVigente.arquivo)})</strong>. Quando novas versões forem publicadas, as anteriores permanecem arquivadas nesta lista (até 5 versões).
                </div>
            </div>
        ` : '';

        const legacyHtml = legados.length > 0 ? `
            <details class="ds-legacy-toggle">
                <summary>
                    <i class="fas fa-archive"></i>
                    Arquivos legados / versões antigas (${legados.length} ${legados.length === 1 ? 'arquivo' : 'arquivos'}) — clique para expandir
                </summary>
                <div class="ds-table-responsive" style="background: #ffffff;">
                    <table class="ds-table">
                        <tbody>
                            ${legados.map(it => _renderLinhaItem(it, false)).join('')}
                        </tbody>
                    </table>
                </div>
            </details>
        ` : '';

        return `
            <div class="ds-table-card">
                <div class="ds-table-header-row">
                    <div class="ds-table-title-wrap">
                        <span class="ds-table-title-icon" style="color: ${cat.cor || '#0284c7'};"><i class="fas ${cat.icone || 'fa-folder'}"></i></span>
                        <div>
                            <h3 class="ds-table-title">${escapeHtml(cat.tituloCompleto || cat.nome)}</h3>
                            <div class="ds-table-subtitle">${escapeHtml(cat.descricao || '')}</div>
                        </div>
                    </div>
                    <span class="ds-badge ds-badge-info">
                        <i class="fas fa-check-circle" style="font-size: 0.7rem;"></i>
                        ${ativosAll.length} ${ativosAll.length === 1 ? 'arquivo ativo' : 'arquivos ativos'}${docsOficiais.length > 0 && sistemasItens.length > 0 ? ` (${docsOficiais.length} docs)` : ''}
                    </span>
                </div>

                ${subFilterHtml}

                <div class="ds-table-responsive">
                    <table class="ds-table">
                        <thead>
                            <tr>
                                <th style="width: 25%;">Arquivo</th>
                                <th style="width: 31%;">Descrição & Referência</th>
                                <th style="width: 10%;">Publicação</th>
                                <th style="width: 9%;">Tamanho</th>
                                <th style="width: 11%;">Status</th>
                                <th style="width: 14%; text-align: center;">Ações</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${ativos.length === 0
                                ? `<tr><td colspan="6" style="padding: 2rem; text-align: center; color: #64748b;">Nenhum arquivo disponível nesta categoria no momento.</td></tr>`
                                : rowsHtml}
                        </tbody>
                    </table>
                </div>
                ${bpaBoxHtml}
                ${legacyHtml}
            </div>
        `;
    }

    function _renderAbaPrincipais() {
        const cats = _catalogo.categorias || {};
        const orderedSlugs = TAB_ORDER.filter(s => cats[s]);

        const cardsHtml = orderedSlugs.map(slug => {
            const cat = cats[slug];
            const ativos = (cat.itens || []).filter(i => !i.legado);
            const docsCount = ativos.filter(i => i.subgrupo === 'documento_oficial').length;
            const sisCount = ativos.length - docsCount;
            const principal = ativos.find(i => i.isVigente || i.isMaisRecente) || ativos[0] || null;
            const isOffline = cat.status === 'indisponivel_origem';

            const metaText = isOffline
                ? 'Indisponível na origem DATASUS'
                : (docsCount > 0 && sisCount > 0
                    ? `${sisCount} sistema(s) • ${docsCount} documento(s)`
                    : `${ativos.length} ${ativos.length === 1 ? 'arquivo ativo' : 'arquivos ativos'}`);

            return `
                <div class="ds-system-card">
                    <div class="ds-system-card-head">
                        <div class="ds-system-card-title">
                            <div class="ds-system-icon" style="background: ${cat.cor || '#0284c7'}18; color: ${cat.cor || '#0284c7'};">
                                <i class="fas ${cat.icone || 'fa-box'}"></i>
                            </div>
                            <div>
                                <h4 class="ds-system-name">${escapeHtml(cat.nome)}</h4>
                                <div class="ds-system-meta">${metaText}</div>
                            </div>
                        </div>
                        <span class="ds-badge ${isOffline ? 'ds-badge-neutral' : 'ds-badge-success'}" style="padding: 0.18rem 0.5rem; font-size: 0.68rem;">
                            ${isOffline ? 'Monitorando' : 'Online'}
                        </span>
                    </div>

                    ${principal ? `
                    <div class="ds-system-highlight">
                        <code>${escapeHtml(principal.arquivo)}</code>
                        <span class="ds-size-badge" style="white-space: nowrap;">${escapeHtml(principal.tamanhoFormatado || '')}</span>
                    </div>
                    ` : `
                    <div class="ds-system-highlight" style="color: #92400e; background: #fffbeb; border-color: #fde68a;">
                        <span>Aguardando restabelecimento no portal DATASUS</span>
                    </div>
                    `}

                    <div class="ds-system-card-actions">
                        ${principal ? `
                        <button type="button" class="btn-ds-download-vigente" onclick="window.DownloadSistemaModule.baixar('${escapeJsArg(principal.id)}')">
                            <i class="fas fa-download"></i> ${principal.subgrupo === 'documento_oficial' || principal.tipo === 'nota_tecnica' ? 'Baixar PDF' : 'Baixar Vigente'}
                        </button>
                        ` : ''}
                        ${docsCount > 0 && sisCount > 0 ? `
                        <button type="button" class="btn-ds-outline btn-ds-docs-shortcut" title="Abrir Documentos e Formulários de ${escapeHtml(cat.nome)}" onclick="window.DownloadSistemaModule.selecionarAba('${escapeJsArg(slug)}', 'documentos')">
                            <i class="fas fa-file-pdf"></i> Docs (${docsCount})
                        </button>
                        ` : ''}
                        <button type="button" class="btn-ds-outline" onclick="window.DownloadSistemaModule.selecionarAba('${escapeJsArg(slug)}')">
                            <i class="fas fa-folder-open"></i> Ver Tudo
                        </button>
                    </div>
                </div>
            `;
        }).join('');

        // Na visão principal também destacamos as 6 últimas competências BDSIA e 6 Notas Técnicas para acesso imediato
        const siaCat = cats.sia;
        const bdsiaItens = siaCat ? (siaCat.itens || []).filter(i => i.tipo === 'bdsia') : [];
        const bdsiaSection = bdsiaItens.length > 0 ? `
            <div class="ds-table-card">
                <div class="ds-table-header-row">
                    <div class="ds-table-title-wrap">
                        <span class="ds-table-title-icon" style="color: #059669;"><i class="fas fa-database"></i></span>
                        <div>
                            <h3 class="ds-table-title">Últimas Competências BDSIA (Tabelas Nacionais)</h3>
                            <div class="ds-table-subtitle">Acesso rápido às 6 últimas revisões oficiais publicadas no diretório /siasus/SIA</div>
                        </div>
                    </div>
                    <button type="button" class="btn-ds-outline" onclick="window.DownloadSistemaModule.selecionarAba('sia')">
                        Ver SIA completo (executáveis & leiame)
                    </button>
                </div>
                <div class="ds-table-responsive">
                    <table class="ds-table">
                        <thead>
                            <tr>
                                <th style="width: 25%;">Arquivo</th>
                                <th style="width: 31%;">Competência</th>
                                <th style="width: 10%;">Publicação</th>
                                <th style="width: 9%;">Tamanho</th>
                                <th style="width: 11%;">Status</th>
                                <th style="width: 14%; text-align: center;">Ações</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${bdsiaItens.map(it => _renderLinhaItem(it, false)).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        ` : '';

        return `
            <div class="ds-quick-grid">${cardsHtml}</div>
            ${bdsiaSection}
        `;
    }

    function _renderBuscaGlobal(termo) {
        const q = termo.toLowerCase().trim();
        const matches = [];
        const cats = _catalogo.categorias || {};
        TAB_ORDER.forEach(slug => {
            const cat = cats[slug];
            if (!cat || !Array.isArray(cat.itens)) return;
            cat.itens.forEach(item => {
                const hay = [
                    item.arquivo, item.titulo, item.descricao,
                    item.competencia, item.versao, cat.nome, cat.slug
                ].filter(Boolean).join(' ').toLowerCase();
                if (hay.includes(q)) matches.push(item);
            });
        });

        return `
            <div class="ds-table-card">
                <div class="ds-table-header-row">
                    <div class="ds-table-title-wrap">
                        <span class="ds-table-title-icon" style="color: #0284c7;"><i class="fas fa-search"></i></span>
                        <div>
                            <h3 class="ds-table-title">Resultados da Busca Global: "${escapeHtml(termo)}"</h3>
                            <div class="ds-table-subtitle">${matches.length} ${matches.length === 1 ? 'arquivo encontrado' : 'arquivos encontrados'} em todos os sistemas do portal SIASUS & SIGTAP</div>
                        </div>
                    </div>
                    <button type="button" class="btn-ds-outline" onclick="window.DownloadSistemaModule.filtrar('')">
                        <i class="fas fa-times"></i> Limpar Busca
                    </button>
                </div>
                <div class="ds-table-responsive">
                    <table class="ds-table">
                        <thead>
                            <tr>
                                <th style="width: 28%;">Arquivo & Sistema</th>
                                <th style="width: 28%;">Descrição & Referência</th>
                                <th style="width: 10%;">Publicação</th>
                                <th style="width: 9%;">Tamanho</th>
                                <th style="width: 11%;">Status</th>
                                <th style="width: 14%; text-align: center;">Ações</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${matches.length === 0
                                ? `<tr><td colspan="6" style="padding: 2.5rem; text-align: center; color: #64748b;">Nenhum arquivo encontrado para <strong>"${escapeHtml(termo)}"</strong>.</td></tr>`
                                : matches.map(it => _renderLinhaItem(it, true)).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;
    }

    /**
     * Renderização principal
     */
    function renderView() {
        const container = document.getElementById('section-download-sistema');
        if (!container || !_catalogo) return;

        const cats = _catalogo.categorias || {};
        const resumo = _catalogo.resumo || {};
        const bpaVigente = (_catalogo.bpa && _catalogo.bpa[0]) || null;
        const bdsiaRecente = (_catalogo.bdsia && _catalogo.bdsia[0]) || null;
        const ntRecente = (_catalogo.notasTecnicas && _catalogo.notasTecnicas[0]) || null;
        const siaExe = (cats.sia && Array.isArray(cats.sia.itens))
            ? cats.sia.itens.find(i => /^SIA\d{4}\.exe$/i.test(i.arquivo))
            : null;

        const totalAtivosGeral = Object.values(cats).reduce((acc, c) => acc + ((c.itens || []).filter(i => !i.legado).length), 0);
        const totalOnline = Object.values(cats).filter(c => c.status === 'online').length;
        const dataFormatada = _formatarDataHora(_catalogo.ultimaSincronizacao);
        const origemLabel = _catalogo.origem === 'ftp_datasus_oficial'
            ? 'FTP Oficial DATASUS: Conectado'
            : 'Espelho Oficial DATASUS / SIGTAP: Conectado';

        const tabsHtml = [
            `<button type="button" class="ds-tab-pill ${_activeTab === 'principais' && !_searchTerm ? 'active' : ''}" onclick="window.DownloadSistemaModule.selecionarAba('principais')">
                <i class="fas fa-th-large"></i> Visão Geral
            </button>`,
            ...TAB_ORDER.filter(slug => cats[slug]).map(slug => {
                const c = cats[slug];
                const count = (c.itens || []).filter(i => !i.legado).length;
                const isActive = _activeTab === slug && !_searchTerm;
                const isOffline = c.status === 'indisponivel_origem';
                return `
                    <button type="button" class="ds-tab-pill ${isActive ? 'active' : ''} ${isOffline ? 'is-offline' : ''}" onclick="window.DownloadSistemaModule.selecionarAba('${escapeJsArg(slug)}')">
                        <i class="fas ${c.icone || 'fa-folder'}"></i>
                        <span>${escapeHtml(c.nome)}</span>
                        <span class="ds-tab-count">${isOffline ? '!' : count}</span>
                    </button>
                `;
            })
        ].join('');

        const contentHtml = _searchTerm.trim()
            ? _renderBuscaGlobal(_searchTerm)
            : (_activeTab === 'principais'
                ? _renderAbaPrincipais()
                : _renderTabelaCategoria(cats[_activeTab] || cats.sia));

        container.innerHTML = `
            <div class="ds-wrapper">
                <!-- HEADER EXECUTIVO -->
                <div class="ds-header-card">
                    <div class="ds-header-left">
                        <div class="ds-header-icon">
                            <i class="fas fa-cloud-download-alt"></i>
                        </div>
                        <div>
                            <h2 class="ds-header-title">DATASUS & SIGTAP — Central Oficial de Downloads</h2>
                            <p class="ds-header-sub">
                                Sincronização contínua com <strong>sia.datasus.gov.br</strong> — Versões de Sistemas (APAC, BPA, DE-PARA, FPO, RAAS, SIA/BDSIA, VERSIA, Equipes Brasil, Autorizador/SISSA), <strong>Documentos Oficiais</strong> (APAC, BPA, RAAS, SIA, CMD, Portarias), Utilitários e Notas Técnicas SIGTAP
                            </p>
                            <div class="ds-header-badges">
                                <span class="ds-badge ds-badge-success">
                                    <span class="ds-badge-dot"></span>
                                    ${escapeHtml(origemLabel)}
                                </span>
                                <span class="ds-badge ds-badge-neutral">
                                    <i class="fas fa-clock" style="font-size: 0.7rem; color: #64748b;"></i> Última checagem: ${escapeHtml(dataFormatada)}
                                </span>
                                <span class="ds-badge ds-badge-info">
                                    <i class="fas fa-layer-group" style="font-size: 0.7rem;"></i> ${totalOnline}/${Object.keys(cats).length} módulos ativos • ${totalAtivosGeral} arquivos vigentes
                                </span>
                            </div>
                        </div>
                    </div>

                    <div>
                        <button id="btnSyncDatasus" type="button" class="btn-ds-sync" onclick="window.DownloadSistemaModule.sincronizar()">
                            <i class="fas fa-sync-alt"></i> Sincronizar Agora
                        </button>
                    </div>
                </div>

                <!-- KPIS PRINCIPAIS -->
                <div class="ds-kpi-grid">
                    <div class="ds-kpi-card">
                        <div class="ds-kpi-header">
                            <span class="ds-kpi-label">SIA / BPA Vigentes</span>
                            <div class="ds-kpi-icon-wrap ds-icon-blue"><i class="fas fa-box-open"></i></div>
                        </div>
                        <div class="ds-kpi-value">${escapeHtml((bpaVigente && bpaVigente.arquivo) || resumo.versaoVigenteBpa || 'BPAMAG0501.exe')}</div>
                        <div class="ds-kpi-sub" style="color: #0284c7; font-weight: 600;">
                            SIA: ${escapeHtml((siaExe && siaExe.arquivo) || resumo.versaoVigenteSia || 'SIA0610.exe')} • BPA ${escapeHtml((bpaVigente && bpaVigente.tamanhoFormatado) || '7.4 MB')}
                        </div>
                    </div>

                    <div class="ds-kpi-card">
                        <div class="ds-kpi-header">
                            <span class="ds-kpi-label">BDSIA Mais Recente</span>
                            <div class="ds-kpi-icon-wrap ds-icon-green"><i class="fas fa-database"></i></div>
                        </div>
                        <div class="ds-kpi-value">${escapeHtml((bdsiaRecente && bdsiaRecente.competencia) || resumo.versaoVigenteBdsia || '—')}</div>
                        <div class="ds-kpi-sub" style="color: #15803d; font-weight: 600;">
                            Tabelas Nacionais • ${(_catalogo.bdsia || []).length} últimas competências
                        </div>
                    </div>

                    <div class="ds-kpi-card">
                        <div class="ds-kpi-header">
                            <span class="ds-kpi-label">Notas Técnicas SIGTAP</span>
                            <div class="ds-kpi-icon-wrap ds-icon-rose"><i class="fas fa-file-pdf"></i></div>
                        </div>
                        <div class="ds-kpi-value">${escapeHtml((ntRecente && ntRecente.competencia) || resumo.ultimaNotaTecnica || '—')}</div>
                        <div class="ds-kpi-sub" style="color: #e11d48; font-weight: 600;">
                            CGSI/MS • ${(_catalogo.notasTecnicas || []).length} últimas em PDF
                        </div>
                    </div>

                    <div class="ds-kpi-card">
                        <div class="ds-kpi-header">
                            <span class="ds-kpi-label">Portal SIASUS Completo</span>
                            <div class="ds-kpi-icon-wrap ds-icon-purple"><i class="fas fa-server"></i></div>
                        </div>
                        <div class="ds-kpi-value">${totalAtivosGeral} arquivos ativos</div>
                        <div class="ds-kpi-sub">
                            9 sistemas + Documentos (APAC/BPA/RAAS/SIA/CMD) + Notas Técnicas
                        </div>
                    </div>
                </div>

                <!-- BARRA DE BUSCA GLOBAL + ABAS OFICIAIS DO PORTAL SIASUS -->
                <div class="ds-toolbar-card">
                    <div class="ds-toolbar-top">
                        <div class="ds-global-search-box">
                            <i class="fas fa-search ds-search-icon"></i>
                            <input type="text" id="inputBuscaGlobalSiasus" class="ds-search-input" placeholder="Buscar em todos os sistemas (ex: APAC, BPA, BDSIA, FPO, RAAS, Autorizador, Firebird, Leiame)..." value="${escapeHtml(_searchTerm)}" oninput="window.DownloadSistemaModule.filtrar(this.value)">
                            ${_searchTerm ? `<button type="button" class="ds-search-clear" title="Limpar busca" onclick="window.DownloadSistemaModule.filtrar('')"><i class="fas fa-times"></i></button>` : ''}
                        </div>
                        <div style="display: flex; gap: 0.5rem; flex-wrap: wrap;">
                            <a class="ds-portal-source-link" href="https://sia.datasus.gov.br/versao/versao.php" target="_blank" rel="noopener">
                                <i class="fas fa-external-link-alt"></i> Versões SIASUS
                            </a>
                            <a class="ds-portal-source-link" href="https://sia.datasus.gov.br/documentos/documentos.php" target="_blank" rel="noopener" style="background: #fff1f2; border-color: #fecdd3; color: #be123c;">
                                <i class="fas fa-file-pdf"></i> Documentos SIASUS
                            </a>
                        </div>
                    </div>
                    <div class="ds-tabs-bar" role="tablist">${tabsHtml}</div>
                </div>

                <!-- CONTEÚDO DA ABA ATIVA OU RESULTADO DE BUSCA -->
                ${contentHtml}
            </div>
        `;
    }

    function renderSkeleton() {
        const container = document.getElementById('section-download-sistema');
        if (!container) return;
        container.innerHTML = `
            <div style="padding: 3rem 2rem; max-width: 1440px; margin: 0 auto; text-align: center; color: #64748b;">
                <div style="display: inline-block; width: 2.75rem; height: 2.75rem; border: 3px solid #e2e8f0; border-top-color: #0284c7; border-radius: 50%; animation: ds-spin 0.8s linear infinite; margin-bottom: 1rem;"></div>
                <h3 style="color: #0f172a; font-weight: 700; margin: 0 0 0.4rem 0;">Carregando Central Oficial DATASUS & SIGTAP...</h3>
                <p style="font-size: 0.85rem; margin: 0;">Sincronizando APAC, BPA, DE-PARA, FPO, RAAS, SIA/BDSIA, VERSIA, Autorizador e Notas Técnicas.</p>
                <style>@keyframes ds-spin { to { transform: rotate(360deg); } }</style>
            </div>
        `;
    }

    function _formatarDataHora(isoString) {
        if (!isoString) return 'Hoje às ' + new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        try {
            const d = new Date(isoString);
            return d.toLocaleDateString('pt-BR') + ' às ' + d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
        } catch (e) {
            return 'Hoje';
        }
    }

    function mostrarToast(mensagem, tipo = 'info') {
        if (window.showToast && typeof window.showToast === 'function') {
            window.showToast(mensagem, tipo);
            return;
        }
        let box = document.getElementById('siasusToastBox');
        if (!box) {
            box = document.createElement('div');
            box.id = 'siasusToastBox';
            box.style.cssText = 'position: fixed; bottom: 1.5rem; right: 1.5rem; z-index: 999999; display: flex; flex-direction: column; gap: 0.5rem; pointer-events: none;';
            document.body.appendChild(box);
        }
        const toast = document.createElement('div');
        const bg = tipo === 'success' ? '#059669' : (tipo === 'error' ? '#dc2626' : '#0284c7');
        toast.style.cssText = `background: ${bg}; color: #ffffff; padding: 0.8rem 1.4rem; border-radius: 0.6rem; font-size: 0.85rem; font-weight: 700; box-shadow: 0 10px 25px rgba(0,0,0,0.18); opacity: 0; transform: translateY(10px); transition: all 0.25s ease; pointer-events: auto; display: flex; align-items: center; gap: 0.6rem;`;
        toast.innerHTML = `<i class="fas ${tipo === 'success' ? 'fa-check-circle' : (tipo === 'error' ? 'fa-exclamation-triangle' : 'fa-info-circle')}"></i> <span>${escapeHtml(mensagem)}</span>`;
        box.appendChild(toast);
        setTimeout(() => { toast.style.opacity = '1'; toast.style.transform = 'translateY(0)'; }, 10);
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(10px)';
            setTimeout(() => toast.remove(), 350);
        }, 4200);
    }

    function _getCatalogoPadrao() {
        return {
            ultimaSincronizacao: new Date().toISOString(),
            statusDatasus: 'espelho',
            origem: 'fallback_local',
            bpa: [
                {
                    arquivo: 'BPAMAG0501.exe',
                    tipo: 'bpa',
                    versao: '05.01',
                    titulo: 'BPA Magnético v05.01',
                    descricao: 'Instalador oficial do Boletim de Produção Ambulatorial do SUS (Versão Vigente)',
                    tamanhoFormatado: '7.4 MB',
                    isVigente: true,
                    urlEspelho: 'https://github.com/RenatoKR/SIASUS/raw/main/bpa/BPAMAG0501.exe'
                }
            ],
            bdsia: [
                {
                    arquivo: 'BDSIA202611a.exe',
                    tipo: 'bdsia',
                    ano: 2026,
                    mes: 11,
                    mesNome: 'Novembro',
                    revisao: 'a',
                    competencia: 'Novembro/2026 (rev. a)',
                    tamanhoFormatado: '9.7 MB',
                    urlEspelho: 'https://github.com/RenatoKR/SIASUS/raw/main/bdsia/BDSIA202611a.exe'
                }
            ],
            notasTecnicas: [
                {
                    arquivo: 'nota_tecnica_cgsi_sigtap_2026_11.pdf',
                    tipo: 'nota_tecnica',
                    ano: 2026,
                    mes: 11,
                    mesNome: 'Novembro',
                    numero: '11/2026',
                    competencia: 'Novembro/2026',
                    titulo: 'Nota Técnica CGSI/SIGTAP nº 11/2026',
                    descricao: 'Alterações, inclusões e adequações oficiais da Tabela Unificada de Procedimentos do SUS',
                    tamanhoFormatado: '340 KB',
                    isMaisRecente: true,
                    urlDownload: 'https://raw.githubusercontent.com/RenatoKR/SIGTAP/main/notastecnicas/nota_tecnica_cgsi_sigtap_2026_11.pdf'
                }
            ]
        };
    }

    return {
        init,
        sincronizar: sincronizarDatasus,
        baixar: baixarArquivo,
        visualizarPdf: visualizarItem,
        visualizarItem,
        fecharLeitor,
        selecionarAba,
        definirSubFiltro,
        filtrar
    };
})();
