import type { Contact, Receipt } from '@prisma/client';
import { signReceiptAction } from '@/app/actions';

type R = Receipt & { receivedBy: Contact | null; requester: Contact | null; manager: Contact | null };

/** 驗收三簽：正職收貨人、申請人、據點主管 */
export function Signs({ r, back }: { r: R; back: string }) {
  const btn = (as: 'requester' | 'manager', label: string) => (
    <form action={signReceiptAction}>
      <input type="hidden" name="id" value={r.id} /><input type="hidden" name="as" value={as} /><input type="hidden" name="back" value={back} />
      <button type="submit" className="ghost">{label}</button>
    </form>
  );
  return (
    <div className="sign">
      <span className={`pill ${r.receivedById ? 'ok' : ''}`}>收貨 {r.receivedBy?.name ?? '—'}</span>
      {r.requesterSignedAt ? <span className="pill ok">申請人 {r.requester?.name}</span> : <>{btn('requester', `申請人${r.requester ? ` ${r.requester.name}` : ''}簽收`)}</>}
      {r.managerSignedAt ? <span className="pill ok">主管 {r.manager?.name}</span> : btn('manager', '據點主管簽核')}
    </div>
  );
}
