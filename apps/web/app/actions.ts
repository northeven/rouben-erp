'use server';

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import type { ContactRole } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import type { AllocationMethod } from '@rouben/core';
import { db } from '@/lib/db';
import { receive, runBreakdown, importSales, wasteLot } from '@/lib/services';
import { parsePosCsv } from '@/lib/csv';
import { requireActor } from '@/lib/actor';
import { createPr, approvePr, rejectPr, resubmitPr, createPos, receivePo, signReceipt, requestProduct, reviewProductRequest, hasDuty, DUTY, type PrLineInput } from '@/lib/purchasing';
import { parseCatalog, importCatalog } from '@/lib/catalog';
import { readUpload } from '@/lib/sheet';
import { parseItems, importItems, parseTemplates, importTemplates } from '@/lib/masterdata';
import { supplierByName } from '@/lib/services';
import { kgToG, num, yuanToCents } from '@/lib/units';

const go = (path: string, key: 'ok' | 'error', msg: string): never => {
  revalidatePath('/', 'layout');
  redirect(`${path}?${key}=${encodeURIComponent(msg)}`);
};
const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

export async function receiveAction(fd: FormData) {
  let msg = '';
  try {
    const lines = [];
    for (let i = 0; i < 6; i++) {
      const itemId = String(fd.get(`item${i}`) ?? '');
      if (!itemId) continue;
      const doc = num(fd.get(`doc${i}`)), rec = num(fd.get(`rec${i}`)), price = num(fd.get(`price${i}`));
      if ([doc, price].some(Number.isNaN)) throw new Error(`第 ${i + 1} 列：請填單據重量與單價`);
      lines.push({ itemId, docGrams: kgToG(doc), receivedGrams: kgToG(Number.isNaN(rec) ? doc : rec), pricePerKg: yuanToCents(price) });
    }
    const supplierName = String(fd.get('supplier') ?? '').trim();
    if (!supplierName) throw new Error('請填供應商');
    const actor = await requireActor();
    await receive({ supplierName, docNo: String(fd.get('docNo') ?? ''), lines, receivedById: actor.id, note: '無採購單的臨時進貨' });
    msg = `已入庫 ${lines.length} 筆，批號已產生`;
  } catch (e) { go('/receive', 'error', errMsg(e)); }
  go('/receive', 'ok', msg);
}

export async function breakdownAction(fd: FormData) {
  const lotId = String(fd.get('lotId'));
  const templateId = String(fd.get('templateId') ?? '') || undefined;
  const back = `/breakdown/new?lot=${lotId}${templateId ? `&template=${templateId}` : ''}`;
  try {
    const outputs = [];
    for (let i = 0; i < 8; i++) {
      const itemId = String(fd.get(`out${i}`) ?? '');
      if (!itemId) continue;
      const kg = num(fd.get(`kg${i}`));
      if (Number.isNaN(kg)) continue;
      const std = num(fd.get(`std${i}`));
      outputs.push({ itemId, grams: kgToG(kg), stdYield: Number.isNaN(std) ? undefined : std, isMain: fd.get(`main${i}`) === '1' });
    }
    await runBreakdown({
      inputLotId: lotId, inputGrams: kgToG(num(fd.get('inputKg'))), outputs,
      method: String(fd.get('method') ?? 'market') as AllocationMethod, templateId, operator: String(fd.get('operator') ?? ''),
    });
  } catch (e) {
    revalidatePath('/', 'layout');
    redirect(`${back}&error=${encodeURIComponent(errMsg(e))}`);
  }
  go('/breakdown', 'ok', '拆解完成，產出批號已入庫');
}

export async function addItemAction(fd: FormData) {
  try {
    await db.item.create({
      data: {
        name: String(fd.get('name')).trim(), kind: String(fd.get('kind')) as never,
        marketPerKg: yuanToCents(num(fd.get('market')) || 0), shelfDays: num(fd.get('shelf')) || null,
      },
    });
  } catch (e) { go('/items', 'error', errMsg(e).includes('Unique') ? '品項名稱重複' : errMsg(e)); }
  go('/items', 'ok', '已新增品項');
}

