/**
 * 批次匯入共用：讀 Excel（.xlsx）或 CSV／貼上的表格，以及產生 Excel 範本。
 * 範本第一個工作表「填寫」放標題與範例，「說明」寫每欄意思，「清單」（隱藏）放下拉選項。
 */
import ExcelJS from 'exceljs';
import { splitLine } from './csv';

export type Table = string[][];

/** 標題比對時忽略星號、空白、百分比符號與括號說明，例如「標準良率 %*」「單價（元）」。 */
export const normHead = (h: string) => h.replace(/[（(].*?[)）]/g, '').replace(/[*＊\s%％]/g, '').trim();

export function headerIndex(head: string[], cols: Record<string, string[]>) {
  const hs = head.map(normHead);
  return Object.fromEntries(Object.entries(cols).map(([k, al]) => [k, hs.findIndex((h) => al.map(normHead).includes(h))])) as Record<string, number>;
}

export function textTable(text: string): Table {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const sep = lines[0].includes('\t') ? '\t' : ',';
  return lines.map((l) => splitLine(l, sep));
}

function cellText(v: ExcelJS.CellValue): string {
  if (v == null) return '';
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === 'object') {
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('result' in v) return cellText(v.result as ExcelJS.CellValue);
    if ('text' in v) return String(v.text);
    return '';
  }
  return String(v);
}

export async function xlsxTable(buf: ArrayBuffer): Promise<Table> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const ws = wb.getWorksheet('填寫') ?? wb.worksheets.find((w) => w.state === 'visible' && w.name !== '說明') ?? wb.worksheets[0];
  if (!ws) return [];
  const out: Table = [];
  ws.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let c = 1; c <= ws.columnCount; c++) cells.push(cellText(row.getCell(c).value).trim());
    if (cells.some(Boolean)) out.push(cells);
  });
  return out;
}

/** 表單送來的檔案（xlsx 或 csv）或貼上的文字，轉成表格。 */
export async function readUpload(fd: FormData, fileField = 'file', textField = 'csv'): Promise<Table> {
  const f = fd.get(fileField);
  if (f instanceof File && f.size) {
    const buf = await f.arrayBuffer();
    const b = new Uint8Array(buf);
    if (b[0] === 0x50 && b[1] === 0x4b) return xlsxTable(buf); // zip 開頭 = xlsx
    if (/\.xls$/i.test(f.name)) throw new Error('請另存成 .xlsx 或 CSV 再上傳（不支援舊版 .xls）');
    return textTable(new TextDecoder().decode(buf));
  }
  return textTable(String(fd.get(textField) ?? ''));
}

/** 範本裡的灰色斜體範例列：第一欄以「例：」開頭，匯入時略過。 */
export const isExample = (row: string[]) => /^例[:：]/.test(row[0] ?? '');
export const stripExample = (s: string) => s.replace(/^例[:：]\s*/, '');

export interface TemplateCol { header: string; note: string; width?: number; required?: boolean; list?: string[]; strict?: boolean }

export async function buildTemplate(title: string, intro: string[], cols: TemplateCol[], examples: (string | number)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('填寫', { views: [{ state: 'frozen', ySplit: 1 }] });
  const help = wb.addWorksheet('說明');
  const lists = wb.addWorksheet('清單', { state: 'hidden' });

  ws.columns = cols.map((c) => ({ header: c.required ? `${c.header}*` : c.header, width: c.width ?? Math.max(12, c.header.length * 2 + 4) }));
  const head = ws.getRow(1);
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.height = 22;
  cols.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: c.required ? 'FF9A3412' : 'FF57534E' } };
    cell.note = c.note;
  });
  examples.forEach((r) => {
    const row = ws.addRow(r);
    row.font = { color: { argb: 'FF78716C' }, italic: true };
  });

  let lc = 0;
  cols.forEach((c, i) => {
    if (!c.list?.length) return;
    lc++;
    c.list.forEach((v, j) => { lists.getCell(j + 1, lc).value = v; });
    const colL = lists.getColumn(lc).letter;
    const colW = ws.getColumn(i + 1).letter;
    for (let r = 2; r <= 500; r++) {
      ws.getCell(`${colW}${r}`).dataValidation = {
        type: 'list', allowBlank: true, formulae: [`'清單'!$${colL}$1:$${colL}$${c.list.length}`],
        showErrorMessage: !!c.strict, errorStyle: 'stop', errorTitle: c.header, error: `請從清單選擇${c.header}`,
      };
    }
  });

  help.columns = [{ width: 18 }, { width: 8 }, { width: 80 }];
  help.addRow([title]).font = { bold: true, size: 14 };
  intro.forEach((t) => help.addRow([t]));
  help.addRow([]);
  help.addRow(['欄位', '必填', '說明']).font = { bold: true };
  cols.forEach((c) => help.addRow([c.header, c.required ? '是' : '', c.note]));
  help.getColumn(3).alignment = { wrapText: true, vertical: 'top' };

  return Buffer.from(await wb.xlsx.writeBuffer());
}
