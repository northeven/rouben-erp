import { allocateJointCost, type AllocationMethod } from '@rouben/core';
import type { Prisma } from '@prisma/client';
import { db } from './db';
import { planFifo, takeFromLot } from './fifo';
import { explode, costOf, type RRecipe } from './recipes';
import { lotCode, perKg } from './units';
import type { PosRow } from './csv';

export type Tx = Prisma.TransactionClient;

export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

export async function nextLotCode(tx: Tx, prefix: string, at: Date) {
  const base = lotCode(prefix, at, 0).slice(0, -3);
  const n = await tx.lot.count({ where: { code: { startsWith: base } } });
  return `${base}${String(n + 1).padStart(3, '0')}`;
}

// ── 驗收入庫 ────────────────────────────────────────────
export interface ReceiveLineInput { itemId: string; docGrams: number; receivedGrams: number; pricePerKg: number; poLineId?: string }
export interface ReceiveInput {
  supplierName?: string;
  supplierId?: string;
  docNo?: string;
  at?: Date;
  lines: ReceiveLineInput[];
  poId?: string;
  receivedById?: string;
  requesterId?: string;
  note?: string;
}

/** 找到或建立供應商（聯繫人，公司，身份含供應商） */
export async function supplierByName(tx: Tx, name: string) {
  const n = name.trim();
  const found = await tx.contact.findFirst({ where: { name: n, isOrg: true } });
  if (found) {
    if (!found.roles.includes('SUPPLIER')) await tx.contact.update({ where: { id: found.id }, data: { roles: { push: 'SUPPLIER' } } });
    return found;
  }
  return tx.contact.create({ data: { name: n, isOrg: true, roles: ['SUPPLIER'] } });
}

/** 在交易中寫入驗收單與批號（PO 收貨與臨時進貨共用） */
export async function writeReceipt(tx: Tx, input: ReceiveInput) {
  for (const l of input.lines) {
    if (!(l.receivedGrams > 0) || !(l.pricePerKg >= 0) || !(l.docGrams >= 0)) throw new Error('重量與單價必須是正數');
  }
  const at = input.at ?? new Date();
  const supplierId = input.supplierId ?? (await supplierByName(tx, input.supplierName ?? '')).id;
  const receipt = await tx.receipt.create({
    data: {
      supplierId, docNo: input.docNo || null, at, poId: input.poId ?? null, receivedById: input.receivedById ?? null,
      requesterId: input.requesterId ?? null, note: input.note ?? null,
    },
  });
  for (const l of input.lines) {
    const item = await tx.item.findUniqueOrThrow({ where: { id: l.itemId } });
    const line = await tx.receiptLine.create({ data: { receiptId: receipt.id, ...l } });
    // 依單據重量計價（廠商開多少收多少錢），成本落在實收重量上：短少的重量會自然推高每公斤成本
    const cost = Math.round((l.pricePerKg * l.docGrams) / 1000);
    const lot = await tx.lot.create({
      data: {
        code: await nextLotCode(tx, 'R', at), itemId: item.id, origin: 'RECEIPT',
        grams: l.receivedGrams, remainingGrams: l.receivedGrams, cost, remainingCost: cost,
        expiresAt: item.shelfDays ? addDays(at, item.shelfDays) : null, receiptLineId: line.id, createdAt: at,
      },
    });
    await tx.stockMove.create({ data: { lotId: lot.id, kind: 'RECEIVE', grams: l.receivedGrams, cost, refId: receipt.id, at } });
  }
  return receipt;
}

export async function receive(input: ReceiveInput) {
  if (!input.lines.length) throw new Error('至少要有一筆品項');
  if (!input.supplierId && !input.supplierName?.trim()) throw new Error('請填供應商');
  return db.$transaction((tx) => writeReceipt(tx, input));
}

// ── 分切拆解 ────────────────────────────────────────────
export interface BreakdownInput {
  inputLotId: string;
  inputGrams: number;
  outputs: { itemId: string; grams: number; stdYield?: number; isMain?: boolean }[];
  method: AllocationMethod;
  templateId?: string;
  operator?: string;
  at?: Date;
}

