import type { Account, Contact } from '@prisma/client';
import { ROLES, DUTIES } from '@/lib/contacts';

export function ContactFields({ c, orgs, accounts, mine = [] }: { c?: Contact; orgs: { id: string; name: string }[]; accounts?: Account[]; mine?: string[] }) {
  return (
    <>
      <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(13em,1fr))', gap: 12 }}>
        <div><label htmlFor="name">名稱</label><input id="name" name="name" required defaultValue={c?.name} /></div>
        <div><label htmlFor="phone">電話</label><input id="phone" name="phone" inputMode="tel" defaultValue={c?.phone ?? ''} /></div>
        <div><label htmlFor="lineId">LINE</label><input id="lineId" name="lineId" defaultValue={c?.lineId ?? ''} /></div>
        <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" defaultValue={c?.email ?? ''} /></div>
        <div><label htmlFor="orgId">所屬公司</label>
          <select id="orgId" name="orgId" defaultValue={c?.orgId ?? ''}><option value="">—</option>{orgs.filter((o) => o.id !== c?.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select>
        </div>
      </div>
      <fieldset style={{ border: 0, padding: 0, margin: '14px 0 0' }}>
        <legend className="note">身份（可複選）</legend>
        <div className="checks">
          <label><input type="checkbox" name="isOrg" value="1" defaultChecked={c?.isOrg} />這是公司／單位</label>
          {ROLES.map(([k, t]) => <label key={k}><input type="checkbox" name="roles" value={k} defaultChecked={c?.roles.includes(k)} />{t}</label>)}
        </div>
      </fieldset>
      <fieldset style={{ border: 0, padding: 0, margin: '10px 0 0' }}>
        <legend className="note">職務（員工用，決定誰能核准、開 PO、簽核）</legend>
        <div className="checks">{DUTIES.map((d) => <label key={d}><input type="checkbox" name="duties" value={d} defaultChecked={c?.duties.includes(d)} />{d}</label>)}</div>
      </fieldset>
      {accounts && (
        <fieldset style={{ border: 0, padding: 0, margin: '10px 0 0' }}>
          <legend className="note">可請購的會計科目（權限：請購清單只會出現這些科目的商品）</legend>
          <input type="hidden" name="hasAccounts" value="1" />
          <div className="checks">{accounts.map((a) => <label key={a.id}><input type="checkbox" name="accounts" value={a.id} defaultChecked={mine.includes(a.id)} />{a.name}</label>)}</div>
        </fieldset>
      )}
      <div style={{ marginTop: 12 }}><label htmlFor="note">備註</label><input id="note" name="note" defaultValue={c?.note ?? ''} /></div>
    </>
  );
}
