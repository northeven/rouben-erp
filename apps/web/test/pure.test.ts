import { describe, expect, it } from 'vitest';
import { planFifo } from '../lib/fifo';
import { explode, costOf, type RRecipe } from '../lib/recipes';
import { parsePosCsv } from '../lib/csv';

describe('先進先出扣料', () => {
  it('跨批扣料，成本按比例，取光時拿走全部剩餘成本', () => {
    const r = planFifo([{ id: 'a', remainingGrams: 100, remainingCost: 1001 }, { id: 'b', remainingGrams: 300, remainingCost: 3000 }], 250);
    expect(r.takes).toEqual([{ lotId: 'a', grams: 100, cost: 1001 }, { lotId: 'b', grams: 150, cost: 1500 }]);
    expect(r.shortGrams).toBe(0);
  });
  it('庫存不足時回報短少', () => {
    expect(planFifo([{ id: 'a', remainingGrams: 100, remainingCost: 10 }], 180).shortGrams).toBe(80);
  });
});

describe('食譜展開', () => {
  const recipes = new Map<string, RRecipe>([
    ['base', { id: 'base', name: '湯底', yieldGrams: 1000, lines: [{ itemId: 'bone', subRecipeId: null, grams: 500, lossRate: 0 }] }],
    ['soup', { id: 'soup', name: '湯', yieldGrams: 1, lines: [
      { itemId: 'trim', subRecipeId: null, grams: 95, lossRate: 0.05 },
      { itemId: null, subRecipeId: 'base', grams: 300, lossRate: 0 },
    ] }],
  ]);
  it('含損耗與子食譜，並乘上份數', () => {
    const n = explode('soup', recipes, 2);
    expect(n.get('trim')).toBeCloseTo(200);
    expect(n.get('bone')).toBeCloseTo(300);
    expect(costOf(n, new Map([['trim', 22600], ['bone', 3000]])).cost).toBeCloseTo(4520 + 900);
  });
  it('回報缺成本品項與循環', () => {
    expect(costOf(explode('soup', recipes), new Map()).missing).toEqual(['trim', 'bone']);
    const loop = new Map<string, RRecipe>([['x', { id: 'x', name: 'x', yieldGrams: 1, lines: [{ itemId: null, subRecipeId: 'x', grams: 1, lossRate: 0 }] }]]);
    expect(() => explode('x', loop)).toThrow(/循環/);
  });
});

describe('POS CSV', () => {
  it('解析中文標題、引號、Tab', () => {
    const { rows, errors } = parsePosCsv('﻿單號,時間,品項代碼,數量,金額\nA1,2026/12/08 18:30,BF01,2,"1,520"\nA1,2026-12-08 18:30,SP01,1,160');
    expect(errors).toEqual([]);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ ref: 'A1', code: 'BF01', qty: 2, amount: 1520 });
    expect(parsePosCsv('order\tcode\tqty\tamount\nX\tPK01\t1\t280').rows[0].code).toBe('PK01');
  });
  it('缺欄位與壞列', () => {
    expect(parsePosCsv('單號,數量\nA,1').errors[0]).toMatch(/缺少欄位/);
    expect(parsePosCsv('單號,品項代碼,數量,金額\nA,BF01,abc,1').errors).toHaveLength(1);
  });
});

import { parseCatalog } from '../lib/catalog';
describe('會計科目匯入解析', () => {
  it('支援 Tab 貼上、人員頓號分隔、可請購欄', () => {
    const { rows, errors } = parseCatalog('會計科目\t採購品\t單位\t供應商\t單價\t可請購人員\t可請購\n修繕費\t燈泡\t個\t尚豪\t80\tCY、阿佑\t是\n薪資費用\t\t\t\t\t\t否');
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ account: '修繕費', name: '燈泡', price: 8000, users: ['CY', '阿佑'], purchasable: true });
    expect(rows[1]).toMatchObject({ account: '薪資費用', name: '', purchasable: false });
  });
});
