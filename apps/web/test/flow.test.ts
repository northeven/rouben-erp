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
    await db.$executeRawUnsafe('TRUNCATE "SaleLine","Sale","StockMove","Lot","BreakdownRun","ReceiptLine","Receipt","FlowEvent","PoLine","PurchaseOrder","PrLine","PurchaseRequest","ProductRequest","ProductSupplier","Product","Account","Interaction","Contact","BreakdownTemplateOutput","BreakdownTemplate","MenuItem","RecipeLine","Recipe","Item" CASCADE');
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
    await mk('老闆', { roles: ['EMPLOYEE'], duties: [] });
    await mk('肉商', { roles: ['SUPPLIER'], isOrg: true });
    await mk('五金行', { roles: ['SUPPLIER'], isOrg: true });
    id.food = (await db.account.create({ data: { name: '測試食材進貨', users: { connect: [{ id: id['廚師'] }] } } })).id;
    id.fix = (await db.account.create({ data: { name: '測試修繕費', users: { connect: [{ id: id['老闆'] }] } } })).id;
    id.item = (await db.item.create({ data: { name: '測試五花', kind: 'PRIMAL', marketPerKg: 22000 } })).id;
    id.pork = (await db.product.create({ data: { accountId: id.food, name: '測試五花', unit: 'kg', itemId: id.item, suppliers: { create: [{ supplierId: id['肉商'], price: 22000, preferred: true }] } } })).id;
    id.bulb = (await db.product.create({ data: { accountId: id.fix, name: '燈泡', unit: '個', suppliers: { create: [{ supplierId: id['五金行'], price: 8000 }] } } })).id;
  });

  it('會計科目就是權限：只能請自己科目的商品，清單只列自己的科目', async () => {
    await expect(p.createPr({ requesterId: id['廚師'], neededBy: new Date(), lines: [{ productId: id.bulb, qty: 1 }] })).rejects.toThrow('不在你的請購科目內');
    expect((await p.allowedAccounts(db, id['廚師'])).map((a) => a.name)).toEqual(['測試食材進貨']);
    expect((await p.allowedAccounts(db, id['主管'])).length).toBe(2); // 據點主管看全部
    await expect(p.createPr({ requesterId: id['廚師'], neededBy: new Date(), lines: [{ name: '烤網', qty: 5, accountId: id.fix }] })).rejects.toThrow('不在你的請購科目內');
  });

  it('核准前不能開 PO；只有據點主管能核准；臨時品項可在核准時加入清單', async () => {
    const pr = await p.createPr({ requesterId: id['廚師'], dept: '淡水', neededBy: new Date(), lines: [{ productId: id.pork, qty: 10 }, { name: '烤網', qty: 5, unit: '片', accountId: id.food }] });
    id.pr = pr.id;
    const lines = await db.prLine.findMany({ where: { prId: pr.id } });
    expect(lines.find((l) => l.productId)?.supplierId).toBe(id['肉商']); // 帶出主要供應商
    await expect(p.createPos({ prId: pr.id, actorId: id['主管'], lines: [] })).rejects.toThrow('核准後');
    await expect(p.approvePr(pr.id, id['廚師'])).rejects.toThrow('據點主管');
    const temp = lines.find((l) => !l.productId)!;
    await p.approvePr(pr.id, id['主管'], new Date(), [temp.id]);
    const added = await db.product.findUniqueOrThrow({ where: { accountId_name: { accountId: id.food, name: '烤網' } } });
    expect(added.unit).toBe('片');
  });

  it('退回要寫原因，補正後可重送', async () => {
    const pr = await p.createPr({ requesterId: id['老闆'], neededBy: new Date(), lines: [{ productId: id.bulb, qty: 1 }] });
    await expect(p.rejectPr(pr.id, id['主管'], ' ')).rejects.toThrow('原因');
    await p.rejectPr(pr.id, id['主管'], '請補數量');
    await p.resubmitPr(pr.id, id['老闆'], { lines: [{ productId: id.bulb, qty: 6 }] });
    const again = await db.purchaseRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    expect([again.status, again.lines[0].qty]).toEqual(['SUBMITTED', 6]);
  });

  it('開 PO 依供應商自動拆單，並更新報價', async () => {
    const lines = await db.prLine.findMany({ where: { prId: id.pr } });
    const meat = lines.find((l) => l.itemId)!, grill = lines.find((l) => !l.itemId)!;
    const pos = await p.createPos({ prId: id.pr, actorId: id['主管'], lines: [
      { prLineId: meat.id, supplierId: id['肉商'], unitPrice: 22500 }, { prLineId: grill.id, supplierId: id['五金行'], unitPrice: 15000 },
    ] });
    expect(pos.length).toBe(2);
    expect((await db.productSupplier.findUniqueOrThrow({ where: { productId_supplierId: { productId: id.pork, supplierId: id['肉商'] } } })).price).toBe(22500);
    id.poMeat = pos.find((x) => x.supplierId === id['肉商'])!.id;
    expect((await db.purchaseRequest.findUniqueOrThrow({ where: { id: id.pr } })).status).toBe('ORDERED');
  });

  it('PO 部分到貨留在 03，補齊後結案；食材產生批號，三簽完成', async () => {
    const pol = await db.poLine.findMany({ where: { poId: id.poMeat } });
    const r1 = await p.receivePo({ poId: id.poMeat, actorId: id['廚師'], lines: [{ poLineId: pol[0].id, docQty: 6, receivedQty: 6 }] });
    expect(r1.short).toBe(1);
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: id.poMeat } })).status).toBe('PARTIAL');
    const lot = await db.lot.findFirstOrThrow({ where: { itemId: id.item } });
    expect([lot.grams, lot.cost]).toEqual([6000, 135000]);
    await p.receivePo({ poId: id.poMeat, actorId: id['廚師'], lines: [{ poLineId: pol[0].id, docQty: 4, receivedQty: 3.98 }] });
    expect((await db.purchaseOrder.findUniqueOrThrow({ where: { id: id.poMeat } })).status).toBe('RECEIVED');

    await expect(p.signReceipt(r1.receipt.id, id['主管'], 'requester')).rejects.toThrow('申請人');
    await p.signReceipt(r1.receipt.id, id['廚師'], 'requester');
    await expect(p.signReceipt(r1.receipt.id, id['廚師'], 'manager')).rejects.toThrow('據點主管');
    await p.signReceipt(r1.receipt.id, id['主管'], 'manager');
    expect(p.receiptSigned(await db.receipt.findUniqueOrThrow({ where: { id: r1.receipt.id } }))).toBe(3);
  });

  it('新增可請購商品：只能申請自己的科目，主管核准後出現在清單', async () => {
    await expect(p.requestProduct({ requesterId: id['廚師'], accountId: id.fix, name: '梯子' })).rejects.toThrow('自己請購科目');
    await expect(p.requestProduct({ requesterId: id['廚師'], accountId: id.food, name: '測試五花' })).rejects.toThrow('已經在清單上');
    const r = await p.requestProduct({ requesterId: id['廚師'], accountId: id.food, name: '和牛', supplierName: '新肉商', price: 300000, itemId: null });
    await expect(p.reviewProductRequest(r.id, id['廚師'], true)).rejects.toThrow('據點主管');
    await p.reviewProductRequest(r.id, id['主管'], true);
    const prod = await db.product.findUniqueOrThrow({ where: { accountId_name: { accountId: id.food, name: '和牛' } }, include: { suppliers: { include: { supplier: true } } } });
    expect([prod.suppliers[0].supplier.name, prod.suppliers[0].price, prod.suppliers[0].preferred]).toEqual(['新肉商', 300000, true]);
  });

  it('分切範本批次匯入：自動建立新產出、同名範本整個取代、投入不是部位肉會擋下', async () => {
    const m = await import('../lib/masterdata');
    const { textTable } = await import('../lib/sheet');
    const parse = (t: string) => { const r = m.parseTemplates(textTable(t)); expect(r.errors).toEqual([]); return r.rows; };
    const head = '範本名稱,投入部位肉,產出品項,標準良率 %,主產品,產出類別,參考市價 元/kg,分攤方式\n';
    let r = await m.importTemplates(parse(head + '牛腱匯入,牛腱,牛腱心,60,是,,950,\n牛腱匯入,牛腱,牛腱碎肉,25,,邊角料,280,依重量平均'));
    expect(r).toEqual({ created: 1, updated: 0, newItems: 1 });
    const minced = await db.item.findUniqueOrThrow({ where: { name: '牛腱碎肉' } });
    expect([minced.kind, minced.marketPerKg]).toEqual(['TRIM', 28000]);
    expect((await db.item.findUniqueOrThrow({ where: { name: '牛腱心' } })).marketPerKg).toBe(95000);
    r = await m.importTemplates(parse(head + '牛腱匯入,牛腱,牛腱心,65,是,,,'));
    expect(r).toEqual({ created: 0, updated: 1, newItems: 0 });
    const t = await db.breakdownTemplate.findUniqueOrThrow({ where: { name: '牛腱匯入' }, include: { outputs: true } });
    expect([t.method, t.outputs.length, t.outputs[0].stdYield, t.outputs[0].isMain]).toEqual(['market', 1, 0.65, true]);
    await expect(m.importTemplates(parse(head + '錯的,牛腱心,牛腱碎肉,50,,,,'))).rejects.toThrow('不是部位肉');
  });
});
