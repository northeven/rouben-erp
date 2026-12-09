import Link from 'next/link';
import { db } from '@/lib/db';
import { Flash, type SP } from '../flash';
import { fmtKg, fmtYuan, fmtPct, perKg } from '@/lib/units';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';

export default async function Breakdown({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const [lots, templates, runs, items] = await Promise.all([
    db.lot.findMany({ where: { remainingGrams: { gt: 0 }, item: { kind: 'PRIMAL' } }, include: { item: true }, orderBy: { createdAt: 'asc' } }),
    db.breakdownTemplate.findMany(),
    db.breakdownRun.findMany({ take: 20, orderBy: { at: 'desc' }, include: { inputLot: { include: { item: true } }, outputs: { include: { item: true }, orderBy: { code: 'asc' } } } }),
    db.item.findMany(),
  ]);
  return (
    <>
      <FlowNav here="breakdown" />
      <h1>分切拆解</h1>
      <p className="lede">選一批部位肉開拆解單。師傅秤出每個產出的重量，成本依分攤法分到每個產出批號，邊角料也帶著成本入庫。</p>
      <Flash sp={sp} />
      <h2>可拆解的部位肉</h2>
      <div className="panel scroll"><table>
        <thead><tr><th>批號</th><th>品項</th><th className="n">剩餘 kg</th><th className="n">元/kg</th><th>拆解範本</th></tr></thead>
        <tbody>{lots.map((l) => {
          const ts = templates.filter((t) => t.inputItemId === l.itemId);
          return (
            <tr key={l.id}>
              <td>{l.code}</td><td>{l.item.name}</td><td className="n">{fmtKg(l.remainingGrams)}</td>
              <td className="n">{fmtYuan(perKg(l.remainingCost, l.remainingGrams))}</td>
              <td className="row">{ts.map((t) => <Link key={t.id} href={`/breakdown/new?lot=${l.id}&template=${t.id}`}>{t.name}</Link>)}
                <Link href={`/breakdown/new?lot=${l.id}`}>自訂</Link></td>
            </tr>);
        })}{!lots.length && <tr><td colSpan={5} className="note">沒有庫存中的部位肉，先到驗收入庫。</td></tr>}
        </tbody></table></div>
      <h2>最近拆解單</h2>
      {runs.map((r) => {
        const ys = r.yields as { itemId: string; grams: number; stdYield: number | null }[];
        const loss = r.inputGrams - ys.reduce((a, y) => a + y.grams, 0);
        return (
          <div className="panel" key={r.id}>
            <div className="row"><b>{r.inputLot.item.name}</b><span className="note">{r.inputLot.code}・{r.at.toLocaleString('zh-TW')}{r.operator ? `・${r.operator}` : ''}・投入 {fmtKg(r.inputGrams)} kg・{fmtYuan(r.inputCost)} 元</span></div>
            <div className="scroll"><table>
              <thead><tr><th>產出</th><th className="n">kg</th><th className="n">良率</th><th className="n">標準</th><th className="n">分攤成本</th><th className="n">元/kg</th></tr></thead>
              <tbody>{r.outputs.map((o) => {
                const y = ys.find((x) => x.itemId === o.itemId);
                const ratio = o.grams / r.inputGrams;
                return (<tr key={o.id}><td>{o.item.name} <span className="note">{o.code}</span></td><td className="n">{fmtKg(o.grams)}</td>
                  <td className={`n ${y?.stdYield != null && ratio < y.stdYield - 0.01 ? 'bad' : ''}`}>{fmtPct(ratio)}</td>
                  <td className="n">{y?.stdYield != null ? fmtPct(y.stdYield) : '—'}</td><td className="n">{fmtYuan(o.cost)}</td><td className="n"><b>{fmtYuan(perKg(o.cost, o.grams))}</b></td></tr>);
              })}
              <tr><td>損耗</td><td className="n">{fmtKg(loss)}</td><td className="n">{fmtPct(loss / r.inputGrams)}</td><td /><td className="n">0</td><td /></tr>
              </tbody></table></div>
          </div>);
      })}
      <p className="note">共 {items.length} 個品項。範本在「品項設定」建立。</p>
    </>
  );
}
