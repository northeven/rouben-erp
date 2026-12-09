import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { CHANNELS, PR_STATUS, PO_STATUS, roleName } from '@/lib/contacts';
import { fmtKg, fmtYuan } from '@/lib/units';
import { prAccounts } from '@/lib/purchasing';
import { FlowNav } from '@/components/flownav';
import { ContactFields } from '@/components/contact-form';
import { Flash, type SP } from '../../flash';
import { addInteractionAction, doneFollowUpAction, updateContactAction } from '../../actions';

export const dynamic = 'force-dynamic';

const dt = (d: Date) => d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export default async function ContactPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const c = await db.contact.findUnique({
    where: { id },
    include: {
      org: true, members: true, accounts: true,
      interactions: { orderBy: { at: 'desc' }, include: { by: true } },
      prRequested: { orderBy: { submittedAt: 'desc' }, take: 10, include: { lines: { include: { account: true } } } },
      poSupplier: { orderBy: { orderedAt: 'desc' }, take: 10 },
      receiptsSupplied: { orderBy: { at: 'desc' }, take: 8, include: { lines: true } },
    },
  });
  if (!c) notFound();
  const [orgs, accounts] = await Promise.all([
    db.contact.findMany({ where: { isOrg: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    db.account.findMany({ where: { purchasable: true }, orderBy: [{ sort: 'asc' }, { name: 'asc' }] }),
  ]);
  const items = new Map((await db.item.findMany()).map((i) => [i.id, i.name]));
  const now = new Date();
  return (
    <>
      <FlowNav here="contacts" />
      <p><Link href="/contacts">← 聯繫人</Link></p>
      <h1>{c.name}</h1>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {c.isOrg && <span className="pill">公司</span>}
        {c.roles.map((r) => <span key={r} className="pill">{roleName(r)}</span>)}
        {c.duties.map((d) => <span key={d} className="pill ok">{d}</span>)}
        {c.accounts.map((b) => <span key={b.id} className="pill ok">可請購：{b.name}</span>)}
      </div>
      <p className="lede">
        {[c.phone, c.lineId && `LINE ${c.lineId}`, c.email].filter(Boolean).join('・') || '尚未留聯絡方式'}
        {c.org && <>・<Link href={`/contacts/${c.org.id}`}>{c.org.name}</Link></>}
        {c.members.length > 0 && <>・窗口：{c.members.map((m, i) => <span key={m.id}>{i ? '、' : ''}<Link href={`/contacts/${m.id}`}>{m.name}</Link></span>)}</>}
      </p>
      <Flash sp={sp} />

      <h2>聯繫紀錄</h2>
      <form action={addInteractionAction} className="panel">
        <input type="hidden" name="contactId" value={c.id} />
        <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(11em,1fr))', gap: 12 }}>
          <div><label htmlFor="channel">方式</label><select id="channel" name="channel">{CHANNELS.map((x) => <option key={x}>{x}</option>)}</select></div>
          <div><label htmlFor="at">時間（空白為現在）</label><input id="at" name="at" type="datetime-local" /></div>
          <div><label htmlFor="followUpAt">下次跟進</label><input id="followUpAt" name="followUpAt" type="datetime-local" /></div>
        </div>
        <div style={{ marginTop: 12 }}><label htmlFor="summary">內容</label><input id="summary" name="summary" required placeholder="例如：確認週五牛小排到貨 20kg，報價每公斤漲 30 元" /></div>
        <p><button type="submit">記錄這次聯繫</button></p>
      </form>
      {c.interactions.length ? (
        <ol className="timeline">
          {c.interactions.map((i) => (
            <li key={i.id}>
              <div className="when">{dt(i.at)}・{i.channel}{i.by && `・${i.by.name}`}</div>
              <div>{i.summary}</div>
              {i.followUpAt && (
                <div className="sign" style={{ marginTop: 4 }}>
                  <span className={`pill ${i.followUpDone ? 'ok' : i.followUpAt < now ? 'warn' : ''}`}>
                    {i.followUpDone ? '已跟進' : `跟進 ${dt(i.followUpAt)}`}
                  </span>
                  {!i.followUpDone && <form action={doneFollowUpAction}><input type="hidden" name="id" value={i.id} /><button className="ghost" type="submit">完成</button></form>}
                </div>
              )}
            </li>
          ))}
        </ol>
      ) : <p className="note">還沒有聯繫紀錄。</p>}

      {(c.poSupplier.length > 0 || c.receiptsSupplied.length > 0) && <>
        <h2>往來單據</h2>
        <div className="panel scroll"><table>
          <thead><tr><th>日期</th><th>單據</th><th>內容</th><th>狀態</th></tr></thead>
          <tbody>
            {c.poSupplier.map((p) => <tr key={p.id}><td>{p.orderedAt.toLocaleDateString('zh-TW')}</td><td><Link href={`/orders/${p.id}`}>{p.no}</Link></td><td>採購單</td><td>{PO_STATUS[p.status]}</td></tr>)}
            {c.receiptsSupplied.map((r) => (
              <tr key={r.id}><td>{r.at.toLocaleDateString('zh-TW')}</td><td>{r.docNo ?? '進貨'}</td>
                <td>{r.lines.map((l) => `${items.get(l.itemId)} ${fmtKg(l.receivedGrams)}kg@${fmtYuan(l.pricePerKg)}`).join('、') || '—'}</td><td>已入庫</td></tr>
            ))}
          </tbody></table></div>
      </>}
      {c.prRequested.length > 0 && <>
        <h2>提出的請購</h2>
        <div className="panel scroll"><table>
          <thead><tr><th>請購單</th><th>會計科目</th><th>送出</th><th>狀態</th></tr></thead>
          <tbody>{c.prRequested.map((p) => <tr key={p.id}><td><Link href={`/requests/${p.id}`}>{p.no}</Link></td><td>{prAccounts(p)}</td><td>{p.submittedAt.toLocaleDateString('zh-TW')}</td><td>{PR_STATUS[p.status]}</td></tr>)}</tbody>
        </table></div>
      </>}

      <details className="panel" style={{ marginTop: 20 }}>
        <summary style={{ cursor: 'pointer', minHeight: 32 }}>編輯資料與身份</summary>
        <form action={updateContactAction} style={{ marginTop: 12 }}>
          <input type="hidden" name="id" value={c.id} />
          <ContactFields c={c} orgs={orgs} accounts={c.roles.includes('EMPLOYEE') ? accounts : undefined} mine={c.accounts.map((a) => a.id)} />
          <p><button type="submit">儲存</button></p>
        </form>
      </details>
    </>
  );
}
