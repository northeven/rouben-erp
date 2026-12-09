import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { PO_STATUS } from '@/lib/contacts';
import { fmtKg, fmtYuan } from '@/lib/units';
import { FlowNav } from '@/components/flownav';
import { FlowTimeline } from '@/components/timeline';
import { Signs } from '@/components/signs';
import { Flash, type SP } from '../../flash';
import { receivePoAction } from '../../actions';

export const dynamic = 'force-dynamic';

const q = (x: number) => +x.toFixed(3);

export default async function OrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const po = await db.purchaseOrder.findUnique({
    where: { id },
    include: {
      supplier: true, buyer: true, lines: { orderBy: { id: 'asc' }, include: { account: true } }, pr: { include: { requester: true } },
      receipts: { orderBy: { at: 'asc' }, include: { receivedBy: true, requester: true, manager: true, lines: { include: { lot: true } } } },
    },
  });
  if (!po) notFound();
  const names = new Map(po.lines.map((l) => [l.id, l.name]));
  const open = po.status === 'ORDERED' || po.status === 'PARTIAL';
  const total = po.lines.reduce((a, l) => a + l.qty * l.unitPrice, 0);
  return (
    <>
      <FlowNav here="orders" />
      <p><Link href="/orders">← 採購單</Link></p>
      <h1>{po.no}　<Link href={`/contacts/${po.supplier.id}`}>{po.supplier.name}</Link></h1>
      <p className="lede">
        <span className={`pill ${po.status === 'PARTIAL' ? 'warn' : po.status === 'RECEIVED' ? 'ok' : ''}`}>{PO_STATUS[po.status]}</span>　
        {po.pr && <>請購 <Link href={`/requests/${po.pr.id}`}>{po.pr.no}</Link>（{po.pr.dept ? `${po.pr.dept}，` : ''}{po.pr.requester.name}）・</>}
        開單 {po.buyer?.name ?? '—'}・預計到貨 {po.expectedAt?.toLocaleDateString('zh-TW') ?? '—'}・金額 {fmtYuan(total)} 元
      </p>
      {po.note && <p>備註：{po.note}</p>}
      <Flash sp={sp} />

      {open ? (
        <form action={receivePoAction} className="panel">
          <h2 style={{ marginTop: 0 }}>第 04 步：到貨點收</h2>
          <p className="note">依 PO 逐項點收。食材秤實收重量；單據重量與實收不同時，成本依單據計價、落在實收重量上。收貨人是目前身份，送出即簽第一簽。</p>
          <input type="hidden" name="poId" value={po.id} />
          <div className="row" style={{ marginBottom: 12 }}>
            <div style={{ flex: '1 1 12em' }}><label htmlFor="docNo">廠商單號</label><input id="docNo" name="docNo" /></div>
            <div style={{ flex: '2 1 18em' }}><label htmlFor="note">差異說明</label><input id="note" name="note" placeholder="例如：牛小排少 0.5kg，已請廠商補" /></div>
          </div>
          <div className="scroll"><table>
            <thead><tr><th>品項</th><th className="n">訂購</th><th className="n">已收</th><th className="n">單據數量</th><th className="n">實收數量</th><th className="n">單價 元</th></tr></thead>
            <tbody>{po.lines.map((l) => {
              // 秤重品項 1% 內視為到齊，不再預填剩餘量
              const done = l.receivedQty >= l.qty * (l.unit === 'kg' ? 0.99 : 1);
              const rest = done ? 0 : Math.max(0, q(l.qty - l.receivedQty));
              return (
                <tr key={l.id}>
                  <td>{l.name}<span className="note">（{l.unit}）</span>{l.account && <div className="note">{l.account.name}</div>}</td><td className="n">{q(l.qty)}</td><td className="n">{q(l.receivedQty)}{done && l.receivedQty > 0 && <span className="pill ok" style={{ marginLeft: 6 }}>到齊</span>}</td>
                  <td><input name={`doc_${l.id}`} inputMode="decimal" aria-label={`${l.name} 單據數量`} defaultValue={rest || ''} /></td>
                  <td><input name={`rec_${l.id}`} inputMode="decimal" aria-label={`${l.name} 實收數量`} placeholder="同單據" /></td>
                  <td><input name={`price_${l.id}`} inputMode="decimal" aria-label={`${l.name} 單價`} defaultValue={(l.unitPrice / 100).toString()} /></td>
                </tr>
              );
            })}</tbody>
          </table></div>
          <p className="note">實收留空代表與單據相同；這次沒到的品項，把單據數量清空。有差異或未到的品項，採購單會留在待到貨。</p>
          <p><button type="submit">收貨入庫</button></p>
        </form>
      ) : (
        <div className="panel scroll"><table>
          <thead><tr><th>品項</th><th className="n">訂購</th><th className="n">實收</th><th>單位</th><th className="n">單價</th></tr></thead>
          <tbody>{po.lines.map((l) => <tr key={l.id}><td>{l.name}</td><td className="n">{q(l.qty)}</td><td className="n">{q(l.receivedQty)}</td><td>{l.unit}</td><td className="n">{fmtYuan(l.unitPrice)}</td></tr>)}</tbody>
        </table></div>
      )}

      {po.receipts.length > 0 && <>
        <h2>驗收紀錄與簽核</h2>
        {po.receipts.map((r) => (
          <div key={r.id} className="panel">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <b>{r.at.toLocaleString('zh-TW', { hour12: false })}{r.docNo && `・單號 ${r.docNo}`}</b>
              <Signs r={r} back={`/orders/${po.id}`} />
            </div>
            {r.lines.length > 0 && (
              <div className="scroll"><table>
                <thead><tr><th>品項</th><th className="n">單據 kg</th><th className="n">實收 kg</th><th className="n">元/kg</th><th>批號</th></tr></thead>
                <tbody>{r.lines.map((l) => (
                  <tr key={l.id}><td>{names.get(l.poLineId ?? '')}</td><td className="n">{fmtKg(l.docGrams)}</td>
                    <td className={`n ${l.receivedGrams < l.docGrams ? 'bad' : ''}`}>{fmtKg(l.receivedGrams)}</td><td className="n">{fmtYuan(l.pricePerKg)}</td>
                    <td><Link href="/stock">{l.lot?.code}</Link></td></tr>
                ))}</tbody>
              </table></div>
            )}
            {r.note && <p className="note">{r.note}</p>}
          </div>
        ))}
      </>}

      <h2>交接紀錄</h2>
      <FlowTimeline docs={[...(po.pr ? [{ type: 'PR', id: po.pr.id }] : []), { type: 'PO', id: po.id }]} />
    </>
  );
}
