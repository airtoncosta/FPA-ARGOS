/**
 * ARGOS — Módulo Inteligente de Glosas (SIA/SUS)
 * Diagnóstico técnico de motivos, cruzamento SIGTAP / CNES / Teto MAC,
 * Heatmap interativo, visão multi-aba e Slide-Over Drawer.
 */
window.GlosasModule = (function () {
    'use strict';

    const state = {
        activeTab: 'unidades', // 'unidades' | 'motivos' | 'procedimentos'
        filters: {
            search: '',
            motivo: 'all',
            cmp: 'all'
        },
        drawer: null, // { type: 'unidade'|'motivo'|'proc_cbo', key: string, cmp: string|null }
        lastData: null,
        lastViewModel: null,
        escBound: false
    };

    const REGRAS_DIAGNOSTICO = [
        {
            match: ['BPA-C', 'BPAC', 'JA INFORMADO EM BPA'],
            categoria: 'Duplicidade / Instrumento de Registro',
            severidade: 'ALTA',
            titulo: 'Procedimento incompatível com BPA-I ou duplicado em BPA-C',
            explicacao: 'O SIA/SUS rejeitou o lançamento porque o procedimento já foi computado em BPA Consolidado (BPA-C) ou exige consolidação na competência em vez de registro individualizado.',
            acaoCorretiva: 'Conferir a tabela SIGTAP quanto ao instrumento de registro permitido (BPA-C vs BPA-I) e remover duplicidade antes da reexportação.'
        },
        {
            match: ['CBO', 'OCUPACAO', 'PROFISSIONAL', 'VINCULO', 'SCNES'],
            categoria: 'Cadastro / Vínculo CNES-CBO',
            severidade: 'ALTA',
            titulo: 'Incompatibilidade ou ausência de vínculo CBO × CNES/SIGTAP',
            explicacao: 'O CBO informado na produção não é compatível com o procedimento na tabela SIGTAP ou o profissional não possui lotação ativa com esse CBO no SCNES da unidade.',
            acaoCorretiva: 'Validar o CBO ativo do profissional no módulo CNES & Vínculos (SCNES) e ajustar a tabela de escala/folha do BPA (nunca misturar CBOs distintos na mesma folha).'
        },
        {
            match: ['SERVICO', 'CLASSIFICACAO', 'S_PASRV', 'HABILITACAO'],
            categoria: 'Serviço / Classificação / Habilitação',
            severidade: 'ALTA',
            titulo: 'Serviço/Classificação ou Habilitação divergente no CNES',
            explicacao: 'O procedimento exige código específico de Serviço/Classificação ou habilitação ministerial ativa no CNES da unidade executora.',
            acaoCorretiva: 'Conferir a exigência na tabela S_PASRV/SIGTAP (ex.: deixá-lo em branco quando não houver vínculo, ou cadastrar o serviço correto no SCNES).'
        },
        {
            match: ['IDADE', 'FAIXA ETARIA', 'SEXO'],
            categoria: 'Regra Demográfica SIGTAP',
            severidade: 'MEDIA',
            titulo: 'Incompatibilidade de Idade ou Sexo com o Procedimento',
            explicacao: 'A idade calculada na data do atendimento ou o sexo do paciente está fora dos limites permitidos pelo SIGTAP para este procedimento.',
            acaoCorretiva: 'Verificar data de nascimento/sexo no cadastro do paciente (ou faixa etária TFD: acompanhante 18–80 anos) antes de gerar o arquivo magnético.'
        },
        {
            match: ['CPF', 'CNS', 'CARTAO', 'DOCUMENTO', 'ETNIA', 'RACA'],
            categoria: 'Identificação / Cadastro do Paciente',
            severidade: 'ALTA',
            titulo: 'Inconsistência de CPF, CNS ou Raça/Etnia',
            explicacao: 'O registro falhou na validação cadastral do usuário (CPF/CNS inválido no Módulo 11, paciente sem documento ou raça indígena 05 sem código de etnia válido).',
            acaoCorretiva: 'Validar CPF/CNS pelo Módulo 11, sinalizar corretamente "Pessoa sem CPF" (Byte 351 = S) quando aplicável e preencher etnia válida se raça = 05.'
        },
        {
            match: ['QUANTIDADE', 'LIMITE', 'MAXIMO', 'TETO', 'EXCEDE', 'ORCAMENT'],
            categoria: 'Limite Físico / Orçamentário (Teto)',
            severidade: 'MEDIA',
            titulo: 'Excedente de quantidade máxima ou limite físico-financeiro',
            explicacao: 'A quantidade lançada superou o teto máximo permitido pelo SIGTAP por atendimento/mês ou a programação física/orçamentária da unidade/município.',
            acaoCorretiva: 'Revisar a quantidade máxima SIGTAP do procedimento e confrontar a produção com o Teto MAC e saldos/aportes do FNS.'
        },
        {
            match: ['DUPLIC', 'JA APRESENTADO', 'REPETID'],
            categoria: 'Duplicidade / Instrumento de Registro',
            severidade: 'ALTA',
            titulo: 'Produção duplicada na competência',
            explicacao: 'O mesmo atendimento ou chave de produção foi enviado mais de uma vez na mesma competência ou entre remessas sobrepostas.',
            acaoCorretiva: 'Auditar as folhas e competências enviadas para eliminar remessas duplicadas antes da transmissão no SIA/SUS.'
        },
        {
            match: ['COMPETENCIA', 'PRAZO', 'VALIDADE', 'ATRASAD'],
            categoria: 'Prazo / Competência',
            severidade: 'MEDIA',
            titulo: 'Atendimento fora do prazo de apresentação',
            explicacao: 'A data de realização do procedimento excedeu a janela de competências aceita pelo processamento do SIA/SUS.',
            acaoCorretiva: 'Garantir o fechamento e envio mensal do BPA dentro do cronograma oficial da SES/DATASUS.'
        }
    ];

    function esc(v) {
        return String(v ?? '').replace(/[&<>"']/g, c => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        }[c]));
    }

    function round2(v) {
        return Math.round((Number(v || 0) + Number.EPSILON) * 100) / 100;
    }

    function normalizeText(v) {
        return String(v || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toUpperCase()
            .trim();
    }

    function formatMoeda(v) {
        if (typeof window !== 'undefined' && window.fmt && typeof window.fmt.moeda === 'function') {
            return window.fmt.moeda(v);
        }
        return 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }

    function formatNumero(v) {
        if (typeof window !== 'undefined' && window.fmt && typeof window.fmt.numero === 'function') {
            return window.fmt.numero(v);
        }
        return Number(v || 0).toLocaleString('pt-BR');
    }

    function formatPct(v) {
        if (typeof window !== 'undefined' && window.fmt && typeof window.fmt.pct === 'function') {
            return window.fmt.pct(v);
        }
        return Number(v || 0).toFixed(2).replace('.', ',') + '%';
    }

    /**
     * Traduz o motivo oficial do SIA/SUS em diagnóstico técnico e ação corretiva.
     * Nunca fabrica motivo quando o texto original estiver ausente.
     */
    function diagnosticarMotivo(motivo) {
        const raw = String(motivo || '').trim();
        if (!raw) {
            return {
                motivoOriginal: '',
                categoria: 'Motivo não informado',
                severidade: 'INFO',
                titulo: 'Motivo oficial não registrado no arquivo de origem',
                explicacao: 'A base carregada não possui a descrição textual da crítica SIA/SUS (ex.: arquivo CSV resumido ou base anterior sem TXT original).',
                acaoCorretiva: 'Reimporte o arquivo TXT oficial da Síntese da Produção SIA/SUS para exibir o motivo linha a linha.',
                isFallback: true
            };
        }

        const norm = normalizeText(raw);
        for (const regra of REGRAS_DIAGNOSTICO) {
            if (regra.match.some(token => norm.includes(token))) {
                return {
                    motivoOriginal: raw,
                    categoria: regra.categoria,
                    severidade: regra.severidade,
                    titulo: regra.titulo,
                    explicacao: regra.explicacao,
                    acaoCorretiva: regra.acaoCorretiva,
                    isFallback: false
                };
            }
        }

        return {
            motivoOriginal: raw,
            categoria: 'Crítica de Processamento SIA/SUS',
            severidade: 'MEDIA',
            titulo: raw,
            explicacao: 'Crítica retornada diretamente pelo validador federal do SIA/SUS para esta linha de produção.',
            acaoCorretiva: 'Conferir os parâmetros do procedimento no SIGTAP, o vínculo do profissional/CBO no SCNES e os registros na folha do BPA.',
            isFallback: false
        };
    }

    function getEstabelecimentosCnes() {
        const g = typeof window !== 'undefined' ? window : {};
        if (g.CnesModule && g.CnesModule.state && Array.isArray(g.CnesModule.state.estabelecimentos) && g.CnesModule.state.estabelecimentos.length > 0) {
            return g.CnesModule.state.estabelecimentos;
        }
        if (g.ArgosCnesBase && Array.isArray(g.ArgosCnesBase.estabelecimentos) && g.ArgosCnesBase.estabelecimentos.length > 0) {
            return g.ArgosCnesBase.estabelecimentos;
        }
        return [];
    }

    /**
     * Cruza uma ocorrência glosada com SIGTAP, CNES vigente e Teto MAC.
     */
    function cruzarContexto(item, data) {
        const cleanProc = String(item?.proc || '').replace(/\D/g, '');
        const sigtapInfo = cleanProc && typeof window !== 'undefined' && typeof window.getSigtapProcedimento === 'function'
            ? window.getSigtapProcedimento(cleanProc)
            : null;

        let valorUnitarioDivergente = false;
        const vlSa = sigtapInfo && sigtapInfo.vl_sa !== undefined ? Number(sigtapInfo.vl_sa) : null;
        if (vlSa !== null && Number(item?.qtdApresentada || 0) > 0 && Number(item?.valApresentado || 0) > 0) {
            const unitApres = round2(Number(item.valApresentado) / Number(item.qtdApresentada));
            valorUnitarioDivergente = Math.abs(unitApres - vlSa) > 0.05;
        }

        const sigtap = sigtapInfo ? {
            encontrado: true,
            codigo: cleanProc,
            nome: sigtapInfo.nome || item?.procDesc || '',
            vlSa: vlSa !== null ? vlSa : 0,
            financiamento: sigtapInfo.financiamento || '',
            complexidade: sigtapInfo.complexidade || '',
            subgrupo: sigtapInfo.subgrupo || '',
            valorUnitarioDivergente
        } : {
            encontrado: false,
            codigo: cleanProc,
            nome: item?.procDesc || '',
            vlSa: null,
            financiamento: '',
            complexidade: '',
            subgrupo: '',
            valorUnitarioDivergente: false
        };

        // Cruzamento CNES vigente
        const cnesTarget = String(item?.uCnes || '').replace(/\D/g, '');
        const cboTarget = String(item?.cbo || '').trim();
        const ests = getEstabelecimentosCnes();
        let cnes;

        if (!ests.length) {
            const munNorm = normalizeText(data?.municipio || '');
            const g = typeof window !== 'undefined' ? window : {};
            const isBacabal = !munNorm || munNorm.includes('BACABAL');
            const vinculosMap = isBacabal ? g.DATASUS_VINCULOS_BACABAL : null;
            const metaMap = isBacabal ? g.CNES_METADATA_BACABAL : null;

            if (vinculosMap && typeof vinculosMap === 'object') {
                const cnesPrefix = cnesTarget + '_';
                const hasMeta = Boolean(metaMap && metaMap[cnesTarget]);
                const vinculoKeys = Object.keys(vinculosMap).filter(k => k.startsWith(cnesPrefix));

                if (!hasMeta && vinculoKeys.length === 0) {
                    cnes = {
                        status: 'ESTABELECIMENTO_NAO_ENCONTRADO',
                        label: 'CNES não localizado na base vigente',
                        detalhe: `Estabelecimento ${cnesTarget || '—'} não localizado no catálogo CNES de Bacabal.`
                    };
                } else if (!cboTarget) {
                    cnes = {
                        status: 'CBO_NAO_INFORMADO',
                        label: 'CBO ausente na linha',
                        detalhe: 'A linha da Síntese não informou código CBO para conferência.'
                    };
                } else {
                    const cboSuffix = '_' + cboTarget;
                    const matchesCbo = vinculoKeys.filter(k => k.endsWith(cboSuffix));
                    const estNome = (metaMap && metaMap[cnesTarget] && metaMap[cnesTarget].nomeFantasia) || cnesTarget;
                    if (matchesCbo.length > 0) {
                        cnes = {
                            status: 'VINCULO_ATIVO',
                            label: `CBO ativo no SCNES (${Math.max(1, Math.floor(matchesCbo.length / 2))} reg.)`,
                            detalhe: `Vínculo ativo localizado para CBO ${cboTarget} no CNES ${cnesTarget} (${estNome}).`
                        };
                    } else {
                        cnes = {
                            status: 'CBO_AUSENTE_CNES',
                            label: `CBO ${cboTarget} sem vínculo ativo no SCNES`,
                            detalhe: `Nenhum profissional ativo encontrado com CBO ${cboTarget} no CNES ${cnesTarget} (${estNome}) na base oficial de vínculos.`
                        };
                    }
                }
            } else {
                cnes = {
                    status: 'BASE_CNES_NAO_CARREGADA',
                    label: 'Base CNES não carregada',
                    detalhe: 'Carregue a competência no módulo CNES & Vínculos para validar lotação ativa.'
                };
            }
        } else {
            const est = ests.find(e => {
                const cod = String(e.cnes || '').replace(/\D/g, '');
                if (cod && cod === cnesTarget) return true;
                return Array.isArray(e.aliases) && e.aliases.some(a => String(a).replace(/\D/g, '') === cnesTarget);
            });

            if (!est) {
                cnes = {
                    status: 'ESTABELECIMENTO_NAO_ENCONTRADO',
                    label: 'CNES não localizado na base vigente',
                    detalhe: `Estabelecimento ${cnesTarget || '—'} não encontrado nos estabelecimentos carregados.`
                };
            } else if (!cboTarget) {
                cnes = {
                    status: 'CBO_NAO_INFORMADO',
                    label: 'CBO ausente na linha',
                    detalhe: 'A linha da Síntese não informou código CBO para conferência.'
                };
            } else {
                const profs = Array.isArray(est.profissionais) ? est.profissionais : [];
                const vinculados = profs.filter(p => String(p.cbo || '').trim() === cboTarget);
                if (vinculados.length > 0) {
                    cnes = {
                        status: 'VINCULO_ATIVO',
                        label: `CBO ativo no SCNES (${vinculados.length} prof.)`,
                        detalhe: `${vinculados.length} profissional(is) com CBO ${cboTarget} lotado(s) em ${est.nomeFantasia || est.nome || cnesTarget}.`
                    };
                } else {
                    cnes = {
                        status: 'CBO_AUSENTE_CNES',
                        label: `CBO ${cboTarget} sem vínculo ativo no SCNES`,
                        detalhe: `Nenhum profissional ativo encontrado com CBO ${cboTarget} no CNES ${cnesTarget} na base carregada.`
                    };
                }
            }
        }

        // Cruzamento Teto MAC
        const portaria = typeof window !== 'undefined' && window.APP_STATE ? window.APP_STATE.portariaData : null;
        let tetoMac;
        if (!portaria || !portaria.tetoMacSemSamu) {
            tetoMac = {
                status: 'PORTARIA_NAO_CARREGADA',
                label: 'Teto MAC não carregado',
                detalhe: 'Importe/carregue a Portaria do município para comparar produção aprovada × teto mensal.'
            };
        } else {
            const tetoMensal = round2(Number(portaria.tetoMacSemSamu) / 12);
            const meses = Array.isArray(data?.faturamentoMensal) ? data.faturamentoMensal : [];
            const mesRef = meses.find(m => m.competencia === item?.cmp || m.nomeMes === item?.cmp);
            if (!mesRef) {
                tetoMac = {
                    status: 'COMPETENCIA_SEM_REFERENCIA',
                    label: `Teto mensal: ${formatMoeda(tetoMensal)}`,
                    detalhe: 'Competência sem consolidado mensal para comparação direta.'
                };
            } else {
                const dif = round2(Number(mesRef.valAprovado || 0) - tetoMensal);
                if (dif > 0) {
                    tetoMac = {
                        status: 'EXCEDENTE',
                        label: `Acima do Teto MAC (+${formatMoeda(dif)})`,
                        detalhe: `Na competência ${item.cmp}, o aprovado (${formatMoeda(mesRef.valAprovado)}) superou o teto mensal (${formatMoeda(tetoMensal)}).`
                    };
                } else {
                    tetoMac = {
                        status: 'DENTRO_DO_TETO',
                        label: `Dentro do Teto MAC`,
                        detalhe: `Produção aprovada em ${item.cmp} (${formatMoeda(mesRef.valAprovado)}) abaixo do teto mensal (${formatMoeda(tetoMensal)}).`
                    };
                }
            }
        }

        return { sigtap, cnes, tetoMac };
    }

    function resolverDiagnosticoItem(item, data) {
        const cruzamento = cruzarContexto(item, data);
        const raw = String(item?.motivo || '').trim();

        if (raw) {
            const diag = diagnosticarMotivo(raw);
            return {
                motivoKey: raw,
                motivoLabel: raw,
                diagnostico: diag,
                cruzamento
            };
        }

        if (cruzamento.cnes.status === 'CBO_AUSENTE_CNES') {
            const label = 'Provável: CBO sem vínculo no SCNES';
            return {
                motivoKey: '__INFERIDO_CBO_CNES__',
                motivoLabel: label,
                diagnostico: {
                    motivoOriginal: '',
                    categoria: 'Indício CNES-CBO (Cruzamento)',
                    severidade: 'ALTA',
                    titulo: label,
                    explicacao: `A base importada não guardou o texto literal da crítica, mas o cruzamento automático identificou que o CBO ${item.cbo || '—'} não possui vínculo ativo no SCNES do CNES ${item.uCnes || '—'}.`,
                    acaoCorretiva: 'Verificar o cadastro do profissional no módulo CNES & Vínculos e corrigir o CBO informado no BPA (ou reimportar o .TXT da Síntese para confirmar a crítica literal).',
                    isFallback: true
                },
                cruzamento
            };
        }

        if (cruzamento.cnes.status === 'ESTABELECIMENTO_NAO_ENCONTRADO') {
            const label = 'Provável: CNES ausente na base vigente';
            return {
                motivoKey: '__INFERIDO_CNES_AUSENTE__',
                motivoLabel: label,
                diagnostico: {
                    motivoOriginal: '',
                    categoria: 'Indício Cadastral CNES',
                    severidade: 'ALTA',
                    titulo: label,
                    explicacao: `O texto literal da crítica não veio salvo na base histórica e o CNES ${item.uCnes || '—'} não foi localizado na base vigente carregada.`,
                    acaoCorretiva: 'Conferir o código CNES na base de estabelecimentos ou reimportar o .TXT oficial da competência.',
                    isFallback: true
                },
                cruzamento
            };
        }

        if (cruzamento.sigtap.valorUnitarioDivergente) {
            const label = 'Provável: Divergência de valor SIGTAP';
            return {
                motivoKey: '__INFERIDO_SIGTAP_VALOR__',
                motivoLabel: label,
                diagnostico: {
                    motivoOriginal: '',
                    categoria: 'Indício de Tabela SIGTAP',
                    severidade: 'MEDIA',
                    titulo: label,
                    explicacao: `O valor unitário apresentado diverge do valor ambulatorial oficial (VL_SA ${formatMoeda(cruzamento.sigtap.vlSa)}) na tabela SIGTAP.`,
                    acaoCorretiva: 'Atualizar a tabela SIGTAP no BPA e reimportar o .TXT oficial da competência para confirmar a crítica.',
                    isFallback: true
                },
                cruzamento
            };
        }

        if (cruzamento.tetoMac.status === 'EXCEDENTE') {
            const label = 'Competência acima do Teto MAC (verificar crítica)';
            return {
                motivoKey: '__INFERIDO_TETO_MAC__',
                motivoLabel: label,
                diagnostico: {
                    motivoOriginal: '',
                    categoria: 'Contexto Teto MAC / Base Histórica',
                    severidade: 'MEDIA',
                    titulo: label,
                    explicacao: `A base desta competência foi salva sem o texto literal da crítica. Além disso, o faturamento aprovado ultrapassou o teto mensal da Portaria (${cruzamento.tetoMac.detalhe}).`,
                    acaoCorretiva: 'Reimporte o arquivo .TXT oficial da Síntese SIA/SUS da competência na aba Arquivos para exibir o motivo exato linha a linha.',
                    isFallback: true
                },
                cruzamento
            };
        }

        const label = 'Crítica textual ausente (reimportar TXT)';
        return {
            motivoKey: '__SEM_MOTIVO__',
            motivoLabel: label,
            diagnostico: {
                motivoOriginal: '',
                categoria: 'Base Histórica sem Crítica Textual',
                severidade: 'INFO',
                titulo: 'Base salva sem o texto da crítica SIA/SUS',
                explicacao: 'Esta competência foi importada no banco antes da captura automática da coluna de situação/glosa (ou em formato resumido), por isso o texto oficial não está gravado nos dados salvos.',
                acaoCorretiva: 'Reimporte o arquivo .TXT da Síntese da Produção na aba Arquivos (excluindo/atualizando a competência) para carregar o motivo oficial linha a linha.',
                isFallback: true
            },
            cruzamento
        };
    }

    function normalizeGlosasList(data) {
        const explicit = Array.isArray(data?.glosasDetalhadas) ? data.glosasDetalhadas : [];
        if (explicit.length > 0) {
            return explicit.map(g => ({
                uId: g.uId || '',
                uCnes: g.uCnes || '',
                uNome: g.uNome || 'Unidade',
                cmp: g.cmp || '',
                mes: g.mes || (g.cmp ? g.cmp.split('/')[0] : ''),
                proc: g.proc || '',
                procDesc: g.procDesc || 'Procedimento não especificado',
                cbo: g.cbo || '',
                cboDesc: g.cboDesc || 'CBO não informado',
                situacao: g.situacao || '',
                motivo: g.motivo || '',
                qtdApresentada: Number(g.qtdApresentada || 0),
                qtdAprovada: Number(g.qtdAprovada || 0),
                qtdGlosada: Number(g.qtdGlosada || 0),
                valApresentado: round2(g.valApresentado || 0),
                valAprovado: round2(g.valAprovado || 0),
                valGlosado: round2(g.valGlosado || 0)
            }));
        }

        // Fallback para dados demo/CSV sem linhas detalhadas
        const unidades = Array.isArray(data?.unidades) ? data.unidades : [];
        return unidades
            .filter(u => Number(u.valGlosado || 0) > 0 || Number(u.qtdGlosada || 0) > 0)
            .map(u => ({
                uId: u.id || '',
                uCnes: u.cnes || '',
                uNome: u.nome || 'Unidade',
                cmp: data?.competencia || '',
                mes: '',
                proc: '',
                procDesc: 'Detalhamento indisponível (base resumida)',
                cbo: '',
                cboDesc: '—',
                situacao: '',
                motivo: '',
                qtdApresentada: Number(u.qtdApresentada || 0),
                qtdAprovada: Number(u.qtdAprovada || 0),
                qtdGlosada: Number(u.qtdGlosada || 0),
                valApresentado: round2(u.valApresentado || 0),
                valAprovado: round2(u.valAprovado || 0),
                valGlosado: round2(u.valGlosado || 0)
            }));
    }

    function buildViewModel(data, localFilters = state.filters) {
        const baseList = normalizeGlosasList(data).map(g => {
            const resolved = resolverDiagnosticoItem(g, data);
            return {
                ...g,
                motivoKey: resolved.motivoKey,
                motivoLabel: resolved.motivoLabel,
                diagnosticoResolved: resolved.diagnostico,
                cruzamentoResolved: resolved.cruzamento
            };
        });
        const searchNorm = normalizeText(localFilters?.search || '');
        const motivoFilter = localFilters?.motivo || 'all';
        const cmpFilter = localFilters?.cmp || 'all';

        const motivosMapOpt = new Map();
        baseList.forEach(g => {
            if (!motivosMapOpt.has(g.motivoKey)) {
                motivosMapOpt.set(g.motivoKey, g.motivoLabel);
            }
        });
        const motivosDisponiveis = Array.from(motivosMapOpt.keys()).sort();

        const cmpsDisponiveis = Array.from(new Set(
            baseList.map(g => g.cmp).filter(Boolean)
        ));

        const competenciasSemMotivo = Array.from(new Set(
            baseList.filter(g => !g.motivo).map(g => g.cmp).filter(Boolean)
        ));

        const filtradas = baseList.filter(g => {
            if (motivoFilter !== 'all' && g.motivoKey !== motivoFilter) {
                return false;
            }
            if (cmpFilter !== 'all' && g.cmp !== cmpFilter) {
                return false;
            }
            if (searchNorm) {
                const haystack = normalizeText([
                    g.uNome, g.uCnes, g.proc, g.procDesc, g.cbo, g.cboDesc, g.motivo, g.motivoLabel, g.cmp
                ].join(' '));
                if (!haystack.includes(searchNorm)) return false;
            }
            return true;
        });

        const unitMeta = {};
        (data?.unidades || []).forEach(u => {
            unitMeta[u.id] = u;
        });

        // 1) Por Unidade
        const uMap = {};
        // 2) Por Motivo
        const mMap = {};
        // 3) Por Procedimento / CBO
        const pcMap = {};

        filtradas.forEach(g => {
            const motivoKey = g.motivoKey;
            const motivoLabel = g.motivoLabel;

            // Unidade
            if (!uMap[g.uId]) {
                const meta = unitMeta[g.uId] || {};
                uMap[g.uId] = {
                    uId: g.uId,
                    uCnes: g.uCnes || meta.cnes || '',
                    uNome: g.uNome || meta.nome || 'Unidade',
                    qtdGlosada: 0,
                    valGlosado: 0,
                    valApresentado: Number(meta.valApresentado || 0),
                    procsSet: new Set(),
                    cbosSet: new Set(),
                    motivosVal: {},
                    itens: []
                };
            }
            const uEntry = uMap[g.uId];
            uEntry.qtdGlosada += g.qtdGlosada;
            uEntry.valGlosado = round2(uEntry.valGlosado + g.valGlosado);
            if (!unitMeta[g.uId]) uEntry.valApresentado = round2(uEntry.valApresentado + g.valApresentado);
            if (g.proc) uEntry.procsSet.add(g.proc);
            if (g.cbo) uEntry.cbosSet.add(g.cbo);
            uEntry.motivosVal[motivoLabel] = round2((uEntry.motivosVal[motivoLabel] || 0) + g.valGlosado);
            uEntry.itens.push(g);

            // Motivo
            if (!mMap[motivoKey]) {
                mMap[motivoKey] = {
                    motivoKey,
                    motivoLabel,
                    diagnostico: g.diagnosticoResolved,
                    qtdGlosada: 0,
                    valGlosado: 0,
                    unidadesSet: new Set(),
                    procsSet: new Set(),
                    itens: []
                };
            }
            const mEntry = mMap[motivoKey];
            mEntry.qtdGlosada += g.qtdGlosada;
            mEntry.valGlosado = round2(mEntry.valGlosado + g.valGlosado);
            if (g.uId) mEntry.unidadesSet.add(g.uId);
            if (g.proc) mEntry.procsSet.add(g.proc);
            mEntry.itens.push(g);

            // Procedimento / CBO
            const pcKey = `${g.proc || 'SEM_PROC'}::${g.cbo || 'SEM_CBO'}`;
            if (!pcMap[pcKey]) {
                pcMap[pcKey] = {
                    pcKey,
                    proc: g.proc,
                    procDesc: g.procDesc,
                    cbo: g.cbo,
                    cboDesc: g.cboDesc,
                    qtdGlosada: 0,
                    valGlosado: 0,
                    unidadesSet: new Set(),
                    motivosVal: {},
                    itens: []
                };
            }
            const pcEntry = pcMap[pcKey];
            pcEntry.qtdGlosada += g.qtdGlosada;
            pcEntry.valGlosado = round2(pcEntry.valGlosado + g.valGlosado);
            if (g.uId) pcEntry.unidadesSet.add(g.uId);
            pcEntry.motivosVal[motivoLabel] = round2((pcEntry.motivosVal[motivoLabel] || 0) + g.valGlosado);
            pcEntry.itens.push(g);
        });

        const totalValFiltrado = round2(filtradas.reduce((s, g) => s + g.valGlosado, 0));
        const totalQtdFiltrado = filtradas.reduce((s, g) => s + g.qtdGlosada, 0);

        const porUnidade = Object.values(uMap).map(u => {
            const motivosSorted = Object.entries(u.motivosVal).sort((a, b) => b[1] - a[1]);
            const principalMotivo = motivosSorted.length ? motivosSorted[0][0] : 'Crítica textual ausente (reimportar TXT)';
            const impacto = u.valApresentado > 0 ? (u.valGlosado / u.valApresentado * 100) : 0;
            const pctTotal = totalValFiltrado > 0 ? (u.valGlosado / totalValFiltrado * 100) : 0;
            return {
                ...u,
                qtdProcs: u.procsSet.size,
                qtdCbos: u.cbosSet.size,
                principalMotivo,
                impacto,
                pctTotal
            };
        }).sort((a, b) => b.valGlosado - a.valGlosado || b.qtdGlosada - a.qtdGlosada);

        const porMotivo = Object.values(mMap).map(m => ({
            ...m,
            qtdUnidades: m.unidadesSet.size,
            qtdProcs: m.procsSet.size,
            pctTotal: totalValFiltrado > 0 ? (m.valGlosado / totalValFiltrado * 100) : 0
        })).sort((a, b) => b.valGlosado - a.valGlosado || b.qtdGlosada - a.qtdGlosada);

        const porProcedimentoCbo = Object.values(pcMap).map(pc => {
            const motivosSorted = Object.entries(pc.motivosVal).sort((a, b) => b[1] - a[1]);
            return {
                ...pc,
                qtdUnidades: pc.unidadesSet.size,
                principalMotivo: motivosSorted.length ? motivosSorted[0][0] : 'Crítica textual ausente (reimportar TXT)',
                pctTotal: totalValFiltrado > 0 ? (pc.valGlosado / totalValFiltrado * 100) : 0
            };
        }).sort((a, b) => b.valGlosado - a.valGlosado || b.qtdGlosada - a.qtdGlosada);

        const r = data?.resumo || {};
        const hasLocalFilter = Boolean(searchNorm || motivoFilter !== 'all' || cmpFilter !== 'all');
        const kpiVal = hasLocalFilter ? totalValFiltrado : Number(r.valGlosado ?? totalValFiltrado);
        const kpiQtd = hasLocalFilter ? totalQtdFiltrado : Number(r.qtdGlosada ?? totalQtdFiltrado);
        const motivoPrincipalObj = porMotivo.find(m => !m.diagnostico.isFallback) || porMotivo[0] || null;

        return {
            filtradas,
            kpis: {
                valGlosado: round2(kpiVal),
                qtdGlosada: kpiQtd,
                taxaGlosa: Number(r.pctGlosaQtd || 0),
                totalUnidades: porUnidade.length,
                motivoPrincipal: motivoPrincipalObj ? motivoPrincipalObj.motivoLabel : 'Sem ocorrências',
                competenciasSemMotivo,
                hasLocalFilter
            },
            porUnidade,
            porMotivo,
            porProcedimentoCbo,
            opcoesFiltros: {
                motivos: motivosDisponiveis,
                motivoLabels: Object.fromEntries(motivosMapOpt),
                cmps: cmpsDisponiveis
            }
        };
    }

    function renderKpis(vm) {
        const setEl = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.textContent = val;
        };
        setEl('gKpiValGlosado', formatMoeda(vm.kpis.valGlosado));
        setEl('gKpiQtdGlosada', formatNumero(vm.kpis.qtdGlosada));
        setEl('gKpiTaxa', formatPct(vm.kpis.taxaGlosa));
        setEl('gKpiUnidades', String(vm.kpis.totalUnidades));

        const subMotivo = document.getElementById('gKpiMotivoSub');
        if (subMotivo) {
            const texto = vm.kpis.motivoPrincipal || 'Sem ocorrências';
            subMotivo.textContent = texto.length > 36 ? texto.slice(0, 34) + '…' : texto;
            subMotivo.title = texto;
        }
    }

    function renderHeatmap(data) {
        const container = document.getElementById('heatmapGlosas');
        if (!container) return;

        const meses = (data?.faturamentoMensal || []).map(m => m.nomeMes || m.competencia).filter(Boolean);
        const comGlosa = (data?.unidades || [])
            .filter(u => Number(u.valGlosado || 0) > 0 || Number(u.qtdGlosada || 0) > 0)
            .sort((a, b) => b.valGlosado - a.valGlosado)
            .slice(0, 10);

        if (!comGlosa.length || !meses.length) {
            container.innerHTML = '<p class="text-muted" style="padding:16px">Sem dados de glosa disponíveis para matriz mensal.</p>';
            return;
        }

        const maxGlosa = Math.max(...comGlosa.map(u => Number(u.valGlosado || 0)), 1);

        let html = '<table class="heatmap-table"><thead><tr><th>Unidade (clique para auditar)</th>';
        meses.forEach(m => { html += `<th>${esc(m)}</th>`; });
        html += '</tr></thead><tbody>';

        comGlosa.forEach(u => {
            const nomeCurto = u.nome.length > 26 ? u.nome.substring(0, 24) + '…' : u.nome;
            html += `<tr><td style="text-align:left;font-weight:600"><button type="button" class="glosa-heatmap-unit-btn" title="${esc(u.nome)}" data-drawer-type="unidade" data-drawer-key="${esc(u.id)}" onclick="GlosasModule.abrirDrawerFromEl(this)">${esc(nomeCurto)}</button></td>`;
            meses.forEach(m => {
                const val = (u.glosaPorMes && u.glosaPorMes[m]) ? Number(u.glosaPorMes[m]) : 0;
                const intensity = maxGlosa > 0 ? val / maxGlosa : 0;
                const r = Math.round(198 + (intensity * 30));
                const g = Math.round(255 - (intensity * 230));
                const b = Math.round(255 - (intensity * 255));
                const textColor = intensity > 0.5 ? '#fff' : '#334155';
                if (val > 0) {
                    html += `<td class="heatmap-cell heatmap-cell-clickable" style="background:rgb(${r},${g},${b});color:${textColor}" title="Clique para ver glosas de ${esc(u.nome)} em ${esc(m)}" data-drawer-type="unidade" data-drawer-key="${esc(u.id)}" data-drawer-cmp="${esc(m)}" onclick="GlosasModule.abrirDrawerFromEl(this)">R$ ${val.toFixed(0)}</td>`;
                } else {
                    html += `<td class="heatmap-cell" style="background:rgb(${r},${g},${b});color:${textColor}">–</td>`;
                }
            });
            html += '</tr>';
        });

        html += '</tbody></table>';
        container.innerHTML = html;
    }

    function syncFilterControls(vm) {
        const motivoSel = document.getElementById('glosasFilterMotivo');
        if (motivoSel) {
            const current = state.filters.motivo;
            const opts = ['<option value="all">Todos os motivos</option>'].concat(
                vm.opcoesFiltros.motivos.map(m => {
                    const label = (vm.opcoesFiltros.motivoLabels && vm.opcoesFiltros.motivoLabels[m]) || m;
                    return `<option value="${esc(m)}" ${current === m ? 'selected' : ''}>${esc(label)}</option>`;
                })
            );
            motivoSel.innerHTML = opts.join('');
        }

        const cmpSel = document.getElementById('glosasFilterCmp');
        if (cmpSel) {
            const current = state.filters.cmp;
            const opts = ['<option value="all">Todas competências</option>'].concat(
                vm.opcoesFiltros.cmps.map(c => `<option value="${esc(c)}" ${current === c ? 'selected' : ''}>${esc(c)}</option>`)
            );
            cmpSel.innerHTML = opts.join('');
        }

        const searchEl = document.getElementById('glosasSearchInput');
        if (searchEl && searchEl.value !== state.filters.search) {
            searchEl.value = state.filters.search;
        }
    }

    function renderActiveTable(vm) {
        const thead = document.getElementById('theadGlosas');
        const tbody = document.getElementById('tbodyGlosas');
        const tabTitle = document.getElementById('glosasTableTitle');
        if (!thead || !tbody) return;

        document.querySelectorAll('.glosas-tab-btn').forEach(btn => {
            btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
        });

        if (state.activeTab === 'motivos') {
            if (tabTitle) tabTitle.innerHTML = '<i class="fas fa-tags"></i> Glosas Agrupadas por Motivo Oficial';
            thead.innerHTML = `<tr>
                <th class="text-center">#</th>
                <th>Motivo Oficial (SIA/SUS)</th>
                <th>Categoria</th>
                <th class="text-center">Unidades</th>
                <th class="text-center">Procs</th>
                <th class="text-right">Qtd. Glosada</th>
                <th class="text-right">Valor Glosado (R$)</th>
                <th class="text-right">% Total</th>
            </tr>`;

            if (!vm.porMotivo.length) {
                tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted" style="padding:24px">Nenhuma glosa encontrada para os filtros selecionados.</td></tr>';
                return;
            }

            tbody.innerHTML = vm.porMotivo.map((m, i) => `
                <tr class="glosa-row-clickable" data-drawer-type="motivo" data-drawer-key="${esc(m.motivoKey)}" onclick="GlosasModule.abrirDrawerFromEl(this)">
                    <td class="text-center">${i + 1}</td>
                    <td>
                        <div class="fw-bold">${esc(m.motivoLabel)}</div>
                        <small class="text-muted">${esc(m.diagnostico.titulo)}</small>
                    </td>
                    <td><span class="glosa-cat-badge">${esc(m.diagnostico.categoria)}</span></td>
                    <td class="text-center mono">${m.qtdUnidades}</td>
                    <td class="text-center mono">${m.qtdProcs}</td>
                    <td class="text-right mono">${formatNumero(m.qtdGlosada)}</td>
                    <td class="text-right mono text-red fw-bold">${formatMoeda(m.valGlosado)}</td>
                    <td class="text-right mono">${formatPct(m.pctTotal)}</td>
                </tr>
            `).join('');
            return;
        }

        if (state.activeTab === 'procedimentos') {
            if (tabTitle) tabTitle.innerHTML = '<i class="fas fa-stethoscope"></i> Glosas por Procedimento SIGTAP e CBO';
            thead.innerHTML = `<tr>
                <th class="text-center">#</th>
                <th>Procedimento (SIGTAP)</th>
                <th>Profissão (CBO)</th>
                <th>Motivo Predominante</th>
                <th class="text-center">Unidades</th>
                <th class="text-right">Qtd. Glosada</th>
                <th class="text-right">Valor Glosado (R$)</th>
                <th class="text-right">% Total</th>
            </tr>`;

            if (!vm.porProcedimentoCbo.length) {
                tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted" style="padding:24px">Nenhum procedimento glosado encontrado para os filtros selecionados.</td></tr>';
                return;
            }

            tbody.innerHTML = vm.porProcedimentoCbo.map((pc, i) => `
                <tr class="glosa-row-clickable" data-drawer-type="proc_cbo" data-drawer-key="${esc(pc.pcKey)}" onclick="GlosasModule.abrirDrawerFromEl(this)">
                    <td class="text-center">${i + 1}</td>
                    <td>
                        <div class="table-code">${esc(pc.proc || '—')}</div>
                        <div class="fw-bold">${esc(pc.procDesc)}</div>
                    </td>
                    <td>
                        <div class="table-code">${esc(pc.cbo || '—')}</div>
                        <div>${esc(pc.cboDesc)}</div>
                    </td>
                    <td><span class="glosa-motivo-chip">${esc(pc.principalMotivo)}</span></td>
                    <td class="text-center mono">${pc.qtdUnidades}</td>
                    <td class="text-right mono">${formatNumero(pc.qtdGlosada)}</td>
                    <td class="text-right mono text-red fw-bold">${formatMoeda(pc.valGlosado)}</td>
                    <td class="text-right mono">${formatPct(pc.pctTotal)}</td>
                </tr>
            `).join('');
            return;
        }

        // Aba padrão: Por Unidade
        if (tabTitle) tabTitle.innerHTML = '<i class="fas fa-hospital"></i> Detalhamento de Glosas por Unidade (clique para investigar)';
        thead.innerHTML = `<tr>
            <th class="text-center">#</th>
            <th>Unidade / CNES</th>
            <th>Motivo Principal</th>
            <th class="text-center">Procs / CBOs</th>
            <th class="text-right">Qtd. Glosada</th>
            <th class="text-right">Valor Glosado (R$)</th>
            <th class="text-right">% Glosa</th>
            <th class="text-center">Impacto</th>
        </tr>`;

        if (!vm.porUnidade.length) {
            tbody.innerHTML = '<tr><td colspan="8" class="text-center text-muted" style="padding:24px">Nenhuma unidade com glosa nos filtros atuais.</td></tr>';
            return;
        }

        tbody.innerHTML = vm.porUnidade.map((u, i) => `
            <tr class="glosa-row-clickable" data-drawer-type="unidade" data-drawer-key="${esc(u.uId)}" onclick="GlosasModule.abrirDrawerFromEl(this)">
                <td class="text-center">${i + 1}</td>
                <td>
                    <strong>${esc(u.uNome)}</strong>
                    <div class="text-muted" style="font-size:0.75rem">CNES: <span class="mono">${esc(u.uCnes || '—')}</span></div>
                </td>
                <td><span class="glosa-motivo-chip">${esc(u.principalMotivo)}</span></td>
                <td class="text-center mono">${u.qtdProcs} proc / ${u.qtdCbos} CBO</td>
                <td class="text-right mono">${formatNumero(u.qtdGlosada)}</td>
                <td class="text-right mono text-red fw-bold">${formatMoeda(u.valGlosado)}</td>
                <td class="text-right mono">${formatPct(u.pctTotal)}</td>
                <td class="text-center">
                    <div class="pct-bar-wrap" style="justify-content:center">
                        <div class="pct-bar" style="width:72px"><div class="pct-bar-fill fill-critical" style="width:${Math.min(u.impacto * 5, 100)}%"></div></div>
                        <span class="mono ${u.impacto > 5 ? 'text-red fw-bold' : ''}">${formatPct(u.impacto)}</span>
                    </div>
                </td>
            </tr>
        `).join('');
    }

    function ensureDrawerDom() {
        let overlay = document.getElementById('glosasDrawerOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'glosasDrawerOverlay';
            overlay.className = 'glosas-drawer-overlay hidden';
            overlay.setAttribute('role', 'dialog');
            overlay.setAttribute('aria-modal', 'true');
            overlay.setAttribute('aria-label', 'Diagnóstico detalhado da glosa');
            overlay.innerHTML = `
                <div class="glosas-drawer-backdrop" onclick="GlosasModule.fecharDrawer()"></div>
                <aside class="glosas-drawer-panel" id="glosasDrawerPanel"></aside>
            `;
            document.body.appendChild(overlay);
        }
        if (!state.escBound && typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('keydown', e => {
                if (e.key === 'Escape' && state.drawer) fecharDrawer();
            });
            state.escBound = true;
        }
        return overlay;
    }

    function cnesBadgeClass(status) {
        if (status === 'VINCULO_ATIVO') return 'badge-ok';
        if (status === 'CBO_AUSENTE_CNES' || status === 'ESTABELECIMENTO_NAO_ENCONTRADO') return 'badge-danger';
        return 'badge-neutral';
    }

    function tetoBadgeClass(status) {
        if (status === 'EXCEDENTE') return 'badge-warn';
        if (status === 'DENTRO_DO_TETO') return 'badge-ok';
        return 'badge-neutral';
    }

    function renderDrawerContent() {
        const panel = document.getElementById('glosasDrawerPanel');
        const overlay = document.getElementById('glosasDrawerOverlay');
        if (!panel || !overlay || !state.drawer || !state.lastViewModel) return;

        const { type, key, cmp } = state.drawer;
        const vm = state.lastViewModel;
        let titulo = '';
        let subtitulo = '';
        let itens = [];

        if (type === 'unidade') {
            const u = vm.porUnidade.find(x => x.uId === key);
            if (!u) { fecharDrawer(); return; }
            titulo = u.uNome;
            subtitulo = `CNES ${u.uCnes || '—'}${cmp ? ' • Competência ' + cmp : ' • Todas as competências filtradas'}`;
            itens = cmp ? u.itens.filter(i => i.cmp === cmp) : u.itens;
        } else if (type === 'motivo') {
            const m = vm.porMotivo.find(x => x.motivoKey === key);
            if (!m) { fecharDrawer(); return; }
            titulo = m.motivoLabel;
            subtitulo = `Categoria: ${m.diagnostico.categoria}`;
            itens = m.itens;
        } else {
            const pc = vm.porProcedimentoCbo.find(x => x.pcKey === key);
            if (!pc) { fecharDrawer(); return; }
            titulo = `${pc.proc || '—'} — ${pc.procDesc}`;
            subtitulo = `CBO ${pc.cbo || '—'} — ${pc.cboDesc}`;
            itens = pc.itens;
        }

        const totalQtd = itens.reduce((s, i) => s + i.qtdGlosada, 0);
        const totalVal = round2(itens.reduce((s, i) => s + i.valGlosado, 0));
        const totalApres = round2(itens.reduce((s, i) => s + i.valApresentado, 0));

        // Agrupar diagnósticos únicos presentes nos itens do drawer
        const diagMap = {};
        const linhasEnriquecidas = itens.map(i => {
            const cruzamento = i.cruzamentoResolved || cruzarContexto(i, state.lastData);
            const diag = i.diagnosticoResolved || resolverDiagnosticoItem(i, state.lastData).diagnostico;
            const mk = i.motivoKey || (i.motivo || '__SEM_MOTIVO__');
            if (!diagMap[mk]) {
                diagMap[mk] = { diag, val: 0, qtd: 0 };
            }
            diagMap[mk].val = round2(diagMap[mk].val + i.valGlosado);
            diagMap[mk].qtd += i.qtdGlosada;
            return { ...i, cruzamento, motivoExibicao: i.motivoLabel || i.motivo || diag.titulo };
        });
        const diagnosticos = Object.values(diagMap).sort((a, b) => b.val - a.val);

        const cnesAlerts = linhasEnriquecidas.filter(l => l.cruzamento.cnes.status === 'CBO_AUSENTE_CNES').length;
        const tetoAlerts = linhasEnriquecidas.filter(l => l.cruzamento.tetoMac.status === 'EXCEDENTE').length;
        const sampleCruz = linhasEnriquecidas[0]?.cruzamento || null;

        panel.innerHTML = `
            <div class="glosas-drawer-header">
                <div>
                    <span class="glosas-drawer-kicker">Auditoria Detalhada de Glosa</span>
                    <h3>${esc(titulo)}</h3>
                    <p>${esc(subtitulo)}</p>
                </div>
                <div class="glosas-drawer-actions">
                    <button type="button" class="glosa-btn-export" onclick="GlosasModule.exportarExcel('drawer')">
                        <i class="fas fa-file-excel"></i> Exportar Dossiê
                    </button>
                    <button type="button" class="glosas-drawer-close" onclick="GlosasModule.fecharDrawer()" aria-label="Fechar painel">&times;</button>
                </div>
            </div>

            <div class="glosas-drawer-kpis">
                <div class="glosa-mini-kpi"><span>Valor Glosado</span><strong class="mono text-red">${formatMoeda(totalVal)}</strong></div>
                <div class="glosa-mini-kpi"><span>Qtd. Glosada</span><strong class="mono">${formatNumero(totalQtd)}</strong></div>
                <div class="glosa-mini-kpi"><span>Valor Apresentado</span><strong class="mono">${formatMoeda(totalApres)}</strong></div>
                <div class="glosa-mini-kpi"><span>Ocorrências</span><strong class="mono">${itens.length}</strong></div>
            </div>

            <div class="glosas-drawer-section">
                <h4><i class="fas fa-microscope"></i> Porquê da Glosa &amp; Ação Corretiva</h4>
                <div class="glosa-diag-list">
                    ${diagnosticos.map(d => `
                        <div class="glosa-diag-card ${d.diag.isFallback ? 'is-fallback' : ''}">
                            <div class="glosa-diag-head">
                                <span class="glosa-cat-badge">${esc(d.diag.categoria)}</span>
                                <span class="mono text-red fw-bold">${formatMoeda(d.val)} (${formatNumero(d.qtd)} un.)</span>
                            </div>
                            <div class="glosa-diag-title">${esc(d.diag.motivoOriginal || d.diag.titulo)}</div>
                            <p class="glosa-diag-text"><strong>Por quê:</strong> ${esc(d.diag.explicacao)}</p>
                            <p class="glosa-diag-action"><strong>Como corrigir:</strong> ${esc(d.diag.acaoCorretiva)}</p>
                        </div>
                    `).join('')}
                </div>
            </div>

            <div class="glosas-drawer-section">
                <h4><i class="fas fa-project-diagram"></i> Cruzamento Automático (SIGTAP × CNES × Teto MAC)</h4>
                <div class="glosa-cross-grid">
                    <div class="glosa-cross-card">
                        <span class="glosa-cross-lbl">Vínculo CBO × SCNES</span>
                        <strong>${cnesAlerts > 0 ? `${cnesAlerts} item(ns) sem vínculo ativo` : (sampleCruz ? esc(sampleCruz.cnes.label) : '—')}</strong>
                        <small>${sampleCruz ? esc(sampleCruz.cnes.detalhe) : ''}</small>
                    </div>
                    <div class="glosa-cross-card">
                        <span class="glosa-cross-lbl">Teto MAC (Portaria)</span>
                        <strong>${tetoAlerts > 0 ? `${tetoAlerts} competência(s) acima do teto` : (sampleCruz ? esc(sampleCruz.tetoMac.label) : '—')}</strong>
                        <small>${sampleCruz ? esc(sampleCruz.tetoMac.detalhe) : ''}</small>
                    </div>
                </div>
            </div>

            <div class="glosas-drawer-section">
                <h4><i class="fas fa-list-alt"></i> Procedimentos, CBOs e Competências Glosadas</h4>
                <div class="glosas-drawer-table-wrap">
                    <table class="data-table glosas-drawer-table">
                        <thead>
                            <tr>
                                <th>Comp.</th>
                                <th>${type === 'unidade' ? 'Procedimento' : 'Unidade'}</th>
                                <th>CBO</th>
                                <th>Motivo &amp; Cruzamentos</th>
                                <th class="text-right">Qtd.</th>
                                <th class="text-right">Valor (R$)</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${linhasEnriquecidas.map(l => `
                                <tr>
                                    <td class="mono">${esc(l.cmp || '—')}</td>
                                    <td>
                                        ${type === 'unidade'
                                            ? `<div class="table-code">${esc(l.proc || '—')}</div><div class="fw-bold">${esc(l.procDesc)}</div>`
                                            : `<div class="fw-bold">${esc(l.uNome)}</div><small class="text-muted">CNES ${esc(l.uCnes || '—')} • ${esc(l.proc || '')}</small>`
                                        }
                                    </td>
                                    <td>
                                        <div class="table-code">${esc(l.cbo || '—')}</div>
                                        <small>${esc(l.cboDesc)}</small>
                                    </td>
                                    <td>
                                        <div class="glosa-motivo-chip">${esc(l.motivoExibicao || 'Crítica textual ausente')}</div>
                                        <div class="glosa-badges-row">
                                            <span class="glosa-status-pill ${cnesBadgeClass(l.cruzamento.cnes.status)}" title="${esc(l.cruzamento.cnes.detalhe)}">${esc(l.cruzamento.cnes.label)}</span>
                                            <span class="glosa-status-pill ${tetoBadgeClass(l.cruzamento.tetoMac.status)}" title="${esc(l.cruzamento.tetoMac.detalhe)}">${esc(l.cruzamento.tetoMac.label)}</span>
                                            ${l.cruzamento.sigtap.encontrado ? `<span class="glosa-status-pill badge-info">SIGTAP VL_SA: ${formatMoeda(l.cruzamento.sigtap.vlSa)}</span>` : ''}
                                        </div>
                                    </td>
                                    <td class="text-right mono">${formatNumero(l.qtdGlosada)}</td>
                                    <td class="text-right mono text-red fw-bold">${formatMoeda(l.valGlosado)}</td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        `;

        overlay.classList.remove('hidden');
    }

    function abrirDrawer(type, key, cmp = null) {
        ensureDrawerDom();
        state.drawer = { type, key, cmp: cmp || null };
        renderDrawerContent();
    }

    function abrirDrawerFromEl(el) {
        if (!el || !el.dataset) return;
        abrirDrawer(el.dataset.drawerType, el.dataset.drawerKey, el.dataset.drawerCmp || null);
    }

    function fecharDrawer() {
        state.drawer = null;
        const overlay = document.getElementById('glosasDrawerOverlay');
        if (overlay) overlay.classList.add('hidden');
    }

    function setTab(tab) {
        if (!['unidades', 'motivos', 'procedimentos'].includes(tab)) return;
        state.activeTab = tab;
        if (state.lastData) render(state.lastData);
    }

    function setFilter(key, val) {
        if (!(key in state.filters)) return;
        state.filters[key] = val;
        if (state.lastData) render(state.lastData);
    }

    function clearFilters() {
        state.filters = { search: '', motivo: 'all', cmp: 'all' };
        if (state.lastData) render(state.lastData);
    }

    function renderBannerHistorico(vm) {
        const banner = document.getElementById('glosasDiagnosticoBanner');
        if (!banner) return;
        const comps = vm.kpis.competenciasSemMotivo || [];
        if (!comps.length) {
            banner.classList.add('hidden');
            banner.innerHTML = '';
            return;
        }
        banner.classList.remove('hidden');
        banner.innerHTML = `
            <div class="glosas-banner-icon"><i class="fas fa-info-circle"></i></div>
            <div class="glosas-banner-body">
                <strong>Bases históricas sem o texto literal da crítica SIA/SUS (${esc(comps.join(', '))})</strong>
                <p>Essas competências foram gravadas no banco antes da captura automática da coluna de situação/glosa do arquivo TXT. O ARGOS já está exibindo <strong>indícios por cruzamento automático (CNES × SIGTAP × Teto MAC)</strong>; para exibir a crítica textual literal linha a linha do DATASUS, reimporte o arquivo <code>.TXT</code> na aba <strong>Arquivos</strong>.</p>
            </div>
        `;
    }

    function render(data) {
        if (!data) return;
        state.lastData = data;
        const vm = buildViewModel(data, state.filters);
        state.lastViewModel = vm;

        renderKpis(vm);
        renderHeatmap(data);
        renderBannerHistorico(vm);
        syncFilterControls(vm);
        renderActiveTable(vm);

        if (state.drawer) {
            renderDrawerContent();
        }
    }

    async function exportarExcel(scope = 'geral') {
        const vm = state.lastViewModel || (state.lastData ? buildViewModel(state.lastData, state.filters) : null);
        if (!vm) return;

        let itens = vm.filtradas;
        let scopeTitle = 'Dossiê Geral de Glosas (Filtros Ativos)';

        if (scope === 'drawer' && state.drawer) {
            const { type, key, cmp } = state.drawer;
            if (type === 'unidade') {
                const u = vm.porUnidade.find(x => x.uId === key);
                if (u) {
                    itens = cmp ? u.itens.filter(i => i.cmp === cmp) : u.itens;
                    scopeTitle = `Dossiê de Glosas — ${u.uNome}${cmp ? ' (' + cmp + ')' : ''}`;
                }
            } else if (type === 'motivo') {
                const m = vm.porMotivo.find(x => x.motivoKey === key);
                if (m) { itens = m.itens; scopeTitle = `Dossiê de Glosas — ${m.motivoLabel}`; }
            } else {
                const pc = vm.porProcedimentoCbo.find(x => x.pcKey === key);
                if (pc) { itens = pc.itens; scopeTitle = `Dossiê de Glosas — ${pc.proc} / CBO ${pc.cbo}`; }
            }
        }

        const resumoRows = vm.porUnidade.map(u => ({
            CNES: u.uCnes || '—',
            Unidade: u.uNome,
            'Principal Motivo': u.principalMotivo,
            'Procs Afetados': u.qtdProcs,
            'CBOs Afetados': u.qtdCbos,
            'Qtd. Glosada': u.qtdGlosada,
            'Valor Glosado (R$)': u.valGlosado,
            '% da Glosa Total': Number((u.pctTotal || 0).toFixed(2))
        }));

        const detalheRows = itens.map(i => {
            const resolved = (i.diagnosticoResolved && i.cruzamentoResolved)
                ? { diagnostico: i.diagnosticoResolved, cruzamento: i.cruzamentoResolved, motivoLabel: i.motivoLabel || i.motivo }
                : resolverDiagnosticoItem(i, state.lastData);
            const diag = resolved.diagnostico;
            const cruz = resolved.cruzamento;
            return {
                Competência: i.cmp || '—',
                CNES: i.uCnes || '—',
                Unidade: i.uNome,
                Procedimento: i.proc || '—',
                'Descrição Procedimento': i.procDesc,
                CBO: i.cbo || '—',
                'Descrição CBO': i.cboDesc,
                'Motivo / Diagnóstico': i.motivo || resolved.motivoLabel || 'Crítica textual ausente',
                Categoria: diag.categoria,
                'Explicação Técnica': diag.explicacao,
                'Ação Corretiva': diag.acaoCorretiva,
                'Cruzamento CNES': cruz.cnes.label,
                'Cruzamento Teto MAC': cruz.tetoMac.label,
                'Qtd. Glosada': i.qtdGlosada,
                'Valor Glosado (R$)': i.valGlosado
            };
        });

        const filename = `Dossie_Glosas_${Date.now()}.xlsx`;
        const ExcelJSClass = typeof ExcelJS !== 'undefined' ? ExcelJS : (window.ExcelJS || null);
        const headerHelper = typeof ArgosExcelHeader !== 'undefined' ? ArgosExcelHeader : (window.ArgosExcelHeader || null);

        if (ExcelJSClass && headerHelper && typeof headerHelper.exportObjectsWorkbook === 'function') {
            await headerHelper.exportObjectsWorkbook(ExcelJSClass, {
                filename,
                sheets: [
                    { name: 'Detalhamento e Diagnóstico', reportTitle: scopeTitle, subtitle: `Gerado em ${new Date().toLocaleString('pt-BR')}`, rows: detalheRows },
                    { name: 'Resumo por Unidade', reportTitle: 'Resumo de Glosas por Unidade', subtitle: `Gerado em ${new Date().toLocaleString('pt-BR')}`, rows: resumoRows }
                ]
            });
            return;
        }

        if (typeof XLSX !== 'undefined') {
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalheRows), 'Detalhamento');
            XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumoRows), 'Resumo Unidades');
            XLSX.writeFile(wb, filename);
            return;
        }

        if (typeof window.showToast === 'function') {
            window.showToast('⚠️ Biblioteca de exportação Excel indisponível.', 'warn');
        }
    }

    return {
        render,
        buildViewModel,
        diagnosticarMotivo,
        cruzarContexto,
        setTab,
        setFilter,
        clearFilters,
        abrirDrawer,
        abrirDrawerFromEl,
        fecharDrawer,
        exportarExcel,
        getState: () => state
    };
})();
