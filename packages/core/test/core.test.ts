import { describe, expect, it } from 'vitest';
import {
  allocateJointCost, splitByWeights, costLots, costRecipe, margin,
  requiredInputs, orderQuantity, forecastPortions, transferPrice, profitSplit, type Recipe,
} from '../src';

// 規劃書第四節的牛腱範例：10 kg × 480 元 = 4,800 元
const shank = [
  { key: '牛腱心', grams: 6390, marketPerKg: 90000, main: true },
  { key: '修整邊角料', grams: 1800, marketPerKg: 30000 },
  { key: '筋膜', grams: 600, marketPerKg: 15000 },
];
const sum = (xs: { cost: number }[]) => xs.reduce((a, x) => a + x.cost, 0);

describe('聯產品成本分攤', () => {
  it('依相對市價：牛腱心約 677 元/kg，邊角料約 226 元/kg，總額剛好 4,800 元', () => {
    const r = allocateJointCost(480000, shank, 'market');
    expect(sum(r)).toBe(480000);
    expect(Math.round(r[0].costPerKg / 100)).toBe(677);
    expect(Math.round(r[1].costPerKg / 100)).toBe(226);
    expect(Math.round(r[2].costPerKg / 100)).toBe(113);
  });

  it('依重量平均：每公斤同價約 546 元', () => {
    const r = allocateJointCost(480000, shank, 'weight');
    expect(sum(r)).toBe(480000);
    r.forEach((o) => expect(Math.round(o.costPerKg / 100)).toBe(546));
  });

  it('副產品固定價：邊角料照市價，其餘全歸牛腱心', () => {
    const r = allocateJointCost(480000, shank, 'byproduct-fixed');
    expect(r[1].cost).toBe(54000);
    expect(r[2].cost).toBe(9000);
    expect(r[0].cost).toBe(417000);
  });

  it('副產品零成本', () => {
    const r = allocateJointCost(480000, shank, 'byproduct-zero');
    expect(r[0].cost).toBe(480000);
    expect(r[1].cost + r[2].cost).toBe(0);
  });

  it('最大餘數法不會多一分或少一分', () => {
    for (const total of [1, 99, 100, 12345, 999999]) {
      expect(splitByWeights(total, [1, 1, 1]).reduce((a, b) => a + b, 0)).toBe(total);
      expect(splitByWeights(total, [7, 13, 0, 29]).reduce((a, b) => a + b, 0)).toBe(total);
    }
  });

  it('拒絕不合理輸入', () => {
    expect(() => allocateJointCost(100, [{ key: 'a', grams: 1.5, marketPerKg: 1 }])).toThrow();
    expect(() => allocateJointCost(100, shank.map((o) => ({ ...o, main: false })), 'byproduct-fixed')).toThrow();
  });
});

describe('多層拆解批號鏈（一條龍：電宰 → 部位 → 分切）', () => {
  const sources = [{ id: 'C001', itemId: '後四分體', grams: 80000, cost: 1600000 }]; // 80 kg，飼養＋電宰成本 16,000 元
  const runs = [
    {
      id: 'R-primal', inputs: [{ lotId: 'C001', grams: 80000 }], processingCost: 40000,
      outputs: [
        { lotId: 'P-shank', itemId: '牛腱', grams: 10000, marketPerKg: 48000, main: true },
        { lotId: 'P-rump', itemId: '臀肉', grams: 30000, marketPerKg: 42000, main: true },
        { lotId: 'P-trim', itemId: '碎肉', grams: 12000, marketPerKg: 18000 },
        { lotId: 'P-bone', itemId: '牛骨', grams: 18000, marketPerKg: 3000 },
      ],
    },
    {
      // 只拿一半的牛腱去分切，另一半留著
      id: 'R-shank', inputs: [{ lotId: 'P-shank', grams: 5000 }],
      outputs: [
        { lotId: 'S-heart', itemId: '牛腱心', grams: 3200, marketPerKg: 90000, main: true },
        { lotId: 'S-trim', itemId: '修整邊角料', grams: 900, marketPerKg: 30000 },
      ],
    },
  ];

  it('成本守恆：最終批號與剩餘庫存的成本加總等於源頭成本＋加工成本', () => {
    const { lots, remaining, reports } = costLots(sources, runs);
    // 剩餘成本 = 每批剩餘重量比例的成本（只看沒被完全消耗的）
    const primal = lots.get('P-primal');
    expect(primal).toBeUndefined();
    const shankLot = lots.get('P-shank')!;
    const heart = lots.get('S-heart')!;
    const trim = lots.get('S-trim')!;
    // 牛腱一半被拿去切：產出成本 = 牛腱批號成本的一半
    expect(heart.cost + trim.cost).toBe(Math.round(shankLot.cost / 2));
    expect(remaining.get('P-shank')).toBe(5000);
    // 第一段拆解總額 = 16,000 + 400 元加工
    const first = ['P-shank', 'P-rump', 'P-trim', 'P-bone'].reduce((a, id) => a + lots.get(id)!.cost, 0);
    expect(first).toBe(1640000);
    expect(reports[0].lossGrams).toBe(10000);
    expect(reports[1].yields[0].ratio).toBeCloseTo(0.64);
  });

  it('食安溯源：牛腱心追得回電宰批號', () => {
    const { trace } = costLots(sources, runs);
    expect(trace('S-heart')).toEqual(['S-heart', 'P-shank', 'C001']);
  });

  it('同一批號分兩次消耗，成本剛好用完', () => {
    const { lots } = costLots(
      [{ id: 'L', itemId: 'x', grams: 3000, cost: 100001 }],
      [
        { id: 'a', inputs: [{ lotId: 'L', grams: 1000 }], outputs: [{ lotId: 'A', itemId: 'y', grams: 1000, marketPerKg: 1 }] },
        { id: 'b', inputs: [{ lotId: 'L', grams: 2000 }], outputs: [{ lotId: 'B', itemId: 'y', grams: 2000, marketPerKg: 1 }] },
      ],
    );
    expect(lots.get('A')!.cost + lots.get('B')!.cost).toBe(100001);
  });

  it('拆解單順序可任意，會自動依相依關係排序；重量不足會報錯', () => {
    expect(() => costLots(sources, [...runs].reverse())).not.toThrow();
    expect(() =>
      costLots(sources, [{ ...runs[0], inputs: [{ lotId: 'C001', grams: 90000 }] }]),
    ).toThrow(/不足/);
  });
});