export async function updateItemAction(fd: FormData) {
  await db.item.update({
    where: { id: String(fd.get('id')) },
    data: { marketPerKg: yuanToCents(num(fd.get('market')) || 0), shelfDays: num(fd.get('shelf')) || null },
  });
  go('/items', 'ok', '已更新');
}

export async function addTemplateAction(fd: FormData) {
  try {
    const outputs = [];
    for (let i = 0; i < 5; i++) {
      const itemId = String(fd.get(`out${i}`) ?? '');
      const std = num(fd.get(`std${i}`));
      if (itemId && !Number.isNaN(std)) outputs.push({ itemId, stdYield: std / 100, isMain: i === 0, sort: i });
    }
    if (!outputs.length) throw new Error('至少要有一個產出');
    await db.breakdownTemplate.create({
      data: { name: String(fd.get('name')).trim(), inputItemId: String(fd.get('input')), outputs: { create: outputs } },
    });
  } catch (e) { go('/items', 'error', errMsg(e)); }
  go('/items', 'ok', '已新增拆解範本');
}

export async function addRecipeAction(fd: FormData) {
  let id = '';
  try {
    const isDish = fd.get('isDish') === '1';
    const r = await db.recipe.create({
      data: { name: String(fd.get('name')).trim(), isDish, yieldGrams: isDish ? 1 : kgToG(num(fd.get('yieldKg')) || 1) },
    });
    id = r.id;
    const price = num(fd.get('price'));
    if (isDish && !Number.isNaN(price)) {
      await db.menuItem.create({ data: { name: r.name, recipeId: r.id, priceInclTax: yuanToCents(price), posCode: String(fd.get('posCode') ?? '') || null } });
    }
  } catch (e) { go('/recipes', 'error', errMsg(e)); }
  go(`/recipes/${id}`, 'ok', '已建立，請加入用料');
}

export async function addRecipeLineAction(fd: FormData) {
  const recipeId = String(fd.get('recipeId'));
  const ref = String(fd.get('ref'));
  const [kind, id] = ref.split(':');
  await db.recipeLine.create({
    data: {
      recipeId, itemId: kind === 'i' ? id : null, subRecipeId: kind === 'r' ? id : null,
      grams: Math.round(num(fd.get('grams'))), lossRate: (num(fd.get('loss')) || 0) / 100,
    },
  });
  go(`/recipes/${recipeId}`, 'ok', '已加入用料');
}

export async function deleteRecipeLineAction(fd: FormData) {
  const recipeId = String(fd.get('recipeId'));
  await db.recipeLine.delete({ where: { id: String(fd.get('id')) } });
  go(`/recipes/${recipeId}`, 'ok', '已移除');
}

export async function updatePriceAction(fd: FormData) {
  await db.menuItem.update({
    where: { id: String(fd.get('id')) },
    data: { priceInclTax: yuanToCents(num(fd.get('price'))), posCode: String(fd.get('posCode') ?? '') || null },
  });
  go('/menu', 'ok', '已更新售價');
}

export async function importSalesAction(fd: FormData) {
  let msg = '';
  try {
    const file = fd.get('file');
    const text = file instanceof File && file.size ? await file.text() : String(fd.get('csv') ?? '');
    const { rows, errors } = parsePosCsv(text);
    if (!rows.length) throw new Error(errors.join('；') || '沒有可匯入的資料');
    const r = await importSales(rows);
    msg = `匯入 ${r.imported} 張單${r.skipped ? `，略過已匯入 ${r.skipped} 張` : ''}${r.unknown.length ? `；找不到品項：${r.unknown.join('、')}` : ''}${r.shortLines ? `；${r.shortLines} 筆庫存不足` : ''}${errors.length ? `；${errors.length} 列格式錯誤` : ''}`;
  } catch (e) { go('/sales', 'error', errMsg(e)); }
  go('/sales', 'ok', msg);
}

