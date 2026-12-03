/**
 * ARGOS — comparativos-engine.js
 * Motor puro de agregação multidimensional para Comparativos Gerenciais (Sala de Situação)
 * Compatível com Browser (window.ComparativosEngine) e Node.js (module.exports)
 */
(function (root) {
    'use strict';

    const SIGTAP_GRUPOS = {
        '01': 'Ações de Promoção e Prevenção em Saúde',
        '02': 'Procedimentos com Finalidade Diagnóstica',
        '03': 'Procedimentos Clínicos',
        '04': 'Procedimentos Cirúrgicos',
        '05': 'Transplantes de Órgãos, Tecidos e Células',
        '06': 'Medicamentos',
        '07': 'Órteses, Próteses e Materiais Especiais',
        '08': 'Ações Complementares da Atenção à Saúde'
    };

    const MONTH_MAP = {
        JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6,
        JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12
    };

    function round2(n) {
        return Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
    }

    function normalizeProcDigits(procCode) {
        return String(procCode || '').replace(/\D/g, '');
    }

    /**
     * Resolve Grupo (2 dígitos) e Subgrupo (4 dígitos) a partir do código SIGTAP.
     */
    function resolveGrupoSubgrupo(procCode) {
        const clean = normalizeProcDigits(procCode);
        const info = (typeof root.getSigtapProcedimento === 'function')
            ? root.getSigtapProcedimento(clean)
            : (root.SIGTAP_TABELA && root.SIGTAP_TABELA[clean]) || null;

        const grupoCod = (info && info.grupo)
            ? String(info.grupo).padStart(2, '0')
            : (clean.length >= 2 ? clean.substring(0, 2) : '00');

        const subPart = (info && info.subgrupo)
            ? String(info.subgrupo).padStart(2, '0')
            : (clean.length >= 4 ? clean.substring(2, 4) : '00');

        const subgrupoCod = clean.length >= 4 || info
            ? `${grupoCod}${subPart}`
            : '0000';

        const subDict = root.SIGTAP_SUBGRUPOS || {};
        const grupoNome = SIGTAP_GRUPOS[grupoCod] || (grupoCod === '00' ? 'Outros / Não Classificado' : `Grupo ${grupoCod}`);
        const subgrupoNome = subDict[subgrupoCod] || (subgrupoCod === '0000' ? 'Outros / Não Classificado' : `Subgrupo ${subgrupoCod}`);

        return {
            cleanCode: clean,
            grupoCod,
            grupoNome,
            subgrupoCod,
            subgrupoNome,
            procNome: (info && info.nome) || (root.SIGTAP && root.SIGTAP[clean]) || (procCode ? `Proc ${procCode}` : 'Procedimento não identificado')
        };
    }

    function parseCompetenciaSortValue(cmp) {
        if (!cmp) return 0;
        const parts = String(cmp).trim().split('/');
        if (parts.length !== 2) return 0;
        const mesRaw = parts[0].toUpperCase();
        const mesNum = MONTH_MAP[mesRaw] || parseInt(mesRaw, 10) || 0;
        const anoNum = parseInt(parts[1], 10) || 0;
        return anoNum * 100 + mesNum;
    }

    function filterLinhas(linhas, options = {}) {
        if (!Array.isArray(linhas) || linhas.length === 0) return [];
        const unitSet = (Array.isArray(options.unitIds) && options.unitIds.length > 0)
            ? new Set(options.unitIds.map(String))
            : null;
        const subSet = (Array.isArray(options.subgrupoCodes) && options.subgrupoCodes.length > 0)
            ? new Set(options.subgrupoCodes.map(String))
            : null;
        const nivel = options.nivel === 'grupo' ? 'grupo' : 'subgrupo';

        return linhas.filter(l => {
            if (unitSet && !unitSet.has(String(l.uId))) return false;
            if (subSet) {
                const gs = resolveGrupoSubgrupo(l.proc);
                const key = nivel === 'grupo' ? gs.grupoCod : gs.subgrupoCod;
                if (!subSet.has(key) && !subSet.has(gs.grupoCod) && !subSet.has(gs.subgrupoCod)) {
                    return false;
                }
            }
            return true;
        });
    }

    function createAccumulator(extra = {}) {
        return {
            qtdApresentada: 0,
            qtdAprovada: 0,
            qtdGlosada: 0,
            valApresentado: 0,
            valAprovado: 0,
            valGlosado: 0,
            ...extra
        };
    }

    function addLineToAcc(acc, l) {
        acc.qtdApresentada += Number(l.qtdApresentada) || 0;
        acc.qtdAprovada += Number(l.qtdAprovada) || 0;
        acc.qtdGlosada += Number(l.qtdGlosada) || 0;
        acc.valApresentado += Number(l.valApresentado) || 0;
        acc.valAprovado += Number(l.valAprovado) || 0;
        acc.valGlosado += Number(l.valGlosado) || 0;
    }

    function finalizeAcc(acc, totalReferencia = 0) {
        acc.valApresentado = round2(acc.valApresentado);
        acc.valAprovado = round2(acc.valAprovado);
        acc.valGlosado = round2(acc.valGlosado);
        acc.pctAprovacaoQtd = acc.qtdApresentada > 0 ? round2((acc.qtdAprovada / acc.qtdApresentada) * 100) : 0;
        acc.pctAprovacaoVal = acc.valApresentado > 0
            ? round2((acc.valAprovado / acc.valApresentado) * 100)
            : (acc.qtdAprovada > 0 ? 100 : 0);
        acc.pctGlosaVal = acc.valApresentado > 0 ? round2((acc.valGlosado / acc.valApresentado) * 100) : 0;
        acc.ticketMedio = acc.qtdAprovada > 0 ? round2(acc.valAprovado / acc.qtdAprovada) : 0;
        acc.pctParticipacao = totalReferencia > 0 ? round2((acc.valAprovado / totalReferencia) * 100) : 0;
        if (typeof root.classificarStatus === 'function') {
            acc.statusObj = root.classificarStatus(acc.pctAprovacaoVal);
            acc.status = acc.statusObj.status;
        }
        return acc;
    }

    function getMetricValue(obj, metric = 'valAprovado') {
        if (!obj) return 0;
        return Number(obj[metric]) || 0;
    }

    /**
     * Comparativo consolidado entre Unidades Executoras.
     */
    function buildComparativoUnidades(data, options = {}) {
        const src = data || {};
        const rawLinhas = Array.isArray(src.linhas) ? src.linhas : [];
        const hasDetailedLines = rawLinhas.length > 0;
        const metric = options.metric || 'valAprovado';

        let unidades = [];
        const totais = createAccumulator();

        if (hasDetailedLines) {
            const filtered = filterLinhas(rawLinhas, options);
            const uMap = new Map();
            filtered.forEach(l => {
                if (!uMap.has(l.uId)) {
                    uMap.set(l.uId, createAccumulator({
                        id: l.uId,
                        cnes: l.uCnes || '',
                        nome: l.uNome || `Unidade ${l.uId}`,
                        subgruposSet: new Set()
                    }));
                }
                const acc = uMap.get(l.uId);
                addLineToAcc(acc, l);
                addLineToAcc(totais, l);
                const gs = resolveGrupoSubgrupo(l.proc);
                if (gs.subgrupoCod !== '0000') acc.subgruposSet.add(gs.subgrupoCod);
            });

            unidades = Array.from(uMap.values()).map(u => {
                u.qtdSubgrupos = u.subgruposSet.size;
                delete u.subgruposSet;
                return finalizeAcc(u, totais.valAprovado);
            });
        } else {
            const unitSet = (Array.isArray(options.unitIds) && options.unitIds.length > 0)
                ? new Set(options.unitIds.map(String))
                : null;
            const baseUnits = (Array.isArray(src.unidades) ? src.unidades : [])
                .filter(u => !unitSet || unitSet.has(String(u.id)));

            baseUnits.forEach(u => addLineToAcc(totais, u));
            unidades = baseUnits.map(u => finalizeAcc(createAccumulator({
                id: u.id,
                cnes: u.cnes || '',
                nome: u.nome || `Unidade ${u.id}`,
                qtdApresentada: Number(u.qtdApresentada) || 0,
                qtdAprovada: Number(u.qtdAprovada) || 0,
                qtdGlosada: Number(u.qtdGlosada) || 0,
                valApresentado: Number(u.valApresentado) || 0,
                valAprovado: Number(u.valAprovado) || 0,
                valGlosado: Number(u.valGlosado) || 0,
                qtdSubgrupos: 0
            }), totais.valAprovado));
        }

        finalizeAcc(totais, totais.valAprovado);
        unidades.sort((a, b) => getMetricValue(b, metric) - getMetricValue(a, metric) || b.valAprovado - a.valAprovado);
        unidades.forEach((u, idx) => { u.rank = idx + 1; });

        return { unidades, totais, hasDetailedLines, metric };
    }

    /**
     * Matriz cruzada Unidade x Subgrupo (ou Grupo) SIGTAP com células ricas para heatmap e drill-down.
     */
    function buildMatrizUnidadeSubgrupo(data, options = {}) {
        const src = data || {};
        const rawLinhas = Array.isArray(src.linhas) ? src.linhas : [];
        const nivel = options.nivel === 'grupo' ? 'grupo' : 'subgrupo';
        const metric = options.metric || 'valAprovado';

        if (rawLinhas.length === 0) {
            return {
                hasDetailedLines: false,
                nivel,
                metric,
                columns: [],
                rows: [],
                totalGeral: 0,
                maxCellValue: 0
            };
        }

        const filtered = filterLinhas(rawLinhas, options);
        const colMap = new Map();
        const rowMap = new Map();

        filtered.forEach(l => {
            const gs = resolveGrupoSubgrupo(l.proc);
            const colCode = nivel === 'grupo' ? gs.grupoCod : gs.subgrupoCod;
            const colNome = nivel === 'grupo' ? gs.grupoNome : gs.subgrupoNome;

            if (!colMap.has(colCode)) {
                colMap.set(colCode, createAccumulator({ codigo: colCode, nome: colNome }));
            }
            addLineToAcc(colMap.get(colCode), l);

            if (!rowMap.has(l.uId)) {
                rowMap.set(l.uId, {
                    unidadeId: l.uId,
                    unidadeCnes: l.uCnes || '',
                    unidadeNome: l.uNome || `Unidade ${l.uId}`,
                    acc: createAccumulator(),
                    cellsMap: new Map()
                });
            }
            const r = rowMap.get(l.uId);
            addLineToAcc(r.acc, l);

            if (!r.cellsMap.has(colCode)) {
                r.cellsMap.set(colCode, createAccumulator({ procMap: new Map() }));
            }
            const cell = r.cellsMap.get(colCode);
            addLineToAcc(cell, l);

            const pKey = gs.cleanCode || String(l.proc || 'SEM_COD');
            if (!cell.procMap.has(pKey)) {
                cell.procMap.set(pKey, createAccumulator({ codigo: l.proc || pKey, descricao: gs.procNome }));
            }
            addLineToAcc(cell.procMap.get(pKey), l);
        });

        const columns = Array.from(colMap.values())
            .map(c => finalizeAcc(c))
            .sort((a, b) => getMetricValue(b, metric) - getMetricValue(a, metric) || a.codigo.localeCompare(b.codigo));

        let totalGeral = 0;
        let maxCellValue = 0;

        const rows = Array.from(rowMap.values()).map(r => {
            finalizeAcc(r.acc);
            const rowTotal = getMetricValue(r.acc, metric);
            totalGeral += rowTotal;

            const cells = {};
            columns.forEach(col => {
                const rawCell = r.cellsMap.get(col.codigo);
                if (!rawCell) {
                    cells[col.codigo] = {
                        ...createAccumulator(),
                        pctAprovacaoVal: 0,
                        pctUnidade: 0,
                        pctSubgrupo: 0,
                        value: 0,
                        procedimentos: []
                    };
                    return;
                }
                finalizeAcc(rawCell);
                const val = getMetricValue(rawCell, metric);
                const colTotal = getMetricValue(col, metric);
                if (val > maxCellValue) maxCellValue = val;

                const procedimentos = Array.from(rawCell.procMap.values())
                    .map(p => finalizeAcc(p))
                    .sort((a, b) => getMetricValue(b, metric) - getMetricValue(a, metric));

                cells[col.codigo] = {
                    qtdApresentada: rawCell.qtdApresentada,
                    qtdAprovada: rawCell.qtdAprovada,
                    qtdGlosada: rawCell.qtdGlosada,
                    valApresentado: rawCell.valApresentado,
                    valAprovado: rawCell.valAprovado,
                    valGlosado: rawCell.valGlosado,
                    pctAprovacaoVal: rawCell.pctAprovacaoVal,
                    pctUnidade: rowTotal > 0 ? round2((val / rowTotal) * 100) : 0,
                    pctSubgrupo: colTotal > 0 ? round2((val / colTotal) * 100) : 0,
                    value: round2(val),
                    procedimentos
                };
            });

            return {
                unidadeId: r.unidadeId,
                unidadeCnes: r.unidadeCnes,
                unidadeNome: r.unidadeNome,
                totais: r.acc,
                total: round2(rowTotal),
                cells
            };
        }).sort((a, b) => b.total - a.total);

        totalGeral = round2(totalGeral);
        columns.forEach(col => {
            col.total = round2(getMetricValue(col, metric));
            col.pctGeral = totalGeral > 0 ? round2((col.total / totalGeral) * 100) : 0;
        });

        return {
            hasDetailedLines: true,
            nivel,
            metric,
            columns,
            rows,
            totalGeral,
            maxCellValue: round2(maxCellValue)
        };
    }

    /**
     * Lista competências únicas ordenadas cronologicamente.
     */
    function listCompetenciasOrdenadas(data, options = {}) {
        const src = data || {};
        const set = new Set();
        const rawLinhas = Array.isArray(src.linhas) ? filterLinhas(src.linhas, options) : [];
        if (rawLinhas.length > 0) {
            rawLinhas.forEach(l => { if (l.cmp) set.add(String(l.cmp)); });
        } else if (Array.isArray(src.faturamentoMensal)) {
            src.faturamentoMensal.forEach(m => {
                const c = m.competencia || m.nomeMes;
                if (c) set.add(String(c));
            });
        }
        return Array.from(set).sort((a, b) => parseCompetenciaSortValue(a) - parseCompetenciaSortValue(b));
    }

    function computeDelta(baseVal, compVal) {
        const b = round2(baseVal);
        const c = round2(compVal);
        const deltaAbs = round2(c - b);
        if (b === 0) {
            return {
                valBase: b,
                valComparada: c,
                deltaAbs,
                deltaPct: c === 0 ? 0 : null,
                novo: c > 0
            };
        }
        return {
            valBase: b,
            valComparada: c,
            deltaAbs,
            deltaPct: round2((deltaAbs / b) * 100),
            novo: false
        };
    }

    /**
     * Comparativo Temporal entre Competência Base (A) e Competência Comparada (B) + Série Mensal.
     */
    function buildComparativoTemporal(data, options = {}) {
        const src = data || {};
        const competencias = listCompetenciasOrdenadas(src, options);
        const metric = options.metric || 'valAprovado';
        const nivel = options.nivel === 'grupo' ? 'grupo' : 'subgrupo';

        const compBase = options.compBase && competencias.includes(options.compBase)
            ? options.compBase
            : (competencias.length >= 2 ? competencias[competencias.length - 2] : (competencias[0] || ''));
        const compComparada = options.compComparada && competencias.includes(options.compComparada)
            ? options.compComparada
            : (competencias.length >= 1 ? competencias[competencias.length - 1] : '');

        const rawLinhas = Array.isArray(src.linhas) ? filterLinhas(src.linhas, options) : [];
        if (rawLinhas.length === 0) {
            const serieMensalGeral = (Array.isArray(src.faturamentoMensal) ? src.faturamentoMensal : []).map(m => ({
                competencia: m.competencia || m.nomeMes,
                value: round2(getMetricValue(m, metric))
            }));
            return {
                hasDetailedLines: false,
                competencias,
                compBase,
                compComparada,
                metric,
                nivel,
                porUnidade: [],
                porSubgrupo: [],
                serieMensalPorUnidade: [],
                serieMensalGeral
            };
        }

        const unitCompareMap = new Map();
        const subCompareMap = new Map();
        const unitMonthlyMap = new Map();

        rawLinhas.forEach(l => {
            const cmp = String(l.cmp || '');
            const gs = resolveGrupoSubgrupo(l.proc);
            const subCode = nivel === 'grupo' ? gs.grupoCod : gs.subgrupoCod;
            const subNome = nivel === 'grupo' ? gs.grupoNome : gs.subgrupoNome;

            if (!unitMonthlyMap.has(l.uId)) {
                unitMonthlyMap.set(l.uId, { id: l.uId, nome: l.uNome || `Unidade ${l.uId}`, byCmp: new Map() });
            }
            const um = unitMonthlyMap.get(l.uId);
            if (!um.byCmp.has(cmp)) um.byCmp.set(cmp, createAccumulator());
            addLineToAcc(um.byCmp.get(cmp), l);

            if (cmp !== compBase && cmp !== compComparada) return;

            if (!unitCompareMap.has(l.uId)) {
                unitCompareMap.set(l.uId, {
                    id: l.uId,
                    cnes: l.uCnes || '',
                    nome: l.uNome || `Unidade ${l.uId}`,
                    base: createAccumulator(),
                    comp: createAccumulator()
                });
            }
            const uc = unitCompareMap.get(l.uId);
            if (cmp === compBase) addLineToAcc(uc.base, l);
            if (cmp === compComparada) addLineToAcc(uc.comp, l);

            if (!subCompareMap.has(subCode)) {
                subCompareMap.set(subCode, {
                    codigo: subCode,
                    nome: subNome,
                    base: createAccumulator(),
                    comp: createAccumulator()
                });
            }
            const sc = subCompareMap.get(subCode);
            if (cmp === compBase) addLineToAcc(sc.base, l);
            if (cmp === compComparada) addLineToAcc(sc.comp, l);
        });

        const porUnidade = Array.from(unitCompareMap.values()).map(u => {
            finalizeAcc(u.base);
            finalizeAcc(u.comp);
            const delta = computeDelta(getMetricValue(u.base, metric), getMetricValue(u.comp, metric));
            return { id: u.id, cnes: u.cnes, nome: u.nome, ...delta };
        }).sort((a, b) => b.valComparada - a.valComparada || Math.abs(b.deltaAbs) - Math.abs(a.deltaAbs));

        const porSubgrupo = Array.from(subCompareMap.values()).map(s => {
            finalizeAcc(s.base);
            finalizeAcc(s.comp);
            const delta = computeDelta(getMetricValue(s.base, metric), getMetricValue(s.comp, metric));
            return { codigo: s.codigo, nome: s.nome, ...delta };
        }).sort((a, b) => b.valComparada - a.valComparada || Math.abs(b.deltaAbs) - Math.abs(a.deltaAbs));

        const serieMensalPorUnidade = Array.from(unitMonthlyMap.values()).map(um => {
            const values = competencias.map(c => {
                const acc = um.byCmp.get(c);
                if (!acc) return 0;
                finalizeAcc(acc);
                return round2(getMetricValue(acc, metric));
            });
            const total = round2(values.reduce((s, v) => s + v, 0));
            return { id: um.id, nome: um.nome, values, total };
        }).sort((a, b) => b.total - a.total);

        return {
            hasDetailedLines: true,
            competencias,
            compBase,
            compComparada,
            metric,
            nivel,
            porUnidade,
            porSubgrupo,
            serieMensalPorUnidade,
            serieMensalGeral: []
        };
    }

    function resolvePeriodBucket(cmp, mesFallback, granularity = 'mensal') {
        const raw = String(cmp || '').trim();
        const parts = raw.split('/');
        let mesNum = 0;
        let anoNum = 0;
        if (parts.length === 2) {
            const mesRaw = parts[0].toUpperCase();
            mesNum = MONTH_MAP[mesRaw] || parseInt(mesRaw, 10) || 0;
            anoNum = parseInt(parts[1], 10) || 0;
        } else if (mesFallback) {
            mesNum = parseInt(String(mesFallback), 10) || 0;
        }
        if (!mesNum || !anoNum) {
            return { key: raw || 'SEM_CMP', label: raw || 'Sem Comp.', sortVal: 0 };
        }
        const mm = String(mesNum).padStart(2, '0');
        if (granularity === 'quadrimestre') {
            const q = mesNum <= 4 ? 1 : (mesNum <= 8 ? 2 : 3);
            const range = q === 1 ? 'Jan–Abr' : (q === 2 ? 'Mai–Ago' : 'Set–Dez');
            return { key: `${anoNum}-Q${q}`, label: `${q}º Quad/${anoNum} (${range})`, sortVal: anoNum * 100 + q };
        }
        if (granularity === 'semestre') {
            const s = mesNum <= 6 ? 1 : 2;
            const range = s === 1 ? 'Jan–Jun' : 'Jul–Dez';
            return { key: `${anoNum}-S${s}`, label: `${s}º Sem/${anoNum} (${range})`, sortVal: anoNum * 100 + s };
        }
        return { key: `${mm}/${anoNum}`, label: `${mm}/${anoNum}`, sortVal: anoNum * 100 + mesNum };
    }

    function resolveDimensionItem(l, dimension, nivel) {
        if (dimension === 'unidade') {
            return {
                key: String(l.uId),
                id: l.uId,
                codigo: l.uCnes || String(l.uId),
                nome: l.uNome || `Unidade ${l.uId}`
            };
        }
        if (dimension === 'subgrupo') {
            const gs = resolveGrupoSubgrupo(l.proc);
            const cod = nivel === 'grupo' ? gs.grupoCod : gs.subgrupoCod;
            const nome = nivel === 'grupo' ? gs.grupoNome : gs.subgrupoNome;
            return { key: cod, id: cod, codigo: cod, nome };
        }
        if (dimension === 'procedimento') {
            const gs = resolveGrupoSubgrupo(l.proc);
            if (gs.cleanCode.length !== 10 && !l.proc) return null;
            if (gs.cleanCode.length === 6 && !l.cbo) return null; // CBO-only legacy token
            const key = gs.cleanCode || String(l.proc);
            return { key, id: key, codigo: String(l.proc || key), nome: gs.procNome };
        }
        if (dimension === 'cbo') {
            const rawCbo = String(l.cbo || '').trim();
            const candidate = rawCbo || (String(l.proc || '').trim().match(/^[a-zA-Z0-9]{6}$/) ? String(l.proc).trim() : '');
            if (!candidate) return null;
            const cboDict = root.CBO_DICTIONARY || {};
            return {
                key: candidate,
                id: candidate,
                codigo: candidate,
                nome: cboDict[candidate] || `CBO ${candidate}`
            };
        }
        return null;
    }

    function resolveValueAndQtyFields(valueKind) {
        if (valueKind === 'valApresentado') return { valField: 'valApresentado', qtdField: 'qtdApresentada' };
        if (valueKind === 'valGlosado') return { valField: 'valGlosado', qtdField: 'qtdGlosada' };
        return { valField: 'valAprovado', qtdField: 'qtdAprovada' };
    }

    /**
     * Variação Temporal multi-período (Mensal, Quadrimestre, Semestre) com exibição Financeira + Quantitativa.
     */
    function buildVariacaoTemporalMultiPeriodo(data, options = {}) {
        const src = data || {};
        const granularity = ['mensal', 'quadrimestre', 'semestre'].includes(options.granularity)
            ? options.granularity
            : 'mensal';
        const dimension = ['unidade', 'subgrupo', 'procedimento', 'cbo'].includes(options.dimension)
            ? options.dimension
            : 'unidade';
        const nivel = options.nivel === 'grupo' ? 'grupo' : 'subgrupo';
        const compareMode = options.compareMode === 'ultimo_vs_primeiro' ? 'ultimo_vs_primeiro' : 'ultimo_vs_anterior';
        const { valField, qtdField } = resolveValueAndQtyFields(options.valueKind || options.metric);

        const rawLinhas = Array.isArray(src.linhas) ? filterLinhas(src.linhas, options) : [];
        if (rawLinhas.length === 0) {
            return {
                hasDetailedLines: false,
                granularity,
                dimension,
                compareMode,
                availablePeriods: [],
                periods: [],
                rows: [],
                totals: {
                    cells: {},
                    totalValor: 0,
                    totalQtd: 0,
                    deltaValorAbs: 0,
                    deltaValorPct: 0,
                    deltaQtdAbs: 0,
                    deltaQtdPct: 0
                }
            };
        }

        const periodMetaMap = new Map();
        const itemMap = new Map();

        rawLinhas.forEach(l => {
            const bucket = resolvePeriodBucket(l.cmp, l.mes, granularity);
            if (!periodMetaMap.has(bucket.key)) {
                periodMetaMap.set(bucket.key, bucket);
            }
            const dim = resolveDimensionItem(l, dimension, nivel);
            if (!dim) return;

            if (!itemMap.has(dim.key)) {
                itemMap.set(dim.key, {
                    id: dim.id,
                    codigo: dim.codigo,
                    nome: dim.nome,
                    cellsMap: new Map()
                });
            }
            const item = itemMap.get(dim.key);
            if (!item.cellsMap.has(bucket.key)) {
                item.cellsMap.set(bucket.key, { valor: 0, qtd: 0 });
            }
            const cell = item.cellsMap.get(bucket.key);
            cell.valor += Number(l[valField]) || 0;
            cell.qtd += Number(l[qtdField]) || 0;
        });

        const availablePeriods = Array.from(periodMetaMap.values())
            .sort((a, b) => a.sortVal - b.sortVal || a.key.localeCompare(b.key));

        const selectedSet = (Array.isArray(options.selectedPeriods) && options.selectedPeriods.length > 0)
            ? new Set(options.selectedPeriods.map(String))
            : null;
        const periods = selectedSet
            ? availablePeriods.filter(p => selectedSet.has(p.key))
            : availablePeriods;

        const baseKey = periods.length >= 2
            ? (compareMode === 'ultimo_vs_primeiro' ? periods[0].key : periods[periods.length - 2].key)
            : (periods[0] ? periods[0].key : '');
        const lastKey = periods.length >= 1 ? periods[periods.length - 1].key : '';

        const totalCells = {};
        periods.forEach(p => { totalCells[p.key] = { valor: 0, qtd: 0 }; });
        let grandTotalValor = 0;
        let grandTotalQtd = 0;

        const rows = Array.from(itemMap.values()).map(item => {
            const cells = {};
            let totalValor = 0;
            let totalQtd = 0;
            let priorSumValor = 0;
            let priorSumQtd = 0;

            periods.forEach((p, idx) => {
                const raw = item.cellsMap.get(p.key) || { valor: 0, qtd: 0 };
                const val = round2(raw.valor);
                const qtd = Math.round(raw.qtd || 0);
                cells[p.key] = { valor: val, qtd };
                totalValor += val;
                totalQtd += qtd;
                totalCells[p.key].valor += val;
                totalCells[p.key].qtd += qtd;
                if (idx < periods.length - 1) {
                    priorSumValor += val;
                    priorSumQtd += qtd;
                }
            });

            totalValor = round2(totalValor);
            grandTotalValor += totalValor;
            grandTotalQtd += totalQtd;

            const baseCell = (baseKey && cells[baseKey]) || { valor: 0, qtd: 0 };
            const lastCell = (lastKey && cells[lastKey]) || { valor: 0, qtd: 0 };
            const dVal = periods.length >= 2 ? computeDelta(baseCell.valor, lastCell.valor) : { deltaAbs: 0, deltaPct: 0, novo: false };
            const dQtd = periods.length >= 2 ? computeDelta(baseCell.qtd, lastCell.qtd) : { deltaAbs: 0, deltaPct: 0, novo: false };

            const zeradoUltimoPeriodo = periods.length >= 2 &&
                lastCell.valor === 0 &&
                lastCell.qtd === 0 &&
                (priorSumValor > 0 || priorSumQtd > 0);
            const novoNoUltimoPeriodo = periods.length >= 2 &&
                baseCell.valor === 0 &&
                baseCell.qtd === 0 &&
                (lastCell.valor > 0 || lastCell.qtd > 0);

            return {
                id: item.id,
                codigo: item.codigo,
                nome: item.nome,
                cells,
                totalValor,
                totalQtd,
                mediaValor: periods.length > 0 ? round2(totalValor / periods.length) : 0,
                mediaQtd: periods.length > 0 ? Math.round(totalQtd / periods.length) : 0,
                pctParticipacao: 0,
                deltaValorAbs: dVal.deltaAbs,
                deltaValorPct: dVal.deltaPct,
                deltaQtdAbs: Math.round(dQtd.deltaAbs),
                deltaQtdPct: dQtd.deltaPct,
                zeradoUltimoPeriodo,
                novoNoUltimoPeriodo
            };
        }).filter(r => r.totalValor > 0 || r.totalQtd > 0);

        grandTotalValor = round2(grandTotalValor);
        rows.forEach(r => {
            r.pctParticipacao = grandTotalValor > 0 ? round2((r.totalValor / grandTotalValor) * 100) : 0;
        });
        rows.sort((a, b) => b.totalValor - a.totalValor || b.totalQtd - a.totalQtd);

        periods.forEach(p => { totalCells[p.key].valor = round2(totalCells[p.key].valor); });
        const totBase = (baseKey && totalCells[baseKey]) || { valor: 0, qtd: 0 };
        const totLast = (lastKey && totalCells[lastKey]) || { valor: 0, qtd: 0 };
        const totDVal = periods.length >= 2 ? computeDelta(totBase.valor, totLast.valor) : { deltaAbs: 0, deltaPct: 0 };
        const totDQtd = periods.length >= 2 ? computeDelta(totBase.qtd, totLast.qtd) : { deltaAbs: 0, deltaPct: 0 };

        return {
            hasDetailedLines: true,
            granularity,
            dimension,
            compareMode,
            basePeriodKey: baseKey,
            lastPeriodKey: lastKey,
            availablePeriods,
            periods,
            rows,
            totals: {
                cells: totalCells,
                totalValor: grandTotalValor,
                totalQtd: grandTotalQtd,
                mediaValor: periods.length > 0 ? round2(grandTotalValor / periods.length) : 0,
                mediaQtd: periods.length > 0 ? Math.round(grandTotalQtd / periods.length) : 0,
                deltaValorAbs: totDVal.deltaAbs,
                deltaValorPct: totDVal.deltaPct,
                deltaQtdAbs: Math.round(totDQtd.deltaAbs),
                deltaQtdPct: totDQtd.deltaPct
            }
        };
    }

    /**
     * Extrai destaques automáticos para orientar decisões na Secretaria de Saúde.
     */
    function buildInsightsGerenciais(snapshot) {
        const compUnits = (snapshot && snapshot.comparativoUnidades) || { unidades: [] };
        const matriz = (snapshot && snapshot.matriz) || { columns: [] };
        const temporal = (snapshot && snapshot.temporal) || { porUnidade: [] };

        const units = compUnits.unidades || [];
        const liderFaturamento = units.length > 0
            ? [...units].sort((a, b) => b.valAprovado - a.valAprovado)[0]
            : null;

        const unitsComGlosa = units.filter(u => u.valGlosado > 0);
        const maiorGlosa = unitsComGlosa.length > 0
            ? [...unitsComGlosa].sort((a, b) => b.valGlosado - a.valGlosado)[0]
            : null;

        const tempUnits = temporal.porUnidade || [];
        const crescimentos = tempUnits.filter(u => u.deltaAbs > 0);
        const maiorCrescimento = crescimentos.length > 0
            ? [...crescimentos].sort((a, b) => b.deltaAbs - a.deltaAbs)[0]
            : null;

        const quedas = tempUnits.filter(u => u.deltaAbs < 0);
        const maiorQueda = quedas.length > 0
            ? [...quedas].sort((a, b) => a.deltaAbs - b.deltaAbs)[0]
            : null;

        const cols = matriz.columns || [];
        const subgrupoLider = cols.length > 0 ? cols[0] : null;

        return {
            liderFaturamento,
            maiorGlosa,
            maiorCrescimento,
            maiorQueda,
            subgrupoLider
        };
    }

    /**
     * Compacta colunas excedentes da matriz em "Outros" para gráficos empilhados e PDF.
     */
    function compactMatrizTopColumns(matriz, limit = 8) {
        if (!matriz || !Array.isArray(matriz.columns) || matriz.columns.length <= limit) {
            return matriz;
        }
        const topCols = matriz.columns.slice(0, limit);
        const restCols = matriz.columns.slice(limit);
        const restTotal = round2(restCols.reduce((s, c) => s + (c.total || 0), 0));
        const outrosCol = {
            codigo: 'OUTROS',
            nome: `Outros (${restCols.length})`,
            total: restTotal,
            pctGeral: matriz.totalGeral > 0 ? round2((restTotal / matriz.totalGeral) * 100) : 0
        };

        const rows = matriz.rows.map(r => {
            const cells = {};
            topCols.forEach(c => { cells[c.codigo] = r.cells[c.codigo]; });
            let outrosVal = 0;
            let outrosValApr = 0;
            let outrosQtdApr = 0;
            restCols.forEach(c => {
                const cell = r.cells[c.codigo];
                if (cell) {
                    outrosVal += cell.value || 0;
                    outrosValApr += cell.valAprovado || 0;
                    outrosQtdApr += cell.qtdAprovada || 0;
                }
            });
            cells.OUTROS = {
                value: round2(outrosVal),
                valAprovado: round2(outrosValApr),
                qtdAprovada: outrosQtdApr,
                pctUnidade: r.total > 0 ? round2((outrosVal / r.total) * 100) : 0,
                pctSubgrupo: restTotal > 0 ? round2((outrosVal / restTotal) * 100) : 0,
                procedimentos: []
            };
            return { ...r, cells };
        });

        return {
            ...matriz,
            columns: [...topCols, outrosCol],
            rows
        };
    }

    function buildComparativosSnapshot(data, options = {}) {
        const comparativoUnidades = buildComparativoUnidades(data, options);
        const matriz = buildMatrizUnidadeSubgrupo(data, options);
        const temporal = buildComparativoTemporal(data, options);
        const insights = buildInsightsGerenciais({ comparativoUnidades, matriz, temporal });
        return {
            comparativoUnidades,
            matriz,
            temporal,
            insights
        };
    }

    const api = {
        SIGTAP_GRUPOS,
        resolveGrupoSubgrupo,
        parseCompetenciaSortValue,
        buildComparativoUnidades,
        buildMatrizUnidadeSubgrupo,
        listCompetenciasOrdenadas,
        buildComparativoTemporal,
        buildVariacaoTemporalMultiPeriodo,
        buildInsightsGerenciais,
        compactMatrizTopColumns,
        buildComparativosSnapshot
    };

    if (typeof root !== 'undefined') {
        root.ComparativosEngine = api;
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
