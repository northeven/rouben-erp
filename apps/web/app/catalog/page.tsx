import Link from 'next/link';
import { db } from '@/lib/db';
import { getActor } from '@/lib/actor';
import { allowedAccounts, DUTY, hasDuty } from '@/lib/purchasing';
import { CATALOG_SAMPLE } from '@/lib/catalog';
import { FlowNav } from '@/components/flownav';
import { Flash, type SP } from '../flash';
import { importCatalogAction, requestProductAction, reviewProductRequestAction } from '../actions';

export const dynamic = 'force-dynamic';

export default async function Catalog({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await getActor();
  const [accounts, pending, history, mine, items] = await Promise.all([
    db.account.findMany({ orderBy: [{ purchasable: 'desc' }, { sort: 'asc' }, { name: 'asc' }], include: { users: true, _count: { select: { products: { where: { active: true } } } } } }),
    db.productRequest.findMany({ where: { status: 'PENDING' }, orderBy: { createdAt: 'asc' }, include: { requester: true, account: true } }),
    db.productRequest.findMany({ where: { status: { not: 'PENDING' } }, orderBy: { decidedAt: 'desc' }, take: 8, include: { requester: true, account: true, reviewer: true } }),
    actor ? allowedAccounts(db, actor.id) : Promise.resolve([]),
    db.item.findMany({ orderBy: { name: 'asc' } }),
  ]);
  const isManager = hasDuty(actor, DUTY.MANAGER);
  const buy = accounts.filter((a) => a.purchasable), claim = accounts.filter((a) => !a.purchasable);
  return (
    <>
      <FlowNav here="catalog" />
      <h1>會計科目與可請購商品</h1>
      <p className="lede">權限用會計科目控制：每個人只能請自己負責科目底下的商品。科目沿用費用總表的「請款目的」，之後憑證與付款也會帶同一個科目。</p>
      <Flash sp={sp} />

      {pending.length > 0 && <>
        <h2>待審核的新增商品申請（{pending.length}）</h2>
        {pending.map((r) => (
          <div key={r.id} className="panel">
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span><b>{r.name}</b>{r.spec && `（${r.spec}）`}　<span className="pill">{r.account.name}</span>　<span className="note">{r.requester.name} 申請・{r.unit}{r.supplierName && `・${r.supplierName}`}{r.price != null && ` ${r.price / 100} 元`}</span></span>
            </div>
            {r.reason && <p className="note" style={{ margin: '6px 0' }}>{r.reason}</p>}
            {isManager ? (
              <div className="row">
                <form action={reviewProductRequestAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="decision" value="approve" /><button type="submit">核准加入清單</button></form>
                <form action={reviewProductRequestAction} className="row" style={{ flex: '1 1 18em' }}>
                  <input type="hidden" name="id" value={r.id} /><input type="hidden" name="decision" value="reject" />
                  <input name="note" placeholder="退回原因（必填）" aria-label="退回原因" style={{ flex: 1, width: 'auto' }} />
                  <button type="submit" className="ghost">退回</button>
                </form>
              </div>
            ) : <p className="note">等{DUTY.MANAGER}審核。</p>}
          </div>
        ))}
      </>}

      <h2>可請購的科目（{buy.length}）</h2>
      <div className="cards">{buy.map((a) => (
        <Link key={a.id} href={`/catalog/${a.id}`} className="card">
          <b>{a.name}</b>{a.code && <span className="meta">　{a.code}</span>}
          <div className="meta">{a.kind}・{a._count.products} 項商品</div>
          <div className="meta">{a.users.length ? a.users.map((u) => u.name).join('、') : <span className="bad">尚未指定人員</span>}</div>
        </Link>
      ))}</div>

      <h2 id="request">申請新增可請購商品</h2>
      <form action={requestProductAction} className="panel">
        <p className="note" style={{ marginTop: 0 }}>清單上沒有、之後會常買的東西，從這裡申請。據點主管核准後就會出現在該科目的請購清單。</p>
        {mine.length ? (
          <div className="grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(12em,1fr))', gap: 12 }}>
            <div><label htmlFor="r-acc">會計科目</label><select id="r-acc" name="accountId">{mine.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
            <div><label htmlFor="r-name">商品名稱</label><input id="r-name" name="name" required /></div>
            <div><label htmlFor="r-spec">規格</label><input id="r-spec" name="spec" placeholder="例如：LED 12W" /></div>
            <div><label htmlFor="r-unit">單位</label><input id="r-unit" name="unit" placeholder="個、箱、包、kg" /></div>
            <div><label htmlFor="r-sup">建議供應商</label><input id="r-sup" name="supplier" /></div>
            <div><label htmlFor="r-price">預估單價 元</label><input id="r-price" name="price" inputMode="decimal" /></div>
            <div><label htmlFor="r-item">若是食材，對應庫存品項</label><select id="r-item" name="itemId" defaultValue=""><option value="">不是食材</option>{items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
            <div style={{ gridColumn: '1 / -1' }}><label htmlFor="r-reason">為什麼需要</label><input id="r-reason" name="reason" placeholder="例如：新菜單要用、原本的規格停產" /></div>
          </div>
        ) : <p className="note">你目前沒有負責的會計科目，無法申請。</p>}
        {mine.length > 0 && <p><button type="submit">送出申請</button></p>}
      </form>
      {history.length > 0 && (
        <div className="panel scroll"><table>
          <thead><tr><th>商品</th><th>科目</th><th>申請人</th><th>結果</th></tr></thead>
          <tbody>{history.map((r) => (
            <tr key={r.id}><td>{r.name}</td><td>{r.account.name}</td><td>{r.requester.name}</td>
              <td><span className={`pill ${r.status === 'APPROVED' ? 'ok' : 'warn'}`}>{r.status === 'APPROVED' ? '已加入' : '退回'}</span>{r.reviewNote && <span className="note">　{r.reviewNote}</span>}</td></tr>
          ))}</tbody>
        </table></div>
      )}

      <h2>只走請款的科目（{claim.length}）</h2>
      <p className="note">薪資、房租、水電這類不需要請購，之後在請款（SOP 05–08）使用。要改成可請購，點進科目調整。</p>
      <div className="row" style={{ gap: 6 }}>{claim.map((a) => <Link key={a.id} href={`/catalog/${a.id}`} className="chip">{a.name}</Link>)}</div>

      {isManager && <>
        <h2>批次匯入（Excel／CSV）</h2>
        <form action={importCatalogAction} className="panel">
          <p className="note" style={{ marginTop: 0 }}>欄位：會計科目、採購品、規格、單位、供應商、單價、庫存品項、可請購人員（多人用頓號分隔）。從 Excel 複製貼上即可，同名商品會更新不會重複。</p>
          <div><label htmlFor="file">上傳 CSV</label><input id="file" name="file" type="file" accept=".csv,.txt" /></div>
          <div style={{ marginTop: 10 }}><label htmlFor="csv">或貼上</label><textarea id="csv" name="csv" placeholder={CATALOG_SAMPLE} /></div>
          <p><button type="submit">匯入</button></p>
        </form>
      </>}
    </>
  );
}
