import Link from 'next/link';
import { db } from '@/lib/db';
import { dishCosts, margin } from '@/lib/services';
import { updatePriceAction } from '../actions';
import { Flash, type SP } from '../flash';
import { fmtYuan, fmtPct } from '@/lib/units';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';

export default async function Menu({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const since = new Date(Date.now() - 28 * 86400000);
  const [menu, costs, sold] = await Promise.all([
    db.menuItem.findMany({ where: { active: true }, orderBy: { name: 'asc' } }), dishCosts(),
    db.saleLine.groupBy({ by: ['menuItemId'], _sum: { qty: true }, where: { sale: { at: { gte: since } } } }),
  ]);
  const qty = new Map(sold.map((s) => [s.menuItemId, s._sum.qty ?? 0]));
  const rows = menu.map((m) => {
    const c = costs.get(m.recipeId)?.cost ?? NaN;
    return { m, c, q: qty.get(m.id) ?? 0, ...margin(m.priceInclTax, Number.isFinite(c) ? c : 0) };
  });
  const totQ = rows.reduce((a, r) => a + r.q, 0);
  const avgGp = totQ ? rows.reduce((a, r) => a + r.gp * r.q, 0) / totQ : 0;
  const popT = rows.length ? 0.7 / rows.length : 0;
  const klass = (r: (typeof rows)[number]) => {
    if (!totQ) return '—';
    const hp = r.q / totQ >= popT, hg = r.gp >= avgGp;
    return hp && hg ? '明星' : hp ? '金牛' : hg ? '問題' : '瘦狗';
  };
  const gpSum = rows.reduce((a, r) => a + r.gp * r.q, 0), revSum = rows.reduce((a, r) => a + r.net * r.q, 0);
  return (
    <>
      <FlowNav here="menu" />
      <h1>{totQ ? `近 4 週菜單毛利 ${fmtYuan(gpSum)} 元，毛利率 ${fmtPct(gpSum / revSum)}` : '菜單毛利'}</h1>
      <p className="lede">成本從拆解單一路算上來，售價以未稅計。分類依近 4 週銷量與每份毛利：明星（好賣又好賺）、金牛（好賣但毛利低，考慮調價）、問題（好賺但不好賣，加強推薦）、瘦狗（考慮下架）。</p>
      <Flash sp={sp} />
      <div className="panel scroll"><table>
        <thead><tr><th>菜色</th><th className="n">售價</th><th className="n">成本</th><th className="n">毛利</th><th className="n">成本率</th><th className="n">4 週銷量</th><th>分類</th><th>調整售價／POS 代碼</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.m.id}>
            <td><Link href={`/recipes/${r.m.recipeId}`}>{r.m.name}</Link></td><td className="n">{fmtYuan(r.m.priceInclTax)}</td>
            <td className="n">{Number.isFinite(r.c) ? fmtYuan(r.c, 1) : '—'}</td><td className="n">{fmtYuan(r.gp, 1)}</td>
            <td className={`n ${r.foodCost > 0.35 ? 'bad' : ''}`}>{fmtPct(r.foodCost)}</td><td className="n">{r.q}</td><td><span className="tag">{klass(r)}</span></td>
            <td><form action={updatePriceAction} className="row"><input type="hidden" name="id" value={r.m.id} />
              <input name="price" defaultValue={r.m.priceInclTax / 100} inputMode="decimal" aria-label="售價" style={{ width: '6em' }} />
              <input name="posCode" defaultValue={r.m.posCode ?? ''} aria-label="POS 代碼" style={{ width: '7em' }} />
              <button className="ghost" type="submit">存</button></form></td>
          </tr>))}</tbody></table></div>
    </>
  );
}
