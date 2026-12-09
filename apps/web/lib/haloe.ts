/**
 * 饗亞（EatAsia）的會計科目與申請部門。
 * 來源：「EA＿31日T字現金流」費用總表的「請款目的」與「申請部門」下拉清單。
 * purchasable=false 的科目不走請購（薪資、房租、水電…），之後在請款（SOP 05–08）使用。
 * users 是預設可請購人員，之後在「會計科目」頁調整。
 */
export const DEPTS = ['淡水', '內湖387', '內湖389', '國美', 'EatAsia運營', '產品研發', 'Slow wine酒會專案', '中秋月餅專案', '2026品酒會'];

type A = [name: string, purchasable: boolean, users: string[]];
export const ACCOUNTS: A[] = [
  ['食材進貨', true, ['阿佑', 'Angelina']],
  ['食材測試樣品', true, ['阿佑']],
  ['商品存貨－小真實麵包', true, ['阿佑']],
  ['商品存貨-葡萄酒', true, ['阿佑']],
  ['商品_會員卡', true, ['CY']],
  ['包材採購', true, ['阿佑', 'CY']],
  ['包材測試樣品', true, ['CY']],
  ['雜項購置', true, ['佩純', '阿佑']],
  ['雜項購置＿清潔用品', true, ['佩純', '阿佑']],
  ['文具用品', true, ['佩純']],
  ['印刷品', true, ['Sonia', 'Angelina']],
  ['修繕費', true, ['CY']],
  ['維修費', true, ['CY']],
  ['設備租賃', true, ['CY']],
  ['設備測試費', true, ['CY']],
  ['固定資產＿餐廚具', true, ['CY', '佩純']],
  ['固定資產＿餐廳器材設備', true, ['CY']],
  ['固定資產_設備貨架', true, ['CY']],
  ['固定資產＿員工制服', true, ['佩純']],
  ['固定資產_租賃物改良', true, ['CY']],
  ['系統租賃費', true, ['CY', 'Sho']],
  ['軟體開發費', true, ['CY']],
  ['勞務服務費', true, ['CY']],
  ['檢測費', true, ['CY']],
  ['公關廣告費', true, ['Sho', 'Sonia']],
  ['廣告費', true, ['Sho', 'Sonia']],
  ['活動費', true, ['CY']],
  ['陳列品租金', true, ['CY']],
  ['薪資費用', false, []],
  ['勞健保勞退金', false, []],
  ['房屋租金', false, []],
  ['水電瓦斯費', false, []],
  ['郵電費', false, []],
  ['商場管理費', false, []],
  ['清潔費', false, []],
  ['交通費', false, []],
  ['運費', false, []],
  ['伙食費', false, []],
  ['交際費', false, []],
  ['住宿費', false, []],
  ['職工福利', false, []],
  ['代墊費用', false, []],
  ['佣金費用', false, []],
  ['政府規費', false, []],
  ['保險費', false, []],
  ['壓金保證金', false, []],
];

export const accountKind = (name: string) => (name.startsWith('固定資產') ? '資產' : name.startsWith('商品') ? '存貨' : '費用');
