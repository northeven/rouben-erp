import type { ContactRole } from '@prisma/client';

export const ROLES: [ContactRole, string][] = [
  ['EMPLOYEE', '員工'], ['SUPPLIER', '供應商'], ['CUSTOMER', '客戶'], ['PARTNER', '合作夥伴'], ['OTHER', '其他'],
];
export const roleName = (r: ContactRole) => ROLES.find(([k]) => k === r)?.[1] ?? r;

/** SOP 上的職務，用來判斷誰能核准、開 PO、簽核 */
export const DUTIES = ['據點主管', '採購承辦', '採購人', '當班正職', '文件蒐集人', '記帳承辦人', '記帳覆核人', '財務承辦', '財務主管', '經營主管', '分切師傅'];

export const CHANNELS = ['電話', 'LINE', '拜訪', 'Email', '叫貨', '客訴', '其他'];

export const PR_STATUS: Record<string, string> = {
  SUBMITTED: '待核准', APPROVED: '已核准・待開 PO', REJECTED: '退回補正', ORDERED: '已開 PO', CANCELLED: '已取消',
};
export const PO_STATUS: Record<string, string> = {
  ORDERED: '已下訂・待到貨', PARTIAL: '部分到貨・有差異', RECEIVED: '已到齊', CANCELLED: '已取消',
};