export async function runBreakdown(input: BreakdownInput) {
  const at = input.at ?? new Date();
  const outs = input.outputs.filter((o) => o.grams > 0);
  if (!outs.length) throw new Error('至少要有一個產出重量');
  const outGrams = outs.reduce((a, o) => a + o.grams, 0);
  if (outGrams > input.inputGrams) throw new Error(`產出合計 ${outGrams}g 大於投入 ${input.inputGrams}g`);

  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUniqueOrThrow({ where: { id: input.inputLotId } });
    const take = takeFromLot({ id: lot.code, remainingGrams: lot.remainingGrams, remainingCost: lot.remainingCost }, input.inputGrams);
    const items = await tx.item.findMany({ where: { id: { in: outs.map((o) => o.itemId) } } });
    const byId = new Map(items.map((i) => [i.id, i]));
    const allocated = allocateJointCost(
      take.cost,
      outs.map((o) => ({ key: o.itemId, grams: o.grams, marketPerKg: byId.get(o.itemId)!.marketPerKg, main: o.isMain })),
      input.method,
    );

    await tx.lot.update({
      where: { id: lot.id },
      data: { remainingGrams: { decrement: input.inputGrams }, remainingCost: { decrement: take.cost } },
    });
    const run = await tx.breakdownRun.create({
      data: {
        templateId: input.templateId ?? null, inputLotId: lot.id, inputGrams: input.inputGrams, inputCost: take.cost,
        method: input.method, operator: input.operator || null, at,
        yields: outs.map((o) => ({ itemId: o.itemId, grams: o.grams, stdYield: o.stdYield ?? null, isMain: !!o.isMain })),
      },
    });
    await tx.stockMove.create({ data: { lotId: lot.id, kind: 'BREAKDOWN_CONSUME', grams: -input.inputGrams, cost: -take.cost, refId: run.id, at } });

    for (const [i, o] of outs.entries()) {
      const item = byId.get(o.itemId)!;
      const cost = allocated[i].cost;
      const out = await tx.lot.create({
        data: {
          code: await nextLotCode(tx, 'B', at), itemId: o.itemId, origin: 'BREAKDOWN', grams: o.grams,
          remainingGrams: o.grams, cost, remainingCost: cost, breakdownRunId: run.id, createdAt: at,
          expiresAt: item.shelfDays ? addDays(at, item.shelfDays) : lot.expiresAt,
        },
      });
      await tx.stockMove.create({ data: { lotId: out.id, kind: 'BREAKDOWN_PRODUCE', grams: o.grams, cost, refId: run.id, at } });
    }
    return run;
  });
}

// ── 成本（動態）────────────────────────────────────────
/** 每個品項的「目前每公斤成本」：最新一批的成本。這就是動態 BOM 的來源。 */
export async function currentCostPerKg(client: Tx | typeof db = db) {
  const lots = await client.lot.findMany({ orderBy: { createdAt: 'desc' }, select: { itemId: true, cost: true, grams: true } });
  const m = new Map<string, number>();
  for (const l of lots) if (!m.has(l.itemId) && l.grams > 0) m.set(l.itemId, perKg(l.cost, l.grams));
  return m;
}

export async function loadRecipes(client: Tx | typeof db = db) {
  const rs = await client.recipe.findMany({ include: { lines: true } });
  return new Map<string, RRecipe>(rs.map((r) => [r.id, r]));
}

export async function dishCosts() {
  const [recipes, cpk, items] = await Promise.all([loadRecipes(), currentCostPerKg(), db.item.findMany()]);
  const names = new Map(items.map((i) => [i.id, i.name]));
  const out = new Map<string, { cost: number; missing: string[] }>();
  for (const r of recipes.values()) {
    try {
      const { cost, missing } = costOf(explode(r.id, recipes), cpk);
      out.set(r.id, { cost, missing: missing.map((id) => names.get(id) ?? id) });
    } catch (e) {
      out.set(r.id, { cost: NaN, missing: [(e as Error).message] });
    }
  }
  return out;
}

export function margin(priceInclTax: number, cost: number) {
  const net = priceInclTax / 1.05;
  return { net, gp: net - cost, gpRate: (net - cost) / net, foodCost: cost / net };
}

