import Link from 'next/link';
import type { PrStatus } from '@prisma/client';
import { db } from '@/lib/db';
import { PR_STATUS } from '@/lib/contacts';
import { FlowNav } from '@/components/flownav';
import { Flash, type SP } from '../flash';

export const dynamic = 'force-dynamic';

const TABS: [string, string, PrStatus[] | null][] = [
  ['todo', '進行中', ['SUBMITTED', 'APPROVED', 'REJECTED']], ['SUBMITTED', '待核准', ['SUBMITTED']], ['APPROVED', '待開 PO', ['APPROVED']],
  ['REJECTED', '退回補正', ['REJECTED']], ['ORDERED', '已開 PO', ['ORDERED']], ['all', '全部', null],
];

export default async function Requests({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const tab = TABS.find(([k]) => k === sp.tab) ?? TABS[0];
  const [list, cats] = await Promise.all([
    db.purchaseRequest.findMany({
      where: tab[2] ? { status: { in: tab[2] } } : {}, orderBy: { submittedAt: 'desc' }, take: 100,
      include: { category: true, requester: true, buyer: true, lines: true },
    }),
    db.purchaseCategory.findMany({ orderBy: { sort: 'asc' }, include: { buyers: true } }),
  ]);
  const now = Date.now();
  return (
    <>
      <FlowNav here="requests" />
      <h1>請購</h1>
      <p className="lede">任何同事都可以提出需求，填品項、數量和需求日；送出後由據點主管在 2 工作小時內核准或退回，核准後才能開採購單。</p>
      <Flash sp={sp} />
      <p><Link href="/requests/new"><button type="button">＋ 提出請購</button></Link></p>
      <div className="tabs">{TABS.map(([k, t]) => <Link key={k} href={`/requests?tab=${k}`} aria-current={tab[0] === k ? 'page' : undefined}>{t}</Link>)}</div>
      <div className="panel scroll"><table>
        <thead><tr><th>請購單</th><th>類別</th><th>內容</th><th>申請人</th><th>需求日</th><th>狀態</th></tr></thead>
        <tbody>{list.map((p) => {
          const late = p.status === 'SUBMITTED' && now - p.submittedAt.getTime() > 2 * 3600000;
          return (
            <tr key={p.id}>
              <td><Link href={`/requests/${p.id}`}>{p.no}</Link></td><td>{p.category.name}</td>
              <td>{p.lines.map((l) => `${l.name} ${l.qty}${l.unit}`).join('、')}</td>
              <td>{p.requester.name}</td><td>{p.neededBy?.toLocaleDateString('zh-TW') ?? '—'}</td>
              <td><span className={`pill ${late || p.status === 'REJECTED' ? 'warn' : p.status === 'ORDERED' ? 'ok' : ''}`}>{PR_STATUS[p.status]}{late ? '・逾時' : ''}</span></td>
            </tr>
          );
        })}</tbody>
      </table>{!list.length && <p className="note">沒有請購單。</p>}</div>
      <h2>類別與採購人</h2>
      <div className="cards">{cats.map((c) => (
        <div key={c.id} className="card"><b>{c.name}</b><div className="meta">{c.buyers.map((b) => b.name).join('、') || '由據點主管指定'}{c.cadence && `・${c.cadence}`}</div></div>
      ))}</div>
    </>
  );
}
