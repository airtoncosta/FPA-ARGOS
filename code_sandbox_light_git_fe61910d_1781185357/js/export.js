/**
 * ARGOS — export.js
 * Exportação PDF profissional e Excel gerencial
 * Secretaria Municipal de Saúde — Bacabal/MA
 */

/* =========================================================
   FUNÇÕES AUXILIARES DE EXPORTAÇÃO
   ========================================================= */
function toExportFilterArray(val) {
    if (typeof window !== 'undefined' && typeof window.normalizeFilterList === 'function') {
        return window.normalizeFilterList(val);
    }
    if (Array.isArray(val)) {
        return Array.from(new Set(val.map(v => String(v || '').trim()).filter(v => v && v !== 'all')));
    }
    const s = String(val || '').trim();
    return (!s || s === 'all') ? [] : [s];
}

function getActiveExportFilters() {
    let filtersArr = [];
    let filterTextArr = [];
    
    // Detectar se está no módulo de relatórios ou no dashboard
    const reportSection = document.getElementById('section-relatorios');
    const isReportModule = reportSection && (reportSection.classList.contains('active') || reportSection.style.display === 'block' || window.getComputedStyle(reportSection).display !== 'none');
    
    if (isReportModule) {
        const u = document.getElementById('reportUnidade');
        const m = document.getElementById('reportMes');
        const a = document.getElementById('reportAno');
        if (u && u.value && u.value !== 'all') {
            const txt = u.options[u.selectedIndex]?.text;
            filtersArr.push(txt);
            filterTextArr.push(`Unidade: ${txt}`);
        }
        if (m && m.value && m.value !== 'all') {
            const txt = m.options[m.selectedIndex]?.text;
            filtersArr.push(txt);
            filterTextArr.push(`Mês: ${txt}`);
        }
        if (a && a.value && a.value !== 'all') {
            const txt = a.options[a.selectedIndex]?.text || a.value;
            filtersArr.push(txt);
            filterTextArr.push(`Ano: ${txt}`);
        }
    } else {
        const f = APP_STATE.filters || {};
        const resolveLabels = (id, rawVal) => {
            const vals = toExportFilterArray(rawVal);
            if (vals.length === 0) return [];
            const el = document.getElementById(id);
            if (el && el.options) {
                const opts = Array.from(el.options);
                const optMap = new Map(opts.map(o => [String(o.value), String(o.text || o.value).trim()]));
                return vals.map(v => {
                    if (optMap.has(String(v))) return optMap.get(String(v));
                    if (vals.length === 1 && el.selectedIndex >= 0 && opts[el.selectedIndex] && opts[el.selectedIndex].text) {
                        return String(opts[el.selectedIndex].text).trim();
                    }
                    return String(v);
                });
            }
            return vals;
        };

        const filterDefs = [
            { id: 'filterUnidade', key: 'unidade', label: 'Unidade' },
            { id: 'filterMes', key: 'mes', label: 'Mês' },
            { id: 'filterAno', key: 'ano', label: 'Ano' },
            { id: 'filterProcedimento', key: 'procedimento', label: 'Procedimento' },
            { id: 'filterCbo', key: 'cbo', label: 'CBO' },
            { id: 'filterStatus', key: 'status', label: 'Status' }
        ];

        filterDefs.forEach(def => {
            const labels = resolveLabels(def.id, f[def.key]);
            if (labels.length > 0) {
                filtersArr.push(...labels);
                filterTextArr.push(`${def.label}: ${labels.join(', ')}`);
            }
        });
    }
    return { filtersArr, filterTextArr };
}

function getSmartFileName(d, baseTitle) {
    const mun = d.municipio || (window.datasets && window.datasets[0] && window.datasets[0].municipio) || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal';
    const uf = d.uf || (window.datasets && window.datasets[0] && window.datasets[0].uf) || (APP_STATE.data && APP_STATE.data.uf) || 'MA';
    
    const { filtersArr } = getActiveExportFilters();
    
    let filterStr = filtersArr.length > 0 ? '_' + filtersArr.join('_') : '';
    filterStr = filterStr.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
    
    const safeMunUf = `${mun}_${uf}`.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/gi, '');
    const safeBase = baseTitle.replace(/\s+/g, '_').replace(/[^a-zA-Z0-9_]/g, '');
    
    return `ARGOS_${safeBase}${filterStr}_${safeMunUf}`.toUpperCase() + '.pdf';
}

/* =========================================================
   EXPORTAÇÃO PDF
   ========================================================= */
