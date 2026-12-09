/**
 * 先進先出扣料（純函式，方便測試）。
 * 每個批號依「剩餘成本 × 取用重量 / 剩餘重量」取出成本；取光時拿走全部剩餘成本，避免尾差。
 */
export interface FifoLot { id: string; remainingGrams: number; remainingCost: number }
export interface FifoTake { lotId: string; grams: number; cost: number }

export function takeFromLot(lot: FifoLot, grams: number): FifoTake {
  if (grams > lot.remainingGrams) throw new Error(`批號 ${lot.id} 剩 ${lot.remainingGrams}g，不足 ${grams}g`);
  const cost = grams === lot.remainingGrams ? lot.remainingCost : Math.round((lot.remainingCost * grams) / lot.remainingGrams);
  return { lotId: lot.id, grams, cost };
}

export function planFifo(lots: FifoLot[], grams: number): { takes: FifoTake[]; shortGrams: number } {
  const takes: FifoTake[] = [];
  let need = grams;
  for (const lot of lots) {
    if (need <= 0) break;
    if (lot.remainingGrams <= 0) continue;
    const g = Math.min(need, lot.remainingGrams);
    takes.push(takeFromLot(lot, g));
    need -= g;
  }
  return { takes, shortGrams: Math.max(0, need) };
}
