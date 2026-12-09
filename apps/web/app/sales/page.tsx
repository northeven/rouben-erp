import { db } from '@/lib/db';
import { importSalesAction } from '../actions';
import { Flash, type SP } from '../flash';
import { fmtYuan, fmtKg } from '@/lib/units';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';

const SAMPLE = `單號,時間,品項代碼,數量,金額,通路
A0001,2026-12-08 18:32,BF01,2,760,DINE_IN
A0001,2026-12-08 18:32,SP01,1,160,DINE_IN`;

export default async function Sales({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const sales = await db.sale.findMany({ take: 30, orderBy: { at: 'desc' }, include: { lines: { include: { menuItem: true } } } });
  return (
    <>
      <FlowNav here="sales" />
      <h1>銷售匯入</h1>
      <p className="lede">貼上或上傳 POS 匯出的銷售明細。系統依食譜展開用料，先進先出從批號扣庫存，記下每筆的實際成本。同一張單號重複匯入會自動略過。之後可改成 POS API 即時串接。</p>
      <Flash sp={sp} />
      <form action={importSalesAction} className="panel">
        <label htmlFor="file">上傳 CSV</label><input id="file" type="file" name="file" accept=".csv,.txt,text/csv" />
        <p className="note">或直接貼上（需有標題列；欄位：單號、時間、品項代碼或品名、數量、金額，通路選填）：</p>
        <label htmlFor="csv" className="note">CSV 內容</label>
        <textarea id="csv" name="csv" placeholder={SAMPLE} />
        <p><button type="submit">匯入</button></p>
      </form>
      <h2>最近銷售</h2>
      <div className="panel scroll"><table>
        <thead><tr><th>單號</th><th>時間</th><th>通路</th><th>品項</th><th className="n">金額</th><th className="n">食材成本</th><th>扣料</th></tr></thead>
        <tbody>{sales.flatMap((s) => s.lines.map((l, i) => (
          <tr key={l.id}><td>{i === 0 ? s.posRef : ''}</td><td>{i === 0 ? s.at.toLocaleString('zh-TW') : ''}</td><td>{i === 0 ? s.channel : ''}</td>
            <td>{l.menuItem.name} × {l.qty}</td><td className="n">{fmtYuan(l.amount)}</td><td className="n">{fmtYuan(l.cost)}</td>
            <td className={l.shortGrams ? 'bad' : 'note'}>{l.shortGrams ? `庫存不足 ${fmtKg(l.shortGrams)} kg` : '已扣'}</td></tr>)))}
        </tbody></table></div>
    </>
  );
}
