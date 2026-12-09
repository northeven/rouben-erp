import { db } from './db';
import { addDays, dishCosts, margin } from './services';
import { purchasingTodo } from './purchasing';
import type { NodeKey } from './flow';

export interface NodeStatus { text: string; count?: number; warn?: boolean }

/** 地圖上每個節點的待辦摘要 */
export async function nodeStatus(now = new Date()): Promise<Partial<Record<NodeKey, NodeStatus>>> {
  const [todo, follow, contacts, primal, expiring, lastSale, menu, costs] = await Promise.all([
    purchasingTodo(now),
    db.interaction.count({ where: { followUpDone: false, followUpAt: { lte: addDays(now, 1) } } }),
    db.contact.count(),
    db.lot.count({ where: { remainingGrams: { gt: 0 }, item: { kind: 'PRIMAL' } } }),
    db.lot.count({ where: { remainingGrams: { gt: 0 }, expiresAt: { lte: addDays(now, 2) } } }),
    db.sale.findFirst({ orderBy: { at: 'desc' }, select: { at: true } }),
    db.menuItem.findMany({ where: { active: true } }),
    dishCosts(),
  ]);
  const low = menu.filter((m) => { const c = costs.get(m.recipeId); return c && Number.isFinite(c.cost) && margin(m.priceInclTax, c.cost).foodCost > 0.35; }).length;
  const missing = [...costs.values()].filter((c) => c.missing.length).length;
  const d = (x: Date) => `${x.getMonth() + 1}/${x.getDate()}`;
  const noUser = await db.account.count({ where: { purchasable: true, users: { none: {} } } });
  return {
    catalog: todo.productReqs.length ? { text: `${todo.productReqs.length} 件新增商品待審`, count: todo.productReqs.length, warn: true } : noUser ? { text: `${noUser} 個科目未指定人員` } : { text: '權限已設定' },
    contacts: follow ? { text: `${follow} 件待跟進`, count: follow, warn: true } : { text: `${contacts} 位` },
    requests: todo.submitted.length
      ? { text: `${todo.submitted.length} 張待核准`, count: todo.submitted.length, warn: todo.lateApprove.length > 0 }
      : { text: '沒有待核准' },
    orders: todo.approved.length
      ? { text: `${todo.approved.length} 張待開 PO`, count: todo.approved.length, warn: todo.lateOrder.length > 0 }
      : todo.openPo.length ? { text: `${todo.openPo.length} 張待到貨`, warn: todo.lateDelivery.length > 0, count: todo.lateDelivery.length || undefined } : { text: '沒有待辦' },
    receive: todo.unsigned.length ? { text: `${todo.unsigned.length} 張待簽核`, count: todo.unsigned.length, warn: true } : { text: `${todo.openPo.length} 張 PO 待收貨` },
    stock: expiring ? { text: `${expiring} 批快到期`, count: expiring, warn: true } : { text: '效期正常' },
    breakdown: primal ? { text: `${primal} 批部位肉在庫` } : { text: '沒有待分切' },
    recipes: missing ? { text: `${missing} 道缺成本`, count: missing, warn: true } : { text: '成本完整' },
    menu: low ? { text: `${low} 道成本率偏高`, count: low, warn: true } : { text: '毛利正常' },
    sales: lastSale ? { text: `最後銷售 ${d(lastSale.at)}` } : { text: '尚未匯入' },
  };
}
