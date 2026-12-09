# 肉本 Rouben

拆解式餐飲＆畜牧 ERP＋CRM。為「一拆多」的肉品邏輯而設計：一頭牛、一塊後四分體、一條牛腱，
被拆成多個部位、邊角料與副產品，每個產出都帶著正確分攤的成本，一路流到菜單毛利、零售與 B2B 銷售。

## 目前內容

| 路徑 | 內容 |
|---|---|
| `apps/web` | 餐廳端 MVP（Next.js 16 + PostgreSQL + Prisma） |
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

## 餐廳端 MVP（apps/web）

| 頁面 | 做什麼 |
|---|---|
| 總覽 | 近 7 天營收、食材成本、毛利率、庫存價值，以及異常警示（良率偏低、進價上漲、驗收短少、毛利偏低、缺成本、已過期、即將到期） |
| 驗收入庫 | 秤實收重量；依單據重量計價，成本落在實收重量上，產生批號 |
| 分切拆解 | 選一批部位肉套用拆解範本，輸入實秤重量，成本依分攤法分到每個產出批號（含邊角料） |
| 庫存批號 | 每批的剩餘重量、每公斤成本、來源（拆自哪一批）、到期；過期批號可報廢 |
| 食譜 | 用量以公克計、含處理損耗、可用子食譜；成本引用每個品項最新一批的成本（動態 BOM） |
| 菜單毛利 | 每道菜成本、毛利、食材成本率（未稅），近 4 週銷量與菜單分類；可改售價與 POS 代碼 |
| 銷售匯入 | 上傳或貼上 POS 匯出 CSV，依食譜展開、先進先出從批號扣庫存並記錄實際成本；重複單號自動略過 |
| 品項設定 | 品項類別、參考市價、保存天數、拆解範本 |

### 本機執行

```bash
npm install
cp apps/web/.env.example apps/web/.env   # 填入 PostgreSQL 連線
cd apps/web
npx prisma db push      # 建立資料表
npm run db:seed         # 示範資料：四週的進貨、分切、食譜、銷售（會清空資料表）
npm run dev             # http://localhost:3000
```

### 測試

```bash
npm test -w @rouben/core                 # 成本引擎
TEST_DATABASE_URL=postgresql://... npm test -w @rouben/web   # 含資料庫整合測試（會清空該資料庫）
```

### 尚未包含

登入與權限、拍照辨識進貨單、POS API 即時串接、會員／訂位（CRM）、分切工廠與畜牧端、部署設定。

### 部署試用環境（Vercel + Neon）

1. Vercel 匯入這個 repo，Root Directory 設為 `apps/web`。
2. 在專案的 Storage 加一個 Neon Postgres（會自動設定 `DATABASE_URL` 與 `DATABASE_URL_UNPOOLED`）。
3. 環境變數加 `TRIAL_PASSWORD`（試用密碼，帳號任意）。
4. 部署。`vercel-build` 會自動建表，資料庫是空的才放示範資料。
