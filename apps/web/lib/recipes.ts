/**
 * 食譜展開（純函式）：把一道菜展開成所有基礎品項的公克數（含損耗、含子食譜），用於扣庫存與算成本。
 */
export interface RLine { itemId: string | null; subRecipeId: string | null; grams: number; lossRate: number }
export interface RRecipe { id: string; name: string; yieldGrams: number; lines: RLine[] }

export function explode(
  recipeId: string,
  recipes: Map<string, RRecipe>,
  portions = 1,
  stack: string[] = [],
  acc = new Map<string, number>(),
): Map<string, number> {
  const r = recipes.get(recipeId);
  if (!r) throw new Error(`找不到食譜 ${recipeId}`);
  if (stack.includes(recipeId)) throw new Error(`食譜循環引用：${[...stack, r.name].join(' → ')}`);
  for (const l of r.lines) {
    const gross = (l.grams * portions) / (1 - l.lossRate);
    if (l.subRecipeId) {
      const sub = recipes.get(l.subRecipeId);
      if (!sub) throw new Error(`找不到子食譜 ${l.subRecipeId}`);
      explode(l.subRecipeId, recipes, gross / sub.yieldGrams, [...stack, recipeId], acc);
    } else if (l.itemId) {
      acc.set(l.itemId, (acc.get(l.itemId) ?? 0) + gross);
    }
  }
  return acc;
}

/** 依每公斤成本計算一份成本（分，保留小數）；回傳缺成本的品項 */
export function costOf(needs: Map<string, number>, costPerKg: Map<string, number>) {
  let cost = 0;
  const missing: string[] = [];
  for (const [itemId, g] of needs) {
    const c = costPerKg.get(itemId);
    if (c === undefined) missing.push(itemId);
    else cost += (c * g) / 1000;
  }
  return { cost, missing };
}