const PDFExport = {

    /**
     * Exportar relatório executivo completo
     */
    exportExecutivo() {
        const d = window.getReportFilteredData() || APP_STATE.data;
        if (!d) { showToast('⚠️ Carregue os dados antes de exportar.', 'warn'); return; }

        showLoading('Gerando PDF...');

        setTimeout(async () => {
            try {
                // Usar logo SCAAR em Base64 para total compatibilidade offline (CORS/protocolo file://)
                const scaarImg = window.SCAAR_LOGO_BASE64 || null;

                const { jsPDF } = window.jspdf;
                // MODO PAISAGEM
                const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });

                const pageW = doc.internal.pageSize.getWidth();
                const pageH = doc.internal.pageSize.getHeight();
                const margin = 14;

                let y = 10;
                
                // Helper para controlar quebras de página
                let currentPageHasContent = false;
                const ensureNewPage = () => {
                    if (currentPageHasContent) {
                        doc.addPage();
                        y = 15;
                        currentPageHasContent = false;
                    }
                };

                // ── PÁGINA 1: CAPA, RESUMO GERAL (KPIs) E FATURAMENTO MENSAL ──
                
                // ── TÍTULO E HEADER BOX (Capa / Identificação) ──
                const chkCapa = document.getElementById('chkCapa')?.checked ?? true;
                if (chkCapa) {
                    const headerInfo = await this.drawUnifiedHeader(doc, d, 'RELATÓRIO EXECUTIVO DE PRODUÇÃO E FATURAMENTO AMBULATORIAL', pageW, margin);
                    y = Math.max(36, Math.ceil((headerInfo ? headerInfo.headerBottomY : 30) + 6));
                    currentPageHasContent = true;
                } else {
                    y = 15;
                }

                // ── KPI CARDS (Resumo Geral) ──
                const chkResumo = document.getElementById('chkResumo')?.checked ?? true;
                if (chkResumo) {
                    y = this.drawCards(doc, d, y, pageW, margin);
                    currentPageHasContent = true;
                }

                // ── FATURAMENTO POR MÊS ──
                const chkFaturamento = document.getElementById('chkFaturamento')?.checked ?? true;
                if (chkFaturamento && d.faturamentoMensal.length > 0) {
                    if (y > pageH - 45) { 
                        doc.addPage(); 
                        y = 15; 
                    } else { 
                        y += 6; 
                    }
                    y += 10;
                    
                    const getMesExtenso = (mm_aaaa) => {
                        const [mm, aaaa] = mm_aaaa.split('/');
                        const meses = {'01':'Janeiro','02':'Fevereiro','03':'Março','04':'Abril','05':'Maio','06':'Junho','07':'Julho','08':'Agosto','09':'Setembro','10':'Outubro','11':'Novembro','12':'Dezembro'};
                        return (meses[mm] || mm) + '/' + aaaa;
                    };
                    const rowsFat = d.faturamentoMensal.map(m => [
                        getMesExtenso(m.nomeMes),
                        this.formatN(m.qtdApresentada),
                        this.formatN(m.qtdAprovada),
                        this.formatN(m.qtdGlosada),
                        this.formatM(m.valApresentado),
                        this.formatM(m.valAprovado),
                        this.formatM(m.valGlosado),
                        this.formatP(m.pctAprovado)
                    ]);

                    const tot = {
                        qtdApres: d.faturamentoMensal.reduce((s,m) => s + m.qtdApresentada, 0),
                        qtdAprov: d.faturamentoMensal.reduce((s,m) => s + m.qtdAprovada, 0),
                        qtdGlos:  d.faturamentoMensal.reduce((s,m) => s + m.qtdGlosada, 0),
                        valApres: d.faturamentoMensal.reduce((s,m) => s + m.valApresentado, 0),
                        valAprov: d.faturamentoMensal.reduce((s,m) => s + m.valAprovado, 0),
                        valGlos:  d.faturamentoMensal.reduce((s,m) => s + m.valGlosado, 0),
                    };
                    const pctTot = tot.qtdApres > 0 ? (tot.qtdAprov / tot.qtdApres * 100) : 0;
                    rowsFat.push(['TOTAL GERAL', this.formatN(tot.qtdApres), this.formatN(tot.qtdAprov), this.formatN(tot.qtdGlos), this.formatM(tot.valApres), this.formatM(tot.valAprov), this.formatM(tot.valGlos), this.formatP(pctTot)]);

                    doc.autoTable({
                        startY: y,
                        margin: { left: margin, right: margin },
                        head: [['Mês', 'Qtd. Apresentada', 'Qtd. Aprovada', 'Qtd. Glosada', 'Valor Apresentado', 'Valor Aprovado', 'Valor Glosado', '% Aprovado']],
                        body: rowsFat,
                        styles: { fontSize: 8.5, halign: 'center', lineWidth: 0, textColor: 0 },
                        headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                        columnStyles: { 0: { halign: 'left', fontStyle: 'bold' } },
                        alternateRowStyles: { fillColor: [235, 240, 246] },
                        didParseCell: data => {
                            if (data.row.index === rowsFat.length - 1) {
                                data.cell.styles.fillColor = [30, 64, 175];
                                data.cell.styles.textColor = 255;
                                data.cell.styles.fontStyle = 'bold';
                                data.cell.styles.fontSize = 10;
                            }
                        },
                        didDrawPage: data => this.drawTableCard(doc, data, 'FATURAMENTO APROVADO POR MÊS')
                    });

                    y = doc.lastAutoTable.finalY + 8;
                    currentPageHasContent = true;
                }

                // ── PÁGINA 2: EFICIÊNCIA DE FATURAMENTO POR UNIDADE (Rank e todas as unidades) ──
                const chkEficiencia = document.getElementById('chkEficiencia')?.checked ?? true;
                if (chkEficiencia && d.unidades.length > 0) {
                    ensureNewPage();
                    y += 10;

                    const rowsEf = [...d.unidades]
                        .sort((a,b) => b.valAprovado - a.valAprovado)
                        .map((u, i) => {
                            const s = classificarStatus(u.pctAprovacaoVal);
                            return [
                                (i + 1) + 'º',
                                this.cleanPCL(u.nome),
                                this.formatN(u.qtdApresentada),
                                this.formatN(u.qtdAprovada),
                                this.formatP(u.pctAprovacaoQtd),
                                this.formatM(u.valApresentado),
                                this.formatM(u.valAprovado),
                                this.formatM(u.valGlosado),
                                this.formatP(u.pctAprovacaoVal),
                                s.status
                            ];
                        });

                    const rowCount = rowsEf.length;
                    const useCompact = rowCount > 20;
                    const fontSize = useCompact ? (rowCount > 30 ? 6.0 : 6.8) : 7.5;
                    const cellPadding = useCompact ? (rowCount > 30 ? 1.0 : 1.5) : 2.2;

                    doc.autoTable({
                        startY: y,
                        margin: { left: margin, right: margin },
                        head: [['Rank', 'Unidade de Saúde', 'Qtd. Apresentada', 'Qtd. Aprovada', '% Qtd.', 'Valor Apresentado', 'Valor Aprovado', 'Glosa (R$)', '% Fin.', 'Status']],
                        body: rowsEf,
                        styles: { fontSize: fontSize, cellPadding: cellPadding, halign: 'center', lineWidth: 0, textColor: 0 },
                        headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                        columnStyles: {
                            0: { halign: 'center', fontStyle: 'bold', cellWidth: 10 },
                            1: { halign: 'left', cellWidth: 80 },
                            2: { halign: 'right', cellWidth: 22 },
                            3: { halign: 'right', cellWidth: 22 },
                            4: { halign: 'center', cellWidth: 18 },
                            5: { halign: 'right', cellWidth: 27 },
                            6: { halign: 'right', cellWidth: 27 },
                            7: { halign: 'right', cellWidth: 22 },
                            8: { halign: 'center', cellWidth: 18 },
                            9: { halign: 'center', fontStyle: 'bold', cellWidth: 23 }
                        },
                        alternateRowStyles: { fillColor: [235, 240, 246] },
                        didParseCell: data => {
                            if (data.column.index === 9 && data.section === 'body') {
                                const val = data.cell.raw;
                                if (val === 'EXCELENTE') { data.cell.styles.textColor = [27, 94, 32]; data.cell.styles.fontStyle = 'bold'; }
                                else if (val === 'BOA') { data.cell.styles.textColor = [2, 119, 189]; data.cell.styles.fontStyle = 'bold'; }
                                else if (val === 'REGULAR') { data.cell.styles.textColor = [230, 81, 0]; data.cell.styles.fontStyle = 'bold'; }
                                else if (val === 'CRITICA') { data.cell.styles.textColor = [183, 28, 28]; data.cell.styles.fontStyle = 'bold'; }
                            }
                        },
                        didDrawPage: data => this.drawTableCard(doc, data, 'EFICIÊNCIA DE FATURAMENTO POR UNIDADE')
                    });

                    y = doc.lastAutoTable.finalY + 8;
                    currentPageHasContent = true;
                }

                // ── PÁGINA 3: TOP PROCEDIMENTOS E CBO (Um acima do outro, na mesma página) ──
                const chkProcedimentos = document.getElementById('chkProcedimentos')?.checked ?? true;
                const chkCbo = document.getElementById('chkCbo')?.checked ?? true;

                const hasProc = chkProcedimentos && d.procedimentos && d.procedimentos.length > 0;
                const hasCbo = chkCbo && d.cbos && d.cbos.length > 0;

                if (hasProc || hasCbo) {
                    ensureNewPage();
                    y += 10;

                    const tableWidth = pageW - 2 * margin; // Largura total
                    let finalY1 = y;
                    let finalY2 = y;
                    
                    const bothActive = hasProc && hasCbo;
                    
                    // Se ambas as tabelas estiverem ativas, usamos um estilo mais compacto (font 6.5, padding 1.0)
                    // para garantir que caibam juntas sem estourar. Caso contrário, usamos tamanho normal.
                    const fontSize = bothActive ? 6.5 : 7.5;
                    const cellPadding = bothActive ? 1.1 : 2.0;
                    const spacing = bothActive ? 12 : 8;

                    // Top 15 Procedimentos
                    if (hasProc) {
                        const rowsProc = d.procedimentos.slice(0, 15).map((p, i) => [
                            i + 1,
                            p.codigo,
                            p.descricao,
                            this.formatN(p.qtdAprovada),
                            this.formatM(p.valAprovado),
                            p.valUnitario ? this.formatM(p.valUnitario) : '—'
                        ]);

                        doc.autoTable({
                            startY: y,
                            margin: { left: margin, right: margin },
                            tableWidth: tableWidth,
                            head: [['#', 'Código', 'Descrição', 'Qtd. Aprovada', 'Valor Aprovado', 'Valor Unitário']],
                            body: rowsProc,
                            styles: { fontSize: fontSize, cellPadding: cellPadding, halign: 'center', lineWidth: 0, textColor: 0 },
                            headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                            columnStyles: {
                                0: { halign: 'center', fontStyle: 'bold', cellWidth: 10 },
                                1: { halign: 'center', cellWidth: 25 },
                                2: { halign: 'left', cellWidth: 144 },
                                3: { halign: 'right', cellWidth: 25 },
                                4: { halign: 'right', cellWidth: 35 },
                                5: { halign: 'right', cellWidth: 30 }
                            },
                            alternateRowStyles: { fillColor: [235, 240, 246] },
                            didDrawPage: data => this.drawTableCard(doc, data, 'TOP PROCEDIMENTOS')
                        });

                        finalY1 = doc.lastAutoTable.finalY;
                        y = finalY1 + spacing;
                    }

                    // Top 15 CBOs
                    if (hasCbo) {
                        const rowsCbo = d.cbos.slice(0, 15).map((c, i) => [
                            i + 1,
                            c.codigo,
                            c.descricao,
                            this.formatN(c.qtdAprovada),
                            this.formatM(c.valAprovado)
                        ]);

                        doc.autoTable({
                            startY: y,
                            margin: { left: margin, right: margin },
                            tableWidth: tableWidth,
                            head: [['#', 'Código CBO', 'Descrição/Profissão', 'Qtd. Aprovada', 'Valor Aprovado']],
                            body: rowsCbo,
                            styles: { fontSize: fontSize, cellPadding: cellPadding, halign: 'center', lineWidth: 0, textColor: 0 },
                            headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                            columnStyles: {
                                0: { halign: 'center', fontStyle: 'bold', cellWidth: 10 },
                                1: { halign: 'center', cellWidth: 30 },
                                2: { halign: 'left', cellWidth: 159 },
                                3: { halign: 'right', cellWidth: 30 },
                                4: { halign: 'right', cellWidth: 40 }
                            },
                            alternateRowStyles: { fillColor: [235, 240, 246] },
                            didDrawPage: data => this.drawTableCard(doc, data, 'OCUPAÇÕES E PROFISSÕES (CBO)')
                        });

                        finalY2 = doc.lastAutoTable.finalY;
                    }

                    y = Math.max(finalY1, finalY2) + 8;
                    currentPageHasContent = true;
                }

                // ── PÁGINA 4 E SEGUINTES: GLOSAS, AUDITORIA, REGULAÇÃO ──
                let hasPage4Content = false;

                // ── MÓDULO DE GLOSAS ──
                const chkGlosas = document.getElementById('chkGlosas')?.checked ?? true;
                if (chkGlosas) {
                    const comGlosa = d.unidades.filter(u => u.valGlosado > 0);
                    if (comGlosa.length > 0) {
                        if (!hasPage4Content) { ensureNewPage(); hasPage4Content = true; }
                        y += 10;

                        const sortedGlosas = [...comGlosa].sort((a,b) => b.valGlosado - a.valGlosado);
                        const totalGlos = sortedGlosas.reduce((s, u) => s + u.valGlosado, 0);
                        const glosasDet = Array.isArray(d.glosasDetalhadas) ? d.glosasDetalhadas : [];
                        const motivoPorUnidade = {};
                        glosasDet.forEach(g => {
                            if (!g || !g.uId) return;
                            const m = g.motivo || 'Motivo não informado';
                            if (!motivoPorUnidade[g.uId]) motivoPorUnidade[g.uId] = {};
                            motivoPorUnidade[g.uId][m] = (motivoPorUnidade[g.uId][m] || 0) + Number(g.valGlosado || 0);
                        });
                        const rowsGlos = sortedGlosas.map((u, i) => {
                            const pct = totalGlos > 0 ? (u.valGlosado / totalGlos * 100) : 0;
                            const impacto = u.valApresentado > 0 ? (u.valGlosado / u.valApresentado * 100) : 0;
                            const topMotivo = motivoPorUnidade[u.id]
                                ? Object.entries(motivoPorUnidade[u.id]).sort((a, b) => b[1] - a[1])[0][0]
                                : 'Motivo não informado';
                            return [
                                i + 1,
                                this.cleanPCL(u.nome),
                                this.cleanPCL(topMotivo),
                                this.formatN(u.qtdGlosada),
                                this.formatM(u.valGlosado),
                                this.formatP(pct),
                                this.formatP(impacto)
                            ];
                        });

                        doc.autoTable({
                            startY: y,
                            margin: { left: margin, right: margin },
                            head: [['#', 'Unidade', 'Motivo Principal', 'Qtd. Glosada', 'Valor Glosado', '% Total', 'Impacto (%)']],
                            body: rowsGlos,
                            styles: { fontSize: 7.2, halign: 'center', lineWidth: 0, textColor: 0 },
                            headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                            columnStyles: {
                                0: { halign: 'center', fontStyle: 'bold', cellWidth: 10 },
                                1: { halign: 'left', cellWidth: 72 },
                                2: { halign: 'left', cellWidth: 55 }
                            },
                            alternateRowStyles: { fillColor: [235, 240, 246] },
                            didDrawPage: data => this.drawTableCard(doc, data, 'DETALHAMENTO DE GLOSAS POR UNIDADE')
                        });

                        y = doc.lastAutoTable.finalY + 8;
                        currentPageHasContent = true;
                    }
                }

                // ── AUDITORIA INTELIGENTE ──
                const chkAuditoria = document.getElementById('chkAuditoria')?.checked ?? true;
                if (chkAuditoria) {
                    const alertas = gerarAlertasAuditoria(d);
                    if (alertas.length > 0) {
                        if (!hasPage4Content) { ensureNewPage(); hasPage4Content = true; }
                        else if (y > pageH - 45) { doc.addPage(); y = 15; } else { y += 6; }
                        y += 10;

                        const rowsAudit = alertas.map(a => [
                            a.severidadeLabel,
                            a.tipo,
                            a.unidade || '—',
                            a.competencia || d.competencia || '—',
                            a.descricao,
                            a.valor > 0 ? this.formatM(a.valor) : '—'
                        ]);

                        doc.autoTable({
                            startY: y,
                            margin: { left: margin, right: margin },
                            head: [['Severidade', 'Tipo', 'Unidade', 'Competência', 'Descrição', 'Valor Impactado']],
                            body: rowsAudit,
                            styles: { fontSize: 7, halign: 'center', lineWidth: 0, textColor: 0 },
                            headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                            columnStyles: {
                                0: { halign: 'center', fontStyle: 'bold', cellWidth: 25 },
                                1: { halign: 'left', cellWidth: 35 },
                                2: { halign: 'left', cellWidth: 45 },
                                4: { halign: 'left', cellWidth: 80 }
                            },
                            alternateRowStyles: { fillColor: [235, 240, 246] },
                            didDrawPage: data => this.drawTableCard(doc, data, 'REGISTRO DE OCORRÊNCIAS AUDITADAS')
                        });

                        y = doc.lastAutoTable.finalY + 8;
                        currentPageHasContent = true;
                    }
                }

                // ── REGULAÇÃO (SCAAR) ──
                const chkRegulacao = document.getElementById('chkRegulacao')?.checked ?? true;
                if (chkRegulacao && d.unidades.length > 0) {
                    if (!hasPage4Content) { ensureNewPage(); hasPage4Content = true; }
                    else if (y > pageH - 45) { doc.addPage(); y = 15; } else { y += 6; }
                    y += 10;

                    const rowsReg = [...d.unidades]
                        .sort((a,b) => b.qtdAprovada - a.qtdAprovada)
                        .slice(0, 15)
                        .map(u => {
                            const meta = Math.round(u.qtdApresentada * 1.02);
                            const exec = u.qtdAprovada > 0 ? (u.qtdAprovada / meta * 100) : 0;
                            const diff = u.qtdAprovada - meta;
                            const label = exec >= 98 ? 'Meta Atingida' : exec >= 95 ? 'Parcial' : 'Abaixo';
                            return [
                                this.cleanPCL(u.nome),
                                this.formatN(meta),
                                this.formatN(u.qtdAprovada),
                                this.formatP(exec),
                                (diff >= 0 ? '+' : '') + this.formatN(diff),
                                label
                            ];
                        });

                    doc.autoTable({
                        startY: y,
                        margin: { left: margin, right: margin },
                        head: [['Unidade', 'Produção Esperada', 'Produção Realizada', '% Execução', 'Diferença', 'Status Regulação']],
                        body: rowsReg,
                        styles: { fontSize: 7.5, halign: 'center', lineWidth: 0, textColor: 0 },
                        headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                        columnStyles: {
                            0: { halign: 'left', cellWidth: 100 }
                        },
                        alternateRowStyles: { fillColor: [235, 240, 246] },
                        didDrawPage: data => this.drawTableCard(doc, data, 'MONITORAMENTO DE PRODUÇÃO VS META')
                    });

                    y = doc.lastAutoTable.finalY + 8;
                    currentPageHasContent = true;
                }

                // ── RODAPÉ ──
                const totalPages = doc.internal.getNumberOfPages();
                for (let i = 1; i <= totalPages; i++) {
                    doc.setPage(i);
                    this.addFooter(doc, pageW, pageH, i, totalPages, scaarImg);
                }

                // A logomarca já é adicionada dinamicamente na página 1 no drawUnifiedHeader

                const filename = getSmartFileName(d, 'Executivo');
                doc.save(filename);
                showToast('✅ PDF exportado com sucesso!', 'success');
            } catch(e) {
                console.error(e);
                showToast('❌ Erro ao gerar PDF: ' + e.message, 'error');
            } finally {
                hideLoading();
            }
        }, 800);
    },

    exportTetoMacPDF() {
        const d = APP_STATE.filteredData || APP_STATE.data;
        const portaria = APP_STATE.portariaData;
        if (!d || !portaria) { showToast('⚠️ Carregue os dados e a Portaria antes de exportar.', 'warn'); return; }

        showLoading('Gerando PDF do Teto MAC...');

        setTimeout(async () => {
            try {
                const scaarImg = window.SCAAR_LOGO_BASE64 || null;
                const { jsPDF } = window.jspdf;

                const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                const pageW = doc.internal.pageSize.getWidth();
                const pageH = doc.internal.pageSize.getHeight();
                const margin = 14;
                
                const headerInfoP1 = await this.drawUnifiedHeader(doc, d, 'Dashboard Executivo — Monitoramento do Teto MAC', pageW, margin);

                // === CAPTURA CLONADA (100% fiel à tela, proporção ideal, sem piscar) ===
                const element = document.getElementById('tetoMacSection');
                if (!element) throw new Error('Seção do Teto MAC não encontrada.');

                // Criar clone off-screen para forçar proporção 1440px sem afetar a tela visível
                const clone = element.cloneNode(true);
                clone.id = 'tetoMacSection_clone_pdf';
                clone.style.position = 'absolute';
                clone.style.top = '-9999px';
                clone.style.left = '-9999px';
                clone.style.width = '1440px';
                clone.style.maxWidth = '1440px';
                clone.style.display = 'block';
                clone.style.backgroundColor = '#ffffff';

                document.body.appendChild(clone);

                // Recriar o gráfico no clone para garantir o layout Desktop perfeito (sem amassar no celular)
                const origCanvas = element.querySelector('#chartTetoMacMensal');
                const cloneCanvas = clone.querySelector('#chartTetoMacMensal');
                const origChart = APP_STATE.chartsInstances ? APP_STATE.chartsInstances['chartTetoMacMensal'] : null;

                if (origChart && cloneCanvas && window.Chart) {
                    // Forçar tamanho de Desktop na div-mãe do canvas clonado
                    const parentDiv = cloneCanvas.parentElement;
                    if (parentDiv) {
                        parentDiv.style.width = '1350px';
                        parentDiv.style.height = '320px';
                        parentDiv.style.display = 'block';
                    }
                    
                    // Clonar a configuração com cópia profunda dos dados para desvincular do canvas original
                    const config = {
                        type: origChart.config.type,
                        data: JSON.parse(JSON.stringify(origChart.config.data)),
                        options: Object.assign({}, origChart.config.options || {}),
                        plugins: origChart.config.plugins || []
                    };
                    config.options.animation = false;
                    config.options.responsive = true;
                    config.options.maintainAspectRatio = false;
                    
                    new window.Chart(cloneCanvas, config);
                    
                    // Dê tempo (500ms) para o Chart.js desenhar os pixels antes do html2canvas bater a foto
                    await new Promise(resolve => setTimeout(resolve, 500));
                } else if (origCanvas && cloneCanvas) {
                    // Fallback de segurança caso a instância do Chart.js não seja encontrada
                    cloneCanvas.width = origCanvas.width;
                    cloneCanvas.height = origCanvas.height;
                    const ctx = cloneCanvas.getContext('2d');
                    ctx.drawImage(origCanvas, 0, 0);
                }

                // Ocultar elementos desnecessários no clone
                const btnExportClone = clone.querySelector('#btnExportTetoMacPDF');
                if (btnExportClone) btnExportClone.style.display = 'none';

                const tableContainerClone = clone.querySelector('.table-container');
                if (tableContainerClone) tableContainerClone.style.display = 'none';

                // Capturar o clone silenciosamente
                const canvas = await html2canvas(clone, { 
                    scale: 3, 
                    useCORS: true, 
                    backgroundColor: '#ffffff',
                    windowWidth: 1440
                });

                // Limpar o DOM
                document.body.removeChild(clone);

                const imgData = canvas.toDataURL('image/jpeg', 0.98);

                // Calcular dimensões para caber perfeitamente na página 1
                let y = Math.max(36, Math.ceil((headerInfoP1 ? headerInfoP1.headerBottomY : 30) + 6));
                const maxW = pageW - margin * 2;
                const maxH = pageH - y - 15;

                let imgW = maxW;
                let imgH = (canvas.height / canvas.width) * imgW;

                if (imgH > maxH) {
                    imgH = maxH;
                    imgW = (canvas.width / canvas.height) * imgH;
                }

                const xPos = margin + (maxW - imgW) / 2;
                doc.addImage(imgData, 'JPEG', xPos, y, imgW, imgH);

                // Adicionar o rodapé da página 1
                this.addFooter(doc, pageW, pageH, 1, 2, scaarImg);

                // ==== PÁGINA 2: Tabela Analítica ====
                doc.addPage('a4', 'landscape');
                const headerInfoP2 = await this.drawUnifiedHeader(doc, d, 'Detalhamento Mensal da Execução do Teto MAC', pageW, margin);
                const tetoMacTableStartY = Math.max(36, Math.ceil((headerInfoP2 ? headerInfoP2.headerBottomY : 30) + 6));
                
                const tableRows = [];
                const tRowsDOM = document.querySelectorAll('#tbodyTetoMacMensal tr');
                tRowsDOM.forEach(tr => {
                    const tds = tr.querySelectorAll('td');
                    if (tds.length === 8) {
                        tableRows.push([
                            tds[0].textContent.trim(),
                            tds[1].textContent.trim(),
                            tds[2].textContent.trim(),
                            tds[3].textContent.trim(),
                            tds[4].textContent.trim(),
                            tds[5].textContent.trim(),
                            tds[6].textContent.trim(),
                            tds[7].textContent.trim().replace(/^(🟢|🟡|🔴|⚠️|✔)\s*/, '') // Limpar emoji do texto
                        ]);
                    } else if (tds.length === 1) { // Linha "Sem dados"
                        tableRows.push([{ content: tds[0].textContent.trim(), colSpan: 8, styles: { halign: 'center' } }]);
                    }
                });

                doc.autoTable({
                    startY: tetoMacTableStartY,
                    margin: { left: margin, right: margin },
                    head: [['Competência', 'Teto Mensal', 'Produção Aprovada', 'Situação do Mês', 'Saldo Acumulado MAC', '% Alcance', 'Prod. Acumulada', 'Status']],
                    body: tableRows,
                    styles: { fontSize: 8, halign: 'center', lineWidth: 0.1, lineColor: [200, 200, 200], textColor: 0 },
                    headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                    columnStyles: {
                        0: { fontStyle: 'bold', halign: 'center' },
                        1: { halign: 'center' },
                        2: { halign: 'center' },
                        3: { halign: 'center', fontStyle: 'bold' },
                        4: { halign: 'center', fontStyle: 'bold' },
                        5: { halign: 'center', fontStyle: 'bold' },
                        6: { halign: 'center' },
                        7: { halign: 'center', fontStyle: 'bold' }
                    },
                    alternateRowStyles: { fillColor: [245, 248, 250] },
                    didParseCell: data => {
                        // Colorir a coluna de Situação (3), Saldo Acumulado MAC (4) e Status (7)
                        if (data.section === 'body') {
                            const txt = data.cell.raw || '';
                            if (data.column.index === 3 || data.column.index === 4) {
                                if (String(txt).includes('-')) data.cell.styles.textColor = [220, 38, 38];
                                else if (String(txt).includes('+') || String(txt).replace(/[R$\s.,]/g,'') !== '00') data.cell.styles.textColor = [5, 150, 105];
                            }
                            if (data.column.index === 7) {
                                if (String(txt).includes('BAIXO') || String(txt).includes('EXTRAPOLOU')) data.cell.styles.textColor = [220, 38, 38];
                                else if (String(txt).includes('MODERADO')) data.cell.styles.textColor = [217, 119, 6];
                                else data.cell.styles.textColor = [5, 150, 105];
                            }
                        }
                    }
                });

                this.addFooter(doc, pageW, pageH, 2, 2, scaarImg);

                doc.save(`ARGOS_Teto_MAC_${d.municipio || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal'}_${d.ano || '2026'}.pdf`);
                showToast('✅ PDF do Teto MAC exportado com sucesso!', 'success');
            } catch(e) {
                console.error(e);
                showToast('❌ Erro ao gerar PDF do Teto MAC: ' + e.message, 'error');
            } finally {
                hideLoading();
            }
        }, 150); // Reduzido o delay pois não mexe no DOM mais
    },

    _formatCompetenciasForHeader(rawCompetencia) {
        const raw = String(rawCompetencia || '').trim();
        if (!raw || raw === 'Sem dados' || raw === 'Sem competência') {
            return raw || 'Sem competência';
        }

        const mesesNumToAbr = {
            '01': 'JAN', '02': 'FEV', '03': 'MAR', '04': 'ABR', '05': 'MAI', '06': 'JUN',
            '07': 'JUL', '08': 'AGO', '09': 'SET', '10': 'OUT', '11': 'NOV', '12': 'DEZ'
        };
        const items = raw
            .split(/\s*,\s*|\s{2,}/)
            .map(s => s.trim())
            .filter(Boolean);

        if (items.length <= 3) {
            return items.join('  ');
        }

        const groupsByYear = [];
        const yearMap = new Map();
        items.forEach(item => {
            const m = item.match(/^([A-Za-zÀ-ÿ0-9]+)\/(\d{4})$/);
            if (!m) return;
            const rawMes = m[1].toUpperCase();
            const mes = mesesNumToAbr[rawMes] || rawMes;
            const ano = m[2];
            if (!yearMap.has(ano)) {
                const entry = { ano, meses: [] };
                yearMap.set(ano, entry);
                groupsByYear.push(entry);
            }
            yearMap.get(ano).meses.push(mes);
        });

        if (groupsByYear.length === 0) {
            return `${items[0]} – ${items[items.length - 1]} (${items.length} comp.)`;
        }

        const parts = groupsByYear.map(g => {
            if (g.meses.length === 1) return `${g.meses[0]}/${g.ano}`;
            if (g.meses.length === 2) return `${g.meses[0]}, ${g.meses[1]}/${g.ano}`;
            return `${g.meses[0]}–${g.meses[g.meses.length - 1]}/${g.ano}`;
        });

        return `${parts.join(', ')} (${items.length} comp.)`;
    },

    _splitHeaderLines(doc, text, maxW) {
        if (typeof doc.splitTextToSize === 'function') {
            const lines = doc.splitTextToSize(String(text || ''), maxW);
            return Array.isArray(lines) && lines.length > 0 ? lines : [String(text || '')];
        }
        return [String(text || '')];
    },

    async drawUnifiedHeader(doc, d, title, pageW, margin, options = {}) {
        // Obter Município e UF com segurança
        const mun = d.municipio || (window.datasets && window.datasets[0] && window.datasets[0].municipio) || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal';
        const uf = d.uf || (window.datasets && window.datasets[0] && window.datasets[0].uf) || (APP_STATE.data && APP_STATE.data.uf) || 'MA';

        const textX = margin + 40;
        const textMaxW = Math.max(40, pageW - 2 * margin - 44);

        // 1) Título (quebra dentro da largura útil para nunca vazar)
        doc.setFont('helvetica', 'bold');
        let titleFontSize = title.length > 55 ? 11 : 13;
        doc.setFontSize(titleFontSize);
        let titleLines = this._splitHeaderLines(doc, String(title || '').toUpperCase(), textMaxW);
        if (titleLines.length > 2 && titleFontSize > 10) {
            titleFontSize = 10;
            doc.setFontSize(titleFontSize);
            titleLines = this._splitHeaderLines(doc, String(title || '').toUpperCase(), textMaxW);
        }
        const titleLineH = titleFontSize >= 12 ? 5.0 : 4.5;

        // 2) Sistema e Município
        doc.setFont('helvetica', 'normal');
        const subFontSize = 9;
        doc.setFontSize(subFontSize);
        const sysText = `Sistema: ARGOS via Síntese SIA/SUS | Município: ${mun} - ${uf}`;
        const sysLines = this._splitHeaderLines(doc, sysText, textMaxW);
        const subLineH = 4.5;

        // 3) Competência (ou linha customizada comparativa) e 4) Filtros Ativos
        const { filterTextArr } = getActiveExportFilters();
        const combinedFilters = [...filterTextArr];
        if (options && options.extraFilterText) {
            combinedFilters.push(String(options.extraFilterText));
        }
        const compSummary = this._formatCompetenciasForHeader(d.competencia);
        const hasCustomLine3 = Boolean(options && options.customLine3);
        const compPrefix = hasCustomLine3 ? String(options.customLine3) : `Competência: ${compSummary}`;

        let compLines = [];
        let filterLines = [];
        const filterFontSize = 8.5;

        if (combinedFilters.length === 0) {
            doc.setFontSize(subFontSize);
            compLines = this._splitHeaderLines(doc, compPrefix, textMaxW);
        } else if (!hasCustomLine3 && combinedFilters.length <= 2) {
            const combined = `${compPrefix} | Filtro Ativo: ${combinedFilters.join(', ')}`;
            doc.setFontSize(subFontSize);
            const combinedLines = this._splitHeaderLines(doc, combined, textMaxW);
            if (combinedLines.length === 1) {
                compLines = combinedLines;
            } else {
                // Se 1 ou 2 filtros forem longos e não couberem na linha 3, reposiciona para a 4ª linha
                compLines = this._splitHeaderLines(doc, compPrefix, textMaxW);
                doc.setFontSize(filterFontSize);
                filterLines = this._splitHeaderLines(doc, `Filtro Ativo: ${combinedFilters.join(', ')}`, textMaxW);
            }
        } else {
            // Mais de 2 filtros selecionados ou linha 3 customizada: posiciona filtros na 4ª linha dedicada
            doc.setFontSize(subFontSize);
            compLines = this._splitHeaderLines(doc, compPrefix, textMaxW);
            doc.setFontSize(filterFontSize);
            filterLines = this._splitHeaderLines(doc, `Filtros Ativos: ${combinedFilters.join(' · ')}`, textMaxW);
        }

        const filterLineH = 4.2;
        const boxY = 10;
        let curY = boxY + 6.5;

        const titleY = curY;
        let lastBaselineY = titleY + (titleLines.length - 1) * titleLineH;
        curY += titleLines.length * titleLineH;

        const sysY = curY;
        lastBaselineY = sysY + (sysLines.length - 1) * subLineH;
        curY += sysLines.length * subLineH;

        const compY = curY;
        lastBaselineY = compY + (compLines.length - 1) * subLineH;
        curY += compLines.length * subLineH;

        const filterY = curY;
        if (filterLines.length > 0) {
            lastBaselineY = filterY + (filterLines.length - 1) * filterLineH;
        }

        // Altura mínima padrão de 20mm (3 linhas); expande automaticamente com 4ª linha ou quebras
        const boxH = Math.max(20, Math.ceil((lastBaselineY - boxY + 4.0) * 10) / 10);

        // Bloco principal
        doc.setFillColor(37, 99, 235); // #2563EB Modern Blue
        doc.roundedRect(margin, boxY, pageW - 2 * margin, boxH, 2, 2, 'F');

        // Placeholder da logo centralizado verticalmente no bloco azul
        const logoBoxH = Math.min(18, boxH - 4);
        const logoBoxY = boxY + (boxH - logoBoxH) / 2;
        doc.setFillColor(59, 130, 246);
        doc.roundedRect(margin + 4, logoBoxY, 30, logoBoxH, 2, 2, 'F');

        // Renderizar linhas calculadas dentro do limite do bloco azul
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(titleFontSize);
        doc.setTextColor(255, 255, 255);
        titleLines.forEach((line, idx) => {
            doc.text(line, textX, titleY + idx * titleLineH);
        });

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(subFontSize);
        doc.setTextColor(219, 234, 254);
        sysLines.forEach((line, idx) => {
            doc.text(line, textX, sysY + idx * subLineH);
        });

        compLines.forEach((line, idx) => {
            doc.text(line, textX, compY + idx * subLineH);
        });

        if (filterLines.length > 0) {
            doc.setFontSize(filterFontSize);
            doc.setTextColor(224, 242, 254);
            filterLines.forEach((line, idx) => {
                doc.text(line, textX, filterY + idx * filterLineH);
            });
        }

        // Adicionar logo ativa
        const customLogo = (typeof localStorage !== 'undefined') ? localStorage.getItem('argos_custom_logo') : null;
        if (customLogo) {
            await new Promise((resolve) => {
                const img = new Image();
                img.src = customLogo;
                img.onload = () => {
                    let targetW = 28;
                    let targetH = 28 * (img.height / img.width);
                    const maxLogoImgH = logoBoxH - 2;
                    if (targetH > maxLogoImgH) {
                        targetH = maxLogoImgH;
                        targetW = maxLogoImgH * (img.width / img.height);
                    }
                    doc.addImage(img, 'PNG', margin + 4 + (30 - targetW) / 2, logoBoxY + (logoBoxH - targetH) / 2, targetW, targetH);
                    resolve();
                };
                img.onerror = () => resolve();
            });
        }

        return { headerBottomY: boxY + boxH, headerHeight: boxH };
    },

    exportProcedimentosPDF() {
        const d = APP_STATE.filteredData || APP_STATE.data;
        if (!d) { showToast('⚠️ Carregue os dados antes de exportar.', 'warn'); return; }

        showLoading('Gerando PDF de Procedimentos...');

        setTimeout(async () => {
            try {
                const scaarImg = window.SCAAR_LOGO_BASE64 || null;
                const { jsPDF } = window.jspdf;

                const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                const pageW = doc.internal.pageSize.getWidth();
                const pageH = doc.internal.pageSize.getHeight();
                const margin = 14;

                const headerInfo = await this.drawUnifiedHeader(doc, d, 'Relatório de Procedimentos Realizados', pageW, margin);
                const tableStartY = Math.max(45, Math.ceil((headerInfo ? headerInfo.headerBottomY : 30) + 14));

                const rows = [];
                const rowsDOM = document.querySelectorAll('#tableProcedimentos tbody tr.proc-row');
                
                const parseQtd = (str) => parseInt(str.replace(/\./g, '')) || 0;
                const parseMoeda = (str) => parseFloat(str.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
                const parsePct = (str) => parseFloat(str.replace('%', '').replace(',', '.')) || 0;

                let totalQtd = 0;
                let totalVal = 0;
                let totalPct = 0;

                rowsDOM.forEach((row) => {
                    if (row.style.display === 'none') return;
                    
                    const cells = row.querySelectorAll('td');
                    if (cells.length >= 7) {
                        const qtd = parseQtd(cells[3].textContent.trim());
                        const val = parseMoeda(cells[4].textContent.trim());
                        const pct = parsePct(cells[6].textContent.trim());

                        totalQtd += qtd;
                        totalVal += val;
                        totalPct += pct;

                        rows.push([
                            cells[0].textContent.trim(),
                            cells[1].textContent.trim().replace(/[\u2011\s]+/g, '-'),
                            (typeof extrairDescricaoProcedimentoPdf === 'function'
                                ? extrairDescricaoProcedimentoPdf(cells[2].innerHTML)
                                : cells[2].textContent.trim()),
                            cells[3].textContent.trim(),
                            cells[4].textContent.trim(),
                            cells[5].textContent.trim(),
                            cells[6].textContent.trim(),
                        ]);
                    }
                });

                // Adicionar linha de total
                rows.push([
                    'TOTAL',
                    '',
                    '',
                    totalQtd.toLocaleString('pt-BR'),
                    'R$ ' + totalVal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    '',
                    totalPct.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'
                ]);

                doc.autoTable({
                    startY: tableStartY,
                    margin: { left: margin, right: margin },
                    head: [['#', 'Código', 'Descrição', 'Qtd. Aprovada', 'Valor Aprovado (R$)', 'Valor Unitário (R$)', '% do Total']],
                    body: rows,
                    styles: { fontSize: 7.5, halign: 'center', lineWidth: 0, textColor: 0 },
                    headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                    columnStyles: {
                        0: { halign: 'center', fontStyle: 'bold', cellWidth: 18 },
                        1: { halign: 'center', cellWidth: 30 },
                        2: { halign: 'left', cellWidth: 110 }
                    },
                    alternateRowStyles: { fillColor: [235, 240, 246] },
                    didParseCell: data => {
                        if (data.row.index === rows.length - 1) {
                            data.cell.styles.fillColor = [30, 64, 175];
                            data.cell.styles.textColor = 255;
                            data.cell.styles.fontStyle = 'bold';
                            data.cell.styles.fontSize = 9.5;
                        }
                    },
                    didDrawPage: data => this.drawTableCard(doc, data, 'TODOS OS PROCEDIMENTOS')
                });

                const totalPages = doc.internal.getNumberOfPages();
                for (let i = 1; i <= totalPages; i++) {
                    doc.setPage(i);
                    this.addFooter(doc, pageW, pageH, i, totalPages, scaarImg);
                }

                doc.save(`ARGOS_Procedimentos_${d.municipio || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal'}_${d.ano || '2026'}.pdf`);
                showToast('✅ PDF de Procedimentos exportado com sucesso!', 'success');
            } catch(e) {
                console.error(e);
                showToast('❌ Erro ao gerar PDF de Procedimentos: ' + e.message, 'error');
            } finally {
                hideLoading();
            }
        }, 800);
    },

    _collectMensalSigtapLinhas(d) {
        let linhas = [];
        if (window.datasets && window.datasets.length > 0) {
            window.datasets.forEach(ds => {
                if (ds.linhas) linhas = linhas.concat(ds.linhas);
            });
        } else if (d.linhas) {
            linhas = d.linhas;
        }

        if (!linhas || linhas.length === 0) {
            return { emptyRaw: true, linhas: [] };
        }

        // Aplicar filtros da interface (APP_STATE.filters — suporta seleção única ou múltipla)
        const f = APP_STATE && APP_STATE.filters ? APP_STATE.filters : null;
        if (f) {
            const anosSet = new Set(toExportFilterArray(f.ano));
            const mesesSet = new Set(toExportFilterArray(f.mes));
            const unidadesSet = new Set(toExportFilterArray(f.unidade));
            const cbosSet = new Set(toExportFilterArray(f.cbo));

            if (anosSet.size > 0) {
                linhas = linhas.filter(l => {
                    const lAno = l.cmp ? l.cmp.split('/')[1] : '';
                    return anosSet.has(String(lAno));
                });
            }
            if (mesesSet.size > 0) {
                linhas = linhas.filter(l => {
                    const lMes = l.mes || (l.cmp ? l.cmp.split('/')[0] : '');
                    return mesesSet.has(String(lMes));
                });
            }
            if (unidadesSet.size > 0) {
                linhas = linhas.filter(l => unidadesSet.has(String(l.uId)));
            }
            if (cbosSet.size > 0) {
                linhas = linhas.filter(l => cbosSet.has(String(l.cbo)));
            }
        }

        // Filtrar apenas linhas com código de procedimento SIGTAP válido (10 dígitos)
        // Evita gerar "SUBGRUPO 0000" caso existam registros legados com CBO (6 dígitos) no campo proc
        linhas = linhas.filter(l => String((l && l.proc) || '').replace(/\D/g, '').length === 10);

        return { emptyRaw: false, linhas };
    },

    _sortAndFormatComps(linhas) {
        const compSet = new Set();
        linhas.forEach(l => {
            if (l && l.cmp) compSet.add(l.cmp);
        });
        const comps = Array.from(compSet).sort((a, b) => {
            const partsA = a.split('/');
            const partsB = b.split('/');
            const valA = partsA.length === 2 ? partsA[1] + partsA[0] : a;
            const valB = partsB.length === 2 ? partsB[1] + partsB[0] : b;
            return valA.localeCompare(valB);
        });
        const mesesMap = {
            '01': 'JAN', '02': 'FEV', '03': 'MAR', '04': 'ABR', '05': 'MAI', '06': 'JUN',
            '07': 'JUL', '08': 'AGO', '09': 'SET', '10': 'OUT', '11': 'NOV', '12': 'DEZ'
        };
        const formatadasComps = comps.map(cmp => {
            const partes = cmp.split('/');
            return partes.length === 2 ? (mesesMap[partes[0]] || partes[0]) + '/' + partes[1] : cmp;
        });
        return { comps, formatadasComps };
    },

    _buildMensalProcedimentosTable(linhasGrupo, totalRowCode, totalRowLabel) {
        const { comps, formatadasComps } = this._sortAndFormatComps(linhasGrupo);

        const procAgrupados = {};
        linhasGrupo.forEach(l => {
            const cleanCode = String(l.proc || '').replace(/\D/g, '');
            if (!procAgrupados[cleanCode]) {
                const sigtapItem = (typeof window.getSigtapProcedimento === 'function') ? window.getSigtapProcedimento(cleanCode) : null;
                const desc = (sigtapItem && sigtapItem.nome) || (window.SIGTAP && window.SIGTAP[cleanCode]) || 'Procedimento ' + cleanCode;
                procAgrupados[cleanCode] = { codigo: cleanCode, descricao: desc, totaisPorComp: {}, totalGeral: 0 };
                comps.forEach(c => procAgrupados[cleanCode].totaisPorComp[c] = 0);
            }
            procAgrupados[cleanCode].totaisPorComp[l.cmp] += l.qtdAprovada;
            procAgrupados[cleanCode].totalGeral += l.qtdAprovada;
        });

        const rows = [];
        const totaisGerais = { total: 0 };
        comps.forEach(c => totaisGerais[c] = 0);

        Object.values(procAgrupados)
            .sort((a, b) => b.totalGeral - a.totalGeral)
            .forEach(p => {
                const row = [p.codigo, p.descricao];
                comps.forEach(c => {
                    const val = p.totaisPorComp[c];
                    row.push(val > 0 ? val.toLocaleString('pt-BR') : '-');
                    totaisGerais[c] += val;
                });
                row.push(p.totalGeral.toLocaleString('pt-BR'));
                totaisGerais.total += p.totalGeral;
                rows.push(row);
            });

        const totalRow = [totalRowCode, totalRowLabel];
        comps.forEach(c => totalRow.push(totaisGerais[c].toLocaleString('pt-BR')));
        totalRow.push(totaisGerais.total.toLocaleString('pt-BR'));
        rows.push(totalRow);

        return {
            headRow: ['Código', 'Descrição', ...formatadasComps, 'TOTAL GERAL'],
            rows,
            formatadasComps
        };
    },

    _buildResumoUnidadesMensalTable(unidades, allLinhas) {
        const { comps, formatadasComps } = this._sortAndFormatComps(allLinhas);
        const rows = [];
        const totaisGerais = { total: 0 };
        comps.forEach(c => totaisGerais[c] = 0);

        unidades.forEach((unit, idx) => {
            const totaisPorComp = {};
            comps.forEach(c => totaisPorComp[c] = 0);
            let totalUnidade = 0;

            unit.linhas.forEach(l => {
                const qtd = Number(l.qtdAprovada || 0);
                if (totaisPorComp[l.cmp] !== undefined) {
                    totaisPorComp[l.cmp] += qtd;
                }
                totalUnidade += qtd;
            });

            const row = [String(idx + 1), unit.uCnes || '-', String(unit.uNome || 'UNIDADE').toUpperCase()];
            comps.forEach(c => {
                const val = totaisPorComp[c];
                row.push(val > 0 ? val.toLocaleString('pt-BR') : '-');
                totaisGerais[c] += val;
            });
            row.push(totalUnidade.toLocaleString('pt-BR'));
            totaisGerais.total += totalUnidade;
            rows.push(row);
        });

        const totalRow = ['TOTAL', '', `Todas as unidades (${unidades.length})`];
        comps.forEach(c => totalRow.push(totaisGerais[c].toLocaleString('pt-BR')));
        totalRow.push(totaisGerais.total.toLocaleString('pt-BR'));
        rows.push(totalRow);

        return {
            headRow: ['#', 'CNES', 'Unidade', ...formatadasComps, 'TOTAL GERAL'],
            rows,
            formatadasComps
        };
    },

    async _renderMensalProcedimentosPage(doc, d, pageW, margin, headerTitle, cardTitle, tableData, customColumnStyles = null) {
        const dClone = { ...d, competencia: tableData.formatadasComps.join('  ') };
        const headerInfo = await this.drawUnifiedHeader(doc, dClone, headerTitle, pageW, margin);
        const tableStartY = Math.max(45, Math.ceil((headerInfo ? headerInfo.headerBottomY : 30) + 14));

        doc.autoTable({
            startY: tableStartY,
            margin: { left: margin, right: margin },
            head: [tableData.headRow],
            body: tableData.rows,
            styles: { fontSize: 7.5, halign: 'center', lineWidth: 0.1, lineColor: [200, 200, 200], textColor: 0 },
            headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
            columnStyles: customColumnStyles || {
                0: { halign: 'center', fontStyle: 'bold', cellWidth: 25 },
                1: { halign: 'left', cellWidth: 'auto' }
            },
            alternateRowStyles: { fillColor: [245, 248, 250] },
            didParseCell: data => {
                if (data.row.index === tableData.rows.length - 1) {
                    data.cell.styles.fillColor = [220, 230, 245];
                    data.cell.styles.textColor = [15, 30, 90];
                    data.cell.styles.fontStyle = 'bold';
                    data.cell.styles.fontSize = 8.5;
                }
            },
            didDrawPage: data => this.drawTableCard(doc, data, cardTitle)
        });
    },

    exportRelatorioMensalSubgrupoPDF(subgrupoPrefix) {
        const d = APP_STATE.filteredData || APP_STATE.data;
        if (!d) { showToast('⚠️ Carregue os dados antes de exportar.', 'warn'); return; }

        showLoading('Gerando PDF Mensal do Subgrupo...');

        setTimeout(async () => {
            try {
                const scaarImg = window.SCAAR_LOGO_BASE64 || null;
                const { jsPDF } = window.jspdf;

                const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                const pageW = doc.internal.pageSize.getWidth();
                const pageH = doc.internal.pageSize.getHeight();
                const margin = 14;

                const { emptyRaw, linhas } = this._collectMensalSigtapLinhas(d);
                if (emptyRaw) {
                    showToast('⚠️ Nenhuma linha de detalhe encontrada nos dados carregados.', 'warn');
                    return;
                }

                const normalizeProcDigits = (procVal) => String(procVal || '').replace(/\D/g, '');
                let subgruposToProcess = [];
                if (subgrupoPrefix && subgrupoPrefix !== 'all') {
                    subgruposToProcess = [subgrupoPrefix];
                } else {
                    const subSet = new Set();
                    linhas.forEach(l => subSet.add(normalizeProcDigits(l.proc).substring(0, 4)));
                    subgruposToProcess = Array.from(subSet).sort();
                }

                if (subgruposToProcess.length === 0) {
                    showToast('⚠️ Nenhuma produção com procedimento SIGTAP válido encontrada para exportar.', 'warn');
                    return;
                }

                let isFirstTable = true;

                for (let i = 0; i < subgruposToProcess.length; i++) {
                    const sgPrefix = subgruposToProcess[i];
                    const nomeSubgrupo = window.SIGTAP_SUBGRUPOS && window.SIGTAP_SUBGRUPOS[sgPrefix] ? window.SIGTAP_SUBGRUPOS[sgPrefix] : 'Subgrupo ' + sgPrefix;

                    const linhasSg = linhas.filter(l => normalizeProcDigits(l.proc).startsWith(sgPrefix));
                    if (linhasSg.length === 0) continue;

                    if (!isFirstTable) {
                        doc.addPage();
                    }
                    isFirstTable = false;

                    const tableData = this._buildMensalProcedimentosTable(
                        linhasSg,
                        `TOTAL ${sgPrefix}`,
                        'Todos os procedimentos do subgrupo'
                    );
                    await this._renderMensalProcedimentosPage(
                        doc,
                        d,
                        pageW,
                        margin,
                        'RELATÓRIO DE PROCEDIMENTOS POR COMPETÊNCIA',
                        `RELATÓRIO MENSAL - SUBGRUPO ${sgPrefix} - ${nomeSubgrupo.toUpperCase()}`,
                        tableData
                    );
                }

                if (isFirstTable) {
                    showToast('⚠️ Nenhuma produção com procedimento SIGTAP válido encontrada para o subgrupo selecionado.', 'warn');
                    return;
                }

                const totalPages = doc.internal.getNumberOfPages();
                for (let i = 1; i <= totalPages; i++) {
                    doc.setPage(i);
                    this.addFooter(doc, pageW, pageH, i, totalPages, scaarImg);
                }

                const pdfName = (subgrupoPrefix && subgrupoPrefix !== 'all') ? `ARGOS_Subgrupo_${subgrupoPrefix}_${d.municipio || 'Bacabal'}.pdf` : `ARGOS_Todos_Subgrupos_${d.municipio || 'Bacabal'}.pdf`;
                doc.save(pdfName);
                showToast('✅ PDF Mensal do Subgrupo exportado com sucesso!', 'success');
            } catch(e) {
                console.error(e);
                showToast('❌ Erro ao gerar PDF do Subgrupo: ' + e.message, 'error');
            } finally {
                hideLoading();
            }
        }, 800);
    },

    exportRelatorioMensalSubgrupoUnidadePDF(subgrupoPrefix) {
        const d = APP_STATE.filteredData || APP_STATE.data;
        if (!d) { showToast('⚠️ Carregue os dados antes de exportar.', 'warn'); return; }

        showLoading('Gerando PDF Mensal por Unidade...');

        setTimeout(async () => {
            try {
                const scaarImg = window.SCAAR_LOGO_BASE64 || null;
                const { jsPDF } = window.jspdf;

                const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                const pageW = doc.internal.pageSize.getWidth();
                const pageH = doc.internal.pageSize.getHeight();
                const margin = 14;

                const { emptyRaw, linhas: collectedLinhas } = this._collectMensalSigtapLinhas(d);
                if (emptyRaw) {
                    showToast('⚠️ Nenhuma linha de detalhe encontrada nos dados carregados.', 'warn');
                    return;
                }

                let linhas = collectedLinhas;
                const hasSubgrupoFilter = Boolean(subgrupoPrefix && subgrupoPrefix !== 'all');
                if (hasSubgrupoFilter) {
                    linhas = linhas.filter(l => String(l.proc || '').replace(/\D/g, '').startsWith(subgrupoPrefix));
                }

                if (linhas.length === 0) {
                    showToast('⚠️ Nenhuma produção com procedimento SIGTAP válido encontrada para exportar.', 'warn');
                    return;
                }

                // Agrupar linhas por unidade (ordenando da maior produção total para a menor)
                const unitMap = new Map();
                linhas.forEach(l => {
                    const key = l.uId || l.uCnes || l.uNome || 'sem-unidade';
                    if (!unitMap.has(key)) {
                        unitMap.set(key, {
                            uId: l.uId || key,
                            uCnes: l.uCnes || '',
                            uNome: l.uNome || 'UNIDADE NÃO IDENTIFICADA',
                            totalQtd: 0,
                            linhas: []
                        });
                    }
                    const group = unitMap.get(key);
                    group.totalQtd += Number(l.qtdAprovada || 0);
                    group.linhas.push(l);
                });

                const unidades = Array.from(unitMap.values()).sort((a, b) => b.totalQtd - a.totalQtd);
                const nomeSubgrupo = hasSubgrupoFilter && window.SIGTAP_SUBGRUPOS && window.SIGTAP_SUBGRUPOS[subgrupoPrefix]
                    ? window.SIGTAP_SUBGRUPOS[subgrupoPrefix]
                    : '';
                const headerTitle = hasSubgrupoFilter
                    ? `RELATÓRIO DE PROCEDIMENTOS POR UNIDADE — SUBGRUPO ${subgrupoPrefix}`
                    : 'RELATÓRIO DE PROCEDIMENTOS POR UNIDADE E COMPETÊNCIA';

                for (let i = 0; i < unidades.length; i++) {
                    if (i > 0) {
                        doc.addPage();
                    }
                    const unit = unidades[i];
                    const tableData = this._buildMensalProcedimentosTable(
                        unit.linhas,
                        'TOTAL',
                        'Todos os procedimentos da unidade'
                    );
                    const cnesPrefix = unit.uCnes ? `${unit.uCnes} - ` : '';
                    const subgrupoTag = hasSubgrupoFilter
                        ? ` | SUBGRUPO ${subgrupoPrefix}${nomeSubgrupo ? ' - ' + nomeSubgrupo.toUpperCase() : ''}`
                        : '';
                    const cardTitle = `UNIDADE: ${cnesPrefix}${String(unit.uNome).toUpperCase()}${subgrupoTag}`;

                    await this._renderMensalProcedimentosPage(
                        doc,
                        d,
                        pageW,
                        margin,
                        headerTitle,
                        cardTitle,
                        tableData
                    );
                }

                // Última página: Tabela consolidada listando todas as unidades em ordem e totais mensais/gerais
                doc.addPage();
                const resumoTableData = this._buildResumoUnidadesMensalTable(unidades, linhas);
                const subgrupoResumoTag = hasSubgrupoFilter
                    ? ` — SUBGRUPO ${subgrupoPrefix}${nomeSubgrupo ? ' - ' + nomeSubgrupo.toUpperCase() : ''}`
                    : '';
                await this._renderMensalProcedimentosPage(
                    doc,
                    d,
                    pageW,
                    margin,
                    headerTitle,
                    `RESUMO CONSOLIDADO POR UNIDADE${subgrupoResumoTag}`,
                    resumoTableData,
                    {
                        0: { halign: 'center', fontStyle: 'bold', cellWidth: 12 },
                        1: { halign: 'center', cellWidth: 22 },
                        2: { halign: 'left', cellWidth: 'auto' }
                    }
                );

                const totalPages = doc.internal.getNumberOfPages();
                for (let i = 1; i <= totalPages; i++) {
                    doc.setPage(i);
                    this.addFooter(doc, pageW, pageH, i, totalPages, scaarImg);
                }

                const mun = d.municipio || 'Bacabal';
                const pdfName = hasSubgrupoFilter
                    ? `ARGOS_Subgrupo_${subgrupoPrefix}_Por_Unidade_${mun}.pdf`
                    : `ARGOS_Procedimentos_Por_Unidade_${mun}.pdf`;
                doc.save(pdfName);
                showToast('✅ PDF Mensal por Unidade exportado com sucesso!', 'success');
            } catch(e) {
                console.error(e);
                showToast('❌ Erro ao gerar PDF por Unidade: ' + e.message, 'error');
            } finally {
                hideLoading();
            }
        }, 800);
    },

    exportCboPDF() {
        const d = APP_STATE.filteredData || APP_STATE.data;
        if (!d) { showToast('⚠️ Carregue os dados antes de exportar.', 'warn'); return; }

        showLoading('Gerando PDF de Profissionais...');

        setTimeout(async () => {
            try {
                const scaarImg = window.SCAAR_LOGO_BASE64 || null;
                const { jsPDF } = window.jspdf;

                const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                const pageW = doc.internal.pageSize.getWidth();
                const pageH = doc.internal.pageSize.getHeight();
                const margin = 14;

                const headerInfo = await this.drawUnifiedHeader(doc, d, 'Relatório de Produção Consolidada por Profissão (CBO)', pageW, margin);
                const tableStartY = Math.max(45, Math.ceil((headerInfo ? headerInfo.headerBottomY : 30) + 14));

                const rows = [];
                const rowsDOM = document.querySelectorAll('#tableCbo tbody tr.cbo-row');
                
                const parseQtd = (str) => parseInt(str.replace(/\./g, '')) || 0;
                const parseMoeda = (str) => parseFloat(str.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.')) || 0;
                const parsePct = (str) => parseFloat(str.replace('%', '').replace(',', '.')) || 0;

                let totalQtd = 0;
                let totalVal = 0;
                let totalPct = 0;

                rowsDOM.forEach((row) => {
                    if (row.style.display === 'none') return;
                    
                    const cells = row.querySelectorAll('td');
                    if (cells.length >= 6) {
                        const qtd = parseQtd(cells[3].textContent.trim());
                        const val = parseMoeda(cells[4].textContent.trim());
                        const pct = parsePct(cells[5].textContent.trim());

                        totalQtd += qtd;
                        totalVal += val;
                        totalPct += pct;

                        rows.push([
                            cells[0].textContent.trim(),
                            cells[1].textContent.trim(),
                            cells[2].textContent.trim(),
                            cells[3].textContent.trim(),
                            cells[4].textContent.trim(),
                            cells[5].textContent.trim(),
                        ]);
                    }
                });

                // Adicionar linha de total
                rows.push([
                    'TOTAL',
                    '',
                    '',
                    totalQtd.toLocaleString('pt-BR'),
                    'R$ ' + totalVal.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    totalPct.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'
                ]);

                doc.autoTable({
                    startY: tableStartY,
                    margin: { left: margin, right: margin },
                    head: [['#', 'Código CBO', 'Profissão / Especialidade', 'Qtd. Aprovada', 'Valor Aprovado (R$)', '% do Faturamento']],
                    body: rows,
                    styles: { fontSize: 7.5, halign: 'center', lineWidth: 0, textColor: 0 },
                    headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                    columnStyles: {
                        0: { halign: 'center', fontStyle: 'bold', cellWidth: 18 },
                        1: { halign: 'center', cellWidth: 35 },
                        2: { halign: 'left', cellWidth: 120 }
                    },
                    alternateRowStyles: { fillColor: [235, 240, 246] },
                    didParseCell: data => {
                        if (data.row.index === rows.length - 1) {
                            data.cell.styles.fillColor = [30, 64, 175];
                            data.cell.styles.textColor = 255;
                            data.cell.styles.fontStyle = 'bold';
                            data.cell.styles.fontSize = 9.5;
                        }
                    },
                    didDrawPage: data => this.drawTableCard(doc, data, 'OCUPAÇÕES E PROFISSÕES (CBO)')
                });

                const totalPages = doc.internal.getNumberOfPages();
                for (let i = 1; i <= totalPages; i++) {
                    doc.setPage(i);
                    this.addFooter(doc, pageW, pageH, i, totalPages, scaarImg);
                }

                doc.save(`ARGOS_Profissionais_${d.municipio || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal'}_${d.ano || '2026'}.pdf`);
                showToast('✅ PDF de Profissionais exportado com sucesso!', 'success');
            } catch(e) {
                console.error(e);
                showToast('❌ Erro ao gerar PDF de Profissionais: ' + e.message, 'error');
            } finally {
                hideLoading();
            }
        }, 800);
    },

    exportUnidadesPDF() {
        return this.exportEficienciaPDF({
            title: 'Relatório de Unidades Executoras — Desempenho & Eficiência',
            cardTitle: 'PAINEL DE UNIDADES EXECUTORAS',
            filePrefix: 'ARGOS_Unidades',
            toastLabel: 'Unidades'
        });
    },

    exportEficienciaPDF(opts = {}) {
        const d = APP_STATE.filteredData || APP_STATE.data;
        if (!d) { showToast('⚠️ Carregue os dados antes de exportar.', 'warn'); return; }

        const title = opts.title || 'Relatório de Eficiência de Faturamento por Unidade';
        const cardTitle = opts.cardTitle || 'EFICIÊNCIA DE FATURAMENTO POR UNIDADE';
        const filePrefix = opts.filePrefix || 'ARGOS_Eficiencia';
        const toastLabel = opts.toastLabel || 'Eficiência';

        showLoading(`Gerando PDF de ${toastLabel}...`);

        setTimeout(async () => {
            try {
                const scaarImg = window.SCAAR_LOGO_BASE64 || null;
                const { jsPDF } = window.jspdf;

                const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
                const pageW = doc.internal.pageSize.getWidth();
                const pageH = doc.internal.pageSize.getHeight();
                const margin = 14;

                const headerInfo = await this.drawUnifiedHeader(doc, d, title, pageW, margin);
                const tableStartY = Math.max(45, Math.ceil((headerInfo ? headerInfo.headerBottomY : 30) + 14));

                const rows = [];
                const rowsDOM = document.querySelectorAll('#tableEficiencia tbody tr');
                
                let totalQtdApres = 0, totalQtdAprov = 0, totalValApres = 0, totalValAprov = 0, totalGlosado = 0;

                const parseQtd = (str) => parseInt(str.replace(/\./g, '')) || 0;
                const parseMoeda = (str) => parseFloat(str.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.')) || 0;

                rowsDOM.forEach((row) => {
                    if (row.style.display === 'none') return;
                    
                    const cells = row.querySelectorAll('td');
                    if (cells.length >= 10) {
                        const qtdApres = parseQtd(cells[2].textContent.trim());
                        const qtdAprov = parseQtd(cells[3].textContent.trim());
                        const valApres = parseMoeda(cells[5].textContent.trim());
                        const valAprov = parseMoeda(cells[6].textContent.trim());
                        const glosado = parseMoeda(cells[8].textContent.trim());
                        
                        const cleanStatusText = cells[9].textContent.trim()
                            .replace(/[✅✔️⚠️❌]+/g, '')
                            .trim();

                        const strongEl = cells[1].querySelector('strong');
                        let nameOnly = strongEl ? strongEl.textContent.trim() : cells[1].textContent.trim().split('·')[0].trim();
                        let cnesMatch = cells[1].textContent.match(/CNES:\s*(\d+)/i);
                        let cnes = cnesMatch ? cnesMatch[1] : '';

                        totalQtdApres += qtdApres;
                        totalQtdAprov += qtdAprov;
                        totalValApres += valApres;
                        totalValAprov += valAprov;
                        totalGlosado += glosado;

                        rows.push([
                            cells[0].textContent.trim(),
                            cnes,
                            nameOnly,
                            cells[2].textContent.trim(),
                            cells[3].textContent.trim(),
                            cells[4].textContent.trim(),
                            cells[5].textContent.trim(),
                            cells[6].textContent.trim(),
                            cells[7].textContent.trim(),
                            cells[8].textContent.trim(),
                            cleanStatusText
                        ]);
                    }
                });

                // Adicionar linha de total
                const totalPctQtd = totalQtdApres > 0 ? (totalQtdAprov / totalQtdApres * 100) : 0;
                const totalPctFin = totalValApres > 0 ? (totalValAprov / totalValApres * 100) : 0;

                rows.push([
                    { content: 'TOTAL', colSpan: 3, styles: { halign: 'center' } },
                    totalQtdApres.toLocaleString('pt-BR'),
                    totalQtdAprov.toLocaleString('pt-BR'),
                    totalPctQtd.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%',
                    'R$ ' + totalValApres.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    'R$ ' + totalValAprov.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    totalPctFin.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%',
                    'R$ ' + totalGlosado.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
                    ''
                ]);

                const rowCount = rows.length;
                const useCompactLayout = rowCount > 15;
                const dynamicFontSize = rowCount > 25 ? 6.0 : (useCompactLayout ? 6.5 : 7.5);
                const dynamicCellPadding = rowCount > 25 ? 0.8 : (useCompactLayout ? 1.0 : 2.0);

                doc.autoTable({
                    startY: tableStartY,
                    margin: { left: margin, right: margin },
                    head: [['RANK', 'CNES', 'Unidade de Saúde', 'Qtd. Apresentada', 'Qtd. Aprovada', '% Qtd.', 'Valor Apresentado', 'Valor Aprovado', '% Fin.', 'Glosa (R$)', 'Status']],
                    body: rows,
                    styles: { 
                        fontSize: dynamicFontSize, 
                        cellPadding: dynamicCellPadding, 
                        halign: 'center', 
                        lineWidth: 0, 
                        textColor: 0 
                    },
                    headStyles: { fillColor: [30, 64, 175], textColor: 255, fontStyle: 'bold', halign: 'center' },
                    columnStyles: {
                        0: { cellWidth: 12, fontStyle: 'bold' },
                        1: { cellWidth: 16 },
                        2: { }, // Auto width
                        3: { cellWidth: 22 },
                        4: { cellWidth: 22 },
                        5: { cellWidth: 15 },
                        6: { cellWidth: 26 },
                        7: { cellWidth: 26 },
                        8: { cellWidth: 15 },
                        9: { cellWidth: 20 },
                        10: { cellWidth: 22, fontStyle: 'bold' }
                    },
                    alternateRowStyles: { fillColor: [235, 240, 246] },
                    didParseCell: data => {
                        if (data.row.index === rows.length - 1) {
                            data.cell.styles.fillColor = [30, 64, 175];
                            data.cell.styles.textColor = 255;
                            data.cell.styles.fontStyle = 'bold';
                            data.cell.styles.fontSize = useCompactLayout ? 10.0 : 11.5;
                        } else if (data.column.index === 10 && data.section === 'body') {
                            const val = data.cell.raw;
                            if (val === 'EXCELENTE') { data.cell.styles.textColor = [27, 94, 32]; data.cell.styles.fontStyle = 'bold'; }
                            else if (val === 'BOA') { data.cell.styles.textColor = [2, 119, 189]; data.cell.styles.fontStyle = 'bold'; }
                            else if (val === 'REGULAR') { data.cell.styles.textColor = [230, 81, 0]; data.cell.styles.fontStyle = 'bold'; }
                            else if (val === 'CRITICA') { data.cell.styles.textColor = [183, 28, 28]; data.cell.styles.fontStyle = 'bold'; }
                        }
                    },
                    didDrawPage: data => this.drawTableCard(doc, data, cardTitle)
                });

                const totalPages = doc.internal.getNumberOfPages();
                for (let i = 1; i <= totalPages; i++) {
                    doc.setPage(i);
                    this.addFooter(doc, pageW, pageH, i, totalPages, scaarImg);
                }

                doc.save(`${filePrefix}_${d.municipio || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal'}_${d.ano || '2026'}.pdf`);
                showToast(`✅ PDF de ${toastLabel} exportado com sucesso!`, 'success');
            } catch(e) {
                console.error(e);
                showToast(`❌ Erro ao gerar PDF de ${toastLabel}: ` + e.message, 'error');
            } finally {
                hideLoading();
            }
        }, 800);
    },

    drawCards(doc, d, y, pageW, margin) {
        const gap = 4;
        const totalW = pageW - 2 * margin;
        const rowHeight = 24;
        const r = d.resumo;

        // --- ROW 1: 4 Cards ---
        const r1Cards = 4;
        const cardW1 = (totalW - (r1Cards - 1) * gap) / r1Cards;
        const cards1 = [
            { 
                lbl: 'PROCEDIMENTOS\nAPROVADOS', val: this.formatN(r.qtdAprovada), 
                trend: `${this.formatP(r.pctAprovacaoQtd)} de aprovação`, trendColor: [46, 125, 50],
                bc: [27, 94, 32], icbg: [220, 252, 231], iconType: 'check'
            },
            { 
                lbl: 'PROCEDIMENTOS\nAPRESENTADOS', val: this.formatN(r.qtdApresentada), 
                trend: 'Total acumulado', trendColor: [100, 116, 139],
                bc: [37, 99, 235], icbg: [219, 234, 254], iconType: 'list'
            },
            { 
                lbl: 'UNIDADES\nPRODUTORAS', val: d.unidades.length.toString(), 
                trend: `${d.municipio || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal'} / ${d.uf || (APP_STATE.data && APP_STATE.data.uf) || 'MA'}`, trendColor: [100, 116, 139],
                bc: [67, 56, 202], icbg: [224, 231, 255], iconType: 'building'
            },
            { 
                lbl: 'TAXA DE GLOSA', val: this.formatP(r.pctGlosaQtd), 
                trend: '% de procedimentos glosados', trendColor: [220, 38, 38], valColor: [220, 38, 38],
                bc: [220, 38, 38], icbg: [254, 226, 226], iconType: 'percent'
            }
        ];

        // --- ROW 2: 5 Cards ---
        const y2 = y + rowHeight + gap;
        const r2Cards = 5;
        const cardW2 = (totalW - (r2Cards - 1) * gap) / r2Cards;
        const cards2 = [
            { 
                lbl: 'VALOR APROVADO', val: this.formatM(r.valAprovado), 
                trend: 'Faturamento líquido', trendColor: [100, 116, 139], valColor: [15, 23, 42],
                bc: [22, 163, 74], icbg: [220, 252, 231], iconType: 'money'
            },
            { 
                lbl: 'VALOR APRESENTADO', val: this.formatM(r.valApresentado), 
                trend: 'Total bruto produzido', trendColor: [100, 116, 139], valColor: [15, 23, 42],
                bc: [37, 99, 235], icbg: [219, 234, 254], iconType: 'money'
            },
            { 
                lbl: 'TAXA DE APROVAÇÃO', val: this.formatP(r.pctAprovacaoQtd), 
                trendColor: [100, 116, 139], valColor: [22, 163, 74],
                bc: [13, 148, 136], icbg: [204, 251, 241], iconType: 'percent', isProg: true
            },
            { 
                lbl: 'PROCEDIMENTOS\nGLOSADOS', val: this.formatN(r.qtdGlosada), 
                trend: `${this.formatP(r.pctGlosaQtd)} de glosa`, trendColor: [234, 88, 12], valColor: [15, 23, 42],
                bc: [220, 38, 38], icbg: [254, 226, 226], iconType: 'cross'
            },
            { 
                lbl: 'VALOR GLOSADO', val: this.formatM(r.valGlosado), 
                trend: 'Valor não aprovado', trendColor: [100, 116, 139], valColor: [15, 23, 42],
                bc: [234, 88, 12], icbg: [255, 237, 213], iconType: 'money'
            }
        ];

        const drawCard = (c, i, cx, cy, cardW) => {
            doc.setDrawColor(226, 232, 240);
            doc.setFillColor(255, 255, 255);
            doc.roundedRect(cx, cy, cardW, rowHeight, 3, 3, 'FD');
            
            const icS = 14;
            const icX = cx + 5;
            const icY = cy + (rowHeight - icS) / 2;
            doc.setFillColor(...c.icbg);
            doc.roundedRect(icX, icY, icS, icS, 2.5, 2.5, 'F');
            
            doc.setDrawColor(...c.bc);
            doc.setLineWidth(1.2);
            if (c.iconType === 'list') {
                doc.line(icX + 4, icY + 4.5, icX + 10, icY + 4.5);
                doc.line(icX + 4, icY + 7, icX + 10, icY + 7);
                doc.line(icX + 4, icY + 9.5, icX + 10, icY + 9.5);
            } else if (c.iconType === 'check') {
                doc.line(icX + 3.5, icY + 7.5, icX + 6, icY + 10);
                doc.line(icX + 6, icY + 10, icX + 10.5, icY + 4.5);
            } else if (c.iconType === 'cross') {
                doc.line(icX + 4, icY + 4, icX + 10, icY + 10);
                doc.line(icX + 10, icY + 4, icX + 4, icY + 10);
            } else if (c.iconType === 'building') {
                doc.setLineWidth(1);
                doc.rect(icX + 3.5, icY + 3.5, 7, 7.5);
                doc.rect(icX + 5.5, icY + 8, 3, 3);
            } else if (c.iconType === 'percent') {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(15);
                doc.setTextColor(...c.bc);
                doc.text('%', icX + 7, icY + 10.5, { align: 'center' });
            } else if (c.iconType === 'money') {
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(11);
                doc.setTextColor(...c.bc);
                doc.text('R$', icX + 7, icY + 9.5, { align: 'center' });
            }
            
            const textX = icX + icS + 3.5;
            
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(6.5);
            doc.setTextColor(100, 116, 139);
            const isMultiLine = c.lbl.includes('\n');
            doc.text(c.lbl, textX, cy + (isMultiLine ? 6 : 7.5));
            
            doc.setFontSize(cardW < 60 ? 10 : 13);
            doc.setTextColor(...(c.valColor || [15, 23, 42]));
            doc.text(c.val, textX, cy + 15.5);
            
            if (c.isProg) {
                doc.setFillColor(226, 232, 240);
                doc.roundedRect(textX, cy + 18.5, cardW - (textX - cx) - 5, 2.5, 1, 1, 'F');
                doc.setFillColor(22, 163, 74);
                const pW = (cardW - (textX - cx) - 5) * (r.pctAprovacaoQtd / 100);
                if (pW > 0) doc.roundedRect(textX, cy + 18.5, pW, 2.5, 1, 1, 'F');
            } else {
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(6.5);
                doc.setTextColor(...c.trendColor);
                doc.text(c.trend, textX, cy + 20);
            }
        };

        cards1.forEach((c, i) => drawCard(c, i, margin + i * (cardW1 + gap), y, cardW1));
        cards2.forEach((c, i) => drawCard(c, i, margin + i * (cardW2 + gap), y2, cardW2));

        return y2 + rowHeight + 8;
    },

    addSectionTitle(doc, title, y, pageW) {
        // Not used anymore for tables, kept if needed elsewhere
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(12);
        doc.setTextColor(30, 30, 30);
        doc.text(title, pageW / 2, y + 2, { align: 'center' });
    },

    cleanPCL(str) {
        if (typeof str !== 'string') return str;
        return str.replace(/&l1o5\.45C/g, '')
                  .replace(/\(s0p16\.66H/g, '')
                  .replace(/\s{2,}/g, ' ')
                  .replace(/^[-\s]+|[-\s]+$/g, '')
                  .trim();
    },

    drawTableCard(doc, data, title) {
        const isFirst = data.pageNumber === 1;
        
        const sY = data.settings.startY != null ? data.settings.startY : 20;
        let marginTop = 20;
        if (data.settings.margin && data.settings.margin.top != null) {
            marginTop = data.settings.margin.top;
        }

        const startY = isFirst ? sY - 10 : marginTop - 2;
        const endY = (data.cursor && data.cursor.y != null) ? data.cursor.y + 2 : startY + 20;
        const h = Math.max(endY - startY, 5); // Ensure positive height
        
        doc.setDrawColor(226, 232, 240); // slate-200
        doc.setLineWidth(0.5);
        
        let marginL = 14;
        if (data.settings.margin && data.settings.margin.left != null) {
            marginL = data.settings.margin.left;
        }
        
        const pageW = doc.internal.pageSize.getWidth();
        const w = (data.table && data.table.width != null) ? data.table.width : (pageW - marginL * 2);
        
        try {
            doc.roundedRect(marginL - 2, startY, w + 4, h, 3, 3, 'S');
            
            if (isFirst) {
                // Icon
                doc.setFillColor(30, 64, 175); // blue-800
                doc.roundedRect(marginL + 2, sY - 8, 3.5, 3.5, 0.5, 0.5, 'F');
                
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(9);
                doc.setTextColor(30, 41, 59); // slate-800
                doc.text(title, marginL + 8, sY - 5);
            }
        } catch (e) {
            console.error("Error drawing table card:", e, { marginL, startY, w, h, sY });
        }
    },

    addFooter(doc, pageW, pageH, pageNum, totalPages, scaarImg) {
        doc.setFillColor(240, 245, 250);
        doc.rect(0, pageH - 12, pageW, 12, 'F');
        

        let hasIcon = false;
        if (scaarImg) {
            try {
                // Desenha a logo do rodapé (proporção 3:2, tamanho ampliado)
                doc.addImage(scaarImg, 'PNG', 14, pageH - 11, 15, 10);
                hasIcon = true;
            } catch (e) {
                console.error("Erro ao desenhar logo do rodapé:", e);
            }
        }

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(100, 116, 139);
        
        // Empurra o texto para a direita do logo
        const textX = hasIcon ? 33 : 14;
        
        const userSession = JSON.parse(sessionStorage.getItem('argos_user') || localStorage.getItem('argos_user') || 'null');
        const userName = userSession && userSession.name ? userSession.name.toUpperCase() : 'SISTEMA';
        
        doc.text(`ARGOS - Monitoramento Inteligente. Gestão Eficiente. | SCAAR — Superintendência de Controle, Avaliação, Auditoria e Regulação | Gerado em ${fmt.data()} por ${userName}`, textX, pageH - 5);
        doc.text(`Página ${pageNum} de ${totalPages}`, pageW - 14, pageH - 5, { align: 'right' });
    },

    formatN: v => v != null ? v.toLocaleString('pt-BR') : '—',
    formatM: v => v != null ? 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—',
    formatP: v => v != null ? v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%' : '—'
};

/* =========================================================
   EXPORTAÇÃO EXCEL
   ========================================================= */
const ExcelExport = {

    _getExcelJS() {
        if (typeof ExcelJS !== 'undefined' && ExcelJS && ExcelJS.Workbook) return ExcelJS;
        if (typeof window !== 'undefined' && window.ExcelJS && window.ExcelJS.Workbook) return window.ExcelJS;
        return null;
    },

    _getHeaderHelper() {
        if (typeof ArgosExcelHeader !== 'undefined') return ArgosExcelHeader;
        if (typeof window !== 'undefined' && window.ArgosExcelHeader) return window.ArgosExcelHeader;
        return null;
    },

    _buildSubtitle(d) {
        const mun = d.municipio || (typeof APP_STATE !== 'undefined' && APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal';
        const uf = d.uf || (typeof APP_STATE !== 'undefined' && APP_STATE.data && APP_STATE.data.uf) || 'MA';
        const cmp = d.competencia || d.ano || 'Consolidado';
        const dataStr = (typeof fmt !== 'undefined' && fmt && typeof fmt.data === 'function')
            ? fmt.data()
            : new Date().toLocaleDateString('pt-BR');
        return `Município: ${mun} - ${uf} | Competência: ${cmp} | Gerado em: ${dataStr}`;
    },

    _createStyledSheet(wb, d, sheetName, reportTitle, widths, tableHeaders) {
        const headerHelper = this._getHeaderHelper();
        const colCount = Math.max(tableHeaders ? tableHeaders.length : 2, widths ? widths.length : 2);
        const ws = wb.addWorksheet(sheetName);
        let tableStartRow = 1;
        if (headerHelper) {
            const info = headerHelper.applyHeader(ws, wb, {
                colCount,
                reportTitle,
                subtitle: this._buildSubtitle(d)
            });
            tableStartRow = info.tableStartRow;
        }
        const minLogoW = headerHelper ? headerHelper.MIN_LOGO_COL_WIDTH : 26;
        (widths || []).forEach((w, idx) => {
            const col = ws.getColumn(idx + 1);
            col.width = idx === 0 ? Math.max(w, minLogoW) : w;
        });
        if (Array.isArray(tableHeaders) && tableHeaders.length > 0) {
            const hdrRow = ws.addRow(tableHeaders);
            if (headerHelper) {
                headerHelper.styleTableHeaderRow(hdrRow);
            }
            ws.views = [{ state: 'frozen', ySplit: tableStartRow }];
        } else {
            ws.views = [{ state: 'frozen', ySplit: Math.max(1, tableStartRow - 1) }];
        }
        return ws;
    },

    _styleDataRow(row, numFmts = {}, isTotal = false) {
        const borderThin = {
            top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
            cell.border = borderThin;
            cell.font = isTotal
                ? { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } }
                : { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
            if (isTotal) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
            }
            if (numFmts[colNumber]) {
                cell.numFmt = numFmts[colNumber];
            }
            cell.alignment = {
                vertical: 'middle',
                horizontal: typeof cell.value === 'number' ? 'right' : 'left'
            };
        });
    },

    export() {
        const d = window.getReportFilteredData() || APP_STATE.data;
        if (!d) { showToast('⚠️ Carregue os dados antes de exportar.', 'warn'); return Promise.resolve(false); }

        showLoading('Gerando Excel...');

        return new Promise((resolve) => {
            setTimeout(async () => {
                try {
                    const mun = d.municipio || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal';
                    const comp = d.competencia?.replace(/\s/g, '_') || d.ano || 'Consolidado';
                    const filename = `ARGOS_${mun}_${comp}.xlsx`;

                    const chkResumo = document.getElementById('chkResumo')?.checked ?? true;
                    const chkFaturamento = document.getElementById('chkFaturamento')?.checked ?? true;
                    const chkEficiencia = document.getElementById('chkEficiencia')?.checked ?? true;
                    const chkProcedimentos = document.getElementById('chkProcedimentos')?.checked ?? true;
                    const chkCbo = document.getElementById('chkCbo')?.checked ?? true;
                    const chkGlosas = document.getElementById('chkGlosas')?.checked ?? true;
                    const chkAuditoria = document.getElementById('chkAuditoria')?.checked ?? true;
                    const chkRegulacao = document.getElementById('chkRegulacao')?.checked ?? true;

                    const ExcelJSClass = this._getExcelJS();
                    const headerHelper = this._getHeaderHelper();

                    if (ExcelJSClass && headerHelper) {
                        const wb = new ExcelJSClass.Workbook();
                        wb.creator = 'FPA ARGOS';
                        wb.lastModifiedBy = 'FPA ARGOS';
                        wb.created = new Date();

                        if (chkResumo) this.addResumo(wb, d);
                        if (chkFaturamento && d.faturamentoMensal.length > 0) this.addFaturamentoMensal(wb, d);
                        if (chkEficiencia && d.unidades.length > 0) {
                            this.addUnidades(wb, d);
                            this.addEficiencia(wb, d);
                        }
                        if (chkProcedimentos && d.procedimentos.length > 0) this.addProcedimentos(wb, d);
                        if (chkCbo && d.cbos && d.cbos.length > 0) this.addCbo(wb, d);
                        if (chkGlosas) this.addGlosas(wb, d);
                        if (chkAuditoria) this.addAuditoria(wb, d);
                        if (chkRegulacao && d.unidades.length > 0) this.addRegulacao(wb, d);

                        await headerHelper.downloadWorkbook(wb, filename);
                        showToast('✅ Excel exportado com sucesso!', 'success');
                        resolve(true);
                        return;
                    }

                    // Fallback SheetJS caso ExcelJS não esteja carregado
                    const wb = XLSX.utils.book_new();
                    if (chkResumo) this.addResumo(wb, d);
                    if (chkFaturamento && d.faturamentoMensal.length > 0) this.addFaturamentoMensal(wb, d);
                    if (chkEficiencia && d.unidades.length > 0) {
                        this.addUnidades(wb, d);
                        this.addEficiencia(wb, d);
                    }
                    if (chkProcedimentos && d.procedimentos.length > 0) this.addProcedimentos(wb, d);
                    if (chkCbo && d.cbos && d.cbos.length > 0) this.addCbo(wb, d);
                    if (chkGlosas) this.addGlosas(wb, d);
                    if (chkAuditoria) this.addAuditoria(wb, d);
                    if (chkRegulacao && d.unidades.length > 0) this.addRegulacao(wb, d);

                    XLSX.writeFile(wb, filename);
                    showToast('✅ Excel exportado com sucesso!', 'success');
                    resolve(true);
                } catch (e) {
                    console.error(e);
                    showToast('❌ Erro ao gerar Excel: ' + e.message, 'error');
                    resolve(false);
                } finally {
                    hideLoading();
                }
            }, 600);
        });
    },

    addResumo(wb, d) {
        const r = d.resumo;
        const rowsData = [
            ['Procedimentos Apresentados', r.qtdApresentada, '#,##0'],
            ['Procedimentos Aprovados', r.qtdAprovada, '#,##0'],
            ['Procedimentos Glosados', r.qtdGlosada, '#,##0'],
            ['% Aprovação (Qtd)', r.pctAprovacaoQtd / 100, '0.00%'],
            ['% Glosa (Qtd)', r.pctGlosaQtd / 100, '0.00%'],
            ['Valor Apresentado (R$)', r.valApresentado, 'R$ #,##0.00'],
            ['Valor Aprovado (R$)', r.valAprovado, 'R$ #,##0.00'],
            ['Valor Glosado (R$)', r.valGlosado, 'R$ #,##0.00'],
            ['Total de Unidades', r.totalUnidades, '#,##0']
        ];

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Resumo', 'RESUMO GERAL DO PERÍODO', [36, 22], ['Indicador', 'Valor']);
            rowsData.forEach(([label, val, numFmt]) => {
                this._styleDataRow(ws.addRow([label, val]), { 2: numFmt });
            });
            return;
        }

        const rows = [
            ['ARGOS — SIA/SUS'],
            [`Município: ${d.municipio || (APP_STATE.data && APP_STATE.data.municipio) || 'Bacabal'} — ${d.uf}`, '', `Competência: ${d.competencia}`],
            [],
            ['RESUMO GERAL DO PERÍODO'],
            ['Indicador', 'Valor'],
            ...rowsData.map(([label, val]) => [label, val]),
            [`Gerado em: ${fmt.data()}`]
        ];
        const ws = XLSX.utils.aoa_to_sheet(rows);
        ws['!cols'] = [{ wch: 35 }, { wch: 20 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Resumo');
    },

    addFaturamentoMensal(wb, d) {
        const header = ['Mês', 'Competência', 'Qtd. Apresentada', 'Qtd. Aprovada', 'Qtd. Glosada', 'Valor Apresentado (R$)', 'Valor Aprovado (R$)', 'Valor Glosado (R$)', '% Aprovado'];
        const rows = d.faturamentoMensal.map(m => [
            m.nomeMes, m.competencia,
            m.qtdApresentada, m.qtdAprovada, m.qtdGlosada,
            m.valApresentado, m.valAprovado, m.valGlosado,
            m.pctAprovado / 100
        ]);

        const tot = {
            qtdApres: d.faturamentoMensal.reduce((s, m) => s + m.qtdApresentada, 0),
            qtdAprov: d.faturamentoMensal.reduce((s, m) => s + m.qtdAprovada, 0),
            qtdGlos: d.faturamentoMensal.reduce((s, m) => s + m.qtdGlosada, 0),
            valApres: d.faturamentoMensal.reduce((s, m) => s + m.valApresentado, 0),
            valAprov: d.faturamentoMensal.reduce((s, m) => s + m.valAprovado, 0),
            valGlos: d.faturamentoMensal.reduce((s, m) => s + m.valGlosado, 0)
        };
        const totalRow = ['TOTAL GERAL', '', tot.qtdApres, tot.qtdAprov, tot.qtdGlos, tot.valApres, tot.valAprov, tot.valGlos, tot.qtdApres > 0 ? tot.qtdAprov / tot.qtdApres : 0];

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Faturamento Mensal', 'FATURAMENTO APROVADO POR MÊS', [26, 14, 16, 16, 14, 20, 20, 16, 12], header);
            const fmts = { 3: '#,##0', 4: '#,##0', 5: '#,##0', 6: 'R$ #,##0.00', 7: 'R$ #,##0.00', 8: 'R$ #,##0.00', 9: '0.00%' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));
            this._styleDataRow(ws.addRow(totalRow), fmts, true);
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows, totalRow]);
        ws['!cols'] = [{ wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 16 }, { wch: 14 }, { wch: 20 }, { wch: 20 }, { wch: 16 }, { wch: 12 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Faturamento Mensal');
    },

    addUnidades(wb, d) {
        const header = ['Rank', 'CNES', 'Unidade', 'Tipo', 'Qtd. Aprovada', 'Valor Aprovado (R$)', '% do Total', 'Qtd. Glosada', 'Valor Glosado (R$)', '% Aprovação'];
        const rows = [...d.unidades]
            .sort((a, b) => b.valAprovado - a.valAprovado)
            .map((u, i) => [
                i + 1, u.cnes || '', u.nome, u.tipo || '',
                u.qtdAprovada, u.valAprovado,
                u.pctDoTotal / 100,
                u.qtdGlosada, u.valGlosado,
                u.pctAprovacaoVal / 100
            ]);

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Unidades', 'PRODUÇÃO E FATURAMENTO POR UNIDADE', [26, 12, 42, 24, 15, 19, 12, 14, 18, 13], header);
            const fmts = { 1: '#,##0', 5: '#,##0', 6: 'R$ #,##0.00', 7: '0.00%', 8: '#,##0', 9: 'R$ #,##0.00', 10: '0.00%' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
        ws['!cols'] = [{ wch: 6 }, { wch: 10 }, { wch: 40 }, { wch: 25 }, { wch: 14 }, { wch: 18 }, { wch: 10 }, { wch: 14 }, { wch: 16 }, { wch: 12 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Unidades');
    },

    addEficiencia(wb, d) {
        const header = ['Unidade', 'CNES', 'Qtd. Apresentada', 'Qtd. Aprovada', '% Qtd', 'Valor Apresentado (R$)', 'Valor Aprovado (R$)', '% Financeiro', 'Valor Glosado (R$)', 'Status'];
        const rows = [...d.unidades]
            .sort((a, b) => b.valAprovado - a.valAprovado)
            .map(u => {
                const s = classificarStatus(u.pctAprovacaoVal);
                return [
                    u.nome, u.cnes || '',
                    u.qtdApresentada, u.qtdAprovada,
                    u.pctAprovacaoQtd / 100,
                    u.valApresentado, u.valAprovado,
                    u.pctAprovacaoVal / 100,
                    u.valGlosado,
                    s.status
                ];
            });

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Eficiência', 'EFICIÊNCIA DE FATURAMENTO POR UNIDADE', [40, 12, 16, 14, 11, 20, 19, 13, 18, 13], header);
            const fmts = { 3: '#,##0', 4: '#,##0', 5: '0.00%', 6: 'R$ #,##0.00', 7: 'R$ #,##0.00', 8: '0.00%', 9: 'R$ #,##0.00' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
        ws['!cols'] = [{ wch: 40 }, { wch: 10 }, { wch: 16 }, { wch: 14 }, { wch: 10 }, { wch: 20 }, { wch: 18 }, { wch: 12 }, { wch: 16 }, { wch: 12 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Eficiência');
    },

    addProcedimentos(wb, d) {
        if (!d.procedimentos.length) return;
        const header = ['#', 'Código', 'Descrição', 'Qtd. Aprovada', 'Valor Aprovado (R$)', 'Valor Unitário (R$)'];
        const rows = d.procedimentos.map((p, i) => [
            i + 1, p.codigo, p.descricao,
            p.qtdAprovada, p.valAprovado, p.valUnitario || 0
        ]);

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Procedimentos', 'PRODUÇÃO POR PROCEDIMENTO SIGTAP', [26, 15, 50, 15, 19, 17], header);
            const fmts = { 1: '#,##0', 4: '#,##0', 5: 'R$ #,##0.00', 6: 'R$ #,##0.00' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
        ws['!cols'] = [{ wch: 5 }, { wch: 14 }, { wch: 50 }, { wch: 14 }, { wch: 18 }, { wch: 16 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Procedimentos');
    },

    addCbo(wb, d) {
        if (!d.cbos || !d.cbos.length) return;
        const header = ['#', 'Código CBO', 'Descrição/Profissão', 'Qtd. Aprovada', 'Valor Aprovado (R$)'];
        const rows = d.cbos.map((c, i) => [
            i + 1, c.codigo, c.descricao,
            c.qtdAprovada, c.valAprovado
        ]);

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'CBO', 'PRODUÇÃO POR OCUPAÇÃO (CBO)', [26, 15, 50, 16, 20], header);
            const fmts = { 1: '#,##0', 4: '#,##0', 5: 'R$ #,##0.00' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
        ws['!cols'] = [{ wch: 5 }, { wch: 14 }, { wch: 50 }, { wch: 16 }, { wch: 20 }];
        XLSX.utils.book_append_sheet(wb, ws, 'CBO');
    },

    addGlosas(wb, d) {
        const header = ['Unidade', 'Motivo Principal', 'Qtd. Glosada', 'Valor Glosado (R$)', '% da Glosa Total', 'Impacto (%)'];
        const comGlosa = d.unidades.filter(u => u.valGlosado > 0).sort((a, b) => b.valGlosado - a.valGlosado);
        const totalGlos = comGlosa.reduce((s, u) => s + u.valGlosado, 0);
        const detalhes = Array.isArray(d.glosasDetalhadas) ? d.glosasDetalhadas : [];

        const motivoPorUnidade = {};
        detalhes.forEach(g => {
            if (!g || !g.uId) return;
            const m = g.motivo || 'Motivo não informado';
            if (!motivoPorUnidade[g.uId]) motivoPorUnidade[g.uId] = {};
            motivoPorUnidade[g.uId][m] = (motivoPorUnidade[g.uId][m] || 0) + Number(g.valGlosado || 0);
        });

        const rows = comGlosa.map(u => {
            const topMotivo = motivoPorUnidade[u.id]
                ? Object.entries(motivoPorUnidade[u.id]).sort((a, b) => b[1] - a[1])[0][0]
                : 'Motivo não informado';
            return [
                u.nome, topMotivo, u.qtdGlosada, u.valGlosado,
                totalGlos > 0 ? u.valGlosado / totalGlos : 0,
                u.valApresentado > 0 ? u.valGlosado / u.valApresentado : 0
            ];
        });

        const detHeader = ['Competência', 'CNES', 'Unidade', 'Procedimento', 'Descrição Procedimento', 'CBO', 'Descrição CBO', 'Motivo Oficial', 'Qtd. Glosada', 'Valor Glosado (R$)'];
        const detRows = detalhes.map(g => [
            g.cmp || '—',
            g.uCnes || '—',
            g.uNome || '—',
            g.proc || '—',
            g.procDesc || '—',
            g.cbo || '—',
            g.cboDesc || '—',
            g.motivo || 'Motivo não informado',
            g.qtdGlosada || 0,
            g.valGlosado || 0
        ]);

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Glosas', 'ANÁLISE DE GLOSAS POR UNIDADE', [38, 34, 15, 19, 17, 15], header);
            const fmts = { 3: '#,##0', 4: 'R$ #,##0.00', 5: '0.00%', 6: '0.00%' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));

            if (detRows.length > 0) {
                const wsDet = this._createStyledSheet(wb, d, 'Glosas - Detalhamento', 'DETALHAMENTO DE GLOSAS (PROCEDIMENTO, CBO E MOTIVO)', [14, 12, 34, 15, 36, 10, 26, 34, 14, 18], detHeader);
                const detFmts = { 9: '#,##0', 10: 'R$ #,##0.00' };
                detRows.forEach(r => this._styleDataRow(wsDet.addRow(r), detFmts));
            }
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
        ws['!cols'] = [{ wch: 38 }, { wch: 34 }, { wch: 14 }, { wch: 18 }, { wch: 16 }, { wch: 14 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Glosas');

        if (detRows.length > 0) {
            const wsDet = XLSX.utils.aoa_to_sheet([detHeader, ...detRows]);
            wsDet['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 34 }, { wch: 15 }, { wch: 36 }, { wch: 10 }, { wch: 26 }, { wch: 34 }, { wch: 14 }, { wch: 18 }];
            XLSX.utils.book_append_sheet(wb, wsDet, 'Glosas - Detalhamento');
        }
    },

    addAuditoria(wb, d) {
        const alertas = gerarAlertasAuditoria(d);
        const header = ['Severidade', 'Tipo', 'Unidade', 'Descrição', 'Valor Impactado (R$)'];
        const rows = alertas.map(a => [
            a.severidade, a.tipo, a.unidade || '—', a.descricao, a.valor || 0
        ]);

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Auditoria', 'ALERTAS E AUDITORIA DE PRODUÇÃO', [26, 28, 35, 55, 19], header);
            const fmts = { 5: 'R$ #,##0.00' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
        ws['!cols'] = [{ wch: 14 }, { wch: 28 }, { wch: 35 }, { wch: 55 }, { wch: 18 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Auditoria');
    },

    addRegulacao(wb, d) {
        const header = ['Unidade', 'Produção Esperada', 'Produção Realizada', '% Execução', 'Diferença', 'Status Regulação'];
        const rows = [...d.unidades]
            .sort((a, b) => b.qtdAprovada - a.qtdAprovada)
            .map(u => {
                const meta = Math.round(u.qtdApresentada * 1.02);
                const exec = u.qtdAprovada > 0 ? (u.qtdAprovada / meta) : 0;
                const diff = u.qtdAprovada - meta;
                const label = exec >= 0.98 ? '✅ Meta Atingida' : exec >= 0.95 ? '⚠️ Parcial' : '❌ Abaixo';
                return [
                    u.nome, meta, u.qtdAprovada, exec, diff, label
                ];
            });

        if (typeof wb.addWorksheet === 'function') {
            const ws = this._createStyledSheet(wb, d, 'Regulação', 'REGULAÇÃO E EXECUÇÃO DE METAS', [40, 18, 18, 14, 14, 18], header);
            const fmts = { 2: '#,##0', 3: '#,##0', 4: '0.00%', 5: '#,##0' };
            rows.forEach(r => this._styleDataRow(ws.addRow(r), fmts));
            return;
        }

        const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
        ws['!cols'] = [{ wch: 40 }, { wch: 18 }, { wch: 18 }, { wch: 14 }, { wch: 14 }, { wch: 18 }];
        XLSX.utils.book_append_sheet(wb, ws, 'Regulação');
    }
};

window.PDFExport = PDFExport;
window.ExcelExport = ExcelExport;
