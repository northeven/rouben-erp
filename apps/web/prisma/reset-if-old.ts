/**
 * 試用環境用：偵測到舊版資料表（Supplier 已併入聯繫人、PurchaseCategory 改為會計科目）時，清空重建。
 * 只在 vercel-build 執行；示範資料會由 seed-if-empty 重新放入。
 */
import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();
async function main() {
  const rows = await db.$queryRawUnsafe<{ n: bigint }[]>(
    `SELECT count(*) AS n FROM information_schema.tables WHERE table_schema = 'public' AND table_name IN ('Supplier', 'PurchaseCategory')`,
  );
  if (Number(rows[0]?.n ?? 0) > 0) {
    console.log('舊版資料結構，重建試用資料庫');
    await db.$executeRawUnsafe('DROP SCHEMA public CASCADE');
    await db.$executeRawUnsafe('CREATE SCHEMA public');
  }
}
main().finally(() => db.$disconnect());
