import Link from 'next/link';
import type { Checklist } from '@/lib/checklist';
import { fmtYuan } from '@/lib/units';

/** 請購勾選清單：依科目 → 供應商分組。picked 用於補正重送時預先勾好 */
export function ChecklistTable({ data, picked = new Map(), temps = [] }: {
  data: Checklist; picked?: Map<string, number>; temps?: { name: string; accountId: string; qty: number; unit: string }[];
}) {
  if (!data.length) return <p className="note">你目前沒有可請購的會計科目。請據點主管到 <Link href="/catalog">會計科目</Link> 把你加進負責的科目。</p>;
  return (
    <>
      {data.map(({ account, groups }) => (
        <details key={account.id} className="panel acc" open={groups.length > 0}>
          <summary><b>{account.name}</b><span className="note">　{groups.reduce((a, [, ps]) => a + ps.length, 0)} 項</span></summary>
          {groups.length === 0 && <p className="note">這個科目還沒有可請購商品，可以用下方「臨時品項」或<Link href="/catalog">申請新增商品</Link>。</p>}
          {groups.map(([sup, ps]) => (
            <div key={sup} className="supgroup">
              <div className="supname">{sup}</div>
              <div className="scroll"><table className="cl">
                <colgroup><col style={{ width: 48 }} /><col /><col style={{ width: '9em' }} /><col style={{ width: '8em' }} /><col style={{ width: '8em' }} /><col style={{ width: '4em' }} /></colgroup>
                <thead><tr><th><span className="sr">勾選</span></th><th>品項</th><th className="n">上次單價</th><th className="n">目前庫存</th><th className="n">數量</th><th>單位</th></tr></thead>
                <tbody>{ps.map((p) => (
                  <tr key={p.id}>
                    <td><input type="checkbox" name="pick" value={p.id} aria-label={`勾選 ${p.name}`} defaultChecked={picked.has(p.id)} className="tick" /></td>
                    <td>{p.name}{p.spec && <span className="note">　{p.spec}</span>}</td>
                    <td className="n">{p.main ? `${fmtYuan(p.main.price)}／${p.unit}` : '—'}</td>
                    <td className="n">{p.onHandKg == null ? '—' : `${p.onHandKg.toFixed(1)} kg`}</td>
                    <td><input name={`qty_${p.id}`} inputMode="decimal" aria-label={`${p.name} 數量`} defaultValue={picked.get(p.id) ?? ''} /></td>
                    <td>{p.unit}</td>
                  </tr>
                ))}</tbody>
              </table></div>
            </div>
          ))}
        </details>
      ))}
      <div className="panel">
        <b>臨時品項</b><span className="note">　清單上沒有的東西。核准時主管可以順手把它加進清單。</span>
        <div className="scroll"><table>
          <thead><tr><th>品名</th><th>會計科目</th><th className="n">數量</th><th>單位</th></tr></thead>
          <tbody>{[0, 1, 2].map((i) => (
            <tr key={i}>
              <td><input name={`tname${i}`} aria-label={`臨時品項 ${i + 1} 品名`} defaultValue={temps[i]?.name ?? ''} /></td>
              <td><select name={`tacc${i}`} aria-label={`臨時品項 ${i + 1} 科目`} defaultValue={temps[i]?.accountId ?? data[0].account.id}>{data.map(({ account }) => <option key={account.id} value={account.id}>{account.name}</option>)}</select></td>
              <td><input name={`tqty${i}`} inputMode="decimal" aria-label={`臨時品項 ${i + 1} 數量`} defaultValue={temps[i]?.qty ?? ''} /></td>
              <td><input name={`tunit${i}`} aria-label={`臨時品項 ${i + 1} 單位`} defaultValue={temps[i]?.unit ?? ''} placeholder="個" /></td>
            </tr>
          ))}</tbody>
        </table></div>
      </div>
    </>
  );
}
