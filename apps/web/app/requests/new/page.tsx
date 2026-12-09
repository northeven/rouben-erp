import Link from 'next/link';
import { getActor } from '@/lib/actor';
import { checklistFor } from '@/lib/checklist';
import { DEPTS } from '@/lib/haloe';
import { FlowNav } from '@/components/flownav';
import { ChecklistTable } from '@/components/checklist';
import { Flash, type SP } from '../../flash';
import { createPrAction } from '../../actions';

export const dynamic = 'force-dynamic';

export default async function NewRequest({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await getActor();
  const data = actor ? await checklistFor(actor.id) : [];
  const tomorrow = new Date(Date.now() + 86400000).toLocaleDateString('sv-SE');
  return (
    <>
      <FlowNav here="requests" />
      <p><Link href="/requests">← 請購</Link></p>
      <h1>提出請購</h1>
      <p className="lede">{actor?.name}，以下是你負責的會計科目底下可請購的品項。勾選並填數量，送出後交給據點主管核准。清單上沒有的東西，可以用臨時品項，或<Link href="/catalog#request">申請新增可請購商品</Link>。</p>
      <Flash sp={sp} />
      <form action={createPrAction}>
        <div className="panel grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(13em,1fr))', gap: 12 }}>
          <div><label htmlFor="dept">申請部門</label><select id="dept" name="dept">{DEPTS.map((d) => <option key={d}>{d}</option>)}</select></div>
          <div><label htmlFor="neededBy">需求日</label><input id="neededBy" name="neededBy" type="date" required defaultValue={tomorrow} /></div>
          <div style={{ gridColumn: '1 / -1' }}><label htmlFor="basis">需求依據（盤點結果、活動、訂位…）</label><input id="basis" name="basis" placeholder="例如：週三盤點牛小排剩 3.2kg，週末訂位 45 桌" /></div>
        </div>
        <ChecklistTable data={data} />
        <p><button type="submit">送出請購</button></p>
      </form>
    </>
  );
}
