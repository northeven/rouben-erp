import Link from 'next/link';
import { db } from '@/lib/db';
import { getActor } from '@/lib/actor';
import { FlowNav } from '@/components/flownav';
import { PrLinesTable } from '@/components/pr-lines';
import { Flash, type SP } from '../../flash';
import { createPrAction } from '../../actions';

export const dynamic = 'force-dynamic';

export default async function NewRequest({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const [cats, items, actor] = await Promise.all([
    db.purchaseCategory.findMany({ orderBy: { sort: 'asc' }, include: { buyers: true } }),
    db.item.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
    getActor(),
  ]);
  const mine = cats.find((c) => c.buyers.some((b) => b.id === actor?.id));
  const tomorrow = new Date(Date.now() + 86400000 + 8 * 3600000).toISOString().slice(0, 10);
  return (
    <>
      <FlowNav here="requests" />
      <p><Link href="/requests">← 請購</Link></p>
      <h1>提出請購</h1>
      <p className="lede">申請人：{actor?.name ?? '—'}。送出後交給據點主管核准，類別的採購人會負責後續開單。</p>
      <Flash sp={sp} />
      <form action={createPrAction} className="panel">
        <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(13em,1fr))', gap: 12, marginBottom: 12 }}>
          <div><label htmlFor="categoryId">類別</label>
            <select id="categoryId" name="categoryId" required defaultValue={mine?.id}>
              {cats.map((c) => <option key={c.id} value={c.id}>{c.name}（{c.buyers.map((b) => b.name).join('、') || '主管指定'}）</option>)}
            </select></div>
          <div><label htmlFor="neededBy">需求日</label><input id="neededBy" name="neededBy" type="date" required defaultValue={tomorrow} /></div>
          <div style={{ gridColumn: '1 / -1' }}><label htmlFor="basis">需求依據（盤點結果、活動、訂位…）</label><input id="basis" name="basis" placeholder="例如：週三盤點牛小排剩 3.2kg，週末訂位 45 桌" /></div>
        </div>
        <PrLinesTable items={items} />
        <p><button type="submit">送出請購</button></p>
      </form>
    </>
  );
}
