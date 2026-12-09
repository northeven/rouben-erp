/**
 * 請購 → 核准 → 採購單 → 驗收（Haloe 請採購 SOP 第 01–04 步）
 * 權限依聯繫人的「職務」判斷：據點主管核准請購、採購承辦開 PO、驗收需申請人與據點主管簽核。
 */
import type { Contact } from '@prisma/client';
import { db } from './db';
import { addDays, writeReceipt, supplierByName, type Tx } from './services';

export const DUTY = {
  MANAGER: '據點主管',
  PO_CLERK: '採購承辦',
} as const;

const HOUR = 3600000;
export const hasDuty = (c: Pick<Contact, 'duties'> | null | undefined, duty: string) => !!c?.duties.includes(duty);

async function nextNo(tx: Tx, prefix: 'PR' | 'PO', at: Date) {
  const p = (n: number) => String(n).padStart(2, '0');
  const base = `${prefix}${String(at.getFullYear()).slice(2)}${p(at.getMonth() + 1)}${p(at.getDate())}-`;
  const n = prefix === 'PR'
    ? await tx.purchaseRequest.count({ where: { no: { startsWith: base } } })
    : await tx.purchaseOrder.count({ where: { no: { startsWith: base } } });
  return `${base}${String(n + 1).padStart(2, '0')}`;
}

async function firstWithDuty(tx: Tx, duty: string) {
  return tx.contact.findFirst({ where: { duties: { has: duty } }, orderBy: { createdAt: 'asc' } });
}

export interface PrLineInput {
  productId?: string | null; // 清單上的採購品；空白＝臨時品項
  accountId?: string;        // 臨時品項必填；清單品項由採購品帶出
  supplierId?: string | null;
  name?: string;
  qty: number;
  unit?: string;
}

/** 這個人可以請購哪些科目：據點主管看全部，其他人依綁定的會計科目 */
export async function allowedAccounts(client: Tx | typeof db, contactId: string) {
  const c = await client.contact.findUniqueOrThrow({ where: { id: contactId }, include: { accounts: true } });
  if (hasDuty(c, DUTY.MANAGER)) return client.account.findMany({ where: { purchasable: true }, orderBy: [{ sort: 'asc' }, { name: 'asc' }] });
  return c.accounts.filter((a) => a.purchasable).sort((x, y) => x.sort - y.sort || x.name.localeCompare(y.name));
}

/** 把勾選結果整理成請購明細，並檢查科目權限 */
async function resolveLines(tx: Tx, requesterId: string, lines: PrLineInput[]) {
  if (!lines.length) throw new Error('至少要勾選一個品項');
  const allowed = new Set((await allowedAccounts(tx, requesterId)).map((a) => a.id));
  const out = [];
  for (const l of lines) {
    if (!(l.qty > 0)) throw new Error(`${l.name ?? '品項'}：數量要大於 0`);
    if (l.productId) {
      const p = await tx.product.findUniqueOrThrow({ where: { id: l.productId }, include: { account: true, suppliers: true } });
      if (!allowed.has(p.accountId)) throw new Error(`「${p.name}」屬於 ${p.account.code} ${p.account.name}，不在你的請購科目內`);
      const sup = l.supplierId ?? (p.suppliers.find((s) => s.preferred) ?? [...p.suppliers].sort((x, y) => x.price - y.price)[0])?.supplierId ?? null;
      out.push({ accountId: p.accountId, productId: p.id, supplierId: sup, itemId: p.itemId, name: p.name, qty: l.qty, unit: p.unit });
    } else {
      const name = (l.name ?? '').trim();
      if (!name) throw new Error('臨時品項要填名稱');
      if (!l.accountId) throw new Error(`臨時品項「${name}」要選會計科目`);
      if (!allowed.has(l.accountId)) throw new Error(`臨時品項「${name}」的科目不在你的請購科目內`);
      out.push({ accountId: l.accountId, productId: null, supplierId: l.supplierId ?? null, itemId: null, name, qty: l.qty, unit: (l.unit ?? '').trim() || '個' });
    }
  }
  return out;
}

