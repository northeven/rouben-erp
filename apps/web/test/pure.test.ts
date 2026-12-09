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

import ExcelJS from 'exceljs';
import { parseItems, parseTemplates } from '../lib/masterdata';
import { buildTemplate, xlsxTable, textTable } from '../lib/sheet';
describe('主檔批次匯入解析', () => {
  it('品項：認得類別中文、略過範例列、檢查數字', () => {
    const t = textTable('品項名稱*,類別*,參考市價 元/kg,保存天數\n例：牛油,副產品,60,14\n牛舌,部位肉,1500,5\n牛舌片,分切品,,\n豬頰,不知道,1,1\n雞腿,食材,abc,');
    const { rows, errors } = parseItems(t);
    expect(rows.map((r) => [r.name, r.kind, r.market, r.shelf])).toEqual([['牛舌', 'PRIMAL', 1500, 5], ['牛舌片', 'CUT', undefined, undefined]]);
    expect(errors).toHaveLength(2);
  });
  it('分切範本：同名多列併成一個範本、預設第一列為主產品、良率超過 100% 報錯', () => {
    const t = textTable('範本名稱\t投入部位肉\t產出品項\t標準良率 %\t主產品\n牛舌切法\t牛舌\t牛舌片\t70%\t\n牛舌切法\t牛舌\t牛舌邊\t20\t\n壞範本\t牛腱\t牛腱心\t80\t是\n壞範本\t牛腱\t牛筋\t30\t是');
    const { rows, errors } = parseTemplates(t);
    expect(rows[0]).toMatchObject({ name: '牛舌切法', input: '牛舌', method: 'market' });
    expect(rows[0].outputs.map((o) => [o.item, o.stdYield, o.isMain])).toEqual([['牛舌片', 0.7, true], ['牛舌邊', 0.2, false]]);
    expect(errors.join()).toContain('只能有一個主產品');
    expect(errors.join()).toContain('超過 100%');
  });
  it('Excel 範本可以填寫後讀回（標題含星號與說明）', async () => {
    const buf = await buildTemplate('測試', ['說明'], [
      { header: '品項名稱', required: true, note: 'x' }, { header: '類別', required: true, note: 'x', list: ['部位肉', '邊角料'], strict: true },
      { header: '參考市價 元/kg', note: 'x' },
    ], [['例：牛油', '邊角料', 60]]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    wb.getWorksheet('填寫')!.addRow(['牛舌', '部位肉', 1500]);
    const out = await wb.xlsx.writeBuffer();
    const t = await xlsxTable(out as ArrayBuffer);
    expect(t[0]).toEqual(['品項名稱*', '類別*', '參考市價 元/kg']);
    const { rows, errors } = parseItems(t);
    expect(errors).toEqual([]);
    expect(rows).toMatchObject([{ name: '牛舌', kind: 'PRIMAL', market: 1500 }]);
  });
});
