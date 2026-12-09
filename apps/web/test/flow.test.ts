/**
 * 整合測試：驗收 → 拆解 → 銷售扣料，確認成本一分不差。
 * 需要 PostgreSQL：設定 TEST_DATABASE_URL 才會執行（會清空該資料庫）。
 */
import { beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
const d = url ? describe : describe.skip;

d('餐廳端流程（資料庫）', () => {
  let svc: typeof import('../lib/services');
  let db: typeof import('../lib/db').db;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ db } = await import('../lib/db'));
    svc = await import('../lib/services');
    await db.$executeRawUnsafe('TRUNCATE "SaleLine","Sale","StockMove","Lot","BreakdownRun","ReceiptLine","Receipt","FlowEvent","PoLine","PurchaseOrder","PrLine","PurchaseRequest","PurchaseCategory","Interaction","Contact","BreakdownTemplateOutput","BreakdownTemplate","MenuItem","RecipeLine","Recipe","Item" CASCADE');
    for (const [k, name, kind, market] of [
      ['shank', '牛腱', 'PRIMAL', 48000], ['heart', '牛腱心', 'CUT', 90000], ['trim', '邊角料', 'TRIM', 30000], ['fascia', '筋膜', 'TRIM', 15000],
    ] as const) ids[k] = (await db.item.create({ data: { name, kind, marketPerKg: market } })).id;
  });

  it('驗收：依單據重量計價，短少推高每公斤成本', async () => {
    await svc.receive({ supplierName: '測試肉品', lines: [{ itemId: ids.shank, docGrams: 10100, receivedGrams: 10000, pricePerKg: 47525 }] });
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: ids.shank } });
    expect(lot.cost).toBe(480003); // 10.1 kg × 475.25 元
    expect(lot.grams).toBe(10000);
  });

  it('拆解：產出成本加總等於投入成本，牛腱心約 677 元/kg', async () => {
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: ids.shank } });
    await svc.runBreakdown({
      inputLotId: lot.id, inputGrams: 10000, method: 'market',
      outputs: [{ itemId: ids.heart, grams: 6390, isMain: true, stdYield: 0.65 }, { itemId: ids.trim, grams: 1800 }, { itemId: ids.fascia, grams: 600 }],
    });
    const outs = await db.lot.findMany({ where: { origin: 'BREAKDOWN' } });
    expect(outs.reduce((a, o) => a + o.cost, 0)).toBe(480003);
    const heart = outs.find((o) => o.itemId === ids.heart)!;
    expect(Math.round(heart.cost / heart.grams * 10)).toBe(677);
    const src = await db.lot.findUniqueOrThrow({ where: { id: lot.id } });
    expect([src.remainingGrams, src.remainingCost]).toEqual([0, 0]);
    const alerts = await svc.computeAlerts();
    expect(alerts.some((a) => a.kind === '良率偏低')).toBe(true);
  });

  it('銷售：依食譜扣料、記錄成本，重複單號略過', async () => {
    const r = await db.recipe.create({ data: { name: '炙燒牛腱心', lines: { create: [{ itemId: ids.heart, grams: 150 }] } } });
    await db.menuItem.create({ data: { name: '炙燒牛腱心', recipeId: r.id, priceInclTax: 38000, posCode: 'BF01' } });
    const row = { ref: 'T1', at: new Date(), code: 'BF01', qty: 2, amount: 760, channel: 'DINE_IN' };
    expect(await svc.importSales([row])).toMatchObject({ imported: 1, skipped: 0, unknown: [] });
    expect(await svc.importSales([row, { ...row, ref: 'T2', code: 'ZZ' }])).toMatchObject({ imported: 0, skipped: 1, unknown: ['ZZ'] });
    const line = await db.saleLine.findFirstOrThrow();
    const heart = await db.lot.findFirstOrThrow({ where: { itemId: ids.heart } });
    expect(heart.remainingGrams).toBe(6390 - 300);
    expect(line.cost + heart.remainingCost).toBe(heart.cost);
    const costs = await svc.dishCosts();
    expect(costs.get(r.id)!.cost / 100).toBeCloseTo(101.55, 1);
  });
});