export async function wasteAction(fd: FormData) {
  await wasteLot(String(fd.get('id')));
  go('/stock', 'ok', '已報廢，損耗已記錄');
}

// ── 目前身份 ───────────────────────────────────────────
export async function setActorAction(fd: FormData) {
  (await cookies()).set('actor', String(fd.get('actor') ?? ''), { path: '/', httpOnly: true, sameSite: 'lax', maxAge: 60 * 60 * 24 * 180 });
  revalidatePath('/', 'layout');
}

// ── 聯繫人 ─────────────────────────────────────────────
const str = (fd: FormData, k: string) => String(fd.get(k) ?? '').trim();
const opt = (fd: FormData, k: string) => str(fd, k) || null;
function contactData(fd: FormData) {
  const name = str(fd, 'name');
  if (!name) throw new Error('請填名稱');
  const roles = fd.getAll('roles').map(String) as ContactRole[];
  if (!roles.length) throw new Error('至少勾一個身份');
  return {
    name, roles, isOrg: fd.get('isOrg') === '1', duties: fd.getAll('duties').map(String),
    phone: opt(fd, 'phone'), lineId: opt(fd, 'lineId'), email: opt(fd, 'email'), note: opt(fd, 'note'), orgId: opt(fd, 'orgId'),
  };
}

export async function addContactAction(fd: FormData) {
  let id = '';
  try { id = (await db.contact.create({ data: contactData(fd) })).id; } catch (e) { go('/contacts', 'error', errMsg(e)); }
  go(`/contacts/${id}`, 'ok', '已新增聯繫人');
}

export async function updateContactAction(fd: FormData) {
  const id = str(fd, 'id');
  const accounts = fd.get('hasAccounts') ? { accounts: { set: fd.getAll('accounts').map((a) => ({ id: String(a) })) } } : {};
  try { await db.contact.update({ where: { id }, data: { ...contactData(fd), ...accounts } }); } catch (e) { go(`/contacts/${id}`, 'error', errMsg(e)); }
  go(`/contacts/${id}`, 'ok', '已更新');
}

export async function addInteractionAction(fd: FormData) {
  const contactId = str(fd, 'contactId');
  try {
    const summary = str(fd, 'summary');
    if (!summary) throw new Error('請寫聯繫內容');
    const actor = await requireActor();
    const follow = str(fd, 'followUpAt');
    await db.interaction.create({
      data: {
        contactId, byId: actor.id, channel: str(fd, 'channel') || '其他', summary,
        at: str(fd, 'at') ? new Date(str(fd, 'at')) : new Date(), followUpAt: follow ? new Date(follow) : null,
      },
    });
  } catch (e) { go(`/contacts/${contactId}`, 'error', errMsg(e)); }
  go(`/contacts/${contactId}`, 'ok', '已記錄這次聯繫');
}

export async function doneFollowUpAction(fd: FormData) {
  const i = await db.interaction.update({ where: { id: str(fd, 'id') }, data: { followUpDone: true } });
  go(`/contacts/${i.contactId}`, 'ok', '已完成跟進');
}

// ── 請購 / 採購 / 驗收 ─────────────────────────────────
/** 勾選清單：pick=採購品 id、qty_<id>；臨時品項 tname/tacc/tqty/tunit 0..2 */
function prLines(fd: FormData): PrLineInput[] {
  const out: PrLineInput[] = [];
  const picked = new Set(fd.getAll('pick').map(String));
  for (const [k, v] of fd.entries()) {
    if (!k.startsWith('qty_')) continue;
    const id = k.slice(4), qty = num(v);
    if (!picked.has(id) && Number.isNaN(qty)) continue;
    if (Number.isNaN(qty)) throw new Error('勾選的品項請填數量');
    out.push({ productId: id, qty });
    picked.delete(id);
  }
  if (picked.size) throw new Error('勾選的品項請填數量');
  for (let i = 0; i < 3; i++) {
    const name = str(fd, `tname${i}`);
    if (!name) continue;
    const qty = num(fd.get(`tqty${i}`));
    if (Number.isNaN(qty)) throw new Error(`臨時品項「${name}」請填數量`);
    out.push({ name, accountId: str(fd, `tacc${i}`), qty, unit: str(fd, `tunit${i}`) });
  }
  return out;
}
const dateOrNull = (fd: FormData, k: string) => (str(fd, k) ? new Date(`${str(fd, k)}T12:00:00+08:00`) : null);

