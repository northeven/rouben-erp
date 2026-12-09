import type { Item, PrLine } from '@prisma/client';

/** 請購品項表：食材從品項選（以 kg 計），設備、雜項直接打名稱與單位 */
export function PrLinesTable({ items, lines = [] }: { items: Item[]; lines?: PrLine[] }) {
  return (
    <div className="scroll"><table>
      <thead><tr><th>食材品項</th><th>或其他品名</th><th className="n">數量</th><th>單位</th></tr></thead>
      <tbody>{Array.from({ length: Math.max(6, lines.length + 2) }, (_, i) => {
        const l = lines[i];
        return (
          <tr key={i}>
            <td><select name={`item${i}`} aria-label={`第 ${i + 1} 列食材`} defaultValue={l?.itemId ?? ''}><option value="">—</option>{items.map((it) => <option key={it.id} value={it.id}>{it.name}</option>)}</select></td>
            <td><input name={`name${i}`} aria-label={`第 ${i + 1} 列其他品名`} defaultValue={l && !l.itemId ? l.name : ''} placeholder="例如：烤網、清潔劑" /></td>
            <td><input name={`qty${i}`} inputMode="decimal" aria-label="數量" defaultValue={l?.qty ?? ''} /></td>
            <td><input name={`unit${i}`} aria-label="單位" defaultValue={l && !l.itemId ? l.unit : ''} placeholder="食材為 kg" /></td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}
