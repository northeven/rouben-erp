/**
 * 聯產品成本分攤（Joint-cost allocation）
 *
 * 一個投入（整條牛腱、半隻屠體）產生多個產出。投入的總成本必須「剛好」分完，
 * 不能因四捨五入多一塊或少一塊，所以金額一律用整數「分」(1 元 = 100 分)，
 * 重量一律用整數「公克」，最後用最大餘數法把尾差分配掉。
 */

export type AllocationMethod =
  /** 依相對市價：產出重量 × 參考市價 的比例分攤（建議預設） */
  | 'market'
  /** 依重量平均：每公斤同價 */
  | 'weight'
  /** 副產品以固定市價計價，剩餘成本由主產品依市價分攤 */
  | 'byproduct-fixed'
  /** 副產品零成本，全部成本由主產品依市價分攤 */
  | 'byproduct-zero';

export interface JointOutput {
  key: string;
  /** 產出重量（公克） */
  grams: number;
  /** 參考市價（分 / 公斤） */
  marketPerKg: number;
  /** 是否為主產品；未標記者視為副產品 */
  main?: boolean;
}

export interface AllocatedOutput extends JointOutput {
  /** 分攤到的成本（分） */
  cost: number;
  /** 每公斤成本（分，四捨五入，僅供顯示） */
  costPerKg: number;
}

/** 依權重把整數總額分攤，保證加總等於 total（最大餘數法）。 */
export function splitByWeights(total: number, weights: number[]): number[] {
  if (!Number.isInteger(total)) throw new Error('total 必須是整數（分）');
  const sum = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sum <= 0) {
    if (total === 0) return weights.map(() => 0);
    throw new Error('權重總和為 0，無法分攤非零成本');
  }
  const raw = weights.map((w) => (total * w) / sum);
  const floor = raw.map(Math.floor);
  let rest = total - floor.reduce((a, b) => a + b, 0);
  const order = raw
    .map((r, i) => ({ i, frac: r - Math.floor(r) }))
    .sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    floor[i] += 1;
    rest -= 1;
  }
  return floor;
}

export function allocateJointCost(
  totalCost: number,
  outputs: JointOutput[],
  method: AllocationMethod = 'market',
): AllocatedOutput[] {
  for (const o of outputs) {
    if (!Number.isInteger(o.grams) || o.grams < 0) throw new Error(`${o.key} 重量必須是非負整數公克`);
  }
  let costs: number[];
  const value = (o: JointOutput) => o.grams * o.marketPerKg;

  if (method === 'weight') {
    costs = splitByWeights(totalCost, outputs.map((o) => o.grams));
  } else if (method === 'market') {
    costs = splitByWeights(totalCost, outputs.map(value));
  } else {
    const mains = outputs.map((o) => !!o.main);
    if (!mains.some(Boolean)) throw new Error('副產品法需要至少一個主產品');
    const byCost = outputs.map((o, i) =>
      mains[i] ? 0 : method === 'byproduct-fixed' ? Math.round(value(o) / 1000) : 0,
    );
    const rest = totalCost - byCost.reduce((a, b) => a + b, 0);
    if (rest < 0) throw new Error('副產品固定價總和超過投入成本');
    const mainShare = splitByWeights(rest, outputs.map((o, i) => (mains[i] ? value(o) : 0)));
    costs = outputs.map((_, i) => (mains[i] ? mainShare[i] : byCost[i]));
  }

  return outputs.map((o, i) => ({
    ...o,
    cost: costs[i],
    costPerKg: o.grams > 0 ? Math.round((costs[i] * 1000) / o.grams) : 0,
  }));
}