export async function createPrAction(fd: FormData) {
  let id = '';
  try {
    const actor = await requireActor();
    id = (await createPr({ requesterId: actor.id, dept: str(fd, 'dept'), neededBy: dateOrNull(fd, 'neededBy'), basis: str(fd, 'basis'), lines: prLines(fd) })).id;
  } catch (e) { go('/requests/new', 'error', errMsg(e)); }
  go(`/requests/${id}`, 'ok', '已送出請購，等據點主管核准');
}

export async function approvePrAction(fd: FormData) {
  const id = str(fd, 'id');
  try { await approvePr(id, (await requireActor()).id, new Date(), fd.getAll('catalog').map(String)); } catch (e) { go(`/requests/${id}`, 'error', errMsg(e)); }
  go(`/requests/${id}`, 'ok', '已核准，交給採購承辦開 PO');
}

export async function rejectPrAction(fd: FormData) {
  const id = str(fd, 'id');
  try { await rejectPr(id, (await requireActor()).id, str(fd, 'note')); } catch (e) { go(`/requests/${id}`, 'error', errMsg(e)); }
  go(`/requests/${id}`, 'ok', '已退回申請人補正');
}

export async function resubmitPrAction(fd: FormData) {
  const id = str(fd, 'id');
  try {
    await resubmitPr(id, (await requireActor()).id, { neededBy: dateOrNull(fd, 'neededBy'), basis: str(fd, 'basis'), lines: prLines(fd) });
  } catch (e) { go(`/requests/${id}`, 'error', errMsg(e)); }
  go(`/requests/${id}`, 'ok', '已補正重送');
}

export async function createPoAction(fd: FormData) {
  const prId = str(fd, 'prId');
  let first = '', n = 0;
  try {
    const actor = await requireActor();
    const pr = await db.purchaseRequest.findUniqueOrThrow({ where: { id: prId }, include: { lines: true } });
    const lines = [];
    for (const l of pr.lines) {
      let supplierId = str(fd, `sup_${l.id}`);
      if (supplierId === '__new') {
        const name = str(fd, `supname_${l.id}`);
        if (!name) throw new Error(`${l.name}：請填新供應商名稱`);
        supplierId = (await db.$transaction((tx) => supplierByName(tx, name))).id;
      }
      const p = num(fd.get(`price_${l.id}`));
      if (Number.isNaN(p)) throw new Error(`${l.name}：請填單價`);
      lines.push({ prLineId: l.id, supplierId, unitPrice: yuanToCents(p) });
    }
    const pos = await createPos({ prId, actorId: actor.id, expectedAt: dateOrNull(fd, 'expectedAt'), note: str(fd, 'note'), lines });
    first = pos[0].id; n = pos.length;
  } catch (e) { go(`/requests/${prId}`, 'error', errMsg(e)); }
  if (n > 1) go(`/requests/${prId}`, 'ok', `已依供應商拆成 ${n} 張 PO`);
  go(`/orders/${first}`, 'ok', '已開 PO，到貨時在這裡點收');
}

// ── 會計科目與可請購商品 ───────────────────────────────
export async function setAccountUsersAction(fd: FormData) {
  const id = str(fd, 'id');
  await db.account.update({
    where: { id },
    data: { users: { set: fd.getAll('users').map((u) => ({ id: String(u) })) }, purchasable: fd.get('purchasable') === '1', code: opt(fd, 'code') },
  });
  go(`/catalog/${id}`, 'ok', '已更新科目設定');
}

