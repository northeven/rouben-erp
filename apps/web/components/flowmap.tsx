import Link from 'next/link';
import { Icon } from './icon';
import { NODES, EDGES, node, prevOf, nextOf } from '@/lib/flow';
import type { NodeStatus } from '@/lib/status';

const R = 46;

function geom(e: (typeof EDGES)[number]) {
  const a = node(e.from), b = node(e.to);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
  const bend = e.bend ?? 0;
  const cx = (a.x + b.x) / 2 + nx * bend, cy = (a.y + b.y) / 2 + ny * bend;
  // 起訖點：從圓心往控制點方向退一個半徑
  const off = (px: number, py: number, tx: number, ty: number, r: number) => {
    const l = Math.hypot(tx - px, ty - py);
    return [px + ((tx - px) / l) * r, py + ((ty - py) / l) * r];
  };
  const [sx, sy] = off(a.x, a.y, cx, cy, R + 6);
  const [ex, ey] = off(b.x, b.y, cx, cy, R + 12);
  const mx = 0.25 * sx + 0.5 * cx + 0.25 * ex, my = 0.25 * sy + 0.5 * cy + 0.25 * ey;
  return { d: `M${sx},${sy} Q${cx},${cy} ${ex},${ey}`, mx, my };
}

export function FlowMap({ status }: { status: Partial<Record<string, NodeStatus>> }) {
  return (
    <>
      <svg className="map" viewBox="0 0 1220 640" role="img" aria-label="功能關係圖：點選圖示進入功能">
        <defs>
          <marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="var(--fat2)" />
          </marker>
        </defs>
        {EDGES.filter((e) => !e.hideOnMap).map((e) => {
          const g = geom(e);
          return <path key={e.from + e.to} d={g.d} className={`edge ${e.dashed ? 'dash' : ''}`} markerEnd="url(#arr)" />;
        })}
        {EDGES.filter((e) => !e.hideOnMap).map((e) => {
          const g = geom(e), w = e.label.length * 14 + 12;
          return (
            <g key={'l' + e.from + e.to} className="elabel" aria-hidden="true">
              <rect x={g.mx - w / 2} y={g.my - 11} width={w} height={22} rx={6} />
              <text x={g.mx} y={g.my + 5} textAnchor="middle">{e.label}</text>
            </g>
          );
        })}
        {NODES.map((n) => {
          const s = status[n.key];
          return (
            <Link key={n.key} href={n.href} aria-label={`${n.title}：${n.desc}${s ? `。${s.text}` : ''}`}>
              <circle className="disc" cx={n.x} cy={n.y} r={R} />
              <Icon name={n.icon} size={34} x={n.x - 17} y={n.y - 17} />
              {s?.count ? (
                <g className="badge"><circle cx={n.x + 34} cy={n.y - 34} r={14} /><text x={n.x + 34} y={n.y - 29} textAnchor="middle">{s.count}</text></g>
              ) : null}
              <text className="ntitle" x={n.x} y={n.y + R + 24} textAnchor="middle">{n.title}</text>
              {s && <text className={`nsub ${s.warn ? 'warn' : ''}`} x={n.x} y={n.y + R + 44} textAnchor="middle">{s.text}</text>}
              {n.step && <text className="step" x={n.x} y={n.y - R - 8} textAnchor="middle">SOP {n.step}</text>}
            </Link>
          );
        })}
      </svg>
      <ol className="maplist">
        {NODES.map((n) => {
          const s = status[n.key], prev = prevOf(n.key), next = nextOf(n.key);
          return (
            <li key={n.key}>
              <Link href={n.href} className="main">
                <span className="disc"><Icon name={n.icon} size={22} /></span>
                <span><b>{n.title}</b>{n.step && <small className="note"> SOP {n.step}</small>}<br /><span className="note">{n.desc}</span></span>
                {s && <span className="cnt" style={s.warn ? undefined : { color: 'var(--mute)', fontWeight: 400 }}>{s.text}</span>}
              </Link>
              <div className="rel">
                {prev.length > 0 && <>來自 {prev.map((p) => p.title).join('、')}　</>}
                {next.length > 0 && <>→ {next.map((p) => `${p.title}（${p.label}）`).join('、')}</>}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
