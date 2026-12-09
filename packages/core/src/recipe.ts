/**
 * 動態食譜 BOM：菜色成本即時引用最新的部位成本（來自拆解後的批號），
 * 支援多層（半成品 → 成品），例如「紅燒牛肉湯底」是一個子食譜。
 */

export interface RecipeLine {
  /** 品項 id 或子食譜 id */
  ref: string;
  /** 用量（公克，以成品淨重計） */
  grams: number;
  /** 處理損耗率 0~1，例如蔥要修掉 10% */
  loss?: number;
}

export interface Recipe {
  id: string;
  name: string;
  /** 本食譜一次產出幾公克（子食譜用）；成品菜色可設為 1 份 */
  yieldGrams: number;
  lines: RecipeLine[];
}

export interface DishCost {
  recipeId: string;
  /** 每份或每批成本（分，保留小數，顯示時再四捨五入） */
  cost: number;
  lines: { ref: string; grams: number; cost: number }[];
}

/** costPerKg：品項 id → 每公斤成本（分）。子食譜以 recipes 中的 id 解析。 */
export function costRecipe(
  recipeId: string,
  recipes: Map<string, Recipe>,
  costPerKg: Map<string, number>,
  stack: string[] = [],
): DishCost {
  const r = recipes.get(recipeId);
  if (!r) throw new Error(`找不到食譜：${recipeId}`);
  if (stack.includes(recipeId)) throw new Error(`食譜循環引用：${[...stack, recipeId].join(' → ')}`);
  const lines = r.lines.map((l) => {
    const gross = l.grams / (1 - (l.loss ?? 0));
    let perKg: number;
    if (recipes.has(l.ref)) {
      const sub = recipes.get(l.ref)!;
      perKg = (costRecipe(l.ref, recipes, costPerKg, [...stack, recipeId]).cost * 1000) / sub.yieldGrams;
    } else if (costPerKg.has(l.ref)) {
      perKg = costPerKg.get(l.ref)!;
    } else {
      throw new Error(`${r.name}：找不到「${l.ref}」的成本`);
    }
    return { ref: l.ref, grams: l.grams, cost: (perKg * gross) / 1000 };
  });
  return { recipeId, cost: lines.reduce((a, l) => a + l.cost, 0), lines };
}

/** 毛利計算：台灣菜單售價通常含 5% 營業稅，毛利以未稅售價計。 */
export function margin(priceInclTax: number, cost: number, taxRate = 0.05) {
  const net = priceInclTax / (1 + taxRate);
  const gp = net - cost;
  return { net, gp, gpRate: gp / net, foodCostRate: cost / net };
}
