/** 功能關係圖：首頁地圖與每頁「上一步／下一步」都從這裡來。 */
export type NodeKey = 'catalog' | 'contacts' | 'requests' | 'orders' | 'receive' | 'stock' | 'breakdown' | 'recipes' | 'menu' | 'sales' | 'items';

export interface FlowNode { key: NodeKey; href: string; title: string; desc: string; icon: string; x: number; y: number; step?: string }
export interface FlowEdge { from: NodeKey; to: NodeKey; label: string; bend?: number; dashed?: boolean; hideOnMap?: boolean }

export const NODES: FlowNode[] = [
  { key: 'catalog', href: '/catalog', title: '會計科目', desc: '科目＝請購權限，科目下的可請購商品與報價', icon: 'ledger', x: 110, y: 110 },
  { key: 'contacts', href: '/contacts', title: '聯繫人', desc: '員工、供應商、客戶，一人多身份，聯繫紀錄', icon: 'users', x: 110, y: 330 },
  { key: 'requests', href: '/requests', title: '請購', desc: '提出需求、據點主管核准', icon: 'clipboard', x: 320, y: 110, step: '01–02' },
  { key: 'orders', href: '/orders', title: '採購單', desc: '依核准請購開 PO、下訂、追交期', icon: 'cart', x: 600, y: 70, step: '03' },
  { key: 'receive', href: '/receive', title: '驗收入庫', desc: '依 PO 點收、三簽、產生批號', icon: 'truck', x: 880, y: 110, step: '04' },
  { key: 'stock', href: '/stock', title: '庫存批號', desc: '每一批的重量、成本、效期', icon: 'box', x: 600, y: 300 },
  { key: 'breakdown', href: '/breakdown', title: '分切拆解', desc: '一拆多，聯產品成本分攤', icon: 'scissors', x: 990, y: 300 },
  { key: 'recipes', href: '/recipes', title: '食譜', desc: '多層食譜，即時成本', icon: 'book', x: 880, y: 500 },
  { key: 'menu', href: '/menu', title: '菜單毛利', desc: '售價、成本率、菜單工程', icon: 'utensils', x: 600, y: 540 },
  { key: 'sales', href: '/sales', title: '銷售匯入', desc: 'POS 銷售匯入，FIFO 扣料', icon: 'receipt', x: 320, y: 500 },
  { key: 'items', href: '/items', title: '品項設定', desc: '品項、市價、保存天數、拆解範本', icon: 'tag', x: 1110, y: 120 },
];

export const EDGES: FlowEdge[] = [
  { from: 'catalog', to: 'requests', label: '勾選清單' },
  { from: 'contacts', to: 'catalog', label: '人員權限' },
  { from: 'contacts', to: 'requests', label: '供應商', hideOnMap: true },
  { from: 'contacts', to: 'orders', label: '供應商', hideOnMap: true },
  { from: 'requests', to: 'orders', label: '核准後開 PO' },
  { from: 'orders', to: 'receive', label: '到貨點收' },
  { from: 'receive', to: 'stock', label: '產生批號' },
  { from: 'stock', to: 'breakdown', label: '投入部位肉', bend: -28 },
  { from: 'breakdown', to: 'stock', label: '產出分切批號', bend: -28 },
  { from: 'stock', to: 'recipes', label: '即時成本' },
  { from: 'recipes', to: 'menu', label: '算毛利' },
  { from: 'menu', to: 'sales', label: 'POS 代碼' },
  { from: 'sales', to: 'stock', label: 'FIFO 扣料' },
  { from: 'stock', to: 'requests', label: '盤點不足', dashed: true },
  { from: 'items', to: 'receive', label: '品項' },
  { from: 'items', to: 'breakdown', label: '拆解範本' },
  { from: 'items', to: 'recipes', label: '用料', hideOnMap: true },
  { from: 'contacts', to: 'receive', label: '收貨人・簽核', hideOnMap: true },
];

export const node = (k: NodeKey) => NODES.find((n) => n.key === k)!;
export const prevOf = (k: NodeKey) => EDGES.filter((e) => e.to === k).map((e) => ({ ...node(e.from), label: e.label }));
export const nextOf = (k: NodeKey) => EDGES.filter((e) => e.from === k).map((e) => ({ ...node(e.to), label: e.label }));