export async function addProductAction(fd: FormData) {
  const accountId = str(fd, 'accountId');
  try {
    const name = str(fd, 'name');
    if (!name) throw new Error('請填品名');
    const itemId = opt(fd, 'itemId');
    const p = await db.product.create({ data: { accountId, name, spec: opt(fd, 'spec'), unit: itemId ? 'kg' : str(fd, 'unit') || '個', itemId } });
    const sup = str(fd, 'supplier'), price = num(fd.get('price'));
    if (sup) {
      const s = await db.$transaction((tx) => supplierByName(tx, sup));
      await db.productSupplier.create({ data: { productId: p.id, supplierId: s.id, price: Number.isNaN(price) ? 0 : yuanToCents(price), preferred: true } });
    }
  } catch (e) { go(`/catalog/${accountId}`, 'error', errMsg(e).includes('Unique') ? '這個科目已經有同名商品' : errMsg(e)); }
  go(`/catalog/${accountId}`, 'ok', '已加入可請購清單');
}

export async function addProductSupplierAction(fd: FormData) {
  const accountId = str(fd, 'accountId'), productId = str(fd, 'productId');
  try {
    const sup = str(fd, 'supplier'), price = num(fd.get('price'));
    if (!sup || Number.isNaN(price)) throw new Error('請填供應商與單價');
    const s = await db.$transaction((tx) => supplierByName(tx, sup));
    await db.productSupplier.upsert({
      where: { productId_supplierId: { productId, supplierId: s.id } }, update: { price: yuanToCents(price) }, create: { productId, supplierId: s.id, price: yuanToCents(price) },
    });
  } catch (e) { go(`/catalog/${accountId}`, 'error', errMsg(e)); }
  go(`/catalog/${accountId}`, 'ok', '已更新報價');
}

export async function preferSupplierAction(fd: FormData) {
  const accountId = str(fd, 'accountId'), productId = str(fd, 'productId');
  await db.$transaction([
    db.productSupplier.updateMany({ where: { productId }, data: { preferred: false } }),
    db.productSupplier.update({ where: { id: str(fd, 'id') }, data: { preferred: true } }),
  ]);
  go(`/catalog/${accountId}`, 'ok', '已設為主要供應商');
}

export async function toggleProductAction(fd: FormData) {
  const p = await db.product.findUniqueOrThrow({ where: { id: str(fd, 'id') } });
  await db.product.update({ where: { id: p.id }, data: { active: !p.active } });
  go(`/catalog/${p.accountId}`, 'ok', p.active ? '已停用，請購清單不再出現' : '已重新啟用');
}

export async function importCatalogAction(fd: FormData) {
  let msg = '';
  try {
    await requireManager();
    const { rows, errors } = parseCatalog(await readUpload(fd));
    if (!rows.length) throw new Error(errors.join('；') || '沒有資料');
    const r = await importCatalog(rows);
    msg = `匯入 ${r.accounts} 個科目、${r.products} 個商品、${r.prices} 筆報價${r.missingPeople.length ? `；找不到員工：${r.missingPeople.join('、')}` : ''}${errors.length ? `；${errors.length} 列略過` : ''}`;
  } catch (e) { go('/catalog', 'error', errMsg(e)); }
  go('/catalog', 'ok', msg);
}

export async function requestProductAction(fd: FormData) {
  const back = str(fd, 'back') || '/catalog';
  try {
    const actor = await requireActor();
    const price = num(fd.get('price'));
    await requestProduct({
      requesterId: actor.id, accountId: str(fd, 'accountId'), name: str(fd, 'name'), spec: str(fd, 'spec'), unit: str(fd, 'unit'),
      supplierName: str(fd, 'supplier'), price: Number.isNaN(price) ? null : yuanToCents(price), itemId: opt(fd, 'itemId'), reason: str(fd, 'reason'),
    });
  } catch (e) { go(back, 'error', errMsg(e)); }
  go(back, 'ok', '已送出新增商品申請，等據點主管核准');
}

