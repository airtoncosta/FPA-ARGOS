/**
 * FPA ARGOS — BpaEditorModule
 * Controlador de interface do menu "Editor BPA".
 * Permite importar arquivo .TXT/.OUT (local ou de Produções BPA),
 * visualizar e editar todos os campos (individual e em lote), revisar
 * todas as edições realizadas e exportar novo .TXT ANSI/Latin-1 oficial.
 */
(function (root) {
    'use strict';

    const PAGE_SIZE = 50;

    const SELECT_LABELS = {
        sexo: [
            { value: 'M', label: 'M — Masculino' },
            { value: 'F', label: 'F — Feminino' }
        ],
        caraterAtendimento: [
            { value: '01', label: '01 — Eletivo' },
            { value: '02', label: '02 — Urgência / Emergência' },
            { value: '03', label: '03 — Acidente de Trânsito' }
        ],
        racaCor: [
            { value: '01', label: '01 — Branca' },
            { value: '02', label: '02 — Preta' },
            { value: '03', label: '03 — Parda' },
            { value: '04', label: '04 — Amarela' },
            { value: '05', label: '05 — Indígena' },
            { value: '99', label: '99 — Sem Informação' }
        ],
        semCpfFlag: [
            { value: ' ', label: "' ' — Possui CPF informado" },
            { value: 'S', label: 'S — Pessoa sem CPF / Reg. Civil (usa CNS)' }
        ],
        situacaoRua: [
            { value: ' ', label: "' ' — Não / Padrão" },
            { value: 'S', label: 'S — Sim (Situação de Rua)' },
            { value: 'N', label: 'N — Não' }
        ]
    };

    const GROUP_META = [
        { key: 'estabelecimento', title: 'Estabelecimento & Competência', icon: 'fa-hospital' },
        { key: 'profissional', title: 'Profissional, Folha & Serviço', icon: 'fa-user-md' },
        { key: 'atendimento', title: 'Procedimento & Atendimento', icon: 'fa-stethoscope' },
        { key: 'paciente', title: 'Paciente & Documentos', icon: 'fa-id-card' },
        { key: 'endereco', title: 'Endereço & Contato', icon: 'fa-map-marker-alt' },
        { key: 'sistema', title: 'Campos Reservados do Sistema', icon: 'fa-cog' }
    ];

    const BATCH_FIELDS = [
        { key: 'cnes', label: 'CNES Estabelecimento (7 dígitos)' },
        { key: 'competencia', label: 'Competência (AAAAMM)' },
        { key: 'cnsProfissional', label: 'CNS do Profissional (15 dígitos)' },
        { key: 'cbo', label: 'CBO do Profissional (6 dígitos)' },
        { key: 'folha', label: 'Número da Folha (001–999)' },
        { key: 'procedimento', label: 'Procedimento SIGTAP (10 dígitos)' },
        { key: 'servico', label: 'Serviço Especializado (3 dígitos)' },
        { key: 'classificacao', label: 'Classificação do Serviço (3 dígitos)' },
        { key: 'caraterAtendimento', label: 'Caráter Atendimento (01/02/03)' },
        { key: 'municipioIbge', label: 'Município IBGE (6 dígitos)' },
        { key: 'racaCor', label: 'Raça / Cor (01/02/03/04/05/99)' },
        { key: 'cep', label: 'CEP (8 dígitos)' },
        { key: 'codigoLogradouro', label: 'Código Logradouro (ex: 081)' },
        { key: 'bairro', label: 'Bairro' },
        { key: 'semCpfFlag', label: "Pessoa sem CPF / Byte 351 (' ' ou 'S')" },
        { key: 'situacaoRua', label: "Situação de Rua (' ', 'S' ou 'N')" }
    ];

    function esc(str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    const BpaEditorModule = {
        initialized: false,
        state: null,
        validation: null,
        sigtapServicesCache: {},
        fileName: '',
        selectedRowIds: new Set(),
        drawerRowId: null,
        page: 1,
        filters: {
            folha: '',
            profissional: '',
            procedimento: '',
            status: 'all',
            search: ''
        },
        exportMode: 'IMPORT',

        async init() {
            this.bindEvents();
            await this.populateCloudProducoes();
            if (this.state) {
                this.renderWorkspace();
            }
        },

        bindEvents() {
            if (this.initialized) return;
            this.initialized = true;

            const dropzone = document.getElementById('editorBpaDropzone');
            const fileInput = document.getElementById('editorBpaFileInput');
            if (dropzone && fileInput) {
                dropzone.addEventListener('click', (e) => {
                    if (e.target === fileInput) return;
                    fileInput.click();
                });
                const btnSelect = dropzone.querySelector('button');
                if (btnSelect) {
                    btnSelect.addEventListener('click', (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        fileInput.click();
                    });
                }
                fileInput.addEventListener('change', (e) => {
                    if (e.target.files && e.target.files[0]) {
                        this.loadLocalFile(e.target.files[0]);
                        e.target.value = '';
                    }
                });
                ['dragenter', 'dragover'].forEach(ev => {
                    dropzone.addEventListener(ev, (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        dropzone.classList.add('dragover');
                    });
                });
                ['dragleave', 'drop'].forEach(ev => {
                    dropzone.addEventListener(ev, (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        dropzone.classList.remove('dragover');
                    });
                });
                dropzone.addEventListener('drop', (e) => {
                    const files = e.dataTransfer?.files;
                    if (files && files[0]) this.loadLocalFile(files[0]);
                });
            }

            const btnLoadCloud = document.getElementById('btnEditorBpaLoadCloud');
            if (btnLoadCloud) {
                btnLoadCloud.addEventListener('click', () => this.loadSelectedCloudProducao());
            }

            const onFilterChange = () => {
                this.page = 1;
                this.renderTable();
            };
            const mapFilters = [
                ['editorBpaFilterFolha', 'folha', 'change'],
                ['editorBpaFilterProf', 'profissional', 'change'],
                ['editorBpaFilterProc', 'procedimento', 'change'],
                ['editorBpaFilterStatus', 'status', 'change'],
                ['editorBpaSearch', 'search', 'input']
            ];
            for (const [id, key, ev] of mapFilters) {
                const el = document.getElementById(id);
                if (el) {
                    el.addEventListener(ev, (e) => {
                        this.filters[key] = e.target.value;
                        onFilterChange();
                    });
                }
            }

            const btnSelectFiltered = document.getElementById('btnEditorBpaSelectFiltered');
            if (btnSelectFiltered) {
                btnSelectFiltered.addEventListener('click', () => this.toggleSelectFiltered());
            }
            const btnBatch = document.getElementById('btnEditorBpaBatch');
            if (btnBatch) {
                btnBatch.addEventListener('click', () => this.openBatchModal());
            }
            const btnRepair = document.getElementById('btnEditorBpaRepair');
            if (btnRepair) {
                btnRepair.addEventListener('click', () => this.handleRepairLayout());
            }
            const btnRenumber = document.getElementById('btnEditorBpaRenumber');
            if (btnRenumber) {
                btnRenumber.addEventListener('click', () => this.handleRenumberFolhas());
            }
            const btnRevertAll = document.getElementById('btnEditorBpaRevertAll');
            if (btnRevertAll) {
                btnRevertAll.addEventListener('click', () => this.handleRevertAll());
            }
            const btnReviewExport = document.getElementById('btnEditorBpaReviewExport');
            if (btnReviewExport) {
                btnReviewExport.addEventListener('click', () => this.openDiffModal());
            }

            const chkPage = document.getElementById('editorBpaCheckPage');
            if (chkPage) {
                chkPage.addEventListener('change', (e) => this.toggleSelectPage(e.target.checked));
            }

            // Drawer buttons
            document.getElementById('btnCloseEditorBpaDrawer')?.addEventListener('click', () => this.closeDrawer());
            document.getElementById('btnEditorBpaDrawerDone')?.addEventListener('click', () => this.closeDrawer());
            document.getElementById('btnEditorBpaDrawerRevert')?.addEventListener('click', () => this.revertDrawerRecord());

            document.getElementById('editorCardErros')?.addEventListener('click', () => {
                const statusEl = document.getElementById('editorBpaFilterStatus');
                const nextStatus = (this.validation?.totalErrors || 0) > 0 ? 'errors' : ((this.validation?.totalWarnings || 0) > 0 ? 'warnings' : 'all');
                this.filters.status = this.filters.status === nextStatus ? 'all' : nextStatus;
                if (statusEl) statusEl.value = this.filters.status;
                this.page = 1;
                this.renderTable();
            });
            document.getElementById('editorCardEditados')?.addEventListener('click', () => {
                const statusEl = document.getElementById('editorBpaFilterStatus');
                this.filters.status = this.filters.status === 'edited' ? 'all' : 'edited';
                if (statusEl) statusEl.value = this.filters.status;
                this.page = 1;
                this.renderTable();
            });

            // Batch Modal buttons
            document.getElementById('btnCloseEditorBpaLote')?.addEventListener('click', () => this.closeModal('modalEditorBpaLote'));
            document.getElementById('btnCancelEditorBpaLote')?.addEventListener('click', () => this.closeModal('modalEditorBpaLote'));
            document.getElementById('btnApplyEditorBpaLote')?.addEventListener('click', () => this.applyBatchModal());
            document.getElementById('editorBpaLoteScope')?.addEventListener('change', () => this.updateBatchTargetPreview());
            document.getElementById('editorBpaLoteField')?.addEventListener('change', () => this.updateBatchValueControl());

            // Diff / Export Modal buttons
            document.getElementById('btnCloseEditorBpaDiff')?.addEventListener('click', () => this.closeModal('modalEditorBpaDiff'));
            document.getElementById('btnCancelEditorBpaDiff')?.addEventListener('click', () => this.closeModal('modalEditorBpaDiff'));
            document.getElementById('btnConfirmExportBpaTxt')?.addEventListener('click', () => this.confirmAndDownloadTxt());
            document.querySelectorAll('input[name="editorBpaExportMode"]').forEach(radio => {
                radio.addEventListener('change', (e) => {
                    this.exportMode = e.target.value === 'REMESSA' ? 'REMESSA' : 'IMPORT';
                    this.renderDiffModalContent();
                });
            });
        },

        async populateCloudProducoes() {
            const sel = document.getElementById('editorBpaCloudSelect');
            if (!sel) return;
            const bpaMod = root.BpaModule;
            if (!bpaMod) {
                sel.innerHTML = '<option value="">Módulo Produções BPA indisponível</option>';
                return;
            }
            if ((!Array.isArray(bpaMod.producoes) || !bpaMod.producoes.length) && typeof bpaMod.loadProducoes === 'function') {
                try { await bpaMod.loadProducoes(); } catch (_e) { /* mantém offline */ }
            }
            const list = typeof bpaMod.getAccessibleProducoes === 'function' ? bpaMod.getAccessibleProducoes() : [];
            const withContent = list.filter(p => p && p.conteudo_arquivo);
            if (!withContent.length) {
                sel.innerHTML = '<option value="">Nenhuma produção com conteúdo salvo encontrada</option>';
                return;
            }
            sel.innerHTML = '<option value="">Selecione uma produção enviada...</option>' +
                withContent.map(p => `<option value="${esc(p.id)}">${esc(p.estabelecimento_nome || p.cnes)} — ${esc(p.competencia)} (${esc(p.nome_arquivo)})</option>`).join('');
        },

        loadLocalFile(file) {
            const ext = String(file.name || '').split('.').pop().toUpperCase();
            const allowed = ['TXT', 'OUT', 'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN', 'JUL', 'AGO', 'SET', 'NOV', 'DEZ'];
            if (!allowed.includes(ext)) {
                alert('Formato inválido. Envie um arquivo .TXT ou remessa (.OUT, .SET, .JAN-.DEZ).');
                return;
            }
            const reader = new FileReader();
            reader.onload = async (ev) => {
                await this.loadTextContent(file.name, ev.target.result);
            };
            reader.onerror = () => alert('Não foi possível ler o arquivo selecionado.');
            reader.readAsText(file, 'ISO-8859-1');
        },

        async loadSelectedCloudProducao() {
            const sel = document.getElementById('editorBpaCloudSelect');
            const id = sel?.value;
            if (!id || !root.BpaModule) return;
            const prod = root.BpaModule.getAccessibleProducoes().find(p => p.id === id);
            if (!prod || !prod.conteudo_arquivo) {
                alert('Conteúdo do arquivo não encontrado para esta produção.');
                return;
            }
            await this.loadTextContent(prod.nome_arquivo || 'PRODUCAO_BPA.txt', prod.conteudo_arquivo);
        },

        async loadTextContent(fileName, rawText) {
            if (!root.BpaEditorCore) {
                alert('Motor BpaEditorCore não carregado.');
                return;
            }
            this.fileName = fileName || 'PRODUCAO_BPA.txt';
            this.state = root.BpaEditorCore.parseFile(rawText);
            this.selectedRowIds.clear();
            this.drawerRowId = null;
            this.page = 1;
            this.filters = { folha: '', profissional: '', procedimento: '', status: 'all', search: '' };
            this.exportMode = 'IMPORT';

            const comp = this.state.header?.competencia;
            if (root.BpaModule && typeof root.BpaModule.loadCnesBase === 'function') {
                try { await root.BpaModule.loadCnesBase(comp); } catch (_e) { /* segue com cache atual */ }
            }

            this.recomputeValidation();
            this.populateFilterSelects();
            this.renderWorkspace();
            this.toast(`Arquivo "${this.fileName}" carregado (${this.state.records.length} registros).`, 'success');
            this.loadSigtapServicesForRecords(this.state.records);
        },

        async loadSigtapServicesForRecords(records) {
            if (typeof fetch !== 'function' || !Array.isArray(records) || !records.length) return;
            const pending = [];
            const seen = new Set();
            for (const r of records) {
                const proc = String(r.fields?.procedimento || '').replace(/\D/g, '');
                const comp = String(r.fields?.competencia || '').replace(/\D/g, '');
                if (!/^\d{10}$/.test(proc) || !/^\d{6}$/.test(comp)) continue;
                const key = `${comp}:${proc}`;
                if (seen.has(key) || this.sigtapServicesCache[key]?.loaded) continue;
                seen.add(key);
                pending.push({ key, proc, comp });
            }
            if (!pending.length) return;

            let updated = false;
            await Promise.all(pending.map(async ({ key, proc, comp }) => {
                try {
                    const allRows = [];
                    let url = `/api/v1/sigtap/procedimentos/${proc}/servicos/?competencia=${comp}&page_size=200`;
                    let safety = 0;
                    while (url && safety < 5) {
                        safety++;
                        const res = await fetch(url);
                        if (!res.ok) return;
                        const data = await res.json();
                        if (!Array.isArray(data.results)) return;
                        allRows.push(...data.results);
                        url = data.next || null;
                    }
                    const servicos = allRows
                        .map(x => ({
                            servico: String(x.servico_classificacao?.co_servico || '').trim().padStart(3, '0'),
                            classificacao: String(x.servico_classificacao?.co_classificacao || '').trim().padStart(3, '0'),
                            nomeServico: x.servico_classificacao?.no_servico || '',
                            nomeClassificacao: x.servico_classificacao?.no_classificacao || ''
                        }))
                        .filter(s => /^\d{3}$/.test(s.servico) && /^\d{3}$/.test(s.classificacao));
                    this.sigtapServicesCache[key] = { loaded: true, servicos };
                    updated = true;
                } catch (_e) { /* mantém sem bloqueio se offline */ }
            }));

            if (updated && this.state) {
                this.recomputeValidation();
                this.renderKpis();
                this.renderTable();
                if (this.drawerRowId) {
                    const rec = this.state.records.find(r => r.rowId === this.drawerRowId);
                    if (rec) this.renderDrawer(rec);
                }
            }
        },

        recomputeValidation() {
            if (!this.state) return;
            this.validation = root.BpaEditorCore.validateAll(this.state.records, this.sigtapServicesCache);
        },

        resolveUnitName(cnes) {
            const clean = String(cnes || '').replace(/\D/g, '');
            if (!clean) return 'CNES NÃO INFORMADO';
            const bpaMod = root.BpaModule;
            if (bpaMod && typeof bpaMod.getUnidadesSistema === 'function') {
                const u = bpaMod.getUnidadesSistema().find(x => String(x.cnes || '').replace(/\D/g, '') === clean);
                if (u?.nome) return u.nome;
            }
            if (root.CNES_METADATA_BACABAL && root.CNES_METADATA_BACABAL[clean]) {
                const m = root.CNES_METADATA_BACABAL[clean];
                return m.nomeFantasia || m.razaoSocial || `CNES ${clean}`;
            }
            const base = bpaMod?.cnesBaseCache;
            if (base && Array.isArray(base.estabelecimentos)) {
                const est = base.estabelecimentos.find(e => String(e.cnes || '').replace(/\D/g, '') === clean);
                if (est) return est.nomeFantasia || est.nome || est.razaoSocial || `CNES ${clean}`;
            }
            return `CNES ${clean}`;
        },

        resolveProfName(cns, cnes) {
            const clean = String(cns || '').replace(/\D/g, '');
            if (!clean) return '';
            const comp = this.state?.header?.competencia || '';
            if (root.BpaModule && typeof root.BpaModule.lookupProfissional === 'function') {
                const info = root.BpaModule.lookupProfissional(clean, cnes, comp);
                if (info?.nome) return info.nome;
            }
            return '';
        },

        resolveProcDesc(procCode) {
            const clean = String(procCode || '').replace(/\D/g, '');
            if (clean.length !== 10) return '';
            if (typeof root.getSigtapProcedimento === 'function') {
                const p = root.getSigtapProcedimento(clean);
                if (p?.nome) return p.nome;
            }
            if (root.SIGTAP && root.SIGTAP[clean]) return root.SIGTAP[clean];
            return '';
        },

        resolveCboDesc(cboCode) {
            const clean = String(cboCode || '').trim();
            if (root.CBO_DICTIONARY && root.CBO_DICTIONARY[clean]) return root.CBO_DICTIONARY[clean];
            return '';
        },

        isRecordEdited(rec) {
            const schema = rec.recordType === '02' ? root.BpaEditorCore.BPA_C_FIELDS : root.BpaEditorCore.BPA_I_FIELDS;
            return schema.some(s => (rec.originalFields[s.key] ?? '') !== (rec.fields[s.key] ?? ''));
        },

        getFilteredRecords() {
            if (!this.state) return [];
            const search = this.filters.search.trim().toLowerCase();
            return this.state.records.filter(rec => {
                const f = rec.fields;
                if (this.filters.folha && f.folha !== this.filters.folha) return false;
                if (this.filters.profissional && f.cnsProfissional !== this.filters.profissional) return false;
                if (this.filters.procedimento && f.procedimento !== this.filters.procedimento) return false;
                const issues = this.validation?.errorsByRowId?.[rec.rowId] || [];
                const hasError = issues.some(x => x.severity === 'error');
                const hasWarning = issues.some(x => x.severity === 'warning');
                const edited = this.isRecordEdited(rec);
                if (this.filters.status === 'errors' && !hasError) return false;
                if (this.filters.status === 'warnings' && (hasError || !hasWarning)) return false;
                if (this.filters.status === 'edited' && !edited) return false;
                if (search) {
                    const profName = this.resolveProfName(f.cnsProfissional, f.cnes).toLowerCase();
                    const hay = `${f.nomePaciente || ''} ${f.cpfPaciente || ''} ${f.cnsPaciente || ''} ${f.folha} ${f.procedimento} ${f.cnsProfissional || ''} ${profName}`.toLowerCase();
                    if (!hay.includes(search)) return false;
                }
                return true;
            });
        },

        populateFilterSelects() {
            if (!this.state) return;
            const records = this.state.records;
            const folhas = [...new Set(records.map(r => r.fields.folha).filter(Boolean))].sort();
            const profs = [...new Set(records.map(r => r.fields.cnsProfissional).filter(Boolean))];
            const procs = [...new Set(records.map(r => r.fields.procedimento).filter(Boolean))].sort();

            const selFolha = document.getElementById('editorBpaFilterFolha');
            if (selFolha) {
                selFolha.innerHTML = '<option value="">Todas as Folhas</option>' +
                    folhas.map(fl => `<option value="${esc(fl)}">Folha ${esc(fl)}</option>`).join('');
            }
            const selProf = document.getElementById('editorBpaFilterProf');
            if (selProf) {
                const firstCnes = records[0]?.fields?.cnes || '';
                selProf.innerHTML = '<option value="">Todos os Profissionais</option>' +
                    profs.map(cns => {
                        const nm = this.resolveProfName(cns, firstCnes);
                        return `<option value="${esc(cns)}">${esc(nm ? `${nm} (${cns})` : cns)}</option>`;
                    }).join('');
            }
            const selProc = document.getElementById('editorBpaFilterProc');
            if (selProc) {
                selProc.innerHTML = '<option value="">Todos os Procedimentos</option>' +
                    procs.map(pr => {
                        const desc = this.resolveProcDesc(pr);
                        return `<option value="${esc(pr)}">${esc(pr)}${desc ? ' — ' + esc(desc.slice(0, 36)) : ''}</option>`;
                    }).join('');
            }
        },

        renderWorkspace() {
            const workspace = document.getElementById('editorBpaWorkspace');
            const emptyState = document.getElementById('editorBpaEmptyState');
            if (!this.state) {
                if (workspace) workspace.style.display = 'none';
                if (emptyState) emptyState.style.display = 'block';
                return;
            }
            if (workspace) workspace.style.display = 'block';
            if (emptyState) emptyState.style.display = 'none';
            this.renderKpis();
            this.renderTable();
        },

        renderKpis() {
            if (!this.state) return;
            const records = this.state.records;
            const cnesCounts = new Map();
            for (const r of records) {
                const c = r.fields.cnes;
                if (c) cnesCounts.set(c, (cnesCounts.get(c) || 0) + 1);
            }
            const mainCnes = [...cnesCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
            const unitName = this.resolveUnitName(mainCnes);
            const diff = root.BpaEditorCore.computeDiff(this.state, { headerMode: this.exportMode });

            const setText = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.textContent = val;
            };
            setText('editorKpiUnidade', unitName);
            setText('editorKpiCnes', mainCnes ? `CNES ${mainCnes} • ${cnesCounts.size} no arquivo` : 'CNES não identificado');
            setText('editorKpiComp', diff.nextHeader.competencia || '—');
            setText('editorKpiVersao', `Layout ${diff.nextHeader.versaoLayout} • Controle ${diff.nextHeader.codigoControle}`);
            setText('editorKpiLinhas', records.length.toLocaleString('pt-BR'));
            setText('editorKpiFolhas', `${diff.nextHeader.totalFolhas} folha(s) identificada(s)`);

            const errTot = this.validation.totalErrors;
            const warnTot = this.validation.totalWarnings;
            setText('editorKpiErros', errTot === 0 && warnTot === 0 ? 'Conforme' : `${errTot} erro(s)`);
            setText('editorKpiErrosSub', `${warnTot} alerta(s) • Mod. 11, Byte 351 e SIGTAP`);

            setText('editorKpiEditados', `${diff.totalRecordsEdited} reg.`);

            const cardErr = document.getElementById('editorCardErros');
            if (cardErr) {
                cardErr.classList.toggle('is-danger', errTot > 0);
                cardErr.classList.toggle('is-warning', errTot === 0 && warnTot > 0);
            }
            const cardEd = document.getElementById('editorCardEditados');
            if (cardEd) cardEd.classList.toggle('is-edited', diff.totalFieldsEdited > 0);

            const selCount = document.getElementById('editorBpaSelectedCount');
            if (selCount) selCount.textContent = `${diff.totalFieldsEdited} campo(s) • ${this.selectedRowIds.size} sel.`;

            const btnExport = document.getElementById('btnEditorBpaReviewExport');
            if (btnExport) btnExport.disabled = !records.length;
        },

        renderTable() {
            const tbody = document.getElementById('editorBpaTbody');
            if (!tbody || !this.state) return;

            const filtered = this.getFilteredRecords();
            const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
            if (this.page > totalPages) this.page = totalPages;
            const start = (this.page - 1) * PAGE_SIZE;
            const slice = filtered.slice(start, start + PAGE_SIZE);

            if (!slice.length) {
                tbody.innerHTML = '<tr><td colspan="11" class="text-center" style="padding: 2rem; color: #64748b;">Nenhum registro encontrado para os filtros aplicados.</td></tr>';
            } else {
                tbody.innerHTML = slice.map(rec => this.renderRowHtml(rec)).join('');
            }

            tbody.querySelectorAll('.editor-row-check').forEach(chk => {
                chk.addEventListener('change', (e) => {
                    const rowId = e.target.dataset.rowid;
                    if (e.target.checked) this.selectedRowIds.add(rowId);
                    else this.selectedRowIds.delete(rowId);
                    this.renderKpis();
                });
            });

            tbody.querySelectorAll('.bpa-inline-input').forEach(inp => {
                inp.addEventListener('change', (e) => {
                    const rowId = e.target.dataset.rowid;
                    const key = e.target.dataset.field;
                    const rec = this.state.records.find(r => r.rowId === rowId);
                    if (!rec) return;
                    root.BpaEditorCore.updateRecordField(rec, key, e.target.value);
                    this.recomputeValidation();
                    this.renderKpis();
                    this.renderTable();
                    if (key === 'procedimento' || key === 'competencia') {
                        this.loadSigtapServicesForRecords([rec]);
                    }
                });
            });

            tbody.querySelectorAll('.btn-editor-open-drawer').forEach(btn => {
                btn.addEventListener('click', () => this.openDrawer(btn.dataset.rowid));
            });

            this.renderPagination(filtered.length, totalPages);
        },

        renderRowHtml(rec) {
            const f = rec.fields;
            const isI = rec.recordType === '03';
            const issues = this.validation?.errorsByRowId?.[rec.rowId] || [];
            const errCount = issues.filter(x => x.severity === 'error').length;
            const warnCount = issues.filter(x => x.severity === 'warning').length;
            const edited = this.isRecordEdited(rec);
            const checked = this.selectedRowIds.has(rec.rowId) ? 'checked' : '';
            const rowClass = errCount > 0 ? 'row-error' : edited ? 'row-edited' : '';

            const dirty = (k) => (rec.originalFields[k] ?? '') !== (f[k] ?? '') ? 'is-dirty' : '';
            const inv = (k) => issues.some(x => x.field === k) ? 'is-invalid' : '';

            const profName = isI ? this.resolveProfName(f.cnsProfissional, f.cnes) : '';
            const procDesc = this.resolveProcDesc(f.procedimento);
            const cboDesc = this.resolveCboDesc(f.cbo);
            const docVal = isI ? (f.cpfPaciente || f.cnsPaciente || '') : 'Consolidado';
            const docKey = isI ? (f.cpfPaciente ? 'cpfPaciente' : (f.cnsPaciente ? 'cnsPaciente' : 'cpfPaciente')) : '';

            let statusHtml = '<span class="bpa-status-pill ok"><i class="fas fa-check"></i> OK</span>';
            if (errCount > 0) {
                statusHtml = `<span class="bpa-status-pill err" title="${esc(issues.map(i => i.message).join('\n'))}"><i class="fas fa-times-circle"></i> ${errCount} erro(s)</span>`;
            } else if (warnCount > 0) {
                statusHtml = `<span class="bpa-status-pill warn" title="${esc(issues.map(i => i.message).join('\n'))}"><i class="fas fa-exclamation-triangle"></i> ${warnCount} alerta(s)</span>`;
            }
            if (edited) {
                statusHtml += ' <span class="bpa-status-pill edited"><i class="fas fa-pen"></i> Editado</span>';
            }

            return `
                <tr class="${rowClass}">
                    <td style="text-align:center;"><input type="checkbox" class="editor-row-check" data-rowid="${esc(rec.rowId)}" ${checked}></td>
                    <td><strong>#${rec.lineNumber}</strong><span class="bpa-cell-sub">${esc(rec.tipo)}</span></td>
                    <td>
                        <div class="bpa-folha-seq-pair">
                            <input class="bpa-inline-input ${dirty('folha')} ${inv('folha')}" maxlength="3" data-rowid="${esc(rec.rowId)}" data-field="folha" value="${esc(f.folha)}" title="Folha">
                            <input class="bpa-inline-input ${dirty('sequencia')} ${inv('sequencia')}" maxlength="2" data-rowid="${esc(rec.rowId)}" data-field="sequencia" value="${esc(f.sequencia)}" title="Sequência">
                        </div>
                    </td>
                    <td>
                        <input class="bpa-inline-input ${dirty('cnes')} ${inv('cnes')}" maxlength="7" data-rowid="${esc(rec.rowId)}" data-field="cnes" value="${esc(f.cnes)}">
                        <span class="bpa-cell-sub" title="${esc(this.resolveUnitName(f.cnes))}">${esc(this.resolveUnitName(f.cnes))}</span>
                    </td>
                    <td>
                        ${isI
                            ? `<input class="bpa-inline-input ${dirty('cnsProfissional')} ${inv('cnsProfissional')}" maxlength="15" data-rowid="${esc(rec.rowId)}" data-field="cnsProfissional" value="${esc(f.cnsProfissional)}">
                               <span class="bpa-cell-sub" title="${esc(profName)}">${esc(profName || 'CNS não localizado')}</span>`
                            : '<span class="bpa-cell-sub">BPA-C sem CNS</span>'}
                    </td>
                    <td>
                        <input class="bpa-inline-input ${dirty('cbo')} ${inv('cbo')}" maxlength="6" data-rowid="${esc(rec.rowId)}" data-field="cbo" value="${esc(f.cbo)}">
                        <span class="bpa-cell-sub" title="${esc(cboDesc)}">${esc(cboDesc || 'CBO')}</span>
                    </td>
                    <td>
                        <input class="bpa-inline-input ${dirty('procedimento')} ${inv('procedimento')}" maxlength="10" data-rowid="${esc(rec.rowId)}" data-field="procedimento" value="${esc(f.procedimento)}">
                        <span class="bpa-cell-sub" title="${esc(procDesc)}">${esc(procDesc || 'SIGTAP')}</span>
                    </td>
                    <td>
                        ${isI
                            ? `<input class="bpa-inline-input ${dirty('nomePaciente')} ${inv('nomePaciente')}" maxlength="30" data-rowid="${esc(rec.rowId)}" data-field="nomePaciente" value="${esc(f.nomePaciente)}">
                               <span class="bpa-cell-sub">${esc(f.dtNascimento || '')} • Sexo: ${esc(f.sexo || '')}</span>`
                            : `<span class="bpa-cell-sub">Idade ${esc(f.idade)} • Qtd ${esc(f.quantidade)}</span>`}
                    </td>
                    <td>
                        ${isI
                            ? `<input class="bpa-inline-input ${dirty(docKey)} ${inv(docKey)} ${inv('semCpfFlag')}" maxlength="15" data-rowid="${esc(rec.rowId)}" data-field="${docKey}" value="${esc(docVal)}">
                               <span class="bpa-cell-sub">${f.cpfPaciente ? 'CPF' : 'CNS'} • Byte 351: '${esc(f.semCpfFlag)}'</span>`
                            : '—'}
                    </td>
                    <td><div class="bpa-status-stack">${statusHtml}</div></td>
                    <td class="text-center">
                        <button type="button" class="btn-secondary btn-editor-open-drawer" data-rowid="${esc(rec.rowId)}" title="Editar todos os campos da linha">
                            <i class="fas fa-sliders-h"></i> Campos
                        </button>
                    </td>
                </tr>
            `;
        },

        renderPagination(totalFiltered, totalPages) {
            const el = document.getElementById('editorBpaPagination');
            if (!el) return;
            el.innerHTML = `
                <span>Exibindo página <strong>${this.page}</strong> de <strong>${totalPages}</strong> (${totalFiltered} registro(s) filtrados)</span>
                <div style="display:flex; gap:0.4rem;">
                    <button type="button" class="btn-secondary" id="btnEditorPagePrev" ${this.page <= 1 ? 'disabled' : ''} style="padding:0.35rem 0.7rem;">Anterior</button>
                    <button type="button" class="btn-secondary" id="btnEditorPageNext" ${this.page >= totalPages ? 'disabled' : ''} style="padding:0.35rem 0.7rem;">Próxima</button>
                </div>
            `;
            document.getElementById('btnEditorPagePrev')?.addEventListener('click', () => {
                if (this.page > 1) {
                    this.page -= 1;
                    this.renderTable();
                }
            });
            document.getElementById('btnEditorPageNext')?.addEventListener('click', () => {
                if (this.page < totalPages) {
                    this.page += 1;
                    this.renderTable();
                }
            });
        },

        toggleSelectPage(checked) {
            const filtered = this.getFilteredRecords();
            const start = (this.page - 1) * PAGE_SIZE;
            for (const rec of filtered.slice(start, start + PAGE_SIZE)) {
                if (checked) this.selectedRowIds.add(rec.rowId);
                else this.selectedRowIds.delete(rec.rowId);
            }
            this.renderKpis();
            this.renderTable();
        },

        toggleSelectFiltered() {
            const filtered = this.getFilteredRecords();
            const allSelected = filtered.length > 0 && filtered.every(r => this.selectedRowIds.has(r.rowId));
            for (const rec of filtered) {
                if (allSelected) this.selectedRowIds.delete(rec.rowId);
                else this.selectedRowIds.add(rec.rowId);
            }
            this.renderKpis();
            this.renderTable();
        },

        openDrawer(rowId) {
            if (!this.state) return;
            const rec = this.state.records.find(r => r.rowId === rowId);
            if (!rec) return;
            this.drawerRowId = rowId;
            this.renderDrawer(rec);
            document.getElementById('bpaEditorDrawer')?.classList.remove('hidden');
        },

        closeDrawer() {
            this.drawerRowId = null;
            document.getElementById('bpaEditorDrawer')?.classList.add('hidden');
        },

        renderDrawer(rec) {
            const titleEl = document.getElementById('editorBpaDrawerTitle');
            const bodyEl = document.getElementById('editorBpaDrawerBody');
            if (!bodyEl) return;

            const issues = this.validation?.errorsByRowId?.[rec.rowId] || [];
            if (titleEl) {
                titleEl.innerHTML = `<i class="fas fa-edit"></i> Linha #${rec.lineNumber} (${esc(rec.tipo)}) — ${esc(rec.fields.nomePaciente || 'Registro Consolidado')}`;
            }

            const schemaList = rec.recordType === '02'
                ? root.BpaEditorCore.BPA_C_FIELDS
                : root.BpaEditorCore.BPA_I_FIELDS;

            const alertsBanner = issues.length
                ? `<div class="bpa-drawer-group" style="border-color:#fca5a5; background:#fef2f2;">
                        <strong style="color:#991b1b; font-size:0.8rem;"><i class="fas fa-exclamation-circle"></i> Validações da Linha:</strong>
                        <ul style="margin:0.4rem 0 0 1.1rem; padding:0; font-size:0.78rem; color:#7f1d1d;">
                            ${issues.map(i => `<li><strong>${esc(i.field)}:</strong> ${esc(i.message)}</li>`).join('')}
                        </ul>
                   </div>`
                : '';

            const groupsHtml = GROUP_META.map(g => {
                const fields = schemaList.filter(s => s.group === g.key);
                if (!fields.length) return '';
                return `
                    <div class="bpa-drawer-group">
                        <h4 class="bpa-drawer-group-title"><i class="fas ${g.icon}"></i> ${esc(g.title)}</h4>
                        <div class="bpa-drawer-fields-grid">
                            ${fields.map(s => this.renderDrawerField(rec, s, issues)).join('')}
                        </div>
                    </div>
                `;
            }).join('');

            bodyEl.innerHTML = alertsBanner + groupsHtml;

            bodyEl.querySelectorAll('.bpa-drawer-control').forEach(ctrl => {
                ctrl.addEventListener('change', (e) => {
                    const key = e.target.dataset.field;
                    root.BpaEditorCore.updateRecordField(rec, key, e.target.value);
                    this.recomputeValidation();
                    this.renderKpis();
                    this.renderTable();
                    this.renderDrawer(rec);
                    if (key === 'procedimento' || key === 'competencia') {
                        this.loadSigtapServicesForRecords([rec]);
                    }
                });
            });
        },

        renderDrawerField(rec, schema, issues) {
            const val = rec.fields[schema.key] ?? '';
            const orig = rec.originalFields[schema.key] ?? '';
            const isEdited = val !== orig;
            const fieldIssues = issues.filter(i => i.field === schema.key);
            const posLabel = `${String(schema.start).padStart(3, '0')}–${String(schema.end).padStart(3, '0')}`;

            let helper = '';
            if (schema.key === 'cnes') helper = this.resolveUnitName(val);
            else if (schema.key === 'cnsProfissional') helper = this.resolveProfName(val, rec.fields.cnes);
            else if (schema.key === 'cbo') helper = this.resolveCboDesc(val);
            else if (schema.key === 'procedimento') helper = this.resolveProcDesc(val);
            else if (schema.key === 'servico' || schema.key === 'classificacao') {
                const sigKey = `${String(rec.fields.competencia || '').replace(/\D/g, '')}:${String(rec.fields.procedimento || '').replace(/\D/g, '')}`;
                const sigEntry = this.sigtapServicesCache[sigKey];
                if (sigEntry?.loaded) {
                    helper = sigEntry.servicos.length
                        ? 'SIGTAP habilitados: ' + sigEntry.servicos.slice(0, 4).map(s => `${s.servico}/${s.classificacao}`).join(', ') + (sigEntry.servicos.length > 4 ? '...' : '')
                        : 'SIGTAP: Este procedimento não possui Serviço/Classificação habilitado.';
                }
            }

            const opts = SELECT_LABELS[schema.key];
            const disabledAttr = schema.editable === false ? 'disabled' : '';
            const dirtyClass = isEdited ? 'is-dirty' : '';
            const errClass = fieldIssues.length ? 'is-invalid' : '';

            let controlHtml = '';
            if (opts) {
                controlHtml = `
                    <select class="bpa-editor-select bpa-drawer-control ${dirtyClass} ${errClass}" data-field="${esc(schema.key)}" ${disabledAttr}>
                        ${opts.map(o => `<option value="${esc(o.value)}" ${val === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
                        ${!opts.some(o => o.value === val) ? `<option value="${esc(val)}" selected>${esc(val)} (atual)</option>` : ''}
                    </select>
                `;
            } else {
                controlHtml = `
                    <input type="text" class="bpa-editor-input bpa-drawer-control ${dirtyClass} ${errClass}"
                        data-field="${esc(schema.key)}"
                        maxlength="${schema.length}"
                        value="${esc(val)}"
                        ${disabledAttr}>
                `;
            }

            return `
                <div class="bpa-field-box">
                    <label>
                        <span>${esc(schema.label)}</span>
                        <span class="bpa-field-pos">pos ${posLabel}</span>
                    </label>
                    ${controlHtml}
                    ${isEdited ? `<span class="bpa-field-diff-badge">Original: "${esc(orig)}"</span>` : ''}
                    ${helper ? `<span class="bpa-field-hint">${esc(helper)}</span>` : ''}
                    ${fieldIssues.map(i => `<span class="bpa-field-hint error">${esc(i.message)}</span>`).join('')}
                </div>
            `;
        },

        revertDrawerRecord() {
            if (!this.state || !this.drawerRowId) return;
            const rec = this.state.records.find(r => r.rowId === this.drawerRowId);
            if (!rec) return;
            root.BpaEditorCore.revertRecord(rec);
            this.recomputeValidation();
            this.renderKpis();
            this.renderTable();
            this.renderDrawer(rec);
            this.toast('Alterações da linha desfeitas.', 'info');
        },

        getBatchTargetIds(scope) {
            if (!this.state) return [];
            const records = this.state.records;
            if (scope === 'errors') {
                return records
                    .filter(r => (this.validation?.errorsByRowId?.[r.rowId] || []).some(i => i.severity === 'error'))
                    .map(r => r.rowId);
            }
            if (scope === 'warnings') {
                return records
                    .filter(r => {
                        const issues = this.validation?.errorsByRowId?.[r.rowId] || [];
                        return !issues.some(i => i.severity === 'error') && issues.some(i => i.severity === 'warning');
                    })
                    .map(r => r.rowId);
            }
            if (scope === 'selected') {
                return [...this.selectedRowIds];
            }
            if (scope === 'all') {
                return records.map(r => r.rowId);
            }
            return this.getFilteredRecords().map(r => r.rowId);
        },

        updateBatchTargetPreview() {
            const scopeEl = document.getElementById('editorBpaLoteScope');
            const info = document.getElementById('editorBpaLoteTargetInfo');
            const btnApply = document.getElementById('btnApplyEditorBpaLote');
            const scope = scopeEl?.value || 'filtered';
            const ids = this.getBatchTargetIds(scope);
            const scopeLabels = {
                errors: `${ids.length} registro(s) sinalizado(s) com ERRO serão alterados.`,
                warnings: `${ids.length} registro(s) em ALERTA serão alterados.`,
                selected: `${ids.length} registro(s) selecionado(s) manualmente serão alterados.`,
                filtered: `${ids.length} registro(s) atualmente filtrados na tabela serão alterados.`,
                all: `Todos os ${ids.length} registro(s) do arquivo serão alterados.`
            };
            if (info) info.textContent = scopeLabels[scope] || `${ids.length} registro(s) serão alterados.`;
            if (btnApply) btnApply.disabled = ids.length === 0;
        },

        updateBatchValueControl() {
            const fieldKey = document.getElementById('editorBpaLoteField')?.value;
            const textInp = document.getElementById('editorBpaLoteValue');
            const selInp = document.getElementById('editorBpaLoteSelectValue');
            if (!textInp || !selInp) return;

            const opts = SELECT_LABELS[fieldKey];
            if (opts && opts.length) {
                selInp.innerHTML = opts.map(o => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
                selInp.style.display = 'block';
                textInp.style.display = 'none';
            } else {
                selInp.style.display = 'none';
                textInp.style.display = 'block';
                textInp.value = '';
            }
        },

        openBatchModal() {
            if (!this.state) return;
            const sel = document.getElementById('editorBpaLoteField');
            if (sel) {
                sel.innerHTML = BATCH_FIELDS.map(f => `<option value="${esc(f.key)}">${esc(f.label)}</option>`).join('');
            }
            const scopeEl = document.getElementById('editorBpaLoteScope');
            if (scopeEl) {
                if (this.selectedRowIds.size > 0) {
                    scopeEl.value = 'selected';
                } else if (this.filters.status === 'errors') {
                    scopeEl.value = 'errors';
                } else if (this.filters.status === 'warnings') {
                    scopeEl.value = 'warnings';
                } else {
                    const errCount = this.getBatchTargetIds('errors').length;
                    scopeEl.value = errCount > 0 ? 'errors' : 'filtered';
                }
            }
            this.updateBatchTargetPreview();
            this.updateBatchValueControl();
            document.getElementById('modalEditorBpaLote')?.classList.remove('hidden');
        },

        applyBatchModal() {
            if (!this.state) return;
            const scope = document.getElementById('editorBpaLoteScope')?.value || 'filtered';
            const fieldKey = document.getElementById('editorBpaLoteField')?.value;
            const hasOpts = Boolean(SELECT_LABELS[fieldKey]);
            const newValue = hasOpts
                ? (document.getElementById('editorBpaLoteSelectValue')?.value ?? '')
                : (document.getElementById('editorBpaLoteValue')?.value ?? '');
            if (!fieldKey) return;
            const targetIds = this.getBatchTargetIds(scope);
            if (!targetIds.length) {
                alert('Nenhum registro encontrado para o escopo selecionado.');
                return;
            }
            const count = root.BpaEditorCore.applyBatchEdit(this.state.records, targetIds, { [fieldKey]: newValue });
            this.recomputeValidation();
            this.populateFilterSelects();
            this.renderKpis();
            this.renderTable();
            this.closeModal('modalEditorBpaLote');
            this.toast(`Campo atualizado em lote para ${count} registro(s).`, 'success');
            if (fieldKey === 'procedimento' || fieldKey === 'competencia') {
                this.loadSigtapServicesForRecords(this.state.records);
            }
        },

        handleRepairLayout() {
            if (!this.state) return;
            const count = root.BpaEditorCore.repairLayoutAnomalies(this.state.records);
            this.recomputeValidation();
            this.renderKpis();
            this.renderTable();
            this.toast(
                count > 0
                    ? `${count} registro(s) higienizados (mojibake/acentos, CPF deslocado e byte 351).`
                    : 'Nenhuma inconsistência automática pendente para reparar.',
                count > 0 ? 'success' : 'info'
            );
        },

        handleRenumberFolhas() {
            if (!this.state) return;
            const startInput = prompt('Informe o número inicial da primeira folha (ex: 001 ou 666):', '001');
            if (startInput === null) return;
            const startFolha = Math.max(1, parseInt(startInput.replace(/\D/g, ''), 10) || 1);
            const lastFolha = root.BpaEditorCore.renumberFolhas(this.state.records, { startFolha });
            this.recomputeValidation();
            this.populateFilterSelects();
            this.renderKpis();
            this.renderTable();
            this.toast(`Folhas renumeradas de ${String(startFolha).padStart(3, '0')} até ${String(lastFolha).padStart(3, '0')} (máx. 99/folha).`, 'success');
        },

        handleRevertAll() {
            if (!this.state) return;
            const diff = root.BpaEditorCore.computeDiff(this.state, { headerMode: this.exportMode });
            if (!diff.totalFieldsEdited) {
                this.toast('Nenhuma alteração para desfazer.', 'info');
                return;
            }
            if (!confirm(`Deseja desfazer todas as ${diff.totalFieldsEdited} alterações realizadas?`)) return;
            root.BpaEditorCore.revertAll(this.state);
            this.recomputeValidation();
            this.populateFilterSelects();
            this.renderKpis();
            this.renderTable();
            this.toast('Todas as edições foram desfeitas.', 'info');
        },

        openDiffModal() {
            if (!this.state) return;
            const baseName = (this.fileName || 'PRODUCAO_BPA').replace(/\.[^.]+$/, '');
            const nameInput = document.getElementById('editorBpaExportFileName');
            if (nameInput) nameInput.value = `${baseName}_EDITADO.txt`;
            this.renderDiffModalContent();
            document.getElementById('modalEditorBpaDiff')?.classList.remove('hidden');
        },

        renderDiffModalContent() {
            if (!this.state) return;
            const diff = root.BpaEditorCore.computeDiff(this.state, { headerMode: this.exportMode });
            const summaryEl = document.getElementById('editorBpaDiffSummary');
            const tbodyEl = document.getElementById('editorBpaDiffTbody');

            if (summaryEl) {
                summaryEl.innerHTML = `
                    <div><strong>Registros alterados:</strong> ${diff.totalRecordsEdited}</div>
                    <div><strong>Campos modificados:</strong> ${diff.totalFieldsEdited}</div>
                    <div><strong>Header exportado:</strong> ${diff.nextHeader.totalLinhas} linhas • ${diff.nextHeader.totalFolhas} folhas • Controle <code>${esc(diff.nextHeader.codigoControle)}</code></div>
                    ${diff.headerDiff.length ? `<div style="margin-top:0.4rem; color:#0369a1;">${diff.headerDiff.map(h => `<span>${esc(h.fieldLabel)}: <code>${esc(h.before)}</code> → <code>${esc(h.after)}</code></span>`).join(' | ')}</div>` : ''}
                `;
            }

            if (tbodyEl) {
                if (!diff.recordDiffs.length) {
                    tbodyEl.innerHTML = '<tr><td colspan="6" class="text-center" style="padding:1.25rem; color:#64748b;">Nenhuma alteração de campo registrada — será exportado um novo .TXT padronizado no layout escolhido.</td></tr>';
                } else {
                    const maxShow = 400;
                    const visible = diff.recordDiffs.slice(0, maxShow);
                    tbodyEl.innerHTML = visible.map(d => `
                        <tr>
                            <td>#${d.lineNumber}</td>
                            <td>${esc(d.folha)}/${esc(d.sequencia)}</td>
                            <td>${esc(d.paciente)}</td>
                            <td><strong>${esc(d.fieldLabel)}</strong></td>
                            <td><span class="bpa-diff-before">${esc(d.before === '' ? '(vazio)' : d.before)}</span></td>
                            <td><span class="bpa-diff-after">${esc(d.after === '' ? '(vazio)' : d.after)}</span></td>
                        </tr>
                    `).join('') + (diff.recordDiffs.length > maxShow
                        ? `<tr><td colspan="6" class="text-center" style="color:#64748b;">... e mais ${diff.recordDiffs.length - maxShow} alteração(ões) incluídas na exportação.</td></tr>`
                        : '');
                }
            }
        },

        confirmAndDownloadTxt() {
            if (!this.state) return;
            const out = root.BpaEditorCore.serializeFile(this.state, { headerMode: this.exportMode });
            const bytes = root.BpaEditorCore.encodeLatin1Bytes(out.text);
            const rawName = (document.getElementById('editorBpaExportFileName')?.value || 'BPA_EDITADO.txt').trim();
            const finalName = rawName.toLowerCase().endsWith('.txt') ? rawName : `${rawName}.txt`;

            const blob = new Blob([bytes], { type: 'application/octet-stream' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = finalName;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);

            this.closeModal('modalEditorBpaDiff');
            this.toast(`Arquivo "${finalName}" exportado em ANSI/Latin-1 com ${out.lineCount} registros!`, 'success');
        },

        closeModal(id) {
            document.getElementById(id)?.classList.add('hidden');
        },

        toast(message, type = 'info') {
            if (root.BpaModule && typeof root.BpaModule.showToast === 'function') {
                root.BpaModule.showToast(message, type);
            }
        }
    };

    root.BpaEditorModule = BpaEditorModule;

    if (typeof document !== 'undefined') {
        const autoBind = () => {
            if (root.BpaEditorModule && typeof root.BpaEditorModule.bindEvents === 'function') {
                root.BpaEditorModule.bindEvents();
            }
        };
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', autoBind);
        } else {
            autoBind();
        }
    }
})(typeof window !== 'undefined' ? window : globalThis);
