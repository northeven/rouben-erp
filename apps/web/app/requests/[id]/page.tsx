import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { getActor } from '@/lib/actor';
import { DUTY, hasDuty, prAccounts } from '@/lib/purchasing';
import { checklistFor } from '@/lib/checklist';
import { PR_STATUS, PO_STATUS } from '@/lib/contacts';
import { FlowNav } from '@/components/flownav';
import { FlowTimeline } from '@/components/timeline';
import { ChecklistTable } from '@/components/checklist';
import { Flash, type SP } from '../../flash';
import { approvePrAction, rejectPrAction, resubmitPrAction, createPoAction } from '../../actions';

export const dynamic = 'force-dynamic';

export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const pr = await db.purchaseRequest.findUnique({
    where: { id },
    include: {
      requester: true, approver: true, orders: { include: { supplier: true } },
      lines: { orderBy: { id: 'asc' }, include: { account: true, product: { include: { suppliers: { include: { supplier: true } } } } } },
    },
  });
  if (!pr) notFound();
  const [actor, suppliers] = await Promise.all([
    getActor(),
    db.contact.findMany({ where: { roles: { has: 'SUPPLIER' }, isOrg: true }, orderBy: { name: 'asc' } }),
  ]);
  const isManager = hasDuty(actor, DUTY.MANAGER), isClerk = hasDuty(actor, DUTY.PO_CLERK);
  const day = (d: Date | null) => (d ?? new Date(Date.now() + 86400000)).toLocaleDateString('sv-SE');
  const byAcc = new Map<string, typeof pr.lines>();
  for (const l of pr.lines) byAcc.set(l.account.name, [...(byAcc.get(l.account.name) ?? []), l]);
  const temps = pr.lines.filter((l) => !l.productId);
  return (
    <>
      <FlowNav here="requests" />
      <p><Link href="/requests">← 請購</Link></p>
      <h1>{pr.no}　{prAccounts(pr)}</h1>
      <p className="lede">
        <span className={`pill ${pr.status === 'REJECTED' ? 'warn' : pr.status === 'ORDERED' ? 'ok' : ''}`}>{PR_STATUS[pr.status]}</span>　
        {pr.dept && <>{pr.dept}・</>}申請人 <Link href={`/contacts/${pr.requester.id}`}>{pr.requester.name}</Link>・需求日 {pr.neededBy?.toLocaleDateString('zh-TW') ?? '—'}
        {pr.approver && <>・{pr.status === 'REJECTED' ? '退回' : '核准'}：{pr.approver.name}</>}
      </p>
      <Flash sp={sp} />
      {pr.basis && <p>需求依據：{pr.basis}</p>}
      {pr.rejectNote && <div className="alert"><span className="tag">退回原因</span> {pr.rejectNote}</div>}

      {pr.status !== 'REJECTED' && pr.status !== 'APPROVED' && (
        <div className="panel scroll"><table>
          <thead><tr><th>會計科目</th><th>品項</th><th className="n">數量</th><th>單位</th></tr></thead>
          <tbody>{[...byAcc].flatMap(([acc, ls]) => ls.map((l, i) => (
            <tr key={l.id}><td>{i === 0 ? acc : ''}</td><td>{l.name}{!l.productId && <span className="pill warn" style={{ marginLeft: 6 }}>臨時</span>}</td><td className="n">{l.qty}</td><td>{l.unit}</td></tr>
          )))}</tbody>
        </table></div>
      )}

      {pr.status === 'SUBMITTED' && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>第 02 步：據點主管核准</h2>
          {isManager ? (
            <>
              <form action={approvePrAction}>
                <input type="hidden" name="id" value={pr.id} />
                {temps.length > 0 && (
                  <div className="checks" style={{ marginBottom: 10 }}>
                    <span className="note" style={{ width: '100%' }}>臨時品項要不要順便加進可請購清單？</span>
                    {temps.map((l) => <label key={l.id}><input type="checkbox" name="catalog" value={l.id} defaultChecked />「{l.name}」加入 {l.account.name}</label>)}
                  </div>
                )}
                <button type="submit">核准</button>
              </form>
              <form action={rejectPrAction} className="row" style={{ marginTop: 12 }}>
                <input type="hidden" name="id" value={pr.id} />
                <input name="note" placeholder="退回原因（必填）" aria-label="退回原因" style={{ flex: 1, width: 'auto' }} />
                <button type="submit" className="ghost">退回補正</button>
              </form>
            </>
          ) : <p className="note">目前身份是 {actor?.name}，不是{DUTY.MANAGER}。可在頁首切換身份。</p>}
        </div>
      )}

      {pr.status === 'REJECTED' && (
        <form action={resubmitPrAction}>
          <h2>補正後重送</h2>
          <input type="hidden" name="id" value={pr.id} />
          <div className="panel grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(13em,1fr))', gap: 12 }}>
            <div><label htmlFor="neededBy">需求日</label><input id="neededBy" name="neededBy" type="date" defaultValue={day(pr.neededBy)} /></div>
            <div style={{ gridColumn: '1 / -1' }}><label htmlFor="basis">需求依據</label><input id="basis" name="basis" defaultValue={pr.basis ?? ''} /></div>
          </div>
          <ChecklistTable
            data={await checklistFor(pr.requesterId)}
            picked={new Map(pr.lines.filter((l) => l.productId).map((l) => [l.productId!, l.qty]))}
            temps={temps.map((l) => ({ name: l.name, accountId: l.accountId, qty: l.qty, unit: l.unit }))}
          />
          <p><button type="submit">重送核准</button></p>
        </form>
      )}

      {pr.status === 'APPROVED' && (
        <form action={createPoAction} className="panel">
          <h2 style={{ marginTop: 0 }}>第 03 步：開採購單（PO）</h2>
          <p className="note">每一項選供應商，送出後系統依供應商自動拆成多張 PO。單價預帶該供應商最近的報價。{!isClerk && ` 目前身份是 ${actor?.name}，不是${DUTY.PO_CLERK}，送出會被擋下。`}</p>
          <input type="hidden" name="prId" value={pr.id} />
          <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(13em,1fr))', gap: 12, marginBottom: 12 }}>
            <div><label htmlFor="expectedAt">預計到貨</label><input id="expectedAt" name="expectedAt" type="date" defaultValue={day(pr.neededBy)} /></div>
            <div style={{ gridColumn: 'span 2' }}><label htmlFor="note">備註（交期確認等）</label><input id="note" name="note" /></div>
          </div>
          <div className="scroll"><table>
            <thead><tr><th>品項</th><th className="n">數量</th><th>供應商</th><th className="n">單價 元</th></tr></thead>
            <tbody>{pr.lines.map((l) => {
              const quotes = l.product?.suppliers ?? [];
              const main = quotes.find((q) => q.preferred) ?? [...quotes].sort((a, b) => a.price - b.price)[0];
              const def = l.supplierId ?? main?.supplierId ?? '';
              const price = quotes.find((q) => q.supplierId === def)?.price;
              const quoted = new Set(quotes.map((q) => q.supplierId));
              return (
                <tr key={l.id}>
                  <td>{l.name}<div className="note">{l.account.name}</div></td><td className="n">{l.qty} {l.unit}</td>
                  <td>
                    <select name={`sup_${l.id}`} aria-label={`${l.name} 供應商`} defaultValue={def} required>
                      <option value="" disabled>選擇供應商</option>
                      {quotes.length > 0 && <optgroup label="有報價">{quotes.map((q) => <option key={q.supplierId} value={q.supplierId}>{q.supplier.name}（{q.price / 100} 元）</option>)}</optgroup>}
                      <optgroup label="其他供應商">{suppliers.filter((s) => !quoted.has(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
                      <option value="__new">＋ 新供應商…</option>
                    </select>
                    <input name={`supname_${l.id}`} aria-label={`${l.name} 新供應商名稱`} placeholder="新供應商名稱（選「新供應商」時填）" style={{ marginTop: 6 }} />
                  </td>
                  <td><input name={`price_${l.id}`} inputMode="decimal" aria-label={`${l.name} 單價`} required defaultValue={price != null ? String(price / 100) : ''} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <p><button type="submit">開 PO 並下訂</button></p>
        </form>
      )}

      {pr.orders.length > 0 && <>
        <h2>採購單</h2>
        <div className="cards">{pr.orders.map((o) => (
          <Link key={o.id} href={`/orders/${o.id}`} className="card"><b>{o.no}</b><div className="meta">{o.supplier.name}・{PO_STATUS[o.status]}</div></Link>
        ))}</div>
      </>}

      <h2>交接紀錄</h2>
      <FlowTimeline docs={[{ type: 'PR', id: pr.id }]} />
    </>
  );
}