// ── 01 發出請購 ─────────────────────────────────────────
export async function createPr(input: { requesterId: string; dept?: string; neededBy?: Date | null; basis?: string; lines: PrLineInput[]; at?: Date }) {
  if (!input.neededBy) throw new Error('請填需求日（SOP：品項、數量及需求日必填）');
  const at = input.at ?? new Date();
  return db.$transaction(async (tx) => {
    const lines = await resolveLines(tx, input.requesterId, input.lines);
    const manager = await firstWithDuty(tx, DUTY.MANAGER);
    const pr = await tx.purchaseRequest.create({
      data: {
        no: await nextNo(tx, 'PR', at), requesterId: input.requesterId, buyerId: input.requesterId, dept: input.dept || null,
        neededBy: input.neededBy, basis: input.basis || null, submittedAt: at, lines: { create: lines },
      },
    });
    await tx.flowEvent.create({
      data: { docType: 'PR', docId: pr.id, step: '01', action: '送出請購', fromId: input.requesterId, toId: manager?.id, dueAt: new Date(at.getTime() + 2 * HOUR), at },
    });
    return pr;
  });
}

// ── 02 請購核准／退回／重送 ─────────────────────────────
/** 核准；addToCatalog：把臨時品項加進該科目的採購品清單 */
export async function approvePr(prId: string, actorId: string, at = new Date(), addToCatalog: string[] = []) {
  return db.$transaction(async (tx) => {
    const [pr, actor] = await Promise.all([
      tx.purchaseRequest.findUniqueOrThrow({ where: { id: prId }, include: { lines: true } }),
      tx.contact.findUniqueOrThrow({ where: { id: actorId } }),
    ]);
    if (!hasDuty(actor, DUTY.MANAGER)) throw new Error(`只有${DUTY.MANAGER}可以核准請購`);
    if (pr.status !== 'SUBMITTED') throw new Error('這張請購單不在待核准狀態');
    for (const l of pr.lines.filter((x) => !x.productId && addToCatalog.includes(x.id))) {
      const p = await tx.product.upsert({
        where: { accountId_name: { accountId: l.accountId, name: l.name } }, update: { active: true },
        create: { accountId: l.accountId, name: l.name, unit: l.unit },
      });
      await tx.prLine.update({ where: { id: l.id }, data: { productId: p.id } });
    }
    await tx.purchaseRequest.update({ where: { id: prId }, data: { status: 'APPROVED', approverId: actorId, decidedAt: at } });
    const clerk = await firstWithDuty(tx, DUTY.PO_CLERK);
    await tx.flowEvent.create({
      data: { docType: 'PR', docId: prId, step: '02', action: '核准', fromId: actorId, toId: clerk?.id, dueAt: addDays(at, 1), at },
    });
  });
}

export async function rejectPr(prId: string, actorId: string, note: string, at = new Date()) {
  if (!note.trim()) throw new Error('退回請寫原因，申請人才知道要補什麼');
  return db.$transaction(async (tx) => {
    const [pr, actor] = await Promise.all([
      tx.purchaseRequest.findUniqueOrThrow({ where: { id: prId } }),
      tx.contact.findUniqueOrThrow({ where: { id: actorId } }),
    ]);
    if (!hasDuty(actor, DUTY.MANAGER)) throw new Error(`只有${DUTY.MANAGER}可以退回請購`);
    if (pr.status !== 'SUBMITTED') throw new Error('這張請購單不在待核准狀態');
    await tx.purchaseRequest.update({ where: { id: prId }, data: { status: 'REJECTED', approverId: actorId, decidedAt: at, rejectNote: note } });
    await tx.flowEvent.create({
      data: { docType: 'PR', docId: prId, step: '02', action: '退回補正', fromId: actorId, toId: pr.requesterId, note, at },
    });
  });
}

