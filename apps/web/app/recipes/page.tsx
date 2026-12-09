import Link from 'next/link';
import { db } from '@/lib/db';
import { dishCosts } from '@/lib/services';
import { addRecipeAction } from '../actions';
import { Flash, type SP } from '../flash';
import { fmtYuan } from '@/lib/units';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';

export default async function Recipes({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const [recipes, costs] = await Promise.all([db.recipe.findMany({ include: { lines: true, menuItems: true }, orderBy: { name: 'asc' } }), dishCosts()]);
  return (
    <>
      <FlowNav here="recipes" />
      <h1>食譜</h1>
      <p className="lede">食譜用量以公克計，成本永遠引用每個品項最新一批的每公斤成本；邊角料用的是拆解後分到的成本。半成品（湯底、醬汁）可以當子食譜。</p>
      <Flash sp={sp} />
      <div className="panel scroll"><table>
        <thead><tr><th>名稱</th><th>類型</th><th className="n">用料數</th><th className="n">成本</th></tr></thead>
        <tbody>{recipes.map((r) => {
          const c = costs.get(r.id);
          return (<tr key={r.id}><td><Link href={`/recipes/${r.id}`}>{r.name}</Link></td><td>{r.isDish ? '菜色（每份）' : `半成品（每 ${(r.yieldGrams / 1000).toFixed(1)} kg）`}</td>
            <td className="n">{r.lines.length}</td><td className="n">{c && Number.isFinite(c.cost) ? `${fmtYuan(c.cost, 1)} 元` : '—'}{c?.missing.length ? <span className="bad"> 缺成本</span> : null}</td></tr>);
        })}</tbody></table></div>
      <h2>新增食譜</h2>
      <form action={addRecipeAction} className="panel grid">
        <div><label htmlFor="name">名稱</label><input id="name" name="name" required /></div>
        <div><label htmlFor="isDish">類型</label><select id="isDish" name="isDish" defaultValue="1"><option value="1">菜色（每份）</option><option value="0">半成品</option></select></div>
        <div><label htmlFor="price">售價（含稅，菜色用）</label><input id="price" name="price" inputMode="decimal" /></div>
        <div><label htmlFor="posCode">POS 品項代碼</label><input id="posCode" name="posCode" /></div>
        <div><label htmlFor="yieldKg">半成品一批產出 kg</label><input id="yieldKg" name="yieldKg" inputMode="decimal" /></div>
        <div><button type="submit">建立</button></div>
      </form>
    </>
  );
}
