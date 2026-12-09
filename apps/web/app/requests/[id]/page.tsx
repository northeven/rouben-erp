import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { getActor } from '@/lib/actor';
import { DUTY, hasDuty } from '@/lib/purchasing';
import { PR_STATUS, PO_STATUS } from '@/lib/contacts';
import { FlowNav } from '@/components/flownav';
import { FlowTimeline } from '@/components/timeline';
import { PrLinesTable } from '@/components/pr-lines';
import { Flash, type SP } from '../../flash';
import { approvePrAction, rejectPrAction, resubmitPrAction, createPoAction } from '../../actions';
import { fmtYuan } from '@/lib/units';

export const dynamic = 'force-dynamic';

export default async function RequestPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const pr = await db.purchaseRequest.findUnique({
    where: { id }, include: { category: true, requester: true, buyer: true, approver: true, lines: { orderBy: { id: 'asc' } }, orders: { include: { supplier: true } } },
  });
  if (!pr) notFound();
  const [actor, items, suppliers] = await Promise.all([
    getActor(),
    db.item.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
    db.contact.findMany({ where: { roles: { has: 'SUPPLIER' }, isOrg: true }, orderBy: { name: 'asc' } }),
  ]);
  // 上次進價當預設單價
  const last = await db.receiptLine.findMany({ where: { itemId: { in: pr.lines.flatMap((l) => (l.itemId ? [l.itemId] : [])) } }, orderBy: { receipt: { at: 'desc' } }, include: { receipt: true } });
  const lastPrice = new Map<string, { price: number; supplierId: string }>();
  for (const l of last) if (!lastPrice.has(l.itemId)) lastPrice.set(l.itemId, { price: l.pricePerKg, supplierId: l.receipt.supplierId });
  const guessSupplier = pr.lines.map((l) => l.itemId && lastPrice.get(l.itemId)?.supplierId).find(Boolean) || '';
  const isManager = hasDuty(actor, DUTY.MANAGER), isClerk = hasDuty(actor, DUTY.PO_CLERK);
  const tomorrow = (pr.neededBy ?? new Date(Date.now() + 86400000)).toISOString().slice(0, 10);
  return (
    <>
      <FlowNav here="requests" />
      <p><Link href="/requests">← 請購</Link></p>
      <h1>{pr.no}　{pr.category.name}</h1>
      <p className="lede">
        <span className={`pill ${pr.status === 'REJECTED' ? 'warn' : pr.status === 'ORDERED' ? 'ok' : ''}`}>{PR_STATUS[pr.status]}</span>　
        申請人 <Link href={`/contacts/${pr.requester.id}`}>{pr.requester.name}</Link>・採購人 {pr.buyer?.name ?? '—'}・需求日 {pr.neededBy?.toLocaleDateString('zh-TW') ?? '—'}
        {pr.approver && <>・{pr.status === 'REJECTED' ? '退回' : '核准'}：{pr.approver.name}</>}
      </p>
      <Flash sp={sp} />
      {pr.basis && <p>需求依據：{pr.basis}</p>}
      {pr.rejectNote && <div className="alert"><span className="tag">退回原因</span> {pr.rejectNote}</div>}

      {pr.status !== 'REJECTED' && (
        <div className="panel scroll"><table>
          <thead><tr><th>品項</th><th className="n">數量</th><th>單位</th></tr></thead>
          <tbody>{pr.lines.map((l) => <tr key={l.id}><td>{l.name}</td><td className="n">{l.qty}</td><td>{l.unit}</td></tr>)}</tbody>
        </table></div>
      )}

      {pr.status === 'SUBMITTED' && (
        <div className="panel">
          <h2 style={{ marginTop: 0 }}>第 02 步：據點主管核准</h2>
          {isManager ? (
            <div className="row">
              <form action={approvePrAction}><input type="hidden" name="id" value={pr.id} /><button type="submit">核准</button></form>
              <form action={rejectPrAction} className="row" style={{ flex: '1 1 20em' }}>
                <input type="hidden" name="id" value={pr.id} />
                <input name="note" placeholder="退回原因（必填）" aria-label="退回原因" style={{ flex: 1, width: 'auto' }} />
                <button type="submit" className="ghost">退回補正</button>
              </form>
            </div>
          ) : <p className="note">目前身份是 {actor?.name}，不是{DUTY.MANAGER}。可在頁首切換身份。</p>}
        </div>
      )}

      {pr.status === 'REJECTED' && (
        <form action={resubmitPrAction} className="panel">
          <h2 style={{ marginTop: 0 }}>補正後重送</h2>
          <input type="hidden" name="id" value={pr.id} />
          <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(13em,1fr))', gap: 12, marginBottom: 12 }}>
            <div><label htmlFor="neededBy">需求日</label><input id="neededBy" name="neededBy" type="date" defaultValue={tomorrow} /></div>
            <div style={{ gridColumn: '1 / -1' }}><label htmlFor="basis">需求依據</label><input id="basis" name="basis" defaultValue={pr.basis ?? ''} /></div>
          </div>
          <PrLinesTable items={items} lines={pr.lines} />
          <p><button type="submit">重送核准</button></p>
        </form>
      )}

      {pr.status === 'APPROVED' && (
        <form action={createPoAction} className="panel">
          <h2 style={{ marginTop: 0 }}>第 03 步：開採購單（PO）</h2>
          {!isClerk && <p className="note">目前身份是 {actor?.name}，不是{DUTY.PO_CLERK}，送出會被擋下。可在頁首切換身份。</p>}
          <input type="hidden" name="prId" value={pr.id} />
          <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(13em,1fr))', gap: 12, marginBottom: 12 }}>
            <div><label htmlFor="supplierId">供應商</label>
              <select id="supplierId" name="supplierId" defaultValue={guessSupplier}><option value="">（新供應商，填右邊）</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
            <div><label htmlFor="supplierName">新供應商名稱</label><input id="supplierName" name="supplierName" /></div>
            <div><label htmlFor="expectedAt">預計到貨</label><input id="expectedAt" name="expectedAt" type="date" defaultValue={tomorrow} /></div>
            <div><label htmlFor="note">備註（交期確認等）</label><input id="note" name="note" /></div>
          </div>
          <div className="scroll"><table>
            <thead><tr><th>品項</th><th className="n">數量</th><th>單位</th><th className="n">單價 元／單位</th></tr></thead>
            <tbody>{pr.lines.map((l) => (
              <tr key={l.id}><td>{l.name}</td><td className="n">{l.qty}</td><td>{l.unit}</td>
                <td><input name={`price_${l.id}`} inputMode="decimal" aria-label={`${l.name} 單價`} required defaultValue={l.itemId && lastPrice.has(l.itemId) ? fmtYuan(lastPrice.get(l.itemId)!.price).replace(/,/g, '') : ''} /></td></tr>
            ))}</tbody>
          </table></div>
          <p className="note">單價預設帶入上次進價。</p>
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
