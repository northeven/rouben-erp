import Link from 'next/link';
import { notFound } from 'next/navigation';
import { db } from '@/lib/db';
import { getActor } from '@/lib/actor';
import { DUTY, hasDuty } from '@/lib/purchasing';
import { fmtYuan } from '@/lib/units';
import { FlowNav } from '@/components/flownav';
import { Flash, type SP } from '../../flash';
import { setAccountUsersAction, addProductAction, addProductSupplierAction, preferSupplierAction, toggleProductAction } from '../../actions';

export const dynamic = 'force-dynamic';

export default async function AccountPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: SP }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  const a = await db.account.findUnique({
    where: { id },
    include: { users: true, products: { orderBy: [{ active: 'desc' }, { name: 'asc' }], include: { item: true, suppliers: { include: { supplier: true }, orderBy: { price: 'asc' } } } } },
  });
  if (!a) notFound();
  const [actor, staff, items] = await Promise.all([
    getActor(),
    db.contact.findMany({ where: { roles: { has: 'EMPLOYEE' } }, orderBy: { createdAt: 'asc' } }),
    db.item.findMany({ orderBy: { name: 'asc' } }),
  ]);
  const isManager = hasDuty(actor, DUTY.MANAGER);
  const mine = new Set(a.users.map((u) => u.id));
  return (
    <>
      <FlowNav here="catalog" />
      <p><Link href="/catalog">← 會計科目</Link></p>
      <h1>{a.name}</h1>
      <p className="lede">{a.kind}・{a.purchasable ? '可請購' : '只走請款'}・可請購人員：{a.users.map((u) => u.name).join('、') || '未指定'}</p>
      <Flash sp={sp} />

      <h2>可請購商品（{a.products.filter((p) => p.active).length}）</h2>
      <div className="panel scroll"><table>
        <thead><tr><th>品項</th><th>單位</th><th>對應庫存</th><th>供應商報價（★ 主要）</th>{isManager && <th></th>}</tr></thead>
        <tbody>{a.products.map((p) => (
          <tr key={p.id} style={p.active ? undefined : { opacity: 0.5 }}>
            <td><b>{p.name}</b>{p.spec && <div className="note">{p.spec}</div>}{!p.active && <span className="pill">已停用</span>}</td>
            <td>{p.unit}</td><td>{p.item?.name ?? '—'}</td>
            <td>
              <div className="sign">{p.suppliers.map((s) => (
                isManager && !s.preferred ? (
                  <form key={s.id} action={preferSupplierAction}>
                    <input type="hidden" name="id" value={s.id} /><input type="hidden" name="productId" value={p.id} /><input type="hidden" name="accountId" value={a.id} />
                    <button type="submit" className="chip" title="設為主要供應商">{s.supplier.name} {fmtYuan(s.price)}</button>
                  </form>
                ) : <span key={s.id} className={`chip ${s.preferred ? 'pref' : ''}`}>{s.preferred && '★ '}{s.supplier.name} {fmtYuan(s.price)}</span>
              ))}</div>
              {isManager && (
                <form action={addProductSupplierAction} className="row" style={{ marginTop: 6, flexWrap: 'nowrap' }}>
                  <input type="hidden" name="productId" value={p.id} /><input type="hidden" name="accountId" value={a.id} />
                  <input name="supplier" placeholder="供應商" aria-label={`${p.name} 供應商`} list="sups" />
                  <input name="price" placeholder="單價" aria-label={`${p.name} 單價`} inputMode="decimal" style={{ maxWidth: '7em' }} />
                  <button type="submit" className="ghost">報價</button>
                </form>
              )}
            </td>
            {isManager && <td><form action={toggleProductAction}><input type="hidden" name="id" value={p.id} /><button type="submit" className="ghost">{p.active ? '停用' : '啟用'}</button></form></td>}
          </tr>
        ))}</tbody>
      </table>{!a.products.length && <p className="note">還沒有商品。</p>}</div>
      <datalist id="sups">{(await db.contact.findMany({ where: { roles: { has: 'SUPPLIER' }, isOrg: true }, orderBy: { name: 'asc' } })).map((s) => <option key={s.id} value={s.name} />)}</datalist>

      {isManager ? <>
        <h2>直接加入商品</h2>
        <form action={addProductAction} className="panel">
          <input type="hidden" name="accountId" value={a.id} />
          <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(11em,1fr))', gap: 12 }}>
            <div><label htmlFor="p-name">品名</label><input id="p-name" name="name" required /></div>
            <div><label htmlFor="p-spec">規格</label><input id="p-spec" name="spec" /></div>
            <div><label htmlFor="p-unit">單位</label><input id="p-unit" name="unit" placeholder="個" /></div>
            <div><label htmlFor="p-item">對應庫存品項（食材）</label><select id="p-item" name="itemId" defaultValue=""><option value="">—</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
            <div><label htmlFor="p-sup">供應商</label><input id="p-sup" name="supplier" list="sups" /></div>
            <div><label htmlFor="p-price">單價 元</label><input id="p-price" name="price" inputMode="decimal" /></div>
          </div>
          <p><button type="submit">加入</button></p>
        </form>

        <h2>科目設定</h2>
        <form action={setAccountUsersAction} className="panel">
          <input type="hidden" name="id" value={a.id} />
          <div className="checks"><label><input type="checkbox" name="purchasable" value="1" defaultChecked={a.purchasable} />可請購</label></div>
          <fieldset style={{ border: 0, padding: 0, margin: '10px 0' }}>
            <legend className="note">可請購人員（只有勾選的人，請購清單才會出現這個科目）</legend>
            <div className="checks">{staff.map((s) => <label key={s.id}><input type="checkbox" name="users" value={s.id} defaultChecked={mine.has(s.id)} />{s.name}</label>)}</div>
          </fieldset>
          <div style={{ maxWidth: '16em' }}><label htmlFor="code">會計師科目代號（選填）</label><input id="code" name="code" defaultValue={a.code ?? ''} /></div>
          <p><button type="submit">儲存</button></p>
        </form>
      </> : <p className="note">新增商品請到 <Link href="/catalog#request">申請新增可請購商品</Link>，由{DUTY.MANAGER}核准。</p>}
    </>
  );
}