// ── 銷售匯入與扣料 ─────────────────────────────────────
export async function importSales(rows: PosRow[]) {
  const menu = await db.menuItem.findMany();
  const byCode = new Map<string, (typeof menu)[number]>();
  for (const m of menu) { byCode.set(m.name, m); if (m.posCode) byCode.set(m.posCode, m); }
  const unknown = [...new Set(rows.filter((r) => !byCode.has(r.code)).map((r) => r.code))];

  const groups = new Map<string, PosRow[]>();
  for (const r of rows) if (byCode.has(r.code)) groups.set(r.ref, [...(groups.get(r.ref) ?? []), r]);

  let imported = 0, skipped = 0, short = 0;
  for (const [ref, lines] of groups) {
    const exists = await db.sale.findUnique({ where: { posRef: ref } });
    if (exists) { skipped++; continue; }
    await db.$transaction(async (tx) => {
      const recipes = await loadRecipes(tx);
      const sale = await tx.sale.create({ data: { posRef: ref, at: lines[0].at, channel: lines[0].channel } });
      for (const l of lines) {
        const mi = byCode.get(l.code)!;
        const needs = explode(mi.recipeId, recipes, l.qty);
        let cost = 0, shortGrams = 0;
        for (const [itemId, gRaw] of needs) {
          const g = Math.round(gRaw);
          const lots = await tx.lot.findMany({
            where: { itemId, remainingGrams: { gt: 0 } }, orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }],
          });
          const plan = planFifo(lots, g);
          for (const t of plan.takes) {
            await tx.lot.update({ where: { id: t.lotId }, data: { remainingGrams: { decrement: t.grams }, remainingCost: { decrement: t.cost } } });
            await tx.stockMove.create({ data: { lotId: t.lotId, kind: 'SALE', grams: -t.grams, cost: -t.cost, refId: sale.id, at: l.at } });
            cost += t.cost;
          }
          shortGrams += plan.shortGrams;
        }
        if (shortGrams) short++;
        await tx.saleLine.create({
          data: { saleId: sale.id, menuItemId: mi.id, qty: l.qty, amount: Math.round(l.amount * 100), cost, shortGrams },
        });
      }
    });
    imported++;
  }
  return { imported, skipped, unknown, shortLines: short };
}

// ── 異常警示 ────────────────────────────────────────────
export interface Alert { kind: string; title: string; body: string; href?: string }

