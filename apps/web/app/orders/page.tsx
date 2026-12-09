import Link from 'next/link';
import type { PoStatus } from '@prisma/client';
import { db } from '@/lib/db';
import { PO_STATUS } from '@/lib/contacts';
import { prAccounts } from '@/lib/purchasing';
import { fmtYuan } from '@/lib/units';
import { FlowNav } from '@/components/flownav';
import { Flash, type SP } from '../flash';

export const dynamic = 'force-dynamic';

const TABS: [string, string, PoStatus[] | null][] = [
  ['open', '待到貨', ['ORDERED', 'PARTIAL']], ['RECEIVED', '已到齊', ['RECEIVED']], ['all', '全部', null],
];

export default async function Orders({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const tab = TABS.find(([k]) => k === sp.tab) ?? TABS[0];
  const [list, waiting] = await Promise.all([
    db.purchaseOrder.findMany({ where: tab[2] ? { status: { in: tab[2] } } : {}, orderBy: { orderedAt: 'desc' }, take: 100, include: { supplier: true, lines: true, buyer: true } }),
    db.purchaseRequest.findMany({ where: { status: 'APPROVED' }, include: { lines: { include: { account: true } } }, orderBy: { decidedAt: 'asc' } }),
  ]);
  const now = new Date();
  return (
    <>
      <FlowNav here="orders" />
      <h1>採購單</h1>
      <p className="lede">所有採購一律先開 PO 再下訂。到貨點收、憑證、付款都沿用同一張 PO。</p>
      <Flash sp={sp} />
      {waiting.length > 0 && <>
        <h2>待開 PO 的請購（{waiting.length}）</h2>
        <div className="cards">{waiting.map((p) => (
          <Link key={p.id} href={`/requests/${p.id}`} className="card"><b>{p.no}　{prAccounts(p)}</b>
            <div className="meta">{p.lines.map((l) => `${l.name} ${l.qty}${l.unit}`).join('、')}</div>
            <div className="meta">核准於 {p.decidedAt?.toLocaleString('zh-TW', { hour12: false })}</div></Link>
        ))}</div>
      </>}
      <h2>採購單</h2>
      <div className="tabs">{TABS.map(([k, t]) => <Link key={k} href={`/orders?tab=${k}`} aria-current={tab[0] === k ? 'page' : undefined}>{t}</Link>)}</div>
      <div className="panel scroll"><table>
        <thead><tr><th>PO</th><th>供應商</th><th>內容</th><th className="n">金額</th><th>預計到貨</th><th>狀態</th></tr></thead>
        <tbody>{list.map((p) => {
          const late = p.status !== 'RECEIVED' && p.expectedAt && p.expectedAt < now;
          const amt = p.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0);
          return (
            <tr key={p.id}>
              <td><Link href={`/orders/${p.id}`}>{p.no}</Link></td><td>{p.supplier.name}</td>
              <td>{p.lines.map((l) => `${l.name} ${l.qty}${l.unit}`).join('、')}</td>
              <td className="n">{fmtYuan(amt)}</td><td>{p.expectedAt?.toLocaleDateString('zh-TW') ?? '—'}</td>
              <td><span className={`pill ${late || p.status === 'PARTIAL' ? 'warn' : p.status === 'RECEIVED' ? 'ok' : ''}`}>{PO_STATUS[p.status]}{late ? '・逾期' : ''}</span></td>
            </tr>
          );
        })}</tbody>
      </table>{!list.length && <p className="note">沒有採購單。</p>}</div>
    </>
  );
}
