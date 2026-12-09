import Link from 'next/link';
import { db } from '@/lib/db';
import { computeAlerts } from '@/lib/services';
import { nodeStatus } from '@/lib/status';
import { flowAlerts } from '@/lib/purchasing';
import { fmtYuan, fmtPct } from '@/lib/units';
import { FlowMap } from '@/components/flowmap';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const since = new Date(Date.now() - 7 * 86400000);
  const [flow, cost0, status, stock, sales] = await Promise.all([
    flowAlerts(),
    computeAlerts(),
    nodeStatus(),
    db.lot.aggregate({ _sum: { remainingCost: true }, where: { remainingGrams: { gt: 0 } } }),
    db.saleLine.aggregate({ _sum: { amount: true, cost: true }, where: { sale: { at: { gte: since } } } }),
  ]);
  const alerts = [...flow, ...cost0];
  const rev = (sales._sum.amount ?? 0) / 1.05, cost = sales._sum.cost ?? 0;
  return (
    <>
      <h1>功能地圖</h1>
      <p className="lede">從請購到銷售，每個功能怎麼接在一起。點圖示進入功能，紅色數字是等你處理的事。</p>
      <FlowMap status={status} />
      <div className="figs">
        <div className="fig"><div className="k">近 7 天營收（未稅）</div><div className="v">{fmtYuan(rev)} 元</div></div>
        <div className="fig"><div className="k">近 7 天食材成本</div><div className="v">{fmtYuan(cost)} 元</div></div>
        <div className="fig"><div className="k">近 7 天毛利率</div><div className="v good">{rev ? fmtPct((rev - cost) / rev) : '—'}</div></div>
        <div className="fig"><div className="k">庫存價值</div><div className="v">{fmtYuan(stock._sum.remainingCost ?? 0)} 元</div></div>
      </div>
      <h2>{alerts.length ? `有 ${alerts.length} 件事需要你看` : '目前沒有異常'}</h2>
      {alerts.map((a, i) => (
        <div className="alert" key={i}>
          <span className="tag">{a.kind}</span> <b>{a.title}</b>{a.body} {a.href && <Link href={a.href}>查看</Link>}
        </div>
      ))}
    </>
  );
}
