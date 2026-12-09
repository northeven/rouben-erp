import Link from 'next/link';
import { db } from '@/lib/db';
import { computeAlerts } from '@/lib/services';
import { fmtYuan, fmtPct } from '@/lib/units';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const since = new Date(Date.now() - 7 * 86400000);
  const [alerts, stock, sales] = await Promise.all([
    computeAlerts(),
    db.lot.aggregate({ _sum: { remainingCost: true }, where: { remainingGrams: { gt: 0 } } }),
    db.saleLine.aggregate({ _sum: { amount: true, cost: true }, where: { sale: { at: { gte: since } } } }),
  ]);
  const rev = (sales._sum.amount ?? 0) / 1.05, cost = sales._sum.cost ?? 0;
  return (
    <>
      <h1>{alerts.length ? `有 ${alerts.length} 件事需要你看` : '目前沒有異常'}</h1>
      <p className="lede">系統比對進價、驗收重量、分切良率、菜色成本率與庫存效期，有異常就列在這裡。</p>
      <div className="figs">
        <div className="fig"><div className="k">近 7 天營收（未稅）</div><div className="v">{fmtYuan(rev)} 元</div></div>
        <div className="fig"><div className="k">近 7 天食材成本</div><div className="v">{fmtYuan(cost)} 元</div></div>
        <div className="fig"><div className="k">近 7 天毛利率</div><div className="v good">{rev ? fmtPct((rev - cost) / rev) : '—'}</div></div>
        <div className="fig"><div className="k">庫存價值</div><div className="v">{fmtYuan(stock._sum.remainingCost ?? 0)} 元</div></div>
      </div>
      {alerts.map((a, i) => (
        <div className="alert" key={i}>
          <span className="tag">{a.kind}</span> <b>{a.title}</b>{a.body} {a.href && <Link href={a.href}>查看</Link>}
        </div>
      ))}
    </>
  );
}
