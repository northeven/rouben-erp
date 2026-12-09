/**
 * 反推叫貨：從預估銷量 → 需要多少部位肉 → 需要拆多少原料（可多層）→ 扣庫存 → 依包裝規格進位。
 * 這是「一拆多」邏輯的反方向，製造業 MRP 做不到。
 */

export interface YieldEdge {
  /** 投入品項 */
  from: string;
  /** 產出品項 */
  to: string;
  /** 標準良率 0~1 */
  ratio: number;
}

/** 找出從任一可採購原料到目標品項的良率路徑，回傳每一層需要的重量（公克）。 */
export function requiredInputs(target: string, grams: number, edges: YieldEdge[], purchasable: Set<string>) {
  const path: { item: string; grams: number }[] = [{ item: target, grams }];
  let cur = target;
  let need = grams;
  const seen = new Set([target]);
  while (!purchasable.has(cur)) {
    const e = edges.find((x) => x.to === cur);
    if (!e) throw new Error(`「${cur}」沒有上游拆解來源，也不是可採購品項`);
    if (seen.has(e.from)) throw new Error(`良率路徑循環：${e.from}`);
    if (e.ratio <= 0 || e.ratio > 1) throw new Error(`良率不合理：${e.from} → ${e.to} = ${e.ratio}`);
    need = need / e.ratio;
    cur = e.from;
    seen.add(cur);
    path.push({ item: cur, grams: Math.ceil(need) });
  }
  return path;
}

export function orderQuantity(requiredGrams: number, stockGrams: number, packGrams: number) {
  const short = Math.max(0, requiredGrams - stockGrams);
  return packGrams > 0 ? Math.ceil(short / packGrams) * packGrams : short;
}

/** 簡單需求預估：同星期幾近 N 週平均 × 趨勢係數 ＋ 已訂位帶來的增量。之後可換成時間序列模型。 */
export function forecastPortions(history: number[], opts: { trend?: number; reservationsUplift?: number } = {}) {
  if (!history.length) return 0;
  const avg = history.reduce((a, b) => a + b, 0) / history.length;
  return Math.round(avg * (opts.trend ?? 1) + (opts.reservationsUplift ?? 0));
}