export async function resubmitPr(prId: string, actorId: string, input: { neededBy?: Date | null; basis?: string; lines: PrLineInput[] }, at = new Date()) {
  return db.$transaction(async (tx) => {
    const pr = await tx.purchaseRequest.findUniqueOrThrow({ where: { id: prId } });
    if (pr.status !== 'REJECTED') throw new Error('只有被退回的請購單可以修改重送');
    const lines = await resolveLines(tx, pr.requesterId, input.lines);
    await tx.prLine.deleteMany({ where: { prId } });
    await tx.purchaseRequest.update({
      where: { id: prId },
      data: {
        status: 'SUBMITTED', submittedAt: at, decidedAt: null, rejectNote: null, approverId: null,
        neededBy: input.neededBy ?? pr.neededBy, basis: input.basis ?? pr.basis,
        lines: { create: lines },
      },
    });
    const manager = await firstWithDuty(tx, DUTY.MANAGER);
    await tx.flowEvent.create({
      data: { docType: 'PR', docId: prId, step: '01', action: '補正後重送', fromId: actorId, toId: manager?.id, dueAt: new Date(at.getTime() + 2 * HOUR), at },
    });
  });
}

// ── 03 開 PO／下訂：依供應商自動拆成多張 ─────────────────
export async function createPos(input: {
  prId: string; actorId: string; expectedAt?: Date | null; note?: string;
  lines: { prLineId: string; supplierId: string; unitPrice: number }[]; // 分／單位
  at?: Date;
}) {
  const at = input.at ?? new Date();
  return db.$transaction(async (tx) => {
    const [pr, actor] = await Promise.all([
      tx.purchaseRequest.findUniqueOrThrow({ where: { id: input.prId }, include: { lines: true } }),
      tx.contact.findUniqueOrThrow({ where: { id: input.actorId } }),
    ]);
    if (!hasDuty(actor, DUTY.PO_CLERK)) throw new Error(`只有${DUTY.PO_CLERK}可以開採購單`);
    if (pr.status !== 'APPROVED') throw new Error('請購單核准後才能開 PO');
    const pick = new Map(input.lines.map((l) => [l.prLineId, l]));
    for (const l of pr.lines) {
      const c = pick.get(l.id);
      if (!c?.supplierId) throw new Error(`${l.name}：請選供應商`);
      if (!(c.unitPrice >= 0)) throw new Error(`${l.name}：請填單價`);
    }
    const bySupplier = new Map<string, typeof pr.lines>();
    for (const l of pr.lines) {
      const sid = pick.get(l.id)!.supplierId;
      bySupplier.set(sid, [...(bySupplier.get(sid) ?? []), l]);
    }
    const pos = [];
    for (const [supplierId, lines] of bySupplier) {
      const po = await tx.purchaseOrder.create({
        data: {
          no: await nextNo(tx, 'PO', at), prId: pr.id, supplierId, buyerId: input.actorId,
          expectedAt: input.expectedAt ?? pr.neededBy, note: input.note || null, orderedAt: at,
          lines: {
            create: lines.map((l) => ({
              prLineId: l.id, accountId: l.accountId, itemId: l.itemId, name: l.name, qty: l.qty, unit: l.unit, unitPrice: pick.get(l.id)!.unitPrice,
            })),
          },
        },
        include: { supplier: true },
      });
      // 更新報價：下次請購、開單會帶出這次的價格
      for (const l of lines) {
        if (!l.productId) continue;
        const price = pick.get(l.id)!.unitPrice;
        await tx.productSupplier.upsert({
          where: { productId_supplierId: { productId: l.productId, supplierId } }, update: { price }, create: { productId: l.productId, supplierId, price },
        });
      }
      await tx.flowEvent.create({
        data: { docType: 'PO', docId: po.id, step: '03', action: '開 PO 下訂', fromId: input.actorId, toId: supplierId, dueAt: po.expectedAt, note: input.note || null, at },
      });
      pos.push(po);
    }
    await tx.purchaseRequest.update({ where: { id: pr.id }, data: { status: 'ORDERED' } });
    await tx.flowEvent.create({ data: { docType: 'PR', docId: pr.id, step: '03', action: `開 PO ${pos.map((p) => `${p.no}（${p.supplier.name}）`).join('、')}`, fromId: input.actorId, at } });
    return pos;
  });
}

