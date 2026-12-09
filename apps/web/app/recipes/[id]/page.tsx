import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { currentCostPerKg, dishCosts, loadRecipes, margin } from '@/lib/services';
import { explode } from '@/lib/recipes';
import { addRecipeLineAction, deleteRecipeLineAction } from '../../actions';
import { Flash, type SP } from '../../flash';
import { fmtYuan, fmtPct } from '@/lib/units';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';

export default async function RecipePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const r = await db.recipe.findUnique({ where: { id }, include: { lines: { include: { subRecipe: true } }, menuItems: true } });
  if (!r) notFound();
  const [items, recipes, cpk, costs, all] = await Promise.all([
    db.item.findMany({ orderBy: { name: 'asc' } }), loadRecipes(), currentCostPerKg(), dishCosts(), db.recipe.findMany({ where: { isDish: false } }),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));
  const lineCost = (l: (typeof r.lines)[number]) => {
    if (l.itemId) { const c = cpk.get(l.itemId); return c === undefined ? NaN : (c * l.grams) / (1 - l.lossRate) / 1000; }
    const sub = recipes.get(l.subRecipeId!)!;
    const subCost = costs.get(sub.id)?.cost ?? NaN;
    return (subCost * l.grams) / (1 - l.lossRate) / sub.yieldGrams;
  };
  const total = costs.get(r.id)?.cost ?? NaN;
  const mi = r.menuItems[0];
  const mg = mi && Number.isFinite(total) ? margin(mi.priceInclTax, total) : null;
  let note = '';
  try { explode(r.id, recipes); } catch (e) { note = (e as Error).message; }
  return (
    <>
      <FlowNav here="recipes" />
      <h1>{r.name}：{r.isDish ? '每份' : `每 ${(r.yieldGrams / 1000).toFixed(1)} kg`}成本 {Number.isFinite(total) ? fmtYuan(total, 1) : '—'} 元</h1>
      {mg && <p className="lede">售價 {fmtYuan(mi.priceInclTax)} 元（含稅），未稅 {fmtYuan(mg.net, 1)} 元，毛利 {fmtYuan(mg.gp, 1)} 元，毛利率 <b className="good">{fmtPct(mg.gpRate)}</b>，食材成本率 <b className={mg.foodCost > 0.35 ? 'bad' : ''}>{fmtPct(mg.foodCost)}</b>。</p>}
      <Flash sp={sp} />
      {note && <div className="flash err">{note}</div>}
      <div className="panel scroll"><table>
        <thead><tr><th>用料</th><th className="n">用量 g</th><th className="n">損耗</th><th className="n">元/kg</th><th className="n">成本</th><th /></tr></thead>
        <tbody>{r.lines.map((l) => {
          const c = lineCost(l);
          return (<tr key={l.id}>
            <td>{l.itemId ? name.get(l.itemId) : `${l.subRecipe?.name}（子食譜）`}</td><td className="n">{l.grams}</td><td className="n">{fmtPct(l.lossRate)}</td>
            <td className="n">{l.itemId ? (cpk.has(l.itemId) ? fmtYuan(cpk.get(l.itemId)!) : <span className="bad">無成本</span>) : '—'}</td>
            <td className="n">{Number.isFinite(c) ? fmtYuan(c, 1) : '—'}</td>
            <td><form action={deleteRecipeLineAction}><input type="hidden" name="id" value={l.id} /><input type="hidden" name="recipeId" value={r.id} /><button className="ghost" type="submit">移除</button></form></td>
          </tr>);
        })}</tbody></table></div>
      <h2>加入用料</h2>
      <form action={addRecipeLineAction} className="panel grid">
        <input type="hidden" name="recipeId" value={r.id} />
        <div><label htmlFor="ref">品項或子食譜</label><select id="ref" name="ref" required>
          <optgroup label="品項">{items.map((i) => <option key={i.id} value={`i:${i.id}`}>{i.name}</option>)}</optgroup>
          <optgroup label="子食譜">{all.filter((x) => x.id !== r.id).map((x) => <option key={x.id} value={`r:${x.id}`}>{x.name}</option>)}</optgroup>
        </select></div>
        <div><label htmlFor="grams">淨用量 g</label><input id="grams" name="grams" inputMode="numeric" required /></div>
        <div><label htmlFor="loss">處理損耗 %</label><input id="loss" name="loss" inputMode="decimal" defaultValue="0" /></div>
        <div><button type="submit">加入</button></div>
      </form>
    </>
  );
}
