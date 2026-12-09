/**
 * 示範資料：一家燒烤餐廳四週的進貨、分切、食譜、菜單與銷售。
 * 執行：npm run db:seed（會清空資料表）
 */
import { db } from '../lib/db';
import { receive, runBreakdown, importSales } from '../lib/services';
import type { PosRow } from '../lib/csv';

const day = (n: number, h = 10) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d; };

async function main() {
  await db.$executeRawUnsafe(
    'TRUNCATE "SaleLine","Sale","StockMove","Lot","BreakdownRun","ReceiptLine","Receipt","Supplier","BreakdownTemplateOutput","BreakdownTemplate","MenuItem","RecipeLine","Recipe","Item" CASCADE',
  );

  const it: Record<string, string> = {};
  const items: [string, 'PRIMAL' | 'CUT' | 'TRIM' | 'BYPRODUCT' | 'INGREDIENT', number, number][] = [
    ['牛腱（澳洲穀飼）', 'PRIMAL', 480, 5], ['豬五花原條', 'PRIMAL', 220, 4], ['美國無骨牛小排', 'PRIMAL', 1150, 7],
    ['牛腱心', 'CUT', 900, 4], ['燒肉五花片', 'CUT', 420, 3], ['牛小排燒肉片', 'CUT', 1800, 4],
    ['牛腱修整邊角料', 'TRIM', 300, 3], ['牛筋膜', 'TRIM', 150, 3], ['五花邊肉', 'TRIM', 180, 3], ['牛小排邊肉', 'TRIM', 500, 3],
    ['豬皮', 'BYPRODUCT', 60, 3], ['牛油', 'BYPRODUCT', 30, 14],
    ['白蘿蔔', 'INGREDIENT', 0, 7], ['青蔥', 'INGREDIENT', 0, 5], ['燒肉醬', 'INGREDIENT', 0, 60], ['生菜', 'INGREDIENT', 0, 4],
    ['白米', 'INGREDIENT', 0, 180], ['醬油', 'INGREDIENT', 0, 180], ['雞蛋', 'INGREDIENT', 0, 14], ['青花菜', 'INGREDIENT', 0, 5], ['滷包', 'INGREDIENT', 0, 90],
  ];
  for (const [name, kind, market, shelf] of items) {
    it[name] = (await db.item.create({ data: { name, kind, marketPerKg: market * 100, shelfDays: shelf } })).id;
  }

  const tpl = async (name: string, input: string, outs: [string, number][]) =>
    (await db.breakdownTemplate.create({
      data: { name, inputItemId: it[input], outputs: { create: outs.map(([o, y], i) => ({ itemId: it[o], stdYield: y, isMain: i === 0, sort: i })) } },
      include: { outputs: true },
    }));
  const tShank = await tpl('牛腱標準分切', '牛腱（澳洲穀飼）', [['牛腱心', 0.65], ['牛腱修整邊角料', 0.17], ['牛筋膜', 0.06]]);
  const tBelly = await tpl('五花燒肉片', '豬五花原條', [['燒肉五花片', 0.7], ['五花邊肉', 0.15], ['豬皮', 0.06]]);
  const tRib = await tpl('牛小排燒肉片', '美國無骨牛小排', [['牛小排燒肉片', 0.78], ['牛小排邊肉', 0.12], ['牛油', 0.06]]);

  const kg = (x: number) => Math.round(x * 1000);
  const meat = (d: Date, shankPrice: number, ribPrice: number, shortRib = 0) =>
    receive({ supplierName: '鼎盛肉品', docNo: `DS${d.getMonth() + 1}${d.getDate()}`, at: d, lines: [
      { itemId: it['牛腱（澳洲穀飼）'], docGrams: kg(10), receivedGrams: kg(10), pricePerKg: shankPrice * 100 },
      { itemId: it['美國無骨牛小排'], docGrams: kg(10), receivedGrams: kg(10 - shortRib), pricePerKg: ribPrice * 100 },
    ] });
  const pork = (d: Date) => receive({ supplierName: '台糖安心豚', at: d, lines: [{ itemId: it['豬五花原條'], docGrams: kg(16), receivedGrams: kg(16), pricePerKg: 22000 }] });
  const veg = (d: Date, onion = 120) => receive({ supplierName: '興農蔬果', at: d, lines: [
    { itemId: it['白蘿蔔'], docGrams: kg(4), receivedGrams: kg(4), pricePerKg: 4000 },
    { itemId: it['青蔥'], docGrams: kg(1.5), receivedGrams: kg(1.5), pricePerKg: onion * 100 },
    { itemId: it['生菜'], docGrams: kg(3), receivedGrams: kg(3), pricePerKg: 15000 },
    { itemId: it['青花菜'], docGrams: kg(3), receivedGrams: kg(3), pricePerKg: 10000 },
  ] });
  const dry = (d: Date) => receive({ supplierName: '大成食品行', at: d, lines: [
    { itemId: it['燒肉醬'], docGrams: kg(10), receivedGrams: kg(10), pricePerKg: 20000 },
    { itemId: it['白米'], docGrams: kg(60), receivedGrams: kg(60), pricePerKg: 5000 },
    { itemId: it['醬油'], docGrams: kg(5), receivedGrams: kg(5), pricePerKg: 12000 },
    { itemId: it['雞蛋'], docGrams: kg(2), receivedGrams: kg(2), pricePerKg: 16000 },
    { itemId: it['滷包'], docGrams: kg(1), receivedGrams: kg(1), pricePerKg: 50000 },
  ] });

  const lotOf = async (itemId: string, at: Date) =>
    (await db.lot.findFirstOrThrow({ where: { itemId, createdAt: at, origin: 'RECEIPT' } }));
  const cut = async (t: typeof tShank, at: Date, grams: number[], operator: string) => {
    const lot = await lotOf(t.inputItemId, at);
    await runBreakdown({
      inputLotId: lot.id, inputGrams: lot.remainingGrams, templateId: t.id, method: 'market', operator, at: new Date(at.getTime() + 3600000),
      outputs: t.outputs.map((o, i) => ({ itemId: o.itemId, grams: grams[i], stdYield: o.stdYield, isMain: o.isMain })),
    });
  };

  // 四週，每週兩次進肉；最近一次牛小排漲價、短少 0.08 kg，牛腱良率偏低
  for (let w = 3; w >= 0; w--) {
    for (const off of [0, 3]) {
      const d = day(-(w * 7) - 6 + off);
      const latest = w === 0 && off === 3;
      await meat(d, latest ? 495 : 480, latest ? 1240 : 1150, latest ? 0.08 : 0);
      await pork(d);
      await veg(d);
      if (off === 0) await dry(d);
      await cut(tShank, d, latest ? [6230, 1880, 610] : [6520, 1700, 600], latest ? '阿明' : '阿德');
      await cut(tBelly, d, [11280, 2380, 960], '阿德');
      await cut(tRib, d, latest ? [7690, 1200, 600] : [7850, 1180, 590], '阿德');
    }
  }

  // 食譜與菜單
  const recipe = async (name: string, lines: [string, number, number][], opts: { price?: number; pos?: string; yieldGrams?: number } = {}) => {
    const r = await db.recipe.create({ data: { name, isDish: !opts.yieldGrams, yieldGrams: opts.yieldGrams ?? 1 } });
    for (const [ref, g, loss] of lines) {
      const sub = await db.recipe.findUnique({ where: { name: ref } });
      await db.recipeLine.create({ data: { recipeId: r.id, itemId: sub ? null : it[ref], subRecipeId: sub?.id ?? null, grams: g, lossRate: loss } });
    }
    if (opts.price) await db.menuItem.create({ data: { name, recipeId: r.id, priceInclTax: opts.price * 100, posCode: opts.pos } });
    return r;
  };
  await recipe('紅燒湯底', [['滷包', 200, 0], ['醬油', 300, 0], ['白蘿蔔', 1500, 0.1]], { yieldGrams: 10000 });
  await recipe('炙燒牛腱心', [['牛腱心', 150, 0.05], ['燒肉醬', 20, 0], ['青蔥', 10, 0.1]], { price: 380, pos: 'BF01' });
  await recipe('紅燒牛肉湯', [['牛腱修整邊角料', 80, 0.05], ['牛筋膜', 30, 0], ['白蘿蔔', 100, 0.1], ['紅燒湯底', 300, 0], ['青蔥', 10, 0.1]], { price: 160, pos: 'SP01' });
  await recipe('燒肉五花拼盤', [['燒肉五花片', 180, 0.03], ['生菜', 30, 0.15], ['燒肉醬', 20, 0]], { price: 280, pos: 'PK01' });
  await recipe('五花肉燥飯', [['五花邊肉', 50, 0.05], ['白米', 200, 0], ['醬油', 15, 0]], { price: 60, pos: 'RC01' });
  await recipe('牛小排燒肉', [['牛小排燒肉片', 150, 0.03], ['燒肉醬', 20, 0], ['青花菜', 40, 0.1]], { price: 620, pos: 'BF02' });
  await recipe('牛小排炒飯', [['牛小排邊肉', 60, 0.05], ['白米', 220, 0], ['雞蛋', 50, 0], ['青蔥', 10, 0.1]], { price: 180, pos: 'RC02' });

  // 銷售：每天晚餐 20 桌左右
  const menu = await db.menuItem.findMany();
  // 每桌平均點幾份
  const weight: Record<string, number> = { BF01: 0.55, SP01: 0.25, PK01: 0.72, RC01: 0.5, BF02: 0.58, RC02: 0.22 };
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rows: PosRow[] = [];
  for (let d = -27; d <= -1; d++) {
    const tables = 16 + Math.round(rnd() * 10) + ([5, 6].includes(day(d).getDay()) ? 10 : 0);
    for (let t = 0; t < tables; t++) {
      const at = day(d, 17 + Math.floor(rnd() * 5));
      const ref = `P${at.toISOString().slice(2, 10).replace(/-/g, '')}-${String(t).padStart(3, '0')}`;
      const channel = rnd() < 0.15 ? 'QR_ORDER' : rnd() < 0.1 ? 'DELIVERY' : 'DINE_IN';
      for (const m of menu) {
        const q = Math.floor(rnd() + weight[m.posCode!]);
        if (q > 0) rows.push({ ref, at, code: m.posCode!, qty: q, amount: (q * m.priceInclTax) / 100, channel });
      }
    }
  }
  const r = await importSales(rows);
  console.log('seed done', r);
}

main().finally(() => db.$disconnect());
