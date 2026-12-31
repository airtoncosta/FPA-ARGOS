/**
 * ARGOS — Motor Puro de Parsing, Enriquecimento e Auditoria APAC & OCI
 * Suporta relatórios spool SIA/SUS: "SINTESE DA PRODUCAO DO APAC" (BDSIA / SAS/DATASUS/0570)
 * Compatível com Browser (window.ApacOciEngine) e Node.js (module.exports).
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.ApacOciEngine = api;
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
    'use strict';

    const FINANCIAMENTO_LABELS = {
        '01': 'APS / PAB',
        '02': 'Atenção Básica',
        '04': 'FAEC',
        '05': 'Incentivo MAC',
        '06': 'MAC',
        '07': 'Vigilância em Saúde',
        '08': 'Assistência Farmacêutica'
    };

    const MONTH_NUM_MAP = {
        JAN: '01', FEV: '02', MAR: '03', ABR: '04', MAI: '05', JUN: '06',
        JUL: '07', AGO: '08', SET: '09', OUT: '10', NOV: '11', DEZ: '12'
    };

    const SEVERIDADE_PESO = {
        CRITICA: 4,
        ALTA: 3,
        MEDIA: 2,
        INFO: 1
    };

    function round2(v) {
        return Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;
    }

    function onlyDigits(v) {
        return String(v ?? '').replace(/\D/g, '');
    }

    function normalizeText(v) {
        return String(v ?? '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .replace(/\s+/g, ' ')
            .trim();
    }

    function normalizeSearch(v) {
        return String(v ?? '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/\s+/g, ' ')
            .trim();
    }

    function parseBrMoney(str) {
        const s = String(str ?? '').trim();
        if (!s) return 0;
        const n = parseFloat(s.replace(/\./g, '').replace(',', '.'));
        return Number.isFinite(n) ? round2(n) : 0;
    }

    function parseBrDate(str) {
        const m = String(str ?? '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
        if (!m) return null;
        const dd = Number(m[1]);
        const mm = Number(m[2]);
        const yyyy = Number(m[3]);
        if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null;
        const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
        if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) {
            return null;
        }
        return dt;
    }

    function lastDayOfComp(mmYyyy) {
        const m = String(mmYyyy ?? '').trim().match(/^(\d{2})\/(\d{4})$/);
        if (!m) return null;
        const mm = Number(m[1]);
        const yyyy = Number(m[2]);
        if (mm < 1 || mm > 12) return null;
        return new Date(Date.UTC(yyyy, mm, 0));
    }

    function calculateAge(birthStr, refDateStr, compProducao) {
        const birth = parseBrDate(birthStr);
        if (!birth) return null;
        const ref = parseBrDate(refDateStr) || lastDayOfComp(compProducao);
        if (!ref) return null;
        let age = ref.getUTCFullYear() - birth.getUTCFullYear();
        const mDiff = ref.getUTCMonth() - birth.getUTCMonth();
        if (mDiff < 0 || (mDiff === 0 && ref.getUTCDate() < birth.getUTCDate())) {
            age -= 1;
        }
        return age;
    }

    function getFaixaEtaria(idade) {
        if (idade === null || idade === undefined || !Number.isFinite(idade)) return 'Sem idade';
        if (idade < 14) return '<14 anos';
        if (idade <= 19) return '14-19 anos';
        if (idade <= 29) return '20-29 anos';
        if (idade <= 39) return '30-39 anos';
        if (idade <= 49) return '40-49 anos';
        if (idade <= 59) return '50-59 anos';
        return '60+ anos';
    }

    /**
     * Remove sequências HP PCL e bytes de controle de impressora sem corromper acentuação Latin-1.
     */
    function sanitizeSpoolText(rawText) {
        if (rawText === null || rawText === undefined) return '';
        let s = String(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
        s = s.replace(/\x1b&l[^\s\x1b]*/g, '');
        s = s.replace(/\x1b\(s[^\s\x1b]*/g, '');
        s = s.replace(/\x1b[^\s\x1b]*/g, '');
        s = s.replace(/[\x0c\x12\x00]/g, '');
        return s;
    }

    /**
     * Detecta de forma inequívoca se o texto é um relatório RSINTESE APAC (SIA/SUS).
     * Retorna false para relatórios BPA-C / BPA-I / FPA Síntese.
     */
    function isApacSinteseContent(rawText) {
        if (!rawText || typeof rawText !== 'string') return false;
        const sample = sanitizeSpoolText(rawText.slice(0, 80000));
        if (/SINTESE\s+DA\s+PRODUCAO\s+DO\s+APAC/i.test(sample)) {
            return true;
        }
        if (/Estab\.Exec\.\s*:/i.test(sample) && /APAC:\s*\d{12}-\d/i.test(sample) && /SQ\s+PROC\./i.test(sample)) {
            return true;
        }
        return false;
    }

    /**
     * Validação Módulo 11 de CPF (11 dígitos).
     */
    function validateCpf(cpf) {
        const d = onlyDigits(cpf);
        if (d.length !== 11) return false;
        if (/^(\d)\1{10}$/.test(d)) return false;

        let sum = 0;
        for (let i = 0; i < 9; i++) sum += Number(d[i]) * (10 - i);
        let rem = (sum * 10) % 11;
        if (rem === 10) rem = 0;
        if (rem !== Number(d[9])) return false;

        sum = 0;
        for (let i = 0; i < 10; i++) sum += Number(d[i]) * (11 - i);
        rem = (sum * 10) % 11;
        if (rem === 10) rem = 0;
        return rem === Number(d[10]);
    }

    /**
     * Validação Módulo 11 de CNS (15 dígitos — definitivo iniciando em 1/2 ou provisório 7/8/9).
     */
    function validateCns(cns) {
        const d = onlyDigits(cns);
        if (d.length !== 15) return false;
        if (/^(\d)\1{14}$/.test(d)) return false;

        const first = d[0];
        if (first === '1' || first === '2') {
            const pis = d.slice(0, 11);
            let sum = 0;
            for (let i = 0; i < 11; i++) sum += Number(pis[i]) * (15 - i);
            let dv = 11 - (sum % 11);
            if (dv === 11) dv = 0;
            let result;
            if (dv === 10) {
                sum += 2;
                dv = 11 - (sum % 11);
                result = pis + '001' + String(dv);
            } else {
                result = pis + '000' + String(dv);
            }
            return result === d;
        }
        if (first === '7' || first === '8' || first === '9') {
            let sum = 0;
            for (let i = 0; i < 15; i++) sum += Number(d[i]) * (15 - i);
            return sum % 11 === 0;
        }
        return false;
    }

    function makeDefaultSigtapLookup(customLookup) {
        if (typeof customLookup === 'function') return customLookup;
        return function (code) {
            const clean = onlyDigits(code);
            if (clean.length !== 10) return null;
            if (root && typeof root.getSigtapProcedimento === 'function') {
                const found = root.getSigtapProcedimento(clean);
                if (found) return found;
            }
            if (root && root.SIGTAP_TABELA && root.SIGTAP_TABELA[clean]) {
                return root.SIGTAP_TABELA[clean];
            }
            return null;
        };
    }

    function makeDefaultCboLookup(customLookup) {
        if (typeof customLookup === 'function') return customLookup;
        return function (code) {
            const clean = String(code ?? '').trim();
            if (!clean) return '';
            if (root && root.CBO_DICTIONARY && root.CBO_DICTIONARY[clean]) {
                return root.CBO_DICTIONARY[clean];
            }
            return '';
        };
    }

    function extractOciSigla(procPrincipalResumo, isOci) {
        if (!isOci) return '';
        const text = String(procPrincipalResumo || '');
        const m = text.match(/\b([A-Z]{2,5}\d?)\s*-\s*/);
        if (m && m[1] && m[1] !== 'OCI') return m[1];
        const m2 = text.match(/\bOCI\s*-\s*([A-Z]{2,5}\d?)\b/i);
        if (m2) return m2[1].toUpperCase();
        return 'OCI';
    }

    function parseMidColumns(midRaw) {
        const cleaned = String(midRaw ?? '').trim();
        if (!cleaned) return { equipe: '', cnesTerceiro: '' };
        const parts = cleaned.split(/\s+/);
        if (parts.length >= 2) {
            return { equipe: parts[0], cnesTerceiro: parts.slice(1).join(' ') };
        }
        // Heuristic: 7 digits usually CNES terceiro, 10 digits usually INE/Equipe
        if (/^\d{7}$/.test(parts[0])) {
            return { equipe: '', cnesTerceiro: parts[0] };
        }
        return { equipe: parts[0], cnesTerceiro: '' };
    }

    function buildApacSearchIndex(apac) {
        const parts = [
            apac.numeroApac,
            apac.numeroApacLimpo,
            apac.estabExecCnes,
            apac.estabExecNome,
            apac.estabSolicCnes,
            apac.apacAnterior,
            apac.caraterAtendimento,
            apac.tipoApac,
            apac.procPrincipalCodigo,
            apac.procPrincipalCodigoLimpo,
            apac.procPrincipalResumo,
            apac.procPrincipalDescricaoSigtap,
            apac.ociSigla,
            apac.isOci ? 'oci grupo 09 pmae' : 'apac convencional',
            apac.financiamentoLabel,
            apac.competenciaProcessamento,
            apac.competenciaProducao,
            apac.servicoClassificacao,
            apac.motivoSaida,
            apac.dataAlta,
            apac.validadeInicio,
            apac.validadeFim,
            apac.fonteOrcamentaria,
            apac.cidPrincipal,
            apac.cidSecundario,
            apac.cidCausasAssociadas,
            apac.paciente.documento,
            apac.paciente.tipoDocumento,
            apac.paciente.nome,
            apac.paciente.mae,
            apac.paciente.responsavel,
            apac.paciente.nacionalidade,
            apac.paciente.sexo,
            apac.paciente.dataNascimento,
            apac.paciente.idade !== null ? String(apac.paciente.idade) + ' anos' : '',
            apac.paciente.municipioCodigo,
            apac.paciente.municipioNome,
            apac.paciente.cep,
            apac.paciente.logradouroTipo,
            apac.paciente.endereco,
            apac.paciente.numero,
            apac.paciente.complemento,
            apac.paciente.bairro,
            apac.paciente.telefone,
            apac.paciente.email,
            apac.paciente.raca,
            apac.paciente.etnia,
            apac.profissionais.solicitanteNome,
            apac.profissionais.solicitanteNomeCanonico,
            apac.profissionais.solicitanteCns,
            apac.profissionais.autorizadorNome,
            apac.profissionais.autorizadorNomeCanonico,
            apac.profissionais.autorizadorCns,
            apac.profissionais.orgaoEmissor,
            apac.profissionais.executanteCns,
            apac.profissionais.executanteNome,
            apac.profissionais.ine,
            apac.remessaNumero,
            apac.remessaData,
            apac.situacaoGeral,
            apac.teveContinuacao ? 'continuacao' : ''
        ];
        (apac.procedimentos || []).forEach(p => {
            parts.push(
                p.sq,
                p.codigo,
                p.codigoLimpo,
                p.descricaoSigtap,
                p.cbo,
                p.cboDescricao,
                p.equipe,
                p.cnesTerceiro,
                p.situacao
            );
        });
        (apac.alertas || []).forEach(a => {
            parts.push(a.codigo, a.severidade, a.titulo);
        });
        return normalizeSearch(parts.filter(Boolean).join(' '));
    }

    function createEmptyApac() {
        return {
            numeroApac: '',
            numeroApacLimpo: '',
            estabExecCnes: '',
            estabExecNome: '',
            estabSolicCnes: '',
            apacAnterior: '',
            caraterAtendimento: '',
            validadeInicio: '',
            validadeFim: '',
            tipoApac: '',
            procPrincipalResumo: '',
            procPrincipalCodigo: '',
            procPrincipalCodigoLimpo: '',
            procPrincipalDescricaoSigtap: '',
            isOci: false,
            ociSigla: '',
            financiamentoCodigo: '',
            financiamentoLabel: '',
            complexidade: '',
            valTabelaSigtap: 0,
            competenciaProcessamento: '',
            competenciaProducao: '',
            servicoClassificacao: '',
            motivoSaida: '',
            dataAlta: '',
            fonteOrcamentaria: '',
            cidPrincipal: '',
            cidSecundario: '',
            cidCausasAssociadas: '',
            remessaNumero: '',
            remessaData: '',
            teveContinuacao: false,
            paciente: {
                documento: '',
                tipoDocumento: '',
                nome: '',
                mae: '',
                responsavel: '',
                nacionalidade: '',
                sexo: '',
                dataNascimento: '',
                idade: null,
                faixaEtaria: 'Sem idade',
                municipioCodigo: '',
                municipioNome: '',
                cep: '',
                logradouroTipo: '',
                endereco: '',
                numero: '',
                complemento: '',
                bairro: '',
                telefone: '',
                email: '',
                raca: '',
                etnia: ''
            },
            profissionais: {
                solicitanteNome: '',
                solicitanteNomeCanonico: '',
                solicitanteCns: '',
                autorizadorNome: '',
                autorizadorNomeCanonico: '',
                autorizadorCns: '',
                orgaoEmissor: '',
                executanteCns: '',
                executanteNome: '',
                executanteCbosCnes: [],
                executanteVinculadoUnidade: null,
                ine: ''
            },
            procedimentos: [],
            totalApresentadoQtd: 0,
            totalApresentadoVal: 0,
            totalAprovadoQtd: 0,
            totalAprovadoVal: 0,
            totalGlosadoQtd: 0,
            totalGlosadoVal: 0,
            totalImpresso: null,
            integridadeOk: true,
            situacaoGeral: '',
            alertas: [],
            rawTextBlock: '',
            searchIndex: ''
        };
    }

    function finalizeApacRecord(apac, sigtapLookup, cboLookup, cnesLookup) {
        let sumQtPrz = 0;
        let sumVlPrz = 0;
        let sumQtApvd = 0;
        let sumVlApvd = 0;
        let anyGlosa = false;
        let allApproved = apac.procedimentos.length > 0;

        apac.procedimentos.forEach((p, idx) => {
            p.isPrincipal = (p.sq === '01') || (idx === 0 && !apac.procedimentos.some(x => x.sq === '01'));
            const sig = sigtapLookup(p.codigoLimpo);
            if (sig) {
                p.descricaoSigtap = sig.nome || '';
                p.financiamento = sig.financiamento || '';
                p.financiamentoLabel = FINANCIAMENTO_LABELS[sig.financiamento] || (sig.financiamento || '');
                p.complexidade = sig.complexidade || '';
                p.vlSaSigtap = Number(sig.vl_sa || 0);
                p.sexoSigtap = sig.sexo || '';
            } else {
                p.descricaoSigtap = p.descricaoSigtap || '';
                p.financiamento = p.financiamento || '';
                p.financiamentoLabel = p.financiamentoLabel || '';
                p.complexidade = p.complexidade || '';
                p.vlSaSigtap = 0;
                p.sexoSigtap = '';
            }
            p.cboDescricao = cboLookup(p.cbo) || '';

            sumQtPrz += p.qtdApresentada;
            sumVlPrz = round2(sumVlPrz + p.valApresentado);
            sumQtApvd += p.qtdAprovada;
            sumVlApvd = round2(sumVlApvd + p.valAprovado);
            if (p.qtdGlosada > 0 || p.valGlosado > 0 || !p.aprovadoTotalmente) {
                anyGlosa = true;
                allApproved = false;
            }
        });

        apac.totalApresentadoQtd = sumQtPrz;
        apac.totalApresentadoVal = round2(sumVlPrz);
        apac.totalAprovadoQtd = sumQtApvd;
        apac.totalAprovadoVal = round2(sumVlApvd);
        apac.totalGlosadoQtd = sumQtPrz - sumQtApvd;
        apac.totalGlosadoVal = round2(sumVlPrz - sumVlApvd);

        if (apac.totalImpresso) {
            apac.integridadeOk = (
                apac.totalImpresso.qtdApresentada === apac.totalApresentadoQtd &&
                apac.totalImpresso.qtdAprovada === apac.totalAprovadoQtd &&
                Math.abs(round2(apac.totalImpresso.valApresentado) - apac.totalApresentadoVal) < 0.01 &&
                Math.abs(round2(apac.totalImpresso.valAprovado) - apac.totalAprovadoVal) < 0.01
            );
        } else {
            apac.integridadeOk = apac.procedimentos.length > 0;
        }

        if (allApproved) {
            apac.situacaoGeral = 'APROVADO TOTALMENTE';
        } else if (anyGlosa && sumQtApvd > 0) {
            apac.situacaoGeral = 'APROVADO PARCIALMENTE';
        } else if (apac.procedimentos.length > 0 && sumQtApvd === 0) {
            apac.situacaoGeral = 'NAO APROVADO';
        } else {
            apac.situacaoGeral = 'SEM PROCEDIMENTOS';
        }

        const principalProc = apac.procedimentos.find(p => p.isPrincipal) || apac.procedimentos[0] || null;
        if (principalProc) {
            apac.procPrincipalCodigo = principalProc.codigo;
            apac.procPrincipalCodigoLimpo = principalProc.codigoLimpo;
            apac.procPrincipalDescricaoSigtap = principalProc.descricaoSigtap || apac.procPrincipalResumo;
            apac.financiamentoCodigo = principalProc.financiamento || '';
            apac.financiamentoLabel = principalProc.financiamentoLabel || (principalProc.financiamento || '');
            apac.complexidade = principalProc.complexidade || '';
            apac.valTabelaSigtap = principalProc.vlSaSigtap || 0;
        } else {
            const mResumo = apac.procPrincipalResumo.match(/^(\d{9,10})/);
            if (mResumo) {
                const digits = onlyDigits(mResumo[1]);
                apac.procPrincipalCodigoLimpo = digits.length === 9 ? digits : digits.slice(0, 10);
                apac.procPrincipalCodigo = digits;
            }
        }

        apac.isOci = apac.procPrincipalCodigoLimpo.startsWith('09');
        apac.ociSigla = extractOciSigla(apac.procPrincipalResumo, apac.isOci);

        // Idade calculada na data de alta (ou último dia da competência)
        apac.paciente.idade = calculateAge(
            apac.paciente.dataNascimento,
            apac.dataAlta,
            apac.competenciaProducao
        );
        apac.paciente.faixaEtaria = getFaixaEtaria(apac.paciente.idade);

        // Tipo de documento do paciente
        const docDigits = onlyDigits(apac.paciente.documento);
        apac.paciente.documento = docDigits;
        if (docDigits.length === 11) apac.paciente.tipoDocumento = 'CPF';
        else if (docDigits.length === 15) apac.paciente.tipoDocumento = 'CNS';
        else if (docDigits.length > 0) apac.paciente.tipoDocumento = 'OUTRO';
        else apac.paciente.tipoDocumento = '';

        // Enriquecimento CNES
        if (typeof cnesLookup === 'function') {
            const execInfo = apac.profissionais.executanteCns
                ? cnesLookup(apac.profissionais.executanteCns, apac.estabExecCnes)
                : null;
            if (execInfo) {
                apac.profissionais.executanteNome = execInfo.nome || apac.profissionais.executanteNome || '';
                apac.profissionais.executanteCbosCnes = Array.isArray(execInfo.cbos) ? execInfo.cbos.slice() : [];
                apac.profissionais.executanteVinculadoUnidade = execInfo.vinculadoUnidade !== undefined
                    ? Boolean(execInfo.vinculadoUnidade)
                    : null;
            }

            const autInfo = apac.profissionais.autorizadorCns
                ? cnesLookup(apac.profissionais.autorizadorCns, apac.estabExecCnes)
                : null;
            if (autInfo && autInfo.nome) {
                apac.profissionais.autorizadorNomeCanonico = autInfo.nome;
            }

            const solInfo = apac.profissionais.solicitanteCns
                ? cnesLookup(apac.profissionais.solicitanteCns, apac.estabExecCnes)
                : null;
            if (solInfo && solInfo.nome) {
                apac.profissionais.solicitanteNomeCanonico = solInfo.nome;
            }
        }
    }

    function assignCanonicalProfessionalNames(apacs) {
        const autVariants = new Map();
        const solVariants = new Map();

        apacs.forEach(a => {
            const autCns = a.profissionais.autorizadorCns;
            const autNome = a.profissionais.autorizadorNome;
            if (autCns && autNome) {
                if (!autVariants.has(autCns)) autVariants.set(autCns, new Map());
                const m = autVariants.get(autCns);
                m.set(autNome, (m.get(autNome) || 0) + 1);
            }
            const solCns = a.profissionais.solicitanteCns;
            const solNome = a.profissionais.solicitanteNome;
            if (solCns && solNome) {
                if (!solVariants.has(solCns)) solVariants.set(solCns, new Map());
                const m = solVariants.get(solCns);
                m.set(solNome, (m.get(solNome) || 0) + 1);
            }
        });

        const pickMostFrequent = (map) => {
            let best = '';
            let bestCount = -1;
            for (const [name, cnt] of map.entries()) {
                if (cnt > bestCount) {
                    best = name;
                    bestCount = cnt;
                }
            }
            return best;
        };

        apacs.forEach(a => {
            if (!a.profissionais.autorizadorNomeCanonico) {
                const vm = autVariants.get(a.profissionais.autorizadorCns);
                a.profissionais.autorizadorNomeCanonico = vm ? pickMostFrequent(vm) : a.profissionais.autorizadorNome;
            }
            if (!a.profissionais.solicitanteNomeCanonico) {
                const vm = solVariants.get(a.profissionais.solicitanteCns);
                a.profissionais.solicitanteNomeCanonico = vm ? pickMostFrequent(vm) : a.profissionais.solicitanteNome;
            }
        });
    }

    /**
     * Re-aplica enriquecimento CNES + Auditoria + Índice de Busca em um lote já carregado.
     */
    function enrichWithCnesAndAudit(lote, options = {}) {
        if (!lote || !Array.isArray(lote.apacs)) return lote;
        const cnesLookup = typeof options.cnesLookup === 'function' ? options.cnesLookup : null;
        const cnesBaseDisponivel = options.cnesBaseDisponivel !== undefined
            ? Boolean(options.cnesBaseDisponivel)
            : Boolean(cnesLookup);

        lote.meta = lote.meta || {};
        lote.meta.cnesBaseDisponivel = cnesBaseDisponivel;

        if (cnesLookup) {
            lote.apacs.forEach(a => {
                const execInfo = a.profissionais.executanteCns
                    ? cnesLookup(a.profissionais.executanteCns, a.estabExecCnes)
                    : null;
                if (execInfo) {
                    a.profissionais.executanteNome = execInfo.nome || a.profissionais.executanteNome || '';
                    a.profissionais.executanteCbosCnes = Array.isArray(execInfo.cbos) ? execInfo.cbos.slice() : [];
                    a.profissionais.executanteVinculadoUnidade = execInfo.vinculadoUnidade !== undefined
                        ? Boolean(execInfo.vinculadoUnidade)
                        : null;
                } else {
                    a.profissionais.executanteVinculadoUnidade = false;
                }

                const autInfo = a.profissionais.autorizadorCns
                    ? cnesLookup(a.profissionais.autorizadorCns, a.estabExecCnes)
                    : null;
                if (autInfo && autInfo.nome) {
                    a.profissionais.autorizadorNomeCanonico = autInfo.nome;
                }

                const solInfo = a.profissionais.solicitanteCns
                    ? cnesLookup(a.profissionais.solicitanteCns, a.estabExecCnes)
                    : null;
                if (solInfo && solInfo.nome) {
                    a.profissionais.solicitanteNomeCanonico = solInfo.nome;
                }
            });
        }

        assignCanonicalProfessionalNames(lote.apacs);
        lote.resumo = buildResumo(lote.apacs, lote.meta);
        lote.auditoria = auditApacDataset(lote);
        lote.apacs.forEach(a => {
            a.searchIndex = buildApacSearchIndex(a);
        });
        lote.agregacoes = buildAggregations(lote.apacs);
        lote.meta.estabelecimentos = (lote.agregacoes.porEstabelecimento || []).map(e => ({
            cnes: e.cnes,
            nome: e.nome,
            qtdApacs: e.qtdApacs,
            valAprovado: e.valAprovado,
            valGlosado: e.valGlosado
        }));
        return lote;
    }

    function buildResumo(apacs, meta = {}) {
        const list = Array.isArray(apacs) ? apacs : [];
        const pacientesSet = new Set();
        const munPacSet = new Set();
        const estabSet = new Set();
        const procPrincSet = new Set();
        let ociCount = 0;
        let convCount = 0;
        let totalProcedimentos = 0;
        let qtdApresentada = 0;
        let qtdAprovada = 0;
        let qtdGlosada = 0;
        let valApresentado = 0;
        let valAprovado = 0;
        let valGlosado = 0;
        let integridadeFalhas = 0;
        let continuacoesCount = 0;
        const finCount = {};

        list.forEach(a => {
            if (a.isOci) ociCount++;
            else convCount++;
            if (a.paciente && a.paciente.documento) pacientesSet.add(a.paciente.documento);
            if (a.paciente && a.paciente.municipioCodigo) munPacSet.add(a.paciente.municipioCodigo);
            if (a.estabExecCnes) estabSet.add(a.estabExecCnes);
            if (a.procPrincipalCodigoLimpo) procPrincSet.add(a.procPrincipalCodigoLimpo);
            if (a.teveContinuacao) continuacoesCount++;
            if (a.integridadeOk === false) integridadeFalhas++;
            const fk = a.financiamentoLabel || 'Não classificado';
            finCount[fk] = (finCount[fk] || 0) + 1;

            totalProcedimentos += (a.procedimentos || []).length;
            qtdApresentada += Number(a.totalApresentadoQtd || 0);
            qtdAprovada += Number(a.totalAprovadoQtd || 0);
            qtdGlosada += Number(a.totalGlosadoQtd || 0);
            valApresentado = round2(valApresentado + Number(a.totalApresentadoVal || 0));
            valAprovado = round2(valAprovado + Number(a.totalAprovadoVal || 0));
            valGlosado = round2(valGlosado + Number(a.totalGlosadoVal || 0));
        });

        const pctAprovacaoQtd = qtdApresentada > 0 ? round2((qtdAprovada / qtdApresentada) * 100) : 0;
        const pctAprovacaoVal = valApresentado > 0 ? round2((valAprovado / valApresentado) * 100) : (valAprovado > 0 ? 100 : 0);

        return {
            totalApacs: list.length,
            ociCount,
            convCount,
            totalProcedimentos,
            qtdApresentada,
            qtdAprovada,
            qtdGlosada,
            valApresentado,
            valAprovado,
            valGlosado,
            pctAprovacaoQtd,
            pctAprovacaoVal,
            pacientesUnicos: pacientesSet.size,
            municipiosPacientes: munPacSet.size,
            estabelecimentos: estabSet.size,
            procedimentosPrincipaisDistintos: procPrincSet.size,
            integridadeFalhas,
            continuacoesReconciliadas: continuacoesCount,
            financiamentoDistribuicao: finCount,
            totalPaginas: Number(meta.totalPaginas || 0)
        };
    }

    /**
     * Calcula todas as agregações dinâmicas sobre uma lista de APACs.
     */
    function buildAggregations(apacs) {
        const list = Array.isArray(apacs) ? apacs : [];
        const procPrincMap = new Map();
        const procSecMap = new Map();
        const execMap = new Map();
        const solMap = new Map();
        const autMap = new Map();
        const remessaMap = new Map();
        const dataAltaMap = new Map();
        const faixaMap = new Map();
        const munMap = new Map();
        const estabMap = new Map();
        const sitMap = new Map();

        const faixaOrder = ['<14 anos', '14-19 anos', '20-29 anos', '30-39 anos', '40-49 anos', '50-59 anos', '60+ anos', 'Sem idade'];
        faixaOrder.forEach(f => faixaMap.set(f, { faixa: f, qtdApacs: 0, valAprovado: 0 }));

        list.forEach(a => {
            // Procedimento Principal
            const ppKey = a.procPrincipalCodigoLimpo || a.procPrincipalResumo || 'SEM_CODIGO';
            if (!procPrincMap.has(ppKey)) {
                procPrincMap.set(ppKey, {
                    codigo: a.procPrincipalCodigo || ppKey,
                    codigoLimpo: a.procPrincipalCodigoLimpo || '',
                    descricao: a.procPrincipalDescricaoSigtap || a.procPrincipalResumo || ppKey,
                    ociSigla: a.ociSigla || '',
                    isOci: Boolean(a.isOci),
                    financiamentoLabel: a.financiamentoLabel || '',
                    vlSaSigtap: a.valTabelaSigtap || 0,
                    qtdApacs: 0,
                    valApresentado: 0,
                    valAprovado: 0,
                    valGlosado: 0
                });
            }
            const pp = procPrincMap.get(ppKey);
            pp.qtdApacs++;
            pp.valApresentado = round2(pp.valApresentado + a.totalApresentadoVal);
            pp.valAprovado = round2(pp.valAprovado + a.totalAprovadoVal);
            pp.valGlosado = round2(pp.valGlosado + a.totalGlosadoVal);

            // Procedimentos Secundários
            (a.procedimentos || []).forEach(p => {
                if (p.isPrincipal) return;
                const sk = p.codigoLimpo || p.codigo;
                if (!procSecMap.has(sk)) {
                    procSecMap.set(sk, {
                        codigo: p.codigo,
                        codigoLimpo: p.codigoLimpo,
                        descricao: p.descricaoSigtap || p.codigo,
                        financiamentoLabel: p.financiamentoLabel || '',
                        vlSaSigtap: p.vlSaSigtap || 0,
                        qtdApresentada: 0,
                        qtdAprovada: 0,
                        qtdGlosada: 0,
                        valApresentado: 0,
                        valAprovado: 0
                    });
                }
                const sp = procSecMap.get(sk);
                sp.qtdApresentada += p.qtdApresentada;
                sp.qtdAprovada += p.qtdAprovada;
                sp.qtdGlosada += p.qtdGlosada;
                sp.valApresentado = round2(sp.valApresentado + p.valApresentado);
                sp.valAprovado = round2(sp.valAprovado + p.valAprovado);
            });

            // Profissional Executante
            const exKey = a.profissionais.executanteCns || 'SEM_CNS';
            if (!execMap.has(exKey)) {
                execMap.set(exKey, {
                    cns: a.profissionais.executanteCns || '',
                    nome: a.profissionais.executanteNome || '',
                    vinculadoUnidade: a.profissionais.executanteVinculadoUnidade,
                    cbosCnes: Array.isArray(a.profissionais.executanteCbosCnes) ? a.profissionais.executanteCbosCnes.slice() : [],
                    cbosFaturadosSet: new Set(),
                    qtdApacs: 0,
                    valAprovado: 0,
                    valGlosado: 0
                });
            }
            const ex = execMap.get(exKey);
            ex.qtdApacs++;
            ex.valAprovado = round2(ex.valAprovado + a.totalAprovadoVal);
            ex.valGlosado = round2(ex.valGlosado + a.totalGlosadoVal);
            if (!ex.nome && a.profissionais.executanteNome) ex.nome = a.profissionais.executanteNome;
            (a.procedimentos || []).forEach(p => { if (p.cbo) ex.cbosFaturadosSet.add(p.cbo); });

            // Solicitante
            const solKey = a.profissionais.solicitanteCns || normalizeText(a.profissionais.solicitanteNome) || 'SEM_CNS';
            if (!solMap.has(solKey)) {
                solMap.set(solKey, {
                    cns: a.profissionais.solicitanteCns || '',
                    nomeCanonico: a.profissionais.solicitanteNomeCanonico || a.profissionais.solicitanteNome || '',
                    grafiasMap: new Map(),
                    qtdApacs: 0,
                    valAprovado: 0
                });
            }
            const sol = solMap.get(solKey);
            sol.qtdApacs++;
            sol.valAprovado = round2(sol.valAprovado + a.totalAprovadoVal);
            if (a.profissionais.solicitanteNome) {
                sol.grafiasMap.set(a.profissionais.solicitanteNome, (sol.grafiasMap.get(a.profissionais.solicitanteNome) || 0) + 1);
            }

            // Autorizador
            const autKey = a.profissionais.autorizadorCns || normalizeText(a.profissionais.autorizadorNome) || 'SEM_CNS';
            if (!autMap.has(autKey)) {
                autMap.set(autKey, {
                    cns: a.profissionais.autorizadorCns || '',
                    nomeCanonico: a.profissionais.autorizadorNomeCanonico || a.profissionais.autorizadorNome || '',
                    orgaoEmissor: a.profissionais.orgaoEmissor || '',
                    grafiasMap: new Map(),
                    qtdApacs: 0,
                    valAprovado: 0
                });
            }
            const aut = autMap.get(autKey);
            aut.qtdApacs++;
            aut.valAprovado = round2(aut.valAprovado + a.totalAprovadoVal);
            if (a.profissionais.autorizadorNome) {
                aut.grafiasMap.set(a.profissionais.autorizadorNome, (aut.grafiasMap.get(a.profissionais.autorizadorNome) || 0) + 1);
            }

            // Remessa
            const rKey = a.remessaNumero ? `${a.remessaNumero}|${a.remessaData}` : 'SEM_REMESSA';
            if (!remessaMap.has(rKey)) {
                remessaMap.set(rKey, {
                    remessa: a.remessaNumero || '—',
                    data: a.remessaData || '—',
                    label: a.remessaNumero ? `Rms ${a.remessaNumero} (${a.remessaData})` : 'Sem remessa',
                    qtdApacs: 0,
                    valAprovado: 0,
                    valGlosado: 0,
                    procedimentosSet: new Set()
                });
            }
            const rem = remessaMap.get(rKey);
            rem.qtdApacs++;
            rem.valAprovado = round2(rem.valAprovado + a.totalAprovadoVal);
            rem.valGlosado = round2(rem.valGlosado + a.totalGlosadoVal);
            if (a.procPrincipalCodigo) rem.procedimentosSet.add(a.procPrincipalCodigo);

            // Data de Alta
            const dKey = a.dataAlta || 'Sem data';
            if (!dataAltaMap.has(dKey)) {
                const dt = parseBrDate(a.dataAlta);
                dataAltaMap.set(dKey, {
                    data: dKey,
                    sortKey: dt ? dt.toISOString().slice(0, 10) : '9999-99-99',
                    qtdApacs: 0,
                    valAprovado: 0
                });
            }
            const da = dataAltaMap.get(dKey);
            da.qtdApacs++;
            da.valAprovado = round2(da.valAprovado + a.totalAprovadoVal);

            // Faixa Etária
            const feKey = a.paciente.faixaEtaria || 'Sem idade';
            const fe = faixaMap.get(feKey) || { faixa: feKey, qtdApacs: 0, valAprovado: 0 };
            fe.qtdApacs++;
            fe.valAprovado = round2(fe.valAprovado + a.totalAprovadoVal);
            faixaMap.set(feKey, fe);

            // Município do Paciente
            const mKey = `${a.paciente.municipioCodigo || ''}|${a.paciente.municipioNome || ''}`;
            if (!munMap.has(mKey)) {
                munMap.set(mKey, {
                    codigo: a.paciente.municipioCodigo || '',
                    nome: a.paciente.municipioNome || 'Não informado',
                    qtdApacs: 0,
                    valAprovado: 0
                });
            }
            const mp = munMap.get(mKey);
            mp.qtdApacs++;
            mp.valAprovado = round2(mp.valAprovado + a.totalAprovadoVal);

            // Estabelecimento
            const esKey = a.estabExecCnes || 'SEM_CNES';
            if (!estabMap.has(esKey)) {
                estabMap.set(esKey, {
                    cnes: a.estabExecCnes || '',
                    nome: a.estabExecNome || 'Não informado',
                    qtdApacs: 0,
                    valAprovado: 0,
                    valGlosado: 0
                });
            }
            const es = estabMap.get(esKey);
            es.qtdApacs++;
            es.valAprovado = round2(es.valAprovado + a.totalAprovadoVal);
            es.valGlosado = round2(es.valGlosado + a.totalGlosadoVal);

            // Situação
            const siKey = a.situacaoGeral || 'OUTRA';
            if (!sitMap.has(siKey)) sitMap.set(siKey, { situacao: siKey, qtdApacs: 0, valAprovado: 0, valGlosado: 0 });
            const si = sitMap.get(siKey);
            si.qtdApacs++;
            si.valAprovado = round2(si.valAprovado + a.totalAprovadoVal);
            si.valGlosado = round2(si.valGlosado + a.totalGlosadoVal);
        });

        const toGrafiasArray = (gMap) => Array.from(gMap.entries())
            .map(([nome, qtd]) => ({ nome, qtd }))
            .sort((x, y) => y.qtd - x.qtd);

        return {
            porProcedimentoPrincipal: Array.from(procPrincMap.values()).sort((a, b) => b.qtdApacs - a.qtdApacs),
            porProcedimentoSecundario: Array.from(procSecMap.values()).sort((a, b) => b.qtdAprovada - a.qtdAprovada),
            porExecutante: Array.from(execMap.values()).map(e => ({
                cns: e.cns,
                nome: e.nome,
                vinculadoUnidade: e.vinculadoUnidade,
                cbosCnes: e.cbosCnes,
                cbosFaturados: Array.from(e.cbosFaturadosSet),
                qtdApacs: e.qtdApacs,
                valAprovado: e.valAprovado,
                valGlosado: e.valGlosado
            })).sort((a, b) => b.qtdApacs - a.qtdApacs),
            porSolicitante: Array.from(solMap.values()).map(s => ({
                cns: s.cns,
                nomeCanonico: s.nomeCanonico,
                grafias: toGrafiasArray(s.grafiasMap),
                qtdApacs: s.qtdApacs,
                valAprovado: s.valAprovado
            })).sort((a, b) => b.qtdApacs - a.qtdApacs),
            porAutorizador: Array.from(autMap.values()).map(au => ({
                cns: au.cns,
                nomeCanonico: au.nomeCanonico,
                orgaoEmissor: au.orgaoEmissor,
                grafias: toGrafiasArray(au.grafiasMap),
                qtdApacs: au.qtdApacs,
                valAprovado: au.valAprovado
            })).sort((a, b) => b.qtdApacs - a.qtdApacs),
            porRemessa: Array.from(remessaMap.values()).map(r => ({
                remessa: r.remessa,
                data: r.data,
                label: r.label,
                qtdApacs: r.qtdApacs,
                valAprovado: r.valAprovado,
                valGlosado: r.valGlosado,
                procedimentosPrincipais: Array.from(r.procedimentosSet)
            })).sort((a, b) => b.qtdApacs - a.qtdApacs),
            porDataAlta: Array.from(dataAltaMap.values()).sort((a, b) => a.sortKey.localeCompare(b.sortKey)),
            porFaixaEtaria: Array.from(faixaMap.values()),
            porMunicipioPaciente: Array.from(munMap.values()).sort((a, b) => b.qtdApacs - a.qtdApacs),
            porEstabelecimento: Array.from(estabMap.values()).sort((a, b) => b.qtdApacs - a.qtdApacs),
            porSituacao: Array.from(sitMap.values()).sort((a, b) => b.qtdApacs - a.qtdApacs)
        };
    }

    /**
     * Motor de Auditoria APAC & OCI (9 regras técnicas).
     * Também popula `apac.alertas` em cada registro para badges e filtros diretos.
     */
    function auditApacDataset(dataset) {
        const apacs = Array.isArray(dataset && dataset.apacs) ? dataset.apacs : [];
        const meta = (dataset && dataset.meta) || {};
        const achados = [];

        // Limpa alertas anteriores para idempotência
        apacs.forEach(a => { a.alertas = []; });

        const addTag = (apac, codigo, severidade, titulo) => {
            if (!apac.alertas.some(x => x.codigo === codigo)) {
                apac.alertas.push({ codigo, severidade, titulo });
            }
        };

        const addAchado = (obj) => {
            achados.push({
                id: `${obj.codigo}_${achados.length + 1}`,
                codigo: obj.codigo,
                severidade: obj.severidade,
                categoria: obj.categoria,
                titulo: obj.titulo,
                descricao: obj.descricao,
                acaoCorretiva: obj.acaoCorretiva,
                totalAfetadas: obj.apacNumeros.length,
                valorImpactado: round2(obj.valorImpactado || 0),
                apacNumeros: obj.apacNumeros,
                detalhes: obj.detalhes || null
            });
        };

        // Determina IBGE de referência do município gestor (via órgão emissor M210120... ou moda dos pacientes)
        let munIbgeGestor = '';
        const orgCounts = new Map();
        const munCounts = new Map();
        apacs.forEach(a => {
            const mo = String(a.profissionais.orgaoEmissor || '').match(/^[A-Z](\d{6})/);
            if (mo) orgCounts.set(mo[1], (orgCounts.get(mo[1]) || 0) + 1);
            if (a.paciente.municipioCodigo) {
                munCounts.set(a.paciente.municipioCodigo, (munCounts.get(a.paciente.municipioCodigo) || 0) + 1);
            }
        });
        if (orgCounts.size > 0) {
            munIbgeGestor = Array.from(orgCounts.entries()).sort((a, b) => b[1] - a[1])[0][0];
        } else if (munCounts.size > 0) {
            munIbgeGestor = Array.from(munCounts.entries()).sort((a, b) => b[1] - a[1])[0][0];
        }

        // 1. SEXO_INCOMPATIVEL_OCI
        const femaleCareRegex = /SAUDE\s+DA\s+MULHER|GINECOLOG|\bGIN\d\b|TRANSVAGINAL|UTERO|\bMAMA\b|MAMOGRAF|GESTANTE|OBSTETR|COLPOSCOP|VAGINA|VULVA|OVARIO|PELVICA\s*\(GIN/;
        const maleCareRegex = /PROSTATA|PENIS|TESTICULO|BOLSA\s+ESCROTAL|EPIDIDIMO|ORQUIECTOM/;
        const sexoIncomp = [];
        let sexoIncompVal = 0;

        apacs.forEach(a => {
            const sx = String(a.paciente.sexo || '').toUpperCase();
            if (!sx) return;
            const textBlob = normalizeText([
                a.procPrincipalResumo,
                a.procPrincipalDescricaoSigtap,
                ...(a.procedimentos || []).map(p => p.descricaoSigtap)
            ].join(' | '));
            const sigtapExigeF = (a.procedimentos || []).some(p => p.sexoSigtap === 'F');
            const sigtapExigeM = (a.procedimentos || []).some(p => p.sexoSigtap === 'M');
            const isFemale = sigtapExigeF || femaleCareRegex.test(textBlob);
            const isMale = sigtapExigeM || maleCareRegex.test(textBlob);

            if ((isFemale && !isMale && sx === 'M') || (isMale && !isFemale && sx === 'F')) {
                sexoIncomp.push(a.numeroApac);
                sexoIncompVal += a.totalAprovadoVal;
                addTag(a, 'SEXO_INCOMPATIVEL_OCI', 'ALTA', 'Sexo incompatível com o procedimento/OCI');
            }
        });
        if (sexoIncomp.length > 0) {
            addAchado({
                codigo: 'SEXO_INCOMPATIVEL_OCI',
                severidade: 'ALTA',
                categoria: 'Regra Clínica / Demográfica',
                titulo: 'Sexo do paciente incompatível com OCI/procedimento',
                descricao: `${sexoIncomp.length} APAC(s) apresentam sexo divergente do público-alvo clínico do procedimento (ex.: Sexo M em Saúde da Mulher/Ginecologia ou Sexo F em procedimento masculino).`,
                acaoCorretiva: 'Conferir prontuário e cadastro CNS/CPF do paciente; como o SIGTAP pode trazer sexo "I" (indiferente) para alguns códigos OCI, esse erro passa na crítica automática e exige auditoria local.',
                apacNumeros: sexoIncomp,
                valorImpactado: sexoIncompVal
            });
        }

        // 2. FAIXA_ETARIA_ATIPICA
        const faixaAtipica = [];
        let faixaAtipicaVal = 0;
        apacs.forEach(a => {
            const idade = a.paciente.idade;
            if (idade === null || idade === undefined) return;
            const textBlob = normalizeText([
                a.procPrincipalResumo,
                a.procPrincipalDescricaoSigtap,
                ...(a.procedimentos || []).map(p => `${p.codigoLimpo} ${p.descricaoSigtap}`)
            ].join(' | '));
            const isGinecoOuTv = /GIN\d|GINECOLOG|SAUDE\s+DA\s+MULHER|0205020186|TRANSVAGINAL/.test(textBlob);
            if ((isGinecoOuTv && idade < 14) || idade < 0 || idade > 115) {
                faixaAtipica.push(a.numeroApac);
                faixaAtipicaVal += a.totalAprovadoVal;
                addTag(a, 'FAIXA_ETARIA_ATIPICA', 'MEDIA', `Faixa etária atípica (${idade} anos)`);
            }
        });
        if (faixaAtipica.length > 0) {
            addAchado({
                codigo: 'FAIXA_ETARIA_ATIPICA',
                severidade: 'MEDIA',
                categoria: 'Regra Clínica / Demográfica',
                titulo: 'Pacientes em faixa etária atípica para o protocolo',
                descricao: `${faixaAtipica.length} APAC(s) envolvem pacientes menores de 14 anos em avaliação ginecológica/OCI GIN1 ou ultrassonografia transvaginal (ou idade fora de 0–115 anos).`,
                acaoCorretiva: 'Revisar a indicação clínica e a data de nascimento cadastrada no prontuário/SIA/SUS (especialmente em exames transvaginais ou protocolos de saúde da mulher adulta).',
                apacNumeros: faixaAtipica,
                valorImpactado: faixaAtipicaVal
            });
        }

        // 3. VINCULO_CNES_EXECUTANTE
        if (meta.cnesBaseDisponivel) {
            const semVinculo = [];
            let semVinculoVal = 0;
            const semCbo = [];
            let semCboVal = 0;
            apacs.forEach(a => {
                if (a.profissionais.executanteVinculadoUnidade === false) {
                    semVinculo.push(a.numeroApac);
                    semVinculoVal += a.totalAprovadoVal;
                    addTag(a, 'VINCULO_CNES_EXECUTANTE', 'CRITICA', 'CNS executante sem vínculo no CNES');
                } else if (Array.isArray(a.profissionais.executanteCbosCnes) && a.profissionais.executanteCbosCnes.length > 0) {
                    const billedCbos = (a.procedimentos || []).map(p => p.cbo).filter(Boolean);
                    const missingCbo = billedCbos.some(c => !a.profissionais.executanteCbosCnes.includes(c));
                    if (missingCbo) {
                        semCbo.push(a.numeroApac);
                        semCboVal += a.totalAprovadoVal;
                        addTag(a, 'VINCULO_CNES_EXECUTANTE', 'CRITICA', 'CBO faturado divergente da lotação CNES');
                    }
                }
            });
            const allCnesIssues = Array.from(new Set([...semVinculo, ...semCbo]));
            if (allCnesIssues.length > 0) {
                addAchado({
                    codigo: 'VINCULO_CNES_EXECUTANTE',
                    severidade: 'CRITICA',
                    categoria: 'Cadastro / Vínculo CNES-CBO',
                    titulo: 'Profissional executante sem vínculo ou CBO compatível no CNES',
                    descricao: `${semVinculo.length} APAC(s) sem vínculo do CNS na unidade executora e ${semCbo.length} APAC(s) com CBO divergente da lotação cadastrada no CNES.`,
                    acaoCorretiva: 'Validar a lotação ativa do profissional no módulo CNES & Vínculos antes de transmitir ou homologar o pagamento do lote.',
                    apacNumeros: allCnesIssues,
                    valorImpactado: round2(semVinculoVal + semCboVal)
                });
            }
        } else if (apacs.length > 0) {
            addAchado({
                codigo: 'VINCULO_CNES_EXECUTANTE',
                severidade: 'INFO',
                categoria: 'Cadastro / Vínculo CNES-CBO',
                titulo: 'Base CNES ainda não carregada para conferência de executantes',
                descricao: 'As APACs foram importadas sem a base CNES do município disponível em memória. Quando o CNES estiver carregado, o ARGOS valida automaticamente vínculo e CBO.',
                acaoCorretiva: 'Abra o módulo CNES & Vínculos (ou aguarde o carregamento automático da API) e retorne à aba APAC & OCI.',
                apacNumeros: [],
                valorImpactado: 0
            });
        }

        // 4. GRAFIA_DIVERGENTE_PROFISSIONAL (Autorizador & Solicitante)
        const checkGrafias = (getCns, getNome, papel) => {
            const byCns = new Map();
            apacs.forEach(a => {
                const cns = getCns(a);
                const nome = getNome(a);
                if (!cns || !nome) return;
                if (!byCns.has(cns)) byCns.set(cns, { variants: new Set(), apacs: [] });
                const entry = byCns.get(cns);
                entry.variants.add(nome);
                entry.apacs.push(a);
            });
            const divergentes = [];
            const detalhes = [];
            byCns.forEach((entry, cns) => {
                if (entry.variants.size > 1) {
                    const names = Array.from(entry.variants);
                    detalhes.push({ papel, cns, quantidadeGrafias: names.length, grafias: names });
                    entry.apacs.forEach(a => {
                        divergentes.push(a.numeroApac);
                        addTag(a, 'GRAFIA_DIVERGENTE_PROFISSIONAL', 'MEDIA', `Múltiplas grafias para o mesmo CNS (${papel})`);
                    });
                }
            });
            return { apacNumeros: Array.from(new Set(divergentes)), detalhes };
        };

        const autDiv = checkGrafias(a => a.profissionais.autorizadorCns, a => a.profissionais.autorizadorNome, 'Autorizador');
        const solDiv = checkGrafias(a => a.profissionais.solicitanteCns, a => a.profissionais.solicitanteNome, 'Solicitante');
        const grafiasApacs = Array.from(new Set([...autDiv.apacNumeros, ...solDiv.apacNumeros]));
        const grafiasDetalhes = [...autDiv.detalhes, ...solDiv.detalhes];
        if (grafiasDetalhes.length > 0) {
            const resumoTxt = grafiasDetalhes.map(d => `${d.papel} CNS ${d.cns} (${d.quantidadeGrafias} grafias)`).join('; ');
            addAchado({
                codigo: 'GRAFIA_DIVERGENTE_PROFISSIONAL',
                severidade: 'MEDIA',
                categoria: 'Qualidade de Dados / Padronização',
                titulo: 'Mesmo CNS registrado com múltiplas grafias de nome',
                descricao: `Detectadas variações de digitação para o mesmo CNS: ${resumoTxt}.`,
                acaoCorretiva: 'Padronizar o cadastro do profissional nos sistemas emissores/autorizadores (o ARGOS já agrupa automaticamente pelo CNS e exibe o nome oficial do CNES).',
                apacNumeros: grafiasApacs,
                valorImpactado: 0,
                detalhes: grafiasDetalhes
            });
        }

        // 5. COMPOSICAO_OCI_EMPACOTADA
        const ociApacs = apacs.filter(a => a.isOci);
        if (ociApacs.length > 0) {
            const ociIrregulares = [];
            let ociIrregVal = 0;
            const diffTabelaMap = new Map();
            const fins = new Set();

            ociApacs.forEach(a => {
                if (a.financiamentoLabel) fins.add(a.financiamentoLabel);
                const secs = (a.procedimentos || []).filter(p => !p.isPrincipal);
                const secNonZero = secs.some(s => s.valAprovado > 0);
                if (secs.length === 0 || secNonZero) {
                    ociIrregulares.push(a.numeroApac);
                    ociIrregVal += a.totalAprovadoVal;
                    addTag(a, 'COMPOSICAO_OCI_EMPACOTADA', 'ALTA', 'Composição atípica de pacote OCI');
                }
                const princ = (a.procedimentos || []).find(p => p.isPrincipal);
                if (princ && princ.vlSaSigtap > 0 && Math.abs(princ.valAprovado - princ.vlSaSigtap) > 0.01) {
                    const key = `${princ.codigo}|${princ.valAprovado}|${princ.vlSaSigtap}`;
                    diffTabelaMap.set(key, (diffTabelaMap.get(key) || 0) + 1);
                }
            });

            if (ociIrregulares.length > 0) {
                addAchado({
                    codigo: 'COMPOSICAO_OCI_EMPACOTADA',
                    severidade: 'ALTA',
                    categoria: 'Faturamento OCI / PMAE',
                    titulo: 'OCI sem procedimentos secundários ou com secundário faturado',
                    descricao: `${ociIrregulares.length} APAC(s) OCI estão sem procedimentos secundários obrigatórios ou apresentam cobrança não zerada em itens secundários.`,
                    acaoCorretiva: 'Conferir a regra de composição do pacote OCI no SIGTAP (Grupo 09) — secundários integram o pacote principal.',
                    apacNumeros: ociIrregulares,
                    valorImpactado: ociIrregVal
                });
            } else {
                const diffsTxt = Array.from(diffTabelaMap.entries()).map(([k, cnt]) => {
                    const [cod, faturado, sigtap] = k.split('|');
                    return `${cod}: R$ ${Number(faturado).toFixed(2).replace('.', ',')} faturado vs vl_sa SIGTAP R$ ${Number(sigtap).toFixed(2).replace('.', ',')} (${cnt} APACs)`;
                }).join('; ');
                addAchado({
                    codigo: 'COMPOSICAO_OCI_EMPACOTADA',
                    severidade: 'INFO',
                    categoria: 'Faturamento OCI / PMAE',
                    titulo: `Produção OCI empacotada (${Array.from(fins).join('/') || 'Grupo 09'})`,
                    descricao: `${ociApacs.length} APAC(s) do Grupo 09 (OCI) com secundários corretamente zerados dentro do pacote.${diffsTxt ? ' Divergência informativa vs vl_sa base: ' + diffsTxt + '.' : ''}`,
                    acaoCorretiva: 'Acompanhar o repasse via bloco FAEC/PMAE (não confundir com teto MAC regular) e conferir portaria vigente caso o valor faturado difira do SIGTAP local.',
                    apacNumeros: [],
                    valorImpactado: 0
                });
            }
        }

        // 6. REFERENCIA_INTERMUNICIPAL
        if (munIbgeGestor) {
            const intermun = [];
            let intermunVal = 0;
            const munCountsOut = new Map();
            apacs.forEach(a => {
                const mCod = a.paciente.municipioCodigo;
                if (mCod && mCod !== munIbgeGestor) {
                    intermun.push(a.numeroApac);
                    intermunVal += a.totalAprovadoVal;
                    const lbl = `${mCod} - ${a.paciente.municipioNome}`;
                    munCountsOut.set(lbl, (munCountsOut.get(lbl) || 0) + 1);
                    addTag(a, 'REFERENCIA_INTERMUNICIPAL', 'INFO', `Paciente residente fora do município (${a.paciente.municipioNome})`);
                }
            });
            if (intermun.length > 0) {
                const lista = Array.from(munCountsOut.entries()).map(([k, v]) => `${k} (${v})`).join(', ');
                addAchado({
                    codigo: 'REFERENCIA_INTERMUNICIPAL',
                    severidade: 'INFO',
                    categoria: 'Regulação / PPI',
                    titulo: 'Pacientes residentes em outros municípios',
                    descricao: `${intermun.length} APAC(s) referem-se a usuários de outros municípios: ${lista}.`,
                    acaoCorretiva: 'Confirmar pactuação intermunicipal (PPI/CIB) e justificativa de acesso para ressarcimento ou controle regional.',
                    apacNumeros: intermun,
                    valorImpactado: intermunVal
                });
            }
        }

        // 7. COMPLETUDE_CADASTRAL_LOTE
        const docInvalidos = [];
        let semContatoCount = 0;
        const racaCounts = new Map();
        apacs.forEach(a => {
            const d = a.paciente.documento;
            const td = a.paciente.tipoDocumento;
            if ((td === 'CPF' && !validateCpf(d)) || (td === 'CNS' && !validateCns(d)) || !d) {
                docInvalidos.push(a.numeroApac);
                addTag(a, 'COMPLETUDE_CADASTRAL_LOTE', 'MEDIA', 'CPF/CNS inválido (Módulo 11) ou ausente');
            }
            if (!a.paciente.telefone && !a.paciente.email) semContatoCount++;
            if (a.paciente.raca) racaCounts.set(a.paciente.raca, (racaCounts.get(a.paciente.raca) || 0) + 1);
        });
        const completudeMsgs = [];
        if (docInvalidos.length > 0) {
            completudeMsgs.push(`${docInvalidos.length} documento(s) CPF/CNS inválido(s) no Módulo 11`);
        }
        if (apacs.length >= 20) {
            const topRaca = Array.from(racaCounts.entries()).sort((a, b) => b[1] - a[1])[0];
            if (topRaca && (topRaca[1] / apacs.length) >= 0.98) {
                const pct = round2((topRaca[1] / apacs.length) * 100);
                completudeMsgs.push(`${pct}% dos registros com a mesma raça/cor (${topRaca[0]})`);
            }
            if ((semContatoCount / apacs.length) >= 0.95) {
                const pct = round2((semContatoCount / apacs.length) * 100);
                completudeMsgs.push(`${pct}% sem telefone nem e-mail preenchidos`);
            }
        }
        if (completudeMsgs.length > 0) {
            addAchado({
                codigo: 'COMPLETUDE_CADASTRAL_LOTE',
                severidade: 'MEDIA',
                categoria: 'Qualidade de Dados / Padronização',
                titulo: 'Indícios de preenchimento padronizado ou incompleto no lote',
                descricao: completudeMsgs.join(' · ') + '.',
                acaoCorretiva: 'Orientar as equipes de faturamento/recepção a coletar autodeclaração real de raça/cor, telefone de contato e validar CPF/CNS na entrada.',
                apacNumeros: docInvalidos,
                valorImpactado: 0
            });
        }

        // 8. GLOSA_OU_REJEICAO_APAC + Integridade Matemática
        const glosadas = [];
        let glosadasVal = 0;
        const integridadeFalhas = [];
        apacs.forEach(a => {
            if (a.totalGlosadoQtd > 0 || a.totalGlosadoVal > 0 || a.situacaoGeral !== 'APROVADO TOTALMENTE') {
                glosadas.push(a.numeroApac);
                glosadasVal += a.totalGlosadoVal;
                addTag(a, 'GLOSA_OU_REJEICAO_APAC', 'ALTA', `Glosa/rejeição (${a.situacaoGeral})`);
            }
            if (a.integridadeOk === false) {
                integridadeFalhas.push(a.numeroApac);
                addTag(a, 'INTEGRIDADE_TOTAL_APAC', 'CRITICA', 'Divergência entre soma SQ e total impresso');
            }
        });
        if (glosadas.length > 0) {
            addAchado({
                codigo: 'GLOSA_OU_REJEICAO_APAC',
                severidade: 'ALTA',
                categoria: 'Glosa / Rejeição SIA/SUS',
                titulo: 'APACs com glosa parcial ou rejeição',
                descricao: `${glosadas.length} APAC(s) não foram aprovadas totalmente, somando R$ ${glosadasVal.toFixed(2).replace('.', ',')} glosados.`,
                acaoCorretiva: 'Abrir cada APAC afetada para revisar a situação por procedimento SQ, corrigir inconsistências e reapresentar dentro do prazo.',
                apacNumeros: glosadas,
                valorImpactado: glosadasVal
            });
        }
        if (integridadeFalhas.length > 0) {
            addAchado({
                codigo: 'INTEGRIDADE_TOTAL_APAC',
                severidade: 'CRITICA',
                categoria: 'Integridade do Arquivo',
                titulo: 'Divergência entre itens SQ e totalização impressa',
                descricao: `${integridadeFalhas.length} APAC(s) tiveram soma dos procedimentos diferente da linha de total impressa no relatório.`,
                acaoCorretiva: 'Inspecionar o bloco bruto da APAC no Drawer para verificar quebra de página ou truncamento no arquivo .OUT.',
                apacNumeros: integridadeFalhas,
                valorImpactado: 0
            });
        }

        // 9. DUPLICIDADE_PACIENTE_COMPETENCIA
        const dupMap = new Map();
        apacs.forEach(a => {
            if (!a.paciente.documento || !a.procPrincipalCodigoLimpo) return;
            const k = `${a.paciente.documento}|${a.competenciaProducao}|${a.procPrincipalCodigoLimpo}`;
            if (!dupMap.has(k)) dupMap.set(k, []);
            dupMap.get(k).push(a);
        });
        const dupApacs = [];
        let dupVal = 0;
        dupMap.forEach(group => {
            if (group.length > 1) {
                group.forEach(a => {
                    dupApacs.push(a.numeroApac);
                    dupVal += a.totalAprovadoVal;
                    addTag(a, 'DUPLICIDADE_PACIENTE_COMPETENCIA', 'ALTA', 'Paciente com APAC duplicada na competência');
                });
            }
        });
        if (dupApacs.length > 0) {
            addAchado({
                codigo: 'DUPLICIDADE_PACIENTE_COMPETENCIA',
                severidade: 'ALTA',
                categoria: 'Duplicidade',
                titulo: 'Paciente com mais de uma APAC no mesmo procedimento/competência',
                descricao: `${dupApacs.length} APAC(s) compartilham mesmo documento de paciente, competência e procedimento principal.`,
                acaoCorretiva: 'Verificar se trata de atendimento realmente distinto ou envio duplicado sujeito a glosa federal no processamento.',
                apacNumeros: Array.from(new Set(dupApacs)),
                valorImpactado: dupVal
            });
        }

        achados.sort((a, b) => (SEVERIDADE_PESO[b.severidade] || 0) - (SEVERIDADE_PESO[a.severidade] || 0) || b.totalAfetadas - a.totalAfetadas);

        const resumoPorSeveridade = { CRITICA: 0, ALTA: 0, MEDIA: 0, INFO: 0 };
        achados.forEach(x => {
            if (resumoPorSeveridade[x.severidade] !== undefined) resumoPorSeveridade[x.severidade]++;
        });

        return {
            resumoPorSeveridade,
            achados
        };
    }

    /**
     * Faz o parsing completo de um relatório spool "SINTESE DA PRODUCAO DO APAC".
     */
    function parseApacSintese(rawText, options = {}) {
        const sanitized = sanitizeSpoolText(rawText);
        const lines = sanitized.split('\n');
        const sigtapLookup = makeDefaultSigtapLookup(options.sigtapLookup);
        const cboLookup = makeDefaultCboLookup(options.cboLookup);
        const cnesLookup = typeof options.cnesLookup === 'function' ? options.cnesLookup : null;

        const meta = {
            fileName: options.fileName || '',
            bdsia: '',
            codigoModulo: '',
            municipio: '',
            municipioRaw: '',
            uf: 'MA',
            competencia: '',
            competenciaIso: '',
            ano: '',
            dataGeracao: '',
            horaGeracao: '',
            totalPaginas: 0,
            totalContinuacoes: 0,
            cnesBaseDisponivel: Boolean(options.cnesBaseDisponivel !== undefined ? options.cnesBaseDisponivel : cnesLookup),
            importedAt: new Date().toISOString()
        };

        const apacs = [];
        const apacByCleanNumber = new Map();
        let currentApac = null;
        let lastProfSection = '';
        let inContinuation = false;

        const pushRaw = (apac, line) => {
            if (!apac) return;
            if (apac.rawTextBlock) apac.rawTextBlock += '\n' + line;
            else apac.rawTextBlock = line;
        };

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i];
            const trimmed = line.trim();
            if (!trimmed) continue;

            // Cabeçalho de página BDSIA
            const mBdsia = trimmed.match(/^(BDSIA[0-9A-Za-z]+)/);
            if (mBdsia) {
                meta.totalPaginas++;
                if (!meta.bdsia) meta.bdsia = mBdsia[1];
                continue;
            }

            if (trimmed.includes('SISTEMA DE INFORMACOES AMBULATORIAIS')) {
                const mSys = trimmed.match(/^(.*?)\s+SISTEMA DE INFORMACOES AMBULATORIAIS\s*(.*)$/);
                if (mSys) {
                    if (!meta.municipioRaw && mSys[1].trim()) {
                        meta.municipioRaw = mSys[1].trim();
                        if (root && root.Parser && typeof root.Parser.resolveCanonicalMunicipio === 'function') {
                            const res = root.Parser.resolveCanonicalMunicipio(meta.municipioRaw, 'MA', []);
                            meta.municipio = res.municipio || meta.municipioRaw;
                            meta.uf = res.uf || 'MA';
                        } else {
                            const ufMatch = meta.municipioRaw.match(/^(.*?)\s+([A-Z]{2})$/);
                            if (ufMatch) {
                                meta.municipio = ufMatch[1].trim();
                                meta.uf = ufMatch[2];
                            } else {
                                meta.municipio = meta.municipioRaw;
                            }
                        }
                    }
                    if (!meta.codigoModulo && mSys[2].trim()) {
                        meta.codigoModulo = mSys[2].trim();
                    }
                }
                continue;
            }

            if (trimmed.includes('SINTESE DA PRODUCAO DO APAC')) {
                const mTitle = trimmed.match(/^(\d{2}\/\d{2}\/\d{4})\s+SINTESE DA PRODUCAO DO APAC\s*-\s*([A-Z]{3}\/\d{4})\s+(\d{2}:\d{2}:\d{2})/i);
                if (mTitle) {
                    if (!meta.dataGeracao) meta.dataGeracao = mTitle[1];
                    if (!meta.competencia) {
                        meta.competencia = mTitle[2].toUpperCase();
                        const [mmm, yyyy] = meta.competencia.split('/');
                        meta.ano = yyyy;
                        const mmNum = MONTH_NUM_MAP[mmm] || '01';
                        meta.competenciaIso = `${yyyy}-${mmNum}`;
                    }
                    if (!meta.horaGeracao) meta.horaGeracao = mTitle[3];
                }
                continue;
            }

            if (/^[\*\-]+$/.test(trimmed)) {
                continue;
            }

            // Continuação de APAC quebrada entre páginas
            const mCont = trimmed.match(/^APAC:\s*(\d{12,13}(?:-\d)?)\s+ANO\s+MES:\s*(\d{6})\s*-\s*CONTINUACAO$/i);
            if (mCont) {
                meta.totalContinuacoes++;
                const cleanNum = onlyDigits(mCont[1]);
                const target = apacByCleanNumber.get(cleanNum);
                if (target) {
                    currentApac = target;
                    currentApac.teveContinuacao = true;
                    inContinuation = true;
                    pushRaw(currentApac, line);
                }
                continue;
            }

            // Novo bloco de APAC
            const mExec = trimmed.match(/^Estab\.Exec\.\s*:\s*(\d+)\s*-\s*(.+)$/);
            if (mExec) {
                currentApac = createEmptyApac();
                currentApac.estabExecCnes = mExec[1].trim();
                currentApac.estabExecNome = mExec[2].trim();
                lastProfSection = '';
                inContinuation = false;
                apacs.push(currentApac);
                pushRaw(currentApac, line);
                continue;
            }

            if (!currentApac) continue;

            // Ignora cabeçalho repetido da tabela de procedimentos sem limpar os já extraídos
            if (/^SQ\s+PROC\./i.test(trimmed)) {
                pushRaw(currentApac, line);
                continue;
            }

            // Linha de procedimento SQ (01..99)
            const mProc = line.match(/^\s*(\d{2})\s+(\d{9}-\d)\s+(\S+)\s+(\d+)\s+(.*?)\s*([\d.]+,\d{2})\s+(\d+)\s+([\d.]+,\d{2})\s+(.+?)\s*$/);
            if (mProc) {
                const sq = mProc[1];
                const codigo = mProc[2];
                const cbo = mProc[3];
                const qtdPrz = Number(mProc[4]);
                const mid = parseMidColumns(mProc[5]);
                const vlPrz = parseBrMoney(mProc[6]);
                const qtdApvd = Number(mProc[7]);
                const vlApvd = parseBrMoney(mProc[8]);
                const situacao = mProc[9].trim().replace(/\s+/g, ' ');
                const qtdGlos = qtdPrz - qtdApvd;
                const vlGlos = round2(vlPrz - vlApvd);
                const aprovadoTotalmente = (qtdGlos === 0 && vlGlos === 0 && /APROVADO\s+TOTALMENTE/i.test(situacao));

                currentApac.procedimentos.push({
                    sq,
                    codigo,
                    codigoLimpo: onlyDigits(codigo),
                    cbo,
                    cboDescricao: '',
                    qtdApresentada: qtdPrz,
                    equipe: mid.equipe,
                    cnesTerceiro: mid.cnesTerceiro,
                    valApresentado: vlPrz,
                    qtdAprovada: qtdApvd,
                    valAprovado: vlApvd,
                    qtdGlosada: qtdGlos,
                    valGlosado: vlGlos,
                    situacao,
                    aprovadoTotalmente,
                    isPrincipal: sq === '01',
                    descricaoSigtap: '',
                    financiamento: '',
                    financiamentoLabel: '',
                    complexidade: '',
                    vlSaSigtap: 0,
                    sexoSigtap: ''
                });
                pushRaw(currentApac, line);
                continue;
            }

            // Linha de totalização da APAC
            const mTotal = line.match(/^\s+(\d+)\s+([\d.]+,\d{2})\s+(\d+)\s+([\d.]+,\d{2})\s*$/);
            if (mTotal && currentApac.procedimentos.length > 0) {
                currentApac.totalImpresso = {
                    qtdApresentada: Number(mTotal[1]),
                    valApresentado: parseBrMoney(mTotal[2]),
                    qtdAprovada: Number(mTotal[3]),
                    valAprovado: parseBrMoney(mTotal[4])
                };
                pushRaw(currentApac, line);
                continue;
            }

            // Se está em continuação, evita sobrescrever cabeçalho do paciente
            if (inContinuation) {
                continue;
            }

            pushRaw(currentApac, line);

            const mSolicEstab = trimmed.match(/^Estab\.Solic\.:\s*(\d*)\s*Numero da APAC Anterior\s*:\s*(\S*)\s*C\.Atend\.:\s*(.*)$/);
            if (mSolicEstab) {
                currentApac.estabSolicCnes = mSolicEstab[1].trim();
                currentApac.apacAnterior = mSolicEstab[2].trim();
                currentApac.caraterAtendimento = mSolicEstab[3].trim();
                continue;
            }

            const mApacId = trimmed.match(/^APAC:\s*(\d{12}-\d)\s+Validade:\s*(\d{2}\/\d{2}\/\d{4})\s*-\s*(\d{2}\/\d{2}\/\d{4})\s+Tipo:\s*(.+)$/);
            if (mApacId) {
                currentApac.numeroApac = mApacId[1].trim();
                currentApac.numeroApacLimpo = onlyDigits(currentApac.numeroApac);
                currentApac.validadeInicio = mApacId[2].trim();
                currentApac.validadeFim = mApacId[3].trim();
                currentApac.tipoApac = mApacId[4].trim();
                apacByCleanNumber.set(currentApac.numeroApacLimpo, currentApac);
                continue;
            }

            const mProcPrinc = trimmed.match(/^Proced\.Princ:\s*(.*)$/);
            if (mProcPrinc) {
                currentApac.procPrincipalResumo = mProcPrinc[1].trim();
                continue;
            }

            const mCmp = trimmed.match(/^Processamento:\s*(\S*)\s+Producao:\s*(\S*)\s+Serv\/Class:\s*(.*)$/);
            if (mCmp) {
                currentApac.competenciaProcessamento = mCmp[1].trim();
                currentApac.competenciaProducao = mCmp[2].trim();
                const sc = mCmp[3].trim();
                currentApac.servicoClassificacao = (sc === '/') ? '' : sc;
                continue;
            }

            const mMot = trimmed.match(/^Mot\.Saida\/Perm\.:\s*(.*?)\s+Dt\.\s*Alta\s*:\s*(.*)$/);
            if (mMot) {
                currentApac.motivoSaida = mMot[1].trim();
                currentApac.dataAlta = mMot[2].trim();
                continue;
            }

            const mPac = trimmed.match(/^Paciente\s*:\s*(\S+)\s*-\s*(.*)$/);
            if (mPac) {
                currentApac.paciente.documento = mPac[1].trim();
                currentApac.paciente.nome = mPac[2].trim();
                continue;
            }

            const mMae = trimmed.match(/^Mae\s*:\s*(.*?)\s+Nacion\.:\s*(.*)$/);
            if (mMae) {
                currentApac.paciente.mae = mMae[1].trim();
                currentApac.paciente.nacionalidade = mMae[2].trim();
                continue;
            }

            const mResp = trimmed.match(/^Responsavel:\s*(.*?)\s+Sexo\s*:\s*(\S*)\s+Dt\.Nasc\.:\s*(.*)$/);
            if (mResp) {
                currentApac.paciente.responsavel = mResp[1].trim();
                currentApac.paciente.sexo = mResp[2].trim().toUpperCase();
                currentApac.paciente.dataNascimento = mResp[3].trim();
                continue;
            }

            const mMun = trimmed.match(/^Municipio\s*:\s*(\d{6})?\s*(.*?)\s+CEP\s*:\s*(.*)$/);
            if (mMun) {
                currentApac.paciente.municipioCodigo = (mMun[1] || '').trim();
                currentApac.paciente.municipioNome = mMun[2].trim();
                currentApac.paciente.cep = mMun[3].trim();
                continue;
            }

            const mLogr = trimmed.match(/^Logradouro\s*:\s*(.*)$/);
            if (mLogr) {
                currentApac.paciente.logradouroTipo = mLogr[1].trim();
                continue;
            }

            const mEnd = trimmed.match(/^Endereco\s*:\s*(.*?)\s+Numero\s*:\s*(.*?)\s+Compl\.:\s*(.*)$/);
            if (mEnd) {
                currentApac.paciente.endereco = mEnd[1].trim();
                currentApac.paciente.numero = mEnd[2].trim();
                currentApac.paciente.complemento = mEnd[3].trim();
                continue;
            }

            const mBairro = trimmed.match(/^Bairro\s*:\s*(.*?)\s+Telefone\s*:\s*(.*)$/);
            if (mBairro) {
                currentApac.paciente.bairro = mBairro[1].trim();
                const telRaw = mBairro[2].trim();
                currentApac.paciente.telefone = onlyDigits(telRaw).length > 0 ? telRaw : '';
                continue;
            }

            const mEmail = trimmed.match(/^E-Mail\s*:\s*(.*?)\s+Raca:\s*(.*?)\s+Etnia:\s*(.*)$/);
            if (mEmail) {
                currentApac.paciente.email = mEmail[1].trim();
                currentApac.paciente.raca = mEmail[2].trim();
                currentApac.paciente.etnia = mEmail[3].trim();
                continue;
            }

            const mFonte = trimmed.match(/^Fonte\s+Or.amentaria\s*:\s*(.*)$/i);
            if (mFonte) {
                currentApac.fonteOrcamentaria = mFonte[1].trim();
                continue;
            }

            // Suporte preventivo a CIDs (APACs não-OCI)
            const mCid = trimmed.match(/^CID\s+(Principal|Secund[aá]rio|Causas?\s+Assoc\.?)\s*:\s*(.*)$/i);
            if (mCid) {
                const label = normalizeText(mCid[1]);
                const val = mCid[2].trim();
                if (label.startsWith('PRINCIPAL')) currentApac.cidPrincipal = val;
                else if (label.startsWith('SECUND')) currentApac.cidSecundario = val;
                else currentApac.cidCausasAssociadas = val;
                continue;
            }

            const mMedSol = trimmed.match(/^MEDICO SOLICITANTE:\s*(.*)$/);
            if (mMedSol) {
                currentApac.profissionais.solicitanteNome = mMedSol[1].trim();
                lastProfSection = 'SOLICITANTE';
                continue;
            }

            const mAut = trimmed.match(/^AUTORIZADOR:\s*(.*)$/);
            if (mAut) {
                currentApac.profissionais.autorizadorNome = mAut[1].trim();
                lastProfSection = 'AUTORIZADOR';
                continue;
            }

            const mCnsLine = trimmed.match(/^CNS:\s*(\S*)(?:\s+COD\.ORG\.EMISSOR\s*:\s*(\S*))?/);
            if (mCnsLine) {
                if (lastProfSection === 'SOLICITANTE') {
                    currentApac.profissionais.solicitanteCns = onlyDigits(mCnsLine[1]);
                } else if (lastProfSection === 'AUTORIZADOR') {
                    currentApac.profissionais.autorizadorCns = onlyDigits(mCnsLine[1]);
                    if (mCnsLine[2]) currentApac.profissionais.orgaoEmissor = mCnsLine[2].trim();
                }
                continue;
            }

            const mExecProf = trimmed.match(/^CNS Profiss\.Executante:\s*(\S*)\s+INE:\s*(.*?)\s*Rms:\s*(\S+)\s+(\d{2}\/\d{2}\/\d{4})/);
            if (mExecProf) {
                currentApac.profissionais.executanteCns = onlyDigits(mExecProf[1]);
                currentApac.profissionais.ine = mExecProf[2].trim();
                currentApac.remessaNumero = mExecProf[3].trim();
                currentApac.remessaData = mExecProf[4].trim();
                continue;
            }

            const mExecProfAlt = trimmed.match(/^CNS Profiss\.Executante:\s*(\S*)(?:\s+INE:\s*(.*))?$/);
            if (mExecProfAlt) {
                currentApac.profissionais.executanteCns = onlyDigits(mExecProfAlt[1]);
                if (mExecProfAlt[2]) currentApac.profissionais.ine = mExecProfAlt[2].trim();
                continue;
            }
        }

        // Finaliza cálculos, SIGTAP e CNES
        apacs.forEach(a => finalizeApacRecord(a, sigtapLookup, cboLookup, cnesLookup));
        assignCanonicalProfessionalNames(apacs);

        const id = [
            normalizeText(meta.municipio || 'MUN').replace(/[^A-Z0-9]/g, '_'),
            meta.competenciaIso || 'SEM_COMP',
            (meta.dataGeracao || '').replace(/\//g, ''),
            (meta.horaGeracao || '').replace(/:/g, ''),
            apacs.length
        ].join('__');

        const lote = {
            id,
            meta,
            apacs,
            resumo: buildResumo(apacs, meta),
            auditoria: { resumoPorSeveridade: { CRITICA: 0, ALTA: 0, MEDIA: 0, INFO: 0 }, achados: [] },
            agregacoes: {}
        };

        lote.auditoria = auditApacDataset(lote);
        lote.apacs.forEach(a => { a.searchIndex = buildApacSearchIndex(a); });
        lote.agregacoes = buildAggregations(lote.apacs);
        lote.meta.estabelecimentos = (lote.agregacoes.porEstabelecimento || []).map(e => ({
            cnes: e.cnes,
            nome: e.nome,
            qtdApacs: e.qtdApacs,
            valAprovado: e.valAprovado,
            valGlosado: e.valGlosado
        }));

        return lote;
    }

    /**
     * Filtra APACs por texto livre (em todos os campos) + filtros estruturados combinados.
     */
    function filterApacs(apacs, filters = {}) {
        const list = Array.isArray(apacs) ? apacs : [];
        const queryTokens = normalizeSearch(filters.query || '')
            .split(' ')
            .filter(Boolean);

        return list.filter(a => {
            if (filters.estabExec && filters.estabExec !== 'all' && a.estabExecCnes !== filters.estabExec) {
                return false;
            }
            if (filters.tipoOci === 'oci' && !a.isOci) return false;
            if (filters.tipoOci === 'convencional' && a.isOci) return false;
            if (filters.procPrincipal && filters.procPrincipal !== 'all' && a.procPrincipalCodigoLimpo !== filters.procPrincipal) {
                return false;
            }
            if (filters.executanteCns && filters.executanteCns !== 'all' && a.profissionais.executanteCns !== filters.executanteCns) {
                return false;
            }
            if (filters.remessa && filters.remessa !== 'all' && a.remessaNumero !== filters.remessa) {
                return false;
            }
            if (filters.sexo && filters.sexo !== 'all' && a.paciente.sexo !== filters.sexo) {
                return false;
            }
            if (filters.municipioPaciente && filters.municipioPaciente !== 'all' && a.paciente.municipioCodigo !== filters.municipioPaciente) {
                return false;
            }
            if (filters.situacao === 'aprovado' && a.situacaoGeral !== 'APROVADO TOTALMENTE') {
                return false;
            }
            if (filters.situacao === 'glosado' && a.situacaoGeral === 'APROVADO TOTALMENTE') {
                return false;
            }
            if (filters.alertaCodigo && filters.alertaCodigo !== 'all') {
                const hasAlert = (a.alertas || []).some(al => al.codigo === filters.alertaCodigo);
                if (!hasAlert) return false;
            }
            if (queryTokens.length > 0) {
                const idx = a.searchIndex || buildApacSearchIndex(a);
                for (let i = 0; i < queryTokens.length; i++) {
                    if (!idx.includes(queryTokens[i])) return false;
                }
            }
            return true;
        });
    }

    /**
     * Consolida múltiplos lotes em uma visão unificada sem perder alertas ou agregações.
     */
    function consolidateLotes(lotes) {
        const list = Array.isArray(lotes) ? lotes : [];
        if (list.length === 0) return null;
        if (list.length === 1) return list[0];

        const mergedApacs = [];
        let totalPaginas = 0;
        let totalContinuacoes = 0;
        let cnesDisponivel = false;
        const competencias = new Set();

        list.forEach(l => {
            if (!l) return;
            totalPaginas += Number(l.meta?.totalPaginas || 0);
            totalContinuacoes += Number(l.meta?.totalContinuacoes || 0);
            if (l.meta?.cnesBaseDisponivel) cnesDisponivel = true;
            if (l.meta?.competencia) competencias.add(l.meta.competencia);
            (l.apacs || []).forEach(a => mergedApacs.push(a));
        });

        const firstMeta = list[0].meta || {};
        const meta = {
            fileName: `${list.length} lotes consolidados`,
            bdsia: Array.from(new Set(list.map(l => l.meta?.bdsia).filter(Boolean))).join(', '),
            codigoModulo: firstMeta.codigoModulo || 'SAS/DATASUS/0570',
            municipio: firstMeta.municipio || '',
            uf: firstMeta.uf || 'MA',
            competencia: Array.from(competencias).join(' · '),
            competenciaIso: 'CONSOLIDADO',
            ano: firstMeta.ano || '',
            dataGeracao: '',
            horaGeracao: '',
            totalPaginas,
            totalContinuacoes,
            cnesBaseDisponivel: cnesDisponivel
        };

        const consolidated = {
            id: '__all__',
            meta,
            apacs: mergedApacs,
            resumo: buildResumo(mergedApacs, meta),
            auditoria: { resumoPorSeveridade: { CRITICA: 0, ALTA: 0, MEDIA: 0, INFO: 0 }, achados: [] },
            agregacoes: {}
        };
        consolidated.auditoria = auditApacDataset(consolidated);
        consolidated.apacs.forEach(a => { a.searchIndex = buildApacSearchIndex(a); });
        consolidated.agregacoes = buildAggregations(consolidated.apacs);
        consolidated.meta.estabelecimentos = (consolidated.agregacoes.porEstabelecimento || []).map(e => ({
            cnes: e.cnes,
            nome: e.nome,
            qtdApacs: e.qtdApacs,
            valAprovado: e.valAprovado,
            valGlosado: e.valGlosado
        }));
        return consolidated;
    }

    /**
     * Compara o faturamento real das OCIs (PMAE / FAEC) contra a simulação
     * de quanto renderia se cada exame e consulta secundária fosse cobrado
     * individualmente pela tabela SIGTAP (BPA / MAC), além do cruzamento opcional
     * com a produção individual BPA carregada no ARGOS.
     */
    function buildOciVsIndividualComparison(apacs, options = {}) {
        const list = Array.isArray(apacs) ? apacs : [];
        const unitOverrides = (options && options.unitOverrides) || {};
        const bpaData = (options && options.bpaData) || null;
        const sigtapLookup = makeDefaultSigtapLookup(options && options.sigtapLookup);

        const GRUPO_LABELS = {
            '01': 'Ações de Promoção e Prevenção (Grupo 01)',
            '02': 'Procedimentos com Finalidade Diagnóstica / Exames (Grupo 02)',
            '03': 'Consultas e Procedimentos Clínicos (Grupo 03)',
            '04': 'Procedimentos Cirúrgicos (Grupo 04)',
            '05': 'Transplantes (Grupo 05)',
            '06': 'Medicamentos (Grupo 06)',
            '07': 'Órteses, Próteses e Materiais (Grupo 07)',
            '08': 'Ações Complementares (Grupo 08)'
        };

        let ociApacsCount = 0;
        let convApacsCount = 0;
        let totalOciFaturado = 0;
        let totalIndividualEquivalente = 0;
        let totalSigtapBaseOci = 0;
        let alivioTetoMac = 0;

        const pacoteMap = new Map();
        const exameMap = new Map();
        const execMap = new Map();
        const estabMap = new Map();
        const dailyMap = new Map();
        const categoriaIndividualMap = new Map();

        const getUnitIndividual = (procItem) => {
            const clean = procItem.codigoLimpo || onlyDigits(procItem.codigo);
            if (unitOverrides[clean] !== undefined && unitOverrides[clean] !== null && unitOverrides[clean] !== '') {
                const ov = Number(unitOverrides[clean]);
                if (Number.isFinite(ov) && ov >= 0) return round2(ov);
            }
            if (Number(procItem.vlSaSigtap || 0) > 0) return round2(procItem.vlSaSigtap);
            const sig = sigtapLookup(clean);
            if (sig && Number(sig.vl_sa || 0) > 0) return round2(sig.vl_sa);
            return 0;
        };

        list.forEach((a) => {
            if (a.isOci) ociApacsCount++;
            else convApacsCount++;

            const procs = Array.isArray(a.procedimentos) ? a.procedimentos : [];
            const principal = procs.find(p => p.isPrincipal) || procs[0] || null;
            const secs = procs.filter(p => !p.isPrincipal);

            const valOciApac = round2(a.totalAprovadoVal || 0);
            let valIndApac = 0;

            if (a.isOci && secs.length > 0) {
                secs.forEach((sp) => {
                    const clean = sp.codigoLimpo || onlyDigits(sp.codigo);
                    const sig = sigtapLookup(clean);
                    const vlSaSig = Number(sp.vlSaSigtap || (sig && sig.vl_sa) || 0);
                    const vlUnitAplicado = getUnitIndividual(sp);
                    const qtdExec = Number(sp.qtdAprovada || sp.qtdApresentada || 0);
                    const valItemInd = round2(qtdExec * vlUnitAplicado);
                    valIndApac = round2(valIndApac + valItemInd);

                    const grp = clean.slice(0, 2);
                    const grpLabel = GRUPO_LABELS[grp] || `Outros Procedimentos (Grupo ${grp || '??'})`;
                    categoriaIndividualMap.set(grpLabel, round2((categoriaIndividualMap.get(grpLabel) || 0) + valItemInd));

                    if (!exameMap.has(clean)) {
                        exameMap.set(clean, {
                            codigo: sp.codigo,
                            codigoLimpo: clean,
                            descricao: sp.descricaoSigtap || (sig && sig.nome) || sp.codigo,
                            grupo: grp,
                            grupoLabel: grpLabel,
                            financiamentoLabel: sp.financiamentoLabel || (sig && FINANCIAMENTO_LABELS[sig.financiamento]) || 'MAC',
                            qtdExecutada: 0,
                            valUnitarioSigtap: round2(vlSaSig),
                            valUnitarioAplicado: round2(vlUnitAplicado),
                            totalSeIndividual: 0,
                            totalDentroOci: 0,
                            diferencaAbsorvida: 0
                        });
                    }
                    const ex = exameMap.get(clean);
                    ex.qtdExecutada += qtdExec;
                    ex.totalSeIndividual = round2(ex.totalSeIndividual + valItemInd);
                    ex.totalDentroOci = round2(ex.totalDentroOci + Number(sp.valAprovado || 0));
                    ex.diferencaAbsorvida = round2(ex.totalSeIndividual - ex.totalDentroOci);
                });
            } else {
                // APAC convencional (não-OCI): mantém paridade com o faturado para não distorcer lotes mistos
                valIndApac = valOciApac;
            }

            const sigBaseUnit = Number(a.valTabelaSigtap || (principal && principal.vlSaSigtap) || 0);
            const valBaseApac = round2(sigBaseUnit * Number((principal && (principal.qtdAprovada || principal.qtdApresentada)) || 1));

            totalOciFaturado = round2(totalOciFaturado + valOciApac);
            totalIndividualEquivalente = round2(totalIndividualEquivalente + valIndApac);
            totalSigtapBaseOci = round2(totalSigtapBaseOci + valBaseApac);
            if (a.isOci && a.financiamentoCodigo && a.financiamentoCodigo !== '06') {
                alivioTetoMac = round2(alivioTetoMac + valIndApac);
            } else if (a.isOci && !a.financiamentoCodigo) {
                alivioTetoMac = round2(alivioTetoMac + valIndApac);
            }

            // Agrupamento por Pacote OCI
            const ppKey = a.procPrincipalCodigoLimpo || a.procPrincipalResumo || 'SEM_CODIGO';
            if (!pacoteMap.has(ppKey)) {
                pacoteMap.set(ppKey, {
                    codigo: a.procPrincipalCodigo || ppKey,
                    codigoLimpo: a.procPrincipalCodigoLimpo || '',
                    descricao: a.procPrincipalDescricaoSigtap || a.procPrincipalResumo || ppKey,
                    ociSigla: a.ociSigla || '',
                    isOci: Boolean(a.isOci),
                    financiamentoLabel: a.financiamentoLabel || '',
                    qtdApacs: 0,
                    totalOci: 0,
                    totalIndividual: 0,
                    totalSigtapBaseOci: 0,
                    itensSecSet: new Map()
                });
            }
            const pk = pacoteMap.get(ppKey);
            pk.qtdApacs++;
            pk.totalOci = round2(pk.totalOci + valOciApac);
            pk.totalIndividual = round2(pk.totalIndividual + valIndApac);
            pk.totalSigtapBaseOci = round2(pk.totalSigtapBaseOci + valBaseApac);
            secs.forEach((sp) => {
                const c = sp.codigo;
                if (!pk.itensSecSet.has(c)) {
                    pk.itensSecSet.set(c, { codigo: c, valUnit: getUnitIndividual(sp), nome: sp.descricaoSigtap || c });
                }
            });

            // Agrupamento por Executante
            const exKey = a.profissionais.executanteCns || 'SEM_CNS';
            if (!execMap.has(exKey)) {
                execMap.set(exKey, {
                    cns: a.profissionais.executanteCns || '',
                    nome: a.profissionais.executanteNome || a.profissionais.executanteCns || 'Não identificado',
                    qtdApacs: 0,
                    totalOci: 0,
                    totalIndividual: 0
                });
            }
            const exProf = execMap.get(exKey);
            exProf.qtdApacs++;
            exProf.totalOci = round2(exProf.totalOci + valOciApac);
            exProf.totalIndividual = round2(exProf.totalIndividual + valIndApac);

            // Agrupamento por Estabelecimento
            const esKey = a.estabExecCnes || 'SEM_CNES';
            if (!estabMap.has(esKey)) {
                estabMap.set(esKey, {
                    cnes: a.estabExecCnes || '',
                    nome: a.estabExecNome || 'Estabelecimento não identificado',
                    qtdApacs: 0,
                    totalOci: 0,
                    totalIndividual: 0
                });
            }
            const es = estabMap.get(esKey);
            es.qtdApacs++;
            es.totalOci = round2(es.totalOci + valOciApac);
            es.totalIndividual = round2(es.totalIndividual + valIndApac);

            // Série diária por Data de Alta (para curva spline acumulada)
            const dKey = a.dataAlta || a.competenciaProducao || 'Sem data';
            if (!dailyMap.has(dKey)) {
                const dt = parseBrDate(a.dataAlta);
                dailyMap.set(dKey, {
                    data: dKey,
                    labelCurta: dt ? dKey.slice(0, 5) : dKey,
                    sortKey: dt ? dt.toISOString().slice(0, 10) : '9999-99-99',
                    qtdDia: 0,
                    ociDia: 0,
                    indDia: 0
                });
            }
            const dm = dailyMap.get(dKey);
            dm.qtdDia++;
            dm.ociDia = round2(dm.ociDia + valOciApac);
            dm.indDia = round2(dm.indDia + valIndApac);
        });

        const diferencaLiquida = round2(totalOciFaturado - totalIndividualEquivalente);
        const diferencaPct = totalIndividualEquivalente > 0
            ? round2((diferencaLiquida / totalIndividualEquivalente) * 100)
            : 0;
        const multiplicador = totalIndividualEquivalente > 0
            ? round2(totalOciFaturado / totalIndividualEquivalente)
            : 0;
        const diferencaVsBaseSigtap = round2(totalOciFaturado - totalSigtapBaseOci);

        const nApacs = list.length || 1;
        const unitOciMedio = list.length ? round2(totalOciFaturado / nApacs) : 0;
        const unitIndividualMedio = list.length ? round2(totalIndividualEquivalente / nApacs) : 0;
        const unitSigtapBaseMedio = list.length ? round2(totalSigtapBaseOci / nApacs) : 0;
        const unitDiferencaMedia = round2(unitOciMedio - unitIndividualMedio);

        const porPacoteOci = Array.from(pacoteMap.values()).map((pk) => {
            const difTotal = round2(pk.totalOci - pk.totalIndividual);
            const difPct = pk.totalIndividual > 0 ? round2((difTotal / pk.totalIndividual) * 100) : 0;
            const unitOci = pk.qtdApacs > 0 ? round2(pk.totalOci / pk.qtdApacs) : 0;
            const unitInd = pk.qtdApacs > 0 ? round2(pk.totalIndividual / pk.qtdApacs) : 0;
            const unitBase = pk.qtdApacs > 0 ? round2(pk.totalSigtapBaseOci / pk.qtdApacs) : 0;
            const itensResumo = Array.from(pk.itensSecSet.values())
                .map(i => `${i.codigo} (R$ ${i.valUnit.toFixed(2).replace('.', ',')})`)
                .join(' + ');
            return {
                codigo: pk.codigo,
                codigoLimpo: pk.codigoLimpo,
                descricao: pk.descricao,
                ociSigla: pk.ociSigla,
                isOci: pk.isOci,
                financiamentoLabel: pk.financiamentoLabel,
                qtdApacs: pk.qtdApacs,
                itensSecundariosResumo: itensResumo,
                unitOci,
                unitIndividual: unitInd,
                unitSigtapBaseOci: unitBase,
                unitDiferenca: round2(unitOci - unitInd),
                totalOci: pk.totalOci,
                totalIndividual: pk.totalIndividual,
                totalSigtapBaseOci: pk.totalSigtapBaseOci,
                diferencaTotal: difTotal,
                diferencaPct: difPct
            };
        }).sort((a, b) => b.totalOci - a.totalOci);

        // Cruzamento opcional com Produção Individual BPA carregada no FPA-ARGOS
        const bpaByProc = new Map();
        const bpaCnesSet = new Set();
        let bpaTotalQtd = 0;
        let bpaTotalVal = 0;
        const targetExamCodes = new Set(Array.from(exameMap.keys()));

        if (bpaData && Array.isArray(bpaData.linhas) && bpaData.linhas.length > 0) {
            bpaData.linhas.forEach((ln) => {
                if (!ln) return;
                const cod = onlyDigits(ln.proc);
                if (!cod || !targetExamCodes.has(cod)) return;
                const q = Number(ln.qtdAprovada || 0);
                const v = round2(ln.valAprovado || 0);
                if (!bpaByProc.has(cod)) bpaByProc.set(cod, { qtd: 0, val: 0, unidades: new Set() });
                const entry = bpaByProc.get(cod);
                entry.qtd += q;
                entry.val = round2(entry.val + v);
                if (ln.uCnes) {
                    entry.unidades.add(String(ln.uCnes));
                    bpaCnesSet.add(String(ln.uCnes));
                }
                bpaTotalQtd += q;
                bpaTotalVal = round2(bpaTotalVal + v);
            });
        } else if (bpaData && Array.isArray(bpaData.procedimentos) && bpaData.procedimentos.length > 0) {
            bpaData.procedimentos.forEach((pr) => {
                if (!pr) return;
                const cod = onlyDigits(pr.codigo);
                if (!cod || !targetExamCodes.has(cod)) return;
                const q = Number(pr.qtdAprovada || 0);
                const v = round2(pr.valAprovado || 0);
                bpaByProc.set(cod, { qtd: q, val: v, unidades: new Set(Object.keys(pr.valoresPorUnidade || {})) });
                bpaTotalQtd += q;
                bpaTotalVal = round2(bpaTotalVal + v);
            });
        }

        const porExameIndividual = Array.from(exameMap.values()).map((ex) => {
            const bpaInfo = bpaByProc.get(ex.codigoLimpo);
            return {
                ...ex,
                bpaQtdAprovada: bpaInfo ? bpaInfo.qtd : 0,
                bpaValAprovado: bpaInfo ? bpaInfo.val : 0,
                bpaUnidadesCount: bpaInfo ? bpaInfo.unidades.size : 0
            };
        }).sort((a, b) => b.totalSeIndividual - a.totalSeIndividual);

        const porExecutante = Array.from(execMap.values()).map((ex) => {
            const dif = round2(ex.totalOci - ex.totalIndividual);
            const pct = ex.totalIndividual > 0 ? round2((dif / ex.totalIndividual) * 100) : 0;
            return {
                ...ex,
                diferencaLiquida: dif,
                diferencaPct: pct
            };
        }).sort((a, b) => b.totalOci - a.totalOci);

        const porEstabelecimento = Array.from(estabMap.values()).map((es) => {
            const dif = round2(es.totalOci - es.totalIndividual);
            const pct = es.totalIndividual > 0 ? round2((dif / es.totalIndividual) * 100) : 0;
            return {
                ...es,
                diferencaLiquida: dif,
                diferencaPct: pct
            };
        }).sort((a, b) => b.totalOci - a.totalOci);

        const composicaoFinanceira = Array.from(categoriaIndividualMap.entries())
            .map(([label, valor]) => ({ label, valor, tipo: 'individual' }));
        if (diferencaLiquida !== 0) {
            composicaoFinanceira.push({
                label: 'Prêmio / Incentivo Pacote OCI (Grupo 09)',
                valor: diferencaLiquida,
                tipo: 'premio_oci'
            });
        }

        const proporcaoIndividualPct = totalOciFaturado > 0
            ? round2((totalIndividualEquivalente / totalOciFaturado) * 100)
            : 0;

        let runQtd = 0;
        let runOci = 0;
        let runInd = 0;
        const serieAcumuladaDiaria = Array.from(dailyMap.values())
            .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
            .map((d) => {
                runQtd += d.qtdDia;
                runOci = round2(runOci + d.ociDia);
                runInd = round2(runInd + d.indDia);
                return {
                    data: d.data,
                    labelCurta: d.labelCurta,
                    qtdDia: d.qtdDia,
                    qtdAcumulada: runQtd,
                    ociDia: d.ociDia,
                    indDia: d.indDia,
                    ociAcumulado: runOci,
                    indAcumulado: runInd,
                    ganhoAcumulado: round2(runOci - runInd)
                };
            });

        // Equação unitária para a faixa didática (agrupa itens secundários pelo papel clínico / grupo)
        const eqItemsMap = new Map();
        const ociPackages = porPacoteOci.filter(p => p.isOci);
        const refPackages = ociPackages.length ? ociPackages : porPacoteOci;
        const totalRefApacs = refPackages.reduce((s, p) => s + p.qtdApacs, 0) || 1;
        // Extrai composição por grupo dentro dos exames secundários ponderada pela quantidade de APACs
        porExameIndividual.forEach((ex) => {
            const contribUnit = round2(ex.totalSeIndividual / totalRefApacs);
            const roleKey = `${ex.grupo}|${ex.valUnitarioAplicado}`;
            if (!eqItemsMap.has(roleKey)) {
                eqItemsMap.set(roleKey, {
                    codigos: [],
                    nomes: [],
                    valUnitario: ex.valUnitarioAplicado,
                    contribUnit: 0
                });
            }
            const item = eqItemsMap.get(roleKey);
            item.codigos.push(ex.codigo);
            item.nomes.push(ex.descricao);
            item.contribUnit = round2(item.contribUnit + contribUnit);
        });
        const equacaoItens = Array.from(eqItemsMap.values()).map((it) => {
            let nomeCurto = it.nomes[0] || it.codigos[0];
            if (it.nomes.length > 1) {
                const firstWord = (it.nomes[0] || '').split(' ')[0];
                const allSamePrefix = it.nomes.every(n => n.startsWith(firstWord));
                nomeCurto = allSamePrefix
                    ? `${firstWord} (${it.codigos.length} tipos)`
                    : it.nomes.slice(0, 2).join(' / ');
            } else if (nomeCurto.length > 28) {
                nomeCurto = nomeCurto.slice(0, 28) + '…';
            }
            return {
                codigo: it.codigos.join(' / '),
                nomeCurto,
                valUnitario: it.valUnitario,
                contribUnit: it.contribUnit
            };
        });

        const equacaoUnitaria = {
            itensIndividuais: equacaoItens,
            somaIndividualUnit: unitIndividualMedio,
            valorOciUnit: unitOciMedio,
            diferencaUnit: unitDiferencaMedia,
            diferencaPct,
            pacotesCodigos: refPackages.map(p => p.codigo)
        };

        return {
            totalApacs: list.length,
            ociApacsCount,
            convApacsCount,
            totalOciFaturado,
            totalIndividualEquivalente,
            totalSigtapBaseOci,
            diferencaLiquida,
            diferencaPct,
            multiplicador,
            diferencaVsBaseSigtap,
            alivioTetoMac,
            proporcaoIndividualPct,
            unitOciMedio,
            unitIndividualMedio,
            unitSigtapBaseMedio,
            unitDiferencaMedia,
            serieAcumuladaDiaria,
            equacaoUnitaria,
            composicaoFinanceira,
            porPacoteOci,
            porExameIndividual,
            porExecutante,
            porEstabelecimento,
            bpaCruzamento: {
                disponivel: Boolean(bpaData && ((Array.isArray(bpaData.linhas) && bpaData.linhas.length > 0) || (Array.isArray(bpaData.procedimentos) && bpaData.procedimentos.length > 0))),
                competencia: (bpaData && bpaData.competencia) || '',
                municipio: (bpaData && bpaData.municipio) || '',
                totalQtdNoBpa: bpaTotalQtd,
                totalValNoBpa: bpaTotalVal,
                unidadesNoBpa: bpaCnesSet.size
            }
        };
    }

    function canViewApacFiles(user) {
        if (!user || typeof user !== 'object') return false;
        return Boolean(String(user.username || user.email || user.name || '').trim());
    }

    function canManageApacFiles(user) {
        if (!user || typeof user !== 'object') return false;
        const uname = String(user.username || '').trim().toLowerCase();
        const name = String(user.name || '').trim().toLowerCase();
        const role = String(user.role || '').trim().toUpperCase();
        return role === 'ADM' || uname === 'airton' || uname === 'francileide' || name === 'francileide';
    }

    function uint8ToBase64(input) {
        const u8 = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
        if (typeof Buffer !== 'undefined') {
            return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
        }
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < u8.length; i += chunk) {
            binary += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
        }
        return btoa(binary);
    }

    function base64ToUint8(b64) {
        const clean = String(b64 || '').replace(/\s+/g, '');
        if (!clean) return new Uint8Array(0);
        if (typeof Buffer !== 'undefined') {
            const buf = Buffer.from(clean, 'base64');
            return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        }
        const binary = atob(clean);
        const u8 = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            u8[i] = binary.charCodeAt(i);
        }
        return u8;
    }

    function decodeLatin1Bytes(input) {
        const u8 = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
        if (typeof TextDecoder !== 'undefined') {
            try {
                return new TextDecoder('iso-8859-1').decode(u8);
            } catch (e) {}
        }
        let out = '';
        const chunk = 0x8000;
        for (let i = 0; i < u8.length; i += chunk) {
            out += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
        }
        return out;
    }

    const WIN1252_REVERSE = {
        0x20AC: 0x80, 0x201A: 0x82, 0x0192: 0x83, 0x201E: 0x84, 0x2026: 0x85, 0x2020: 0x86,
        0x2021: 0x87, 0x02C6: 0x88, 0x2030: 0x89, 0x0160: 0x8A, 0x2039: 0x8B, 0x0152: 0x8C,
        0x017D: 0x8E, 0x2018: 0x91, 0x2019: 0x92, 0x201C: 0x93, 0x201D: 0x94, 0x2022: 0x95,
        0x2013: 0x96, 0x2014: 0x97, 0x02DC: 0x98, 0x2122: 0x99, 0x0161: 0x9A, 0x203A: 0x9B,
        0x0153: 0x9C, 0x017E: 0x9E, 0x0178: 0x9F
    };

    function textToLatin1Base64(rawText) {
        const s = String(rawText || '');
        const u8 = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) {
            const code = s.charCodeAt(i);
            u8[i] = code <= 0xFF ? code : (WIN1252_REVERSE[code] || 0x3F);
        }
        return uint8ToBase64(u8);
    }

    function computeApacFingerprint(lote) {
        if (!lote || typeof lote !== 'object') return '';
        if (lote.meta && lote.meta.fingerprint) return String(lote.meta.fingerprint);
        const meta = lote.meta || {};
        const res = lote.resumo || {};
        const estabs = (meta.estabelecimentos && meta.estabelecimentos.length)
            ? meta.estabelecimentos
            : (lote.agregacoes && lote.agregacoes.porEstabelecimento) || [];
        const cnes = String(meta.cnesPrincipal || (estabs[0] && estabs[0].cnes) || '0000000').replace(/\D/g, '') || '0000000';
        const compIso = String(meta.competenciaIso || meta.competencia || 'SEM_COMP').replace(/[^0-9A-Za-z-]/g, '');
        const bdsia = String(meta.bdsia || 'SIA').replace(/[^0-9A-Za-z._-]/g, '');
        const total = Number(res.totalApacs || (Array.isArray(lote.apacs) ? lote.apacs.length : 0) || 0);
        const val = round2(res.valAprovado || 0).toFixed(2);
        return `APAC_${compIso}_${bdsia}_${cnes}_${total}_${val}`;
    }

    function mergeCloudAndLocalCatalog(cloudList, localLotes) {
        const cloudArr = Array.isArray(cloudList) ? cloudList : [];
        const localArr = Array.isArray(localLotes) ? localLotes : [];

        const localByFp = new Map();
        localArr.forEach((l) => {
            const fp = computeApacFingerprint(l);
            if (fp) localByFp.set(fp, l);
        });

        const matchedLocalIds = new Set();
        const items = [];

        cloudArr.forEach((c) => {
            if (!c) return;
            const fp = String(c.fingerprint || '');
            const localMatch = (fp && localByFp.get(fp))
                || localArr.find(l => l.meta && l.meta.cloudId && l.meta.cloudId === c.id)
                || null;
            if (localMatch) matchedLocalIds.add(localMatch.id);

            const cloudTs = String(c.atualizado_em || c.importado_em || '');
            const localTs = String((localMatch && localMatch.meta && localMatch.meta.cloudUpdatedAt) || '');
            const isOutdated = Boolean(localMatch && cloudTs && localTs && cloudTs > localTs);

            const estabs = Array.isArray(c.estabelecimentos) && c.estabelecimentos.length
                ? c.estabelecimentos
                : (localMatch && localMatch.meta && localMatch.meta.estabelecimentos) || [];

            items.push({
                key: fp || String(c.id),
                fingerprint: fp,
                cloudId: c.id,
                localLoteId: localMatch ? localMatch.id : null,
                syncStatus: localMatch ? (isOutdated ? 'outdated_local' : 'synced') : 'cloud_only',
                canUploadToCloud: false,
                nomeArquivo: c.nome_arquivo || (localMatch && localMatch.meta && localMatch.meta.fileName) || 'Arquivo APAC',
                tamanhoBytes: Number(c.tamanho_bytes || (localMatch && localMatch.meta && localMatch.meta.tamanhoBytes) || 0),
                municipio: c.municipio_nome || (localMatch && localMatch.meta && localMatch.meta.municipio) || '',
                uf: c.uf || (localMatch && localMatch.meta && localMatch.meta.uf) || '',
                cnesPrincipal: c.cnes_principal || (estabs[0] && estabs[0].cnes) || '',
                estabelecimentos: estabs,
                competencia: c.competencia || (localMatch && localMatch.meta && localMatch.meta.competencia) || '',
                competenciaIso: c.competencia_iso || (localMatch && localMatch.meta && localMatch.meta.competenciaIso) || '',
                bdsia: c.bdsia || (localMatch && localMatch.meta && localMatch.meta.bdsia) || '',
                dataGeracao: c.data_geracao || (localMatch && localMatch.meta && localMatch.meta.dataGeracao) || '',
                horaGeracao: c.hora_geracao || (localMatch && localMatch.meta && localMatch.meta.horaGeracao) || '',
                totalPaginas: Number(c.total_paginas ?? (localMatch && localMatch.meta && localMatch.meta.totalPaginas) ?? 0),
                totalContinuacoes: Number(c.total_continuacoes ?? (localMatch && localMatch.meta && localMatch.meta.totalContinuacoes) ?? 0),
                totalApacs: Number(c.total_apacs ?? (localMatch && localMatch.resumo && localMatch.resumo.totalApacs) ?? 0),
                totalProcedimentos: Number(c.total_procedimentos ?? (localMatch && localMatch.resumo && localMatch.resumo.totalProcedimentos) ?? 0),
                valAprovado: Number(c.val_aprovado ?? (localMatch && localMatch.resumo && localMatch.resumo.valAprovado) ?? 0),
                valGlosado: Number(c.val_glosado ?? (localMatch && localMatch.resumo && localMatch.resumo.valGlosado) ?? 0),
                integridadeFalhas: Number(c.integridade_falhas ?? (localMatch && localMatch.resumo && localMatch.resumo.integridadeFalhas) ?? 0),
                importadoPorUsername: c.importado_por_username || '',
                importadoPorNome: c.importado_por_nome || c.importado_por_username || 'Equipe ARGOS',
                importadoEm: c.importado_em || '',
                atualizadoEm: c.atualizado_em || c.importado_em || '',
                localLote: localMatch
            });
        });

        localArr.forEach((l) => {
            if (!l || matchedLocalIds.has(l.id)) return;
            const fp = computeApacFingerprint(l);
            const meta = l.meta || {};
            const res = l.resumo || {};
            const estabs = (meta.estabelecimentos && meta.estabelecimentos.length)
                ? meta.estabelecimentos
                : (l.agregacoes && l.agregacoes.porEstabelecimento) || [];
            items.push({
                key: fp || l.id,
                fingerprint: fp,
                cloudId: null,
                localLoteId: l.id,
                syncStatus: 'local_only',
                canUploadToCloud: Boolean(l._rawBase64),
                nomeArquivo: meta.fileName || 'Arquivo APAC',
                tamanhoBytes: Number(meta.tamanhoBytes || 0),
                municipio: meta.municipio || '',
                uf: meta.uf || '',
                cnesPrincipal: meta.cnesPrincipal || (estabs[0] && estabs[0].cnes) || '',
                estabelecimentos: estabs,
                competencia: meta.competencia || '',
                competenciaIso: meta.competenciaIso || '',
                bdsia: meta.bdsia || '',
                dataGeracao: meta.dataGeracao || '',
                horaGeracao: meta.horaGeracao || '',
                totalPaginas: Number(meta.totalPaginas || 0),
                totalContinuacoes: Number(meta.totalContinuacoes || 0),
                totalApacs: Number(res.totalApacs || 0),
                totalProcedimentos: Number(res.totalProcedimentos || 0),
                valAprovado: Number(res.valAprovado || 0),
                valGlosado: Number(res.valGlosado || 0),
                integridadeFalhas: Number(res.integridadeFalhas || 0),
                importadoPorUsername: meta.importadoPorUsername || '',
                importadoPorNome: meta.importadoPorNome || meta.importadoPorUsername || 'Somente este navegador',
                importadoEm: meta.importedAt || '',
                atualizadoEm: meta.importedAt || '',
                localLote: l
            });
        });

        items.sort((a, b) => String(b.atualizadoEm || b.importadoEm || '').localeCompare(String(a.atualizadoEm || a.importadoEm || '')));
        return items;
    }

    return {
        FINANCIAMENTO_LABELS,
        sanitizeSpoolText,
        isApacSinteseContent,
        validateCpf,
        validateCns,
        parseApacSintese,
        enrichWithCnesAndAudit,
        auditApacDataset,
        filterApacs,
        buildAggregations,
        buildResumo,
        consolidateLotes,
        buildOciVsIndividualComparison,
        buildApacSearchIndex,
        calculateAge,
        getFaixaEtaria,
        canViewApacFiles,
        canManageApacFiles,
        uint8ToBase64,
        base64ToUint8,
        decodeLatin1Bytes,
        textToLatin1Base64,
        computeApacFingerprint,
        mergeCloudAndLocalCatalog
    };
});
