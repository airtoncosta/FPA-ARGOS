/**
 * FPA ARGOS — Catálogo Unificado Oficial SIASUS & SIGTAP
 * Cobre todos os 9 sistemas do portal oficial https://sia.datasus.gov.br/versao/versao.php
 * (APAC, BPA, DE-PARA, FPO, RAAS, SIA/BDSIA, VERSIA, EQUIPES BRASIL, AUTORIZADOR/SISSA),
 * além de Utilitários/DLLs (download_diversos) e Notas Técnicas CGSI/SIGTAP.
 */

const https = require('https');
const { listDirectory, formatBytes } = require('./datasus-ftp-client');
const { parseSiasusReadme } = require('./siasus-mirror-parser');

const MESES = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
];

const MONTH_ABBR = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12
};

const SIASUS_PORTAL_BASE = 'https://sia.datasus.gov.br/versao/';
const SIASUS_DOCS_PORTAL_BASE = 'https://sia.datasus.gov.br/documentos/';
const SIASUS_MIRROR_README = 'https://raw.githubusercontent.com/RenatoKR/SIASUS/main/README.md';
const SIGTAP_MIRROR_README = 'https://raw.githubusercontent.com/RenatoKR/SIGTAP/main/README.md';
const DEFAULT_RELEASE_REPO = 'airtoncosta/FPA-ARGOS';
const DEFAULT_RELEASE_TAG = 'siasus-mirror-latest';

const CATEGORY_DEFS = [
    {
        slug: 'apac',
        nome: 'APAC',
        tituloCompleto: 'APAC — Autorização de Procedimentos Ambulatoriais',
        descricao: 'Sistema de captação de procedimentos de alta complexidade (APAC Magnético), layout de exportação e notas de versão.',
        icone: 'fa-file-medical',
        cor: '#0284c7',
        ftpDirs: ['/siasus/APAC'],
        portalPage: 'listar_ftp_apac.php',
        docFtpDirs: ['/siasus/Documentos/APAC'],
        docPortalPage: 'listar_ftp_apac.php',
        principal: true
    },
    {
        slug: 'bpa',
        nome: 'BPA',
        tituloCompleto: 'BPA — Boletim de Produção Ambulatorial',
        descricao: 'Instalador oficial do BPA Magnético com histórico acumulativo de versões, layout de exportação, formulários BPA-I/BPA-C e manual operacional.',
        icone: 'fa-boxes',
        cor: '#0369a1',
        ftpDirs: ['/siasus/BPA'],
        portalPage: 'listar_ftp_bpa.php',
        docFtpDirs: ['/siasus/Documentos/BPA'],
        docPortalPage: 'listar_ftp_bpa.php',
        principal: true
    },
    {
        slug: 'de-para',
        nome: 'DE-PARA',
        tituloCompleto: 'DE-PARA — Compatibilização de Tabelas SIA/SUS',
        descricao: 'Aplicativo e arquivos de compatibilização de códigos de procedimentos (DPS/ADPS) e instruções de instalação.',
        icone: 'fa-exchange-alt',
        cor: '#6366f1',
        ftpDirs: ['/siasus/DE-PARA'],
        portalPage: 'listar_ftp_de-para.php',
        principal: false
    },
    {
        slug: 'fpo',
        nome: 'FPO',
        tituloCompleto: 'FPO — Ficha de Programação Físico-Orçamentária',
        descricao: 'Instalador e atualizador oficial do FPO Magnético para programação orçamentária municipal.',
        icone: 'fa-calculator',
        cor: '#d97706',
        ftpDirs: ['/siasus/FPO'],
        portalPage: 'listar_ftp_fpo.php',
        principal: true
    },
    {
        slug: 'raas',
        nome: 'RAAS',
        tituloCompleto: 'RAAS — Registro das Ações Ambulatoriais de Saúde',
        descricao: 'Instalador RAAS3, atualizações vigentes, layout de exportação e notas técnicas de Atenção Domiciliar/Psicossocial.',
        icone: 'fa-notes-medical',
        cor: '#7c3aed',
        ftpDirs: ['/siasus/RAAS'],
        portalPage: 'listar_ftp_raas.php',
        docFtpDirs: ['/siasus/Documentos/raas'],
        docPortalPage: 'listar_ftp_raas.php',
        principal: true
    },
    {
        slug: 'sia',
        nome: 'SIA & BDSIA',
        tituloCompleto: 'SIA & BDSIA — Sistema de Informações Ambulatoriais e Tabelas Nacionais',
        descricao: 'Programa SIA, instalador base, 6 últimas competências do BDSIA, manuais operacionais, formulários FPO/BDP e planilhas de ajustes.',
        icone: 'fa-database',
        cor: '#059669',
        ftpDirs: ['/siasus/SIA'],
        portalPage: 'listar_ftp_sia.php',
        docFtpDirs: ['/siasus/Documentos/sia'],
        docPortalPage: 'listar_ftp_sia.php',
        principal: true
    },
    {
        slug: 'versia',
        nome: 'VERSIA',
        tituloCompleto: 'VERSIA — Verificador do SIA/SUS (Legado)',
        descricao: 'Sistema legado de verificação de produção SIA/SUS e bases históricas mais recentes (descontinuado pelo DATASUS em 2016).',
        icone: 'fa-check-double',
        cor: '#64748b',
        ftpDirs: ['/siasus/VERSIA'],
        portalPage: 'listar_ftp_versia.php',
        principal: false
    },
    {
        slug: 'equipes-brasil',
        nome: 'EQUIPES BRASIL',
        tituloCompleto: 'EQUIPES BRASIL — Portal SIASUS',
        descricao: 'Monitoramento automático do diretório Equipes Brasil no portal oficial do DATASUS.',
        icone: 'fa-users',
        cor: '#0d9488',
        ftpDirs: [],
        portalPage: 'listar_ftp_equipe-brasil.php',
        principal: false
    },
    {
        slug: 'autorizador',
        nome: 'AUTORIZADOR',
        tituloCompleto: 'AUTORIZADOR & SISSA — Regulação e Autorização',
        descricao: 'Instaladores e atualizações do Autorizador e SISSA, manual oficial, layout de importação e leiames.',
        icone: 'fa-user-shield',
        cor: '#2563eb',
        ftpDirs: ['/siasus/autorizador', '/siasus/sissa'],
        portalPage: 'listar_ftp_autorizador.php',
        principal: true
    },
    {
        slug: 'cmd',
        nome: 'CMD',
        tituloCompleto: 'CMD — Conjunto Mínimo de Dados (Documentos Oficiais)',
        descricao: 'Modelos de Informação do CMD (Partes 1 e 2) e apresentações técnicas oficiais do DRAC e DATASUS.',
        icone: 'fa-project-diagram',
        cor: '#0891b2',
        ftpDirs: [],
        portalPage: null,
        docFtpDirs: ['/siasus/Documentos/CMD'],
        docPortalPage: 'listar_ftp_cmd.php',
        principal: true
    },
    {
        slug: 'portarias-siasus',
        nome: 'Portarias SIASUS',
        tituloCompleto: 'Portarias & Informes — Portal de Documentos SIASUS',
        descricao: 'Portarias SAS/GM, informes CGSI e guias oficiais de cirurgias eletivas e certificação digital publicados em documentos.php.',
        icone: 'fa-gavel',
        cor: '#b45309',
        ftpDirs: [],
        portalPage: null,
        docFtpDirs: ['/siasus/Documentos/portaria'],
        docPortalPage: 'listar_ftp_portaria.php',
        principal: false
    },
    {
        slug: 'notas-tecnicas',
        nome: 'Notas Técnicas',
        tituloCompleto: 'Notas Técnicas — CGSI / SIGTAP (Últimas 6 Publicadas)',
        descricao: 'Documentos oficiais do Ministério da Saúde com alterações, inclusões e adequações da Tabela Unificada SIGTAP.',
        icone: 'fa-file-pdf',
        cor: '#dc2626',
        ftpDirs: [],
        portalPage: null,
        principal: true
    },
    {
        slug: 'utilitarios',
        nome: 'Utilitários & DLLs',
        tituloCompleto: 'Utilitários & DLLs Oficiais — Suporte Windows / FireBird',
        descricao: 'Componentes oficiais listados na página Versões Sistema do DATASUS (FireBird 1.5, midas.dll, dllsihd2.dll, qtintf70.dll).',
        icone: 'fa-tools',
        cor: '#475569',
        ftpDirs: ['/siasus/download_diversos'],
        portalPage: 'versao.php',
        principal: false
    }
];

