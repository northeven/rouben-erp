import Link from 'next/link';
import type { ContactRole, Prisma } from '@prisma/client';
import { db } from '@/lib/db';
import { ROLES, roleName } from '@/lib/contacts';
import { FlowNav } from '@/components/flownav';
import { ContactFields } from '@/components/contact-form';
import { Flash, type SP } from '../flash';
import { addContactAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function Contacts({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const role = typeof sp.role === 'string' ? (sp.role as ContactRole) : undefined;
  const q = typeof sp.q === 'string' ? sp.q.trim() : '';
  const where: Prisma.ContactWhereInput = {
    ...(role ? { roles: { has: role } } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { phone: { contains: q } }, { note: { contains: q, mode: 'insensitive' } }] } : {}),
  };
  const [list, orgs, counts] = await Promise.all([
    db.contact.findMany({
      where, orderBy: [{ isOrg: 'desc' }, { name: 'asc' }],
      include: { org: true, interactions: { orderBy: { at: 'desc' }, take: 1 }, _count: { select: { interactions: true } } },
    }),
    db.contact.findMany({ where: { isOrg: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.contact.findMany({ select: { roles: true } }),
  ]);
  const n = (r: ContactRole) => counts.filter((c) => c.roles.includes(r)).length;
  const url = (r?: string) => `/contacts${r ? `?role=${r}` : ''}`;
  return (
    <>
      <FlowNav here="contacts" />
      <h1>聯繫人</h1>
      <p className="lede">員工、供應商、客戶都在同一份名單。同一個人可以有多重身份，例如供應商的業務也是常客；每次聯繫都記在他的時間軸上。</p>
      <Flash sp={sp} />
      <div className="tabs" role="list">
        <Link role="listitem" href={url()} aria-current={!role ? 'page' : undefined}>全部 {counts.length}</Link>
        {ROLES.map(([k, t]) => <Link role="listitem" key={k} href={url(k)} aria-current={role === k ? 'page' : undefined}>{t} {n(k)}</Link>)}
      </div>
      <form className="row" style={{ marginBottom: 14 }}>
        {role && <input type="hidden" name="role" value={role} />}
        <input name="q" defaultValue={q} placeholder="搜尋名稱、電話、備註" aria-label="搜尋聯繫人" style={{ flex: '1 1 14em', width: 'auto' }} />
        <button type="submit" className="ghost">搜尋</button>
      </form>
      <div className="cards">
        {list.map((c) => (
          <Link key={c.id} href={`/contacts/${c.id}`} className="card">
            <b>{c.name}</b>{c.org && <span className="meta">　{c.org.name}</span>}
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', margin: '6px 0' }}>
              {c.isOrg && <span className="pill">公司</span>}
              {c.roles.map((r) => <span key={r} className="pill">{roleName(r)}</span>)}
              {c.duties.slice(0, 3).map((d) => <span key={d} className="pill ok">{d}</span>)}
            </div>
            <div className="meta">
              {c.phone && <>{c.phone}　</>}
              {c.interactions[0] ? <>最近聯繫 {c.interactions[0].at.toLocaleDateString('zh-TW')}・共 {c._count.interactions} 次</> : '尚無聯繫紀錄'}
            </div>
          </Link>
        ))}
        {!list.length && <p className="note">沒有符合的聯繫人。</p>}
      </div>
      <h2>新增聯繫人</h2>
      <form action={addContactAction} className="panel">
        <ContactFields orgs={orgs} />
        <p><button type="submit">新增</button></p>
      </form>
    </>
  );
}
