/**
 * 批號成本鏈（多層拆解）
 *
 * 所有成本都落在批號 (Lot) 上：
 *   驗收 / 電宰 → 產生有成本的批號
 *   拆解單      → 消耗一個或多個投入批號的部分重量，產生新的產出批號，成本依分攤法傳下去
 * 因為拆解單可以串接（屠體 → 四分體 → 部位肉 → 燒肉片），成本會一路沿鏈條傳遞。
 */
import { allocateJointCost, type AllocationMethod } from './allocate';

export interface SourceLot {
  id: string;
  itemId: string;
  grams: number;
  /** 取得成本（分）：進貨價、飼養＋電宰成本、或內部轉撥價 */
  cost: number;
}

export interface BreakdownRun {
  id: string;
  inputs: { lotId: string; grams: number }[];
  outputs: { lotId: string; itemId: string; grams: number; marketPerKg: number; main?: boolean }[];
  method?: AllocationMethod;
  /** 本次拆解的人工、包材等加工成本（分），併入投入成本一起分攤 */
  processingCost?: number;
}

export interface CostedLot {
  id: string;
  itemId: string;
  grams: number;
  cost: number;
  costPerKg: number;
  /** 來源：source 或 拆解單 id */
  origin: string;
  /** 上游批號，用於食安溯源 */
  parents: string[];
}

export interface YieldReport {
  runId: string;
  inputGrams: number;
  outputGrams: number;
  lossGrams: number;
  yields: { itemId: string; ratio: number }[];
}

export function costLots(sources: SourceLot[], runs: BreakdownRun[]) {
  const lots = new Map<string, CostedLot>();
  const remaining = new Map<string, number>();
  const consumedCost = new Map<string, number>();
  for (const s of sources) {
    if (lots.has(s.id)) throw new Error(`批號重複：${s.id}`);
    lots.set(s.id, { ...s, costPerKg: perKg(s.cost, s.grams), origin: 'source', parents: [] });
    remaining.set(s.id, s.grams);
    consumedCost.set(s.id, 0);
  }

  const pending = [...runs];
  const reports: YieldReport[] = [];
  while (pending.length) {
    const idx = pending.findIndex((r) => r.inputs.every((i) => lots.has(i.lotId)));
    if (idx < 0) {
      const missing = pending.flatMap((r) => r.inputs.map((i) => i.lotId)).filter((id) => !lots.has(id));
      throw new Error(`找不到投入批號，或拆解單形成循環：${[...new Set(missing)].join(', ')}`);
    }
    const run = pending.splice(idx, 1)[0];

    let inputCost = run.processingCost ?? 0;
    let inputGrams = 0;
    for (const inp of run.inputs) {
      const lot = lots.get(inp.lotId)!;
      const left = remaining.get(inp.lotId)!;
      if (inp.grams > left) throw new Error(`${run.id}：批號 ${inp.lotId} 只剩 ${left}g，不足 ${inp.grams}g`);
      // 部分消耗：依剩餘成本按重量比例取出，最後一刀取走全部剩餘成本避免尾差
      const lotLeftCost = lot.cost - consumedCost.get(inp.lotId)!;
      const take = inp.grams === left ? lotLeftCost : Math.round((lotLeftCost * inp.grams) / left);
      consumedCost.set(inp.lotId, consumedCost.get(inp.lotId)! + take);
      remaining.set(inp.lotId, left - inp.grams);
      inputCost += take;
      inputGrams += inp.grams;
    }

    const outGrams = run.outputs.reduce((a, o) => a + o.grams, 0);
    if (outGrams > inputGrams) throw new Error(`${run.id}：產出 ${outGrams}g 大於投入 ${inputGrams}g`);

    const allocated = allocateJointCost(
      inputCost,
      run.outputs.map((o) => ({ key: o.lotId, grams: o.grams, marketPerKg: o.marketPerKg, main: o.main })),
      run.method ?? 'market',
    );
    run.outputs.forEach((o, i) => {
      if (lots.has(o.lotId)) throw new Error(`批號重複：${o.lotId}`);
      const cost = allocated[i].cost;
      lots.set(o.lotId, {
        id: o.lotId, itemId: o.itemId, grams: o.grams, cost, costPerKg: perKg(cost, o.grams),
        origin: run.id, parents: run.inputs.map((i) => i.lotId),
      });
      remaining.set(o.lotId, o.grams);
      consumedCost.set(o.lotId, 0);
    });
    reports.push({
      runId: run.id, inputGrams, outputGrams: outGrams, lossGrams: inputGrams - outGrams,
      yields: run.outputs.map((o) => ({ itemId: o.itemId, ratio: o.grams / inputGrams })),
    });
  }

  return { lots, remaining, reports, trace: (lotId: string) => trace(lots, lotId) };
}

function perKg(cost: number, grams: number) {
  return grams > 0 ? Math.round((cost * 1000) / grams) : 0;
}

/** 由下游批號往上追到所有源頭批號（食安溯源） */
export function trace(lots: Map<string, CostedLot>, lotId: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    out.push(id);
    lots.get(id)?.parents.forEach(walk);
  };
  walk(lotId);
  return out;
}
