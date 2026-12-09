import { db } from '@/lib/db';
import { fmtKg, fmtYuan, perKg } from '@/lib/units';
import { wasteAction } from '../actions';
import { Flash, type SP } from '../flash';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';
const KIND: Record<string, string> = { PRIMAL: '部位肉', CUT: '分切', TRIM: '邊角料', BYPRODUCT: '副產品', INGREDIENT: '食材' };

export default async function Stock({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const lots = await db.lot.findMany({
    where: { remainingGrams: { gt: 0 } }, include: { item: true, breakdownRun: { include: { inputLot: true } } },
    orderBy: [{ item: { kind: 'asc' } }, { expiresAt: 'asc' }],
  });
  const now = Date.now();
  const total = lots.reduce((a, l) => a + l.remainingCost, 0);
  return (
    <>
      <FlowNav here="stock" />
      <h1>庫存批號：{fmtYuan(total)} 元</h1>
      <p className="lede">每一批都有自己的成本與來源。分切產出的批號會標出它從哪一批部位肉拆出來，可一路追回供應商。</p>
      <Flash sp={sp} />
      <div className="panel scroll"><table>
        <thead><tr><th>類別</th><th>品項</th><th>批號</th><th>來源</th><th className="n">剩餘 kg</th><th className="n">元/kg</th><th className="n">價值</th><th className="n">到期</th><th /></tr></thead>
        <tbody>{lots.map((l) => {
          const days = l.expiresAt ? Math.ceil((l.expiresAt.getTime() - now) / 86400000) : null;
          return (<tr key={l.id}>
            <td><span className="tag">{KIND[l.item.kind]}</span></td><td>{l.item.name}</td><td>{l.code}</td>
            <td className="note">{l.breakdownRun ? `拆自 ${l.breakdownRun.inputLot.code}` : '進貨'}</td>
            <td className="n">{fmtKg(l.remainingGrams)}</td><td className="n">{fmtYuan(perKg(l.remainingCost, l.remainingGrams))}</td>
            <td className="n">{fmtYuan(l.remainingCost)}</td>
            <td className={`n ${days != null && days <= 2 ? 'bad' : ''}`}>{l.expiresAt ? `${l.expiresAt.toLocaleDateString('zh-TW')}${days != null && days <= 2 ? `（${days <= 0 ? '已過期' : `${days} 天`}）` : ''}` : '—'}</td>
            <td>{days != null && days <= 0 && <form action={wasteAction}><input type="hidden" name="id" value={l.id} /><button className="ghost" type="submit">報廢</button></form>}</td>
          </tr>);
        })}</tbody></table></div>
    </>
  );
}
