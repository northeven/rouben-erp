import { db } from '@/lib/db';
import { receiveAction } from '../actions';
import { Flash, type SP } from '../flash';
import { fmtKg, fmtYuan } from '@/lib/units';

export const dynamic = 'force-dynamic';

export default async function Receive({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const [items, suppliers, recent] = await Promise.all([
    db.item.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
    db.supplier.findMany({ orderBy: { name: 'asc' } }),
    db.receiptLine.findMany({ take: 30, orderBy: { receipt: { at: 'desc' } }, include: { receipt: { include: { supplier: true } }, lot: true } }),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));
  return (
    <>
      <h1>驗收入庫</h1>
      <p className="lede">秤實收重量，系統依單據重量計價、把成本落在實收重量上，並產生批號。實收留空代表與單據相同。</p>
      <Flash sp={sp} />
      <form action={receiveAction} className="panel">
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
      <h2>最近進貨</h2>
      <div className="panel scroll"><table>
        <thead><tr><th>日期</th><th>供應商</th><th>品項</th><th className="n">單據 kg</th><th className="n">實收 kg</th><th className="n">元/kg</th><th>批號</th></tr></thead>
        <tbody>{recent.map((l) => (
          <tr key={l.id}>
            <td>{l.receipt.at.toLocaleDateString('zh-TW')}</td><td>{l.receipt.supplier.name}</td><td>{name.get(l.itemId)}</td>
            <td className="n">{fmtKg(l.docGrams)}</td>
            <td className={`n ${l.receivedGrams < l.docGrams ? 'bad' : ''}`}>{fmtKg(l.receivedGrams)}</td>
            <td className="n">{fmtYuan(l.pricePerKg)}</td><td>{l.lot?.code}</td>
          </tr>))}
        </tbody></table></div>
    </>
  );
}
