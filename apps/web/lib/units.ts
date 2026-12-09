/** 金額存「分」、重量存「公克」；畫面上用「元」「公斤」。 */
export const kgToG = (kg: number) => Math.round(kg * 1000);
export const yuanToCents = (y: number) => Math.round(y * 100);

export const fmtYuan = (cents: number, digits = 0) =>
  (cents / 100).toLocaleString('zh-TW', { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const fmtKg = (g: number) =>
  (g / 1000).toLocaleString('zh-TW', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const fmtPct = (r: number) => `${(r * 100).toFixed(1)}%`;
export const perKg = (cents: number, grams: number) => (grams > 0 ? Math.round((cents * 1000) / grams) : 0);

export function num(v: FormDataEntryValue | null): number {
  const n = parseFloat(String(v ?? '').replace(/,/g, ''));
  return Number.isFinite(n) ? n : NaN;
}

export function lotCode(prefix: string, at = new Date(), seq = 0) {
  const p = (n: number) => String(n).padStart(2, '0');
  const d = `${String(at.getFullYear()).slice(2)}${p(at.getMonth() + 1)}${p(at.getDate())}`;
  return `${prefix}${d}-${String(seq).padStart(3, '0')}`;
}