export async function computeAlerts(now = new Date()): Promise<Alert[]> {
  const alerts: Alert[] = [];
  const items = await db.item.findMany();
  const name = new Map(items.map((i) => [i.id, i.name]));

  // 良率低於標準（近 14 天拆解單）
  const runs = await db.breakdownRun.findMany({
    where: { at: { gte: addDays(now, -14) } }, include: { inputLot: { include: { item: true } } }, orderBy: { at: 'desc' },
  });
  for (const r of runs) {
    for (const y of r.yields as { itemId: string; grams: number; stdYield: number | null }[]) {
      if (y.stdYield == null) continue;
      const ratio = y.grams / r.inputGrams;
      if (ratio < y.stdYield - 0.01) {
        alerts.push({
          kind: '良率偏低', href: '/breakdown',
          title: `${r.inputLot.item.name} → ${name.get(y.itemId)} 良率 ${(ratio * 100).toFixed(1)}%`,
          body: `標準 ${(y.stdYield * 100).toFixed(1)}%，這批少了約 ${((y.stdYield - ratio) * r.inputGrams / 1000).toFixed(2)} kg。${r.operator ? `分切：${r.operator}。` : ''}`,
        });
      }
    }
  }

  // 進價上漲 > 5%（同品項最近兩次進貨）
  const lines = await db.receiptLine.findMany({ include: { receipt: { include: { supplier: true } } }, orderBy: { receipt: { at: 'desc' } } });
  const lastTwo = new Map<string, (typeof lines)[number][]>();
  for (const l of lines) {
    const xs = lastTwo.get(l.itemId) ?? [];
    if (xs.length < 2) lastTwo.set(l.itemId, [...xs, l]);
  }
  for (const [itemId, [latest, prev]] of lastTwo) {
    if (!prev || prev.pricePerKg <= 0) continue;
    const ch = latest.pricePerKg / prev.pricePerKg - 1;
    if (ch > 0.05) {
      alerts.push({
        kind: '進價上漲', href: '/receive',
        title: `${name.get(itemId)} 進價上漲 ${(ch * 100).toFixed(1)}%`,
        body: `${latest.receipt.supplier.name}：${(prev.pricePerKg / 100).toFixed(0)} → ${(latest.pricePerKg / 100).toFixed(0)} 元/kg。`,
      });
    }
  }

  // 驗收短少
  for (const l of lines.slice(0, 50)) {
    if (l.receivedGrams < l.docGrams * 0.99) {
      alerts.push({
        kind: '驗收短少', href: '/receive',
        title: `${name.get(l.itemId)} 實收少 ${((l.docGrams - l.receivedGrams) / 1000).toFixed(2)} kg`,
        body: `${l.receipt.supplier.name} 單據 ${(l.docGrams / 1000).toFixed(2)} kg，實收 ${(l.receivedGrams / 1000).toFixed(2)} kg。`,
      });
    }
  }

  // 菜色食材成本率 > 35%
  const [menu, costs] = await Promise.all([db.menuItem.findMany({ where: { active: true } }), dishCosts()]);
  for (const m of menu) {
    const c = costs.get(m.recipeId);
    if (!c || !Number.isFinite(c.cost)) continue;
    const mg = margin(m.priceInclTax, c.cost);
    if (mg.foodCost > 0.35) {
      const suggest = Math.ceil((c.cost / 0.32) * 1.05 / 1000) * 10;
      alerts.push({
        kind: '毛利偏低', href: '/menu',
        title: `${m.name} 食材成本率 ${(mg.foodCost * 100).toFixed(1)}%`,
        body: `高於 35%。售價調到 ${suggest} 元可回到約 32%。`,
      });
    }
    if (c.missing.length) alerts.push({ kind: '缺成本', href: '/recipes', title: `${m.name} 有用料沒有成本`, body: c.missing.join('、') });
  }

  // 即將到期（2 天內）且還有庫存
  const exp = await db.lot.findMany({
    where: { remainingGrams: { gt: 0 }, expiresAt: { lte: addDays(now, 2) } }, include: { item: true }, orderBy: { expiresAt: 'asc' },
  });
  const expired = exp.filter((l) => l.expiresAt! < now);
  const soon = exp.filter((l) => l.expiresAt! >= now);
  const sum = (xs: typeof exp) => xs.reduce((a, l) => a + l.remainingCost, 0);
  const list = (xs: typeof exp) => {
    const by = new Map<string, number>();
    for (const l of xs) by.set(l.item.name, (by.get(l.item.name) ?? 0) + l.remainingGrams);
    return [...by].map(([n, g]) => `${n} ${(g / 1000).toFixed(2)} kg`).join('、');
  };
  if (expired.length) {
    alerts.push({
      kind: '已過期', href: '/stock',
      title: `${expired.length} 批已過期，價值約 ${(sum(expired) / 100).toFixed(0)} 元`,
      body: `${list(expired)}。確認後到庫存批號頁報廢，損耗才會正確入帳。`,
    });
  }
  if (soon.length) {
    const trims = soon.filter((l) => l.item.kind === 'TRIM');
    alerts.push({
      kind: '即將到期', href: '/stock',
      title: `${soon.length} 批兩天內到期，價值約 ${(sum(soon) / 100).toFixed(0)} 元`,
      body: `${list(soon)}。${trims.length ? '其中邊角料建議今天轉用到湯品、炒飯或員工餐。' : ''}`,
    });
  }
  return alerts;
}

// ── 報廢 ────────────────────────────────────────────────
export async function wasteLot(lotId: string) {
  return db.$transaction(async (tx) => {
    const lot = await tx.lot.findUniqueOrThrow({ where: { id: lotId } });
    if (lot.remainingGrams <= 0) return;
    await tx.lot.update({ where: { id: lotId }, data: { remainingGrams: 0, remainingCost: 0 } });
    await tx.stockMove.create({ data: { lotId, kind: 'WASTE', grams: -lot.remainingGrams, cost: -lot.remainingCost } });
  });
}
