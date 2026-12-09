/**
 * 主檔批次匯入：庫存品項、分切（拆解）範本。
 * 先整批檢查，有任何一列錯就整批不匯入並列出錯誤；全部正確才寫入。同名的會更新，不會重複新增。
 */
import type { ItemKind } from '@prisma/client';
import { db } from './db';
import { headerIndex, isExample, type Table } from './sheet';

export const KINDS: [ItemKind, string][] = [['PRIMAL', '部位肉'], ['CUT', '分切主產品'], ['TRIM', '邊角料'], ['BYPRODUCT', '副產品'], ['INGREDIENT', '食材／配料']];
const KIND_ALIAS: Record<string, ItemKind> = {
  部位肉: 'PRIMAL', 原料肉: 'PRIMAL', PRIMAL: 'PRIMAL',
  分切主產品: 'CUT', 分切品: 'CUT', 主產品: 'CUT', CUT: 'CUT',
  邊角料: 'TRIM', 碎肉: 'TRIM', TRIM: 'TRIM',
  副產品: 'BYPRODUCT', BYPRODUCT: 'BYPRODUCT',
  '食材／配料': 'INGREDIENT', '食材/配料': 'INGREDIENT', 食材: 'INGREDIENT', 配料: 'INGREDIENT', INGREDIENT: 'INGREDIENT',
};
export const kindOf = (s: string) => KIND_ALIAS[s.replace(/\s/g, '')];
const YES = ['是', 'Y', 'y', 'V', 'v', '✓', '1', 'TRUE', 'true', '主'];

/** 空字串 → undefined；有填但不是數字 → NaN */
const numOrNone = (s: string) => (s ? parseFloat(s.replace(/,/g, '')) : undefined);

export interface ParseResult<T> { rows: T[]; errors: string[] }

// ── 庫存品項 ──────────────────────────────────────────────
const ITEM_COLS = { name: ['品項名稱', '品項', '名稱', '品名'], kind: ['類別', '類型'], market: ['參考市價元/kg', '參考市價', '市價'], shelf: ['保存天數', '效期天數'] };
export interface ItemRow { line: number; name: string; kind: ItemKind; market?: number; shelf?: number }

export function parseItems(t: Table): ParseResult<ItemRow> {
  if (t.length < 2) return { rows: [], errors: ['至少要有標題列和一列資料'] };
  const idx = headerIndex(t[0], ITEM_COLS);
  if (idx.name < 0 || idx.kind < 0) return { rows: [], errors: ['找不到「品項名稱」或「類別」欄，請用範本'] };
  const rows: ItemRow[] = [], errors: string[] = [], seen = new Set<string>();
  t.slice(1).forEach((c, i) => {
    if (isExample(c)) return;
    const line = i + 2, g = (k: string) => (idx[k] >= 0 ? (c[idx[k]] ?? '').trim() : '');
    const name = g('name');
    if (!name) { if (c.some(Boolean)) errors.push(`第 ${line} 列缺品項名稱`); return; }
    const kind = kindOf(g('kind'));
    if (!kind) { errors.push(`第 ${line} 列「${name}」類別要是：${KINDS.map((k) => k[1]).join('、')}`); return; }
    if (seen.has(name)) { errors.push(`第 ${line} 列「${name}」重複`); return; }
    seen.add(name);
    const market = numOrNone(g('market')), shelf = numOrNone(g('shelf'));
    if (Number.isNaN(market) || (market ?? 0) < 0) { errors.push(`第 ${line} 列「${name}」參考市價不是數字`); return; }
    if (Number.isNaN(shelf) || (shelf ?? 0) < 0) { errors.push(`第 ${line} 列「${name}」保存天數不是數字`); return; }
    rows.push({ line, name, kind, market, shelf: shelf === undefined ? undefined : Math.round(shelf) });
  });
  return { rows, errors };
}

export async function importItems(rows: ItemRow[]) {
  const existing = new Set((await db.item.findMany({ select: { name: true } })).map((i) => i.name));
  await db.$transaction(rows.map((r) => {
    const data = { kind: r.kind, ...(r.market !== undefined ? { marketPerKg: Math.round(r.market * 100) } : {}), ...(r.shelf !== undefined ? { shelfDays: r.shelf || null } : {}) };
    return db.item.upsert({ where: { name: r.name }, update: data, create: { name: r.name, ...data } });
  }));
  const created = rows.filter((r) => !existing.has(r.name)).length;
  return { created, updated: rows.length - created };
}

// ── 分切範本 ──────────────────────────────────────────────
const TPL_COLS = {
  template: ['範本名稱', '範本'], input: ['投入部位肉', '投入品項', '投入', '原料'], output: ['產出品項', '產出', '分切產品'],
  yield: ['標準良率', '良率'], main: ['主產品'], kind: ['產出類別', '類別'], market: ['參考市價元/kg', '參考市價', '市價'], shelf: ['保存天數'],
  method: ['分攤方式', '分攤法'],
};
const METHOD: Record<string, string> = { 市價: 'market', 依相對市價: 'market', 相對市價: 'market', market: 'market', 重量: 'weight', 依重量: 'weight', 依重量平均: 'weight', weight: 'weight',
  副產品固定價: 'byproduct-fixed', 'byproduct-fixed': 'byproduct-fixed', 副產品零成本: 'byproduct-zero', 'byproduct-zero': 'byproduct-zero' };
export const METHOD_LABELS = ['依相對市價', '依重量平均', '副產品固定價', '副產品零成本'];

export interface TplOutRow { line: number; item: string; stdYield: number; isMain: boolean; kind?: ItemKind; market?: number; shelf?: number }
export interface TplRow { name: string; input: string; method: string; outputs: TplOutRow[] }

