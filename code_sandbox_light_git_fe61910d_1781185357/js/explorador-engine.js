/**
 * ARGOS — explorador-engine.js
 * Motor puro de Busca Reversa / Raio-X Multidimensional (SIA/SUS + SIGTAP + CBO)
 * Zero dependência de DOM — compatível com Browser (window.ExploradorEngine) e Node.js (module.exports)
 */
(function (root) {
    'use strict';

    const MONTH_MAP = {
        JAN: 1, FEV: 2, MAR: 3, ABR: 4, MAI: 5, JUN: 6,
        JUL: 7, AGO: 8, SET: 9, OUT: 10, NOV: 11, DEZ: 12
    };

    const SIGTAP_GRUPOS = {
        '01': 'Ações de Promoção e Prevenção em Saúde',
        '02': 'Procedimentos com Finalidade Diagnóstica',
        '03': 'Procedimentos Clínicos',
        '04': 'Procedimentos Cirúrgicos',
        '05': 'Transplantes de Órgãos, Tecidos e Células',
        '06': 'Medicamentos',
        '07': 'Órteses, Próteses e Materiais Especiais',
        '08': 'Ações Complementares da Atenção à Saúde',
        '09': 'Procedimentos para Ofertas de Cuidados Integrados'
    };

    const FINANCIAMENTO_LABELS = {
        '01': 'Atenção Básica (PAB)',
        '02': 'Assistência Farmacêutica',
        '04': 'FAEC',
        '05': 'Incentivo MAC',
        '06': 'Média e Alta Complexidade (MAC)',
        '07': 'Vigilância em Saúde',
        '08': 'Gestão do SUS'
    };

    const COMPLEXIDADE_LABELS = {
        '0': 'Não se aplica',
        '1': 'Atenção Básica',
        '2': 'Média Complexidade',
        '3': 'Alta Complexidade'
    };

    function round2(n) {
        return Math.round(((Number(n) || 0) + Number.EPSILON) * 100) / 100;
    }

    function normalizeText(str) {
        return String(str || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/\s+/g, ' ')
            .trim();
    }

    function normalizeSearchTokensText(str) {
        return normalizeText(str)
            .replace(/[—–\-/\\,:.;()\[\]{}|·]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    function normalizeProcCode(str) {
        return String(str || '').replace(/\D/g, '');
    }

    function normalizeCboCode(str) {
        return String(str || '').trim().toUpperCase();
    }

    function isValidProcCode(code) {
        return normalizeProcCode(code).length === 10;
    }

    function isValidCboCode(code) {
        return /^[A-Z0-9]{6}$/.test(normalizeCboCode(code));
    }

    function formatProcCode(code) {
        const raw = String(code || '').trim();
        if (/^\d{9}-\d$/.test(raw)) return raw;
        const clean = normalizeProcCode(raw);
        if (clean.length === 10) return clean.slice(0, 9) + '-' + clean.slice(9);
        return raw;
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

    function extractAno(cmp) {
        if (!cmp) return '';
        const parts = String(cmp).trim().split('/');
        return parts.length === 2 ? String(parts[1]).trim() : '';
    }

    function resolveSigtapInfo(procCode) {
        const clean = normalizeProcCode(procCode);
        const info = (clean.length === 10 && typeof root.getSigtapProcedimento === 'function')
            ? root.getSigtapProcedimento(clean)
            : (clean.length === 10 && root.SIGTAP_TABELA && root.SIGTAP_TABELA[clean]) || null;

        const grupoCod = (info && info.grupo)
            ? String(info.grupo).padStart(2, '0')
            : (clean.length >= 2 ? clean.slice(0, 2) : '00');
        const subPart = (info && info.subgrupo)
            ? String(info.subgrupo).padStart(2, '0')
            : (clean.length >= 4 ? clean.slice(2, 4) : '00');
        const subgrupoCod = (clean.length >= 4 || info) ? `${grupoCod}${subPart}` : '0000';

        const subDict = root.SIGTAP_SUBGRUPOS || {};
        const finCod = info && info.financiamento ? String(info.financiamento).trim() : '';
        const compCod = info && info.complexidade !== undefined && info.complexidade !== null ? String(info.complexidade).trim() : '';

        return {
            cleanCode: clean,
            formattedCode: formatProcCode(procCode),
            nome: (info && info.nome) || (root.SIGTAP && root.SIGTAP[clean]) || (procCode ? `Procedimento ${procCode}` : 'Procedimento não identificado'),
            vlSa: (info && info.vl_sa !== undefined) ? Number(info.vl_sa) : 0,
            financiamentoCod: finCod,
            financiamento: FINANCIAMENTO_LABELS[finCod] || finCod,
            complexidadeCod: compCod,
            complexidade: COMPLEXIDADE_LABELS[compCod] || compCod,
            grupoCod,
            grupoNome: SIGTAP_GRUPOS[grupoCod] || `Grupo ${grupoCod}`,
            subgrupoCod,
            subgrupoNome: subDict[subgrupoCod] || `Subgrupo ${subgrupoCod}`
        };
    }

    function resolveCboDesc(cboCode) {
        const code = normalizeCboCode(cboCode);
        return (root.CBO_DICTIONARY && root.CBO_DICTIONARY[code]) || (code ? `CBO ${code}` : 'CBO não informado');
    }

    function createMetrics() {
        return {
            qtdApresentada: 0,
            qtdAprovada: 0,
            qtdGlosada: 0,
            valApresentado: 0,
            valAprovado: 0,
            valGlosado: 0
        };
    }

    function addLineMetrics(acc, l) {
        acc.qtdApresentada += Number(l.qtdApresentada || 0);
        acc.qtdAprovada += Number(l.qtdAprovada || 0);
        acc.qtdGlosada += Number(l.qtdGlosada || 0);
        acc.valApresentado = round2(acc.valApresentado + Number(l.valApresentado || 0));
        acc.valAprovado = round2(acc.valAprovado + Number(l.valAprovado || 0));
        acc.valGlosado = round2(acc.valGlosado + Number(l.valGlosado || 0));
    }

    function finalizePct(m) {
        m.pctAprovacaoQtd = m.qtdApresentada > 0 ? round2((m.qtdAprovada / m.qtdApresentada) * 100) : (m.qtdAprovada > 0 ? 100 : 0);
        m.pctAprovacaoVal = m.valApresentado > 0 ? round2((m.valAprovado / m.valApresentado) * 100) : (m.valAprovado > 0 || m.qtdAprovada > 0 ? 100 : 0);
        return m;
    }

    function normalizeFilterArray(val) {
        if (!val || val === 'all') return [];
        if (Array.isArray(val)) return val.map(v => String(v || '').trim()).filter(v => v && v !== 'all');
        const s = String(val).trim();
        return s && s !== 'all' ? [s] : [];
    }

    function extractLineCbo(l) {
        if (!l) return '';
        if (isValidCboCode(l.cbo)) return normalizeCboCode(l.cbo);
        if (!isValidProcCode(l.proc) && isValidCboCode(l.proc)) return normalizeCboCode(l.proc);
        return '';
    }

    function extractLineProc(l) {
        if (!l || !isValidProcCode(l.proc)) return '';
        return formatProcCode(l.proc);
    }

    /**
     * Constrói o índice unificado pesquisável (CBO, Procedimento, Subgrupo e Unidade).
     */
    function buildSearchIndex(data) {
        const empty = {
            all: [],
            cbos: [],
            procedimentos: [],
            subgrupos: [],
            unidades: [],
            counts: { cbo: 0, procedimento: 0, subgrupo: 0, unidade: 0 },
            competenciasDisponiveis: [],
            anosDisponiveis: [],
            sugestoes: { cbos: [], procedimentos: [], subgrupos: [] },
            hasLinhas: false
        };
        if (!data || typeof data !== 'object') return empty;

        const linhas = Array.isArray(data.linhas) ? data.linhas : [];
        const hasLinhas = linhas.length > 0;

        const cboMap = new Map();
        const procMap = new Map();
        const subMap = new Map();
        const uniMap = new Map();
        const cmpSet = new Set();
        const anoSet = new Set();

        if (hasLinhas) {
            for (let i = 0; i < linhas.length; i++) {
                const l = linhas[i];
                if (!l) continue;
                const uId = String(l.uId || (l.uCnes ? 'u_' + l.uCnes : '')).trim();
                const uCnes = String(l.uCnes || '').trim();
                const uNome = String(l.uNome || 'Unidade').trim();
                const cboCode = extractLineCbo(l);
                const procFormatted = extractLineProc(l);
                const procClean = procFormatted ? normalizeProcCode(procFormatted) : '';
                const cmp = String(l.cmp || '').trim();
                if (cmp) {
                    cmpSet.add(cmp);
                    const ano = extractAno(cmp);
                    if (ano) anoSet.add(ano);
                }

                // Unidade
                if (uId) {
                    let u = uniMap.get(uId);
                    if (!u) {
                        u = {
                            type: 'unidade',
                            code: uId,
                            cnes: uCnes,
                            label: uNome,
                            subtitle: uCnes ? `CNES ${uCnes}` : 'Unidade de Saúde',
                            cbosSet: new Set(),
                            procsSet: new Set(),
                            qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0,
                            valApresentado: 0, valAprovado: 0, valGlosado: 0
                        };
                        uniMap.set(uId, u);
                    }
                    addLineMetrics(u, l);
                    if (cboCode) u.cbosSet.add(cboCode);
                    if (procClean) u.procsSet.add(procClean);
                }

                // CBO
                if (cboCode) {
                    let c = cboMap.get(cboCode);
                    if (!c) {
                        const desc = resolveCboDesc(cboCode);
                        c = {
                            type: 'cbo',
                            code: cboCode,
                            label: desc,
                            subtitle: `CBO ${cboCode}`,
                            unidadesSet: new Set(),
                            procsSet: new Set(),
                            qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0,
                            valApresentado: 0, valAprovado: 0, valGlosado: 0
                        };
                        cboMap.set(cboCode, c);
                    }
                    addLineMetrics(c, l);
                    if (uId) c.unidadesSet.add(uId);
                    if (procClean) c.procsSet.add(procClean);
                }

                // Procedimento + Subgrupo
                if (procClean) {
                    let p = procMap.get(procClean);
                    const info = p ? p._info : resolveSigtapInfo(procFormatted);
                    if (!p) {
                        p = {
                            type: 'procedimento',
                            code: procFormatted,
                            cleanCode: procClean,
                            label: info.nome,
                            subtitle: `${procFormatted} · ${info.subgrupoNome}`,
                            subgrupoCod: info.subgrupoCod,
                            financiamento: info.financiamento,
                            complexidade: info.complexidade,
                            vlSa: info.vlSa,
                            unidadesSet: new Set(),
                            cbosSet: new Set(),
                            qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0,
                            valApresentado: 0, valAprovado: 0, valGlosado: 0,
                            _info: info
                        };
                        procMap.set(procClean, p);
                    }
                    addLineMetrics(p, l);
                    if (uId) p.unidadesSet.add(uId);
                    if (cboCode) p.cbosSet.add(cboCode);

                    if (info.subgrupoCod && info.subgrupoCod !== '0000') {
                        let s = subMap.get(info.subgrupoCod);
                        if (!s) {
                            s = {
                                type: 'subgrupo',
                                code: info.subgrupoCod,
                                label: info.subgrupoNome,
                                subtitle: `Subgrupo ${info.subgrupoCod} · ${info.grupoNome}`,
                                grupoCod: info.grupoCod,
                                unidadesSet: new Set(),
                                procsSet: new Set(),
                                qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0,
                                valApresentado: 0, valAprovado: 0, valGlosado: 0
                            };
                            subMap.set(info.subgrupoCod, s);
                        }
                        addLineMetrics(s, l);
                        if (uId) s.unidadesSet.add(uId);
                        s.procsSet.add(procClean);
                    }
                }
            }
        } else {
            // Fallback legado (sem linhas[])
            (data.faturamentoMensal || []).forEach(m => {
                const cmp = String(m.competencia || m.nomeMes || '').trim();
                if (cmp) {
                    cmpSet.add(cmp);
                    const ano = extractAno(cmp);
                    if (ano) anoSet.add(ano);
                }
            });
            (data.unidades || []).forEach(u => {
                if (!u || !u.id) return;
                uniMap.set(u.id, {
                    type: 'unidade',
                    code: u.id,
                    cnes: String(u.cnes || ''),
                    label: String(u.nome || 'Unidade'),
                    subtitle: u.cnes ? `CNES ${u.cnes}` : 'Unidade de Saúde',
                    cbosSet: new Set(),
                    procsSet: new Set(),
                    qtdApresentada: Number(u.qtdApresentada || 0),
                    qtdAprovada: Number(u.qtdAprovada || 0),
                    qtdGlosada: Number(u.qtdGlosada || 0),
                    valApresentado: round2(u.valApresentado || 0),
                    valAprovado: round2(u.valAprovado || 0),
                    valGlosado: round2(u.valGlosado || 0)
                });
            });
            (data.cbos || []).forEach(c => {
                if (!c || !c.codigo) return;
                const code = normalizeCboCode(c.codigo);
                const uKeys = Object.keys(c.valoresPorUnidade || {});
                cboMap.set(code, {
                    type: 'cbo',
                    code,
                    label: c.descricao || resolveCboDesc(code),
                    subtitle: `CBO ${code}`,
                    unidadesSet: new Set(uKeys),
                    procsSet: new Set((c.procedimentos || []).map(p => normalizeProcCode(p.codigo))),
                    qtdApresentada: Number(c.qtdApresentada || c.qtdAprovada || 0),
                    qtdAprovada: Number(c.qtdAprovada || 0),
                    qtdGlosada: Number(c.qtdGlosada || 0),
                    valApresentado: round2(c.valApresentado || c.valAprovado || 0),
                    valAprovado: round2(c.valAprovado || 0),
                    valGlosado: round2(c.valGlosado || 0)
                });
            });
            (data.procedimentos || []).forEach(p => {
                if (!p || !p.codigo) return;
                const clean = normalizeProcCode(p.codigo);
                const info = resolveSigtapInfo(p.codigo);
                const uKeys = Object.keys(p.valoresPorUnidade || {});
                procMap.set(clean, {
                    type: 'procedimento',
                    code: formatProcCode(p.codigo),
                    cleanCode: clean,
                    label: p.descricao || info.nome,
                    subtitle: `${formatProcCode(p.codigo)} · ${info.subgrupoNome}`,
                    subgrupoCod: info.subgrupoCod,
                    financiamento: info.financiamento,
                    complexidade: info.complexidade,
                    vlSa: info.vlSa,
                    unidadesSet: new Set(uKeys),
                    cbosSet: new Set((p.cbos || []).map(c => normalizeCboCode(c.codigo))),
                    qtdApresentada: Number(p.qtdApresentada || p.qtdAprovada || 0),
                    qtdAprovada: Number(p.qtdAprovada || 0),
                    qtdGlosada: Number(p.qtdGlosada || 0),
                    valApresentado: round2(p.valApresentado || p.valAprovado || 0),
                    valAprovado: round2(p.valAprovado || 0),
                    valGlosado: round2(p.valGlosado || 0)
                });
            });
        }

        const sortByValQtd = (a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada) || a.label.localeCompare(b.label);

        const cbos = Array.from(cboMap.values()).map(c => ({
            type: 'cbo',
            code: c.code,
            label: c.label,
            subtitle: c.subtitle,
            qtdUnidades: c.unidadesSet.size,
            qtdProcedimentos: c.procsSet.size,
            qtdAprovada: c.qtdAprovada,
            valAprovado: c.valAprovado,
            valGlosado: c.valGlosado,
            codeNorm: normalizeText(c.code),
            labelNorm: normalizeText(c.label),
            searchNorm: normalizeSearchTokensText(`${c.code} ${c.subtitle} ${c.label}`)
        })).sort(sortByValQtd);

        const procedimentos = Array.from(procMap.values()).map(p => ({
            type: 'procedimento',
            code: p.code,
            cleanCode: p.cleanCode,
            label: p.label,
            subtitle: p.subtitle,
            subgrupoCod: p.subgrupoCod,
            financiamento: p.financiamento,
            complexidade: p.complexidade,
            vlSa: p.vlSa,
            qtdUnidades: p.unidadesSet.size,
            qtdCbos: p.cbosSet.size,
            qtdAprovada: p.qtdAprovada,
            valAprovado: p.valAprovado,
            valGlosado: p.valGlosado,
            codeNorm: p.cleanCode,
            labelNorm: normalizeText(p.label),
            searchNorm: normalizeSearchTokensText(`${p.cleanCode} ${p.code} PROCEDIMENTO ${p.label} ${p.subtitle} ${p.subgrupoCod}`)
        })).sort(sortByValQtd);

        const subgrupos = Array.from(subMap.values()).map(s => ({
            type: 'subgrupo',
            code: s.code,
            label: s.label,
            subtitle: s.subtitle,
            grupoCod: s.grupoCod,
            qtdUnidades: s.unidadesSet.size,
            qtdProcedimentos: s.procsSet.size,
            qtdAprovada: s.qtdAprovada,
            valAprovado: s.valAprovado,
            valGlosado: s.valGlosado,
            codeNorm: normalizeText(s.code),
            labelNorm: normalizeText(s.label),
            searchNorm: normalizeSearchTokensText(`${s.code} ${s.subtitle} ${s.label}`)
        })).sort(sortByValQtd);

        const unidades = Array.from(uniMap.values()).map(u => ({
            type: 'unidade',
            code: u.code,
            cnes: u.cnes,
            label: u.label,
            subtitle: u.subtitle,
            qtdCbos: u.cbosSet.size,
            qtdProcedimentos: u.procsSet.size,
            qtdAprovada: u.qtdAprovada,
            valAprovado: u.valAprovado,
            valGlosado: u.valGlosado,
            codeNorm: normalizeText(u.cnes || u.code),
            labelNorm: normalizeText(u.label),
            searchNorm: normalizeSearchTokensText(`${u.cnes} ${u.subtitle} ${u.label}`)
        })).sort(sortByValQtd);

        const competenciasDisponiveis = Array.from(cmpSet).sort(
            (a, b) => parseCompetenciaSortValue(a) - parseCompetenciaSortValue(b)
        );
        const anosDisponiveis = Array.from(anoSet).sort((a, b) => Number(b) - Number(a));

        return {
            all: [...cbos, ...procedimentos, ...subgrupos, ...unidades],
            cbos,
            procedimentos,
            subgrupos,
            unidades,
            counts: {
                cbo: cbos.length,
                procedimento: procedimentos.length,
                subgrupo: subgrupos.length,
                unidade: unidades.length
            },
            competenciasDisponiveis,
            anosDisponiveis,
            sugestoes: {
                cbos: cbos.slice(0, 6),
                procedimentos: procedimentos.slice(0, 6),
                subgrupos: subgrupos.slice(0, 4)
            },
            hasLinhas
        };
    }

    /**
     * Busca inteligente no índice unificado com scoring por relevância.
     */
    function searchIndex(index, query, options = {}) {
        if (!index || !Array.isArray(index.all)) return [];
        const typeFilter = options.type || 'all';
        const limit = Number(options.limit) > 0 ? Number(options.limit) : 25;

        let pool = index.all;
        if (typeFilter === 'cbo') pool = index.cbos;
        else if (typeFilter === 'procedimento') pool = index.procedimentos;
        else if (typeFilter === 'subgrupo') pool = index.subgrupos;
        else if (typeFilter === 'unidade') pool = index.unidades;

        const qNorm = normalizeSearchTokensText(query);
        const qDigits = normalizeProcCode(query);
        const qCompactOnly = /^\d[\d.\-\s]*$/.test(String(query || '').trim());

        if (!qNorm) {
            return pool.slice(0, limit);
        }

        const tokens = qNorm.split(' ').filter(Boolean);
        const scored = [];

        // Suporte automático a Família CBO (ex: 4 dígitos como "2251")
        if (/^\d{4}$/.test(qDigits) && qCompactOnly && (typeFilter === 'all' || typeFilter === 'cbo')) {
            const matchingCbos = (index.cbos || []).filter(c => c.code.startsWith(qDigits));
            if (matchingCbos.length >= 2) {
                const sumVal = round2(matchingCbos.reduce((s, c) => s + c.valAprovado, 0));
                const sumQtd = matchingCbos.reduce((s, c) => s + c.qtdAprovada, 0);
                scored.push({
                    score: 950,
                    item: {
                        type: 'cbo_familia',
                        code: qDigits,
                        label: `Família CBO ${qDigits} (${matchingCbos.length} ocupações)`,
                        subtitle: matchingCbos.slice(0, 3).map(c => c.label).join(', '),
                        qtdCbos: matchingCbos.length,
                        qtdAprovada: sumQtd,
                        valAprovado: sumVal,
                        valGlosado: round2(matchingCbos.reduce((s, c) => s + c.valGlosado, 0))
                    }
                });
            }
        }

        for (let i = 0; i < pool.length; i++) {
            const item = pool[i];
            let score = 0;

            const codeNorm = item.codeNorm || '';
            const labelNorm = normalizeSearchTokensText(item.labelNorm || '');
            const searchNorm = item.searchNorm || '';

            if ((qCompactOnly && qDigits && codeNorm === qDigits) || codeNorm === qNorm) {
                score = 1000;
            } else if ((qCompactOnly && qDigits && qDigits.length >= 2 && codeNorm.startsWith(qDigits)) || codeNorm.startsWith(qNorm)) {
                score = 650;
            } else if (labelNorm === qNorm) {
                score = 550;
            } else if (labelNorm.startsWith(qNorm)) {
                score = 450;
            } else if (labelNorm.includes(qNorm)) {
                score = 350;
            } else if (tokens.every(t => searchNorm.includes(t) || (qDigits && t === qDigits && codeNorm.includes(qDigits)))) {
                score = (qDigits && codeNorm === qDigits) ? 800 : 200;
            } else if (qDigits && qDigits.length >= 3 && codeNorm.includes(qDigits) && tokens.length === 1) {
                score = 180;
            }

            if (score > 0) {
                scored.push({ score, item });
            }
        }

        scored.sort((a, b) =>
            (b.score - a.score) ||
            ((b.item.valAprovado || 0) - (a.item.valAprovado || 0)) ||
            ((b.item.qtdAprovada || 0) - (a.item.qtdAprovada || 0)) ||
            String(a.item.label || '').localeCompare(String(b.item.label || ''))
        );

        return scored.slice(0, limit).map(s => s.item);
    }

    function computeVariacaoUltimoMes(serieMensal) {
        if (!Array.isArray(serieMensal) || serieMensal.length < 2) {
            return {
                anteriorCmp: null,
                ultimoCmp: serieMensal && serieMensal[0] ? serieMensal[0].cmp : null,
                deltaVal: 0,
                deltaValPct: null,
                deltaQtd: 0,
                deltaQtdPct: null,
                zerouNoUltimo: false,
                novoNoUltimo: false
            };
        }

        const prev = serieMensal[serieMensal.length - 2];
        const curr = serieMensal[serieMensal.length - 1];

        const prevVal = Number(prev.valAprovado || 0);
        const currVal = Number(curr.valAprovado || 0);
        const prevQtd = Number(prev.qtdAprovada || 0);
        const currQtd = Number(curr.qtdAprovada || 0);

        const deltaVal = round2(currVal - prevVal);
        const deltaQtd = currQtd - prevQtd;

        const deltaValPct = prevVal > 0 ? round2((deltaVal / prevVal) * 100) : null;
        const deltaQtdPct = prevQtd > 0 ? round2((deltaQtd / prevQtd) * 100) : null;

        const teveAntes = serieMensal.slice(0, -1).some(m => (m.qtdAprovada > 0 || m.valAprovado > 0 || m.qtdApresentada > 0));
        const temNoUltimo = (currQtd > 0 || currVal > 0 || Number(curr.qtdApresentada || 0) > 0);

        return {
            anteriorCmp: prev.cmp,
            ultimoCmp: curr.cmp,
            deltaVal,
            deltaValPct,
            deltaQtd,
            deltaQtdPct,
            zerouNoUltimo: teveAntes && !temNoUltimo,
            novoNoUltimo: !teveAntes && temNoUltimo
        };
    }

    function buildLegacyFallback(data, target) {
        const unitLookup = new Map();
        (data.unidades || []).forEach(u => {
            if (u && u.id) unitLookup.set(String(u.id), u);
        });

        let title = target.code;
        let subtitle = '';
        let meta = {};
        let valoresPorUnidade = null;
        let totalBase = (data.unidades || []).length;

        const mergeValoresPorUnidade = (items) => {
            const merged = {};
            (items || []).forEach(it => {
                const vpu = it && it.valoresPorUnidade;
                if (!vpu || typeof vpu !== 'object') return;
                Object.entries(vpu).forEach(([uId, v]) => {
                    if (!merged[uId]) merged[uId] = { qtdAprovada: 0, valAprovado: 0 };
                    merged[uId].qtdAprovada += Number(v.qtdAprovada || 0);
                    merged[uId].valAprovado = round2(merged[uId].valAprovado + Number(v.valAprovado || 0));
                });
            });
            return merged;
        };

        if (target.type === 'cbo') {
            const cboCode = normalizeCboCode(target.code);
            const found = (data.cbos || []).find(c => normalizeCboCode(c.codigo) === cboCode);
            title = (found && found.descricao) || resolveCboDesc(cboCode);
            subtitle = `CBO ${cboCode}`;
            valoresPorUnidade = found && found.valoresPorUnidade ? found.valoresPorUnidade : {};
        } else if (target.type === 'cbo_familia') {
            const famPrefix = normalizeCboCode(target.code);
            const matches = (data.cbos || []).filter(c => normalizeCboCode(c.codigo).startsWith(famPrefix));
            title = `Família CBO ${famPrefix} (${matches.length} ocupações)`;
            subtitle = matches.slice(0, 4).map(c => `${c.codigo} ${c.descricao || resolveCboDesc(c.codigo)}`).join(' · ');
            meta = { familia: famPrefix, cbos: matches.map(c => normalizeCboCode(c.codigo)) };
            valoresPorUnidade = mergeValoresPorUnidade(matches);
        } else if (target.type === 'procedimento') {
            const clean = normalizeProcCode(target.code);
            const info = resolveSigtapInfo(target.code);
            const found = (data.procedimentos || []).find(p => normalizeProcCode(p.codigo) === clean);
            title = (found && found.descricao) || info.nome;
            subtitle = `${info.formattedCode} · ${info.subgrupoNome}`;
            meta = { vlSa: info.vlSa, financiamento: info.financiamento, complexidade: info.complexidade, subgrupoCod: info.subgrupoCod };
            valoresPorUnidade = found && found.valoresPorUnidade ? found.valoresPorUnidade : {};
        } else if (target.type === 'subgrupo') {
            const subCod = normalizeProcCode(target.code).slice(0, 4);
            const subDict = root.SIGTAP_SUBGRUPOS || {};
            const grupoCod = subCod.slice(0, 2);
            const matches = (data.procedimentos || []).filter(p => normalizeProcCode(p.codigo).slice(0, 4) === subCod);
            title = subDict[subCod] || `Subgrupo ${subCod}`;
            subtitle = `Subgrupo ${subCod} · ${SIGTAP_GRUPOS[grupoCod] || `Grupo ${grupoCod}`}`;
            meta = { subgrupoCod: subCod, grupoCod };
            valoresPorUnidade = mergeValoresPorUnidade(matches);
        } else if (target.type === 'unidade') {
            const u = unitLookup.get(String(target.code));
            title = u ? u.nome : target.code;
            subtitle = u && u.cnes ? `CNES ${u.cnes}` : 'Unidade de Saúde';
            meta = { cnes: u ? u.cnes : '' };
        }

        const unidades = [];
        let totalQtd = 0;
        let totalVal = 0;

        if (valoresPorUnidade && typeof valoresPorUnidade === 'object') {
            Object.entries(valoresPorUnidade).forEach(([uId, v]) => {
                const uInfo = unitLookup.get(String(uId));
                const q = Number(v.qtdAprovada || 0);
                const val = round2(v.valAprovado || 0);
                if (q <= 0 && val <= 0) return;
                totalQtd += q;
                totalVal = round2(totalVal + val);
                unidades.push({
                    uId,
                    cnes: uInfo ? String(uInfo.cnes || '') : uId.replace(/^u_/, ''),
                    nome: uInfo ? String(uInfo.nome || uId) : uId,
                    qtdApresentada: q,
                    qtdAprovada: q,
                    qtdGlosada: 0,
                    valApresentado: val,
                    valAprovado: val,
                    valGlosado: 0,
                    pctAprovacaoQtd: 100,
                    pctAprovacaoVal: 100,
                    pctParticipacaoVal: 0,
                    pctParticipacaoQtd: 0,
                    mesesComProducao: 0,
                    porCompetencia: {},
                    serieMensal: [],
                    variacaoUltimoMes: computeVariacaoUltimoMes([]),
                    detalhes: [],
                    motivosGlosa: []
                });
            });
        }

        unidades.sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));
        unidades.forEach(u => {
            u.pctParticipacaoVal = totalVal > 0 ? round2((u.valAprovado / totalVal) * 100) : 0;
            u.pctParticipacaoQtd = totalQtd > 0 ? round2((u.qtdAprovada / totalQtd) * 100) : 0;
        });

        return {
            target: { type: target.type, code: target.code, title, subtitle, meta },
            isFallback: true,
            competencias: [],
            resumo: {
                totalUnidadesComProducao: unidades.length,
                totalUnidadesBase: totalBase,
                totalCompetencias: 0,
                qtdApresentada: totalQtd,
                qtdAprovada: totalQtd,
                qtdGlosada: 0,
                valApresentado: totalVal,
                valAprovado: totalVal,
                valGlosado: 0,
                pctAprovacaoQtd: totalQtd > 0 ? 100 : 0,
                pctAprovacaoVal: totalVal > 0 ? 100 : 0,
                variacaoGeral: computeVariacaoUltimoMes([])
            },
            serieMensal: [],
            unidades,
            cbosUnidade: [],
            procedimentosUnidade: [],
            matrizMensal: {
                competencias: [],
                totaisPorCompetencia: {},
                alertasZeradosCount: 0
            }
        };
    }

    /**
     * Consulta multidimensional completa para CBO, Família CBO, Procedimento, Subgrupo ou Unidade.
     */
    function queryEntity(data, target, filters = {}) {
        if (!data || !target || !target.type || !target.code) {
            return null;
        }

        const allLinhas = Array.isArray(data.linhas) ? data.linhas : [];
        if (allLinhas.length === 0) {
            return buildLegacyFallback(data, target);
        }

        const anosSel = new Set(normalizeFilterArray(filters.anos || filters.ano));
        const cmpsSel = new Set(normalizeFilterArray(filters.competencias || filters.competencia));
        const situacao = String(filters.situacao || 'all').toLowerCase();
        const onlyZerados = Boolean(filters.onlyZerados);
        const unitSearchNorm = normalizeText(filters.unitSearch || '');

        // 1. Determinar universo de linhas no período escolhido (para preservar colunas de competência consistentes)
        const periodLines = [];
        const cmpSet = new Set();
        const baseUnitsSet = new Set((data.unidades || []).map(u => String(u.id || (u.cnes ? 'u_' + u.cnes : ''))).filter(Boolean));

        for (let i = 0; i < allLinhas.length; i++) {
            const l = allLinhas[i];
            if (!l) continue;
            const cmp = String(l.cmp || '').trim();
            const ano = extractAno(cmp);
            if (anosSel.size > 0 && !anosSel.has(ano)) continue;
            if (cmpsSel.size > 0 && !cmpsSel.has(cmp)) continue;
            if (cmp) cmpSet.add(cmp);
            if (l.uId) baseUnitsSet.add(String(l.uId));
            periodLines.push(l);
        }

        const competencias = Array.from(cmpSet).sort(
            (a, b) => parseCompetenciaSortValue(a) - parseCompetenciaSortValue(b)
        );

        // 2. Resolver metadados do alvo e predicado de correspondência
        const targetType = target.type;
        const targetCodeRaw = String(target.code).trim();
        let targetTitle = targetCodeRaw;
        let targetSubtitle = '';
        let targetMeta = {};
        let matcher = () => false;

        if (targetType === 'cbo') {
            const cboCode = normalizeCboCode(targetCodeRaw);
            targetTitle = resolveCboDesc(cboCode);
            targetSubtitle = `CBO ${cboCode}`;
            targetMeta = { cbo: cboCode };
            matcher = (l) => extractLineCbo(l) === cboCode;
        } else if (targetType === 'cbo_familia') {
            const famPrefix = normalizeCboCode(targetCodeRaw);
            const cbosEncontrados = new Set();
            periodLines.forEach(l => {
                const c = extractLineCbo(l);
                if (c && c.startsWith(famPrefix)) cbosEncontrados.add(c);
            });
            targetTitle = `Família CBO ${famPrefix} (${cbosEncontrados.size} ocupações)`;
            targetSubtitle = Array.from(cbosEncontrados).slice(0, 4).map(c => `${c} ${resolveCboDesc(c)}`).join(' · ');
            targetMeta = { familia: famPrefix, cbos: Array.from(cbosEncontrados) };
            matcher = (l) => extractLineCbo(l).startsWith(famPrefix);
        } else if (targetType === 'procedimento') {
            const clean = normalizeProcCode(targetCodeRaw);
            const info = resolveSigtapInfo(targetCodeRaw);
            targetTitle = info.nome;
            targetSubtitle = `${info.formattedCode} · ${info.subgrupoNome}`;
            targetMeta = {
                cleanCode: clean,
                formattedCode: info.formattedCode,
                vlSa: info.vlSa,
                financiamento: info.financiamento,
                complexidade: info.complexidade,
                subgrupoCod: info.subgrupoCod,
                subgrupoNome: info.subgrupoNome
            };
            matcher = (l) => normalizeProcCode(l.proc) === clean;
        } else if (targetType === 'subgrupo') {
            const subCod = normalizeProcCode(targetCodeRaw).slice(0, 4);
            const subDict = root.SIGTAP_SUBGRUPOS || {};
            const grupoCod = subCod.slice(0, 2);
            targetTitle = subDict[subCod] || `Subgrupo ${subCod}`;
            targetSubtitle = `Subgrupo ${subCod} · ${SIGTAP_GRUPOS[grupoCod] || `Grupo ${grupoCod}`}`;
            targetMeta = { subgrupoCod: subCod, grupoCod };
            matcher = (l) => {
                const clean = normalizeProcCode(l.proc);
                return clean.length === 10 && clean.slice(0, 4) === subCod;
            };
        } else if (targetType === 'unidade') {
            const uTarget = targetCodeRaw;
            const uDigitsNorm = normalizeCnesCode(targetCodeRaw);
            const uFound = (data.unidades || []).find(u =>
                String(u.id) === uTarget || (uDigitsNorm && normalizeCnesCode(u.cnes) === uDigitsNorm)
            );
            targetTitle = uFound ? uFound.nome : targetCodeRaw;
            targetSubtitle = uFound && uFound.cnes ? `CNES ${uFound.cnes}` : 'Unidade de Saúde';
            targetMeta = { uId: uFound ? uFound.id : uTarget, cnes: uFound ? String(uFound.cnes || '') : uDigitsNorm };
            matcher = (l) => String(l.uId) === uTarget || (uDigitsNorm && normalizeCnesCode(l.uCnes) === uDigitsNorm);
        }

        // 3. Filtrar linhas correspondentes ao alvo + situação
        const matchedLines = [];
        for (let i = 0; i < periodLines.length; i++) {
            const l = periodLines[i];
            if (!matcher(l)) continue;
            if (situacao === 'aprovado' && !(Number(l.qtdAprovada || 0) > 0 || Number(l.valAprovado || 0) > 0)) continue;
            if (situacao === 'glosado' && !(Number(l.qtdGlosada || 0) > 0 || Number(l.valGlosado || 0) > 0)) continue;
            matchedLines.push(l);
        }

        // 4. Agregar totais gerais, série mensal, unidades, detalhes internos e (se unidade) CBOs/Procs
        const resumo = createMetrics();
        const serieMap = new Map();
        competencias.forEach(cmp => {
            serieMap.set(cmp, { cmp, ...createMetrics(), unidadesSet: new Set() });
        });

        const unitMap = new Map();
        const unitCboMap = new Map();
        const unitProcMap = new Map();

        for (let i = 0; i < matchedLines.length; i++) {
            const l = matchedLines[i];
            const cmp = String(l.cmp || '').trim();
            const uId = String(l.uId || (l.uCnes ? 'u_' + l.uCnes : '')).trim();
            const uCnes = String(l.uCnes || '').trim();
            const uNome = String(l.uNome || 'Unidade').trim();
            const cboCode = extractLineCbo(l);
            const procFormatted = extractLineProc(l);
            const procClean = procFormatted ? normalizeProcCode(procFormatted) : '';

            addLineMetrics(resumo, l);

            if (cmp) {
                if (!serieMap.has(cmp)) {
                    serieMap.set(cmp, { cmp, ...createMetrics(), unidadesSet: new Set() });
                    competencias.push(cmp);
                }
                const sEntry = serieMap.get(cmp);
                addLineMetrics(sEntry, l);
                if (uId) sEntry.unidadesSet.add(uId);
            }

            // Agregação por Unidade (para CBO, Família CBO, Procedimento, Subgrupo e também 1 item se Unidade)
            if (uId) {
                let u = unitMap.get(uId);
                if (!u) {
                    u = {
                        uId,
                        cnes: uCnes,
                        nome: uNome,
                        ...createMetrics(),
                        porCompetencia: {},
                        detalhesMap: new Map(),
                        motivosMap: new Map()
                    };
                    unitMap.set(uId, u);
                }
                addLineMetrics(u, l);

                if (cmp) {
                    if (!u.porCompetencia[cmp]) u.porCompetencia[cmp] = createMetrics();
                    addLineMetrics(u.porCompetencia[cmp], l);
                }

                // Detalhe interno da unidade
                if (targetType === 'cbo' || targetType === 'cbo_familia') {
                    if (procClean) {
                        let dItem = u.detalhesMap.get(procClean);
                        if (!dItem) {
                            const info = resolveSigtapInfo(procFormatted);
                            dItem = {
                                type: 'procedimento',
                                code: procFormatted,
                                cleanCode: procClean,
                                label: info.nome,
                                vlSa: info.vlSa,
                                ...createMetrics(),
                                porCompetencia: {}
                            };
                            u.detalhesMap.set(procClean, dItem);
                        }
                        addLineMetrics(dItem, l);
                        if (cmp) {
                            if (!dItem.porCompetencia[cmp]) dItem.porCompetencia[cmp] = createMetrics();
                            addLineMetrics(dItem.porCompetencia[cmp], l);
                        }
                    }
                } else if (targetType === 'procedimento' || targetType === 'subgrupo') {
                    const detailKey = cboCode || 'SEM_CBO';
                    let dItem = u.detalhesMap.get(detailKey);
                    if (!dItem) {
                        dItem = {
                            type: 'cbo',
                            code: cboCode || '—',
                            label: cboCode ? resolveCboDesc(cboCode) : 'CBO não informado',
                            ...createMetrics(),
                            porCompetencia: {}
                        };
                        u.detalhesMap.set(detailKey, dItem);
                    }
                    addLineMetrics(dItem, l);
                    if (cmp) {
                        if (!dItem.porCompetencia[cmp]) dItem.porCompetencia[cmp] = createMetrics();
                        addLineMetrics(dItem.porCompetencia[cmp], l);
                    }
                }

                // Motivos de glosa
                const qGlos = Number(l.qtdGlosada || 0);
                const vGlos = Number(l.valGlosado || 0);
                if (qGlos > 0 || vGlos > 0) {
                    const motivo = String(l.motivoGlosa || l.situacao || 'Motivo não especificado').trim();
                    let mEntry = u.motivosMap.get(motivo);
                    if (!mEntry) {
                        mEntry = { motivo, qtdGlosada: 0, valGlosado: 0 };
                        u.motivosMap.set(motivo, mEntry);
                    }
                    mEntry.qtdGlosada += qGlos;
                    mEntry.valGlosado = round2(mEntry.valGlosado + vGlos);
                }
            }

            // Raio-X 360° da Unidade: agregar CBOs e Procedimentos da unidade com evolução mensal
            if (targetType === 'unidade') {
                if (cboCode) {
                    let c = unitCboMap.get(cboCode);
                    if (!c) {
                        c = {
                            type: 'cbo',
                            code: cboCode,
                            label: resolveCboDesc(cboCode),
                            ...createMetrics(),
                            porCompetencia: {},
                            procsSet: new Set()
                        };
                        unitCboMap.set(cboCode, c);
                    }
                    addLineMetrics(c, l);
                    if (procClean) c.procsSet.add(procClean);
                    if (cmp) {
                        if (!c.porCompetencia[cmp]) c.porCompetencia[cmp] = createMetrics();
                        addLineMetrics(c.porCompetencia[cmp], l);
                    }
                }
                if (procClean) {
                    let p = unitProcMap.get(procClean);
                    if (!p) {
                        const info = resolveSigtapInfo(procFormatted);
                        p = {
                            type: 'procedimento',
                            code: procFormatted,
                            cleanCode: procClean,
                            label: info.nome,
                            subgrupoCod: info.subgrupoCod,
                            subgrupoNome: info.subgrupoNome,
                            vlSa: info.vlSa,
                            ...createMetrics(),
                            porCompetencia: {},
                            cbosSet: new Set()
                        };
                        unitProcMap.set(procClean, p);
                    }
                    addLineMetrics(p, l);
                    if (cboCode) p.cbosSet.add(cboCode);
                    if (cmp) {
                        if (!p.porCompetencia[cmp]) p.porCompetencia[cmp] = createMetrics();
                        addLineMetrics(p.porCompetencia[cmp], l);
                    }
                }
            }
        }

        competencias.sort((a, b) => parseCompetenciaSortValue(a) - parseCompetenciaSortValue(b));

        // 5. Finalizar série mensal geral e totais da matriz
        const serieMensal = competencias.map(cmp => {
            const e = serieMap.get(cmp) || { cmp, ...createMetrics(), unidadesSet: new Set() };
            return finalizePct({
                cmp,
                qtdApresentada: e.qtdApresentada,
                qtdAprovada: e.qtdAprovada,
                qtdGlosada: e.qtdGlosada,
                valApresentado: e.valApresentado,
                valAprovado: e.valAprovado,
                valGlosado: e.valGlosado,
                unidadesAtivas: e.unidadesSet ? e.unidadesSet.size : 0
            });
        });

        const totaisPorCompetencia = {};
        serieMensal.forEach(m => {
            totaisPorCompetencia[m.cmp] = {
                qtdApresentada: m.qtdApresentada,
                qtdAprovada: m.qtdAprovada,
                qtdGlosada: m.qtdGlosada,
                valApresentado: m.valApresentado,
                valAprovado: m.valAprovado,
                valGlosado: m.valGlosado,
                unidadesAtivas: m.unidadesAtivas
            };
        });

        // 6. Finalizar unidades com série alinhada, variação e drill-down
        let alertasZeradosCount = 0;
        let unidades = Array.from(unitMap.values()).map(u => {
            finalizePct(u);
            const uSerie = competencias.map(cmp => {
                const cell = u.porCompetencia[cmp];
                return cell
                    ? { cmp, ...finalizePct({ ...cell }) }
                    : { cmp, ...createMetrics(), pctAprovacaoQtd: 0, pctAprovacaoVal: 0 };
            });
            const mesesComProducao = uSerie.filter(m => m.qtdAprovada > 0 || m.valAprovado > 0 || m.qtdApresentada > 0).length;
            const variacaoUltimoMes = computeVariacaoUltimoMes(uSerie);
            if (variacaoUltimoMes.zerouNoUltimo) alertasZeradosCount++;

            const detalhes = Array.from(u.detalhesMap.values()).map(d => {
                finalizePct(d);
                d.serieMensal = competencias.map(cmp => d.porCompetencia[cmp] ? { cmp, ...d.porCompetencia[cmp] } : { cmp, ...createMetrics() });
                return d;
            }).sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));

            const motivosGlosa = Array.from(u.motivosMap.values()).sort(
                (a, b) => (b.valGlosado - a.valGlosado) || (b.qtdGlosada - a.qtdGlosada)
            );

            return {
                uId: u.uId,
                cnes: u.cnes,
                nome: u.nome,
                qtdApresentada: u.qtdApresentada,
                qtdAprovada: u.qtdAprovada,
                qtdGlosada: u.qtdGlosada,
                valApresentado: u.valApresentado,
                valAprovado: u.valAprovado,
                valGlosado: u.valGlosado,
                pctAprovacaoQtd: u.pctAprovacaoQtd,
                pctAprovacaoVal: u.pctAprovacaoVal,
                pctParticipacaoVal: resumo.valAprovado > 0 ? round2((u.valAprovado / resumo.valAprovado) * 100) : 0,
                pctParticipacaoQtd: resumo.qtdAprovada > 0 ? round2((u.qtdAprovada / resumo.qtdAprovada) * 100) : 0,
                mesesComProducao,
                porCompetencia: u.porCompetencia,
                serieMensal: uSerie,
                variacaoUltimoMes,
                detalhes,
                motivosGlosa
            };
        }).sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada) || a.nome.localeCompare(b.nome));

        const unidadesSemFiltroLocal = unidades;
        const totalUnidadesSemFiltro = unidadesSemFiltroLocal.length;

        // Aplicar filtros de visualização sobre a lista de unidades (onlyZerados / unitSearch)
        const hasLocalUnitFilter = Boolean(onlyZerados || unitSearchNorm);
        if (onlyZerados) {
            unidades = unidades.filter(u => u.variacaoUltimoMes && u.variacaoUltimoMes.zerouNoUltimo);
        }
        if (unitSearchNorm) {
            unidades = unidades.filter(u =>
                normalizeSearchTokensText(`${u.cnes} ${u.nome}`).includes(normalizeSearchTokensText(unitSearchNorm))
            );
        }

        // Quando um filtro local de unidade (unitSearch / onlyZerados) estiver ativo,
        // recomputar resumo, série mensal, totais da matriz e % de participação
        // para que KPIs, rodapé TOTAL GERAL, gráficos, PDF e Excel fiquem 100% coerentes.
        let resumoFinal = resumo;
        let serieMensalFinal = serieMensal;
        let totaisMatrizFinal = totaisPorCompetencia;

        if (hasLocalUnitFilter && targetType !== 'unidade') {
            resumoFinal = createMetrics();
            const fSerieMap = new Map();
            competencias.forEach(cmp => {
                fSerieMap.set(cmp, { cmp, ...createMetrics(), unidadesSet: new Set() });
            });
            unidades.forEach(u => {
                resumoFinal.qtdApresentada += u.qtdApresentada;
                resumoFinal.qtdAprovada += u.qtdAprovada;
                resumoFinal.qtdGlosada += u.qtdGlosada;
                resumoFinal.valApresentado = round2(resumoFinal.valApresentado + u.valApresentado);
                resumoFinal.valAprovado = round2(resumoFinal.valAprovado + u.valAprovado);
                resumoFinal.valGlosado = round2(resumoFinal.valGlosado + u.valGlosado);
                (u.serieMensal || []).forEach(m => {
                    const entry = fSerieMap.get(m.cmp);
                    if (!entry) return;
                    entry.qtdApresentada += m.qtdApresentada;
                    entry.qtdAprovada += m.qtdAprovada;
                    entry.qtdGlosada += m.qtdGlosada;
                    entry.valApresentado = round2(entry.valApresentado + m.valApresentado);
                    entry.valAprovado = round2(entry.valAprovado + m.valAprovado);
                    entry.valGlosado = round2(entry.valGlosado + m.valGlosado);
                    if (m.qtdApresentada > 0 || m.qtdAprovada > 0 || m.valAprovado > 0) {
                        entry.unidadesSet.add(u.uId);
                    }
                });
            });
            unidades = unidades.map(u => ({
                ...u,
                pctParticipacaoVal: resumoFinal.valAprovado > 0 ? round2((u.valAprovado / resumoFinal.valAprovado) * 100) : 0,
                pctParticipacaoQtd: resumoFinal.qtdAprovada > 0 ? round2((u.qtdAprovada / resumoFinal.qtdAprovada) * 100) : 0
            }));
            serieMensalFinal = competencias.map(cmp => {
                const e = fSerieMap.get(cmp);
                return finalizePct({
                    cmp,
                    qtdApresentada: e.qtdApresentada,
                    qtdAprovada: e.qtdAprovada,
                    qtdGlosada: e.qtdGlosada,
                    valApresentado: e.valApresentado,
                    valAprovado: e.valAprovado,
                    valGlosado: e.valGlosado,
                    unidadesAtivas: e.unidadesSet.size
                });
            });
            totaisMatrizFinal = {};
            serieMensalFinal.forEach(m => {
                totaisMatrizFinal[m.cmp] = {
                    qtdApresentada: m.qtdApresentada,
                    qtdAprovada: m.qtdAprovada,
                    qtdGlosada: m.qtdGlosada,
                    valApresentado: m.valApresentado,
                    valAprovado: m.valAprovado,
                    valGlosado: m.valGlosado,
                    unidadesAtivas: m.unidadesAtivas
                };
            });
        }

        const totalUnidadesComProducao = unidades.length;

        // Finalizar listas do modo Unidade (Raio-X 360°)
        const cbosUnidade = Array.from(unitCboMap.values()).map(c => {
            finalizePct(c);
            const s = competencias.map(cmp => c.porCompetencia[cmp] ? { cmp, ...c.porCompetencia[cmp] } : { cmp, ...createMetrics() });
            return {
                type: 'cbo',
                code: c.code,
                label: c.label,
                qtdProcedimentos: c.procsSet.size,
                qtdApresentada: c.qtdApresentada,
                qtdAprovada: c.qtdAprovada,
                qtdGlosada: c.qtdGlosada,
                valApresentado: c.valApresentado,
                valAprovado: c.valAprovado,
                valGlosado: c.valGlosado,
                pctAprovacaoQtd: c.pctAprovacaoQtd,
                pctAprovacaoVal: c.pctAprovacaoVal,
                pctParticipacaoVal: resumo.valAprovado > 0 ? round2((c.valAprovado / resumo.valAprovado) * 100) : 0,
                porCompetencia: c.porCompetencia,
                serieMensal: s,
                variacaoUltimoMes: computeVariacaoUltimoMes(s)
            };
        }).sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));

        const procedimentosUnidade = Array.from(unitProcMap.values()).map(p => {
            finalizePct(p);
            const s = competencias.map(cmp => p.porCompetencia[cmp] ? { cmp, ...p.porCompetencia[cmp] } : { cmp, ...createMetrics() });
            return {
                type: 'procedimento',
                code: p.code,
                cleanCode: p.cleanCode,
                label: p.label,
                subgrupoCod: p.subgrupoCod,
                subgrupoNome: p.subgrupoNome,
                vlSa: p.vlSa,
                qtdCbos: p.cbosSet.size,
                qtdApresentada: p.qtdApresentada,
                qtdAprovada: p.qtdAprovada,
                qtdGlosada: p.qtdGlosada,
                valApresentado: p.valApresentado,
                valAprovado: p.valAprovado,
                valGlosado: p.valGlosado,
                pctAprovacaoQtd: p.pctAprovacaoQtd,
                pctAprovacaoVal: p.pctAprovacaoVal,
                pctParticipacaoVal: resumo.valAprovado > 0 ? round2((p.valAprovado / resumo.valAprovado) * 100) : 0,
                porCompetencia: p.porCompetencia,
                serieMensal: s,
                variacaoUltimoMes: computeVariacaoUltimoMes(s)
            };
        }).sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));

        finalizePct(resumoFinal);

        return {
            target: {
                type: targetType,
                code: targetCodeRaw,
                title: targetTitle,
                subtitle: targetSubtitle,
                meta: targetMeta
            },
            isFallback: false,
            competencias,
            resumo: {
                totalUnidadesComProducao,
                totalUnidadesSemFiltro,
                totalUnidadesBase: Math.max(baseUnitsSet.size, totalUnidadesSemFiltro),
                totalCompetencias: competencias.length,
                ...resumoFinal,
                variacaoGeral: computeVariacaoUltimoMes(serieMensalFinal)
            },
            serieMensal: serieMensalFinal,
            unidades,
            unidadesSemFiltroLocal,
            cbosUnidade,
            procedimentosUnidade,
            matrizMensal: {
                competencias,
                totaisPorCompetencia: totaisMatrizFinal,
                alertasZeradosCount
            }
        };
    }

    function normalizeCnesCode(cnes) {
        const digits = String(cnes || '').replace(/\D/g, '');
        return digits ? digits.padStart(7, '0') : '';
    }

    function isProfissionalAtivoCnes(prof) {
        if (!prof || typeof prof !== 'object') return false;
        const sit = normalizeText(prof.situacao || '');
        if (sit.includes('DESLIG') || sit.includes('INATIV') || sit.includes('BAIXAD')) return false;
        return true;
    }

    function defaultIsUnidadeMantida(est) {
        if (!est) return false;
        if (root && root.CnesModule && typeof root.CnesModule.isUnidadeMantidaMunicipal === 'function') {
            try {
                return Boolean(root.CnesModule.isUnidadeMantidaMunicipal(est));
            } catch (_e) {}
        }
        const rz = normalizeText(est.razaoSocial || '');
        return rz.includes('PREFEITURA') || rz.includes('PRFEITURA') || rz.includes('PREEFEITURA') ||
            rz.includes('MUNICIPIO DE') || rz.includes('FUNDO MUNICIPAL DE SAUDE');
    }

    function dedupeProfissionaisCnes(list) {
        const seen = new Map();
        (list || []).forEach(p => {
            const cns = String(p.cns || p.cnsMaster || '').replace(/\D/g, '');
            const cbo = normalizeCboCode(p.cbo || '');
            const nome = String(p.nome || '').trim();
            const key = `${cns || normalizeText(nome)}::${cbo}`;
            const existing = seen.get(key);
            if (!existing) {
                seen.set(key, {
                    nome: nome || 'Profissional sem nome',
                    cns,
                    cbo,
                    chAmb: Number(p.chAmb || 0),
                    chHosp: Number(p.chHosp || 0),
                    chTotal: Number(p.chTotal || (Number(p.chAmb || 0) + Number(p.chHosp || 0) + Number(p.chOutros || 0))),
                    tipoVinculo: String(p.tipoVinculo || p.vinculacao || '').trim(),
                    portaria134: String(p.portaria134 || '').trim()
                });
            } else {
                existing.chAmb += Number(p.chAmb || 0);
                existing.chHosp += Number(p.chHosp || 0);
                existing.chTotal += Number(p.chTotal || 0);
            }
        });
        return Array.from(seen.values()).sort((a, b) => (b.chAmb - a.chAmb) || a.nome.localeCompare(b.nome));
    }

    /**
     * Cruzamento SIA/SUS × CNES Oficial para auditoria de ociosidade, conformidade e produtividade.
     */
    function crossWithCnes(queryResult, cnesData, options = {}) {
        const escopo = options.escopo === 'todas' ? 'todas' : 'mantidos';
        const isMantidaFn = typeof options.isUnidadeMantida === 'function' ? options.isUnidadeMantida : defaultIsUnidadeMantida;

        const estabs = Array.isArray(cnesData)
            ? cnesData
            : (cnesData && Array.isArray(cnesData.estabelecimentos) ? cnesData.estabelecimentos : []);
        const competenciaCnes = (cnesData && !Array.isArray(cnesData))
            ? String(cnesData.competencia || cnesData.competenciaPadrao || '')
            : '';

        if (!queryResult || !queryResult.target || estabs.length === 0) {
            return {
                disponivel: false,
                escopo,
                competenciaCnes,
                resumo: {
                    totalConformes: 0,
                    totalOciosas: 0,
                    totalSemVinculo: 0,
                    totalProfissionaisCnes: 0,
                    chAmbTotalCnes: 0,
                    competenciaCnes,
                    escopo
                },
                conformes: [],
                ociosasSemProducao: [],
                semVinculoCnes: [],
                porCnes: {},
                cbosConformes: [],
                cbosOciososSemProducao: [],
                cbosSemVinculoCnes: []
            };
        }

        const targetType = queryResult.target.type;
        const targetCode = String(queryResult.target.code || '').trim();

        // Caso especial: Raio-X 360° da Unidade -> cruzar CBOs lotados no CNES da unidade vs CBOs com produção no SIA
        if (targetType === 'unidade') {
            const targetCnes = normalizeCnesCode((queryResult.target.meta && queryResult.target.meta.cnes) || targetCode);
            const est = estabs.find(e => {
                if (normalizeCnesCode(e.cnes) === targetCnes) return true;
                if (Array.isArray(e.aliases)) return e.aliases.some(a => normalizeCnesCode(a) === targetCnes);
                return false;
            });

            const cnesByCbo = new Map();
            if (est && Array.isArray(est.profissionais)) {
                est.profissionais.forEach(p => {
                    if (!isProfissionalAtivoCnes(p)) return;
                    const cbo = normalizeCboCode(p.cbo);
                    if (!cbo) return;
                    if (!cnesByCbo.has(cbo)) cnesByCbo.set(cbo, []);
                    cnesByCbo.get(cbo).push(p);
                });
            }

            const siaByCbo = new Map();
            (queryResult.cbosUnidade || []).forEach(c => {
                siaByCbo.set(normalizeCboCode(c.code), c);
            });

            const cbosConformes = [];
            const cbosOciososSemProducao = [];
            const cbosSemVinculoCnes = [];
            let totalProfs = 0;
            let totalChAmb = 0;

            cnesByCbo.forEach((rawProfs, cbo) => {
                const profs = dedupeProfissionaisCnes(rawProfs);
                const chAmbTotal = profs.reduce((s, p) => s + p.chAmb, 0);
                const chTotal = profs.reduce((s, p) => s + p.chTotal, 0);
                totalProfs += profs.length;
                totalChAmb += chAmbTotal;

                const sia = siaByCbo.get(cbo);
                if (sia && (sia.qtdAprovada > 0 || sia.valAprovado > 0 || sia.qtdApresentada > 0)) {
                    cbosConformes.push({
                        cbo,
                        descricao: sia.label || resolveCboDesc(cbo),
                        status: 'CONFORME',
                        qtdProfissionais: profs.length,
                        chAmbTotal,
                        chTotal,
                        qtdAprovada: sia.qtdAprovada,
                        valAprovado: sia.valAprovado,
                        valGlosado: sia.valGlosado,
                        qtdPorProfissional: profs.length > 0 ? round2(sia.qtdAprovada / profs.length) : 0,
                        valPorProfissional: profs.length > 0 ? round2(sia.valAprovado / profs.length) : 0,
                        profissionais: profs
                    });
                } else {
                    cbosOciososSemProducao.push({
                        cbo,
                        descricao: resolveCboDesc(cbo),
                        status: 'OCIOSO_SEM_PRODUCAO',
                        qtdProfissionais: profs.length,
                        chAmbTotal,
                        chTotal,
                        qtdAprovada: 0,
                        valAprovado: 0,
                        valGlosado: 0,
                        profissionais: profs
                    });
                }
            });

            siaByCbo.forEach((sia, cbo) => {
                if (!cnesByCbo.has(cbo)) {
                    cbosSemVinculoCnes.push({
                        cbo,
                        descricao: sia.label || resolveCboDesc(cbo),
                        status: 'SEM_VINCULO_CNES',
                        qtdProfissionais: 0,
                        chAmbTotal: 0,
                        chTotal: 0,
                        qtdAprovada: sia.qtdAprovada,
                        valAprovado: sia.valAprovado,
                        valGlosado: sia.valGlosado,
                        profissionais: []
                    });
                }
            });

            cbosConformes.sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));
            cbosOciososSemProducao.sort((a, b) => (b.qtdProfissionais - a.qtdProfissionais) || (b.chAmbTotal - a.chAmbTotal));
            cbosSemVinculoCnes.sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));

            return {
                disponivel: Boolean(est),
                escopo,
                competenciaCnes,
                resumo: {
                    totalConformes: cbosConformes.length,
                    totalOciosas: cbosOciososSemProducao.length,
                    totalSemVinculo: cbosSemVinculoCnes.length,
                    totalProfissionaisCnes: totalProfs,
                    chAmbTotalCnes: totalChAmb,
                    competenciaCnes,
                    escopo
                },
                conformes: [],
                ociosasSemProducao: [],
                semVinculoCnes: [],
                porCnes: {},
                cbosConformes,
                cbosOciososSemProducao,
                cbosSemVinculoCnes
            };
        }

        // Cruzamento para CBO ou Família CBO (ou Procedimento/Subgrupo usando os CBOs executores)
        const cboMatcher = (cboRaw) => {
            const c = normalizeCboCode(cboRaw);
            if (!c) return false;
            if (targetType === 'cbo') return c === normalizeCboCode(targetCode);
            if (targetType === 'cbo_familia') return c.startsWith(normalizeCboCode(targetCode));
            return false;
        };

        if (targetType !== 'cbo' && targetType !== 'cbo_familia') {
            return {
                disponivel: false,
                escopo,
                competenciaCnes,
                resumo: {
                    totalConformes: 0, totalOciosas: 0, totalSemVinculo: 0,
                    totalProfissionaisCnes: 0, chAmbTotalCnes: 0, competenciaCnes, escopo
                },
                conformes: [],
                ociosasSemProducao: [],
                semVinculoCnes: [],
                porCnes: {},
                cbosConformes: [],
                cbosOciososSemProducao: [],
                cbosSemVinculoCnes: []
            };
        }

        // 1. Usar sempre unidadesSemFiltroLocal (quando presente) para que filtros de texto/zerados
        // nunca transformem unidades que produziram em falsos alertas de ociosidade no CNES.
        const siaUnitsSource = Array.isArray(queryResult.unidadesSemFiltroLocal)
            ? queryResult.unidadesSemFiltroLocal
            : (queryResult.unidades || []);
        const siaUnitByCnes = new Map();
        siaUnitsSource.forEach(u => {
            const cnes = normalizeCnesCode(u.cnes || u.uId);
            if (cnes) siaUnitByCnes.set(cnes, u);
        });

        // 2. Mapear TODOS os estabelecimentos CNES (para verificar mantida em semVinculoCnes)
        // e os estabelecimentos com profissionais ativos no CBO (incluindo aliases históricos).
        const estByCnes = new Map();
        const cnesMatchByCnes = new Map();
        estabs.forEach(est => {
            if (!est) return;
            const cnes = normalizeCnesCode(est.cnes);
            if (!cnes) return;
            estByCnes.set(cnes, est);
            if (Array.isArray(est.aliases)) {
                est.aliases.forEach(a => {
                    const aliasCnes = normalizeCnesCode(a);
                    if (aliasCnes && !estByCnes.has(aliasCnes)) estByCnes.set(aliasCnes, est);
                });
            }

            const rawProfs = Array.isArray(est.profissionais)
                ? est.profissionais.filter(p => isProfissionalAtivoCnes(p) && cboMatcher(p.cbo))
                : [];
            if (rawProfs.length === 0) return;

            const profs = dedupeProfissionaisCnes(rawProfs);
            const chAmbTotal = profs.reduce((s, p) => s + p.chAmb, 0);
            const chTotal = profs.reduce((s, p) => s + p.chTotal, 0);
            const mantida = isMantidaFn(est);

            const entry = {
                cnes,
                nome: String(est.nomeFantasia || est.nome || est.razaoSocial || `CNES ${cnes}`).trim(),
                razaoSocial: String(est.razaoSocial || '').trim(),
                tipoUnidade: String(est.tipoUnidade || '').trim(),
                mantida,
                qtdProfissionais: profs.length,
                chAmbTotal,
                chTotal,
                profissionais: profs
            };
            cnesMatchByCnes.set(cnes, entry);
            if (Array.isArray(est.aliases)) {
                est.aliases.forEach(a => {
                    const aliasCnes = normalizeCnesCode(a);
                    if (aliasCnes && !cnesMatchByCnes.has(aliasCnes)) {
                        cnesMatchByCnes.set(aliasCnes, entry);
                    }
                });
            }
        });

        // 3. Classificar Conformes (agrupando CNES canônico + aliases para evitar dupla contagem),
        // Ociosas sem Produção e Sem Vínculo CNES.
        const conformesByCanonical = new Map();
        const ociosasSemProducao = [];
        const semVinculoCnes = [];
        const porCnes = {};
        const matchedCanonicalCnes = new Set();

        siaUnitByCnes.forEach((siaU, cnes) => {
            const cnesEntry = cnesMatchByCnes.get(cnes);
            if (cnesEntry) {
                const canonCnes = cnesEntry.cnes;
                matchedCanonicalCnes.add(canonCnes);
                let item = conformesByCanonical.get(canonCnes);
                if (!item) {
                    item = {
                        uId: siaU.uId,
                        cnes: canonCnes,
                        aliasesSia: [],
                        nome: cnesEntry.nome || siaU.nome,
                        status: 'CONFORME',
                        mantida: cnesEntry.mantida,
                        qtdProfissionais: cnesEntry.qtdProfissionais,
                        chAmbTotal: cnesEntry.chAmbTotal,
                        chTotal: cnesEntry.chTotal,
                        qtdApresentada: 0,
                        qtdAprovada: 0,
                        qtdGlosada: 0,
                        valApresentado: 0,
                        valAprovado: 0,
                        valGlosado: 0,
                        qtdPorProfissional: 0,
                        valPorProfissional: 0,
                        profissionais: cnesEntry.profissionais
                    };
                    conformesByCanonical.set(canonCnes, item);
                }
                if (cnes !== canonCnes && !item.aliasesSia.includes(cnes)) {
                    item.aliasesSia.push(cnes);
                }
                item.qtdApresentada += Number(siaU.qtdApresentada || 0);
                item.qtdAprovada += Number(siaU.qtdAprovada || 0);
                item.qtdGlosada += Number(siaU.qtdGlosada || 0);
                item.valApresentado = round2(item.valApresentado + Number(siaU.valApresentado || 0));
                item.valAprovado = round2(item.valAprovado + Number(siaU.valAprovado || 0));
                item.valGlosado = round2(item.valGlosado + Number(siaU.valGlosado || 0));
                item.qtdPorProfissional = cnesEntry.qtdProfissionais > 0 ? round2(item.qtdAprovada / cnesEntry.qtdProfissionais) : 0;
                item.valPorProfissional = cnesEntry.qtdProfissionais > 0 ? round2(item.valAprovado / cnesEntry.qtdProfissionais) : 0;

                porCnes[canonCnes] = item;
                porCnes[cnes] = item;
            } else {
                const estObj = estByCnes.get(cnes) || null;
                const item = {
                    uId: siaU.uId,
                    cnes,
                    aliasesSia: [],
                    nome: siaU.nome,
                    status: 'SEM_VINCULO_CNES',
                    mantida: estObj ? isMantidaFn(estObj) : false,
                    qtdProfissionais: 0,
                    chAmbTotal: 0,
                    chTotal: 0,
                    qtdApresentada: siaU.qtdApresentada,
                    qtdAprovada: siaU.qtdAprovada,
                    qtdGlosada: siaU.qtdGlosada,
                    valApresentado: siaU.valApresentado,
                    valAprovado: siaU.valAprovado,
                    valGlosado: siaU.valGlosado,
                    qtdPorProfissional: 0,
                    valPorProfissional: 0,
                    profissionais: []
                };
                semVinculoCnes.push(item);
                porCnes[cnes] = item;
            }
        });

        const conformes = Array.from(conformesByCanonical.values());

        const seenOciosas = new Set();
        cnesMatchByCnes.forEach((cnesEntry) => {
            if (matchedCanonicalCnes.has(cnesEntry.cnes) || seenOciosas.has(cnesEntry.cnes)) return;
            if (escopo === 'mantidos' && !cnesEntry.mantida) return;
            seenOciosas.add(cnesEntry.cnes);
            const item = {
                uId: 'u_' + cnesEntry.cnes,
                cnes: cnesEntry.cnes,
                nome: cnesEntry.nome,
                tipoUnidade: cnesEntry.tipoUnidade,
                status: 'OCIOSO_SEM_PRODUCAO',
                mantida: cnesEntry.mantida,
                qtdProfissionais: cnesEntry.qtdProfissionais,
                chAmbTotal: cnesEntry.chAmbTotal,
                chTotal: cnesEntry.chTotal,
                qtdApresentada: 0,
                qtdAprovada: 0,
                qtdGlosada: 0,
                valApresentado: 0,
                valAprovado: 0,
                valGlosado: 0,
                qtdPorProfissional: 0,
                valPorProfissional: 0,
                profissionais: cnesEntry.profissionais
            };
            ociosasSemProducao.push(item);
            porCnes[cnesEntry.cnes] = item;
        });

        conformes.sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));
        ociosasSemProducao.sort((a, b) => (b.qtdProfissionais - a.qtdProfissionais) || (b.chAmbTotal - a.chAmbTotal) || a.nome.localeCompare(b.nome));
        semVinculoCnes.sort((a, b) => (b.valAprovado - a.valAprovado) || (b.qtdAprovada - a.qtdAprovada));

        const allCnesMatched = [...conformes, ...ociosasSemProducao];
        const totalProfissionaisCnes = allCnesMatched.reduce((s, u) => s + u.qtdProfissionais, 0);
        const chAmbTotalCnes = allCnesMatched.reduce((s, u) => s + u.chAmbTotal, 0);

        return {
            disponivel: true,
            escopo,
            competenciaCnes,
            resumo: {
                totalConformes: conformes.length,
                totalOciosas: ociosasSemProducao.length,
                totalSemVinculo: semVinculoCnes.length,
                totalProfissionaisCnes,
                chAmbTotalCnes,
                competenciaCnes,
                escopo
            },
            conformes,
            ociosasSemProducao,
            semVinculoCnes,
            porCnes,
            cbosConformes: [],
            cbosOciososSemProducao: [],
            cbosSemVinculoCnes: []
        };
    }

    const api = {
        round2,
        normalizeText,
        normalizeProcCode,
        normalizeCnesCode,
        formatProcCode,
        parseCompetenciaSortValue,
        buildSearchIndex,
        searchIndex,
        queryEntity,
        crossWithCnes
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.ExploradorEngine = api;
    }
})(typeof window !== 'undefined' ? window : globalThis);
