/**
 * POS 銷售匯出檔解析。欄位（第一列為標題，順序不拘）：
 *   單號, 時間, 品項代碼（或 品名）, 數量, 金額, 通路（選填）
 * 支援逗號或 Tab 分隔、雙引號欄位。
 */
export interface PosRow { ref: string; at: Date; code: string; qty: number; amount: number; channel: string }

const ALIASES: Record<string, string[]> = {
  ref: ['單號', '訂單編號', 'order', 'ref'],
  at: ['時間', '日期', 'time', 'date'],
  code: ['品項代碼', '代碼', '品名', '品項', 'code', 'item'],
  qty: ['數量', 'qty'],
  amount: ['金額', '小計', 'amount'],
  channel: ['通路', 'channel'],
};

export function splitLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

export function parsePosCsv(text: string): { rows: PosRow[]; errors: string[] } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { rows: [], errors: ['檔案是空的'] };
  const sep = lines[0].includes('\t') ? '\t' : ',';
  const head = splitLine(lines[0], sep).map((h) => h.toLowerCase());
  const col: Record<string, number> = {};
  for (const [k, names] of Object.entries(ALIASES)) {
    col[k] = head.findIndex((h) => names.some((n) => h === n.toLowerCase()));
  }
  const errors: string[] = [];
  for (const k of ['ref', 'code', 'qty', 'amount']) if (col[k] < 0) errors.push(`缺少欄位：${ALIASES[k][0]}`);
  if (errors.length) return { rows: [], errors };

  const rows: PosRow[] = [];
  lines.slice(1).forEach((line, i) => {
    const c = splitLine(line, sep);
    const qty = Number(c[col.qty]);
    const amount = Number(String(c[col.amount]).replace(/,/g, ''));
    const at = col.at >= 0 && c[col.at] ? new Date(c[col.at].replace(/\//g, '-')) : new Date();
    if (!c[col.ref] || !c[col.code] || !Number.isFinite(qty) || !Number.isFinite(amount) || Number.isNaN(at.getTime())) {
      errors.push(`第 ${i + 2} 列格式不正確`);
      return;
    }
    rows.push({ ref: c[col.ref], at, code: c[col.code], qty, amount, channel: col.channel >= 0 ? c[col.channel] || 'DINE_IN' : 'DINE_IN' });
  });
  return { rows, errors };
}
