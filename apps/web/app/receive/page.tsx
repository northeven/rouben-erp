import { db } from '@/lib/db';
import { receiveAction } from '../actions';
import { Flash, type SP } from '../flash';
import Link from 'next/link';
import { fmtKg, fmtYuan } from '@/lib/units';
import { PO_STATUS } from '@/lib/contacts';
import { FlowNav } from '@/components/flownav';
import { Signs } from '@/components/signs';

export const dynamic = 'force-dynamic';

export default async function Receive({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const [items, suppliers, recent, openPo, unsigned] = await Promise.all([
    db.item.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
    db.contact.findMany({ where: { roles: { has: 'SUPPLIER' }, isOrg: true }, orderBy: { name: 'asc' } }),
    db.receiptLine.findMany({ take: 30, orderBy: { receipt: { at: 'desc' } }, include: { receipt: { include: { supplier: true, po: true } }, lot: true } }),
    db.purchaseOrder.findMany({ where: { status: { in: ['ORDERED', 'PARTIAL'] } }, orderBy: { expectedAt: 'asc' }, include: { supplier: true, lines: true } }),
    db.receipt.findMany({
      where: { poId: { not: null }, OR: [{ requesterSignedAt: null }, { managerSignedAt: null }] }, orderBy: { at: 'desc' },
      include: { supplier: true, po: true, receivedBy: true, requester: true, manager: true },
    }),
  ]);
  const now = new Date();
  const name = new Map(items.map((i) => [i.id, i.name]));
  return (
    <>
      <FlowNav here="receive" />
      <h1>驗收入庫</h1>
      <p className="lede">到貨時打開對應的採購單點收：秤實收重量，系統依單據計價、把成本落在實收重量上，並產生批號。收齊三簽（收貨人、申請人、據點主管）才算完成驗收。</p>
      <Flash sp={sp} />
      <h2>待到貨的採購單（{openPo.length}）</h2>
      <div className="cards">
        {openPo.map((p) => {
          const late = p.expectedAt && p.expectedAt < now;
          return (
            <Link key={p.id} href={`/orders/${p.id}`} className="card">
              <b>{p.supplier.name}</b><span className="meta">　{p.no}</span>
              <div className="meta">{p.lines.map((l) => `${l.name} ${l.qty}${l.unit}`).join('、')}</div>
              <div style={{ marginTop: 6 }}><span className={`pill ${late || p.status === 'PARTIAL' ? 'warn' : ''}`}>{PO_STATUS[p.status]}・預計 {p.expectedAt?.toLocaleDateString('zh-TW') ?? '—'}</span></div>
            </Link>
          );
        })}
        {!openPo.length && <p className="note">沒有待到貨的採購單。</p>}
      </div>
      {unsigned.length > 0 && <>
        <h2>待簽核的驗收（{unsigned.length}）</h2>
        {unsigned.map((r) => (
          <div key={r.id} className="panel row" style={{ justifyContent: 'space-between' }}>
            <span><Link href={`/orders/${r.poId}`}>{r.po?.no}</Link>　{r.supplier.name}・{r.at.toLocaleDateString('zh-TW')}</span>
            <Signs r={r} back="/receive" />
          </div>
        ))}
      </>}
      <details className="panel" style={{ marginTop: 20 }}>
        <summary style={{ cursor: 'pointer', minHeight: 32 }}>沒有採購單的臨時進貨</summary>
        <p className="note">SOP 規定所有採購先開 PO。這裡只給臨時、緊急的進貨用，會留下「無採購單」的紀錄。</p>
      <form action={receiveAction}>
        <div className="row" style={{ marginBottom: 12 }}>
          <div style={{ flex: '1 1 14em' }}><label htmlFor="supplier">供應商</label><input id="supplier" name="supplier" list="sups" required /></div>
          <div style={{ flex: '1 1 10em' }}><label htmlFor="docNo">單號</label><input id="docNo" name="docNo" /></div>
        </div>
        <datalist id="sups">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist>
        <div className="scroll"><table>
          <thead><tr><th>品項</th><th className="n">單據 kg</th><th className="n">實收 kg</th><th className="n">單價 元/kg</th></tr></thead>
          <tbody>{[0, 1, 2, 3, 4, 5].map((i) => (
            <tr key={i}>
              <td><select name={`item${i}`} aria-label={`第 ${i + 1} 列品項`} defaultValue=""><option value="">—</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select></td>
              <td><input name={`doc${i}`} inputMode="decimal" aria-label="單據 kg" /></td>
              <td><input name={`rec${i}`} inputMode="decimal" aria-label="實收 kg" /></td>
              <td><input name={`price${i}`} inputMode="decimal" aria-label="單價" /></td>
            </tr>))}
          </tbody></table></div>
        <p><button type="submit">入庫</button></p>
        <p className="note">下一步：拍照辨識進貨單，自動帶出這張表。</p>
      </form>
      </details>
      <h2>最近進貨</h2>
      <div className="panel scroll"><table>
        <thead><tr><th>日期</th><th>採購單</th><th>供應商</th><th>品項</th><th className="n">單據 kg</th><th className="n">實收 kg</th><th className="n">元/kg</th><th>批號</th></tr></thead>
        <tbody>{recent.map((l) => (
          <tr key={l.id}>
            <td>{l.receipt.at.toLocaleDateString('zh-TW')}</td><td>{l.receipt.po ? <Link href={`/orders/${l.receipt.po.id}`}>{l.receipt.po.no}</Link> : <span className="pill warn">無 PO</span>}</td><td>{l.receipt.supplier.name}</td><td>{name.get(l.itemId)}</td>
            <td className="n">{fmtKg(l.docGrams)}</td>
            <td className={`n ${l.receivedGrams < l.docGrams ? 'bad' : ''}`}>{fmtKg(l.receivedGrams)}</td>
            <td className="n">{fmtYuan(l.pricePerKg)}</td><td>{l.lot?.code}</td>
          </tr>))}
        </tbody></table></div>
    </>
  );
}
