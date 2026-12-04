/**
 * ARGOS — comparativos-module.js
 * Orquestrador visual da Sala de Situação (Comparativos Gerenciais)
 * Gráficos Chart.js, Matriz Heatmap, Drill-down, Modo Apresentação e Exportações
 */
(function (root) {
    'use strict';

    const PALETTE = [
        '#1565C0', '#2E7D32', '#E65100', '#6A1B9A', '#00796B',
        '#C62828', '#283593', '#F9A825', '#0277BD', '#558B2F',
        '#AD1457', '#00838F', '#4E342E', '#37474F', '#7B1FA2'
    ];

    const state = {
        initialized: false,
        metric: 'valAprovado',
        nivel: 'subgrupo',
        unitsPreset: 'all',
        customUnitIds: [],
        subgrupoFilter: 'all',
        compBase: '',
        compComparada: '',
        topLimit: 8,
        stackedPctMode: false,
        matrixPctMode: false,
        temporalDimension: 'unidade',
        temporalGranularity: 'mensal',
        temporalSelectedPeriods: [],
        temporalDisplayMode: 'both',
        temporalCompareMode: 'ultimo_vs_anterior',
        temporalSearch: '',
        temporalSort: 'total_desc',
        temporalZeradosOnly: false,
        temporalSelectedItems: {
            unidade: [],
            subgrupo: [],
            procedimento: [],
            cbo: []
        },
        temporalSmartSearch: '',
        temporalSmartOptions: [],
        lastTemporalMulti: null,
        lastData: null,
        lastSnapshot: null,
        charts: {},
        presCharts: [],
        presSlide: 0,
        presOpen: false
    };

    function $(id) {
        return typeof document !== 'undefined' ? document.getElementById(id) : null;
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function fmtMoeda(val) {
        return (Number(val) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    }

    function fmtNum(val) {
        return Math.round(Number(val) || 0).toLocaleString('pt-BR');
    }

    function fmtPct(val) {
        return `${(Number(val) || 0).toFixed(1).replace('.', ',')}%`;
    }

    function isQtyMetric(metric) {
        return metric === 'qtdAprovada' || metric === 'qtdApresentada' || metric === 'qtdGlosada';
    }

    function isPctMetric(metric) {
        return metric === 'pctAprovacaoVal' || metric === 'pctAprovacaoQtd';
    }

    function fmtMetric(val, metric = state.metric) {
        if (isPctMetric(metric)) return fmtPct(val);
        if (isQtyMetric(metric)) return fmtNum(val);
        return fmtMoeda(val);
    }

    function metricLabel(metric = state.metric) {
        const labels = {
            valAprovado: 'Valor Aprovado (R$)',
            valApresentado: 'Valor Apresentado (R$)',
            valGlosado: 'Valor Glosado (R$)',
            qtdAprovada: 'Quantidade Aprovada',
            pctAprovacaoVal: '% Aprovação Financeira'
        };
        return labels[metric] || 'Valor Aprovado (R$)';
    }

    function destroyChart(key) {
        if (state.charts[key] && typeof state.charts[key].destroy === 'function') {
            state.charts[key].destroy();
        }
        delete state.charts[key];
    }

    function destroyPresCharts() {
        state.presCharts.forEach(c => {
            if (c && typeof c.destroy === 'function') c.destroy();
        });
        state.presCharts = [];
    }

    function bindControl(id, ev, handler) {
        const el = $(id);
        if (el && typeof el.addEventListener === 'function') {
            el.addEventListener(ev, handler);
        }
    }

    function init() {
        if (state.initialized) return;
        state.initialized = true;

        bindControl('compMetricaSelect', 'change', (e) => {
            state.metric = e.target.value || 'valAprovado';
            render(state.lastData);
        });
        bindControl('compNivelSigtapSelect', 'change', (e) => {
            state.nivel = e.target.value === 'grupo' ? 'grupo' : 'subgrupo';
            state.subgrupoFilter = 'all';
            render(state.lastData);
        });
        bindControl('compUnitsPresetSelect', 'change', (e) => {
            state.unitsPreset = e.target.value || 'all';
            const manualPanel = $('compUnitsManualPanel');
            if (manualPanel) {
                manualPanel.classList.toggle('hidden', state.unitsPreset !== 'custom');
            }
            render(state.lastData);
        });
        bindControl('compSubgrupoFilterSelect', 'change', (e) => {
            state.subgrupoFilter = e.target.value || 'all';
            render(state.lastData);
        });
        bindControl('compCompetenciaBase', 'change', (e) => {
            state.compBase = e.target.value || '';
            render(state.lastData);
        });
        bindControl('compCompetenciaComparada', 'change', (e) => {
            state.compComparada = e.target.value || '';
            render(state.lastData);
        });
        bindControl('compTopLimitSelect', 'change', (e) => {
            const v = e.target.value;
            state.topLimit = v === 'all' ? 999 : (parseInt(v, 10) || 8);
            render(state.lastData);
        });

        bindControl('btnCompStackedAbs', 'click', () => {
            state.stackedPctMode = false;
            $('btnCompStackedAbs')?.classList.add('active');
            $('btnCompStackedPct')?.classList.remove('active');
            if (state.lastSnapshot) renderChartSubgrupoStacked(state.lastSnapshot.matriz);
        });
        bindControl('btnCompStackedPct', 'click', () => {
            state.stackedPctMode = true;
            $('btnCompStackedPct')?.classList.add('active');
            $('btnCompStackedAbs')?.classList.remove('active');
            if (state.lastSnapshot) renderChartSubgrupoStacked(state.lastSnapshot.matriz);
        });

        bindControl('btnCompMatrixVal', 'click', () => {
            state.matrixPctMode = false;
            $('btnCompMatrixVal')?.classList.add('active');
            $('btnCompMatrixPct')?.classList.remove('active');
            if (state.lastSnapshot) renderMatrizTable(state.lastSnapshot.matriz);
        });
        bindControl('btnCompMatrixPct', 'click', () => {
            state.matrixPctMode = true;
            $('btnCompMatrixPct')?.classList.add('active');
            $('btnCompMatrixVal')?.classList.remove('active');
            if (state.lastSnapshot) renderMatrizTable(state.lastSnapshot.matriz);
        });

        bindControl('btnCompSelectAllUnits', 'click', () => {
            const list = $('compUnitsManualList');
            if (!list) return;
            const inputs = list.querySelectorAll('input[type="checkbox"]');
            state.customUnitIds = [];
            inputs.forEach(inp => {
                inp.checked = true;
                state.customUnitIds.push(inp.value);
            });
            render(state.lastData);
        });
        bindControl('btnCompClearUnits', 'click', () => {
            const list = $('compUnitsManualList');
            if (!list) return;
            list.querySelectorAll('input[type="checkbox"]').forEach(inp => { inp.checked = false; });
            state.customUnitIds = [];
            render(state.lastData);
        });

        bindControl('btnCloseCompDrilldown', 'click', () => {
            $('modalComparativoDrilldown')?.classList.add('hidden');
        });
        bindControl('btnCompApresentacao', 'click', openPresentationMode);
        bindControl('btnCompPresPrev', 'click', prevSlide);
        bindControl('btnCompPresNext', 'click', nextSlide);
        bindControl('btnCompPresClose', 'click', closePresentationMode);
        bindControl('btnCompExportPDF', 'click', () => {
            if (typeof api.exportPDF === 'function') api.exportPDF();
        });
        bindControl('btnCompExportExcel', 'click', () => {
            if (typeof api.exportExcel === 'function') api.exportExcel();
        });

        [
            ['compTemporalTabUnidade', 'unidade'],
            ['compTemporalTabSubgrupo', 'subgrupo'],
            ['compTemporalTabProcedimento', 'procedimento'],
            ['compTemporalTabCbo', 'cbo']
        ].forEach(([tabId, dim]) => {
            bindControl(tabId, 'click', () => setTemporalDimension(dim));
        });

        bindControl('compTemporalGranularity', 'change', (e) => {
            state.temporalGranularity = e.target.value || 'mensal';
            state.temporalSelectedPeriods = [];
            render(state.lastData);
        });
        bindControl('compTemporalDisplayMode', 'change', (e) => {
            state.temporalDisplayMode = e.target.value || 'both';
            renderTemporalMultiBlock(state.lastData);
        });
        bindControl('compTemporalCompareMode', 'change', (e) => {
            state.temporalCompareMode = e.target.value || 'ultimo_vs_anterior';
            renderTemporalMultiBlock(state.lastData);
        });
        bindControl('compTemporalSort', 'change', (e) => {
            state.temporalSort = e.target.value || 'total_desc';
            renderTemporalMultiBlock(state.lastData);
        });
        bindControl('compTemporalSearch', 'input', (e) => {
            state.temporalSearch = String(e.target.value || '').trim().toLowerCase();
            renderTemporalMultiBlock(state.lastData);
        });
        bindControl('btnCompTemporalZerados', 'click', () => {
            state.temporalZeradosOnly = !state.temporalZeradosOnly;
            $('btnCompTemporalZerados')?.classList.toggle('active', state.temporalZeradosOnly);
            renderTemporalMultiBlock(state.lastData);
        });

        bindControl('compTemporalSmartTrigger', 'click', (e) => {
            if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
            const dd = $('compTemporalSmartDropdown');
            const filter = $('compTemporalSmartFilter');
            if (!dd) return;
            const willOpen = dd.classList.contains('hidden');
            dd.classList.toggle('hidden', !willOpen);
            filter?.classList.toggle('open', willOpen);
            $('compTemporalSmartTrigger')?.setAttribute?.('aria-expanded', willOpen ? 'true' : 'false');
        });

        bindControl('compTemporalSmartSearch', 'input', (e) => {
            state.temporalSmartSearch = String(e.target.value || '').trim().toLowerCase();
            renderTemporalSmartOptionsOnly();
        });

        bindControl('btnCompTemporalSmartSelectVisible', 'click', () => {
            const visibleKeys = getFilteredSmartOptions().map(o => o.key);
            const current = new Set(state.temporalSelectedItems[state.temporalDimension] || []);
            visibleKeys.forEach(k => current.add(k));
            setTemporalSmartSelection(Array.from(current));
        });

        bindControl('btnCompTemporalSmartClear', 'click', () => {
            state.temporalSmartSearch = '';
            const searchInput = $('compTemporalSmartSearch');
            if (searchInput) searchInput.value = '';
            setTemporalSmartSelection([]);
        });

        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('click', (e) => {
                const filter = $('compTemporalSmartFilter');
                const dd = $('compTemporalSmartDropdown');
                if (!filter || !dd || dd.classList.contains('hidden')) return;
                if (typeof filter.contains === 'function' && e.target && !filter.contains(e.target)) {
                    closeTemporalSmartDropdown();
                }
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') closeTemporalSmartDropdown();
            });
        }

        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('keydown', (e) => {
                if (!state.presOpen) return;
                if (e.key === 'Escape') closePresentationMode();
                if (e.key === 'ArrowRight') nextSlide();
                if (e.key === 'ArrowLeft') prevSlide();
            });
        }
    }

    function resolveSelectedUnitIds(baseData) {
        if (!baseData) return [];
        const engine = root.ComparativosEngine;
        const baseComp = engine.buildComparativoUnidades(baseData, { metric: state.metric });
        const allUnits = baseComp.unidades || [];
        if (state.unitsPreset === 'top5') return allUnits.slice(0, 5).map(u => u.id);
        if (state.unitsPreset === 'top10') return allUnits.slice(0, 10).map(u => u.id);
        if (state.unitsPreset === 'custom' && state.customUnitIds.length > 0) return state.customUnitIds;
        return [];
    }

    function populateLocalControls(baseData, engine) {
        // Competências
        const cmps = engine.listCompetenciasOrdenadas(baseData);
        const selBase = $('compCompetenciaBase');
        const selComp = $('compCompetenciaComparada');
        if (selBase && selComp) {
            if (!state.compBase || !cmps.includes(state.compBase)) {
                state.compBase = cmps.length >= 2 ? cmps[cmps.length - 2] : (cmps[0] || '');
            }
            if (!state.compComparada || !cmps.includes(state.compComparada)) {
                state.compComparada = cmps.length >= 1 ? cmps[cmps.length - 1] : '';
            }
            const optsHtml = cmps.length === 0
                ? '<option value="">Sem competências</option>'
                : cmps.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
            selBase.innerHTML = optsHtml;
            selComp.innerHTML = optsHtml;
            selBase.value = state.compBase;
            selComp.value = state.compComparada;
        }

        // Subgrupos / Grupos disponíveis no recorte
        const selSub = $('compSubgrupoFilterSelect');
        if (selSub) {
            const matAll = engine.buildMatrizUnidadeSubgrupo(baseData, { nivel: state.nivel, metric: state.metric });
            const cols = matAll.columns || [];
            selSub.innerHTML = '<option value="all">Todos do Recorte</option>' +
                cols.map(c => `<option value="${escapeHtml(c.codigo)}">${escapeHtml(c.codigo)} — ${escapeHtml(c.nome)}</option>`).join('');
            selSub.value = (state.subgrupoFilter !== 'all' && cols.some(c => c.codigo === state.subgrupoFilter))
                ? state.subgrupoFilter
                : 'all';
        }

        // Lista manual de unidades
        const manualList = $('compUnitsManualList');
        if (manualList) {
            const baseUnits = (engine.buildComparativoUnidades(baseData, { metric: state.metric }).unidades) || [];
            if (state.customUnitIds.length === 0 && baseUnits.length > 0) {
                state.customUnitIds = baseUnits.slice(0, 5).map(u => String(u.id));
            }
            const checkedSet = new Set(state.customUnitIds.map(String));
            manualList.innerHTML = baseUnits.map(u => `
                <label class="comp-unit-check">
                    <input type="checkbox" value="${escapeHtml(u.id)}" ${checkedSet.has(String(u.id)) ? 'checked' : ''}>
                    <span>${escapeHtml(u.nome)}</span>
                </label>
            `).join('');
            manualList.querySelectorAll('input[type="checkbox"]').forEach(chk => {
                chk.addEventListener('change', () => {
                    state.customUnitIds = Array.from(manualList.querySelectorAll('input[type="checkbox"]:checked')).map(i => i.value);
                    render(state.lastData);
                });
            });
        }
    }

    function buildInsightCardsHtml(ins = {}) {
        const cards = [];
        if (ins.liderFaturamento) {
            cards.push({
                cls: 'is-green',
                tag: 'Líder em Faturamento',
                title: ins.liderFaturamento.nome,
                meta: `${fmtMoeda(ins.liderFaturamento.valAprovado)} (${fmtPct(ins.liderFaturamento.pctParticipacao)} do total)`
            });
        }
        if (ins.subgrupoLider) {
            cards.push({
                cls: 'is-teal',
                tag: state.nivel === 'grupo' ? 'Grupo SIGTAP Líder' : 'Subgrupo SIGTAP Líder',
                title: `${ins.subgrupoLider.codigo} — ${ins.subgrupoLider.nome}`,
                meta: `${fmtMetric(ins.subgrupoLider.total)} (${fmtPct(ins.subgrupoLider.pctGeral)} do recorte)`
            });
        }
        if (ins.maiorCrescimento) {
            const pct = ins.maiorCrescimento.deltaPct !== null ? ` (${ins.maiorCrescimento.deltaPct > 0 ? '+' : ''}${ins.maiorCrescimento.deltaPct.toFixed(1).replace('.', ',')}%)` : ' (Novo)';
            cards.push({
                cls: 'is-green',
                tag: 'Maior Expansão Temporal',
                title: ins.maiorCrescimento.nome,
                meta: `+${fmtMetric(ins.maiorCrescimento.deltaAbs)}${pct}`
            });
        }
        if (ins.maiorQueda) {
            const pct = ins.maiorQueda.deltaPct !== null ? ` (${ins.maiorQueda.deltaPct.toFixed(1).replace('.', ',')}%)` : '';
            cards.push({
                cls: 'is-orange',
                tag: 'Maior Retração Temporal',
                title: ins.maiorQueda.nome,
                meta: `${fmtMetric(ins.maiorQueda.deltaAbs)}${pct}`
            });
        }
        if (ins.maiorGlosa) {
            cards.push({
                cls: 'is-red',
                tag: 'Maior Volume de Glosa',
                title: ins.maiorGlosa.nome,
                meta: `${fmtMoeda(ins.maiorGlosa.valGlosado)} (${fmtPct(ins.maiorGlosa.pctGlosaVal)} glosado)`
            });
        }

        return cards.map(c => `
            <div class="comp-insight-card ${c.cls}">
                <div class="comp-insight-tag">${escapeHtml(c.tag)}</div>
                <div class="comp-insight-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
                <div class="comp-insight-meta">${escapeHtml(c.meta)}</div>
            </div>
        `).join('');
    }

    function renderKpisAndInsights(snapshot) {
        const strip = $('compInsightsStrip');
        if (!strip) return;
        strip.innerHTML = buildInsightCardsHtml((snapshot && snapshot.insights) || {});
    }

    function createChart(canvasId, config, trackInPres = false) {
        if (typeof root.Chart !== 'function') return null;
        const canvas = typeof canvasId === 'string' ? $(canvasId) : canvasId;
        if (!canvas) return null;
        if (typeof canvasId === 'string' && !trackInPres) destroyChart(canvasId);
        const instance = new root.Chart(canvas, config);
        if (typeof canvasId === 'string' && !trackInPres) {
            state.charts[canvasId] = instance;
        } else if (trackInPres) {
            state.presCharts.push(instance);
        }
        return instance;
    }

    function buildChartUnidadesBarConfig(compUnits) {
        const units = (compUnits.unidades || []).slice(0, 15);
        const labels = units.map(u => u.nome.length > 26 ? `${u.nome.slice(0, 24)}…` : u.nome);
        if (isQtyMetric(state.metric)) {
            return {
                type: 'bar',
                data: {
                    labels,
                    datasets: [
                        { label: 'Qtd. Apresentada', data: units.map(u => u.qtdApresentada), backgroundColor: 'rgba(21,101,192,0.75)' },
                        { label: 'Qtd. Aprovada', data: units.map(u => u.qtdAprovada), backgroundColor: '#2E7D32' },
                        { label: 'Qtd. Glosada', data: units.map(u => u.qtdGlosada), backgroundColor: '#C62828' }
                    ]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'top' } } }
            };
        }
        return {
            type: 'bar',
            data: {
                labels,
                datasets: [
                    { label: 'Apresentado (R$)', data: units.map(u => u.valApresentado), backgroundColor: 'rgba(21,101,192,0.75)' },
                    { label: 'Aprovado (R$)', data: units.map(u => u.valAprovado), backgroundColor: '#2E7D32' },
                    { label: 'Glosado (R$)', data: units.map(u => u.valGlosado), backgroundColor: '#C62828' }
                ]
            },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'top' } } }
        };
    }

    function buildChartEficienciaScatterConfig(compUnits) {
        const units = compUnits.unidades || [];
        return {
            type: 'scatter',
            data: {
                datasets: [{
                    label: 'Unidades (Volume Aprovado R$ × % Aprovação)',
                    data: units.map(u => ({ x: u.valAprovado, y: u.pctAprovacaoVal, nome: u.nome })),
                    backgroundColor: units.map(u => u.pctAprovacaoVal >= 95 ? '#2E7D32' : (u.pctAprovacaoVal >= 80 ? '#0277BD' : '#C62828')),
                    pointRadius: 7,
                    pointHoverRadius: 9
                }]
            },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: { title: { display: true, text: 'Valor Aprovado (R$)' } },
                    y: { title: { display: true, text: '% Aprovação' }, min: 0, max: 105 }
                },
                plugins: {
                    tooltip: {
                        callbacks: {
                            label: (ctx) => {
                                const pt = ctx.raw || {};
                                return `${pt.nome || ''}: ${fmtMoeda(pt.x)} (${fmtPct(pt.y)})`;
                            }
                        }
                    }
                }
            }
        };
    }

    function buildChartSubgrupoStackedConfig(matriz) {
        const compact = root.ComparativosEngine.compactMatrizTopColumns(matriz, state.topLimit);
        const rows = (compact.rows || []).slice(0, 15);
        const cols = compact.columns || [];
        const labels = rows.map(r => r.unidadeNome.length > 26 ? `${r.unidadeNome.slice(0, 24)}…` : r.unidadeNome);

        const datasets = cols.map((col, idx) => ({
            label: col.codigo === 'OUTROS' ? col.nome : `${col.codigo} ${col.nome.slice(0, 24)}`,
            data: rows.map(r => {
                const cell = r.cells[col.codigo];
                if (!cell) return 0;
                return state.stackedPctMode ? (cell.pctUnidade || 0) : (cell.value || 0);
            }),
            backgroundColor: col.codigo === 'OUTROS' ? '#94A3B8' : PALETTE[idx % PALETTE.length]
        }));

        return {
            type: 'bar',
            data: { labels, datasets },
            options: {
                responsive: true,
                maintainAspectRatio: false,
                scales: {
                    x: { stacked: true },
                    y: { stacked: true, max: state.stackedPctMode ? 100 : undefined }
                },
                plugins: { legend: { position: 'bottom' } }
            }
        };
    }

    function buildChartTemporalConfig(temporal) {
        if (temporal && temporal.hasDetailedLines && (temporal.porUnidade || []).length > 0) {
            const units = temporal.porUnidade.slice(0, 12);
            return {
                type: 'bar',
                data: {
                    labels: units.map(u => u.nome.length > 24 ? `${u.nome.slice(0, 22)}…` : u.nome),
                    datasets: [
                        { label: `Base (${temporal.compBase || 'A'})`, data: units.map(u => u.valBase), backgroundColor: '#94A3B8' },
                        { label: `Comparada (${temporal.compComparada || 'B'})`, data: units.map(u => u.valComparada), backgroundColor: '#1565C0' }
                    ]
                },
                options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'top' } } }
            };
        }
        const serie = (temporal && temporal.serieMensalGeral) || [];
        return {
            type: 'line',
            data: {
                labels: serie.map(s => s.competencia),
                datasets: [{ label: metricLabel(), data: serie.map(s => s.value), borderColor: '#1565C0', tension: 0.3 }]
            },
            options: { responsive: true, maintainAspectRatio: false }
        };
    }

    function renderChartSubgrupoStacked(matriz) {
        createChart('chartCompSubgrupoStacked', buildChartSubgrupoStackedConfig(matriz));
    }

    function buildMatrizHtml(matriz) {
        if (!matriz || !matriz.hasDetailedLines || (matriz.rows || []).length === 0) {
            return '<div style="padding:1.25rem;color:#64748b;">Sem linhas detalhadas suficientes para montar a matriz Unidade × Subgrupo no recorte atual.</div>';
        }

        const compact = root.ComparativosEngine.compactMatrizTopColumns(matriz, state.topLimit);
        const cols = compact.columns || [];
        const rows = compact.rows || [];
        const maxVal = compact.maxCellValue || 1;

        const headerCols = cols.map(c => `<th title="${escapeHtml(c.nome)}">${escapeHtml(c.codigo)}<br><small style="font-weight:400;color:#64748b;">${escapeHtml(c.nome.slice(0, 18))}${c.nome.length > 18 ? '…' : ''}</small></th>`).join('');
        const bodyRows = rows.map(r => {
            const tds = cols.map(c => {
                const cell = r.cells[c.codigo] || { value: 0, pctUnidade: 0 };
                const ratio = maxVal > 0 ? Math.min(1, (cell.value || 0) / maxVal) : 0;
                const bg = cell.value > 0 ? `rgba(21, 101, 192, ${(0.06 + ratio * 0.34).toFixed(2)})` : 'transparent';
                const text = state.matrixPctMode ? fmtPct(cell.pctUnidade) : fmtMetric(cell.value);
                return `<td class="comp-matrix-cell" data-unit="${escapeHtml(r.unidadeId)}" data-col="${escapeHtml(c.codigo)}" style="background:${bg};">${escapeHtml(text)}</td>`;
            }).join('');
            return `<tr>
                <td title="${escapeHtml(r.unidadeNome)}">${escapeHtml(r.unidadeNome)}</td>
                ${tds}
                <td class="comp-matrix-total-col" style="text-align:right;">${escapeHtml(state.matrixPctMode ? '100,0%' : fmtMetric(r.total))}</td>
            </tr>`;
        }).join('');

        const totalCols = cols.map(c => `<td style="text-align:right;">${escapeHtml(state.matrixPctMode ? fmtPct(c.pctGeral) : fmtMetric(c.total))}</td>`).join('');

        return `
            <table class="comp-matrix-table">
                <thead>
                    <tr>
                        <th>Unidade de Saúde</th>
                        ${headerCols}
                        <th class="comp-matrix-total-col">Total Unidade</th>
                    </tr>
                </thead>
                <tbody>
                    ${bodyRows}
                    <tr class="comp-matrix-total-row">
                        <td>Total Geral</td>
                        ${totalCols}
                        <td style="text-align:right;">${escapeHtml(fmtMetric(compact.totalGeral))}</td>
                    </tr>
                </tbody>
            </table>
        `;
    }

    function renderMatrizTable(matriz) {
        const container = $('compMatrizContainer');
        if (!container) return;
        container.innerHTML = buildMatrizHtml(matriz);
        container.querySelectorAll('.comp-matrix-cell').forEach(td => {
            td.addEventListener('click', () => {
                openCellDrilldown(td.dataset.unit, td.dataset.col);
            });
        });
    }

    function openCellDrilldown(unidadeId, colCode) {
        const snapshot = state.lastSnapshot;
        if (!snapshot || !snapshot.matriz) return;
        const row = (snapshot.matriz.rows || []).find(r => String(r.unidadeId) === String(unidadeId));
        if (!row) return;

        const modal = $('modalComparativoDrilldown');
        const titleEl = $('compDrilldownTitle');
        const subEl = $('compDrilldownSubtitle');
        const bodyEl = $('compDrilldownBody');
        if (!modal || !bodyEl) return;

        if (colCode === 'OUTROS') {
            if (titleEl) titleEl.textContent = `${row.unidadeNome} — Subgrupos Agrupados em "Outros"`;
            if (subEl) subEl.textContent = 'Aumente o limite em "Top Matriz" para inspecionar individualmente.';
            bodyEl.innerHTML = '<p style="color:#475569;">Selecione "Todos" no filtro <strong>Top Matriz</strong> para visualizar e abrir cada subgrupo separadamente.</p>';
            modal.classList.remove('hidden');
            return;
        }

        const col = (snapshot.matriz.columns || []).find(c => String(c.codigo) === String(colCode));
        const cell = row.cells[colCode];
        if (!cell) return;

        if (titleEl) titleEl.textContent = `${row.unidadeNome}`;
        if (subEl) subEl.textContent = `${col ? `${col.codigo} — ${col.nome}` : colCode} | ${fmtMoeda(cell.valAprovado)} (${fmtNum(cell.qtdAprovada)} aprovados)`;

        const procs = cell.procedimentos || [];
        bodyEl.innerHTML = procs.length === 0
            ? '<p style="color:#64748b;">Nenhum procedimento detalhado nesta interseção.</p>'
            : `<table class="data-table">
                <thead>
                    <tr>
                        <th>Código</th>
                        <th>Procedimento SIGTAP</th>
                        <th class="text-right">Qtd. Aprov.</th>
                        <th class="text-right">Valor Aprovado</th>
                        <th class="text-right">Glosado</th>
                    </tr>
                </thead>
                <tbody>
                    ${procs.map(p => `
                        <tr>
                            <td class="table-code">${escapeHtml(p.codigo)}</td>
                            <td>${escapeHtml(p.descricao)}</td>
                            <td class="text-right">${escapeHtml(fmtNum(p.qtdAprovada))}</td>
                            <td class="text-right">${escapeHtml(fmtMoeda(p.valAprovado))}</td>
                            <td class="text-right">${escapeHtml(fmtMoeda(p.valGlosado))}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>`;

        modal.classList.remove('hidden');
    }

    function closeTemporalSmartDropdown() {
        $('compTemporalSmartDropdown')?.classList.add('hidden');
        $('compTemporalSmartFilter')?.classList.remove('open');
        $('compTemporalSmartTrigger')?.setAttribute?.('aria-expanded', 'false');
    }

    function getSmartFilterMeta(dim) {
        if (dim === 'subgrupo') {
            return state.nivel === 'grupo'
                ? { label: 'Grupos SIGTAP', allText: 'Todos' }
                : { label: 'Subgrupos SIGTAP', allText: 'Todos' };
        }
        if (dim === 'procedimento') return { label: 'Procedimentos', allText: 'Todos' };
        if (dim === 'cbo') return { label: 'Ocupações (CBO)', allText: 'Todos' };
        return { label: 'Unidades', allText: 'Todas' };
    }

    function getFilteredSmartOptions() {
        const opts = state.temporalSmartOptions || [];
        const q = state.temporalSmartSearch || '';
        if (!q) return opts;
        return opts.filter(o => o.searchText.includes(q));
    }

    function renderTemporalSmartOptionsOnly() {
        const listEl = $('compTemporalSmartList');
        if (!listEl) return;
        const dim = state.temporalDimension;
        const selectedSet = new Set((state.temporalSelectedItems[dim] || []).map(String));
        const visible = getFilteredSmartOptions();

        if (visible.length === 0) {
            listEl.innerHTML = '<div class="ms-empty-msg">Nenhuma opção encontrada</div>';
            return;
        }

        listEl.innerHTML = visible.slice(0, 300).map(opt => {
            const isSel = selectedSet.has(opt.key);
            return `<label class="ms-option-item ${isSel ? 'is-selected' : ''}">
                <input type="checkbox" value="${escapeHtml(opt.key)}" ${isSel ? 'checked' : ''}>
                <span class="ms-option-label">${escapeHtml(opt.label)}</span>
            </label>`;
        }).join('');

        listEl.querySelectorAll('input[type="checkbox"]').forEach(chk => {
            chk.addEventListener('change', () => {
                const cur = new Set((state.temporalSelectedItems[dim] || []).map(String));
                if (chk.checked) cur.add(chk.value);
                else cur.delete(chk.value);
                setTemporalSmartSelection(Array.from(cur));
            });
        });
    }

    function renderTemporalSmartFilter(allRows) {
        const dim = state.temporalDimension;
        const meta = getSmartFilterMeta(dim);
        const labelEl = $('compTemporalSmartLabel');
        const triggerTextEl = $('compTemporalSmartTriggerText');
        const triggerEl = $('compTemporalSmartTrigger');

        if (labelEl) labelEl.textContent = meta.label;

        const options = (allRows || []).map(r => {
            const key = String(r.id);
            const label = dim === 'unidade' ? String(r.nome || key) : `${r.codigo} — ${r.nome}`;
            return { key, label, searchText: label.toLowerCase() };
        });
        state.temporalSmartOptions = options;

        const validKeys = new Set(options.map(o => o.key));
        const selected = (state.temporalSelectedItems[dim] || []).map(String).filter(k => validKeys.has(k));
        state.temporalSelectedItems[dim] = selected;

        if (triggerTextEl) {
            if (selected.length === 0) {
                triggerTextEl.textContent = meta.allText;
                if (triggerEl) triggerEl.title = `${meta.label}: ${meta.allText}`;
            } else if (selected.length === 1) {
                const found = options.find(o => o.key === selected[0]);
                const txt = found ? found.label : selected[0];
                triggerTextEl.textContent = txt;
                if (triggerEl) triggerEl.title = txt;
            } else {
                const names = selected.map(k => (options.find(o => o.key === k) || { label: k }).label);
                triggerTextEl.textContent = `${selected.length} selecionados`;
                if (triggerEl) triggerEl.title = names.join(', ');
            }
        }

        renderTemporalSmartOptionsOnly();
    }

    function setTemporalSmartSelection(keys) {
        const dim = state.temporalDimension;
        const seen = new Set();
        const normalized = [];
        (Array.isArray(keys) ? keys : []).forEach(k => {
            const s = String(k || '').trim();
            if (s && !seen.has(s)) {
                seen.add(s);
                normalized.push(s);
            }
        });
        state.temporalSelectedItems[dim] = normalized;
        renderTemporalMultiBlock(state.lastData);
    }

    function setTemporalDimension(dimension) {
        const valid = ['unidade', 'subgrupo', 'procedimento', 'cbo'];
        if (!valid.includes(dimension)) return;
        state.temporalDimension = dimension;
        state.temporalSmartSearch = '';
        const searchInput = $('compTemporalSmartSearch');
        if (searchInput) searchInput.value = '';
        closeTemporalSmartDropdown();
        [
            ['compTemporalTabUnidade', 'unidade'],
            ['compTemporalTabSubgrupo', 'subgrupo'],
            ['compTemporalTabProcedimento', 'procedimento'],
            ['compTemporalTabCbo', 'cbo']
        ].forEach(([tabId, dim]) => {
            $(tabId)?.classList.toggle('active', dim === dimension);
        });
        renderTemporalMultiBlock(state.lastData);
    }

    function formatMultiDeltaBadge(row, displayMode) {
        if (row.novoNoUltimoPeriodo) return '<div class="comp-delta-stack"><span class="comp-delta-badge comp-delta-new">Novo</span></div>';
        const parts = [];
        if (displayMode !== 'qtd') {
            const sign = row.deltaValorAbs > 0 ? '+' : '';
            const pct = row.deltaValorPct !== null ? ` (${row.deltaValorPct > 0 ? '+' : ''}${row.deltaValorPct.toFixed(1).replace('.', ',')}%)` : '';
            const cls = row.deltaValorAbs > 0 ? 'comp-delta-up' : (row.deltaValorAbs < 0 ? 'comp-delta-down' : 'comp-delta-neutral');
            const arrow = row.deltaValorAbs > 0 ? '▲ ' : (row.deltaValorAbs < 0 ? '▼ ' : '');
            parts.push(`<span class="comp-delta-badge ${cls}">${arrow}${sign}${escapeHtml(fmtMoeda(row.deltaValorAbs))}${escapeHtml(pct)}</span>`);
        }
        if (displayMode !== 'val') {
            const signQ = row.deltaQtdAbs > 0 ? '+' : '';
            const pctQ = row.deltaQtdPct !== null ? ` (${row.deltaQtdPct > 0 ? '+' : ''}${row.deltaQtdPct.toFixed(1).replace('.', ',')}%)` : '';
            const clsQ = row.deltaQtdAbs > 0 ? 'comp-delta-up' : (row.deltaQtdAbs < 0 ? 'comp-delta-down' : 'comp-delta-neutral');
            parts.push(`<span class="comp-delta-badge is-qty ${clsQ}">${signQ}${escapeHtml(fmtNum(row.deltaQtdAbs))} un.${escapeHtml(pctQ)}</span>`);
        }
        return `<div class="comp-delta-stack">${parts.join('')}</div>`;
    }

    function renderTemporalPeriodChips(availablePeriods, selectedPeriods) {
        const chipsEl = $('compTemporalPeriodsChips');
        if (!chipsEl) return;
        if (!availablePeriods || availablePeriods.length === 0) {
            chipsEl.innerHTML = '<span style="font-size:0.76rem;color:#64748b;">Nenhum período disponível</span>';
            return;
        }
        const activeKeys = new Set(
            (selectedPeriods && selectedPeriods.length > 0 ? selectedPeriods : availablePeriods.map(p => p.key)).map(String)
        );
        chipsEl.innerHTML = availablePeriods.map(p => {
            const isActive = activeKeys.has(String(p.key));
            return `<button type="button" class="comp-period-chip ${isActive ? 'active' : ''}" data-period="${escapeHtml(p.key)}">
                <i class="fas ${isActive ? 'fa-check-square' : 'fa-square'}"></i>
                <span>${escapeHtml(p.label)}</span>
            </button>`;
        }).join('');

        chipsEl.querySelectorAll('.comp-period-chip').forEach(btn => {
            btn.addEventListener('click', () => {
                const key = btn.dataset.period;
                const current = state.temporalSelectedPeriods.length > 0
                    ? [...state.temporalSelectedPeriods]
                    : availablePeriods.map(p => p.key);
                const idx = current.indexOf(key);
                if (idx >= 0) {
                    if (current.length <= 1) return; // mantém ao menos 1 período ativo
                    current.splice(idx, 1);
                } else {
                    current.push(key);
                }
                state.temporalSelectedPeriods = current;
                renderTemporalMultiBlock(state.lastData);
            });
        });
    }

    function computeTemporalView(baseData, overrideOptions = {}) {
        const engine = root.ComparativosEngine;
        if (!engine || !baseData) return null;

        const dim = overrideOptions.dimension || state.temporalDimension;
        const unitIds = resolveSelectedUnitIds(baseData);
        const subgrupoCodes = state.subgrupoFilter && state.subgrupoFilter !== 'all' ? [state.subgrupoFilter] : [];
        let multi = engine.buildVariacaoTemporalMultiPeriodo(baseData, {
            granularity: state.temporalGranularity,
            dimension: dim,
            nivel: state.nivel,
            valueKind: state.metric,
            compareMode: state.temporalCompareMode,
            selectedPeriods: state.temporalSelectedPeriods,
            unitIds,
            subgrupoCodes
        });

        if (!overrideOptions.skipDefaultPeriods) {
            const availKeys = new Set((multi.availablePeriods || []).map(p => String(p.key)));
            const validSelected = (state.temporalSelectedPeriods || []).filter(k => availKeys.has(String(k)));
            if (validSelected.length === 0 && (multi.availablePeriods || []).length > 0) {
                state.temporalSelectedPeriods = multi.availablePeriods.slice(-2).map(p => p.key);
                if (multi.availablePeriods.length > 2) {
                    multi = engine.buildVariacaoTemporalMultiPeriodo(baseData, {
                        granularity: state.temporalGranularity,
                        dimension: dim,
                        nivel: state.nivel,
                        valueKind: state.metric,
                        compareMode: state.temporalCompareMode,
                        selectedPeriods: state.temporalSelectedPeriods,
                        unitIds,
                        subgrupoCodes
                    });
                }
            } else if (validSelected.length !== (state.temporalSelectedPeriods || []).length) {
                state.temporalSelectedPeriods = validSelected;
            }
        }

        const allRows = multi.rows || [];
        const useActiveFilters = !overrideOptions.dimension;
        const selectedItemKeys = useActiveFilters ? (state.temporalSelectedItems[dim] || []) : [];
        const selectedItemSet = selectedItemKeys.length > 0 ? new Set(selectedItemKeys.map(String)) : null;

        let rows = selectedItemSet
            ? allRows.filter(r => selectedItemSet.has(String(r.id)))
            : [...allRows];

        const zeradosCount = rows.filter(r => r.zeradoUltimoPeriodo).length;

        if (useActiveFilters && state.temporalZeradosOnly) {
            rows = rows.filter(r => r.zeradoUltimoPeriodo);
        }
        if (useActiveFilters && state.temporalSearch) {
            const q = state.temporalSearch;
            rows = rows.filter(r =>
                String(r.codigo || '').toLowerCase().includes(q) ||
                String(r.nome || '').toLowerCase().includes(q)
            );
        }

        const sortMode = overrideOptions.sort || state.temporalSort;
        if (sortMode === 'delta_up') {
            rows.sort((a, b) => b.deltaValorAbs - a.deltaValorAbs);
        } else if (sortMode === 'delta_down') {
            rows.sort((a, b) => a.deltaValorAbs - b.deltaValorAbs);
        } else if (sortMode === 'qtd_desc') {
            rows.sort((a, b) => b.totalQtd - a.totalQtd || b.totalValor - a.totalValor);
        } else {
            rows.sort((a, b) => b.totalValor - a.totalValor || b.totalQtd - a.totalQtd);
        }

        const periods = multi.periods || [];
        const round2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
        const calcDeltaPct = (base, comp) => (base === 0 ? (comp === 0 ? 0 : null) : round2(((comp - base) / base) * 100));

        const totals = (() => {
            if (!selectedItemSet && (!useActiveFilters || (!state.temporalZeradosOnly && !state.temporalSearch))) {
                return multi.totals || {};
            }
            const cells = {};
            periods.forEach(p => { cells[p.key] = { valor: 0, qtd: 0 }; });
            let sumVal = 0;
            let sumQtd = 0;
            rows.forEach(r => {
                periods.forEach(p => {
                    const c = (r.cells && r.cells[p.key]) || { valor: 0, qtd: 0 };
                    cells[p.key].valor += Number(c.valor) || 0;
                    cells[p.key].qtd += Number(c.qtd) || 0;
                });
                sumVal += Number(r.totalValor) || 0;
                sumQtd += Number(r.totalQtd) || 0;
            });
            periods.forEach(p => { cells[p.key].valor = round2(cells[p.key].valor); });
            sumVal = round2(sumVal);
            rows.forEach(r => {
                r.pctParticipacao = sumVal > 0 ? round2((r.totalValor / sumVal) * 100) : 0;
            });
            const baseCell = (multi.basePeriodKey && cells[multi.basePeriodKey]) || { valor: 0, qtd: 0 };
            const lastCell = (multi.lastPeriodKey && cells[multi.lastPeriodKey]) || { valor: 0, qtd: 0 };
            const dValAbs = periods.length >= 2 ? round2(lastCell.valor - baseCell.valor) : 0;
            const dQtdAbs = periods.length >= 2 ? Math.round(lastCell.qtd - baseCell.qtd) : 0;
            return {
                cells,
                totalValor: sumVal,
                totalQtd: sumQtd,
                mediaValor: periods.length > 0 ? round2(sumVal / periods.length) : 0,
                mediaQtd: periods.length > 0 ? Math.round(sumQtd / periods.length) : 0,
                deltaValorAbs: dValAbs,
                deltaValorPct: periods.length >= 2 ? calcDeltaPct(baseCell.valor, lastCell.valor) : 0,
                deltaQtdAbs: dQtdAbs,
                deltaQtdPct: periods.length >= 2 ? calcDeltaPct(baseCell.qtd, lastCell.qtd) : 0
            };
        })();

        const totalLabels = {
            unidade: `Todas as Unidades (${fmtNum(rows.length)})`,
            subgrupo: `${state.nivel === 'grupo' ? 'Todos os Grupos' : 'Todos os Subgrupos'} (${fmtNum(rows.length)})`,
            procedimento: `Todos os Procedimentos (${fmtNum(rows.length)})`,
            cbo: `Todos os CBOs (${fmtNum(rows.length)})`
        };

        return {
            multi,
            allRows,
            rows,
            periods,
            totals,
            zeradosCount,
            dimension: dim,
            totalRowLabel: totalLabels[dim] || `Total (${fmtNum(rows.length)})`
        };
    }

    function renderTemporalMultiBlock(data) {
        const container = $('compTemporalTableContainer');
        if (!container) return;
        const baseData = data || state.lastData;
        const view = computeTemporalView(baseData);
        if (!view) return;

        const { multi, allRows, rows, periods, totals: t, zeradosCount, totalRowLabel } = view;
        state.lastTemporalMulti = multi;

        renderTemporalPeriodChips(multi.availablePeriods, state.temporalSelectedPeriods);
        renderTemporalSmartFilter(allRows);

        const countEl = $('compTemporalZeradosCount');
        if (countEl) countEl.textContent = String(zeradosCount);

        if (!multi.hasDetailedLines || periods.length === 0) {
            container.innerHTML = '<div style="padding:1.25rem;color:#64748b;">Importe competências com linhas detalhadas para analisar a variação multi-período por Unidade, Subgrupo, Procedimento e CBO.</div>';
            return;
        }

        const mode = state.temporalDisplayMode || 'both';
        const showVal = mode !== 'qtd';
        const showQtd = mode !== 'val';
        const colSpanPerPeriod = (showVal && showQtd) ? 2 : 1;
        const dimTitles = {
            unidade: 'Unidade de Saúde',
            subgrupo: state.nivel === 'grupo' ? 'Grupo SIGTAP' : 'Subgrupo SIGTAP',
            procedimento: 'Procedimento SIGTAP',
            cbo: 'Ocupação (CBO)'
        };

        const totalBandCls = periods.length % 2 === 0 ? 'comp-band-blue' : 'comp-band-green';
        const avgBandCls = periods.length % 2 === 0 ? 'comp-band-green' : 'comp-band-blue';

        const headerRow1 = [
            `<th rowspan="2">${escapeHtml(dimTitles[state.temporalDimension] || 'Descrição')}</th>`,
            ...periods.map((p, idx) => {
                const pCls = idx % 2 === 0 ? 'comp-period-even' : 'comp-period-odd';
                return `<th colspan="${colSpanPerPeriod}" class="${pCls} comp-group-start">${escapeHtml(p.label)}</th>`;
            }),
            `<th colspan="${colSpanPerPeriod}" class="comp-period-total ${totalBandCls} comp-group-start">Total Período</th>`,
            `<th colspan="${colSpanPerPeriod}" class="comp-period-avg ${avgBandCls} comp-group-start">Média</th>`,
            '<th rowspan="2" class="comp-group-start">% Rede</th>',
            `<th rowspan="2" class="comp-group-start">Variação (${escapeHtml(multi.basePeriodKey || '—')} → ${escapeHtml(multi.lastPeriodKey || '—')})</th>`
        ].join('');

        const subColsHtml = (cls) =>
            `${showQtd ? `<th class="${cls} comp-group-start">Qtd.</th>` : ''}` +
            `${showVal ? `<th class="${cls}${!showQtd ? ' comp-group-start' : ''}">Valor (R$)</th>` : ''}`;
        const headerRow2 = [
            ...periods.map((_, idx) => subColsHtml(idx % 2 === 0 ? 'comp-period-even' : 'comp-period-odd')),
            subColsHtml(`comp-period-total ${totalBandCls}`),
            subColsHtml(`comp-period-avg ${avgBandCls}`)
        ].join('');

        const renderCells = (cellObj, cls) => {
            const c = cellObj || { qtd: 0, valor: 0 };
            return `${showQtd ? `<td class="${cls} comp-qty-cell comp-group-start">${escapeHtml(fmtNum(c.qtd))}</td>` : ''}` +
                   `${showVal ? `<td class="${cls} comp-val-cell${!showQtd ? ' comp-group-start' : ''}">${escapeHtml(fmtMoeda(c.valor))}</td>` : ''}`;
        };

        const totalRowHtml = `
            <tr class="comp-temporal-total-row">
                <td>${escapeHtml(totalRowLabel)}</td>
                ${periods.map((p, idx) => renderCells((t.cells || {})[p.key], idx % 2 === 0 ? 'comp-period-even' : 'comp-period-odd')).join('')}
                ${renderCells({ qtd: t.totalQtd, valor: t.totalValor }, `comp-period-total ${totalBandCls}`)}
                ${renderCells({ qtd: t.mediaQtd, valor: t.mediaValor }, `comp-period-avg ${avgBandCls}`)}
                <td class="comp-group-start">100,0%</td>
                <td class="comp-group-start">${periods.length >= 2 ? formatMultiDeltaBadge({ deltaValorAbs: t.deltaValorAbs, deltaValorPct: t.deltaValorPct, deltaQtdAbs: t.deltaQtdAbs, deltaQtdPct: t.deltaQtdPct }, mode) : '—'}</td>
            </tr>
        `;

        const MAX_ROWS = 150;
        const visibleRows = rows.slice(0, MAX_ROWS);
        const bodyRowsHtml = visibleRows.length === 0
            ? `<tr><td colspan="${periods.length * colSpanPerPeriod + colSpanPerPeriod * 2 + 3}" style="text-align:center;padding:1.25rem;color:#64748b;">Nenhum item encontrado para os filtros aplicados.</td></tr>`
            : visibleRows.map(r => {
                const label = (state.temporalDimension === 'unidade')
                    ? escapeHtml(r.nome)
                    : `<span class="table-code">${escapeHtml(r.codigo)}</span> — ${escapeHtml(r.nome)}`;
                const zeradoTag = r.zeradoUltimoPeriodo ? '<span class="comp-zerado-tag">Zerado</span>' : '';
                return `<tr>
                    <td>${label}${zeradoTag}</td>
                    ${periods.map((p, idx) => renderCells(r.cells[p.key], idx % 2 === 0 ? 'comp-period-even' : 'comp-period-odd')).join('')}
                    ${renderCells({ qtd: r.totalQtd, valor: r.totalValor }, `comp-period-total ${totalBandCls}`)}
                    ${renderCells({ qtd: r.mediaQtd, valor: r.mediaValor }, `comp-period-avg ${avgBandCls}`)}
                    <td class="comp-group-start">${escapeHtml(fmtPct(r.pctParticipacao))}</td>
                    <td class="comp-group-start">${periods.length >= 2 ? formatMultiDeltaBadge(r, mode) : '—'}</td>
                </tr>`;
            }).join('');

        const truncatedNotice = rows.length > MAX_ROWS
            ? `<div style="padding:0.55rem 1rem;font-size:0.76rem;color:#64748b;background:#f8fafc;border-top:1px solid #e2e8f0;">Exibindo os primeiros ${MAX_ROWS} de ${rows.length} itens. Use a busca acima para localizar um item específico.</div>`
            : '';

        const isCompact = periods.length <= 3;
        container.classList.toggle('is-no-scroll', periods.length <= 2);

        container.innerHTML = `
            <table class="comp-temporal-table ${isCompact ? 'is-compact' : ''}">
                <thead>
                    <tr>${headerRow1}</tr>
                    <tr>${headerRow2}</tr>
                </thead>
                <tbody>
                    ${totalRowHtml}
                    ${bodyRowsHtml}
                </tbody>
            </table>
            ${truncatedNotice}
        `;
    }

    function render(data) {
        const engine = root.ComparativosEngine;
        if (!engine) return;
        const baseData = data || (typeof root.getFilteredData === 'function' ? root.getFilteredData() : null) || (root.APP_STATE && root.APP_STATE.filteredData);
        if (!baseData) return;
        state.lastData = baseData;

        populateLocalControls(baseData, engine);

        const unitIds = resolveSelectedUnitIds(baseData);
        const subgrupoCodes = state.subgrupoFilter && state.subgrupoFilter !== 'all' ? [state.subgrupoFilter] : [];
        const snapshot = engine.buildComparativosSnapshot(baseData, {
            metric: state.metric,
            nivel: state.nivel,
            unitIds,
            subgrupoCodes,
            compBase: state.compBase,
            compComparada: state.compComparada
        });
        state.lastSnapshot = snapshot;

        const banner = $('compFallbackBanner');
        if (banner) {
            banner.classList.toggle('hidden', Boolean(snapshot.comparativoUnidades.hasDetailedLines));
        }

        renderKpisAndInsights(snapshot);
        createChart('chartCompUnidadesBar', buildChartUnidadesBarConfig(snapshot.comparativoUnidades));
        createChart('chartCompEficienciaScatter', buildChartEficienciaScatterConfig(snapshot.comparativoUnidades));
        renderChartSubgrupoStacked(snapshot.matriz);
        createChart('chartCompTemporal', buildChartTemporalConfig(snapshot.temporal));
        renderMatrizTable(snapshot.matriz);
        renderTemporalMultiBlock(baseData);
    }

    const SLIDE_TITLES = [
        '1. Panorama Executivo & Destaques da Rede',
        '2. Confronto Visual entre Unidades Executoras',
        '3. Composição por Subgrupos SIGTAP',
        '4. Matriz Comparativa (Unidade × Subgrupo)',
        '5. Evolução e Variação Temporal entre Competências'
    ];

    function renderPresentationSlide() {
        const snapshot = state.lastSnapshot;
        const body = $('compPresBody');
        const titleEl = $('compPresSlideTitle');
        const counterEl = $('compPresSlideCounter');
        const dotsEl = $('compPresDots');
        const metaEl = $('compPresHeaderMeta');
        if (!body || !snapshot) return;

        const slideIdx = Math.max(0, Math.min(SLIDE_TITLES.length - 1, state.presSlide));
        state.presSlide = slideIdx;

        if (titleEl) titleEl.textContent = SLIDE_TITLES[slideIdx];
        if (counterEl) counterEl.textContent = `${slideIdx + 1} / ${SLIDE_TITLES.length}`;
        if (metaEl && state.lastData) {
            metaEl.textContent = `${state.lastData.municipio || 'Município'} - ${state.lastData.uf || ''} | Métrica: ${metricLabel()}`;
        }
        if (dotsEl) {
            dotsEl.innerHTML = SLIDE_TITLES.map((_, i) => `<button type="button" class="comp-pres-dot ${i === slideIdx ? 'active' : ''}" data-slide="${i}"></button>`).join('');
            dotsEl.querySelectorAll('.comp-pres-dot').forEach(dot => {
                dot.addEventListener('click', () => {
                    state.presSlide = parseInt(dot.dataset.slide, 10) || 0;
                    renderPresentationSlide();
                });
            });
        }

        destroyPresCharts();

        if (slideIdx === 0) {
            const t = snapshot.comparativoUnidades.totais || {};
            body.innerHTML = `
                <div class="kpi-grid kpi-grid-4">
                    <div class="kpi-card kpi-blue"><div class="kpi-body"><div class="kpi-label">Unidades</div><div class="kpi-value">${fmtNum((snapshot.comparativoUnidades.unidades || []).length)}</div></div></div>
                    <div class="kpi-card kpi-green"><div class="kpi-body"><div class="kpi-label">Valor Aprovado</div><div class="kpi-value">${escapeHtml(fmtMoeda(t.valAprovado))}</div></div></div>
                    <div class="kpi-card kpi-red"><div class="kpi-body"><div class="kpi-label">Valor Glosado</div><div class="kpi-value">${escapeHtml(fmtMoeda(t.valGlosado))}</div></div></div>
                    <div class="kpi-card kpi-teal"><div class="kpi-body"><div class="kpi-label">% Aprovação</div><div class="kpi-value">${escapeHtml(fmtPct(t.pctAprovacaoVal))}</div></div></div>
                </div>
                <div class="comp-insights-strip">${buildInsightCardsHtml(snapshot.insights || {})}</div>
            `;
            return;
        }

        if (slideIdx === 3) {
            body.innerHTML = `<div class="comp-matrix-scroll" style="background:#fff;padding:1rem;border-radius:10px;border:1px solid #e2e8f0;">${buildMatrizHtml(snapshot.matriz)}</div>`;
            return;
        }

        body.innerHTML = '<div style="background:#fff;padding:1.25rem;border-radius:12px;border:1px solid #e2e8f0;height:58vh;"><canvas id="compPresChartCanvas"></canvas></div>';
        const canvas = $('compPresChartCanvas');
        if (!canvas) return;
        if (slideIdx === 1) createChart(canvas, buildChartUnidadesBarConfig(snapshot.comparativoUnidades), true);
        if (slideIdx === 2) createChart(canvas, buildChartSubgrupoStackedConfig(snapshot.matriz), true);
        if (slideIdx === 4) createChart(canvas, buildChartTemporalConfig(snapshot.temporal), true);
    }

    function openPresentationMode() {
        const overlay = $('comparativosPresentationOverlay');
        if (!overlay) return;
        if (!state.lastSnapshot) render(state.lastData);
        if (!state.lastSnapshot) {
            if (typeof root.showToast === 'function') {
                root.showToast('Importe ou carregue dados antes de abrir o Modo Apresentação.', 'warning');
            }
            return;
        }
        state.presOpen = true;
        state.presSlide = 0;
        overlay.classList.remove('hidden');
        renderPresentationSlide();
    }

    function closePresentationMode() {
        const overlay = $('comparativosPresentationOverlay');
        if (overlay) overlay.classList.add('hidden');
        state.presOpen = false;
        destroyPresCharts();
    }

    function nextSlide() {
        state.presSlide = (state.presSlide + 1) % SLIDE_TITLES.length;
        renderPresentationSlide();
    }

    function prevSlide() {
        state.presSlide = (state.presSlide - 1 + SLIDE_TITLES.length) % SLIDE_TITLES.length;
        renderPresentationSlide();
    }

    function captureCanvasImage(canvasId) {
        const el = $(canvasId);
        if (!el || typeof el.toDataURL !== 'function') return null;
        try {
            const url = el.toDataURL('image/png', 1.0);
            return url && url.startsWith('data:image/') ? url : null;
        } catch (e) {
            return null;
        }
    }

    function formatDeltaText(item) {
        if (item.novo) return 'Novo';
        const sign = item.deltaAbs > 0 ? '+' : '';
        const pct = item.deltaPct !== null ? ` (${item.deltaPct > 0 ? '+' : ''}${item.deltaPct.toFixed(1).replace('.', ',')}%)` : '';
        return `${sign}${fmtMetric(item.deltaAbs)}${pct}`;
    }

    function sanitizePdfText(txt) {
        return String(txt == null ? '' : txt)
            .replace(/\u2192/g, '->')
            .replace(/[\u2014\u2013\u2011]/g, '-')
            .replace(/\u25B2/g, '+')
            .replace(/\u25BC/g, '-')
            .replace(/\u00A0/g, ' ');
    }

    function formatPdfDeltaCell(row, mode) {
        if (row.novoNoUltimoPeriodo) return 'NOVO';
        const parts = [];
        if (mode !== 'qtd') {
            const sign = row.deltaValorAbs > 0 ? '+' : '';
            const pct = row.deltaValorPct !== null ? ` (${row.deltaValorPct > 0 ? '+' : ''}${row.deltaValorPct.toFixed(1).replace('.', ',')}%)` : '';
            parts.push(`${sign}${fmtMoeda(row.deltaValorAbs)}${pct}`);
        }
        if (mode !== 'val') {
            const signQ = row.deltaQtdAbs > 0 ? '+' : '';
            const pctQ = row.deltaQtdPct !== null ? ` (${row.deltaQtdPct > 0 ? '+' : ''}${row.deltaQtdPct.toFixed(1).replace('.', ',')}%)` : '';
            parts.push(`${signQ}${fmtNum(row.deltaQtdAbs)} un.${pctQ}`);
        }
        return sanitizePdfText(parts.join('\n'));
    }

    function buildPdfTemporalTableSpec(view, mode) {
        const { multi, rows, periods, totals: t, totalRowLabel, dimension } = view;
        const showVal = mode !== 'qtd';
        const showQtd = mode !== 'val';
        const colSpan = (showVal && showQtd) ? 2 : 1;
        const dimTitles = {
            unidade: 'Unidade de Saude',
            subgrupo: state.nivel === 'grupo' ? 'Grupo SIGTAP' : 'Subgrupo SIGTAP',
            procedimento: 'Procedimento SIGTAP',
            cbo: 'Ocupacao (CBO)'
        };

        const row1 = [
            { content: dimTitles[dimension] || 'Descricao', rowSpan: 2, styles: { halign: 'center', valign: 'middle', fillColor: [30, 64, 175], textColor: 255 } },
            ...periods.map((p, idx) => ({
                content: sanitizePdfText(p.label),
                colSpan,
                styles: {
                    halign: 'center',
                    fillColor: idx % 2 === 0 ? [219, 234, 254] : [204, 251, 241],
                    textColor: idx % 2 === 0 ? [30, 58, 138] : [17, 94, 89]
                }
            })),
            { content: 'Total Periodo', colSpan, styles: { halign: 'center', fillColor: [209, 250, 229], textColor: [6, 95, 70] } },
            { content: 'Media', colSpan, styles: { halign: 'center', fillColor: [224, 231, 255], textColor: [49, 46, 129] } },
            { content: '% Rede', rowSpan: 2, styles: { halign: 'center', fillColor: [30, 64, 175], textColor: 255 } },
            { content: sanitizePdfText(`Variacao (${multi.basePeriodKey || '-'} -> ${multi.lastPeriodKey || '-'})`), rowSpan: 2, styles: { halign: 'center', fillColor: [30, 64, 175], textColor: 255 } }
        ];

        const pushSubCols = (arr, fill, text) => {
            if (showQtd) arr.push({ content: 'Qtd.', styles: { halign: 'center', fillColor: fill, textColor: text } });
            if (showVal) arr.push({ content: 'Valor (R$)', styles: { halign: 'center', fillColor: fill, textColor: text } });
        };
        const row2 = [];
        periods.forEach((_, idx) => pushSubCols(row2, idx % 2 === 0 ? [239, 246, 255] : [240, 253, 250], idx % 2 === 0 ? [30, 58, 138] : [17, 94, 89]));
        pushSubCols(row2, [236, 253, 245], [6, 95, 70]);
        pushSubCols(row2, [238, 242, 255], [49, 46, 129]);

        const pushCells = (arr, cellObj) => {
            const c = cellObj || { qtd: 0, valor: 0 };
            if (showQtd) arr.push(fmtNum(c.qtd));
            if (showVal) arr.push(sanitizePdfText(fmtMoeda(c.valor)));
        };

        const totalRow = [sanitizePdfText(totalRowLabel)];
        periods.forEach(p => pushCells(totalRow, (t.cells || {})[p.key]));
        pushCells(totalRow, { qtd: t.totalQtd, valor: t.totalValor });
        pushCells(totalRow, { qtd: t.mediaQtd, valor: t.mediaValor });
        totalRow.push('100,0%');
        totalRow.push(periods.length >= 2 ? formatPdfDeltaCell({ deltaValorAbs: t.deltaValorAbs, deltaValorPct: t.deltaValorPct, deltaQtdAbs: t.deltaQtdAbs, deltaQtdPct: t.deltaQtdPct }, mode) : '-');

        const bodyRows = rows.slice(0, 120).map(r => {
            const baseName = dimension === 'unidade' ? r.nome : `${r.codigo} - ${r.nome}`;
            const label = sanitizePdfText(r.zeradoUltimoPeriodo ? `${baseName} [ZERADO]` : baseName);
            const arr = [label];
            periods.forEach(p => pushCells(arr, r.cells[p.key]));
            pushCells(arr, { qtd: r.totalQtd, valor: r.totalValor });
            pushCells(arr, { qtd: r.mediaQtd, valor: r.mediaValor });
            arr.push(fmtPct(r.pctParticipacao));
            arr.push(periods.length >= 2 ? formatPdfDeltaCell(r, mode) : '-');
            return arr;
        });

        const totalColsCount = 1 + periods.length * colSpan + colSpan * 2 + 2;
        return {
            head: [row1, row2],
            body: [totalRow, ...bodyRows],
            varColIndex: totalColsCount - 1,
            fontSize: periods.length >= 5 ? 6.2 : (periods.length >= 3 ? 6.8 : 7.3)
        };
    }

    function drawPdfSectionTitle(doc, title, x, y, width) {
        doc.setFillColor(30, 64, 175);
        doc.roundedRect(x, y, 3, 5.5, 0.8, 0.8, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10.5);
        doc.setTextColor(15, 23, 42);
        doc.text(sanitizePdfText(title), x + 5, y + 4.3);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.3);
        doc.line(x, y + 7, x + width, y + 7);
        return y + 10;
    }

    async function exportPDF() {
        if (!root.jspdf || !root.jspdf.jsPDF) {
            if (typeof root.showToast === 'function') root.showToast('Biblioteca jsPDF não carregada.', 'error');
            return;
        }
        if (!state.lastSnapshot) render(state.lastData);
        const snapshot = state.lastSnapshot;
        const dataRef = state.lastData || {};
        const view = computeTemporalView(dataRef);
        if (!snapshot || !view) return;

        const doc = new root.jspdf.jsPDF('l', 'mm', 'a4');
        const pageW = doc.internal.pageSize.getWidth();
        const pageH = doc.internal.pageSize.getHeight();
        const margin = 14;
        const contentW = pageW - margin * 2;
        const granLabels = { mensal: 'Meses', quadrimestre: 'Quadrimestres (SUS/RDQA)', semestre: 'Semestres' };
        const dimLabels = { unidade: 'Por Unidade', subgrupo: 'Por Subgrupo SIGTAP', procedimento: 'Por Procedimento', cbo: 'Por CBO' };
        const modeLabels = { both: 'Financeiro + Quantitativo', val: 'Somente Financeiro (R$)', qtd: 'Somente Quantitativo' };

        const periodsTxt = view.periods.map(p => p.label).join(', ') || 'Sem periodos';
        const paramLine = sanitizePdfText(
            `Visao: ${dimLabels[view.dimension]} | Agrupamento: ${granLabels[state.temporalGranularity]} | Exibicao: ${modeLabels[state.temporalDisplayMode]} | Periodos: ${periodsTxt}`
        );
        const smartCount = (state.temporalSmartSelected || []).length;
        const extraFilterText = smartCount > 0 ? sanitizePdfText(`Filtro ${dimLabels[view.dimension]}: ${smartCount} selecionado(s)`) : '';

        let curY = 36;
        if (root.PDFExport && typeof root.PDFExport.drawUnifiedHeader === 'function') {
            const hInfo = await root.PDFExport.drawUnifiedHeader(
                doc,
                dataRef,
                `PDF COMPARATIVO - ${dimLabels[view.dimension] || 'VARIACAO TEMPORAL'}`,
                pageW,
                margin,
                { customLine3: paramLine, extraFilterText }
            );
            curY = Math.max(34, (hInfo && hInfo.headerBottomY ? hInfo.headerBottomY : 32) + 4);
        } else {
            doc.setFillColor(37, 99, 235);
            doc.roundedRect(margin, 10, contentW, 24, 2, 2, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(13);
            doc.setTextColor(255, 255, 255);
            doc.text('ARGOS - PDF COMPARATIVO GERENCIAL', margin + 6, 19);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8.5);
            doc.setTextColor(219, 234, 254);
            doc.text(paramLine.slice(0, 145), margin + 6, 26);
            curY = 38;
        }

        const vt = view.totals || {};
        const kpiW = (contentW - 9) / 4;
        const varSign = vt.deltaValorAbs > 0 ? '+' : '';
        const varPctStr = vt.deltaValorPct !== null ? ` (${vt.deltaValorPct > 0 ? '+' : ''}${vt.deltaValorPct.toFixed(1).replace('.', ',')}%)` : '';
        const kpis = [
            { label: 'TOTAL CONSOLIDADO', val: fmtMoeda(vt.totalValor), sub: `${fmtNum(vt.totalQtd)} procedimentos`, rgb: [37, 99, 235] },
            { label: 'MEDIA POR PERIODO', val: fmtMoeda(vt.mediaValor), sub: `${fmtNum(vt.mediaQtd)} por periodo`, rgb: [15, 118, 110] },
            {
                label: sanitizePdfText(`VARIACAO (${view.multi.basePeriodKey || '-'} -> ${view.multi.lastPeriodKey || '-'})`),
                val: sanitizePdfText(`${varSign}${fmtMoeda(vt.deltaValorAbs)}${varPctStr}`),
                sub: sanitizePdfText(`${vt.deltaQtdAbs >= 0 ? '+' : ''}${fmtNum(vt.deltaQtdAbs)} un.`),
                rgb: vt.deltaValorAbs >= 0 ? [5, 150, 105] : [220, 38, 38]
            },
            { label: 'ITENS NO RECORTE', val: fmtNum(view.rows.length), sub: `${fmtNum(view.zeradosCount)} zerado(s) no ultimo`, rgb: [109, 40, 217] }
        ];
        kpis.forEach((k, idx) => {
            const x = margin + idx * (kpiW + 3);
            const centerX = x + 1.1 + (kpiW - 1.1) / 2;
            doc.setFillColor(248, 250, 252);
            doc.setDrawColor(203, 213, 225);
            doc.roundedRect(x, curY, kpiW, 17, 2, 2, 'FD');
            doc.setFillColor(k.rgb[0], k.rgb[1], k.rgb[2]);
            doc.roundedRect(x, curY, 2.2, 17, 1, 1, 'F');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7);
            doc.setTextColor(100, 116, 139);
            doc.text(sanitizePdfText(k.label), centerX, curY + 5, { align: 'center' });
            doc.setFontSize(10);
            doc.setTextColor(15, 23, 42);
            doc.text(sanitizePdfText(k.val), centerX, curY + 10.6, { align: 'center' });
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.2);
            doc.setTextColor(71, 85, 105);
            doc.text(sanitizePdfText(k.sub), centerX, curY + 14.8, { align: 'center' });
        });
        curY += 21;

        if (view.multi.hasDetailedLines && view.periods.length > 0) {
            curY = drawPdfSectionTitle(doc, `1. Variacao Temporal - ${dimLabels[view.dimension]}`, margin, curY, contentW);
            const spec = buildPdfTemporalTableSpec(view, state.temporalDisplayMode || 'both');
            doc.autoTable({
                startY: curY,
                margin: { left: margin, right: margin, bottom: 16 },
                head: spec.head,
                body: spec.body,
                styles: { fontSize: spec.fontSize, cellPadding: 1.8, halign: 'center', valign: 'middle', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
                columnStyles: { 0: { halign: 'left', fontStyle: 'bold', cellWidth: 58 } },
                alternateRowStyles: { fillColor: [248, 250, 252] },
                didParseCell: (cellData) => {
                    if (cellData.section !== 'body') return;
                    if (cellData.row.index === 0) {
                        cellData.cell.styles.fillColor = [30, 64, 175];
                        cellData.cell.styles.textColor = 255;
                        cellData.cell.styles.fontStyle = 'bold';
                        if (cellData.column.index === 0) cellData.cell.styles.halign = 'center';
                        return;
                    }
                    if (cellData.column.index === spec.varColIndex) {
                        const raw = String(cellData.cell.raw || '');
                        cellData.cell.styles.fontStyle = 'bold';
                        if (raw.startsWith('-')) cellData.cell.styles.textColor = [220, 38, 38];
                        else if (raw.startsWith('+')) cellData.cell.styles.textColor = [5, 150, 105];
                    }
                }
            });
        }

        doc.addPage();
        const y2 = drawPdfSectionTitle(doc, '2. Consolidado Geral por Unidade Executora', margin, 14, contentW);
        const uTot = snapshot.comparativoUnidades.totais || {};
        const unitRows = (snapshot.comparativoUnidades.unidades || []).map(u => [
            u.rank,
            sanitizePdfText(u.nome),
            fmtNum(u.qtdAprovada),
            sanitizePdfText(fmtMoeda(u.valApresentado)),
            sanitizePdfText(fmtMoeda(u.valAprovado)),
            sanitizePdfText(fmtMoeda(u.valGlosado)),
            fmtPct(u.pctAprovacaoVal),
            fmtPct(u.pctParticipacao),
            sanitizePdfText(fmtMoeda(u.ticketMedio))
        ]);
        unitRows.push([
            '-',
            `Todas as Unidades (${unitRows.length})`,
            fmtNum(uTot.qtdAprovada),
            sanitizePdfText(fmtMoeda(uTot.valApresentado)),
            sanitizePdfText(fmtMoeda(uTot.valAprovado)),
            sanitizePdfText(fmtMoeda(uTot.valGlosado)),
            fmtPct(uTot.pctAprovacaoVal),
            '100,0%',
            sanitizePdfText(fmtMoeda(uTot.ticketMedio))
        ]);

        doc.autoTable({
            startY: y2,
            margin: { left: margin, right: margin, bottom: 16 },
            head: [['#', { content: 'Unidade de Saude', styles: { halign: 'center' } }, 'Qtd. Aprov.', 'Apresentado', 'Aprovado', 'Glosado', '% Aprov.', '% Rede', 'Ticket Medio']],
            body: unitRows,
            styles: { fontSize: 7.5, cellPadding: 2, halign: 'center', textColor: [15, 23, 42] },
            headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold' },
            columnStyles: { 1: { halign: 'left', fontStyle: 'bold' } },
            alternateRowStyles: { fillColor: [241, 245, 249] },
            didParseCell: (cellData) => {
                if (cellData.section === 'body' && cellData.row.index === unitRows.length - 1) {
                    cellData.cell.styles.fillColor = [30, 64, 175];
                    cellData.cell.styles.textColor = 255;
                    cellData.cell.styles.fontStyle = 'bold';
                    if (cellData.column.index === 1) cellData.cell.styles.halign = 'center';
                }
            }
        });

        const secDim = view.dimension === 'subgrupo' ? 'unidade' : 'subgrupo';
        const secView = computeTemporalView(dataRef, { dimension: secDim, skipDefaultPeriods: true });
        if (secView && secView.multi.hasDetailedLines && secView.periods.length > 0 && secView.rows.length > 0) {
            doc.addPage();
            const y3 = drawPdfSectionTitle(doc, `3. Variacao Temporal Complementar - ${dimLabels[secDim]}`, margin, 14, contentW);
            const secSpec = buildPdfTemporalTableSpec(secView, state.temporalDisplayMode || 'both');
            doc.autoTable({
                startY: y3,
                margin: { left: margin, right: margin, bottom: 16 },
                head: secSpec.head,
                body: secSpec.body,
                styles: { fontSize: secSpec.fontSize, cellPadding: 1.8, halign: 'center', valign: 'middle', textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.2 },
                columnStyles: { 0: { halign: 'left', fontStyle: 'bold', cellWidth: 58 } },
                alternateRowStyles: { fillColor: [248, 250, 252] },
                didParseCell: (cellData) => {
                    if (cellData.section !== 'body') return;
                    if (cellData.row.index === 0) {
                        cellData.cell.styles.fillColor = [30, 64, 175];
                        cellData.cell.styles.textColor = 255;
                        cellData.cell.styles.fontStyle = 'bold';
                        if (cellData.column.index === 0) cellData.cell.styles.halign = 'center';
                        return;
                    }
                    if (cellData.column.index === secSpec.varColIndex) {
                        const raw = String(cellData.cell.raw || '');
                        cellData.cell.styles.fontStyle = 'bold';
                        if (raw.startsWith('-')) cellData.cell.styles.textColor = [220, 38, 38];
                        else if (raw.startsWith('+')) cellData.cell.styles.textColor = [5, 150, 105];
                    }
                }
            });
        }

        const totalPages = doc.getNumberOfPages();
        const scaarImg = root.SCAAR_LOGO_BASE64 || null;
        for (let p = 1; p <= totalPages; p++) {
            doc.setPage(p);
            if (root.PDFExport && typeof root.PDFExport.addFooter === 'function') {
                root.PDFExport.addFooter(doc, pageW, pageH, p, totalPages, scaarImg);
            } else {
                doc.setFillColor(240, 245, 250);
                doc.rect(0, pageH - 12, pageW, 12, 'F');
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(7.5);
                doc.setTextColor(100, 116, 139);
                doc.text('ARGOS - Monitoramento Inteligente. Gestao Eficiente | PDF Comparativo', margin, pageH - 5);
                doc.text(`Pagina ${p} de ${totalPages}`, pageW - margin, pageH - 5, { align: 'right' });
            }
        }

        const munSlug = String(dataRef.municipio || 'MUNICIPIO').replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase();
        const ufSlug = String(dataRef.uf || 'BR').replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase();
        doc.save(`ARGOS_PDF_COMPARATIVO_${munSlug}_${ufSlug}.pdf`);
        if (typeof root.showToast === 'function') root.showToast('PDF Comparativo exportado com sucesso!', 'success');
    }

    function styleExcelHeaderRow(row, fillArgb = 'FF0A4B8C', textArgb = 'FFFFFFFF') {
        if (!row) return;
        row.height = 22;
        row.font = { bold: true, color: { argb: textArgb }, size: 10 };
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
    }

    function registerExcelLogo(wb) {
        if (root.ArgosExcelHeader && typeof root.ArgosExcelHeader.registerLogo === 'function') {
            return root.ArgosExcelHeader.registerLogo(wb);
        }
        try {
            const customLogo = root.NOVA_BACABAL_LOGO_BASE64 || (typeof root.localStorage !== 'undefined' && root.localStorage.getItem('argos_custom_logo')) || root.SCAAR_LOGO_BASE64 || null;
            if (!customLogo || typeof wb.addImage !== 'function') return null;
            const match = String(customLogo).match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
            if (!match) return null;
            const ext = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
            return wb.addImage({ base64: match[2], extension: ext });
        } catch (e) {
            return null;
        }
    }

    function applyExcelInstitutionalHeader(ws, logoId, dataRef, sheetTitle, filterLine, colCount) {
        const mun = dataRef.municipio || 'Municipio';
        const uf = dataRef.uf || '';
        const cmp = dataRef.competencia || 'Consolidado';
        const nowStr = new Date().toLocaleString('pt-BR');
        const subtitle = `Município: ${mun}${uf ? ` - ${uf}` : ''} | Competência(s): ${cmp} | Gerado em: ${nowStr}${filterLine ? ` | ${filterLine}` : ''}`;

        if (root.ArgosExcelHeader && typeof root.ArgosExcelHeader.applyHeader === 'function') {
            return root.ArgosExcelHeader.applyHeader(ws, logoId, {
                colCount: colCount || 2,
                reportTitle: sheetTitle,
                subtitle
            });
        }

        const colsTotal = Math.max(7, colCount || 2);
        const lines = [
            'PREFEITURA MUNICIPAL DE BACABAL-MA',
            'SECRETARIA MUNICIPAL DE SAÚDE',
            'SUPERINTENDÊNCIA DE CONTROLE, AVALIAÇÃO, AUDITORIA E REGULAÇÃO - SCAAR',
            'CNPJ 07.186.334/0001-40'
        ];
        lines.forEach((txt, idx) => {
            const rowNum = idx + 1;
            const row = ws.getRow(rowNum);
            row.height = idx < 2 ? 19 : 17;
            try { ws.mergeCells(rowNum, 2, rowNum, colsTotal); } catch (e) {}
            const c = typeof ws.getCell === 'function' ? ws.getCell(rowNum, 2) : null;
            if (c) {
                c.value = txt;
                c.font = { name: 'Calibri', bold: idx < 2, size: idx < 2 ? 12 : 10.5, color: { argb: 'FF0B4F8A' } };
                c.alignment = { vertical: 'middle', horizontal: 'center' };
            }
        });
        const r5 = ws.getRow(5);
        r5.height = 20;
        try { ws.mergeCells(5, 1, 5, colsTotal); } catch (e) {}
        const c5 = typeof ws.getCell === 'function' ? ws.getCell(5, 1) : null;
        if (c5) {
            c5.value = `${sheetTitle} | ${subtitle}`;
            c5.font = { name: 'Calibri', bold: true, size: 9.5, color: { argb: 'FF1E3A8A' } };
            c5.alignment = { vertical: 'middle', horizontal: 'center' };
        }
        ws.getRow(6).height = 8;
        if (logoId !== null && logoId !== undefined && typeof ws.addImage === 'function') {
            try { ws.addImage(logoId, { tl: { col: 0.12, row: 0.45 }, ext: { width: 168, height: 58 } }); } catch (e) {}
        }
        return { headerRowCount: 6, tableStartRow: 7, lastCol: colsTotal, logoId };
    }

    function ensureCompLogoColWidth(ws) {
        if (root.ArgosExcelHeader && typeof root.ArgosExcelHeader.ensureLogoColumnWidth === 'function') {
            root.ArgosExcelHeader.ensureLogoColumnWidth(ws);
        } else if (ws && typeof ws.getColumn === 'function') {
            const colA = ws.getColumn(1);
            if (colA && (Number(colA.width) || 0) < 26) colA.width = 26;
        }
    }

    async function exportExcel() {
        if (!root.ExcelJS || !root.ExcelJS.Workbook) {
            if (typeof root.showToast === 'function') root.showToast('Biblioteca ExcelJS não carregada.', 'error');
            return;
        }
        if (!state.lastSnapshot) render(state.lastData);
        const snapshot = state.lastSnapshot;
        const dataRef = state.lastData || {};
        const view = computeTemporalView(dataRef);
        if (!snapshot || !view) return;

        const wb = new root.ExcelJS.Workbook();
        wb.creator = 'FPA ARGOS';
        wb.lastModifiedBy = 'FPA ARGOS';
        wb.created = new Date();
        const logoId = registerExcelLogo(wb);

        const t = snapshot.comparativoUnidades.totais || {};
        const ins = snapshot.insights || {};
        const granLabels = { mensal: 'Meses', quadrimestre: 'Quadrimestres (SUS/RDQA)', semestre: 'Semestres' };
        const dimLabels = { unidade: 'Por Unidade', subgrupo: 'Por Subgrupo SIGTAP', procedimento: 'Por Procedimento', cbo: 'Por CBO' };
        const filterSummary = `Visão: ${dimLabels[view.dimension]} | Agrupamento: ${granLabels[state.temporalGranularity]}`;

        const ws1 = wb.addWorksheet('Resumo_Executivo');
        const h1Info = applyExcelInstitutionalHeader(ws1, logoId, dataRef, 'Resumo Executivo e Destaques', filterSummary, 2);
        ws1.views = [{ state: 'frozen', ySplit: h1Info.tableStartRow }];
        styleExcelHeaderRow(ws1.addRow(['Indicador Gerencial', 'Valor / Descrição']));
        const resumoRows = [
            ['Município / UF', `${dataRef.municipio || '—'} - ${dataRef.uf || ''}`],
            ['Visão Ativa na Tela', `${dimLabels[view.dimension]} (${granLabels[state.temporalGranularity]})`],
            ['Períodos Comparados', view.periods.map(p => p.label).join(', ') || '—'],
            ['Valor Total no Recorte', view.totals.totalValor || 0],
            ['Quantidade Total no Recorte', view.totals.totalQtd || 0],
            ['Variação Temporal (R$)', view.totals.deltaValorAbs || 0],
            ['Unidades na Rede', (snapshot.comparativoUnidades.unidades || []).length],
            ['Valor Aprovado Geral', t.valAprovado || 0],
            ['Valor Glosado Geral', t.valGlosado || 0],
            ['% Aprovação Financeira', (t.pctAprovacaoVal || 0) / 100]
        ];
        if (ins.liderFaturamento) resumoRows.push(['Líder em Faturamento', `${ins.liderFaturamento.nome} (${fmtMoeda(ins.liderFaturamento.valAprovado)})`]);
        if (ins.subgrupoLider) resumoRows.push(['Subgrupo/Grupo Líder', `${ins.subgrupoLider.codigo} — ${ins.subgrupoLider.nome}`]);
        if (ins.maiorGlosa) resumoRows.push(['Maior Glosa', `${ins.maiorGlosa.nome} (${fmtMoeda(ins.maiorGlosa.valGlosado)})`]);
        resumoRows.forEach((arr, idx) => {
            const r = ws1.addRow(arr);
            if ([3, 5, 7, 8].includes(idx)) r.eachCell((cell, col) => { if (col === 2) cell.numFmt = 'R$ #,##0.00'; });
            if (idx === 9) r.eachCell((cell, col) => { if (col === 2) cell.numFmt = '0.00%'; });
        });
        ws1.columns = [{ width: 34 }, { width: 58 }];
        ensureCompLogoColWidth(ws1);

        const periods = view.periods || [];
        const totalColsActive = 1 + periods.length * 2 + 4 + 3;
        const wsActive = wb.addWorksheet('Variacao_Temporal_Ativa');
        const hActInfo = applyExcelInstitutionalHeader(wsActive, logoId, dataRef, `Variação Temporal — ${dimLabels[view.dimension]}`, filterSummary, totalColsActive);
        const rAct1 = hActInfo.tableStartRow;
        const rAct2 = rAct1 + 1;
        wsActive.views = [{ state: 'frozen', xSplit: 1, ySplit: rAct2 }];

        const h1 = ['Descrição'];
        const h2 = [''];
        periods.forEach(p => {
            h1.push(p.label, '');
            h2.push('Qtd.', 'Valor (R$)');
        });
        h1.push('Total Período', '', 'Média', '', '% Rede', `Variação R$ (${view.multi.basePeriodKey || '—'} → ${view.multi.lastPeriodKey || '—'})`, 'Variação %', 'Variação Qtd.');
        h2.push('Qtd.', 'Valor (R$)', 'Qtd.', 'Valor (R$)', '', '', '', '');
        const rH1 = wsActive.addRow(h1);
        const rH2 = wsActive.addRow(h2);
        styleExcelHeaderRow(rH1, 'FF1E3A8A', 'FFFFFFFF');
        styleExcelHeaderRow(rH2, 'FFDBEAFE', 'FF1E3A8A');
        try {
            wsActive.mergeCells(rAct1, 1, rAct2, 1);
            let colCursor = 2;
            for (let i = 0; i < periods.length + 2; i++) {
                wsActive.mergeCells(rAct1, colCursor, rAct1, colCursor + 1);
                colCursor += 2;
            }
            for (let j = 0; j < 4; j++) {
                wsActive.mergeCells(rAct1, colCursor + j, rAct2, colCursor + j);
            }
        } catch (e) {}

        const vt = view.totals || {};
        const appendTempRow = (label, cellsMap, totQ, totV, medQ, medV, pctRede, dVal, dPct, dQtd, isTotal) => {
            const arr = [label];
            periods.forEach(p => {
                const c = (cellsMap && cellsMap[p.key]) || { qtd: 0, valor: 0 };
                arr.push(c.qtd || 0, c.valor || 0);
            });
            arr.push(totQ || 0, totV || 0, medQ || 0, medV || 0, (pctRede || 0) / 100, dVal || 0, dPct !== null ? (dPct || 0) / 100 : 'Novo', dQtd || 0);
            const row = wsActive.addRow(arr);
            row.eachCell((cell, col) => {
                if (isTotal) {
                    cell.font = { bold: true, color: { argb: 'FF0A4B8C' } };
                    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
                }
                const pairLimit = 1 + (periods.length + 2) * 2;
                if (col > 1 && col <= pairLimit) {
                    cell.numFmt = col % 2 === 0 ? '#,##0' : 'R$ #,##0.00';
                } else if (col === pairLimit + 1 || col === pairLimit + 3) {
                    if (typeof cell.value === 'number') cell.numFmt = '0.00%';
                } else if (col === pairLimit + 2) {
                    cell.numFmt = 'R$ #,##0.00';
                } else if (col === pairLimit + 4) {
                    cell.numFmt = '#,##0';
                }
            });
        };

        appendTempRow(view.totalRowLabel, vt.cells, vt.totalQtd, vt.totalValor, vt.mediaQtd, vt.mediaValor, 100, vt.deltaValorAbs, vt.deltaValorPct, vt.deltaQtdAbs, true);
        view.rows.forEach(r => {
            const label = view.dimension === 'unidade' ? r.nome : `${r.codigo} — ${r.nome}`;
            appendTempRow(label, r.cells, r.totalQtd, r.totalValor, r.mediaQtd, r.mediaValor, r.pctParticipacao, r.deltaValorAbs, r.deltaValorPct, r.deltaQtdAbs, false);
        });
        wsActive.columns = [{ width: 38 }, ...Array.from({ length: totalColsActive - 1 }, (_, i) => ({ width: i % 2 === 0 ? 14 : 18 }))];
        ensureCompLogoColWidth(wsActive);

        const ws2 = wb.addWorksheet('Comparativo_Unidades');
        const h2Info = applyExcelInstitutionalHeader(ws2, logoId, dataRef, 'Consolidado Comparativo por Unidade', filterSummary, 12);
        ws2.views = [{ state: 'frozen', ySplit: h2Info.tableStartRow }];
        styleExcelHeaderRow(ws2.addRow([
            'Rank', 'CNES', 'Unidade de Saúde', 'Qtd. Apresentada', 'Qtd. Aprovada',
            'Qtd. Glosada', 'Valor Apresentado (R$)', 'Valor Aprovado (R$)', 'Valor Glosado (R$)',
            '% Aprovação', '% Participação', 'Ticket Médio (R$)'
        ]));
        (snapshot.comparativoUnidades.unidades || []).forEach(u => {
            const row = ws2.addRow([
                u.rank, u.cnes, u.nome, u.qtdApresentada, u.qtdAprovada,
                u.qtdGlosada, u.valApresentado, u.valAprovado, u.valGlosado,
                u.pctAprovacaoVal / 100, u.pctParticipacao / 100, u.ticketMedio
            ]);
            row.eachCell((cell, col) => {
                if ([7, 8, 9, 12].includes(col)) cell.numFmt = 'R$ #,##0.00';
                if ([10, 11].includes(col)) cell.numFmt = '0.00%';
            });
        });
        ws2.columns = [
            { width: 8 }, { width: 12 }, { width: 38 }, { width: 16 }, { width: 16 },
            { width: 14 }, { width: 20 }, { width: 20 }, { width: 18 },
            { width: 14 }, { width: 14 }, { width: 18 }
        ];
        ensureCompLogoColWidth(ws2);

        const mat = snapshot.matriz || { columns: [], rows: [] };
        const cols = mat.columns || [];
        const ws3 = wb.addWorksheet('Matriz_Unidade_Subgrupo');
        const h3Info = applyExcelInstitutionalHeader(ws3, logoId, dataRef, 'Matriz Unidade × Subgrupo SIGTAP (Completa)', filterSummary, cols.length + 2);
        ws3.views = [{ state: 'frozen', xSplit: 1, ySplit: h3Info.tableStartRow }];
        styleExcelHeaderRow(ws3.addRow([
            'Unidade de Saúde',
            ...cols.map(c => `${c.codigo} - ${c.nome}`),
            'Total Unidade'
        ]));
        (mat.rows || []).forEach(r => {
            const vals = cols.map(c => (r.cells[c.codigo] || {}).value || 0);
            const row = ws3.addRow([r.unidadeNome, ...vals, r.total]);
            if (!isQtyMetric(state.metric) && !isPctMetric(state.metric)) {
                row.eachCell((cell, col) => { if (col > 1) cell.numFmt = 'R$ #,##0.00'; });
            }
        });
        ws3.columns = [{ width: 36 }, ...cols.map(() => ({ width: 22 })), { width: 18 }];
        ensureCompLogoColWidth(ws3);

        const ws4 = wb.addWorksheet('Comparativo_Temporal');
        const h4Info = applyExcelInstitutionalHeader(ws4, logoId, dataRef, 'Comparativo Temporal Consolidado (Unidades e Subgrupos)', filterSummary, 7);
        ws4.views = [{ state: 'frozen', ySplit: h4Info.tableStartRow }];
        const temp = snapshot.temporal || {};
        const cBase = temp.compBase || 'Base (A)';
        const cComp = temp.compComparada || 'Comparada (B)';
        styleExcelHeaderRow(ws4.addRow(['Tipo', 'Código / CNES', 'Descrição', cBase, cComp, 'Delta Absoluto', 'Delta %']));
        (temp.porUnidade || []).forEach(u => {
            const row = ws4.addRow(['Unidade', u.cnes || u.id, u.nome, u.valBase, u.valComparada, u.deltaAbs, u.deltaPct !== null ? u.deltaPct / 100 : 'Novo']);
            row.eachCell((cell, col) => {
                if ([4, 5, 6].includes(col) && !isQtyMetric(state.metric)) cell.numFmt = 'R$ #,##0.00';
                if (col === 7 && typeof cell.value === 'number') cell.numFmt = '0.00%';
            });
        });
        (temp.porSubgrupo || []).forEach(s => {
            const row = ws4.addRow([state.nivel === 'grupo' ? 'Grupo' : 'Subgrupo', s.codigo, s.nome, s.valBase, s.valComparada, s.deltaAbs, s.deltaPct !== null ? s.deltaPct / 100 : 'Novo']);
            row.eachCell((cell, col) => {
                if ([4, 5, 6].includes(col) && !isQtyMetric(state.metric)) cell.numFmt = 'R$ #,##0.00';
                if (col === 7 && typeof cell.value === 'number') cell.numFmt = '0.00%';
            });
        });
        ws4.columns = [{ width: 12 }, { width: 14 }, { width: 38 }, { width: 18 }, { width: 18 }, { width: 18 }, { width: 14 }];
        ensureCompLogoColWidth(ws4);

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new root.Blob([buffer], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        const url = root.URL.createObjectURL(blob);
        const a = document.createElement('a');
        const munSlug = String(dataRef.municipio || 'MUNICIPIO').replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase();
        const ufSlug = String(dataRef.uf || 'BR').replace(/[^a-zA-Z0-9]+/g, '_').toUpperCase();
        a.href = url;
        a.download = `ARGOS_COMPARATIVO_${munSlug}_${ufSlug}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        root.URL.revokeObjectURL(url);
        if (typeof root.showToast === 'function') root.showToast('Planilha Excel Comparativa exportada com sucesso!', 'success');
    }

    const api = {
        init,
        render,
        openPresentationMode,
        closePresentationMode,
        nextSlide,
        prevSlide,
        setTemporalDimension,
        setTemporalSmartSelection,
        exportPDF,
        exportExcel,
        getState: () => ({ ...state })
    };

    root.ComparativosModule = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
