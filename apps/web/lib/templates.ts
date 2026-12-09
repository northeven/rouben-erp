/** 三種批次匯入的 Excel 範本：可請購商品、庫存品項、分切範本。下拉清單取自目前資料庫。 */
import { db } from './db';
import { buildTemplate } from './sheet';
import { KINDS, METHOD_LABELS } from './masterdata';

export const TEMPLATE_KINDS = {
  catalog: '可請購商品匯入範本',
  items: '庫存品項匯入範本',
  breakdown: '分切範本匯入範本',
} as const;
export type TemplateKind = keyof typeof TEMPLATE_KINDS;

const KIND_LABELS = KINDS.map((k) => k[1]);
const intro = (what: string) => [
  `在「填寫」工作表一列填一筆${what}。標題是橘色的欄位必填，滑鼠移到標題上會看到說明。`,
  '灰色斜體、第一欄以「例：」開頭的是範例列，匯入時會自動略過，可以留著或刪掉。',
  '名稱相同的資料會更新，不會重複新增。整份檔案只要有一列錯，就整批不匯入並列出錯誤，改好再上傳一次即可。',
];

export async function templateFile(kind: TemplateKind): Promise<Buffer> {
  if (kind === 'items') {
    return buildTemplate(TEMPLATE_KINDS.items, intro('庫存品項'), [
      { header: '品項名稱', required: true, width: 22, note: '庫存與成本計算用的品項，例如「美國無骨牛小排」。同名會更新。' },
      { header: '類別', required: true, list: KIND_LABELS, strict: true, note: `${KIND_LABELS.join('、')}。部位肉是進貨後拿去分切的整塊肉。` },
      { header: '參考市價 元/kg', width: 16, note: '依相對市價分攤成本時用：市價越高的產出分到越多成本。不填就不更改。' },
      { header: '保存天數', note: '入庫後自動算到期日。不填就不更改。' },
    ], [
      ['例：美國無骨牛小排', '部位肉', 1200, 7],
      ['例：牛小排燒肉片', '分切主產品', 1800, 3],
      ['例：牛油', '副產品', 60, 14],
    ]);
  }
  if (kind === 'breakdown') {
    const items = await db.item.findMany({ orderBy: { name: 'asc' } });
    return buildTemplate(TEMPLATE_KINDS.breakdown, [
      ...intro('分切產出'),
      '同一個範本有幾個產出就填幾列，範本名稱和投入部位肉每列都要填一樣。',
      '產出品項如果還不存在，會依「產出類別」自動建立（沒填時主產品算分切主產品、其他算邊角料），可以順便填參考市價與保存天數。',
      '再次匯入同名範本，會用檔案內容整個取代原本的產出清單。',
    ], [
      { header: '範本名稱', required: true, width: 20, note: '例如「牛小排標準切法」。同一部位肉可以有多個範本（不同切法）。' },
      { header: '投入部位肉', required: true, width: 20, list: items.filter((i) => i.kind === 'PRIMAL').map((i) => i.name), note: '要拆解的部位肉。可從清單選，也可以直接打新的名稱，會自動建立成部位肉。' },
      { header: '產出品項', required: true, width: 20, list: items.filter((i) => i.kind !== 'PRIMAL').map((i) => i.name), note: '分切後得到的產品、邊角料或副產品。可從清單選或打新名稱。' },
      { header: '標準良率 %', required: true, width: 12, note: '這個產出佔投入重量的百分比，例如 62.5。全部產出加總不能超過 100，差額就是損耗。' },
      { header: '主產品', width: 8, list: ['是', ''], note: '填「是」標記主產品，每個範本最多一個；都沒填時第一列當主產品。' },
      { header: '產出類別', width: 14, list: KIND_LABELS.filter((k) => k !== '部位肉'), strict: true, note: '只在產出品項是新的時候用。' },
      { header: '參考市價 元/kg', width: 16, note: '選填。有填就更新該產出品項的參考市價。' },
      { header: '保存天數', note: '選填。有填就更新該產出品項的保存天數。' },
      { header: '分攤方式', width: 14, list: METHOD_LABELS, strict: true, note: '選填，同範本填一列即可；預設依相對市價。' },
    ], [
      ['例：牛小排標準切法', '美國無骨牛小排', '牛小排燒肉片', 72, '是', '', 1800, 3, '依相對市價'],
      ['例：牛小排標準切法', '美國無骨牛小排', '牛小排邊肉', 15, '', '邊角料', 500, 3, ''],
      ['例：牛小排標準切法', '美國無骨牛小排', '牛油', 8, '', '副產品', 60, 14, ''],
    ]);
  }
  const [accounts, items, people] = await Promise.all([
    db.account.findMany({ where: { purchasable: true }, orderBy: { sort: 'asc' } }),
    db.item.findMany({ orderBy: { name: 'asc' } }),
    db.contact.findMany({ where: { roles: { has: 'EMPLOYEE' } }, orderBy: { name: 'asc' } }),
  ]);
  return buildTemplate(TEMPLATE_KINDS.catalog, [
    ...intro('可請購商品'),
    '同一個商品向多家供應商買，就填多列（商品名稱一樣、供應商不同），每家各記一個報價。',
    '只想調整科目設定（可請購人員、是否可請購）時，採購品可以留白。',
  ], [
    { header: '會計科目', required: true, width: 22, list: accounts.map((a) => a.name), note: '沿用費用總表的請款目的。打新的科目名稱會自動新增。' },
    { header: '採購品', width: 22, note: '請購清單上看到的品名。' },
    { header: '規格', width: 14, note: '選填，例如 LED 12W、Choice 等級。' },
    { header: '單位', width: 8, note: '例如 個、箱、罐。對應到庫存品項的食材一律以 kg 計。' },
    { header: '供應商', width: 16, note: '找不到會自動建立成供應商聯繫人。' },
    { header: '單價', width: 10, note: '元，每單位。和供應商一起填才會記成報價。' },
    { header: '庫存品項', width: 18, list: items.map((i) => i.name), note: '食材才需要：對應的庫存品項，收貨後會進庫存批號。' },
    { header: '可請購人員', width: 18, note: `多人用頓號分隔。目前員工：${people.map((p) => p.name).join('、')}` },
    { header: '可請購', width: 8, list: ['是', '否'], strict: true, note: '選填。填「否」表示這個科目只走請款、不出現在請購清單。' },
  ], [
    ['例：食材進貨', '美國無骨牛小排', 'Choice', 'kg', '鼎盛肉品', 1150, '美國無骨牛小排', '阿佑、Angelina', '是'],
    ['例：修繕費', '燈泡', 'LED 12W', '個', '東亞照明行', 80, '', 'CY', ''],
  ]);
}
