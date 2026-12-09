/**
 * 示範資料：一家燒烤餐廳四週的進貨、分切、食譜、菜單與銷售。
 * 執行：npm run db:seed（會清空資料表）
 */
import { db } from '../lib/db';
import { runBreakdown, loadRecipes } from '../lib/services';
import { planFifo } from '../lib/fifo';
import { explode } from '../lib/recipes';
import { randomUUID } from 'node:crypto';
import { createPr, approvePr, rejectPr, createPos, receivePo, signReceipt, requestProduct, reviewProductRequest } from '../lib/purchasing';
import { supplierByName } from '../lib/services';
import { ACCOUNTS, accountKind } from '../lib/haloe';
import type { PosRow } from '../lib/csv';

const day = (n: number, h = 10) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d; };

async function main() {
  await db.$executeRawUnsafe(
    'TRUNCATE "SaleLine","Sale","StockMove","Lot","BreakdownRun","ReceiptLine","Receipt","FlowEvent","PoLine","PurchaseOrder","PrLine","PurchaseRequest","ProductRequest","ProductSupplier","Product","Account","Interaction","Contact","BreakdownTemplateOutput","BreakdownTemplate","MenuItem","RecipeLine","Recipe","Item" CASCADE',
  );

  // ── 聯繫人：員工（依 Haloe 請採購 SOP 的角色）、供應商、客戶；一人可多重身份 ──
  const ppl: Record<string, string> = {};
  const person = async (name: string, data: Partial<{ roles: ('EMPLOYEE' | 'SUPPLIER' | 'CUSTOMER' | 'PARTNER' | 'OTHER')[]; duties: string[]; isOrg: boolean; phone: string; lineId: string; note: string; orgId: string }>) =>
    (ppl[name] = (await db.contact.create({ data: { name, roles: data.roles ?? ['EMPLOYEE'], duties: data.duties ?? [], isOrg: !!data.isOrg, phone: data.phone, lineId: data.lineId, note: data.note, orgId: data.orgId } })).id);
  await person('阿佑', { duties: ['據點主管', '採購承辦', '採購人'], phone: '0912-000-101' });
  await person('CY', { duties: ['記帳覆核人', '財務承辦', '採購人'], roles: ['EMPLOYEE', 'PARTNER'], note: '負責人；關係企業牧場窗口' });
  await person('Angelina', { duties: ['採購人', '當班正職'] });
  await person('佩純', { duties: ['文件蒐集人', '採購人'] });
  await person('Sonia', { duties: ['記帳承辦人', '採購人'] });
  await person('Sho', { duties: ['採購人'] });
  await person('Michelle', { duties: ['財務主管'] });
  await person('Karen', { duties: ['經營主管'] });
  await person('阿德', { duties: ['分切師傅', '當班正職'] });
  await person('阿明', { duties: ['分切師傅'] });
  const org = (name: string, phone: string, extra: ('CUSTOMER' | 'PARTNER')[] = []) => person(name, { isOrg: true, roles: ['SUPPLIER', ...extra], phone });
  await org('鼎盛肉品', '02-2700-1111');
  await org('台糖安心豚', '0800-000-222', ['PARTNER']);
  await org('興農蔬果', '04-2300-3333');
  await org('大成食品行', '02-2311-4444');
  await org('洗得亮清潔用品', '02-2655-5555');
  await person('王經理', { roles: ['SUPPLIER', 'CUSTOMER'], orgId: ppl['鼎盛肉品'], phone: '0933-111-222', lineId: 'wang.ds', note: '鼎盛業務，也是常客（喜歡牛小排、週五晚上）' });
  await person('林小姐', { roles: ['SUPPLIER'], orgId: ppl['興農蔬果'], phone: '0955-333-444' });
  await person('陳先生', { roles: ['CUSTOMER'], phone: '0988-555-666', note: 'VIP，每月包場一次，不吃豬' });
  await person('張小姐', { roles: ['CUSTOMER', 'EMPLOYEE'], phone: '0922-777-888', note: '週末兼職外場，也常帶家人來用餐' });

  const it: Record<string, string> = {};
  const items: [string, 'PRIMAL' | 'CUT' | 'TRIM' | 'BYPRODUCT' | 'INGREDIENT', number, number][] = [
    ['牛腱（澳洲穀飼）', 'PRIMAL', 480, 5], ['豬五花原條', 'PRIMAL', 220, 4], ['美國無骨牛小排', 'PRIMAL', 1150, 7],
    ['牛腱心', 'CUT', 900, 4], ['燒肉五花片', 'CUT', 420, 3], ['牛小排燒肉片', 'CUT', 1800, 4],
    ['牛腱修整邊角料', 'TRIM', 300, 3], ['牛筋膜', 'TRIM', 150, 3], ['五花邊肉', 'TRIM', 180, 3], ['牛小排邊肉', 'TRIM', 500, 3],
    ['豬皮', 'BYPRODUCT', 60, 3], ['牛油', 'BYPRODUCT', 30, 14],
    ['白蘿蔔', 'INGREDIENT', 0, 7], ['青蔥', 'INGREDIENT', 0, 5], ['燒肉醬', 'INGREDIENT', 0, 60], ['生菜', 'INGREDIENT', 0, 4],
    ['白米', 'INGREDIENT', 0, 180], ['醬油', 'INGREDIENT', 0, 180], ['雞蛋', 'INGREDIENT', 0, 14], ['青花菜', 'INGREDIENT', 0, 5], ['滷包', 'INGREDIENT', 0, 90],
  ];
  for (const [name, kind, market, shelf] of items) {
    it[name] = (await db.item.create({ data: { name, kind, marketPerKg: market * 100, shelfDays: shelf } })).id;
  }

  const tpl = async (name: string, input: string, outs: [string, number][]) =>
    (await db.breakdownTemplate.create({
      data: { name, inputItemId: it[input], outputs: { create: outs.map(([o, y], i) => ({ itemId: it[o], stdYield: y, isMain: i === 0, sort: i })) } },
      include: { outputs: true },
    }));
  const tShank = await tpl('牛腱標準分切', '牛腱（澳洲穀飼）', [['牛腱心', 0.65], ['牛腱修整邊角料', 0.17], ['牛筋膜', 0.06]]);
  const tBelly = await tpl('五花燒肉片', '豬五花原條', [['燒肉五花片', 0.7], ['五花邊肉', 0.15], ['豬皮', 0.06]]);
  const tRib = await tpl('牛小排燒肉片', '美國無骨牛小排', [['牛小排燒肉片', 0.78], ['牛小排邊肉', 0.12], ['牛油', 0.06]]);

  // ── 會計科目（費用總表的請款目的）與可請購商品 ──
  const acc: Record<string, string> = {};
  for (const [i, [name, purchasable, users]] of ACCOUNTS.entries()) {
    acc[name] = (await db.account.create({
      data: { name, purchasable, kind: accountKind(name), sort: i, users: { connect: users.filter((u) => ppl[u]).map((u) => ({ id: ppl[u] })) } },
    })).id;
  }
  const prod: Record<string, string> = {};
  const product = async (account: string, name: string, unit: string, quotes: [string, number][], opts: { item?: boolean; spec?: string } = {}) => {
    const p = await db.product.create({ data: { accountId: acc[account], name, unit: opts.item ? 'kg' : unit, spec: opts.spec, itemId: opts.item ? it[name] : null } });
    for (const [i, [sup, price]] of quotes.entries()) {
      const c = await db.$transaction((tx) => supplierByName(tx, sup));
      ppl[sup] = c.id;
      await db.productSupplier.create({ data: { productId: p.id, supplierId: c.id, price: Math.round(price * 100), preferred: i === 0 } });
    }
    prod[name] = p.id;
  };
  const food = (name: string, quotes: [string, number][]) => product('食材進貨', name, 'kg', quotes, { item: true });
  await food('牛腱（澳洲穀飼）', [['鼎盛肉品', 480]]);
  await food('美國無骨牛小排', [['鼎盛肉品', 1150], ['台灣好牛', 1180]]);
  await food('豬五花原條', [['台糖安心豚', 220]]);
  for (const [n, pr] of [['白蘿蔔', 40], ['青蔥', 120], ['生菜', 150], ['青花菜', 100]] as const) await food(n, [['興農蔬果', pr]]);
  for (const [n, pr] of [['燒肉醬', 200], ['白米', 50], ['醬油', 120], ['雞蛋', 160], ['滷包', 500]] as const) await food(n, [['大成食品行', pr]]);
  await product('食材測試樣品', '調酒測試基酒組', '組', [['家樂福', 3200]], { spec: '蘭姆酒、奶酒、琴酒、伏特加' });
  await product('食材測試樣品', '和牛漢堡測試醬料', '組', [['好市多', 800]]);
  await product('商品存貨－小真實麵包', '金冠菠蘿', '個', [['泉勝', 18]]);
  await product('包材採購', '餐包 OPP 袋', '包', [['袋袋相傳', 120]]);
  await product('包材採購', '外帶紙提袋', '個', [['太興企業社', 6]]);
  await product('雜項購置', '免洗餐具組', '包', [['全聯', 89]]);
  await product('雜項購置', '保鮮蓋', '個', [['全聯', 45]]);
  await product('雜項購置＿清潔用品', '廚房紙巾', '箱', [['宗賀', 680], ['全聯', 720]]);
  await product('雜項購置＿清潔用品', '烤網清潔劑', '桶', [['宗賀', 450]]);
  await product('文具用品', '名片', '盒', [['新生活書局', 300]]);
  await product('印刷品', '筷套', '批', [['吾印良品', 4800]], { spec: '6000 pcs' });
  await product('印刷品', '菜單印製', '張', [['吾印良品', 25]], { spec: 'A5' });
  await product('修繕費', '燈泡', '個', [['尚豪水電', 80]], { spec: 'LED 12W' });
  await product('修繕費', '插座安裝', '處', [['尚豪水電', 1500]]);
  await product('維修費', '排煙馬達維修', '台', [['宏益', 3500]]);
  await product('維修費', '冷藏櫃燈條維修', '次', [['宏益', 2500]]);
  await product('維修費', '蒸烤箱維修', '次', [['禾群', 4500]]);
  await product('固定資產＿餐廳器材設備', '梯子', '座', [['振宇五金', 6800]], { spec: '12 呎' });
  await product('固定資產＿餐廳器材設備', '無線音響設備', '組', [['燦坤', 12000]]);
  await product('固定資產＿餐廚具', '前菜碗', '個', [['金源成', 120]]);
  await product('固定資產＿餐廚具', '烤肉美耐皿盤', '個', [['金源成', 180]]);
  await product('固定資產_設備貨架', '角鋼架', '座', [['竣泰', 3200]]);
  await product('設備租賃', '洗碗機租賃', '月', [['鼎曜', 6000]]);
  await product('系統租賃費', 'Google Workspace', '月', [['Google', 1200]]);
  await product('系統租賃費', 'POS 系統月費', '月', [['財報雲', 2500]]);

  const kg = (x: number) => Math.round(x * 1000);
  const H = 3600000;
  // 一次完整的請採購：請購 → 主管核准 → 開 PO → 到貨點收 → 三簽
  type L = { item: string; qty: number; price: number; rec?: number };
  const buy = async (d: Date, requester: string, supplier: string, lines: L[], docNo?: string) => {
    const t0 = new Date(d.getTime() - 26 * H);
    const pr = await createPr({ requesterId: ppl[requester], dept: '淡水', neededBy: d, at: t0, basis: '例行盤點', lines: lines.map((l) => ({ productId: prod[l.item], qty: l.qty })) });
    await approvePr(pr.id, ppl['阿佑'], new Date(t0.getTime() + H));
    const prl = await db.prLine.findMany({ where: { prId: pr.id } });
    const [po] = await createPos({ prId: pr.id, actorId: ppl['阿佑'], expectedAt: d, at: new Date(t0.getTime() + 2 * H), lines: prl.map((x) => ({ prLineId: x.id, supplierId: ppl[supplier], unitPrice: lines.find((l) => l.item === x.name)!.price * 100 })) });
    const pol = await db.poLine.findMany({ where: { poId: po.id } });
    const { receipt } = await receivePo({ poId: po.id, actorId: ppl['Angelina'], docNo, at: d, lines: pol.map((x) => { const l = lines.find((y) => y.item === x.name)!; return { poLineId: x.id, docQty: l.qty, receivedQty: l.rec ?? l.qty }; }) });
    return { pr, po, receipt };
  };
  const signAll = async (receiptId: string, d: Date, requester: string) => {
    await signReceipt(receiptId, ppl[requester], 'requester', new Date(d.getTime() + H));
    await signReceipt(receiptId, ppl['阿佑'], 'manager', new Date(d.getTime() + 2 * H));
  };
  const meat = async (d: Date, shankPrice: number, ribPrice: number, shortRib = 0, sign = true) => {
    const r = await buy(d, 'Angelina', '鼎盛肉品', [
      { item: '牛腱（澳洲穀飼）', qty: 10, price: shankPrice }, { item: '美國無骨牛小排', qty: 10, price: ribPrice, rec: 10 - shortRib },
    ], `DS${d.getMonth() + 1}${d.getDate()}`);
    if (sign) await signAll(r.receipt.id, d, 'Angelina'); else await signReceipt(r.receipt.id, ppl['Angelina'], 'requester', new Date(d.getTime() + H));
  };
  const pork = async (d: Date) => signAll((await buy(d, 'Angelina', '台糖安心豚', [{ item: '豬五花原條', qty: 16, price: 220 }])).receipt.id, d, 'Angelina');
  const veg = async (d: Date, onion = 120) => signAll((await buy(d, '阿佑', '興農蔬果', [
    { item: '白蘿蔔', qty: 4, price: 40 }, { item: '青蔥', qty: 1.5, price: onion }, { item: '生菜', qty: 3, price: 150 }, { item: '青花菜', qty: 3, price: 100 },
  ])).receipt.id, d, '阿佑');
  const dry = async (d: Date) => signAll((await buy(d, '阿佑', '大成食品行', [
    { item: '燒肉醬', qty: 10, price: 200 }, { item: '白米', qty: 60, price: 50 }, { item: '醬油', qty: 5, price: 120 }, { item: '雞蛋', qty: 2, price: 160 }, { item: '滷包', qty: 1, price: 500 },
  ])).receipt.id, d, '阿佑');

  const lotOf = async (itemId: string, at: Date) =>
    (await db.lot.findFirstOrThrow({ where: { itemId, createdAt: at, origin: 'RECEIPT' } }));
  const cut = async (t: typeof tShank, at: Date, grams: number[], operator: string) => {
    const lot = await lotOf(t.inputItemId, at);
    await runBreakdown({
      inputLotId: lot.id, inputGrams: lot.remainingGrams, templateId: t.id, method: 'market', operator, at: new Date(at.getTime() + 3600000),
      outputs: t.outputs.map((o, i) => ({ itemId: o.itemId, grams: grams[i], stdYield: o.stdYield, isMain: o.isMain })),
    });
  };

  // 四週，每週兩次進肉；最近一次牛小排漲價、短少 0.08 kg，牛腱良率偏低
  for (let w = 3; w >= 0; w--) {
    for (const off of [0, 3]) {
      const d = day(-(w * 7) - 6 + off);
      const latest = w === 0 && off === 3;
      await meat(d, latest ? 495 : 480, latest ? 1240 : 1150, latest ? 0.08 : 0, !latest);
      await pork(d);
      await veg(d);
      if (off === 0) await dry(d);
      await cut(tShank, d, latest ? [6230, 1880, 610] : [6520, 1700, 600], latest ? '阿明' : '阿德');
      await cut(tBelly, d, [11280, 2380, 960], '阿德');
      await cut(tRib, d, latest ? [7690, 1200, 600] : [7850, 1180, 590], '阿德');
    }
  }

  // 食譜與菜單
  const recipe = async (name: string, lines: [string, number, number][], opts: { price?: number; pos?: string; yieldGrams?: number } = {}) => {
    const r = await db.recipe.create({ data: { name, isDish: !opts.yieldGrams, yieldGrams: opts.yieldGrams ?? 1 } });
    for (const [ref, g, loss] of lines) {
      const sub = await db.recipe.findUnique({ where: { name: ref } });
      await db.recipeLine.create({ data: { recipeId: r.id, itemId: sub ? null : it[ref], subRecipeId: sub?.id ?? null, grams: g, lossRate: loss } });
    }
    if (opts.price) await db.menuItem.create({ data: { name, recipeId: r.id, priceInclTax: opts.price * 100, posCode: opts.pos } });
    return r;
  };
  await recipe('紅燒湯底', [['滷包', 200, 0], ['醬油', 300, 0], ['白蘿蔔', 1500, 0.1]], { yieldGrams: 10000 });
  await recipe('炙燒牛腱心', [['牛腱心', 150, 0.05], ['燒肉醬', 20, 0], ['青蔥', 10, 0.1]], { price: 380, pos: 'BF01' });
  await recipe('紅燒牛肉湯', [['牛腱修整邊角料', 80, 0.05], ['牛筋膜', 30, 0], ['白蘿蔔', 100, 0.1], ['紅燒湯底', 300, 0], ['青蔥', 10, 0.1]], { price: 160, pos: 'SP01' });
  await recipe('燒肉五花拼盤', [['燒肉五花片', 180, 0.03], ['生菜', 30, 0.15], ['燒肉醬', 20, 0]], { price: 280, pos: 'PK01' });
  await recipe('五花肉燥飯', [['五花邊肉', 50, 0.05], ['白米', 200, 0], ['醬油', 15, 0]], { price: 60, pos: 'RC01' });
  await recipe('牛小排燒肉', [['牛小排燒肉片', 150, 0.03], ['燒肉醬', 20, 0], ['青花菜', 40, 0.1]], { price: 620, pos: 'BF02' });
  await recipe('牛小排炒飯', [['牛小排邊肉', 60, 0.05], ['白米', 220, 0], ['雞蛋', 50, 0], ['青蔥', 10, 0.1]], { price: 180, pos: 'RC02' });

  // ── 進行中的請採購（展示各種狀態）──
  const now = new Date();
  const ago = (h: number) => new Date(now.getTime() - h * H);
  const pork2 = await createPr({ requesterId: ppl['Angelina'], dept: '淡水', neededBy: day(1), basis: '週三盤點五花剩 4kg，週末訂位 45 桌', at: ago(30), lines: [{ productId: prod['豬五花原條'], qty: 18 }] });
  await approvePr(pork2.id, ppl['阿佑'], ago(29));
  const p2l = await db.prLine.findMany({ where: { prId: pork2.id } });
  await createPos({ prId: pork2.id, actorId: ppl['阿佑'], expectedAt: day(1, 9), note: '已電話確認明早 9 點到', at: ago(27), lines: [{ prLineId: p2l[0].id, supplierId: ppl['台糖安心豚'], unitPrice: 22500 }] });
  await createPr({ requesterId: ppl['阿佑'], dept: '淡水', neededBy: day(1), basis: '青蔥、生菜剩不到 1 天', at: ago(3), lines: [{ productId: prod['青蔥'], qty: 2 }, { productId: prod['生菜'], qty: 4 }, { productId: prod['廚房紙巾'], qty: 2 }] });
  // CY：維修＋修繕，兩家供應商，開 PO 時會自動拆成兩張
  const grill = await createPr({ requesterId: ppl['CY'], dept: '淡水', neededBy: day(5), basis: '3、7 號桌排煙罩異音；座位區兩顆燈泡不亮', at: ago(50), lines: [{ productId: prod['排煙馬達維修'], qty: 2 }, { productId: prod['燈泡'], qty: 6 }] });
  await approvePr(grill.id, ppl['阿佑'], ago(48));
  const misc = await createPr({ requesterId: ppl['佩純'], dept: '淡水', neededBy: day(3), at: ago(20), lines: [{ name: '烤網除油噴霧', accountId: acc['雜項購置＿清潔用品'], qty: 6, unit: '罐' }] });
  await rejectPr(misc.id, ppl['阿佑'], '請補上盤點依據，並確認是不是清單上的「烤網清潔劑」就能用（倉庫還有 2 桶）', ago(19));
  // 新增可請購商品申請
  const okReq = await requestProduct({ requesterId: ppl['CY'], accountId: acc['固定資產_設備貨架'], name: '不鏽鋼工作台', spec: '150cm', unit: '座', supplierName: '竣泰', price: 980000, reason: '分切室需要第二張工作台' });
  await reviewProductRequest(okReq.id, ppl['阿佑'], true, '', ago(40));
  await requestProduct({ requesterId: ppl['佩純'], accountId: acc['雜項購置'], name: '環保竹筷', spec: '一包 100 雙', unit: '包', supplierName: '全聯', price: 15900, reason: '外帶改用竹筷，取代免洗木筷' });

  // ── 聯繫紀錄 ──
  const talk = (c: string, by: string, channel: string, summary: string, h: number, follow?: number) =>
    db.interaction.create({ data: { contactId: ppl[c], byId: ppl[by], channel, summary, at: new Date(now.getTime() - h * H), followUpAt: follow != null ? new Date(now.getTime() + follow * H) : null } });
  await talk('王經理', 'Angelina', '電話', '牛小排下週起每公斤漲 90 元，原因是美國產地價格上揚。請他提供替代部位報價。', 30, -2);
  await talk('王經理', '阿佑', '拜訪', '週五晚上帶 6 位客戶來用餐，點了兩份牛小排燒肉，對油花很滿意。', 100);
  await talk('林小姐', '阿佑', 'LINE', '青蔥這兩週颱風後價格不穩，可能漲到 150 元/kg。', 50, 20);
  await talk('陳先生', 'CY', '電話', '12/20 包場 30 人，確認不吃豬肉，要加點牛小排與海鮮。', 70, 48);
  await talk('台糖安心豚', 'Angelina', '叫貨', '明早 9 點到五花 18kg。', 27);
  await talk('張小姐', '阿佑', 'LINE', '這週六可以多排一個外場班。', 12);

  // 銷售：每天晚餐 20 桌左右
  const menu = await db.menuItem.findMany();
  // 每桌平均點幾份
  const weight: Record<string, number> = { BF01: 0.55, SP01: 0.25, PK01: 0.72, RC01: 0.5, BF02: 0.58, RC02: 0.22 };
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const rows: PosRow[] = [];
  for (let d = -27; d <= -1; d++) {
    const tables = 16 + Math.round(rnd() * 10) + ([5, 6].includes(day(d).getDay()) ? 10 : 0);
    for (let t = 0; t < tables; t++) {
      const at = day(d, 17 + Math.floor(rnd() * 5));
      const ref = `P${at.toISOString().slice(2, 10).replace(/-/g, '')}-${String(t).padStart(3, '0')}`;
      const channel = rnd() < 0.15 ? 'QR_ORDER' : rnd() < 0.1 ? 'DELIVERY' : 'DINE_IN';
      for (const m of menu) {
        const q = Math.floor(rnd() + weight[m.posCode!]);
        if (q > 0) rows.push({ ref, at, code: m.posCode!, qty: q, amount: (q * m.priceInclTax) / 100, channel });
      }
    }
  }
  const r = await bulkSales(rows);
  console.log('seed done', r);
}

