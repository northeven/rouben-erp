/**
 * 關係企業內部轉撥（畜牧 / 分切工廠 → 餐廳、零售據點、B2B 客戶）
 *
 * 同一塊肉在集團內會經過多個法人或據點。系統同時保留兩套成本：
 *   - 真實成本：沿批號鏈累積的飼養、電宰、分切成本，用來看「集團」真正賺多少
 *   - 轉撥價：據點之間的內部售價，用來看各據點自己的績效與帳務
 */

export type TransferPolicy =
  | { kind: 'cost-plus'; markup: number }
  | { kind: 'market'; discount: number };

export function transferPrice(costPerKg: number, marketPerKg: number, policy: TransferPolicy) {
  return policy.kind === 'cost-plus'
    ? Math.round(costPerKg * (1 + policy.markup))
    : Math.round(marketPerKg * (1 - policy.discount));
}

/** 拆出一筆銷售的利潤落在集團哪一段 */
export function profitSplit(args: { trueCost: number; transferCost: number; netRevenue: number }) {
  return {
    upstream: args.transferCost - args.trueCost,
    downstream: args.netRevenue - args.transferCost,
    group: args.netRevenue - args.trueCost,
  };
}
