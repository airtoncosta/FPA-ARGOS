/**
 * ARGOS — excel-header.js
 * Cabeçalho institucional padrão para todos os relatórios exportados em Excel (.xlsx).
 * Logo Nova Bacabal à esquerda + 4 linhas oficiais ordenadas e centralizadas.
 */
(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    }
    if (root) {
        root.ArgosExcelHeader = api;
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (root) {
    'use strict';

    const INSTITUTIONAL_LINES = Object.freeze([
        'PREFEITURA MUNICIPAL DE BACABAL-MA',
        'SECRETARIA MUNICIPAL DE SAÚDE',
        'SUPERINTENDÊNCIA DE CONTROLE, AVALIAÇÃO, AUDITORIA E REGULAÇÃO - SCAAR',
        'CNPJ 07.186.334/0001-40'
    ]);

    const HEADER_TEXT_COLOR = 'FF0B4F8A';
    const SUBTITLE_TEXT_COLOR = 'FF1E3A8A';
    const SUBTITLE_BG_COLOR = 'FFF1F5F9';
    const BORDER_BOTTOM_COLOR = 'FFCBD5E1';
    const MIN_HEADER_COLS = 7; // Colunas A..G para manter proporção fiel ao modelo oficial
    const MIN_LOGO_COL_WIDTH = 26;

    const workbookLogoCache = typeof WeakMap !== 'undefined' ? new WeakMap() : null;

    function getLogoDataUri() {
        if (root && root.NOVA_BACABAL_LOGO_BASE64) {
            return root.NOVA_BACABAL_LOGO_BASE64;
        }
        if (typeof require === 'function') {
            try {
                return require('./nova-bacabal-logo.js');
            } catch (_e) {
                return null;
            }
        }
        return null;
    }

    function registerLogo(wb) {
        if (!wb || typeof wb.addImage !== 'function') return null;
        if (workbookLogoCache && workbookLogoCache.has(wb)) {
            return workbookLogoCache.get(wb);
        }
        const dataUri = getLogoDataUri();
        if (!dataUri) return null;

        const match = String(dataUri).match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/i);
        if (!match) return null;

        const ext = match[1].toLowerCase() === 'jpg' ? 'jpeg' : match[1].toLowerCase();
        const imageId = wb.addImage({ base64: match[2], extension: ext });
        if (workbookLogoCache) {
            workbookLogoCache.set(wb, imageId);
        }
        return imageId;
    }

    function ensureLogoColumnWidth(ws, minWidth = MIN_LOGO_COL_WIDTH) {
        if (!ws || typeof ws.getColumn !== 'function') return;
        const colA = ws.getColumn(1);
        if (!colA) return;
        const current = Number(colA.width) || 0;
        if (current < minWidth) {
            colA.width = minWidth;
        }
    }

    /**
     * Aplica o cabeçalho institucional padrão da Nova Bacabal no topo da planilha.
     * @param {object} ws Worksheet do ExcelJS
     * @param {object|number|string} wbOrLogoId Workbook (recomendado) ou imageId já registrado
     * @param {object} [options]
     * @param {number} [options.colCount=7] Quantidade de colunas da tabela
     * @param {string} [options.reportTitle] Título do relatório/aba exibido na linha 5
     * @param {string} [options.subtitle] Texto complementar (competência/filtros/data) na linha 5
     * @returns {{ headerRowCount: number, tableStartRow: number, lastCol: number, logoId: * }}
     */
    function applyHeader(ws, wbOrLogoId, options = {}) {
        if (!ws) return { headerRowCount: 0, tableStartRow: 1, lastCol: MIN_HEADER_COLS, logoId: null };

        const opts = options || {};
        const lastCol = Math.max(MIN_HEADER_COLS, Number(opts.colCount) || MIN_HEADER_COLS);

        let logoId = null;
        if (wbOrLogoId && typeof wbOrLogoId === 'object' && typeof wbOrLogoId.addImage === 'function') {
            logoId = registerLogo(wbOrLogoId);
        } else if (wbOrLogoId !== undefined && wbOrLogoId !== null && wbOrLogoId !== false) {
            logoId = wbOrLogoId;
        }

        const rowSpecs = [
            { text: INSTITUTIONAL_LINES[0], size: 12, bold: true, height: 19 },
            { text: INSTITUTIONAL_LINES[1], size: 12, bold: true, height: 19 },
            { text: INSTITUTIONAL_LINES[2], size: 10.5, bold: false, height: 17 },
            { text: INSTITUTIONAL_LINES[3], size: 10.5, bold: false, height: 17 }
        ];

        rowSpecs.forEach((spec, idx) => {
            const rowNum = idx + 1;
            const row = ws.getRow(rowNum);
            row.height = spec.height;

            if (typeof ws.mergeCells === 'function') {
                try {
                    ws.mergeCells(rowNum, 2, rowNum, lastCol);
                } catch (_e) {}
            }

            const targetCell = typeof ws.getCell === 'function' ? ws.getCell(rowNum, 2) : null;
            if (targetCell) {
                targetCell.value = spec.text;
                targetCell.font = {
                    name: 'Calibri',
                    size: spec.size,
                    bold: spec.bold,
                    color: { argb: HEADER_TEXT_COLOR }
                };
                targetCell.alignment = {
                    horizontal: 'center',
                    vertical: 'middle',
                    wrapText: false
                };
                targetCell.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: 'FFFFFFFF' }
                };
            }
        });

        // Garante fundo limpo e borda inferior sutil na faixa da logo (A1..A4) e no rodapé do cabeçalho
        for (let r = 1; r <= 4; r++) {
            const cellA = typeof ws.getCell === 'function' ? ws.getCell(r, 1) : null;
            if (cellA) {
                cellA.value = null;
                cellA.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: 'FFFFFFFF' }
                };
            }
        }

        ensureLogoColumnWidth(ws);

        if (logoId !== null && logoId !== undefined && typeof ws.addImage === 'function') {
            try {
                ws.addImage(logoId, {
                    tl: { col: 0.12, row: 0.45 },
                    ext: { width: 168, height: 58 }
                });
            } catch (_e) {}
        }

        const titleParts = [];
        if (opts.reportTitle) titleParts.push(String(opts.reportTitle).trim());
        if (opts.subtitle) titleParts.push(String(opts.subtitle).trim());
        const hasContextRow = titleParts.length > 0;

        if (hasContextRow) {
            const row5 = ws.getRow(5);
            row5.height = 20;
            if (typeof ws.mergeCells === 'function') {
                try {
                    ws.mergeCells(5, 1, 5, lastCol);
                } catch (_e) {}
            }
            const c5 = typeof ws.getCell === 'function' ? ws.getCell(5, 1) : null;
            if (c5) {
                c5.value = titleParts.join('  |  ');
                c5.font = {
                    name: 'Calibri',
                    size: 9.5,
                    bold: true,
                    color: { argb: SUBTITLE_TEXT_COLOR }
                };
                c5.alignment = {
                    horizontal: 'center',
                    vertical: 'middle',
                    wrapText: true
                };
                c5.fill = {
                    type: 'pattern',
                    pattern: 'solid',
                    fgColor: { argb: SUBTITLE_BG_COLOR }
                };
                c5.border = {
                    top: { style: 'thin', color: { argb: BORDER_BOTTOM_COLOR } },
                    bottom: { style: 'thin', color: { argb: BORDER_BOTTOM_COLOR } }
                };
            }

            const row6 = ws.getRow(6);
            row6.height = 8;
            return { headerRowCount: 6, tableStartRow: 7, lastCol, logoId };
        }

        for (let c = 1; c <= lastCol; c++) {
            const cell4 = typeof ws.getCell === 'function' ? ws.getCell(4, c) : null;
            if (cell4) {
                cell4.border = {
                    bottom: { style: 'thin', color: { argb: BORDER_BOTTOM_COLOR } }
                };
            }
        }
        const row5 = ws.getRow(5);
        row5.height = 8;
        return { headerRowCount: 5, tableStartRow: 6, lastCol, logoId };
    }

    function styleTableHeaderRow(row, fillArgb = 'FF1E3A8A', textArgb = 'FFFFFFFF') {
        if (!row) return;
        row.height = 24;
        if (typeof row.eachCell === 'function') {
            row.eachCell({ includeEmpty: true }, (cell) => {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
                cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: textArgb } };
                cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
            });
        } else {
            row.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: textArgb } };
            row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fillArgb } };
        }
    }

    async function downloadWorkbook(wb, filename) {
        const buffer = await wb.xlsx.writeBuffer();
        const BlobCtor = (root && root.Blob) || (typeof Blob !== 'undefined' ? Blob : null);
        const UrlApi = (root && root.URL) || (typeof URL !== 'undefined' ? URL : null);
        const doc = (root && root.document) || (typeof document !== 'undefined' ? document : null);
        if (!BlobCtor || !UrlApi || !doc) {
            return buffer;
        }
        const blob = new BlobCtor([buffer], {
            type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        });
        const url = UrlApi.createObjectURL(blob);
        const a = doc.createElement('a');
        a.href = url;
        a.download = filename;
        if (a.style) a.style.display = 'none';
        if (doc.body && typeof doc.body.appendChild === 'function') {
            doc.body.appendChild(a);
        }
        a.click();
        if (doc.body && typeof doc.body.removeChild === 'function') {
            doc.body.removeChild(a);
        }
        if (typeof UrlApi.revokeObjectURL === 'function') {
            UrlApi.revokeObjectURL(url);
        }
        return buffer;
    }

    async function exportObjectsWorkbook(ExcelJSClass, config) {
        const cfg = config || {};
        const wb = new ExcelJSClass.Workbook();
        wb.creator = 'FPA ARGOS';
        wb.lastModifiedBy = 'FPA ARGOS';
        wb.created = new Date();

        const borderThin = {
            top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
            right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };

        for (const sheetCfg of (cfg.sheets || [])) {
            const rows = Array.isArray(sheetCfg.rows) ? sheetCfg.rows : [];
            const keys = [];
            const seen = new Set();
            for (const row of rows) {
                if (row && typeof row === 'object') {
                    for (const k of Object.keys(row)) {
                        if (!seen.has(k)) {
                            seen.add(k);
                            keys.push(k);
                        }
                    }
                }
            }
            const colCount = Math.max(keys.length, 2);
            const ws = wb.addWorksheet(sheetCfg.name);
            const info = applyHeader(ws, wb, {
                colCount,
                reportTitle: sheetCfg.reportTitle || sheetCfg.name,
                subtitle: sheetCfg.subtitle || ''
            });
            ws.views = [{ state: 'frozen', ySplit: keys.length > 0 ? info.tableStartRow : Math.max(1, info.tableStartRow - 1) }];

            if (keys.length > 0) {
                const hdrRow = ws.addRow(keys);
                styleTableHeaderRow(hdrRow);

                const widths = keys.map((k, idx) => {
                    let maxLen = String(k).length + 4;
                    for (let i = 0; i < Math.min(rows.length, 200); i++) {
                        const val = rows[i] ? rows[i][k] : '';
                        const len = String(val ?? '').length + 3;
                        if (len > maxLen) maxLen = len;
                    }
                    const clamped = Math.min(Math.max(maxLen, 14), 52);
                    return idx === 0 ? Math.max(clamped, MIN_LOGO_COL_WIDTH) : clamped;
                });
                widths.forEach((w, idx) => {
                    ws.getColumn(idx + 1).width = w;
                });

                rows.forEach((obj) => {
                    const row = ws.addRow(keys.map(k => (obj && obj[k] !== undefined ? obj[k] : '')));
                    row.eachCell({ includeEmpty: true }, (cell) => {
                        cell.border = borderThin;
                        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF0F172A' } };
                        cell.alignment = { vertical: 'middle', horizontal: typeof cell.value === 'number' ? 'right' : 'left' };
                    });
                });
            } else {
                ensureLogoColumnWidth(ws);
            }
        }

        return downloadWorkbook(wb, cfg.filename || `ARGOS_Export_${Date.now()}.xlsx`);
    }

    return {
        INSTITUTIONAL_LINES,
        MIN_HEADER_COLS,
        MIN_LOGO_COL_WIDTH,
        getLogoDataUri,
        registerLogo,
        ensureLogoColumnWidth,
        applyHeader,
        styleTableHeaderRow,
        downloadWorkbook,
        exportObjectsWorkbook
    };
});
