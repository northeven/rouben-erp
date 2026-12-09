# 肉本 Rouben

拆解式餐飲＆畜牧 ERP＋CRM。為「一拆多」的肉品邏輯而設計：一頭牛、一塊後四分體、一條牛腱，
被拆成多個部位、邊角料與副產品，每個產出都帶著正確分攤的成本，一路流到菜單毛利、零售與 B2B 銷售。

## 目前內容

| 路徑 | 內容 |
|---|---|
| `packages/core` | 核心成本引擎（TypeScript，零相依），含 16 個測試 |
| `db/schema.prisma` | 資料庫結構草案：一條龍（飼養 → 電宰 → 分切）、多據點、B2B、CRM |
| `prototype/index.html` | 可點擊展示原型（假資料，直接用瀏覽器開啟） |
| `docs/` | 規劃文件 |

## 核心成本引擎

- `allocateJointCost`：聯產品成本分攤，四種方法（相對市價、重量、副產品固定價、副產品零成本）。金額用整數「分」、重量用整數「公克」，以最大餘數法確保分攤後加總一分不差。
- `costLots`：多層拆解批號鏈。屠體 → 部位肉 → 分切，支援部分消耗、加工成本、自動依相依排序、食安溯源 `trace()`。
- `costRecipe` / `margin`：動態食譜 BOM（支援子食譜），毛利以未稅售價計。
- `requiredInputs` / `orderQuantity`：從預估銷量沿良率反推需要的原料與叫貨量。
- `transferPrice` / `profitSplit`：關係企業內部轉撥價，區分集團真實利潤與各據點績效。

```bash
cd packages/core
npm install
npm test
```
