import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { breakdownAction } from '../../actions';
import { Flash, type SP } from '../../flash';
import { fmtKg, fmtYuan, perKg } from '@/lib/units';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';

export default async function NewBreakdown({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const lot = await db.lot.findUnique({ where: { id: String(sp.lot ?? '') }, include: { item: true } });
  if (!lot) notFound();
  const template = sp.template
    ? await db.breakdownTemplate.findUnique({ where: { id: String(sp.template) }, include: { outputs: { orderBy: { sort: 'asc' } } } })
    : null;
  const items = await db.item.findMany({ where: { kind: { in: ['CUT', 'TRIM', 'BYPRODUCT'] } }, orderBy: { name: 'asc' } });
  const rows = template?.outputs.map((o) => ({ itemId: o.itemId, std: o.stdYield, main: o.isMain })) ?? [];
  while (rows.length < 6) rows.push({ itemId: '', std: NaN, main: rows.length === 0 });
  return (
    <>
      <FlowNav here="breakdown" />
      <h1>拆解：{lot.item.name}</h1>
      <p className="lede">批號 {lot.code}，剩 {fmtKg(lot.remainingGrams)} kg，{fmtYuan(perKg(lot.remainingCost, lot.remainingGrams))} 元/kg。{template ? `範本：${template.name}` : '自訂產出'}</p>
      <Flash sp={sp} />
      <form action={breakdownAction} className="panel">
        <input type="hidden" name="lotId" value={lot.id} />
        {template && <input type="hidden" name="templateId" value={template.id} />}
        <div className="row" style={{ marginBottom: 12 }}>
          <div><label htmlFor="inputKg">投入 kg</label><input id="inputKg" name="inputKg" inputMode="decimal" defaultValue={(lot.remainingGrams / 1000).toFixed(2)} required /></div>
          <div><label htmlFor="operator">分切師傅</label><input id="operator" name="operator" /></div>
          <div><label htmlFor="method">成本分攤法</label>
            <select id="method" name="method" defaultValue={template?.method ?? 'market'}>
              <option value="market">依相對市價（建議）</option><option value="weight">依重量平均</option>
              <option value="byproduct-fixed">副產品固定價</option><option value="byproduct-zero">副產品零成本</option>
            </select></div>
        </div>
        <div className="scroll"><table>
          <thead><tr><th>產出品項</th><th className="n">實秤 kg</th><th className="n">標準良率</th><th>主產品</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td><select name={`out${i}`} defaultValue={r.itemId} aria-label="產出品項"><option value="">—</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select></td>
              <td><input name={`kg${i}`} inputMode="decimal" aria-label="實秤 kg" /></td>
              <td className="n">{Number.isNaN(r.std) ? '—' : `${(r.std * 100).toFixed(1)}%`}<input type="hidden" name={`std${i}`} value={Number.isNaN(r.std) ? '' : r.std} /></td>
              <td><input type="checkbox" name={`main${i}`} value="1" defaultChecked={r.main} aria-label="主產品" style={{ width: 24, minHeight: 24 }} /></td>
            </tr>))}
          </tbody></table></div>
        <p className="note">投入減去產出合計就是損耗。邊角料的參考市價在「品項設定」維護。</p>
        <p><button type="submit">完成拆解</button></p>
      </form>
    </>
  );
}
