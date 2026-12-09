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
    await db.$executeRawUnsafe('TRUNCATE "SaleLine","Sale","StockMove","Lot","BreakdownRun","ReceiptLine","Receipt","Supplier","BreakdownTemplateOutput","BreakdownTemplate","MenuItem","RecipeLine","Recipe","Item" CASCADE');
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