describe('動態食譜成本', () => {
  const costs = new Map([
    ['修整邊角料', 22600], ['筋膜', 11300], ['白蘿蔔', 4000], ['青蔥', 12000], ['滷包', 50000], ['水', 0],
  ]);
  const recipes = new Map<string, Recipe>([
    ['湯底', { id: '湯底', name: '紅燒湯底', yieldGrams: 10000, lines: [{ ref: '滷包', grams: 200 }, { ref: '水', grams: 9800 }] }],
    ['紅燒牛肉湯', {
      id: '紅燒牛肉湯', name: '紅燒牛肉湯', yieldGrams: 1, lines: [
        { ref: '修整邊角料', grams: 80, loss: 0.05 }, { ref: '筋膜', grams: 30 },
        { ref: '白蘿蔔', grams: 100, loss: 0.1 }, { ref: '湯底', grams: 300 }, { ref: '青蔥', grams: 10, loss: 0.1 },
      ],
    }],
  ]);

  it('子食譜成本正確帶入，邊角料用的是拆解後成本', () => {
    const d = costRecipe('紅燒牛肉湯', recipes, costs);
    // 邊角料 80g÷0.95×226=19.03、筋膜 3.39、蘿蔔 4.44、湯底 3、蔥 1.33
    // 湯底 每 kg = 200g×500元/kg / 10kg = 10 元/kg → 300g = 3 元
    expect(d.lines.find((l) => l.ref === '湯底')!.cost).toBeCloseTo(300, 5);
    expect(d.cost / 100).toBeCloseTo(19.03 + 3.39 + 4.44 + 3 + 1.33, 1);
    const m = margin(16000, d.cost);
    expect(m.gpRate).toBeCloseTo(0.795, 3); // 160 元含稅 → 未稅 152.38，成本 31.20
  });

  it('偵測循環引用與缺成本', () => {
    const bad = new Map<string, Recipe>([
      ['a', { id: 'a', name: 'a', yieldGrams: 1, lines: [{ ref: 'b', grams: 1 }] }],
      ['b', { id: 'b', name: 'b', yieldGrams: 1, lines: [{ ref: 'a', grams: 1 }] }],
    ]);
    expect(() => costRecipe('a', bad, costs)).toThrow(/循環/);
    expect(() => costRecipe('紅燒牛肉湯', recipes, new Map())).toThrow(/找不到/);
  });
});

describe('反推叫貨', () => {
  const edges = [
    { from: '後四分體', to: '牛腱', ratio: 0.125 },
    { from: '牛腱', to: '牛腱心', ratio: 0.65 },
  ];
  it('多層良率倒推到可採購的原料', () => {
    const p = requiredInputs('牛腱心', 6500, edges, new Set(['牛腱']));
    expect(p.at(-1)).toEqual({ item: '牛腱', grams: 10000 });
    const p2 = requiredInputs('牛腱心', 6500, edges, new Set(['後四分體']));
    expect(p2.at(-1)).toEqual({ item: '後四分體', grams: 80000 });
  });
  it('扣庫存並依箱進位', () => {
    expect(orderQuantity(8500, 3200, 5000)).toBe(10000);
    expect(orderQuantity(3000, 3200, 5000)).toBe(0);
  });
  it('簡單預估', () => {
    expect(forecastPortions([38, 41, 44, 40], { trend: 1.04, reservationsUplift: 1 })).toBe(43);
  });
});

describe('關係企業轉撥', () => {
  it('成本加成與利潤拆分', () => {
    const tp = transferPrice(52000, 70000, { kind: 'cost-plus', markup: 0.15 });
    expect(tp).toBe(59800);
    expect(profitSplit({ trueCost: 52000, transferCost: 59800, netRevenue: 90000 })).toEqual({
      upstream: 7800, downstream: 30200, group: 38000,
    });
  });
});
