import './globals.css';
import type { ReactNode } from 'react';
import Link from 'next/link';

export const metadata = { title: '肉本 餐廳端' };

const NAV = [
  ['/', '總覽'], ['/receive', '驗收入庫'], ['/breakdown', '分切拆解'], ['/stock', '庫存批號'],
  ['/recipes', '食譜'], ['/menu', '菜單毛利'], ['/sales', '銷售匯入'], ['/items', '品項設定'],
];

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-Hant">
      <body>
        <header className="top">
          <b>肉本</b><span>餐廳端</span>
          <nav>{NAV.map(([href, t]) => <Link key={href} href={href}>{t}</Link>)}</nav>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