export function parseTemplates(t: Table): ParseResult<TplRow> {
  if (t.length < 2) return { rows: [], errors: ['至少要有標題列和一列資料'] };
  const idx = headerIndex(t[0], TPL_COLS);
  const need = [['template', '範本名稱'], ['input', '投入部位肉'], ['output', '產出品項'], ['yield', '標準良率']].filter(([k]) => idx[k] < 0);
  if (need.length) return { rows: [], errors: [`找不到「${need.map((n) => n[1]).join('、')}」欄，請用範本`] };
  const byName = new Map<string, TplRow>(), errors: string[] = [];
  t.slice(1).forEach((c, i) => {
    if (isExample(c)) return;
    const line = i + 2, g = (k: string) => (idx[k] >= 0 ? (c[idx[k]] ?? '').trim() : '');
    if (!c.some(Boolean)) return;
    const name = g('template'), input = g('input'), item = g('output');
    if (!name || !input || !item) { errors.push(`第 ${line} 列範本名稱、投入部位肉、產出品項都要填`); return; }
    const y = parseFloat(g('yield').replace(/[%％,]/g, ''));
    if (!(y > 0 && y <= 100)) { errors.push(`第 ${line} 列「${item}」標準良率要是 0～100 的百分比`); return; }
    const kindText = g('kind'), kind = kindText ? kindOf(kindText) : undefined;
    if (kindText && !kind) { errors.push(`第 ${line} 列「${item}」產出類別不認得：${kindText}`); return; }
    const market = numOrNone(g('market')), shelf = numOrNone(g('shelf'));
    if (Number.isNaN(market) || Number.isNaN(shelf)) { errors.push(`第 ${line} 列「${item}」參考市價或保存天數不是數字`); return; }
    const mText = g('method'), method = mText ? METHOD[mText.replace(/\s/g, '')] : undefined;
    if (mText && !method) { errors.push(`第 ${line} 列分攤方式要填：${METHOD_LABELS.join('、')}`); return; }
    let tpl = byName.get(name);
    if (!tpl) byName.set(name, (tpl = { name, input, method: method ?? 'market', outputs: [] }));
    else if (tpl.input !== input) { errors.push(`第 ${line} 列：範本「${name}」的投入部位肉前後不一致（${tpl.input}／${input}）`); return; }
    if (method) tpl.method = method;
    if (item === input) { errors.push(`第 ${line} 列：產出品項不能和投入部位肉相同`); return; }
    if (tpl.outputs.some((o) => o.item === item)) { errors.push(`第 ${line} 列：範本「${name}」的「${item}」重複`); return; }
    tpl.outputs.push({ line, item, stdYield: Math.round(y * 10) / 1000, isMain: YES.includes(g('main')), kind, market, shelf: shelf === undefined ? undefined : Math.round(shelf) });
  });
  for (const tpl of byName.values()) {
    const mains = tpl.outputs.filter((o) => o.isMain);
    if (mains.length > 1) errors.push(`範本「${tpl.name}」只能有一個主產品（${mains.map((m) => m.item).join('、')}）`);
    if (!mains.length && tpl.outputs.length) tpl.outputs[0].isMain = true;
    const sum = tpl.outputs.reduce((a, o) => a + o.stdYield, 0);
    if (sum > 1.005) errors.push(`範本「${tpl.name}」標準良率加總 ${(sum * 100).toFixed(1)}%，超過 100%`);
  }
  return { rows: [...byName.values()], errors };
}

export async function importTemplates(rows: TplRow[]) {
  const items = new Map((await db.item.findMany()).map((i) => [i.name, i]));
  const errors: string[] = [];
  for (const t of rows) {
    const inp = items.get(t.input);
    if (inp && inp.kind !== 'PRIMAL') errors.push(`範本「${t.name}」的投入「${t.input}」在品項設定裡不是部位肉`);
  }
  if (errors.length) throw new Error(errors.join('；'));
  let newItems = 0, created = 0, updated = 0;
  await db.$transaction(async (tx) => {
    const ensure = async (name: string, kind: ItemKind, market?: number, shelf?: number) => {
      const data = { ...(market !== undefined ? { marketPerKg: Math.round(market * 100) } : {}), ...(shelf !== undefined ? { shelfDays: shelf || null } : {}) };
      const ex = items.get(name);
      if (ex) { if (Object.keys(data).length) await tx.item.update({ where: { id: ex.id }, data }); return ex.id; }
      const it = await tx.item.create({ data: { name, kind, ...data } });
      items.set(name, it); newItems++;
      return it.id;
    };
    for (const t of rows) {
      const inputItemId = await ensure(t.input, 'PRIMAL');
      const outputs = [];
      for (const [i, o] of t.outputs.entries()) {
        const itemId = await ensure(o.item, o.kind ?? (o.isMain ? 'CUT' : 'TRIM'), o.market, o.shelf);
        outputs.push({ itemId, stdYield: o.stdYield, isMain: o.isMain, sort: i });
      }
      const ex = await tx.breakdownTemplate.findUnique({ where: { name: t.name } });
      if (ex) {
        await tx.breakdownTemplateOutput.deleteMany({ where: { templateId: ex.id } });
        await tx.breakdownTemplate.update({ where: { id: ex.id }, data: { inputItemId, method: t.method, outputs: { create: outputs } } });
        updated++;
      } else {
        await tx.breakdownTemplate.create({ data: { name: t.name, inputItemId, method: t.method, outputs: { create: outputs } } });
        created++;
      }
    }
  }, { timeout: 60000 });
  return { created, updated, newItems };
}