// ── 04 驗收與入庫 ───────────────────────────────────────
export interface PoReceiveLine { poLineId: string; docQty: number; receivedQty: number; unitPrice?: number }

/** 依 PO 點收。食材（有品項、以 kg 計）會產生批號與成本；設備、雜項只記數量。差異會讓 PO 留在 03。 */
export async function receivePo(input: { poId: string; actorId: string; docNo?: string; lines: PoReceiveLine[]; note?: string; at?: Date }) {
  const at = input.at ?? new Date();
  const lines = input.lines.filter((l) => l.receivedQty > 0 || l.docQty > 0);
  if (!lines.length) throw new Error('至少要點收一個品項');
  return db.$transaction(async (tx) => {
    const po = await tx.purchaseOrder.findUniqueOrThrow({ where: { id: input.poId }, include: { lines: true, pr: true } });
    if (po.status !== 'ORDERED' && po.status !== 'PARTIAL') throw new Error('這張採購單已結案');
    const byId = new Map(po.lines.map((l) => [l.id, l]));
    const stock = [];
    for (const l of lines) {
      const pl = byId.get(l.poLineId);
      if (!pl) throw new Error('品項不在這張採購單上');
      if (l.receivedQty < 0 || l.docQty < 0) throw new Error(`${pl.name}：數量不可為負`);
      if (pl.itemId && pl.unit === 'kg' && l.receivedQty > 0) {
        stock.push({
          itemId: pl.itemId, poLineId: pl.id, docGrams: Math.round((l.docQty || l.receivedQty) * 1000),
          receivedGrams: Math.round(l.receivedQty * 1000), pricePerKg: l.unitPrice ?? pl.unitPrice,
        });
      }
      await tx.poLine.update({ where: { id: pl.id }, data: { receivedQty: { increment: l.receivedQty } } });
    }
    const receipt = await writeReceipt(tx, {
      supplierId: po.supplierId, docNo: input.docNo, at, lines: stock, poId: po.id, receivedById: input.actorId,
      requesterId: po.pr?.requesterId, note: input.note,
    });
    const after = await tx.poLine.findMany({ where: { poId: po.id } });
    // 秤重品項容許 1% 誤差
    const short = after.filter((l) => l.receivedQty < l.qty * (l.unit === 'kg' ? 0.99 : 1));
    await tx.purchaseOrder.update({ where: { id: po.id }, data: { status: short.length ? 'PARTIAL' : 'RECEIVED' } });
    const manager = await firstWithDuty(tx, DUTY.MANAGER);
    const diff = short.map((l) => `${l.name} 少 ${+(l.qty - l.receivedQty).toFixed(2)} ${l.unit}`).join('、');
    await tx.flowEvent.create({
      data: {
        docType: 'PO', docId: po.id, step: '04', action: short.length ? '部分收貨，差異留 03' : '收貨完成', fromId: input.actorId, toId: manager?.id,
        note: [diff, input.note].filter(Boolean).join('；') || null, dueAt: addDays(at, 1), at,
      },
    });
    return { receipt, short: short.length };
  });
}

