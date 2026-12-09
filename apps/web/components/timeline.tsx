import { db } from '@/lib/db';

/** 交接紀錄：誰、何時、交給誰、期限、備註 */
export async function FlowTimeline({ docs }: { docs: { type: string; id: string }[] }) {
  const ev = await db.flowEvent.findMany({
    where: { OR: docs.map((d) => ({ docType: d.type, docId: d.id })) }, orderBy: { at: 'asc' }, include: { from: true, to: true },
  });
  const dt = (d: Date) => d.toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  if (!ev.length) return <p className="note">尚無紀錄。</p>;
  return (
    <ol className="timeline">
      {ev.map((e) => (
        <li key={e.id}>
          <div className="when">{dt(e.at)}・第 {e.step} 步</div>
          <div><b>{e.action}</b>　{e.from?.name ?? '—'}{e.to && <> → {e.to.name}</>}{e.dueAt && <span className="note">　期限 {dt(e.dueAt)}</span>}</div>
          {e.note && <div className="note">{e.note}</div>}
        </li>
      ))}
    </ol>
  );
}