d('請購 → 核准 → PO → 驗收（資料庫）', () => {
  let p: typeof import('../lib/purchasing');
  let db: typeof import('../lib/db').db;
  const id: Record<string, string> = {};

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    ({ db } = await import('../lib/db'));
    p = await import('../lib/purchasing');
    const mk = async (k: string, data: object) => (id[k] = (await db.contact.create({ data: { name: k, ...data } as never })).id);
    await mk('主管', { roles: ['EMPLOYEE'], duties: ['據點主管', '採購承辦'] });
    await mk('廚師', { roles: ['EMPLOYEE'], duties: ['採購人'] });
    await mk('肉商', { roles: ['SUPPLIER'], isOrg: true });
    id.cat = (await db.purchaseCategory.create({ data: { name: '測試肉類', buyers: { connect: [{ id: id['廚師'] }] } } })).id;
    id.item = (await db.item.create({ data: { name: '測試五花', kind: 'PRIMAL', marketPerKg: 22000 } })).id;
  });

  it('核准前不能開 PO；只有據點主管能核准', async () => {
    const pr = await p.createPr({ categoryId: id.cat, requesterId: id['廚師'], neededBy: new Date(), lines: [{ itemId: id.item, name: '測試五花', qty: 10, unit: 'kg' }, { name: '烤網', qty: 5, unit: '片' }] });
    id.pr = pr.id;
    expect(pr.buyerId).toBe(id['廚師']);
    await expect(p.createPo({ prId: pr.id, actorId: id['主管'], supplierId: id['肉商'], prices: {} })).rejects.toThrow('核准後');
    await expect(p.approvePr(pr.id, id['廚師'])).rejects.toThrow('據點主管');
    await p.approvePr(pr.id, id['主管']);
    expect((await db.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id } })).status).toBe('APPROVED');
  });

  it('退回要寫原因，補正後可重送', async () => {
    const pr = await p.createPr({ categoryId: id.cat, requesterId: id['廚師'], neededBy: new Date(), lines: [{ name: '清潔劑', qty: 1, unit: '桶' }] });
    await expect(p.rejectPr(pr.id, id['主管'], ' ')).rejects.toThrow('原因');
    await p.rejectPr(pr.id, id['主管'], '請補規格');
    await p.resubmitPr(pr.id, id['廚師'], { lines: [{ name: '清潔劑 4L', qty: 1, unit: '桶' }] });
    const again = await db.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    expect([again.status, again.lines[0].name]).toEqual(['SUBMITTED', '清潔劑 4L']);
  });

  it('PO 部分到貨留在 03，補齊後結案；食材產生批號，三簽完成', async () => {
    const lines = await db.prLine.findMany({ where: { prId: id.pr }, orderBy: { name: 'asc' } });
    const prices = Object.fromEntries(lines.map((l) => [l.id, l.itemId ? 22000 : 15000]));
    const po = await p.createPo({ prId: id.pr, actorId: id['主管'], supplierId: id['肉商'], prices });
    const pol = await db.poLine.findMany({ where: { poId: po.id } });
    const meat = pol.find((l) => l.itemId)!, grill = pol.find((l) => !l.itemId)!;

    const r1 = await p.receivePo({ poId: po.id, actorId: id['廚師'], lines: [{ poLineId: meat.id, docQty: 10, receivedQty: 9.95 }, { poLineId: grill.id, docQty: 5, receivedQty: 3 }] });
    expect(r1.short).toBe(1); // 五花在 1% 容許內，烤網少 2 片
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe('PARTIAL');
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: id.item } });
    expect([lot.grams, lot.cost]).toEqual([9950, 220000]); // 依單據 10kg 計價，成本落在實收

    await p.receivePo({ poId: po.id, actorId: id['廚師'], lines: [{ poLineId: grill.id, docQty: 2, receivedQty: 2 }] });
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: po.id } })).status).toBe('RECEIVED');
    expect(await db.purchaseRequest.findUniqueOrThrow({ where: { id: id.pr } }).then((x) => x.status)).toBe('ORDERED');

    await expect(p.signReceipt(r1.receipt.id, id['主管'], 'requester')).rejects.toThrow('申請人');
    await p.signReceipt(r1.receipt.id, id['廚師'], 'requester');
    await expect(p.signReceipt(r1.receipt.id, id['廚師'], 'manager')).rejects.toThrow('據點主管');
    await p.signReceipt(r1.receipt.id, id['主管'], 'manager');
    expect(p.receiptSigned(await db.receipt.findUniqueOrThrow({ where: { id: r1.receipt.id } }))).toBe(3);
    const ev = await db.flowEvent.findMany({ where: { docId: po.id } });
    expect(ev.map((e) => e.step)).toEqual(['03', '04', '04', '04', '04']);
  });
});
