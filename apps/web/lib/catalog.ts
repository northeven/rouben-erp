/**
 * 會計科目與採購品清單的匯入。欄位（第一列標題，順序不拘）：
 *   會計科目, 採購品, 規格, 單位, 供應商, 單價, 庫存品項, 可請購人員, 可請購（是／否）, 科目代號（後四欄選填）
 * 支援 Excel 另存的 CSV 或直接貼上（Tab 分隔）。同一科目＋品名會更新而不是重複新增。
 */
import { db } from './db';
import { splitLine } from './csv';
import { supplierByName } from './services';
import { accountKind } from './haloe';

const COLS: Record<string, string[]> = {
  code: ['科目代號', '代號', '科目編號'], account: ['會計科目', '科目名稱', '科目', '請款目的'], name: ['採購品', '品名', '品項'],
  spec: ['規格'], unit: ['單位'], supplier: ['供應商', '廠商'], price: ['單價', '價格'], item: ['庫存品項', '對應品項'],
  users: ['可請購人員', '請購人員', '負責人'], buy: ['可請購'],
};

export interface CatalogRow { purchasable?: boolean; code: string; account: string; name: string; spec: string; unit: string; supplier: string; price: number; item: string; users: string[] }

export function parseCatalog(text: string) {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { rows: [] as CatalogRow[], errors: ['至少要有標題列和一列資料'] };
  const sep = lines[0].includes('\t') ? '\t' : ',';
  const head = splitLine(lines[0], sep);
  const idx = Object.fromEntries(Object.entries(COLS).map(([k, al]) => [k, head.findIndex((h) => al.includes(h.trim()))]));
  if (idx.account < 0) return { rows: [], errors: ['找不到「會計科目」欄'] };
  const rows: CatalogRow[] = [], errors: string[] = [];
  lines.slice(1).forEach((l, i) => {
    const c = splitLine(l, sep), g = (k: string) => (idx[k] >= 0 ? (c[idx[k]] ?? '').trim() : '');
    if (!g('account')) { errors.push(`第 ${i + 2} 列缺會計科目`); return; }
    const price = parseFloat(g('price').replace(/,/g, ''));
    rows.push({
      purchasable: g('buy') ? !['否', 'N', 'n', 'FALSE', 'false', '0'].includes(g('buy')) : undefined,
      code: g('code'), account: g('account'), name: g('name'), spec: g('spec'), unit: g('unit'), supplier: g('supplier'),
      price: Number.isFinite(price) ? Math.round(price * 100) : NaN, item: g('item'),
      users: g('users').split(/[、,，/／\s]+/).filter(Boolean),
    });
  });
  return { rows, errors };
}

export async function importCatalog(rows: CatalogRow[]) {
  const items = new Map((await db.item.findMany()).map((i) => [i.name, i.id]));
  const people = new Map((await db.contact.findMany({ where: { roles: { has: 'EMPLOYEE' } } })).map((p) => [p.name, p.id]));
  let accounts = 0, products = 0, prices = 0;
  const missingPeople = new Set<string>();
  await db.$transaction(async (tx) => {
    const seen = new Set<string>();
    for (const r of rows) {
      const acc = await tx.account.upsert({ where: { name: r.account }, update: r.code ? { code: r.code } : {}, create: { name: r.account, code: r.code || null, kind: accountKind(r.account) } });
      if (!seen.has(acc.id)) { seen.add(acc.id); accounts++; }
      const ids = r.users.flatMap((u) => (people.has(u) ? [{ id: people.get(u)! }] : (missingPeople.add(u), [])));
      if (ids.length || r.purchasable !== undefined) {
        await tx.account.update({ where: { id: acc.id }, data: { ...(ids.length ? { users: { connect: ids } } : {}), ...(r.purchasable !== undefined ? { purchasable: r.purchasable } : {}) } });
      }
      if (!r.name) continue;
      const itemId = r.item ? items.get(r.item) ?? null : null;
      const unit = itemId ? 'kg' : r.unit || '個';
      const p = await tx.product.upsert({
        where: { accountId_name: { accountId: acc.id, name: r.name } },
        update: { spec: r.spec || undefined, unit, itemId: itemId ?? undefined, active: true },
        create: { accountId: acc.id, name: r.name, spec: r.spec || null, unit, itemId },
      });
      products++;
      if (r.supplier && Number.isFinite(r.price)) {
        const s = await supplierByName(tx, r.supplier);
        await tx.productSupplier.upsert({ where: { productId_supplierId: { productId: p.id, supplierId: s.id } }, update: { price: r.price }, create: { productId: p.id, supplierId: s.id, price: r.price } });
        prices++;
      }
    }
  }, { timeout: 60000 });
  return { accounts, products, prices, missingPeople: [...missingPeople] };
}

export const CATALOG_SAMPLE = `會計科目,採購品,規格,單位,供應商,單價,庫存品項,可請購人員
食材進貨,美國無骨牛小排,Choice,kg,鼎盛肉品,1150,美國無骨牛小排,阿佑
修繕費,燈泡,LED 12W,個,東亞照明行,80,,CY`;