export async function reviewProductRequestAction(fd: FormData) {
  try { await reviewProductRequest(str(fd, 'id'), (await requireActor()).id, str(fd, 'decision') === 'approve', str(fd, 'note')); } catch (e) { go('/catalog', 'error', errMsg(e)); }
  go('/catalog', 'ok', str(fd, 'decision') === 'approve' ? '已核准，商品已加入請購清單' : '已退回');
}

export async function receivePoAction(fd: FormData) {
  const poId = str(fd, 'poId');
  let msg = '';
  try {
    const actor = await requireActor();
    const po = await db.purchaseOrder.findUniqueOrThrow({ where: { id: poId }, include: { lines: true } });
    const lines = po.lines.map((l) => {
      const rec = num(fd.get(`rec_${l.id}`)), doc = num(fd.get(`doc_${l.id}`)), price = num(fd.get(`price_${l.id}`));
      return {
        // 實收留空＝與單據相同；單據也空＝這次沒到
        poLineId: l.id, docQty: Number.isNaN(doc) ? (Number.isNaN(rec) ? 0 : rec) : doc, receivedQty: Number.isNaN(rec) ? (Number.isNaN(doc) ? 0 : doc) : rec,
        unitPrice: Number.isNaN(price) ? undefined : yuanToCents(price),
      };
    });
    const r = await receivePo({ poId, actorId: actor.id, docNo: str(fd, 'docNo'), note: str(fd, 'note'), lines });
    msg = r.short ? `已收貨，${r.short} 項有差異，採購單留在待到貨` : '已收貨入庫，請申請人與據點主管簽核';
  } catch (e) { go(`/orders/${poId}`, 'error', errMsg(e)); }
  go(`/orders/${poId}`, 'ok', msg);
}

export async function signReceiptAction(fd: FormData) {
  const back = str(fd, 'back') || '/receive';
  try { await signReceipt(str(fd, 'id'), (await requireActor()).id, str(fd, 'as') === 'manager' ? 'manager' : 'requester'); } catch (e) { go(back, 'error', errMsg(e)); }
  go(back, 'ok', '已簽核');
}

// ── 主檔批次匯入（品項、分切範本）──────────────────────────
async function requireManager() {
  const actor = await requireActor();
  if (!hasDuty(actor, DUTY.MANAGER)) throw new Error('批次匯入要由據點主管操作，請在頁首切換身份');
  return actor;
}
const listErrors = (errors: string[]) => `${errors.length} 個問題，整批未匯入：${errors.slice(0, 6).join('；')}${errors.length > 6 ? '…' : ''}`;

export async function importItemsAction(fd: FormData) {
  let msg = '';
  try {
    await requireManager();
    const { rows, errors } = parseItems(await readUpload(fd));
    if (errors.length) throw new Error(listErrors(errors));
    if (!rows.length) throw new Error('檔案裡沒有資料（範例列會略過）');
    const r = await importItems(rows);
    msg = `品項匯入完成：新增 ${r.created} 個、更新 ${r.updated} 個`;
  } catch (e) { go('/items', 'error', errMsg(e)); }
  go('/items', 'ok', msg);
}

export async function importTemplatesAction(fd: FormData) {
  let msg = '';
  try {
    await requireManager();
    const { rows, errors } = parseTemplates(await readUpload(fd));
    if (errors.length) throw new Error(listErrors(errors));
    if (!rows.length) throw new Error('檔案裡沒有資料（範例列會略過）');
    const r = await importTemplates(rows);
    msg = `分切範本匯入完成：新增 ${r.created} 個、更新 ${r.updated} 個${r.newItems ? `，並自動建立 ${r.newItems} 個新品項` : ''}`;
  } catch (e) { go('/items', 'error', errMsg(e)); }
  go('/items', 'ok', msg);
}