/** 驗收三簽：收貨人在收貨時即簽；申請人與據點主管補簽 */
export async function signReceipt(receiptId: string, actorId: string, as: 'requester' | 'manager', at = new Date()) {
  return db.$transaction(async (tx) => {
    const [r, actor] = await Promise.all([
      tx.receipt.findUniqueOrThrow({ where: { id: receiptId } }),
      tx.contact.findUniqueOrThrow({ where: { id: actorId } }),
    ]);
    if (as === 'manager') {
      if (!hasDuty(actor, DUTY.MANAGER)) throw new Error(`只有${DUTY.MANAGER}可以簽這一欄`);
      if (r.managerSignedAt) throw new Error('已簽過');
      await tx.receipt.update({ where: { id: receiptId }, data: { managerId: actorId, managerSignedAt: at } });
    } else {
      if (r.requesterId && r.requesterId !== actorId) throw new Error('請由請購申請人本人簽收');
      if (r.requesterSignedAt) throw new Error('已簽過');
      await tx.receipt.update({ where: { id: receiptId }, data: { requesterId: actorId, requesterSignedAt: at } });
    }
    if (r.poId) {
      await tx.flowEvent.create({
        data: { docType: 'PO', docId: r.poId, step: '04', action: as === 'manager' ? `${DUTY.MANAGER}簽核驗收` : '申請人簽收', fromId: actorId, at },
      });
    }
  });
}

/** 請購單涉及的科目名稱 */
export const prAccounts = (pr: { lines: { account: { name: string } }[] }) => [...new Set(pr.lines.map((l) => l.account.name))].join('、');

export const receiptSigned = (r: { receivedById: string | null; requesterSignedAt: Date | null; managerSignedAt: Date | null }) =>
  [!!r.receivedById, !!r.requesterSignedAt, !!r.managerSignedAt].filter(Boolean).length;

// ── 流程逾時與待辦（首頁地圖、警示用）────────────────────
export async function purchasingTodo(now = new Date()) {
  const [submitted, approved, openPo, unsigned, productReqs] = await Promise.all([
    db.purchaseRequest.findMany({ where: { status: 'SUBMITTED' }, include: { requester: true, lines: { include: { account: true } } } }),
    db.purchaseRequest.findMany({ where: { status: 'APPROVED' }, include: { lines: { include: { account: true } } } }),
    db.purchaseOrder.findMany({ where: { status: { in: ['ORDERED', 'PARTIAL'] } }, include: { supplier: true } }),
    db.receipt.findMany({ where: { poId: { not: null }, OR: [{ requesterSignedAt: null }, { managerSignedAt: null }] }, include: { po: true, supplier: true } }),
    db.productRequest.findMany({ where: { status: 'PENDING' }, include: { requester: true, account: true } }),
  ]);
  return {
    submitted, approved, openPo, unsigned, productReqs,
    lateApprove: submitted.filter((p) => now.getTime() - p.submittedAt.getTime() > 2 * HOUR),
    lateOrder: approved.filter((p) => p.decidedAt && now.getTime() - p.decidedAt.getTime() > 24 * HOUR),
    lateDelivery: openPo.filter((p) => p.expectedAt && p.expectedAt < now),
  };
}

/** 流程逾時、待簽核、待跟進的聯繫，放在首頁警示最前面 */
export async function flowAlerts(now = new Date()) {
  const t = await purchasingTodo(now);
  const out: { kind: string; title: string; body: string; href?: string }[] = [];
  const hrs = (d: Date) => Math.floor((now.getTime() - d.getTime()) / HOUR);
  for (const p of t.lateApprove) out.push({ kind: '請購逾時', href: `/requests/${p.id}`, title: `${p.no} ${prAccounts(p)} 已等核准 ${hrs(p.submittedAt)} 小時`, body: `申請人 ${p.requester.name}。SOP：收件 2 工作小時內回應。` });
  for (const p of t.lateOrder) out.push({ kind: '開 PO 逾時', href: `/requests/${p.id}`, title: `${p.no} ${prAccounts(p)} 核准後 ${hrs(p.decidedAt!)} 小時還沒開 PO`, body: 'SOP：核准後 1 工作日內開 PO 下訂。' });
  for (const p of t.lateDelivery) out.push({ kind: '交期延誤', href: `/orders/${p.id}`, title: `${p.no} ${p.supplier.name} 已過交期`, body: `預計 ${p.expectedAt!.toLocaleDateString('zh-TW')} 到貨${p.status === 'PARTIAL' ? '，目前只到一部分' : ''}。` });
  for (const r of t.unsigned) {
    const miss = [!r.requesterSignedAt && '申請人', !r.managerSignedAt && '據點主管'].filter(Boolean).join('、');
    out.push({ kind: '待簽核', href: `/orders/${r.poId}`, title: `${r.po?.no} ${r.supplier.name} 驗收缺 ${miss} 簽名`, body: 'SOP：收齊三簽才算完成驗收，1 工作日內完成覆核。' });
  }
  for (const r of t.productReqs) out.push({ kind: '新增商品', href: '/catalog', title: `${r.requester.name} 申請新增「${r.name}」`, body: `科目：${r.account.name}${r.reason ? `。${r.reason}` : ''}` });
  const follow = await db.interaction.findMany({ where: { followUpDone: false, followUpAt: { lte: now } }, include: { contact: true }, orderBy: { followUpAt: 'asc' } });
  for (const f of follow) out.push({ kind: '待跟進', href: `/contacts/${f.contactId}`, title: `跟進 ${f.contact.name}`, body: f.summary });
  return out;
}

