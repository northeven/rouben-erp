import { db } from '@/lib/db';
import { addItemAction, addTemplateAction, updateItemAction, importItemsAction, importTemplatesAction } from '../actions';
import { ImportBox } from '@/components/import-box';
import { getActor } from '@/lib/actor';
import { hasDuty, DUTY } from '@/lib/purchasing';
import { Flash, type SP } from '../flash';
import { fmtPct } from '@/lib/units';
import { FlowNav } from '@/components/flownav';

export const dynamic = 'force-dynamic';
const KIND: [string, string][] = [['PRIMAL', '部位肉'], ['CUT', '分切主產品'], ['TRIM', '邊角料'], ['BYPRODUCT', '副產品'], ['INGREDIENT', '食材／配料']];

export default async function Items({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actor = await getActor();
  const isManager = hasDuty(actor, DUTY.MANAGER);
  const [items, templates] = await Promise.all([
    db.item.findMany({ orderBy: [{ kind: 'asc' }, { name: 'asc' }] }),
    db.breakdownTemplate.findMany({ include: { outputs: { orderBy: { sort: 'asc' } } } }),
  ]);
  const name = new Map(items.map((i) => [i.id, i.name]));
  const k = new Map(KIND);
  return (
    <>
      <FlowNav here="items" />
      <h1>品項設定</h1>
      <p className="lede">參考市價用於「依相對市價」分攤：好部位市價高，就分到較多成本。保存天數用來自動算到期日。</p>
      <Flash sp={sp} />
      <div className="panel scroll"><table>
        <thead><tr><th>品項</th><th>類別</th><th>參考市價 元/kg、保存天數</th></tr></thead>
        <tbody>{items.map((i) => (
          <tr key={i.id}><td>{i.name}</td><td><span className="tag">{k.get(i.kind)}</span></td>
            <td><form action={updateItemAction} className="row"><input type="hidden" name="id" value={i.id} />
              <input name="market" defaultValue={i.marketPerKg / 100} aria-label="參考市價" style={{ width: '7em' }} />
              <input name="shelf" defaultValue={i.shelfDays ?? ''} aria-label="保存天數" style={{ width: '5em' }} />
              <button className="ghost" type="submit">存</button></form></td></tr>))}
        </tbody></table></div>
      <h2>新增品項</h2>
      {isManager
        ? <ImportBox kind="items" action={importItemsAction}>一次新增或更新很多品項：下載範本、一列填一個品項後上傳。同名品項會更新類別、市價與保存天數。</ImportBox>
        : <p className="note">據點主管可以用 Excel 範本批次匯入品項與分切範本（在頁首切換身份）。</p>}
      <form action={addItemAction} className="panel grid">
        <div><label htmlFor="name">名稱</label><input id="name" name="name" required /></div>
        <div><label htmlFor="kind">類別</label><select id="kind" name="kind">{KIND.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></div>
        <div><label htmlFor="market">參考市價 元/kg</label><input id="market" name="market" inputMode="decimal" /></div>
        <div><label htmlFor="shelf">保存天數</label><input id="shelf" name="shelf" inputMode="numeric" /></div>
        <div><button type="submit">新增</button></div>
      </form>
      <h2>拆解範本</h2>
      <div className="panel">{templates.map((t) => (
        <p key={t.id}><b>{t.name}</b>：{name.get(t.inputItemId)} → {t.outputs.map((o) => `${name.get(o.itemId)} ${fmtPct(o.stdYield)}`).join('、')}</p>))}
      </div>
      {isManager && <ImportBox kind="breakdown" action={importTemplatesAction}>一列填一個產出（範本名稱、投入部位肉、產出品項、標準良率 %），同一範本填多列。還沒建立的產出品項會自動新增；同名範本會整個取代。</ImportBox>}
      <p className="note">或一次建立一個範本：</p>
      <form action={addTemplateAction} className="panel grid">
        <div><label htmlFor="tname">範本名稱</label><input id="tname" name="name" required /></div>
        <div><label htmlFor="input">投入部位肉</label><select id="input" name="input">{items.filter((i) => i.kind === 'PRIMAL').map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></div>
        {[0, 1, 2, 3, 4].map((n) => (
          <div key={n}><label htmlFor={`out${n}`}>{n === 0 ? '主產品' : `產出 ${n + 1}`}／標準良率 %</label>
            <div className="row"><select id={`out${n}`} name={`out${n}`} defaultValue="" style={{ flex: 2 }}><option value="">—</option>{items.filter((i) => i.kind !== 'PRIMAL' && i.kind !== 'INGREDIENT').map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select>
              <input name={`std${n}`} inputMode="decimal" aria-label="標準良率" style={{ flex: 1 }} /></div></div>))}
        <div><button type="submit">建立範本</button></div>
      </form>
    </>
  );
}
