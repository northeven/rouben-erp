import { db } from './db';
import { allowedAccounts } from './purchasing';

/** 請購勾選清單的資料：我的科目 → 供應商分組 → 採購品（含主要供應商報價、目前庫存） */
export async function checklistFor(contactId: string) {
  const accounts = await allowedAccounts(db, contactId);
  const products = await db.product.findMany({
    where: { accountId: { in: accounts.map((a) => a.id) }, active: true },
    include: { suppliers: { include: { supplier: true } } }, orderBy: [{ sort: 'asc' }, { name: 'asc' }],
  });
  const stock = await db.lot.groupBy({ by: ['itemId'], where: { remainingGrams: { gt: 0 } }, _sum: { remainingGrams: true } });
  const onHand = new Map(stock.map((s) => [s.itemId, s._sum.remainingGrams ?? 0]));
  return accounts.map((a) => {
    const ps = products.filter((p) => p.accountId === a.id).map((p) => {
      const main = p.suppliers.find((s) => s.preferred) ?? [...p.suppliers].sort((x, y) => x.price - y.price)[0];
      return { ...p, main, onHandKg: p.itemId ? (onHand.get(p.itemId) ?? 0) / 1000 : null };
    });
    const groups = new Map<string, typeof ps>();
    for (const p of ps) {
      const k = p.main?.supplier.name ?? '未指定供應商';
      groups.set(k, [...(groups.get(k) ?? []), p]);
    }
    return { account: a, groups: [...groups].sort(([x], [y]) => (x === '未指定供應商' ? 1 : y === '未指定供應商' ? -1 : x.localeCompare(y))) };
  });
}
export type Checklist = Awaited<ReturnType<typeof checklistFor>>;
