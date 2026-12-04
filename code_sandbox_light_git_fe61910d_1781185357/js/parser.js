const VALID_BR_UFS = new Set([
    'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA',
    'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN',
    'RO', 'RR', 'RS', 'SC', 'SP', 'SE', 'TO'
]);

function normalizeMunicipioKey(str) {
    return String(str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/\s+/g, ' ')
        .trim();
}

function stripSiaOrganPrefix(str) {
    return String(str || '')
        .replace(/^(SMS|FMS|PM|PREF\.?\s*MUN\.?|PREFEITURA\s+MUNICIPAL\s+DE|SEC\.?\s*MUN\.?\s*SAUDE\s*(DE)?)\s*[-:–]?\s*/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function resolveCanonicalMunicipio(rawName, rawUf, unidades = []) {
    let ufClean = String(rawUf || '').trim().toUpperCase();
    let nameWork = String(rawName || '').trim();

    if (ufClean && !VALID_BR_UFS.has(ufClean)) {
        // Ex.: "SMS-SAO JO" capturou "JO" como UF falsa -> reincorporar ao nome
        nameWork = (nameWork + ' ' + ufClean).trim();
        ufClean = 'MA';
    }
    if (!ufClean) ufClean = 'MA';

    const cleanShort = stripSiaOrganPrefix(nameWork);
    const keyShort = normalizeMunicipioKey(cleanShort);
    const keyFull = normalizeMunicipioKey(nameWork);

    const catalogoUf = (typeof window !== 'undefined' && window.MUNICIPIOS_BR && Array.isArray(window.MUNICIPIOS_BR[ufClean]))
        ? window.MUNICIPIOS_BR[ufClean]
        : [];

    if (catalogoUf.length === 0 || !keyShort) {
        return {
            municipio: cleanShort || nameWork,
            uf: ufClean,
            ambiguous: false,
            candidates: []
        };
    }

    // 1. Correspondência exata (sem acento / case-insensitive)
    const exact = catalogoUf.find(m => {
        const k = normalizeMunicipioKey(m);
        return k === keyShort || k === keyFull;
    });
    if (exact) {
        return { municipio: exact, uf: ufClean, ambiguous: false, candidates: [exact] };
    }

    // 2. Correspondência por prefixo (ex.: "BERNAR" -> "Bernardo do Mearim", "TRIZID" -> "Trizidela do Vale")
    const prefixMatches = catalogoUf.filter(m => {
        const k = normalizeMunicipioKey(m);
        // Também considerar abreviações comuns como "SAO JO" batendo com "SAO JOSE..." ou "SAO JOAO..."
        if (k.startsWith(keyShort)) return true;
        if (keyShort.length >= 5) {
            const wordsShort = keyShort.split(' ');
            const wordsCat = k.split(' ');
            if (wordsShort.length >= 2 && wordsCat.length >= wordsShort.length) {
                return wordsShort.every((w, idx) => wordsCat[idx].startsWith(w));
            }
        }
        return false;
    });

    if (prefixMatches.length === 1) {
        return {
            municipio: prefixMatches[0],
            uf: ufClean,
            ambiguous: false,
            candidates: prefixMatches
        };
    }

    // 3. Desambiguação usando nomes das unidades CNES presentes no arquivo
    const pool = prefixMatches.length > 1 ? prefixMatches : catalogoUf;
    if (Array.isArray(unidades) && unidades.length > 0 && pool.length > 1) {
        const unitText = normalizeMunicipioKey(unidades.map(u => u && u.nome ? u.nome : '').join(' | '));
        const unitMatched = pool.filter(m => {
            const km = normalizeMunicipioKey(m);
            if (unitText.includes(km)) return true;
            // Verificar ao menos prefixo longo da 1a ou 2a palavra significativa
            const sig = km.split(' ').filter(w => w.length >= 5 && !['MUNICIPIO', 'SANTO', 'SANTA', 'MARANHAO'].includes(w));
            return sig.length > 0 && sig.every(w => unitText.includes(w.slice(0, Math.min(w.length, 8))));
        });
        if (unitMatched.length === 1) {
            return {
                municipio: unitMatched[0],
                uf: ufClean,
                ambiguous: false,
                candidates: unitMatched
            };
        }
    }

    return {
        municipio: cleanShort || nameWork,
        uf: ufClean,
        ambiguous: prefixMatches.length !== 1 && ( /^SMS[-\s]/i.test(nameWork) || keyShort.length <= 10 || prefixMatches.length > 1 ),
        candidates: prefixMatches.length > 0 ? prefixMatches : catalogoUf
    };
}

function cleanUnitName(str) {
    if (!str) return '';
    return str.replace(/&l[0-9a-zA-Z.]+/gi, '')
              .replace(/\(s[0-9a-zA-Z.]+/gi, '')
              .replace(/\([0-9]+[a-zA-Z]/gi, '')
              .replace(/[^A-Za-z0-9ÁÉÍÓÚÂÊÔÃÕÇáéíóúâêôãõç\s\-\/\.,\(\)]/g, '')
              .replace(/\s{2,}/g, ' ')
              .replace(/^[-\s]+|[-\s]+$/g, '')
              .trim();
}

function roundMoeda(val) {
    return Math.round((Number(val || 0) + Number.EPSILON) * 100) / 100;
}

function isSigtapProcCode(code) {
    const trimmed = String(code || '').trim();
    return /^\d{9}-?\d$/.test(trimmed);
}

function isCboCode(code) {
    const trimmed = String(code || '').trim();
    return /^[a-zA-Z0-9]{6}$/.test(trimmed);
}

function extractProcAndCbo(tokens) {
    const rest = tokens.slice(1);
    const procRelIdx = rest.findIndex(t => isSigtapProcCode(t));
    if (procRelIdx !== -1) {
        const proc = rest[procRelIdx];
        const afterProc = rest.slice(procRelIdx + 1);
        const cboCode = afterProc.find(t => isCboCode(t)) || '';
        return { proc, cboCode };
    }
    const cboFallback = [...rest].reverse().find(t => isCboCode(t)) || '';
    return { proc: '', cboCode: cboFallback };
}

function lookupSigtapInfo(procCode) {
    const cleanCode = String(procCode || '').replace(/\D/g, '');
    if (cleanCode.length !== 10) return null;
    return (typeof window !== 'undefined' && window.getSigtapProcedimento && window.getSigtapProcedimento(cleanCode))
        || (typeof window !== 'undefined' && window.SIGTAP_TABELA && window.SIGTAP_TABELA[cleanCode])
        || null;
}

function lookupSigtapDesc(procCode) {
    const cleanCode = String(procCode || '').replace(/\D/g, '');
    const sigtapItem = lookupSigtapInfo(procCode);
    return (sigtapItem && sigtapItem.nome)
        || (typeof window !== 'undefined' && window.SIGTAP && window.SIGTAP[cleanCode])
        || ('Procedimento ' + procCode);
}

function lookupCboDesc(cboCode) {
    return (typeof window !== 'undefined' && window.CBO_DICTIONARY && window.CBO_DICTIONARY[cboCode])
        || ('Profissão CBO ' + cboCode);
}

function accumulateProcAndCbo(procMap, cboMap, linha) {
    const proc = isSigtapProcCode(linha.proc) ? String(linha.proc).trim() : '';
    const cboCode = isCboCode(linha.cbo) ? String(linha.cbo).trim() : '';
    const qtApvd = Number(linha.qtdAprovada || 0);
    const vlApvd = Number(linha.valAprovado || 0);
    const unitId = linha.uId;

    if (proc) {
        if (!procMap[proc]) {
            const sigtapItem = lookupSigtapInfo(proc);
            const desc = lookupSigtapDesc(proc);
            const valTabela = sigtapItem ? (sigtapItem.vl_sa || 0) : 0;
            const financ = sigtapItem ? (sigtapItem.financiamento || '') : '';
            const complx = sigtapItem ? (sigtapItem.complexidade || '') : '';

            procMap[proc] = {
                codigo: proc,
                descricao: desc,
                valTabela: valTabela,
                financiamento: financ,
                complexidade: complx,
                qtdAprovada: 0,
                valAprovado: 0,
                valUnitario: valTabela,
                valEsperadoTabela: 0,
                cbos: {},
                valoresPorUnidade: {}
            };
        }
        procMap[proc].qtdAprovada += qtApvd;
        procMap[proc].valAprovado = roundMoeda(procMap[proc].valAprovado + vlApvd);
        if (procMap[proc].valTabela > 0) {
            procMap[proc].valEsperadoTabela = roundMoeda(procMap[proc].qtdAprovada * procMap[proc].valTabela);
            procMap[proc].valUnitario = procMap[proc].valTabela;
        } else if (procMap[proc].valUnitario === undefined || procMap[proc].valUnitario === null) {
            procMap[proc].valUnitario = (procMap[proc].valAprovado > 0 && procMap[proc].qtdAprovada > 0) ? roundMoeda(procMap[proc].valAprovado / procMap[proc].qtdAprovada) : 0;
        }
        if (unitId) {
            if (!procMap[proc].valoresPorUnidade[unitId]) {
                procMap[proc].valoresPorUnidade[unitId] = { valAprovado: 0, qtdAprovada: 0 };
            }
            procMap[proc].valoresPorUnidade[unitId].valAprovado = roundMoeda(procMap[proc].valoresPorUnidade[unitId].valAprovado + vlApvd);
            procMap[proc].valoresPorUnidade[unitId].qtdAprovada += qtApvd;
        }
        if (cboCode) {
            if (!procMap[proc].cbos[cboCode]) {
                procMap[proc].cbos[cboCode] = {
                    codigo: cboCode,
                    descricao: lookupCboDesc(cboCode),
                    qtdAprovada: 0,
                    valAprovado: 0
                };
            }
            procMap[proc].cbos[cboCode].qtdAprovada += qtApvd;
            procMap[proc].cbos[cboCode].valAprovado += vlApvd;
        }
    }

    if (cboCode) {
        if (!cboMap[cboCode]) {
            cboMap[cboCode] = {
                codigo: cboCode,
                descricao: lookupCboDesc(cboCode),
                qtdAprovada: 0,
                valAprovado: 0,
                procedimentos: {},
                valoresPorUnidade: {}
            };
        }
        cboMap[cboCode].qtdAprovada += qtApvd;
        cboMap[cboCode].valAprovado += vlApvd;

        if (unitId) {
            if (!cboMap[cboCode].valoresPorUnidade[unitId]) {
                cboMap[cboCode].valoresPorUnidade[unitId] = { valAprovado: 0, qtdAprovada: 0 };
            }
            cboMap[cboCode].valoresPorUnidade[unitId].valAprovado += vlApvd;
            cboMap[cboCode].valoresPorUnidade[unitId].qtdAprovada += qtApvd;
        }

        if (proc) {
            if (!cboMap[cboCode].procedimentos[proc]) {
                cboMap[cboCode].procedimentos[proc] = {
                    codigo: proc,
                    descricao: lookupSigtapDesc(proc),
                    qtdAprovada: 0,
                    valAprovado: 0
                };
            }
            cboMap[cboCode].procedimentos[proc].qtdAprovada += qtApvd;
            cboMap[cboCode].procedimentos[proc].valAprovado += vlApvd;
        }
    }
}

function finalizeProcAndCboMaps(procMap, cboMap) {
    const procedimentos = Object.values(procMap).map(p => {
        const sigtapItem = lookupSigtapInfo(p.codigo);
        const vlSa = (sigtapItem && sigtapItem.vl_sa !== undefined) ? Number(sigtapItem.vl_sa) : (p.valTabela !== undefined ? Number(p.valTabela) : 0);
        p.valTabela = vlSa;
        p.valUnitario = (vlSa > 0 || sigtapItem) ? vlSa : (p.qtdAprovada > 0 ? roundMoeda(p.valAprovado / p.qtdAprovada) : 0);
        p.cbos = Object.values(p.cbos || {}).sort((a, b) => b.valAprovado - a.valAprovado);
        return p;
    }).sort((a, b) => b.valAprovado - a.valAprovado);

    const cbos = Object.values(cboMap).map(c => {
        c.procedimentos = Object.values(c.procedimentos || {}).sort((a, b) => b.valAprovado - a.valAprovado);
        return c;
    }).sort((a, b) => b.valAprovado - a.valAprovado);

    return { procedimentos, cbos };
}

const Parser = {

    /**
     * Processa conteúdo TXT/CSV da Síntese SIA/SUS
     * Detecta o formato automaticamente e extrai os dados
     */
    parseTXT(content) {
        const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        
        // Tentar CSV primeiro se as primeiras linhas contiverem ponto-e-vírgula (separador comum no Brasil)
        if (this.isCSVFormat(lines)) {
            try {
                const csvResult = this.parseCSV(content);
                if (csvResult && csvResult.unidades && csvResult.unidades.length > 0) {
                    return csvResult;
                }
            } catch(e) {
                // Falhou no CSV, tenta fixed width abaixo
            }
        }
        
        return this.parseFixedWidth(lines);
    },

    isCSVFormat(lines) {
        // Checar apenas as primeiras linhas para ver se é delimitado por ponto e vírgula
        // Não usar vírgula solta pois confunde com as casas decimais brasileiras!
        const sample = lines.slice(0, 5).join('');
        return sample.includes(';');
    },

    /**
     * Parse CSV (separado por ; ou ,)
     * Formato típico do DATASUS
     */
    parseCSV(content) {
        const sep = content.includes(';') ? ';' : ',';
        const lines = content.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        
        if (lines.length < 2) return null;

        const headers = lines[0].split(sep).map(h => h.replace(/['"]/g, '').trim().toLowerCase());
        const rows = [];
        
        for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(sep).map(c => c.replace(/['"]/g, '').trim());
            if (cols.length < 3) continue;
            
            const row = {};
            headers.forEach((h, idx) => {
                row[h] = cols[idx] || '';
            });
            rows.push(row);
        }

        return this.normalizeRows(rows, headers);
    },

    /**
     * Parse largura fixa (formato legado DATASUS / Relatório de Síntese)
     */
    parseFixedWidth(lines) {
        const data = {
            municipio: '',
            uf: '',
            sistema: 'SIA/SUS',
            competencia: '',
            ano: '',
            unidades: [],
            faturamentoMensal: [],
            resumo: {
                qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0,
                valApresentado: 0, valAprovado: 0, valGlosado: 0,
                pctAprovacaoQtd: 0, pctGlosaQtd: 0, totalUnidades: 0
            },
            procedimentos: [],
            cbos: [],
            linhas: []
        };

        let currentUnidade = null;
        let procMap = {};
        let cboMap = {};
        let mesMap = {};

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];

            // Detectar Municipio e UF
            if (line.includes('SISTEMA DE INFORMACOES AMBULATORIAIS')) {
                const parts = line.split('SISTEMA DE INFORMACOES AMBULATORIAIS');
                if (parts.length > 0) {
                    const munUF = parts[0].trim();
                    const ufMatch = munUF.match(/^(.*?)\s+([A-Z]{2})$/i);
                    if (ufMatch && VALID_BR_UFS.has(ufMatch[2].toUpperCase())) {
                        data.municipio = ufMatch[1].trim();
                        data.uf = ufMatch[2].toUpperCase();
                    } else {
                        data.municipio = munUF;
                        data.uf = 'MA'; // Padrão
                    }
                }
            }

            // Detectar Competência
            // Ex: 03/06/2026             SINTESE DA PRODUCAO - JAN/2026                 12:23:42
            if (line.includes('SINTESE DA PRODUCAO')) {
                const match = line.match(/-\s*([A-Z]{3}\/\d{4})/i);
                if (match && !data.competencia) {
                    data.competencia = match[1];
                    data.ano = match[1].split('/')[1];
                }
            }

            if (line.includes('UNIDADE  :')) {
                const parts = line.split('-');
                if (parts.length >= 2) {
                    const cnesStr = line.substring(line.indexOf(':')+1, line.indexOf('-')).trim();
                    const nomeStr = cleanUnitName(parts.slice(1).join('-').trim());

                    if (!currentUnidade || currentUnidade.cnes !== cnesStr) {
                        currentUnidade = {
                            id: 'u_' + cnesStr,
                            cnes: cnesStr,
                            nome: nomeStr,
                            tipo: 'Unidade',
                            qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0,
                            valApresentado: 0, valAprovado: 0, valGlosado: 0,
                            pctAprovacaoQtd: 0, pctAprovacaoVal: 0, pctDoTotal: 0, rank: 0
                        };
                        data.unidades.push(currentUnidade);
                    }
                }
            }

            // Detectar linha de procedimento
            // Ex: 01/2026 001 01 010103002-9 251605       1       0,00       1       0,00 APROVADO TOTALMENTE
            // Ex: 01/2026 080 01 021106010-0 225125       1       3,37       0       0,00 PROCED.JA INFORMADO EM BPA-C
            if (line.match(/^\d{2}\/\d{4}\s+\d{3}/)) {
                // Como algumas colunas (ex: CBO) podem vir vazias, usamos match para pegar os últimos 4 números antes do texto
                // A regex procura 4 grupos de números (qtd apres, val apres, qtd aprov, val aprov) seguidos por qualquer texto que comece com letra (SITUAÇÃO/GLOSA)
                const numMatch = line.match(/([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([A-Za-zÀ-ÿ].*)$/);
                
                if (numMatch && currentUnidade) {
                    const textBeforeNumbers = line.substring(0, numMatch.index).trim();
                    const tokens = textBeforeNumbers.split(/\s+/);
                    const cmp = tokens[0] || 'Desconhecida';
                    const { proc, cboCode } = extractProcAndCbo(tokens);
                    
                    const qtPrz = parseFloat(numMatch[1].replace(/\./g, '').replace(',', '.'));
                    const vlPrz = parseFloat(numMatch[2].replace(/\./g, '').replace(',', '.'));
                    const qtApvd = parseFloat(numMatch[3].replace(/\./g, '').replace(',', '.'));
                    const vlApvd = parseFloat(numMatch[4].replace(/\./g, '').replace(',', '.'));

                    const qtGlos = qtPrz - qtApvd;
                    const vlGlos = roundMoeda(vlPrz - vlApvd);
                    const situacao = String(numMatch[5] || '').trim().replace(/\s+/g, ' ');
                    const motivoGlosa = (qtGlos > 0 || vlGlos > 0) ? situacao : '';

                    // Acumular na Unidade (com arredondamento fidedigno a 2 decimais)
                    currentUnidade.qtdApresentada += qtPrz;
                    currentUnidade.qtdAprovada += qtApvd;
                    currentUnidade.qtdGlosada += qtGlos;
                    currentUnidade.valApresentado = roundMoeda(currentUnidade.valApresentado + vlPrz);
                    currentUnidade.valAprovado = roundMoeda(currentUnidade.valAprovado + vlApvd);
                    currentUnidade.valGlosado = roundMoeda(currentUnidade.valGlosado + vlGlos);

                    // Acumular no Resumo Geral
                    data.resumo.qtdApresentada += qtPrz;
                    data.resumo.qtdAprovada += qtApvd;
                    data.resumo.qtdGlosada += qtGlos;
                    data.resumo.valApresentado = roundMoeda(data.resumo.valApresentado + vlPrz);
                    data.resumo.valAprovado = roundMoeda(data.resumo.valAprovado + vlApvd);
                    data.resumo.valGlosado = roundMoeda(data.resumo.valGlosado + vlGlos);

                    // Salvar Linha Fato
                    const linhaFato = {
                        uId: currentUnidade.id,
                        uCnes: currentUnidade.cnes,
                        uNome: currentUnidade.nome,
                        proc: proc,
                        cbo: cboCode,
                        mes: cmp.split('/')[0],
                        cmp: cmp,
                        qtdApresentada: qtPrz,
                        qtdAprovada: qtApvd,
                        qtdGlosada: qtGlos,
                        valApresentado: vlPrz,
                        valAprovado: vlApvd,
                        valGlosado: vlGlos,
                        situacao: situacao,
                        motivoGlosa: motivoGlosa
                    };
                    data.linhas.push(linhaFato);

                    // Acumular no Mês
                    if (!mesMap[cmp]) {
                        mesMap[cmp] = {
                            mes: cmp.split('/')[0], nomeMes: cmp, competencia: cmp,
                            qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0,
                            valApresentado: 0, valAprovado: 0, valGlosado: 0, pctAprovado: 0,
                            valoresPorUnidade: {}
                        };
                    }
                    mesMap[cmp].qtdApresentada += qtPrz;
                    mesMap[cmp].qtdAprovada += qtApvd;
                    mesMap[cmp].qtdGlosada += qtGlos;
                    mesMap[cmp].valApresentado = roundMoeda(mesMap[cmp].valApresentado + vlPrz);
                    mesMap[cmp].valAprovado = roundMoeda(mesMap[cmp].valAprovado + vlApvd);
                    mesMap[cmp].valGlosado = roundMoeda(mesMap[cmp].valGlosado + vlGlos);

                    if (!mesMap[cmp].valoresPorUnidade[currentUnidade.id]) {
                        mesMap[cmp].valoresPorUnidade[currentUnidade.id] = { valApresentado: 0, valAprovado: 0, valGlosado: 0, qtdApresentada: 0, qtdAprovada: 0, qtdGlosada: 0 };
                    }
                    mesMap[cmp].valoresPorUnidade[currentUnidade.id].qtdApresentada += qtPrz;
                    mesMap[cmp].valoresPorUnidade[currentUnidade.id].qtdAprovada += qtApvd;
                    mesMap[cmp].valoresPorUnidade[currentUnidade.id].qtdGlosada += qtGlos;
                    mesMap[cmp].valoresPorUnidade[currentUnidade.id].valApresentado = roundMoeda(mesMap[cmp].valoresPorUnidade[currentUnidade.id].valApresentado + vlPrz);
                    mesMap[cmp].valoresPorUnidade[currentUnidade.id].valAprovado = roundMoeda(mesMap[cmp].valoresPorUnidade[currentUnidade.id].valAprovado + vlApvd);
                    mesMap[cmp].valoresPorUnidade[currentUnidade.id].valGlosado = roundMoeda(mesMap[cmp].valoresPorUnidade[currentUnidade.id].valGlosado + vlGlos);

                    accumulateProcAndCbo(procMap, cboMap, linhaFato);
                }
            }
        }

        // Finalizar cálculos
        data.unidades.forEach(u => {
            u.pctAprovacaoQtd = u.qtdApresentada > 0 ? roundMoeda(u.qtdAprovada / u.qtdApresentada * 100) : 0;
            u.pctAprovacaoVal = u.valApresentado > 0 ? roundMoeda(u.valAprovado / u.valApresentado * 100) : (u.qtdAprovada > 0 ? 100 : 0);
            if (u.valAprovado > 0 && u.valApresentado === 0) u.pctAprovacaoVal = 100;
        });

        const totalAprov = roundMoeda(data.resumo.valAprovado);
        data.unidades.sort((a,b) => b.valAprovado - a.valAprovado);
        data.unidades.forEach((u, i) => {
            u.rank = i + 1;
            u.pctDoTotal = totalAprov > 0 ? roundMoeda(u.valAprovado / totalAprov * 100) : 0;
        });

        data.resumo.totalUnidades = data.unidades.length;
        data.resumo.valApresentado = roundMoeda(data.resumo.valApresentado);
        data.resumo.valAprovado = roundMoeda(data.resumo.valAprovado);
        data.resumo.valGlosado = roundMoeda(data.resumo.valGlosado);
        data.resumo.pctAprovacaoQtd = data.resumo.qtdApresentada > 0 ? roundMoeda(data.resumo.qtdAprovada / data.resumo.qtdApresentada * 100) : 0;
        data.resumo.pctGlosaQtd = data.resumo.qtdApresentada > 0 ? roundMoeda(data.resumo.qtdGlosada / data.resumo.qtdApresentada * 100) : 0;
        data.resumo.pctAprovacaoVal = data.resumo.valApresentado > 0 ? roundMoeda(data.resumo.valAprovado / data.resumo.valApresentado * 100) : (data.resumo.valAprovado > 0 ? 100 : 0);
        data.resumo.pctGlosaVal = data.resumo.valApresentado > 0 ? roundMoeda(data.resumo.valGlosado / data.resumo.valApresentado * 100) : 0;

        data.faturamentoMensal = Object.values(mesMap);
        data.faturamentoMensal.forEach(m => {
            m.valApresentado = roundMoeda(m.valApresentado);
            m.valAprovado = roundMoeda(m.valAprovado);
            m.valGlosado = roundMoeda(m.valGlosado);
            m.pctAprovado = m.valApresentado > 0 ? roundMoeda(m.valAprovado / m.valApresentado * 100) : (m.valAprovado > 0 ? 100 : 0);
        });

        const { procedimentos, cbos } = finalizeProcAndCboMaps(procMap, cboMap);
        data.procedimentos = procedimentos;
        data.cbos = cbos;

        // Resolver nome oficial do município contra o catálogo IBGE/UF e unidades
        if (data.municipio) {
            const resolved = resolveCanonicalMunicipio(data.municipio, data.uf, data.unidades);
            data.municipioRaw = data.municipio;
            data.municipio = resolved.municipio;
            data.uf = resolved.uf;
            data.isMunicipioAmbiguous = resolved.ambiguous;
            data.municipioCandidates = resolved.candidates;
        }

        return data.unidades.length > 0 ? data : null;
    },

    resolveCanonicalMunicipio(rawName, rawUf, unidades) {
        return resolveCanonicalMunicipio(rawName, rawUf, unidades);
    },

    isSigtapProcCode(code) {
        return isSigtapProcCode(code);
    },

    isCboCode(code) {
        return isCboCode(code);
    },

    /**
     * Repara datasets já salvos onde códigos CBO de 6 dígitos foram gravados em proc.
     * Reprocessa a partir de conteudoOriginal quando disponível ou saneia linhas/tabelas legadas.
     */
    repairDataset(ds) {
        if (!ds || typeof ds !== 'object') return { repaired: false, dataset: ds };

        let municipioRepaired = false;
        if (ds.municipio && (/^SMS[-\s]/i.test(ds.municipio) || (ds.uf && !VALID_BR_UFS.has(String(ds.uf).toUpperCase())))) {
            const resolved = resolveCanonicalMunicipio(ds.municipio, ds.uf, ds.unidades);
            if (!resolved.ambiguous && resolved.municipio) {
                ds.municipio = resolved.municipio;
                ds.uf = resolved.uf;
                municipioRepaired = true;
            }
        }

        const hasCorruptedLinhas = Array.isArray(ds.linhas) && ds.linhas.some(
            l => l && l.proc && !isSigtapProcCode(l.proc)
        );
        const hasCorruptedProcs = Array.isArray(ds.procedimentos) && ds.procedimentos.some(
            p => p && p.codigo && !isSigtapProcCode(p.codigo)
        );
        const needsSituacaoRepair = typeof ds.conteudoOriginal === 'string'
            && ds.conteudoOriginal.trim().length > 0
            && (
                !Array.isArray(ds.linhas)
                || ds.linhas.length === 0
                || ds.linhas.some(l => l && (Number(l.qtdGlosada || 0) > 0 || Number(l.valGlosado || 0) > 0) && l.situacao === undefined)
            );

        if (!hasCorruptedLinhas && !hasCorruptedProcs && !needsSituacaoRepair) {
            return { repaired: municipioRepaired, dataset: ds };
        }

        if (typeof ds.conteudoOriginal === 'string' && ds.conteudoOriginal.trim().length > 0) {
            const reparsed = this.parseTXT(ds.conteudoOriginal);
            if (reparsed && Array.isArray(reparsed.unidades) && reparsed.unidades.length > 0) {
                ds.municipio = reparsed.municipio || ds.municipio;
                ds.uf = reparsed.uf || ds.uf;
                ds.competencia = reparsed.competencia || ds.competencia;
                ds.ano = reparsed.ano || ds.ano;
                ds.unidades = reparsed.unidades;
                ds.faturamentoMensal = reparsed.faturamentoMensal;
                ds.resumo = reparsed.resumo;
                ds.procedimentos = reparsed.procedimentos;
                ds.cbos = reparsed.cbos;
                ds.linhas = reparsed.linhas;
                return { repaired: true, fromOriginal: true, dataset: ds };
            }
        }

        if (Array.isArray(ds.linhas) && ds.linhas.length > 0) {
            const procMap = {};
            const cboMap = {};
            ds.linhas.forEach(l => {
                if (!l) return;
                if (l.proc && !isSigtapProcCode(l.proc)) {
                    if (isCboCode(l.proc) && !l.cbo) {
                        l.cbo = String(l.proc).trim();
                    }
                    l.proc = '';
                }
                accumulateProcAndCbo(procMap, cboMap, l);
            });
            const rebuilt = finalizeProcAndCboMaps(procMap, cboMap);
            ds.procedimentos = rebuilt.procedimentos;
            ds.cbos = rebuilt.cbos;
            return { repaired: true, fromOriginal: false, dataset: ds };
        }

        const cboMap = {};
        (ds.cbos || []).forEach(c => {
            if (c && c.codigo) cboMap[c.codigo] = { ...c };
        });
        const cleanProcs = [];
        (ds.procedimentos || []).forEach(p => {
            if (!p) return;
            if (isSigtapProcCode(p.codigo)) {
                cleanProcs.push(p);
            } else if (isCboCode(p.codigo)) {
                const cboCode = String(p.codigo).trim();
                if (!cboMap[cboCode]) {
                    cboMap[cboCode] = {
                        codigo: cboCode,
                        descricao: lookupCboDesc(cboCode),
                        qtdAprovada: Number(p.qtdAprovada || 0),
                        valAprovado: Number(p.valAprovado || 0),
                        procedimentos: {},
                        valoresPorUnidade: p.valoresPorUnidade || {}
                    };
                }
            }
        });
        ds.procedimentos = cleanProcs;
        ds.cbos = Object.values(cboMap).sort((a, b) => b.valAprovado - a.valAprovado);
        return { repaired: true, fromOriginal: false, dataset: ds };
    },

    repairDatasets(datasets) {
        if (!Array.isArray(datasets)) return false;
        let changed = false;
        datasets.forEach(ds => {
            const res = this.repairDataset(ds);
            if (res && res.repaired) changed = true;
        });
        return changed;
    },

    /**
     * Normalizar linhas para o formato interno
     */
    normalizeRows(rows, headers) {
        const unidades = [];
        const meses = [];
        
        // Mapear nomes de colunas possíveis
        const colMap = {
            nome: ['unidade', 'unidade de saúde', 'nome', 'estabelecimento'],
            qtdApres: ['qtd. apresentada', 'qtd apresentada', 'apresentada', 'qt_apresentada'],
            qtdAprov: ['qtd. aprovada', 'qtd aprovada', 'aprovada', 'qt_aprovada'],
            qtdGlos:  ['qtd. glosada', 'qtd glosada', 'glosada', 'qt_glosada'],
            valApres: ['valor apresentado', 'vl_apresentado', 'valor apresentado (r$)'],
            valAprov: ['valor aprovado', 'vl_aprovado', 'valor aprovado (r$)'],
            valGlos:  ['valor glosado', 'vl_glosado', 'valor glosado (r$)'],
            pctAprov: ['% aprovação', '% aprovado', 'pct_aprovacao', '% aprovação (r$)'],
            cnes:     ['cnes', 'co_cnes'],
            mes:      ['mês', 'mes', 'competência', 'competencia']
        };

        const findCol = (row, aliases) => {
            for (const alias of aliases) {
                const key = Object.keys(row).find(k => k.toLowerCase().includes(alias));
                if (key) return row[key];
            }
            return null;
        };

        const parseNum = (v) => {
            if (!v) return 0;
            return parseFloat(String(v).replace(/\./g, '').replace(',', '.').replace(/[^0-9.-]/g, '')) || 0;
        };

        for (const row of rows) {
            const nome = findCol(row, colMap.nome);
            const mes  = findCol(row, colMap.mes);
            
            if (!nome && !mes) continue;

            if (mes) {
                // Linha de mês
                meses.push({
                    nomeMes: mes,
                    competencia: mes,
                    qtdApresentada: parseNum(findCol(row, colMap.qtdApres)),
                    qtdAprovada:    parseNum(findCol(row, colMap.qtdAprov)),
                    qtdGlosada:     parseNum(findCol(row, colMap.qtdGlos)),
                    valApresentado: parseNum(findCol(row, colMap.valApres)),
                    valAprovado:    parseNum(findCol(row, colMap.valAprov)),
                    valGlosado:     parseNum(findCol(row, colMap.valGlos)),
                    pctAprovado:    parseNum(findCol(row, colMap.pctAprov))
                });
            } else if (nome) {
                // Linha de unidade
                const qtdApres = parseNum(findCol(row, colMap.qtdApres));
                const qtdAprov = parseNum(findCol(row, colMap.qtdAprov));
                const valAprov = parseNum(findCol(row, colMap.valAprov));
                const pctVal   = parseNum(findCol(row, colMap.pctAprov));
                
                unidades.push({
                    id: cleanUnitName(nome).toLowerCase().replace(/\s+/g, '_'),
                    cnes: findCol(row, colMap.cnes) || '',
                    nome: cleanUnitName(nome).toUpperCase(),
                    qtdApresentada: qtdApres,
                    qtdAprovada:    qtdAprov,
                    qtdGlosada:     qtdApres - qtdAprov,
                    valApresentado: parseNum(findCol(row, colMap.valApres)),
                    valAprovado:    valAprov,
                    valGlosado:     parseNum(findCol(row, colMap.valGlos)),
                    pctAprovacaoQtd: qtdApres > 0 ? (qtdAprov / qtdApres * 100) : 0,
                    pctAprovacaoVal: pctVal || (qtdApres > 0 ? (qtdAprov / qtdApres * 100) : 0),
                    rank: 0,
                    pctDoTotal: 0
                });
            }
        }

        // Calcular ranks e % do total
        const totalAprov = unidades.reduce((s, u) => s + u.valAprovado, 0);
        unidades.sort((a, b) => b.valAprovado - a.valAprovado);
        unidades.forEach((u, i) => {
            u.rank = i + 1;
            u.pctDoTotal = totalAprov > 0 ? (u.valAprovado / totalAprov * 100) : 0;
        });

        // Calcular resumo
        const resumo = {
            qtdApresentada: unidades.reduce((s, u) => s + u.qtdApresentada, 0),
            qtdAprovada:    unidades.reduce((s, u) => s + u.qtdAprovada, 0),
            qtdGlosada:     unidades.reduce((s, u) => s + u.qtdGlosada, 0),
            valApresentado: unidades.reduce((s, u) => s + u.valApresentado, 0),
            valAprovado:    unidades.reduce((s, u) => s + u.valAprovado, 0),
            valGlosado:     unidades.reduce((s, u) => s + u.valGlosado, 0),
            totalUnidades:  unidades.length
        };
        resumo.pctAprovacaoQtd = resumo.qtdApresentada > 0 ? (resumo.qtdAprovada / resumo.qtdApresentada * 100) : 0;
        resumo.pctGlosaQtd     = resumo.qtdApresentada > 0 ? (resumo.qtdGlosada  / resumo.qtdApresentada * 100) : 0;

        return {
            municipio: 'Importado',
            competencia: 'Arquivo importado',
            resumo,
            unidades,
            faturamentoMensal: meses,
            procedimentos: []
        };
    },

    extractNumbers(line) {
        const matches = line.match(/[\d.,]+/g) || [];
        return matches.map(m => parseFloat(m.replace(/\./g, '').replace(',', '.'))).filter(n => !isNaN(n));
    }
};
