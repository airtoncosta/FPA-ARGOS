/**
 * FPA ARGOS — BpaEditorCore
 * Motor isomórfico (Browser + Node.js) para leitura posicional completa,
 * validação determinística, edição individual/lote, auditoria de diff e
 * exportação ANSI/Latin-1 oficial do DATASUS (BPA-I 351 bytes / BPA-C 48 bytes).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.BpaEditorCore = api;
    }
})(typeof window === 'object' ? window : globalThis, function () {
    'use strict';

    const BPA_I_FIELDS = [
        { key: 'tipoRegistro', label: 'Tipo de Registro', group: 'estabelecimento', start: 1, end: 2, length: 2, type: 'num', pad: 'zero', editable: false, defaultValue: '03' },
        { key: 'cnes', label: 'CNES Estabelecimento', group: 'estabelecimento', start: 3, end: 9, length: 7, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'competencia', label: 'Competência (AAAAMM)', group: 'estabelecimento', start: 10, end: 15, length: 6, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'cnsProfissional', label: 'CNS do Profissional', group: 'profissional', start: 16, end: 30, length: 15, type: 'cns', pad: 'zero', editable: true, required: true },
        { key: 'cbo', label: 'CBO do Profissional', group: 'profissional', start: 31, end: 36, length: 6, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'dtAtendimento', label: 'Data do Atendimento', group: 'atendimento', start: 37, end: 44, length: 8, type: 'date', pad: 'zero', editable: true, required: true },
        { key: 'folha', label: 'Número da Folha', group: 'profissional', start: 45, end: 47, length: 3, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'sequencia', label: 'Sequência na Folha', group: 'profissional', start: 48, end: 49, length: 2, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'procedimento', label: 'Procedimento SIGTAP', group: 'atendimento', start: 50, end: 59, length: 10, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'cnsPaciente', label: 'CNS do Paciente', group: 'paciente', start: 60, end: 74, length: 15, type: 'cns', pad: 'space', editable: true },
        { key: 'sexo', label: 'Sexo do Paciente', group: 'paciente', start: 75, end: 75, length: 1, type: 'text', pad: 'space', editable: true, required: true, options: ['M', 'F'] },
        { key: 'municipioIbge', label: 'Município IBGE', group: 'endereco', start: 76, end: 81, length: 6, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'cid', label: 'CID-10 Principal', group: 'atendimento', start: 82, end: 85, length: 4, type: 'alpha', pad: 'space', editable: true },
        { key: 'idade', label: 'Idade do Paciente', group: 'paciente', start: 86, end: 88, length: 3, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'quantidade', label: 'Quantidade Realizada', group: 'atendimento', start: 89, end: 94, length: 6, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'caraterAtendimento', label: 'Caráter Atendimento', group: 'atendimento', start: 95, end: 96, length: 2, type: 'num', pad: 'zero', editable: true, required: true, options: ['01', '02', '03'] },
        { key: 'autorizacao', label: 'Nº de Autorização (APAC)', group: 'atendimento', start: 97, end: 109, length: 13, type: 'alpha', pad: 'space', editable: true },
        { key: 'origem', label: 'Origem do Registro', group: 'atendimento', start: 110, end: 112, length: 3, type: 'text', pad: 'space', editable: true, defaultValue: 'BPA' },
        { key: 'nomePaciente', label: 'Nome do Paciente', group: 'paciente', start: 113, end: 142, length: 30, type: 'text', pad: 'space', editable: true, required: true },
        { key: 'dtNascimento', label: 'Data de Nascimento', group: 'paciente', start: 143, end: 150, length: 8, type: 'date', pad: 'zero', editable: true, required: true },
        { key: 'racaCor', label: 'Raça / Cor', group: 'paciente', start: 151, end: 152, length: 2, type: 'num', pad: 'zero', editable: true, required: true, options: ['01', '02', '03', '04', '05', '99'] },
        { key: 'etnia', label: 'Etnia Indígena', group: 'paciente', start: 153, end: 156, length: 4, type: 'alpha', pad: 'space', editable: true },
        { key: 'nacionalidade', label: 'Nacionalidade', group: 'paciente', start: 157, end: 159, length: 3, type: 'num', pad: 'zero', editable: true, defaultValue: '010' },
        { key: 'servico', label: 'Serviço Especializado', group: 'profissional', start: 160, end: 162, length: 3, type: 'alpha', pad: 'space', editable: true },
        { key: 'classificacao', label: 'Classificação Serviço', group: 'profissional', start: 163, end: 165, length: 3, type: 'alpha', pad: 'space', editable: true },
        { key: 'codigoEquipe', label: 'Código da Equipe (INE)', group: 'estabelecimento', start: 166, end: 173, length: 8, type: 'alpha', pad: 'space', editable: true },
        { key: 'codigoArea', label: 'Código da Área', group: 'estabelecimento', start: 174, end: 177, length: 4, type: 'alpha', pad: 'space', editable: true },
        { key: 'cnpjExecutante', label: 'CNPJ Executante', group: 'estabelecimento', start: 178, end: 191, length: 14, type: 'alpha', pad: 'space', editable: true },
        { key: 'cep', label: 'CEP do Paciente', group: 'endereco', start: 192, end: 199, length: 8, type: 'num', pad: 'zero', editable: true },
        { key: 'codigoLogradouro', label: 'Código Logradouro', group: 'endereco', start: 200, end: 202, length: 3, type: 'num', pad: 'zero', editable: true },
        { key: 'logradouro', label: 'Nome do Logradouro', group: 'endereco', start: 203, end: 232, length: 30, type: 'text', pad: 'space', editable: true },
        { key: 'complemento', label: 'Complemento', group: 'endereco', start: 233, end: 242, length: 10, type: 'alpha', pad: 'space', editable: true },
        { key: 'numero', label: 'Número do Endereço', group: 'endereco', start: 243, end: 247, length: 5, type: 'alpha', pad: 'space', editable: true },
        { key: 'bairro', label: 'Bairro do Paciente', group: 'endereco', start: 248, end: 277, length: 30, type: 'text', pad: 'space', editable: true },
        { key: 'telefone', label: 'Telefone Contato', group: 'endereco', start: 278, end: 288, length: 11, type: 'alpha', pad: 'space', editable: true },
        { key: 'reservadoDatasus', label: 'Reservado DATASUS', group: 'sistema', start: 289, end: 338, length: 50, type: 'alpha', pad: 'space', editable: false },
        { key: 'cpfPaciente', label: 'CPF do Paciente', group: 'paciente', start: 339, end: 349, length: 11, type: 'cpf', pad: 'space', editable: true },
        { key: 'situacaoRua', label: 'Situação de Rua', group: 'paciente', start: 350, end: 350, length: 1, type: 'flag', pad: 'space', editable: true, options: [' ', 'S', 'N'] },
        { key: 'semCpfFlag', label: 'Pessoa sem CPF / Reg. Civil', group: 'paciente', start: 351, end: 351, length: 1, type: 'flag', pad: 'space', editable: true, options: [' ', 'S'] }
    ];

    const BPA_C_FIELDS = [
        { key: 'tipoRegistro', label: 'Tipo de Registro', group: 'estabelecimento', start: 1, end: 2, length: 2, type: 'num', pad: 'zero', editable: false, defaultValue: '02' },
        { key: 'cnes', label: 'CNES Estabelecimento', group: 'estabelecimento', start: 3, end: 9, length: 7, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'competencia', label: 'Competência (AAAAMM)', group: 'estabelecimento', start: 10, end: 15, length: 6, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'cbo', label: 'CBO do Profissional', group: 'profissional', start: 16, end: 21, length: 6, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'folha', label: 'Número da Folha', group: 'profissional', start: 22, end: 24, length: 3, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'sequencia', label: 'Sequência na Folha', group: 'profissional', start: 25, end: 26, length: 2, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'procedimento', label: 'Procedimento SIGTAP', group: 'atendimento', start: 27, end: 36, length: 10, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'idade', label: 'Idade', group: 'paciente', start: 37, end: 39, length: 3, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'quantidade', label: 'Quantidade Realizada', group: 'atendimento', start: 40, end: 45, length: 6, type: 'num', pad: 'zero', editable: true, required: true },
        { key: 'origem', label: 'Origem do Registro', group: 'atendimento', start: 46, end: 48, length: 3, type: 'text', pad: 'space', editable: true, defaultValue: 'BPA' }
    ];

    const FIELD_SCHEMA_MAP = {
        '03': Object.fromEntries(BPA_I_FIELDS.map(f => [f.key, f])),
        '02': Object.fromEntries(BPA_C_FIELDS.map(f => [f.key, f]))
    };

    const digits = (v) => String(v ?? '').replace(/\D/g, '');

    function tryDecodeUtf8FromLatin1(str) {
        let out = String(str ?? '');
        for (let pass = 0; pass < 2; pass++) {
            if (!/[\u00C2-\u00F4][\u0080-\u00BF]/.test(out)) break;
            try {
                const bytes = new Uint8Array(out.length);
                let convertible = true;
                for (let i = 0; i < out.length; i++) {
                    const code = out.charCodeAt(i);
                    if (code > 255) {
                        convertible = false;
                        break;
                    }
                    bytes[i] = code;
                }
                if (!convertible || typeof TextDecoder === 'undefined') break;
                const decoded = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
                if (decoded === out) break;
                out = decoded;
            } catch (_e) {
                break;
            }
        }
        return out;
    }

    function hasMojibakeOrNonAscii(str) {
        const s = String(str ?? '');
        return /[^\x20-\x7E]/.test(s) || /[\u00C2-\u00F4][\u0080-\u00BF]/.test(s);
    }

    function normalizeBpaText(str) {
        let cleaned = tryDecodeUtf8FromLatin1(String(str ?? ''));
        cleaned = cleaned
            .replace(/[\u00B4`\u2018\u2019']/g, ' ')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/[^\x20-\x7E]/g, ' ')
            .toUpperCase()
            .replace(/\s{2,}/g, ' ')
            .trim();
        return cleaned;
    }

    function isValidCpf(cpf) {
        const clean = digits(cpf);
        if (!/^\d{11}$/.test(clean) || /^(.)\1+$/.test(clean)) return false;
        for (let n = 9; n < 11; n++) {
            let sum = 0;
            for (let i = 0; i < n; i++) sum += Number(clean[i]) * (n + 1 - i);
            const dv = ((sum * 10) % 11) % 10;
            if (dv !== Number(clean[n])) return false;
        }
        return true;
    }

    function isValidCns(cns) {
        const clean = digits(cns);
        if (!/^[12789]\d{14}$/.test(clean) || /^(.)\1+$/.test(clean)) return false;
        let sum = 0;
        for (let i = 0; i < 15; i++) {
            sum += Number(clean[i]) * (15 - i);
        }
        return sum % 11 === 0;
    }

    function isValidDate(yyyymmdd) {
        const s = String(yyyymmdd ?? '').trim();
        if (!/^\d{8}$/.test(s)) return false;
        const y = Number(s.slice(0, 4));
        const m = Number(s.slice(4, 6));
        const d = Number(s.slice(6, 8));
        if (m < 1 || m > 12 || d < 1 || d > 31) return false;
        const dt = new Date(Date.UTC(y, m - 1, d));
        return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
    }

    function calculateAge(birthYYYYMMDD, serviceYYYYMMDD) {
        if (!isValidDate(birthYYYYMMDD) || !isValidDate(serviceYYYYMMDD)) return null;
        const by = Number(birthYYYYMMDD.slice(0, 4));
        const bm = Number(birthYYYYMMDD.slice(4, 6));
        const bd = Number(birthYYYYMMDD.slice(6, 8));
        const sy = Number(serviceYYYYMMDD.slice(0, 4));
        const sm = Number(serviceYYYYMMDD.slice(4, 6));
        const sd = Number(serviceYYYYMMDD.slice(6, 8));
        if (birthYYYYMMDD > serviceYYYYMMDD) return null;
        let age = sy - by;
        if (sm < bm || (sm === bm && sd < bd)) age -= 1;
        return age >= 0 ? age : null;
    }

    function calcHeaderControl(records) {
        let sum = 0n;
        for (const r of records || []) {
            const fields = r.fields || r;
            const procStr = digits(fields.procedimento || '0');
            const qtdStr = digits(fields.quantidade || '0');
            if (!procStr) continue;
            sum = (sum + BigInt(procStr) + BigInt(qtdStr || '0')) % 1111n;
        }
        return String(Number(sum) + 1111).padStart(4, '0');
    }

    function getSchemaForRecord(recordOrType) {
        const rt = typeof recordOrType === 'string'
            ? recordOrType
            : (recordOrType?.recordType || recordOrType?.fields?.tipoRegistro || (recordOrType?.tipo === 'BPA-C' ? '02' : '03'));
        return rt === '02' ? BPA_C_FIELDS : BPA_I_FIELDS;
    }

    function formatFieldForStorage(schema, rawSlice) {
        if (schema.type === 'flag') {
            return rawSlice && rawSlice.length >= 1 ? rawSlice[0] : ' ';
        }
        return String(rawSlice ?? '').trim();
    }

    function formatValueForEdit(schema, value) {
        if (schema.type === 'flag') {
            const ch = String(value ?? ' ').toUpperCase();
            return ch === '' || ch === ' ' ? ' ' : ch[0];
        }
        if (schema.type === 'num' || schema.type === 'date' || schema.type === 'cpf' || schema.type === 'cns') {
            const d = digits(value);
            if (!d) return '';
            if (schema.pad === 'zero' && schema.length <= 15) {
                return d.slice(0, schema.length).padStart(schema.length, '0');
            }
            return d.slice(0, schema.length);
        }
        return normalizeBpaText(value).slice(0, schema.length);
    }

    function serializeField(schema, value) {
        if (schema.type === 'flag') {
            const ch = String(value ?? ' ');
            return (ch.length ? ch[0] : ' ').slice(0, 1);
        }
        const raw = String(value ?? '');
        if (schema.pad === 'zero') {
            const clean = digits(raw);
            if (!clean && !schema.required && schema.key !== 'tipoRegistro') {
                return ' '.repeat(schema.length);
            }
            return clean.slice(0, schema.length).padStart(schema.length, '0');
        }
        const txt = schema.key === 'reservadoDatasus' ? raw : normalizeBpaText(raw);
        return txt.slice(0, schema.length).padEnd(schema.length, ' ');
    }

    function extractShiftedCpfCandidate(record) {
        const f = record.fields;
        const tailSource = record.raw && record.raw.length >= 351 && f.cpfPaciente === (record.originalFields?.cpfPaciente ?? f.cpfPaciente)
            ? record.raw.slice(338, 351)
            : (String(f.cpfPaciente || '').padEnd(11, ' ') + String(f.situacaoRua || ' ')[0] + String(f.semCpfFlag || ' ')[0]);
        const combined = digits(tailSource);
        if (combined.length === 11 && isValidCpf(combined)) {
            return combined;
        }
        return '';
    }

    function validateRecord(record, sigtapServicesByKey = null) {
        const issues = [];
        const f = record.fields || {};
        const isIndividual = record.recordType === '03';

        if (!/^\d{7}$/.test(digits(f.cnes))) {
            issues.push({ code: 'CNES_INVALID', field: 'cnes', severity: 'error', message: 'CNES deve ter 7 dígitos numéricos.' });
        }
        if (!/^\d{4}(0[1-9]|1[0-2])$/.test(digits(f.competencia))) {
            issues.push({ code: 'COMPETENCIA_INVALID', field: 'competencia', severity: 'error', message: 'Competência inválida (esperado AAAAMM).' });
        }
        if (!/^\d{6}$/.test(digits(f.cbo))) {
            issues.push({ code: 'CBO_INVALID', field: 'cbo', severity: 'error', message: 'CBO deve conter 6 dígitos.' });
        }
        const folhaNum = Number(digits(f.folha) || 0);
        const seqNum = Number(digits(f.sequencia) || 0);
        const maxSeq = isIndividual ? 99 : 20;
        if (folhaNum < 1 || folhaNum > 999) {
            issues.push({ code: 'FOLHA_INVALID', field: 'folha', severity: 'error', message: 'Folha deve estar entre 001 e 999.' });
        }
        if (seqNum < 1 || seqNum > maxSeq) {
            issues.push({ code: 'SEQ_INVALID', field: 'sequencia', severity: 'error', message: `Sequência deve estar entre 01 e ${maxSeq}.` });
        }
        if (!/^\d{10}$/.test(digits(f.procedimento))) {
            issues.push({ code: 'PROC_INVALID', field: 'procedimento', severity: 'error', message: 'Procedimento SIGTAP deve ter 10 dígitos.' });
        }
        const qtdNum = Number(digits(f.quantidade) || 0);
        if (qtdNum < 1) {
            issues.push({ code: 'QTD_INVALID', field: 'quantidade', severity: 'error', message: 'Quantidade deve ser maior que zero.' });
        }
        const idadeNum = f.idade === '' ? -1 : Number(digits(f.idade));
        if (idadeNum < 0 || idadeNum > 130) {
            issues.push({ code: 'IDADE_INVALID', field: 'idade', severity: 'error', message: 'Idade deve estar entre 000 e 130.' });
        }

        if (!isIndividual) return issues;

        if (!isValidCns(f.cnsProfissional)) {
            issues.push({ code: 'CNS_PROF_INVALID', field: 'cnsProfissional', severity: 'error', message: 'CNS do profissional inválido pelo Módulo 11.' });
        }
        if (!isValidDate(f.dtAtendimento)) {
            issues.push({ code: 'DT_ATEND_INVALID', field: 'dtAtendimento', severity: 'error', message: 'Data de atendimento inválida (AAAAMMDD).' });
        } else if (f.competencia && f.dtAtendimento.slice(0, 6) !== digits(f.competencia)) {
            issues.push({ code: 'DT_ATEND_COMP_MISMATCH', field: 'dtAtendimento', severity: 'warning', message: 'Data de atendimento fora da competência da linha.' });
        }
        if (!isValidDate(f.dtNascimento)) {
            issues.push({ code: 'DT_NASC_INVALID', field: 'dtNascimento', severity: 'error', message: 'Data de nascimento inválida (AAAAMMDD).' });
        }
        const calcAge = calculateAge(f.dtNascimento, f.dtAtendimento);
        if (calcAge !== null && idadeNum !== calcAge) {
            issues.push({ code: 'AGE_MISMATCH', field: 'idade', severity: 'warning', message: `Idade informada (${idadeNum}) difere da calculada (${calcAge}).` });
        }
        if (!['M', 'F'].includes(String(f.sexo || '').toUpperCase())) {
            issues.push({ code: 'SEXO_INVALID', field: 'sexo', severity: 'error', message: 'Sexo deve ser M ou F.' });
        }

        const hasCpf = Boolean(String(f.cpfPaciente || '').trim());
        const hasCns = Boolean(String(f.cnsPaciente || '').trim());
        if (hasCpf) {
            if (!isValidCpf(f.cpfPaciente)) {
                const candidate = extractShiftedCpfCandidate(record);
                issues.push({
                    code: candidate ? 'SHIFTED_CPF_SPILL' : 'CPF_INVALID',
                    field: 'cpfPaciente',
                    severity: 'error',
                    message: candidate
                        ? `CPF deslocado/cortado na linha (${f.cpfPaciente}); possível CPF válido ${candidate}.`
                        : `CPF do paciente inválido pelo Módulo 11 (${f.cpfPaciente}).`
                });
            }
            if (hasCns) {
                issues.push({ code: 'BOTH_CPF_CNS', field: 'cnsPaciente', severity: 'warning', message: 'Paciente possui CPF e CNS preenchidos simultaneamente.' });
            }
            if (f.semCpfFlag !== ' ') {
                issues.push({ code: 'FLAG_351_MISMATCH', field: 'semCpfFlag', severity: 'error', message: `Byte 351 deve ser espaço (' ') quando há CPF (atual: '${f.semCpfFlag}').` });
            }
        } else if (hasCns) {
            if (!isValidCns(f.cnsPaciente)) {
                issues.push({ code: 'CNS_PAC_INVALID', field: 'cnsPaciente', severity: 'error', message: `CNS do paciente inválido pelo Módulo 11 (${f.cnsPaciente}).` });
            }
            if (f.semCpfFlag !== 'S') {
                issues.push({ code: 'FLAG_351_MISMATCH', field: 'semCpfFlag', severity: 'error', message: `Byte 351 deve ser 'S' para paciente sem CPF (atual: '${f.semCpfFlag}').` });
            }
        } else {
            issues.push({ code: 'NO_PATIENT_DOC', field: 'cpfPaciente', severity: 'error', message: 'Paciente sem CPF e sem CNS informado.' });
        }

        if (f.racaCor === '05' && !String(f.etnia || '').trim()) {
            issues.push({ code: 'RACE_05_NO_ETHNICITY', field: 'etnia', severity: 'error', message: 'Raça 05 (Indígena) exige código de Etnia de 4 dígitos.' });
        }
        if (Boolean(f.servico && !f.classificacao) || Boolean(!f.servico && f.classificacao)) {
            issues.push({ code: 'SERVICO_INCOMPLETO', field: 'servico', severity: 'warning', message: 'Serviço e Classificação devem ser preenchidos juntos ou ambos vazios.' });
        }
        if (sigtapServicesByKey) {
            const procCode = digits(f.procedimento);
            const compCode = digits(f.competencia);
            const sigEntry = sigtapServicesByKey[`${compCode}:${procCode}`] || sigtapServicesByKey[procCode];
            if (sigEntry && sigEntry.loaded === true && Array.isArray(sigEntry.servicos)) {
                const allowedPairs = [...new Set(
                    sigEntry.servicos
                        .map(s => `${String(s.servico || '').trim().padStart(3, '0')}/${String(s.classificacao || '').trim().padStart(3, '0')}`)
                        .filter(p => /^\d{3}\/\d{3}$/.test(p))
                )];
                const infServ = String(f.servico || '').trim();
                const infClass = String(f.classificacao || '').trim();
                const preview = allowedPairs.slice(0, 6).join(', ') + (allowedPairs.length > 6 ? '...' : '');

                if (allowedPairs.length === 0) {
                    if (infServ || infClass) {
                        issues.push({
                            code: 'SIGTAP_SERVICO_UNEXPECTED',
                            field: 'servico',
                            severity: 'warning',
                            message: `Procedimento ${procCode} não possui Serviço/Classificação habilitado no SIGTAP (informado ${infServ}/${infClass}).`
                        });
                    }
                } else if (!infServ && !infClass) {
                    issues.push({
                        code: 'SIGTAP_SERVICO_REQUIRED',
                        field: 'servico',
                        severity: 'warning',
                        message: `Procedimento ${procCode} exige Serviço/Classificação no SIGTAP (habilitados: ${preview}).`
                    });
                } else if (infServ && infClass) {
                    const pair = `${infServ.padStart(3, '0')}/${infClass.padStart(3, '0')}`;
                    if (!allowedPairs.includes(pair)) {
                        issues.push({
                            code: 'SIGTAP_SERVICO_INVALID',
                            field: 'servico',
                            severity: 'warning',
                            message: `Serviço/Classificação ${pair} não habilitado no SIGTAP para ${procCode} (habilitados: ${preview}).`
                        });
                    }
                }
            }
        }
        for (const textKey of ['nomePaciente', 'logradouro', 'complemento', 'bairro', 'numero']) {
            if (hasMojibakeOrNonAscii(f[textKey])) {
                issues.push({ code: 'MOJIBAKE_TEXT', field: textKey, severity: 'error', message: `Texto contém acentos ou mojibake UTF-8 (${f[textKey]}).` });
            }
        }
        if (record.rawLength && record.rawLength !== 351) {
            issues.push({ code: 'LINE_LENGTH', field: 'tipoRegistro', severity: 'warning', message: `Comprimento original da linha era ${record.rawLength} chars (esperado 351).` });
        }

        return issues;
    }

    function validateAll(records, sigtapServicesByKey = null) {
        const errorsByRowId = {};
        const sheetIssues = [];
        let totalErrors = 0;
        let totalWarnings = 0;

        const sheetsI = new Map();
        const sheetsC = new Map();

        for (const rec of records || []) {
            const recIssues = validateRecord(rec, sigtapServicesByKey);
            errorsByRowId[rec.rowId] = recIssues;

            const f = rec.fields;
            const folhaKey = String(f.folha || '').padStart(3, '0');
            if (rec.recordType === '03') {
                if (!sheetsI.has(folhaKey)) sheetsI.set(folhaKey, []);
                sheetsI.get(folhaKey).push(rec);
            } else {
                if (!sheetsC.has(folhaKey)) sheetsC.set(folhaKey, []);
                sheetsC.get(folhaKey).push(rec);
            }
        }

        for (const [folha, list] of sheetsI.entries()) {
            if (list.length > 99) {
                const msg = `Folha ${folha} (BPA-I) excede o limite de 99 atendimentos (${list.length}).`;
                sheetIssues.push({ folha, tipo: 'BPA-I', code: 'FOLHA_OVERFLOW', severity: 'error', message: msg });
                for (const r of list) errorsByRowId[r.rowId].push({ code: 'FOLHA_OVERFLOW', field: 'folha', severity: 'error', message: msg });
            }
            const docs = new Set(list.map(r => r.fields.cnsProfissional));
            if (docs.size > 1) {
                const msg = `Folha ${folha} mistura ${docs.size} profissionais distintos.`;
                sheetIssues.push({ folha, tipo: 'BPA-I', code: 'FOLHA_MIXED_PROF', severity: 'error', message: msg });
                for (const r of list) errorsByRowId[r.rowId].push({ code: 'FOLHA_MIXED_PROF', field: 'cnsProfissional', severity: 'error', message: msg });
            }
            const combos = new Set(list.map(r => `${r.fields.cnes}|${r.fields.cnsProfissional}|${r.fields.cbo}`));
            if (combos.size > 1 && docs.size === 1) {
                const msg = `Folha ${folha} mistura CNES ou CBO distintos para o mesmo profissional.`;
                sheetIssues.push({ folha, tipo: 'BPA-I', code: 'FOLHA_MIXED_CBO', severity: 'warning', message: msg });
                for (const r of list) errorsByRowId[r.rowId].push({ code: 'FOLHA_MIXED_CBO', field: 'cbo', severity: 'warning', message: msg });
            }
        }

        for (const [folha, list] of sheetsC.entries()) {
            if (list.length > 20) {
                const msg = `Folha ${folha} (BPA-C) excede o limite de 20 registros (${list.length}).`;
                sheetIssues.push({ folha, tipo: 'BPA-C', code: 'FOLHA_OVERFLOW', severity: 'error', message: msg });
                for (const r of list) errorsByRowId[r.rowId].push({ code: 'FOLHA_OVERFLOW', field: 'folha', severity: 'error', message: msg });
            }
        }

        for (const list of Object.values(errorsByRowId)) {
            for (const item of list) {
                if (item.severity === 'error') totalErrors++;
                else totalWarnings++;
            }
        }

        return { errorsByRowId, sheetIssues, totalErrors, totalWarnings };
    }

    function parseFile(text) {
        const normalized = String(text ?? '').replace(/^\uFEFF/, '');
        const rawLines = normalized.split(/\r\n|\n|\r/);
        const parseIssues = [];
        const records = [];
        let header = null;

        rawLines.forEach((raw, idx) => {
            if (!raw || !raw.trim()) return;
            const lineNumber = idx + 1;
            const type = raw.slice(0, 2);

            if (type === '01') {
                if (header) {
                    parseIssues.push({ lineNumber, message: 'Cabeçalho duplicado ignorado.' });
                    return;
                }
                if (!raw.startsWith('01#BPA#')) {
                    parseIssues.push({ lineNumber, message: 'Cabeçalho não inicia com "01#BPA#".' });
                }
                if (raw.length < 126 || raw.length > 132) {
                    parseIssues.push({ lineNumber, message: `Cabeçalho com comprimento incomum (${raw.length} chars).` });
                }
                header = {
                    raw,
                    length: raw.length,
                    indicador: raw.slice(0, 2),
                    sistema: raw.slice(2, 7),
                    competencia: raw.slice(7, 13).trim(),
                    totalLinhas: Number(digits(raw.slice(13, 19)) || 0),
                    totalFolhas: Number(digits(raw.slice(19, 25)) || 0),
                    codigoControle: raw.slice(25, 29).trim(),
                    versaoLayout: raw.slice(120, 126).trim() || 'D05.00'
                };
                return;
            }

            if (type !== '02' && type !== '03') {
                parseIssues.push({ lineNumber, message: `Linha ${lineNumber}: Tipo de registro desconhecido (${type}).` });
                return;
            }

            const schemaList = getSchemaForRecord(type);
            const fields = {};
            for (const schema of schemaList) {
                const slice = raw.slice(schema.start - 1, schema.end);
                fields[schema.key] = formatFieldForStorage(schema, slice);
            }

            const record = {
                rowId: `row_${records.length + 1}`,
                lineNumber,
                recordType: type,
                tipo: type === '03' ? 'BPA-I' : 'BPA-C',
                raw,
                rawLength: raw.length,
                fields,
                originalFields: { ...fields }
            };
            records.push(record);
        });

        if (!header) {
            parseIssues.push({ lineNumber: 1, message: 'Cabeçalho Tipo 01 (#BPA#) não encontrado; será reconstruído na exportação.' });
            const firstComp = records[0]?.fields?.competencia || '';
            header = {
                raw: '',
                length: 126,
                indicador: '01',
                sistema: '#BPA#',
                competencia: firstComp,
                totalLinhas: records.length,
                totalFolhas: new Set(records.map(r => r.fields.folha)).size,
                codigoControle: calcHeaderControl(records),
                versaoLayout: 'D05.00'
            };
        }

        header.mode = header.totalLinhas === records.length + 1 ? 'REMESSA' : 'IMPORT';

        return {
            header,
            records,
            parseIssues
        };
    }

    function updateRecordField(record, key, value, opts = {}) {
        const { autoCalcAge = true, autoSyncFlag351 = true } = opts;
        const schemaMap = FIELD_SCHEMA_MAP[record.recordType];
        const schema = schemaMap && schemaMap[key];
        if (!schema || schema.editable === false) return false;

        const formatted = formatValueForEdit(schema, value);
        record.fields[key] = formatted;

        if (record.recordType === '03') {
            if (autoCalcAge && (key === 'dtNascimento' || key === 'dtAtendimento')) {
                const age = calculateAge(record.fields.dtNascimento, record.fields.dtAtendimento);
                if (age !== null && age <= 130) {
                    record.fields.idade = String(age).padStart(3, '0');
                }
            }
            if (autoSyncFlag351) {
                if (key === 'cpfPaciente') {
                    if (digits(formatted)) {
                        record.fields.semCpfFlag = ' ';
                        record.fields.cnsPaciente = '';
                    } else if (digits(record.fields.cnsPaciente)) {
                        record.fields.semCpfFlag = 'S';
                    }
                } else if (key === 'cnsPaciente') {
                    if (digits(formatted) && !digits(record.fields.cpfPaciente)) {
                        record.fields.semCpfFlag = 'S';
                    }
                }
            }
        }
        return true;
    }

    function applyBatchEdit(records, rowIds, patch, opts = {}) {
        const targetSet = rowIds ? new Set(rowIds) : null;
        let updated = 0;
        for (const rec of records || []) {
            if (targetSet && !targetSet.has(rec.rowId)) continue;
            let touched = false;
            for (const [key, val] of Object.entries(patch || {})) {
                if (updateRecordField(rec, key, val, opts)) {
                    touched = true;
                }
            }
            if (touched) updated++;
        }
        return updated;
    }

    function repairLayoutAnomalies(records) {
        let fixedRecords = 0;
        for (const rec of records || []) {
            if (rec.recordType !== '03') continue;
            let changed = false;
            const f = rec.fields;

            for (const textKey of ['nomePaciente', 'logradouro', 'complemento', 'bairro', 'numero', 'cid', 'autorizacao']) {
                if (hasMojibakeOrNonAscii(f[textKey])) {
                    const clean = normalizeBpaText(f[textKey]);
                    if (clean !== f[textKey]) {
                        f[textKey] = clean.slice(0, FIELD_SCHEMA_MAP['03'][textKey].length);
                        changed = true;
                    }
                }
            }

            if (f.cpfPaciente && !isValidCpf(f.cpfPaciente)) {
                const recoveredCpf = extractShiftedCpfCandidate(rec);
                if (recoveredCpf) {
                    f.cpfPaciente = recoveredCpf;
                    f.situacaoRua = ' ';
                    f.semCpfFlag = ' ';
                    changed = true;
                }
            }

            const hasCpf = Boolean(digits(f.cpfPaciente));
            const hasCns = Boolean(digits(f.cnsPaciente));
            if (hasCpf && f.semCpfFlag !== ' ') {
                f.semCpfFlag = ' ';
                changed = true;
            } else if (!hasCpf && hasCns && f.semCpfFlag !== 'S') {
                f.semCpfFlag = 'S';
                changed = true;
            }

            if (changed) fixedRecords++;
        }
        return fixedRecords;
    }

    function renumberFolhas(records, opts = {}) {
        let currentFolha = Math.max(1, Number(opts.startFolha || 1));
        let seq = 0;
        let lastKey = null;

        for (const rec of records || []) {
            const f = rec.fields;
            const isIndividual = rec.recordType === '03';
            const maxSeq = isIndividual ? 99 : 20;
            const groupKey = isIndividual
                ? `${rec.recordType}|${f.cnes}|${f.cnsProfissional}|${f.cbo}|${f.servico}|${f.classificacao}`
                : `${rec.recordType}|${f.cnes}|${f.cbo}`;

            if (lastKey === null) {
                lastKey = groupKey;
                seq = 1;
            } else if (groupKey !== lastKey || seq >= maxSeq) {
                currentFolha += 1;
                seq = 1;
                lastKey = groupKey;
            } else {
                seq += 1;
            }

            f.folha = String(currentFolha).padStart(3, '0');
            f.sequencia = String(seq).padStart(2, '0');
        }
        return currentFolha;
    }

    function revertRecord(record) {
        if (!record || !record.originalFields) return false;
        record.fields = { ...record.originalFields };
        return true;
    }

    function revertAll(state) {
        for (const rec of state?.records || []) {
            revertRecord(rec);
        }
    }

    function countFolhas(records) {
        return new Set((records || []).map(r => `${r.recordType}:${String(r.fields.folha || '').padStart(3, '0')}`)).size;
    }

    function buildHeaderMetadata(state, exportOptions = {}) {
        const records = state?.records || [];
        const headerMode = exportOptions.headerMode === 'REMESSA' ? 'REMESSA' : 'IMPORT';
        const competencia = digits(exportOptions.competencia || state?.header?.competencia || records[0]?.fields?.competencia || '').padStart(6, '0').slice(0, 6);
        const totalLinhas = headerMode === 'REMESSA' ? records.length + 1 : records.length;
        const totalFolhas = countFolhas(records);
        const codigoControle = calcHeaderControl(records);
        const versaoLayout = String(exportOptions.versaoLayout || state?.header?.versaoLayout || 'D05.00').slice(0, 6).padEnd(6, ' ');

        const line =
            '01#BPA#' +
            competencia +
            String(totalLinhas).padStart(6, '0') +
            String(totalFolhas).padStart(6, '0') +
            codigoControle +
            ' '.repeat(36) +
            '00000000000000' +
            ' '.repeat(41) +
            versaoLayout;

        return {
            line,
            competencia,
            totalLinhas,
            totalFolhas,
            codigoControle,
            versaoLayout: versaoLayout.trim(),
            headerMode
        };
    }

    function computeDiff(state, exportOptions = {}) {
        const recordDiffs = [];
        const editedRowIds = new Set();

        for (let idx = 0; idx < (state?.records?.length || 0); idx++) {
            const rec = state.records[idx];
            const schemaList = getSchemaForRecord(rec);
            for (const schema of schemaList) {
                const before = rec.originalFields[schema.key] ?? '';
                const after = rec.fields[schema.key] ?? '';
                if (before !== after) {
                    editedRowIds.add(rec.rowId);
                    recordDiffs.push({
                        rowId: rec.rowId,
                        rowIndex: idx + 1,
                        lineNumber: rec.lineNumber,
                        tipo: rec.tipo,
                        folha: rec.fields.folha,
                        sequencia: rec.fields.sequencia,
                        paciente: rec.fields.nomePaciente || `Registro ${idx + 1}`,
                        fieldKey: schema.key,
                        fieldLabel: schema.label,
                        before,
                        after
                    });
                }
            }
        }

        const nextHeader = buildHeaderMetadata(state, exportOptions);
        const origHeader = state?.header || {};
        const headerDiff = [];
        if (String(origHeader.competencia || '') !== String(nextHeader.competencia)) {
            headerDiff.push({ fieldLabel: 'Competência do Cabeçalho', before: origHeader.competencia || '', after: nextHeader.competencia });
        }
        if (Number(origHeader.totalLinhas || 0) !== nextHeader.totalLinhas) {
            headerDiff.push({ fieldLabel: `Total de Linhas (${nextHeader.headerMode === 'REMESSA' ? 'Remessa N+1' : 'Importação N'})`, before: String(origHeader.totalLinhas || 0), after: String(nextHeader.totalLinhas) });
        }
        if (Number(origHeader.totalFolhas || 0) !== nextHeader.totalFolhas) {
            headerDiff.push({ fieldLabel: 'Total de Folhas', before: String(origHeader.totalFolhas || 0), after: String(nextHeader.totalFolhas) });
        }
        if (String(origHeader.codigoControle || '') !== String(nextHeader.codigoControle)) {
            headerDiff.push({ fieldLabel: 'Código de Controle (Módulo 1111)', before: origHeader.codigoControle || '', after: nextHeader.codigoControle });
        }

        return {
            headerDiff,
            nextHeader,
            recordDiffs,
            totalRecordsEdited: editedRowIds.size,
            totalFieldsEdited: recordDiffs.length
        };
    }

    function serializeRecord(record) {
        const schemaList = getSchemaForRecord(record);
        return schemaList.map(s => serializeField(s, record.fields[s.key])).join('');
    }

    function serializeFile(state, exportOptions = {}) {
        const headerMeta = buildHeaderMetadata(state, exportOptions);
        const lines = [headerMeta.line];
        for (const rec of state?.records || []) {
            lines.push(serializeRecord(rec));
        }
        return {
            text: lines.join('\r\n') + '\r\n',
            header: headerMeta,
            lineCount: (state?.records || []).length,
            folhaCount: headerMeta.totalFolhas,
            controlCode: headerMeta.codigoControle
        };
    }

    function encodeLatin1Bytes(text) {
        const s = String(text ?? '');
        const bytes = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) {
            const code = s.charCodeAt(i);
            bytes[i] = code <= 255 ? code : 0x3f;
        }
        return bytes;
    }

    return {
        BPA_I_FIELDS,
        BPA_C_FIELDS,
        FIELD_SCHEMA_MAP,
        normalizeBpaText,
        isValidCpf,
        isValidCns,
        isValidDate,
        calculateAge,
        calcHeaderControl,
        parseFile,
        validateRecord,
        validateAll,
        updateRecordField,
        applyBatchEdit,
        repairLayoutAnomalies,
        renumberFolhas,
        revertRecord,
        revertAll,
        computeDiff,
        serializeRecord,
        serializeFile,
        encodeLatin1Bytes
    };
});
