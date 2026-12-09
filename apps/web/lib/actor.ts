import { cookies } from 'next/headers';
import { db } from './db';

/** 試用版沒有正式登入：用頁首的「目前身份」切換操作人，流程權限依此人的職務判斷。 */
export async function getActor() {
  const id = (await cookies()).get('actor')?.value;
  const c = id ? await db.contact.findUnique({ where: { id } }) : null;
  return c ?? (await db.contact.findFirst({ where: { duties: { has: '據點主管' } }, orderBy: { createdAt: 'asc' } }));
}

export async function requireActor() {
  const a = await getActor();
  if (!a) throw new Error('請先在聯繫人建立員工，並在頁首選擇目前身份');
  return a;
}
