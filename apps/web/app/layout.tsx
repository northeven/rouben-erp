import './globals.css';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { db } from '@/lib/db';
import { getActor } from '@/lib/actor';
import { NODES } from '@/lib/flow';
import { Icon } from '@/components/icon';
import { ActorSwitch } from '@/components/actor-switch';
import { setActorAction } from './actions';

export const metadata = { title: '肉本 餐廳端' };
export const dynamic = 'force-dynamic';

export default async function RootLayout({ children }: { children: ReactNode }) {
  const [actor, people] = await Promise.all([
    getActor(),
    db.contact.findMany({ where: { roles: { has: 'EMPLOYEE' } }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, duties: true } }),
  ]);
  return (
    <html lang="zh-Hant">
      <body>
        <header className="top">
          <Link href="/" className="brand"><b>肉本</b><span>功能地圖</span></Link>
          <details className="menu">
            <summary>所有功能</summary>
            <div className="menu-list">
              {NODES.map((n) => <Link key={n.key} href={n.href}><Icon name={n.icon} size={18} />{n.title}</Link>)}
            </div>
          </details>
          {people.length > 0 && <ActorSwitch action={setActorAction} current={actor?.id} people={people} />}
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
