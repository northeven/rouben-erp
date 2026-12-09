/** 部署時用：資料庫是空的才放示範資料，避免每次部署都清掉試用者輸入的資料。 */
import { execSync } from 'node:child_process';
import { db } from '../lib/db';

(async () => {
  const n = await db.item.count();
  await db.$disconnect();
  if (n > 0) { console.log(`資料庫已有 ${n} 個品項，略過示範資料`); return; }
  execSync('tsx prisma/seed.ts', { stdio: 'inherit' });
})();
