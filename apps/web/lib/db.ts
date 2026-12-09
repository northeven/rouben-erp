// 餐廳在台灣：日期、時間一律以台北時間顯示與計算（伺服器預設是 UTC）
process.env.TZ = 'Asia/Taipei';

import { PrismaClient } from '@prisma/client';

const g = globalThis as unknown as { prisma?: PrismaClient };
export const db = g.prisma ?? new PrismaClient();
if (process.env.NODE_ENV !== 'production') g.prisma = db;
