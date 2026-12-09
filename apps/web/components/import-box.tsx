import { TEMPLATE_KINDS, type TemplateKind } from '@/lib/templates';

/** 批次匯入：下載 Excel 範本 → 填好上傳（也可以從 Excel 直接複製貼上）。 */
export function ImportBox({ kind, action, children }: { kind: TemplateKind; action: (fd: FormData) => Promise<void>; children?: React.ReactNode }) {
  return (
    <form action={action} className="panel">
      {children && <p className="note" style={{ marginTop: 0 }}>{children}</p>}
      <p className="row" style={{ marginTop: 0 }}>
        <a className="button ghost" href={`/templates/${kind}`} download={`${TEMPLATE_KINDS[kind]}.xlsx`}>下載 Excel 範本</a>
        <span className="note">{TEMPLATE_KINDS[kind]}・含欄位說明與下拉選單</span>
      </p>
      <div><label htmlFor={`file-${kind}`}>上傳填好的檔案（.xlsx 或 .csv）</label>
        <input id={`file-${kind}`} name="file" type="file" accept=".xlsx,.csv,.txt" /></div>
      <details style={{ marginTop: 10 }}><summary className="note">或從 Excel 複製整個表格（含標題列）貼上</summary>
        <textarea name="csv" aria-label="貼上表格" style={{ marginTop: 6 }} /></details>
      <p><button type="submit">匯入</button></p>
    </form>
  );
}