/**
 * 示範銷售用的批次版扣料：結果與 importSales 相同（先進先出），
 * 但在記憶體算完再整批寫入，部署時連遠端資料庫才不會跑幾十分鐘。
 */
async function bulkSales(rows: PosRow[]) {
  const menu = await db.menuItem.findMany();
  const byCode = new Map(menu.map((m) => [m.posCode ?? m.name, m]));
  const recipes = await loadRecipes(db);
  const lots = await db.lot.findMany({ where: { remainingGrams: { gt: 0 } }, orderBy: [{ expiresAt: 'asc' }, { createdAt: 'asc' }] });
  const byItem = new Map<string, typeof lots>();
  for (const l of lots) byItem.set(l.itemId, [...(byItem.get(l.itemId) ?? []), l]);
  const groups = new Map<string, PosRow[]>();
  for (const r of rows) if (byCode.has(r.code)) groups.set(r.ref, [...(groups.get(r.ref) ?? []), r]);

  const sales: { id: string; posRef: string; at: Date; channel: string }[] = [];
  const saleLines: { saleId: string; menuItemId: string; qty: number; amount: number; cost: number; shortGrams: number }[] = [];
  const moves: { lotId: string; kind: 'SALE'; grams: number; cost: number; refId: string; at: Date }[] = [];
  const touched = new Set<(typeof lots)[number]>();
  let short = 0;
  for (const [ref, lines] of groups) {
    const id = randomUUID();
    sales.push({ id, posRef: ref, at: lines[0].at, channel: lines[0].channel });
    for (const l of lines) {
      const mi = byCode.get(l.code)!;
      let cost = 0, shortGrams = 0;
      for (const [itemId, gRaw] of explode(mi.recipeId, recipes, l.qty)) {
        const pool = byItem.get(itemId) ?? [];
        const plan = planFifo(pool, Math.round(gRaw));
        for (const t of plan.takes) {
          const lot = pool.find((x) => x.id === t.lotId)!;
          lot.remainingGrams -= t.grams; lot.remainingCost -= t.cost; touched.add(lot);
          moves.push({ lotId: t.lotId, kind: 'SALE', grams: -t.grams, cost: -t.cost, refId: id, at: l.at });
          cost += t.cost;
        }
        shortGrams += plan.shortGrams;
      }
      if (shortGrams) short++;
      saleLines.push({ saleId: id, menuItemId: mi.id, qty: l.qty, amount: Math.round(l.amount * 100), cost, shortGrams });
    }
  }
  const chunk = async <T,>(xs: T[], f: (part: T[]) => Promise<unknown>) => { for (let i = 0; i < xs.length; i += 500) await f(xs.slice(i, i + 500)); };
  await chunk(sales, (data) => db.sale.createMany({ data: data as never }));
  await chunk(saleLines, (data) => db.saleLine.createMany({ data }));
  await chunk(moves, (data) => db.stockMove.createMany({ data }));
  await Promise.all([...touched].map((l) => db.lot.update({ where: { id: l.id }, data: { remainingGrams: l.remainingGrams, remainingCost: l.remainingCost } })));
  return { imported: sales.length, shortLines: short };
}

main().finally(() => db.$disconnect());