// ── 新增可請購商品：申請 → 據點主管核准 → 加入清單 ─────────────
export async function requestProduct(input: {
  requesterId: string; accountId: string; name: string; spec?: string; unit?: string; supplierName?: string; price?: number | null; itemId?: string | null; reason?: string;
}) {
  const name = input.name.trim();
  if (!name) throw new Error('請填商品名稱');
  const allowed = new Set((await allowedAccounts(db, input.requesterId)).map((a) => a.id));
  if (!allowed.has(input.accountId)) throw new Error('只能申請自己請購科目底下的商品');
  const dup = await db.product.findUnique({ where: { accountId_name: { accountId: input.accountId, name } } });
  if (dup?.active) throw new Error(`「${name}」已經在清單上`);
  return db.productRequest.create({
    data: {
      requesterId: input.requesterId, accountId: input.accountId, name, spec: input.spec || null, unit: input.itemId ? 'kg' : (input.unit || '個'),
      supplierName: input.supplierName?.trim() || null, price: input.price ?? null, itemId: input.itemId || null, reason: input.reason || null,
    },
  });
}

export async function reviewProductRequest(id: string, actorId: string, approve: boolean, note = '', at = new Date()) {
  return db.$transaction(async (tx) => {
    const [r, actor] = await Promise.all([tx.productRequest.findUniqueOrThrow({ where: { id } }), tx.contact.findUniqueOrThrow({ where: { id: actorId } })]);
    if (!hasDuty(actor, DUTY.MANAGER)) throw new Error(`只有${DUTY.MANAGER}可以審核新增商品`);
    if (r.status !== 'PENDING') throw new Error('這筆申請已處理');
    if (!approve) {
      if (!note.trim()) throw new Error('退回請寫原因');
      return tx.productRequest.update({ where: { id }, data: { status: 'REJECTED', reviewerId: actorId, reviewNote: note, decidedAt: at } });
    }
    const p = await tx.product.upsert({
      where: { accountId_name: { accountId: r.accountId, name: r.name } },
      update: { active: true, spec: r.spec ?? undefined, unit: r.unit, itemId: r.itemId ?? undefined },
      create: { accountId: r.accountId, name: r.name, spec: r.spec, unit: r.unit, itemId: r.itemId },
    });
    if (r.supplierName) {
      const s = await supplierByName(tx, r.supplierName);
      await tx.productSupplier.upsert({
        where: { productId_supplierId: { productId: p.id, supplierId: s.id } }, update: r.price != null ? { price: r.price } : {},
        create: { productId: p.id, supplierId: s.id, price: r.price ?? 0, preferred: true },
      });
    }
    return tx.productRequest.update({ where: { id }, data: { status: 'APPROVED', reviewerId: actorId, reviewNote: note || null, decidedAt: at, productId: p.id } });
  });
}
