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

    function renderTemporalMultiBlock(data) {
        const container = $('compTemporalTableContainer');
        const engine = root.ComparativosEngine;
        if (!container || !engine) return;
        const baseData = data || state.lastData;
        if (!baseData) return;

        const unitIds = resolveSelectedUnitIds(baseData);
        const subgrupoCodes = state.subgrupoFilter && state.subgrupoFilter !== 'all' ? [state.subgrupoFilter] : [];
        let multi = engine.buildVariacaoTemporalMultiPeriodo(baseData, {
            granularity: state.temporalGranularity,
            dimension: state.temporalDimension,
            nivel: state.nivel,
            valueKind: state.metric,
            compareMode: state.temporalCompareMode,
            selectedPeriods: state.temporalSelectedPeriods,
            unitIds,
            subgrupoCodes
        });

        const availKeys = new Set((multi.availablePeriods || []).map(p => String(p.key)));
        const validSelected = (state.temporalSelectedPeriods || []).filter(k => availKeys.has(String(k)));
        if (validSelected.length === 0 && (multi.availablePeriods || []).length > 0) {
            state.temporalSelectedPeriods = multi.availablePeriods.slice(-2).map(p => p.key);
            if (multi.availablePeriods.length > 2) {
                multi = engine.buildVariacaoTemporalMultiPeriodo(baseData, {
                    granularity: state.temporalGranularity,
                    dimension: state.temporalDimension,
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
        state.lastTemporalMulti = multi;

        renderTemporalPeriodChips(multi.availablePeriods, state.temporalSelectedPeriods);
        renderTemporalSmartFilter(multi.rows || []);

        const selectedItemKeys = state.temporalSelectedItems[state.temporalDimension] || [];
        const selectedItemSet = selectedItemKeys.length > 0 ? new Set(selectedItemKeys.map(String)) : null;

        let rows = selectedItemSet
            ? (multi.rows || []).filter(r => selectedItemSet.has(String(r.id)))
            : [...(multi.rows || [])];

        const zeradosAll = rows.filter(r => r.zeradoUltimoPeriodo);
        const countEl = $('compTemporalZeradosCount');
        if (countEl) countEl.textContent = String(zeradosAll.length);

        if (!multi.hasDetailedLines || (multi.periods || []).length === 0) {
            container.innerHTML = '<div style="padding:1.25rem;color:#64748b;">Importe competências com linhas detalhadas para analisar a variação multi-período por Unidade, Subgrupo, Procedimento e CBO.</div>';
            return;
        }

        if (state.temporalZeradosOnly) {
            rows = rows.filter(r => r.zeradoUltimoPeriodo);
        }
        if (state.temporalSearch) {
            const q = state.temporalSearch;
            rows = rows.filter(r =>
                String(r.codigo || '').toLowerCase().includes(q) ||
                String(r.nome || '').toLowerCase().includes(q)
            );
        }

        if (state.temporalSort === 'delta_up') {
            rows.sort((a, b) => b.deltaValorAbs - a.deltaValorAbs);
        } else if (state.temporalSort === 'delta_down') {
            rows.sort((a, b) => a.deltaValorAbs - b.deltaValorAbs);
        } else if (state.temporalSort === 'qtd_desc') {
            rows.sort((a, b) => b.totalQtd - a.totalQtd || b.totalValor - a.totalValor);
        } else {
            rows.sort((a, b) => b.totalValor - a.totalValor || b.totalQtd - a.totalQtd);
        }

        const mode = state.temporalDisplayMode || 'both';
        const showVal = mode !== 'qtd';
        const showQtd = mode !== 'val';
        const colSpanPerPeriod = (showVal && showQtd) ? 2 : 1;
        const periods = multi.periods || [];
        const dimTitles = {
            unidade: 'Unidade de Saúde',
            subgrupo: state.nivel === 'grupo' ? 'Grupo SIGTAP' : 'Subgrupo SIGTAP',
            procedimento: 'Procedimento SIGTAP',
            cbo: 'Ocupação (CBO)'
        };

        const headerRow1 = [
            `<th rowspan="2">${escapeHtml(dimTitles[state.temporalDimension] || 'Descrição')}</th>`,
            ...periods.map((p, idx) => {
                const pCls = idx % 2 === 0 ? 'comp-period-even' : 'comp-period-odd';
                return `<th colspan="${colSpanPerPeriod}" class="${pCls} comp-group-start">${escapeHtml(p.label)}</th>`;
            }),
            `<th colspan="${colSpanPerPeriod}" class="comp-period-total comp-group-start">Total Período</th>`,
            `<th colspan="${colSpanPerPeriod}" class="comp-period-avg comp-group-start">Média</th>`,
            '<th rowspan="2" class="comp-group-start">% Rede</th>',
            `<th rowspan="2" class="comp-group-start">Variação (${escapeHtml(multi.basePeriodKey || '—')} → ${escapeHtml(multi.lastPeriodKey || '—')})</th>`
        ].join('');

        const subColsHtml = (cls) =>
            `${showQtd ? `<th class="${cls} comp-group-start">Qtd.</th>` : ''}` +
            `${showVal ? `<th class="${cls}${!showQtd ? ' comp-group-start' : ''}">Valor (R$)</th>` : ''}`;
        const headerRow2 = [
            ...periods.map((_, idx) => subColsHtml(idx % 2 === 0 ? 'comp-period-even' : 'comp-period-odd')),
            subColsHtml('comp-period-total'),
            subColsHtml('comp-period-avg')
        ].join('');

        const renderCells = (cellObj, cls) => {
            const c = cellObj || { qtd: 0, valor: 0 };
            return `${showQtd ? `<td class="${cls} comp-qty-cell comp-group-start">${escapeHtml(fmtNum(c.qtd))}</td>` : ''}` +
                   `${showVal ? `<td class="${cls} comp-val-cell${!showQtd ? ' comp-group-start' : ''}">${escapeHtml(fmtMoeda(c.valor))}</td>` : ''}`;
        };

        const round2 = (n) => Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
        const calcDeltaPct = (base, comp) => (base === 0 ? (comp === 0 ? 0 : null) : round2(((comp - base) / base) * 100));

        const t = (() => {
            if (!selectedItemSet && !state.temporalZeradosOnly && !state.temporalSearch) {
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
        const totalRowLabel = totalLabels[state.temporalDimension] || `Total (${fmtNum(rows.length)})`;
        const totalRowHtml = `
            <tr class="comp-temporal-total-row">
                <td>${escapeHtml(totalRowLabel)}</td>
                ${periods.map((p, idx) => renderCells((t.cells || {})[p.key], idx % 2 === 0 ? 'comp-period-even' : 'comp-period-odd')).join('')}
                ${renderCells({ qtd: t.totalQtd, valor: t.totalValor }, 'comp-period-total')}
                ${renderCells({ qtd: t.mediaQtd, valor: t.mediaValor }, 'comp-period-avg')}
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
                    ${renderCells({ qtd: r.totalQtd, valor: r.totalValor }, 'comp-period-total')}
                    ${renderCells({ qtd: r.mediaQtd, valor: r.mediaValor }, 'comp-period-avg')}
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

    async function exportPDF() {
        if (!root.jspdf || !root.jspdf.jsPDF) {
            if (typeof root.showToast === 'function') root.showToast('Biblioteca jsPDF não carregada.', 'error');
            return;
        }
        if (!state.lastSnapshot) render(state.lastData);
        const snapshot = state.lastSnapshot;
        if (!snapshot) return;

        const doc = new root.jspdf.jsPDF('l', 'mm', 'a4');
        const pageW = doc.internal.pageSize.getWidth();
        const pageH = doc.internal.pageSize.getHeight();
        const margin = 12;
        const dataRef = state.lastData || {};

        let curY = 38;
        if (root.PDFExport && typeof root.PDFExport.drawUnifiedHeader === 'function') {
            const hInfo = await root.PDFExport.drawUnifiedHeader(
                doc,
                dataRef,
                `Comparativos Gerenciais — ${metricLabel()}`,
                pageW,
                margin
            );
            curY = (hInfo && hInfo.headerBottomY ? hInfo.headerBottomY : 36) + 4;
        } else {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(13);
            doc.text('ARGOS — Comparativos Gerenciais (Sala de Situação)', margin, 16);
            curY = 24;
        }

        // KPIs resumidos
        const t = snapshot.comparativoUnidades.totais || {};
        const kpiW = (pageW - margin * 2 - 9) / 4;
        const kpis = [
            { label: 'UNIDADES ATIVAS', val: fmtNum((snapshot.comparativoUnidades.unidades || []).length) },
            { label: 'VALOR APROVADO', val: fmtMoeda(t.valAprovado) },
            { label: 'GLOSA FINANCEIRA', val: fmtMoeda(t.valGlosado) },
            { label: '% APROVAÇÃO', val: fmtPct(t.pctAprovacaoVal) }
        ];
        kpis.forEach((k, idx) => {
            const x = margin + idx * (kpiW + 3);
            doc.setFillColor(248, 250, 252);
            doc.setDrawColor(203, 213, 225);
            doc.roundedRect(x, curY, kpiW, 15, 2, 2, 'FD');
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(7.5);
            doc.setTextColor(100, 116, 139);
            doc.text(k.label, x + 3, curY + 5);
            doc.setFontSize(10.5);
            doc.setTextColor(15, 23, 42);
            doc.text(String(k.val), x + 3, curY + 11.5);
        });
        curY += 20;

        // Insights
        const ins = snapshot.insights || {};
        const insightLines = [];
        if (ins.liderFaturamento) insightLines.push(`• Líder em Faturamento: ${ins.liderFaturamento.nome} (${fmtMoeda(ins.liderFaturamento.valAprovado)})`);
        if (ins.subgrupoLider) insightLines.push(`• ${state.nivel === 'grupo' ? 'Grupo' : 'Subgrupo'} Líder: ${ins.subgrupoLider.codigo} — ${ins.subgrupoLider.nome} (${fmtMetric(ins.subgrupoLider.total)})`);
        if (ins.maiorCrescimento) insightLines.push(`• Maior Expansão: ${ins.maiorCrescimento.nome} (${formatDeltaText(ins.maiorCrescimento)})`);
        if (ins.maiorGlosa) insightLines.push(`• Maior Glosa: ${ins.maiorGlosa.nome} (${fmtMoeda(ins.maiorGlosa.valGlosado)})`);

        if (insightLines.length > 0) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9);
            doc.setTextColor(10, 75, 140);
            doc.text('Destaques Gerenciais:', margin, curY);
            curY += 4.5;
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(51, 65, 85);
            insightLines.forEach(line => {
                doc.text(line, margin + 2, curY);
                curY += 4.2;
            });
            curY += 3;
        }

        // Gráficos na página 1
        const imgUnits = captureCanvasImage('chartCompUnidadesBar');
        const imgSub = captureCanvasImage('chartCompSubgrupoStacked');
        const imgH = Math.max(48, pageH - curY - 14);
        const halfW = (pageW - margin * 2 - 6) / 2;
        if (imgUnits) doc.addImage(imgUnits, 'PNG', margin, curY, halfW, imgH);
        if (imgSub) doc.addImage(imgSub, 'PNG', margin + halfW + 6, curY, halfW, imgH);

        // Página 2: Ranking Unidades + Matriz Unidade x Subgrupo
        doc.addPage();
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(11);
        doc.setTextColor(10, 75, 140);
        doc.text('1. Comparativo Consolidado por Unidade Executora', margin, 16);

        const unitRows = (snapshot.comparativoUnidades.unidades || []).map(u => [
            u.rank,
            u.nome,
            fmtNum(u.qtdAprovada),
            fmtMoeda(u.valApresentado),
            fmtMoeda(u.valAprovado),
            fmtMoeda(u.valGlosado),
            fmtPct(u.pctAprovacaoVal),
            fmtPct(u.pctParticipacao)
        ]);

        doc.autoTable({
            startY: 20,
            margin: { left: margin, right: margin },
            head: [['#', 'Unidade de Saúde', 'Qtd. Aprov.', 'Apresentado', 'Aprovado', 'Glosado', '% Aprov.', '% Part.']],
            body: unitRows,
            styles: { fontSize: 7.5, cellPadding: 2 },
            headStyles: { fillColor: [10, 75, 140], textColor: 255 },
            columnStyles: { 0: { halign: 'center' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { halign: 'right' } }
        });

        let matStartY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : 80) + 8;
        if (snapshot.matriz && snapshot.matriz.hasDetailedLines && snapshot.matriz.rows.length > 0) {
            if (matStartY > pageH - 45) {
                doc.addPage();
                matStartY = 16;
            }
            const compact = root.ComparativosEngine.compactMatrizTopColumns(snapshot.matriz, Math.min(state.topLimit, 8));
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(11);
            doc.setTextColor(10, 75, 140);
            doc.text(`2. Matriz Unidade × ${state.nivel === 'grupo' ? 'Grupo' : 'Subgrupo'} SIGTAP (${metricLabel()})`, margin, matStartY);

            const matHead = ['Unidade de Saúde', ...compact.columns.map(c => c.codigo), 'Total'];
            const matBody = compact.rows.map(r => [
                r.unidadeNome,
                ...compact.columns.map(c => fmtMetric((r.cells[c.codigo] || {}).value || 0)),
                fmtMetric(r.total)
            ]);
            doc.autoTable({
                startY: matStartY + 4,
                margin: { left: margin, right: margin },
                head: [matHead],
                body: matBody,
                styles: { fontSize: 7, cellPadding: 1.8 },
                headStyles: { fillColor: [21, 101, 192], textColor: 255 }
            });
        }

        // Página 3: Comparativo Temporal
        const temp = snapshot.temporal || {};
        if (temp.hasDetailedLines && (temp.competencias || []).length >= 2) {
            doc.addPage();
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(11);
            doc.setTextColor(10, 75, 140);
            doc.text(`3. Comparativo Temporal (${temp.compBase} → ${temp.compComparada})`, margin, 16);

            const tempRows = (temp.porUnidade || []).map(u => [
                u.nome,
                fmtMetric(u.valBase),
                fmtMetric(u.valComparada),
                formatDeltaText(u)
            ]);
            doc.autoTable({
                startY: 20,
                margin: { left: margin, right: margin },
                head: [['Unidade de Saúde', temp.compBase, temp.compComparada, 'Variação']],
                body: tempRows,
                styles: { fontSize: 7.5, cellPadding: 2 },
                headStyles: { fillColor: [0, 121, 107], textColor: 255 }
            });

            const imgTemp = captureCanvasImage('chartCompTemporal');
            const chartY = (doc.lastAutoTable ? doc.lastAutoTable.finalY : 90) + 6;
            if (imgTemp && chartY < pageH - 45) {
                doc.addImage(imgTemp, 'PNG', margin, chartY, pageW - margin * 2, pageH - chartY - 14);
            }
        }

        const totalPages = doc.getNumberOfPages();
        for (let p = 1; p <= totalPages; p++) {
            doc.setPage(p);
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(7.5);
            doc.setTextColor(100, 116, 139);
            doc.text(`ARGOS — Visão Gerencial Secretaria de Saúde | Página ${p} de ${totalPages}`, margin, pageH - 6);
        }

        const munSlug = String(dataRef.municipio || 'MUNICIPIO').replace(/[^a-zA-Z0-9]+/g, '_');
        doc.save(`ARGOS_Comparativos_${munSlug}.pdf`);
        if (typeof root.showToast === 'function') root.showToast('PDF Executivo exportado com sucesso!', 'success');
    }

    function styleExcelHeaderRow(row) {
        if (!row) return;
        row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
        row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A4B8C' } };
    }

    async function exportExcel() {
        if (!root.ExcelJS || !root.ExcelJS.Workbook) {
            if (typeof root.showToast === 'function') root.showToast('Biblioteca ExcelJS não carregada.', 'error');
            return;
        }
        if (!state.lastSnapshot) render(state.lastData);
        const snapshot = state.lastSnapshot;
        if (!snapshot) return;

        const wb = new root.ExcelJS.Workbook();
        const dataRef = state.lastData || {};
        const t = snapshot.comparativoUnidades.totais || {};
        const ins = snapshot.insights || {};

        // Aba 1: Resumo Executivo
        const ws1 = wb.addWorksheet('Resumo_Executivo', { views: [{ state: 'frozen', ySplit: 1 }] });
        styleExcelHeaderRow(ws1.addRow(['Indicador Gerencial', 'Valor / Descrição']));
        ws1.addRow(['Município / UF', `${dataRef.municipio || '—'} - ${dataRef.uf || ''}`]);
        ws1.addRow(['Métrica em Foco', metricLabel()]);
        ws1.addRow(['Unidades Comparadas', (snapshot.comparativoUnidades.unidades || []).length]);
        ws1.addRow(['Valor Apresentado', t.valApresentado || 0]);
        ws1.addRow(['Valor Aprovado', t.valAprovado || 0]);
        ws1.addRow(['Valor Glosado', t.valGlosado || 0]);
        ws1.addRow(['% Aprovação Financeira', (t.pctAprovacaoVal || 0) / 100]);
        if (ins.liderFaturamento) ws1.addRow(['Líder em Faturamento', `${ins.liderFaturamento.nome} (${fmtMoeda(ins.liderFaturamento.valAprovado)})`]);
        if (ins.subgrupoLider) ws1.addRow(['Subgrupo/Grupo Líder', `${ins.subgrupoLider.codigo} — ${ins.subgrupoLider.nome}`]);
        if (ins.maiorGlosa) ws1.addRow(['Maior Glosa', `${ins.maiorGlosa.nome} (${fmtMoeda(ins.maiorGlosa.valGlosado)})`]);
        ws1.columns = [{ width: 32 }, { width: 52 }];

        // Aba 2: Comparativo Unidades
        const ws2 = wb.addWorksheet('Comparativo_Unidades', { views: [{ state: 'frozen', ySplit: 1 }] });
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

        // Aba 3: Matriz Completa Unidade x Subgrupo (100% dos subgrupos sem truncamento)
        const ws3 = wb.addWorksheet('Matriz_Unidade_Subgrupo', { views: [{ state: 'frozen', xSplit: 1, ySplit: 1 }] });
        const mat = snapshot.matriz || { columns: [], rows: [] };
        const cols = mat.columns || [];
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

        // Aba 4: Comparativo Temporal
        const ws4 = wb.addWorksheet('Comparativo_Temporal', { views: [{ state: 'frozen', ySplit: 1 }] });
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

        const buffer = await wb.xlsx.writeBuffer();
        const blob = new root.Blob([buffer], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        const url = root.URL.createObjectURL(blob);
        const a = document.createElement('a');
        const munSlug = String(dataRef.municipio || 'MUNICIPIO').replace(/[^a-zA-Z0-9]+/g, '_');
        a.href = url;
        a.download = `ARGOS_Comparativos_${munSlug}.xlsx`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        root.URL.revokeObjectURL(url);
        if (typeof root.showToast === 'function') root.showToast('Planilha Excel exportada com sucesso!', 'success');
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
