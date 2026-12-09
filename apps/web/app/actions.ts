'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import type { AllocationMethod } from '@rouben/core';
import { db } from '@/lib/db';
import { receive, runBreakdown, importSales, wasteLot } from '@/lib/services';
import { parsePosCsv } from '@/lib/csv';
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
    await receive({ supplierName, docNo: String(fd.get('docNo') ?? ''), lines });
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