function makeReleaseAssetName(categorySlug, fileName) {
    const cleanCat = String(categorySlug || 'siasus').toLowerCase().replace(/[^a-z0-9-]+/g, '');
    const cleanFile = String(fileName || '')
        .trim()
        .replace(/\s+/g, '_')
        .replace(/[^A-Za-z0-9._-]+/g, '_');
    return `${cleanCat}__${cleanFile}`;
}

function _httpGetText(targetUrl, timeoutMs = 9000) {
    return new Promise((resolve, reject) => {
        const req = https.get(targetUrl, {
            timeout: timeoutMs,
            headers: { 'User-Agent': 'FPA-ARGOS/4.0' }
        }, (res) => {
            if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                let next = res.headers.location;
                if (!next.startsWith('http')) next = new URL(next, targetUrl).href;
                res.resume();
                return _httpGetText(next, timeoutMs).then(resolve, reject);
            }
            if (res.statusCode < 200 || res.statusCode >= 300) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode} em ${targetUrl}`));
            }
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => {
                const buf = Buffer.concat(chunks);
                const ct = String(res.headers['content-type'] || '').toLowerCase();
                const isUtf8 = ct.includes('utf-8') || targetUrl.includes('githubusercontent.com');
                resolve(buf.toString(isUtf8 ? 'utf8' : 'latin1'));
            });
        });
        req.on('error', reject);
        req.on('timeout', () => { req.destroy(); reject(new Error(`Timeout em ${targetUrl}`)); });
    });
}

function _parsePortalDate(raw) {
    const m = String(raw || '').trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
    if (!m) return { dataIso: null, dataFormatada: null };
    const day = parseInt(m[1], 10);
    const month = MONTH_ABBR[m[2].toLowerCase()];
    const year = parseInt(m[3], 10);
    if (!month) return { dataIso: null, dataFormatada: null };
    const pad = v => String(v).padStart(2, '0');
    return {
        dataIso: `${year}-${pad(month)}-${pad(day)}`,
        dataFormatada: `${pad(day)}/${pad(month)}/${year}`
    };
}

function _parseHumanSizeToBytes(raw) {
    const s = String(raw || '').trim();
    const m = s.match(/^([\d.,]+)\s*(MB|KB|Byte|Bytes|B|M|K)?$/i);
    if (!m) return 0;
    const normalized = m[1].includes(',') && m[1].includes('.')
        ? m[1].replace(/\./g, '').replace(',', '.')
        : m[1].replace(',', '.');
    const num = parseFloat(normalized);
    if (!Number.isFinite(num)) return 0;
    const unit = (m[2] || 'B').toUpperCase();
    if (unit === 'MB' || unit === 'M') return Math.round(num * 1024 * 1024);
    if (unit === 'KB' || unit === 'K') return Math.round(num * 1024);
    return Math.round(num);
}

/**
 * Fallback parser para HTML de https://sia.datasus.gov.br/versao/listar_ftp_*.php
 * Corrige links sem aspas quebrados por espaços (ex.: Manual 6.5.0.0.pdf).
 */
function parsePortalHtmlTable(html, defaultFtpDir) {
    if (!html || typeof html !== 'string') return [];
    const baseDir = String(defaultFtpDir || '/siasus').replace(/\/+$/, '');
    const results = [];
    const seen = new Set();

    const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];
    for (const tbl of tables) {
        const trs = tbl.match(/<tr[\s\S]*?<\/tr>/gi) || [];
        for (const tr of trs) {
            const cells = [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map(m => m[1]);
            if (cells.length < 2) continue;
            const firstCell = cells[0];
            const linkMatch = firstCell.match(/<a[^>]+href=["']?([^"'\s>]+)[^>]*>([\s\S]*?)<\/a>/i);
            if (!linkMatch) continue;
            const rawHref = linkMatch[1];
            const nome = linkMatch[2].replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
            if (!nome || !/\.[A-Za-z0-9]{2,5}$/.test(nome)) continue;

            // Determina a pasta FTP a partir do href, mas usa SEMPRE `nome` completo (preserva espaços!)
            let dir = baseDir;
            const hrefPathMatch = rawHref.match(/ftp:\/\/[^/]+(\/siasus\/.+)\/[^/]*$/i);
            if (hrefPathMatch) {
                dir = hrefPathMatch[1];
            }
            const caminhoFtp = `${dir.replace(/\/+$/, '')}/${nome}`;
            if (seen.has(caminhoFtp.toLowerCase())) continue;
            seen.add(caminhoFtp.toLowerCase());

            const rawDate = (cells[1] || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
            const rawSize = (cells[2] || '').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
            const { dataIso, dataFormatada } = _parsePortalDate(rawDate);
            const tamanhoBytes = _parseHumanSizeToBytes(rawSize);

            results.push({
                nome,
                caminhoFtp,
                isDir: false,
                tamanhoBytes,
                tamanhoFormatado: tamanhoBytes > 0 ? formatBytes(tamanhoBytes) : (rawSize || '—'),
                dataIso,
                dataFormatada
            });
        }
    }

    return results;
}

function parseSigtapNotasReadme(texto) {
    if (!texto || typeof texto !== 'string') return [];
    const map = new Map();
    const nomes = texto.match(/nota_tecnica_cgsi_sigtap_\d{4}_\d{2}\.pdf/gi) || [];
    for (const n of new Set(nomes)) {
        const m = n.match(/nota_tecnica_cgsi_sigtap_(\d{4})_(\d{2})\.pdf/i);
        if (!m) continue;
        const ano = parseInt(m[1], 10);
        const mesNum = parseInt(m[2], 10);
        const mesNome = (mesNum >= 1 && mesNum <= 12) ? MESES[mesNum - 1] : `Mês ${mesNum}`;
        const numero = `${String(mesNum).padStart(2, '0')}/${ano}`;
        const url = `https://raw.githubusercontent.com/RenatoKR/SIGTAP/main/notastecnicas/${n}`;
        map.set(n, {
            id: `notas-tecnicas:${n}`,
            arquivo: n,
            tipo: 'nota_tecnica',
            categoria: 'notas-tecnicas',
            subgrupo: 'manual_pdf',
            ano,
            mes: mesNum,
            mesNome,
            numero,
            competencia: `${mesNome}/${ano}`,
            titulo: `Nota Técnica CGSI/SIGTAP nº ${numero}`,
            descricao: `Alterações, inclusões e adequações oficiais da Tabela Unificada de Procedimentos do SUS (${mesNome}/${ano})`,
            orgaoEmissor: 'CGSI / DRAC / SAES - Ministério da Saúde',
            tamanhoBytes: 348160,
            tamanhoFormatado: '340 KB',
            dataIso: `${ano}-${String(mesNum).padStart(2, '0')}-01`,
            dataFormatada: `${String(mesNum).padStart(2, '0')}/${ano}`,
            ordem: (ano * 100) + mesNum,
            isVigente: false,
            isMaisRecente: false,
            legado: false,
            mirrorEligible: false,
            urlDownload: url,
            urlEspelho: url,
            urlVisualizar: url
        });
    }
    return Array.from(map.values())
        .sort((a, b) => b.ordem - a.ordem)
        .slice(0, 6)
        .map((item, idx) => ({ ...item, isMaisRecente: idx === 0, isVigente: idx === 0 }));
}

function _extractVersionTuple(filename) {
    // Ex: BPAMAG0501 -> 05.01, APACMAG_0404 -> 04.04, SIA0610 -> 06.10, RAAS3_ATUALIZA_0303 -> 03.03, AUTORIZADOR_VER6640 -> 6.6.4.0
    const bpaM = filename.match(/^BPAMAG(\d{2})(\d{2})\.exe$/i);
    if (bpaM) {
        const maj = parseInt(bpaM[1], 10);
        if (maj >= 20) return null; // rejeita fictício tipo BPAMAG2601
        return { versao: `${bpaM[1]}.${bpaM[2]}`, ordem: maj * 100 + parseInt(bpaM[2], 10) };
    }
    const ver4 = filename.match(/(?:VER|_)(\d{4})\.exe$/i) || filename.match(/SIA(\d{4})\.exe$/i);
    if (ver4) {
        const digits = ver4[1];
        if (/AUTORIZADOR|SISSA/i.test(filename)) {
            return { versao: digits.split('').join('.'), ordem: parseInt(digits, 10) };
        }
        return { versao: `${digits.slice(0, 2)}.${digits.slice(2)}`, ordem: parseInt(digits, 10) };
    }
    const adpsM = filename.match(/^adps(\d{4})\.zip$/i);
    if (adpsM) {
        return { versao: `${adpsM[1].slice(0, 2)}.${adpsM[1].slice(2)}`, ordem: parseInt(adpsM[1], 10) };
    }
    return { versao: null, ordem: 0 };
}

function _parseBdsiaItem(raw) {
    const m = raw.nome.match(/^BDSIA(\d{4})(\d{2})([a-z]?)\.exe$/i);
    if (!m) return null;
    const ano = parseInt(m[1], 10);
    const mesNum = parseInt(m[2], 10);
    const rev = (m[3] || 'a').toLowerCase();
    const mesNome = (mesNum >= 1 && mesNum <= 12) ? MESES[mesNum - 1] : `Mês ${mesNum}`;
    const competencia = `${mesNome}/${ano} (rev. ${rev})`;
    const ordem = (ano * 10000) + (mesNum * 100) + (rev.charCodeAt(0) - 97);
    return {
        tipo: 'bdsia',
        subgrupo: 'base_dados',
        ano,
        mes: mesNum,
        mesNome,
        revisao: rev,
        competencia,
        titulo: `Tabelas BDSIA ${competencia}`,
        descricao: `Base de dados e tabelas nacionais do SIA/SUS para ${competencia}`,
        ordem
    };
}

function _parseBdversiaItem(raw) {
    const m = raw.nome.match(/^BDVERSIA(\d{4})(\d{2})([a-z]?)\.zip$/i);
    if (!m) return null;
    const ano = parseInt(m[1], 10);
    const mesNum = parseInt(m[2], 10);
    const rev = (m[3] || 'a').toLowerCase();
    const mesNome = (mesNum >= 1 && mesNum <= 12) ? MESES[mesNum - 1] : `Mês ${mesNum}`;
    const competencia = `${mesNome}/${ano} (rev. ${rev})`;
    const ordem = (ano * 10000) + (mesNum * 100) + (rev.charCodeAt(0) - 97);
    return {
        tipo: 'bdversia',
        subgrupo: 'base_dados',
        ano,
        mes: mesNum,
        mesNome,
        revisao: rev,
        competencia,
        titulo: `Base BDVERSIA ${competencia}`,
        descricao: `Base histórica do verificador VERSIA (${competencia})`,
        ordem
    };
}

function _describeFile(categorySlug, raw) {
    const nome = raw.nome;
    const lower = nome.toLowerCase();
    const ext = (lower.match(/\.([a-z0-9]+)$/) || ['', ''])[1];

    if (/^BDSIA\d{6}[a-z]?\.exe$/i.test(nome)) {
        return _parseBdsiaItem(raw);
    }
    if (/^BDVERSIA\d{6}[a-z]?\.zip$/i.test(nome)) {
        return _parseBdversiaItem(raw);
    }

    if (ext === 'pdf') {
        const isManual = /manual/i.test(nome);
        const isLayout = /layout/i.test(nome);
        return {
            tipo: 'documento_pdf',
            subgrupo: 'manual_pdf',
            titulo: isManual
                ? `Manual Oficial — ${nome.replace(/\.pdf$/i, '')}`
                : isLayout
                    ? `Layout de Exportação/Importação (${categorySlug.toUpperCase()})`
                    : nome.replace(/\.pdf$/i, ''),
            descricao: isManual
                ? 'Manual oficial de operação e instalação disponibilizado pelo DATASUS'
                : 'Especificação oficial de layout de arquivos do Ministério da Saúde',
            ordem: 10
        };
    }

    if (ext === 'txt') {
        const isLeiame = /leiame|lernotas|notas/i.test(nome);
        const isInstala = /instala/i.test(nome);
        const isMinima = /versaominima/i.test(nome);
        return {
            tipo: 'documento_txt',
            subgrupo: 'leiame_txt',
            titulo: isMinima
                ? 'Tabela de Versões Mínimas (SIA/SUS)'
                : isInstala
                    ? `Instruções de Instalação (${categorySlug.toUpperCase()})`
                    : isLeiame
                        ? `Notas da Versão / Leiame (${nome})`
                        : nome,
            descricao: 'Documento oficial de alterações, correções e orientações técnicas da versão',
            ordem: 5
        };
    }

    if (ext === 'xls' || ext === 'xlsx') {
        return {
            tipo: 'planilha',
            subgrupo: 'planilha',
            titulo: `Planilha Técnica — ${nome.replace(/\.xlsx?$/i, '')}`,
            descricao: 'Planilha auxiliar de ajustes e habilitações publicada pelo DATASUS',
            ordem: 15
        };
    }

    if (categorySlug === 'utilitarios' || ext === 'dll') {
        const mapUtil = {
            'firebird-1.5.5.4926-3-win32.exe': {
                titulo: 'FireBird 1.5.5 (SGBD Oficial Win32)',
                descricao: 'Gerenciador de banco de dados necessário para instalação dos sistemas SIA/BPA/APAC/Autorizador.'
            },
            'midas.dll': {
                titulo: 'Midas.dll (Biblioteca Windows)',
                descricao: 'DLL requerida para correção de erro de inicialização em módulos DATASUS (System32 / SysWOW64).'
            },
            'dllsihd2.dll': {
                titulo: 'Dllsihd2.dll (Biblioteca DATASUS)',
                descricao: 'Biblioteca de suporte para módulos de faturamento hospitalar/ambulatorial.'
            },
            'qtintf70.dll': {
                titulo: 'Qtintf70.dll (Interface Gráfica)',
                descricao: 'Biblioteca gráfica auxiliar para execução de aplicativos legados do DATASUS.'
            }
        };
        const info = mapUtil[lower] || {
            titulo: nome,
            descricao: 'Componente auxiliar oficial do portal SIASUS'
        };
        return {
            tipo: 'utilitario',
            subgrupo: 'utilitario',
            titulo: info.titulo,
            descricao: info.descricao,
            ordem: ext === 'exe' ? 100 : 50
        };
    }

    const verInfo = _extractVersionTuple(nome);
    if (categorySlug === 'bpa' && /^BPAMAG/i.test(nome)) {
        if (verInfo === null) return null; // rejeita BPAMAG2601 fictício
        return {
            tipo: 'bpa',
            subgrupo: 'instalador',
            versao: verInfo.versao,
            titulo: `BPA Magnético v${verInfo.versao}`,
            descricao: 'Instalador oficial do Boletim de Produção Ambulatorial do SUS',
            ordem: verInfo.ordem
        };
    }

    const isSetup = /setup|instalador|instsia|dps18/i.test(nome);
    const isAtualiza = /atualiza|update|adps|ver\d+|_\d{4}/i.test(nome);
    const prefixMap = {
        apac: 'APAC Magnético',
        'de-para': 'DE-PARA SIA',
        fpo: 'FPO Magnético',
        raas: /^RAAS3/i.test(nome) ? 'RAAS 3' : (/^RAS_Mob|^RAASAD/i.test(nome) ? 'RAAS Mobile (Legado)' : 'RAAS'),
        sia: /^INSTSIA/i.test(nome) ? 'Instalador SIA Base' : 'SIA — Sistema de Informações Ambulatoriais',
        versia: 'VERSIA (Verificador SIA)',
        autorizador: /SISSA/i.test(nome) ? 'SISSA' : 'Autorizador SIA/SUS'
    };
    const labelBase = prefixMap[categorySlug] || categorySlug.toUpperCase();
    const verSuffix = verInfo && verInfo.versao ? ` v${verInfo.versao}` : '';
    const tipoLabel = isSetup ? 'Instalador Completo' : (isAtualiza ? 'Atualização / Programa' : 'Pacote Oficial');

    return {
        tipo: categorySlug,
        subgrupo: isSetup ? 'instalador' : 'atualizacao',
        versao: verInfo ? verInfo.versao : null,
        titulo: `${labelBase}${verSuffix}${isSetup ? ' (Instalador)' : ''}`,
        descricao: `${tipoLabel} oficial publicado no portal SIASUS/DATASUS`,
        ordem: (verInfo && verInfo.ordem) ? verInfo.ordem : (isSetup ? 100 : 80)
    };
}

function _isLegacyItem(categorySlug, raw, desc) {
    const nome = raw.nome;
    if (categorySlug === 'raas') {
        if (/^(RAS_Mob|RAASAD)/i.test(nome)) return true;
        if (raw.dataIso && raw.dataIso < '2016-01-01') return true;
    }
    if (categorySlug === 'de-para') {
        // Mantém dps18c.zip, adps0125 (mais recente), LERNOTAS e INSTALACAO como ativos; demais ADPS antigos ficam em legado
        if (/^adps/i.test(nome) && !/^adps0125/i.test(nome)) return true;
    }
    if (categorySlug === 'versia') {
        // Todo o VERSIA é de 2016; mantemos VERSIA_0325, leiames e 3 últimas BDVERSIA ativos, marcando BDVERSIA como legado se >3
        return false;
    }
    return false;
}

function _formatOfficialDocTitle(nome) {
    const clean = String(nome || '').replace(/\.[A-Za-z0-9]{2,5}$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
    const mapExact = {
        'formulario bpa i': 'Formulário Oficial — BPA Individualizado (BPA-I)',
        'formulario bpa c': 'Formulário Oficial — BPA Consolidado (BPA-C)',
        'formulario apac laudo': 'Formulário Oficial — Laudo APAC',
        'formulario apac laudo complementar': 'Formulário Oficial — Laudo Complementar APAC',
        'folha frequencia dialise': 'Folha de Frequência — Diálise (APAC)',
        'modeloinfo laudo aih apac': 'Modelo de Informação — Laudo AIH / APAC',
        'manual operacional bpa': 'Manual Operacional — BPA Magnético',
        'manual operacional apac v 1 1': 'Manual Operacional — APAC v1.1',
        'formulario raas ad': 'Formulário Oficial — RAAS Atenção Domiciliar (AD)',
        'formulario raas psi': 'Formulário Oficial — RAAS Psicossocial (PSI)',
        'duvidas frequentes raas psi': 'Dúvidas Frequentes — RAAS Psicossocial',
        'capacitacao raas': 'Material de Capacitação — RAAS',
        'manual raas ad mobile': 'Manual — RAAS Atenção Domiciliar Mobile',
        'modelo de informacaocmd-parte1': 'Modelo de Informação CMD — Parte 1',
        'modelo de informacaocmd-parte2': 'Modelo de Informação CMD — Parte 2',
        'apresentacaodrac': 'Apresentação Oficial DRAC — CMD',
        'apresentacaodatasus': 'Apresentação Oficial DATASUS — CMD',
        'manual instalacao firebird win7': 'Manual de Instalação — FireBird (Windows 7)',
        'manual instalacao firebird winvista': 'Manual de Instalação — FireBird (Windows Vista)'
    };
    const key = clean.toLowerCase();
    if (mapExact[key]) return mapExact[key];
    return clean;
}

function _buildItem(categorySlug, raw, existingByFtp, renatoUrls, extraOpts = {}) {
    const isOfficialDoc = extraOpts.isOfficialDoc === true;
    let desc;
    if (isOfficialDoc) {
        const lower = String(raw.nome || '').toLowerCase();
        const isZip = lower.endsWith('.zip');
        const isFormulario = /formulario|folha|laudo/i.test(raw.nome);
        const isManual = /manual|passo|capacitacao|duvidas/i.test(raw.nome);
        const isPortaria = /portaria|informe|pt_/i.test(raw.nome);
        desc = {
            tipo: isZip ? 'documento_zip' : 'documento_oficial',
            subgrupo: 'documento_oficial',
            titulo: _formatOfficialDocTitle(raw.nome),
            descricao: isFormulario
                ? 'Formulário / laudo oficial disponibilizado no portal Documentos do SIASUS'
                : isManual
                    ? 'Manual técnico ou guia passo a passo oficial do Ministério da Saúde (DATASUS)'
                    : isPortaria
                        ? 'Portaria ou Informe técnico oficial publicado pela CGSI/SAS/MS'
                        : 'Documento oficial publicado em sia.datasus.gov.br/documentos',
            ordem: isManual ? 30 : (isFormulario ? 25 : (isPortaria ? 20 : 15))
        };
    } else {
        desc = _describeFile(categorySlug, raw);
    }
    if (!desc) return null;

    const caminhoFtp = raw.caminhoFtp || null;
    const key = caminhoFtp ? caminhoFtp.toLowerCase() : `${categorySlug}:${raw.nome.toLowerCase()}`;
    const prev = existingByFtp.get(key) || null;
    const legado = isOfficialDoc ? false : _isLegacyItem(categorySlug, raw, desc);

    // Preservar espelho HTTPS da Release se o arquivo não mudou de tamanho/data
    let urlEspelho = null;
    if (prev && prev.urlEspelho && prev.urlEspelho.startsWith('https://')) {
        const sameSize = !raw.tamanhoBytes || !prev.tamanhoBytes || prev.tamanhoBytes === raw.tamanhoBytes;
        const sameDate = !raw.dataIso || !prev.dataIso || prev.dataIso === raw.dataIso;
        if (sameSize && sameDate) {
            urlEspelho = prev.urlEspelho;
        }
    }

    // Se existir no espelho comunitário RenatoKR/SIASUS (BPA / BDSIA), usa como fallback HTTPS imediato!
    const renatoHit = !isOfficialDoc ? renatoUrls.get(raw.nome.toLowerCase()) : null;
    if (!urlEspelho && renatoHit) {
        urlEspelho = renatoHit;
    }

    const urlProxy = caminhoFtp ? `/api/siasus/download?path=${encodeURIComponent(caminhoFtp)}` : null;
    const lowerName = String(raw.nome || '').toLowerCase();
    const isViewable = lowerName.endsWith('.pdf') || lowerName.endsWith('.txt');
    const urlVisualizar = isViewable && caminhoFtp
        ? `/api/siasus/download?path=${encodeURIComponent(caminhoFtp)}&mode=inline`
        : null;

    const urlDownload = urlEspelho || urlProxy;
    const assetSlug = isOfficialDoc ? `doc_${categorySlug}` : categorySlug;
    const assetName = makeReleaseAssetName(assetSlug, raw.nome);
    const itemId = isOfficialDoc ? `${categorySlug}:doc:${raw.nome}` : `${categorySlug}:${raw.nome}`;

    // Elegível para espelhamento automático na Release:
    // Todos os itens ativos (não legados) — para documentos oficiais <= 4MB o proxy já atende na hora,
    // mas espelhar os > 3.5MB garante velocidade CDN e suporte acima do limite de 4.5MB da Vercel!
    const mirrorEligible = Boolean(caminhoFtp) && !legado && (
        isOfficialDoc
            ? (raw.tamanhoBytes > 3.5 * 1024 * 1024)
            : (!renatoHit || categorySlug === 'bpa')
    );

    return {
        id: itemId,
        arquivo: raw.nome,
        categoria: categorySlug,
        tipo: desc.tipo,
        subgrupo: desc.subgrupo,
        origemPortal: isOfficialDoc ? 'documentos' : 'versoes',
        titulo: desc.titulo,
        descricao: desc.descricao,
        versao: desc.versao || null,
        ano: desc.ano || null,
        mes: desc.mes || null,
        mesNome: desc.mesNome || null,
        revisao: desc.revisao || null,
        competencia: desc.competencia || null,
        tamanhoBytes: raw.tamanhoBytes || 0,
        tamanhoFormatado: raw.tamanhoFormatado || formatBytes(raw.tamanhoBytes || 0),
        dataIso: raw.dataIso || null,
        dataFormatada: raw.dataFormatada || '—',
        caminhoFtp,
        ordem: desc.ordem || 0,
        isVigente: false,
        legado,
        mirrorEligible,
        assetName,
        urlDatasus: caminhoFtp ? `ftp://ftp.datasus.gov.br${caminhoFtp}` : null,
        urlEspelho,
        urlProxy,
        urlDownload,
        urlVisualizar
    };
}

function _indexExistingCatalog(existingCatalog) {
    const map = new Map();
    if (!existingCatalog || typeof existingCatalog !== 'object') return map;
    const addItem = (item) => {
        if (!item) return;
        if (item.caminhoFtp) map.set(String(item.caminhoFtp).toLowerCase(), item);
        if (item.categoria && item.arquivo) {
            map.set(`${item.categoria}:${item.arquivo}`.toLowerCase(), item);
        }
    };
    if (existingCatalog.categorias && typeof existingCatalog.categorias === 'object') {
        Object.values(existingCatalog.categorias).forEach(cat => {
            if (cat && Array.isArray(cat.itens)) cat.itens.forEach(addItem);
        });
    }
    ['bpa', 'bdsia', 'notasTecnicas'].forEach(k => {
        if (Array.isArray(existingCatalog[k])) existingCatalog[k].forEach(addItem);
    });
    return map;
}

async function _runLimited(tasks, concurrency = 3) {
    const results = new Array(tasks.length);
    let idx = 0;
    async function worker() {
        while (idx < tasks.length) {
            const i = idx++;
            results[i] = await tasks[i]();
        }
    }
    const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
    await Promise.all(workers);
    return results;
}

async function collectLiveCatalog(options = {}) {
    const existingCatalog = options.existingCatalog || null;
    const existingByFtp = _indexExistingCatalog(existingCatalog);
    const ftpListFn = options.ftpListFn || ((dir) => listDirectory(dir, { timeoutMs: options.ftpTimeoutMs || 9000 }));
    const httpGetFn = options.httpGetFn || ((url) => _httpGetText(url, options.httpTimeoutMs || 8000));
    const retentionBdsia = options.retentionBdsia || 6;
    const retentionBdversia = options.retentionBdversia || 3;
    const retentionBpa = options.retentionBpa || 5;

    // 1. Consultar espelhos GitHub (RenatoKR/SIASUS e RenatoKR/SIGTAP) em paralelo
    const renatoUrls = new Map();
    let renatoParsed = { bpa: [], bdsia: [] };
    let notasTecnicas = (existingCatalog && Array.isArray(existingCatalog.notasTecnicas)) ? existingCatalog.notasTecnicas : [];

    const [siasusReadmeRes, sigtapReadmeRes] = await Promise.allSettled([
        httpGetFn(SIASUS_MIRROR_README),
        httpGetFn(SIGTAP_MIRROR_README)
    ]);

    if (siasusReadmeRes.status === 'fulfilled' && siasusReadmeRes.value) {
        renatoParsed = parseSiasusReadme(siasusReadmeRes.value);
        [...renatoParsed.bpa, ...renatoParsed.bdsia].forEach(it => {
            if (it && it.arquivo && it.urlEspelho) {
                renatoUrls.set(it.arquivo.toLowerCase(), it.urlEspelho);
            }
        });
    }
    if (sigtapReadmeRes.status === 'fulfilled' && sigtapReadmeRes.value) {
        const parsedNts = parseSigtapNotasReadme(sigtapReadmeRes.value);
        if (parsedNts.length > 0) {
            const ntMap = new Map();
            parsedNts.forEach(n => ntMap.set(n.arquivo, n));
            (notasTecnicas || []).forEach(prevNt => {
                if (prevNt && prevNt.arquivo && !ntMap.has(prevNt.arquivo)) {
                    ntMap.set(prevNt.arquivo, prevNt);
                }
            });
            notasTecnicas = Array.from(ntMap.values())
                .sort((a, b) => (b.ordem || 0) - (a.ordem || 0))
                .slice(0, 6)
                .map((n, idx) => ({ ...n, isMaisRecente: idx === 0, isVigente: idx === 0 }));
        }
    }

    // 2. Coletar cada categoria do FTP oficial (com fallback para página HTML listar_ftp_*.php)
    const categorias = {};
    let ftpSuccessCount = 0;
    let htmlFallbackCount = 0;

    const categoryTasks = CATEGORY_DEFS.map(def => async () => {
        if (def.slug === 'notas-tecnicas') {
            categorias[def.slug] = {
                ...def,
                status: notasTecnicas.length > 0 ? 'online' : 'vazio',
                origem: 'github_sigtap',
                totalArquivos: notasTecnicas.length,
                itens: notasTecnicas
            };
            return;
        }

        if (def.slug === 'equipes-brasil') {
            let entries = [];
            let status = 'indisponivel_origem';
            let aviso = 'A página Equipes Brasil no portal oficial sia.datasus.gov.br está temporariamente indisponível (timeout na origem). O monitoramento automático continuará verificando.';
            try {
                const html = await (options.httpGetFn
                    ? httpGetFn(`${SIASUS_PORTAL_BASE}${def.portalPage}`)
                    : _httpGetText(`${SIASUS_PORTAL_BASE}${def.portalPage}`, Math.min(options.httpTimeoutMs || 8000, 3500)));
                entries = parsePortalHtmlTable(html, '/siasus/equipe-brasil');
                if (entries.length > 0) {
                    status = 'online';
                    aviso = null;
                }
            } catch (e) {
                // Esperado enquanto DATASUS mantiver listar_ftp_equipe-brasil.php fora do ar
            }
            const itens = entries.map(raw => _buildItem(def.slug, raw, existingByFtp, renatoUrls)).filter(Boolean);
            categorias[def.slug] = {
                ...def,
                status,
                aviso,
                origem: status === 'online' ? 'portal_html' : 'monitoramento',
                totalArquivos: itens.length,
                itens
            };
            return;
        }

        let rawEntries = [];
        let origemCat = 'estatico';

        // Tenta FTP oficial em cada diretório da categoria
        for (const dir of def.ftpDirs) {
            try {
                const listed = await ftpListFn(dir);
                const filesOnly = (listed || []).filter(e => e && !e.isDir);
                if (filesOnly.length > 0) {
                    rawEntries.push(...filesOnly);
                    origemCat = 'ftp_datasus';
                    ftpSuccessCount++;
                }
            } catch (ftpErr) {
                // Fallback para HTML da página oficial se FTP falhar
            }
        }

        if (rawEntries.length === 0 && def.portalPage && def.portalPage !== 'versao.php') {
            try {
                const html = await httpGetFn(`${SIASUS_PORTAL_BASE}${def.portalPage}`);
                const parsed = parsePortalHtmlTable(html, def.ftpDirs[0] || '/siasus');
                if (parsed.length > 0) {
                    rawEntries = parsed;
                    origemCat = 'portal_html';
                    htmlFallbackCount++;
                }
            } catch (htmlErr) {
                // Mantém fallback estático abaixo
            }
        }

        // Converte para itens estruturados (arquivos de sistema/versões)
        let itens = rawEntries
            .map(raw => _buildItem(def.slug, raw, existingByFtp, renatoUrls, { isOfficialDoc: false }))
            .filter(Boolean);

        // Coleta documentos oficiais vinculados (/siasus/Documentos/<SUBPASTA> ou documentos/listar_ftp_*.php)
        let docRawEntries = [];
        const docDirs = Array.isArray(def.docFtpDirs) ? def.docFtpDirs : [];
        for (const docDir of docDirs) {
            try {
                const listedDocs = await ftpListFn(docDir);
                const docFiles = (listedDocs || []).filter(e => e && !e.isDir);
                if (docFiles.length > 0) {
                    docRawEntries.push(...docFiles);
                    if (origemCat === 'estatico') origemCat = 'ftp_datasus';
                    ftpSuccessCount++;
                }
            } catch (docFtpErr) {
                // Fallback HTML de documentos abaixo
            }
        }
        if (docRawEntries.length === 0 && def.docPortalPage) {
            try {
                const docHtml = await httpGetFn(`${SIASUS_DOCS_PORTAL_BASE}${def.docPortalPage}`);
                const parsedDocs = parsePortalHtmlTable(docHtml, docDirs[0] || '/siasus/Documentos');
                if (parsedDocs.length > 0) {
                    docRawEntries = parsedDocs;
                    if (origemCat === 'estatico') origemCat = 'portal_html';
                    htmlFallbackCount++;
                }
            } catch (docHtmlErr) {
                // Silencioso
            }
        }

        // Em Utilitários, inclui também os manuais oficiais do FireBird exibidos na capa de documentos.php
        if (def.slug === 'utilitarios') {
            try {
                const rootDocs = await ftpListFn('/siasus/Documentos');
                const firebirdDocs = (rootDocs || []).filter(e =>
                    e && !e.isDir && /Manual_Instalacao_FIREBIRD/i.test(e.nome)
                );
                docRawEntries.push(...firebirdDocs);
            } catch (e) {}
        }

        const docItens = docRawEntries
            .map(raw => _buildItem(def.slug, raw, existingByFtp, renatoUrls, { isOfficialDoc: true }))
            .filter(Boolean);

        // Se a coleta live de documentos falhou, preserva os documentos oficiais do cache anterior
        if (docItens.length === 0 && docDirs.length > 0 && existingCatalog && existingCatalog.categorias && existingCatalog.categorias[def.slug]) {
            const prevDocs = (existingCatalog.categorias[def.slug].itens || []).filter(i => i.subgrupo === 'documento_oficial');
            if (prevDocs.length > 0) docItens.push(...prevDocs);
        }

        itens = [...itens, ...docItens];

        // Fallback para catálogo anterior se coleta falhou completamente
        if (itens.length === 0 && existingCatalog && existingCatalog.categorias && existingCatalog.categorias[def.slug]) {
            itens = existingCatalog.categorias[def.slug].itens || [];
            origemCat = 'cache_estatico';
        }

        // Regras específicas por categoria
        if (def.slug === 'sia') {
            const bdsiaList = itens
                .filter(i => i.tipo === 'bdsia')
                .sort((a, b) => b.ordem - a.ordem)
                .slice(0, retentionBdsia);
            bdsiaList.forEach((b, idx) => { b.isVigente = (idx === 0); });

            const nonBdsia = itens.filter(i => i.tipo !== 'bdsia');
            const siaProgramas = nonBdsia.filter(i => /^SIA\d{4}\.exe$/i.test(i.arquivo)).sort((a, b) => b.ordem - a.ordem);
            if (siaProgramas[0]) siaProgramas[0].isVigente = true;

            itens = [...nonBdsia, ...bdsiaList];
        } else if (def.slug === 'bpa') {
            // Histórico acumulativo de versões BPA (preserva até 5 versões anteriores)
            const bpaMap = new Map();
            const docs = [];
            itens.forEach(it => {
                if (it.tipo === 'bpa') bpaMap.set(it.arquivo, it);
                else docs.push(it);
            });
            const prevBpas = (existingCatalog && Array.isArray(existingCatalog.bpa)) ? existingCatalog.bpa : [];
            prevBpas.forEach(pb => {
                if (pb && pb.arquivo && /^BPAMAG\d{4}\.exe$/i.test(pb.arquivo) && !bpaMap.has(pb.arquivo)) {
                    const ver = _extractVersionTuple(pb.arquivo);
                    if (ver !== null) {
                        bpaMap.set(pb.arquivo, {
                            id: `bpa:${pb.arquivo}`,
                            arquivo: pb.arquivo,
                            categoria: 'bpa',
                            tipo: 'bpa',
                            subgrupo: 'instalador',
                            versao: ver.versao,
                            titulo: `BPA Magnético v${ver.versao}`,
                            descricao: 'Instalador oficial do Boletim de Produção Ambulatorial do SUS (Versão Anterior - Arquivo Histórico)',
                            tamanhoBytes: pb.tamanhoBytes || 0,
                            tamanhoFormatado: pb.tamanhoFormatado || '7.5 MB',
                            dataIso: pb.dataIso || null,
                            dataFormatada: pb.dataFormatada || '—',
                            caminhoFtp: pb.caminhoFtp || `/siasus/BPA/${pb.arquivo}`,
                            ordem: ver.ordem,
                            isVigente: false,
                            legado: false,
                            mirrorEligible: false,
                            assetName: makeReleaseAssetName('bpa', pb.arquivo),
                            urlDatasus: pb.urlDatasus || `ftp://ftp.datasus.gov.br/siasus/BPA/${pb.arquivo}`,
                            urlEspelho: pb.urlEspelho || null,
                            urlProxy: `/api/siasus/download?path=${encodeURIComponent(pb.caminhoFtp || `/siasus/BPA/${pb.arquivo}`)}`,
                            urlDownload: pb.urlEspelho || pb.urlDownload || null,
                            urlVisualizar: null
                        });
                    }
                }
            });
            const bpaSorted = Array.from(bpaMap.values())
                .sort((a, b) => (b.ordem || 0) - (a.ordem || 0))
                .slice(0, retentionBpa);
            bpaSorted.forEach((b, idx) => {
                b.isVigente = (idx === 0);
                if (idx === 0) {
                    b.descricao = 'Instalador oficial do Boletim de Produção Ambulatorial do SUS (Versão Vigente)';
                }
            });
            itens = [...bpaSorted, ...docs];
        } else if (def.slug === 'versia') {
            const bdversia = itens
                .filter(i => i.tipo === 'bdversia')
                .sort((a, b) => b.ordem - a.ordem)
                .slice(0, retentionBdversia);
            const others = itens.filter(i => i.tipo !== 'bdversia');
            const exe = others.find(i => /\.exe$/i.test(i.arquivo));
            if (exe) exe.isVigente = true;
            itens = [...others, ...bdversia];
        } else {
            // Marca o executável mais recente / de maior versão como vigente
            const exes = itens
                .filter(i => !i.legado && (i.subgrupo === 'instalador' || i.subgrupo === 'atualizacao'))
                .sort((a, b) => (b.ordem || 0) - (a.ordem || 0) || String(b.dataIso || '').localeCompare(String(a.dataIso || '')));
            if (exes[0]) exes[0].isVigente = true;
        }

        // Ordenação limpa dentro da categoria: vigentes/instaladores primeiro, depois bases, docs oficiais, legados por último
        const subgroupRank = {
            instalador: 1,
            atualizacao: 2,
            base_dados: 3,
            utilitario: 4,
            planilha: 5,
            manual_pdf: 6,
            leiame_txt: 7,
            documento_oficial: 8
        };
        itens.sort((a, b) => {
            if (a.legado !== b.legado) return a.legado ? 1 : -1;
            if (a.isVigente !== b.isVigente) return a.isVigente ? -1 : 1;
            const ra = subgroupRank[a.subgrupo] || 9;
            const rb = subgroupRank[b.subgrupo] || 9;
            if (ra !== rb) return ra - rb;
            if ((b.ordem || 0) !== (a.ordem || 0)) return (b.ordem || 0) - (a.ordem || 0);
            return String(b.dataIso || '').localeCompare(String(a.dataIso || ''));
        });

        const totalDocumentos = itens.filter(i => i.subgrupo === 'documento_oficial').length;
        const totalSistemas = itens.filter(i => !i.legado && i.subgrupo !== 'documento_oficial').length;

        categorias[def.slug] = {
            ...def,
            status: itens.length > 0 ? 'online' : 'vazio',
            origem: origemCat,
            totalArquivos: itens.length,
            totalAtivos: itens.filter(i => !i.legado).length,
            totalSistemas,
            totalDocumentos,
            totalLegados: itens.filter(i => i.legado).length,
            itens
        };
    });

    await _runLimited(categoryTasks, 3);

    // 3. Construir campos legados (retrocompatibilidade total com versões anteriores da API/testes)
    const bpaCompat = (categorias.bpa?.itens || []).filter(i => i.tipo === 'bpa');
    const bdsiaCompat = (categorias.sia?.itens || []).filter(i => i.tipo === 'bdsia');
    const siaExe = (categorias.sia?.itens || []).find(i => /^SIA\d{4}\.exe$/i.test(i.arquivo));

    const totalArquivosGeral = Object.values(categorias).reduce((acc, c) => acc + (c.itens ? c.itens.length : 0), 0);
    const sistemasAtivos = Object.values(categorias).filter(c => c.status === 'online').length;
    const origemGlobal = ftpSuccessCount > 0
        ? 'ftp_datasus_oficial'
        : (htmlFallbackCount > 0 ? 'portal_datasus_html' : 'espelho_github');

    return {
        ultimaSincronizacao: new Date().toISOString(),
        statusDatasus: ftpSuccessCount > 0 || htmlFallbackCount > 0 ? 'online' : 'espelho',
        origem: origemGlobal,
        releaseRepo: options.releaseRepo || DEFAULT_RELEASE_REPO,
        releaseTag: options.releaseTag || DEFAULT_RELEASE_TAG,
        bpa: bpaCompat,
        bdsia: bdsiaCompat,
        notasTecnicas,
        categorias,
        resumo: {
            versaoVigenteBpa: (bpaCompat[0] && bpaCompat[0].arquivo) || 'BPAMAG0501.exe',
            versaoVigenteSia: (siaExe && siaExe.arquivo) || 'SIA0610.exe',
            versaoVigenteBdsia: (bdsiaCompat[0] && bdsiaCompat[0].competencia) || '',
            ultimaNotaTecnica: (notasTecnicas[0] && notasTecnicas[0].competencia) || '',
            totalNotasDisponiveis: notasTecnicas.length,
            totalCategorias: CATEGORY_DEFS.length,
            sistemasOnline: sistemasAtivos,
            totalArquivos: totalArquivosGeral
        }
    };
}

module.exports = {
    CATEGORY_DEFS,
    SIASUS_PORTAL_BASE,
    DEFAULT_RELEASE_REPO,
    DEFAULT_RELEASE_TAG,
    makeReleaseAssetName,
    parsePortalHtmlTable,
    parseSigtapNotasReadme,
    collectLiveCatalog
};
