import Link from 'next/link';
import { Icon } from './icon';
import { node, prevOf, nextOf, type NodeKey } from '@/lib/flow';

/** 每頁頂端：這個功能在流程中的位置，上一步從哪來、下一步往哪去 */
export function FlowNav({ here }: { here: NodeKey }) {
  const me = node(here), prev = prevOf(here), next = nextOf(here);
  return (
    <nav className="flownav" aria-label="流程位置">
      <div className="fn-col">
        <span className="fn-k">上游</span>
        {prev.length ? prev.map((n) => (
          <Link key={n.key + n.label} href={n.href} className="chip"><Icon name={n.icon} size={16} />{n.title}<small>{n.label}</small></Link>
        )) : <span className="fn-none">起點</span>}
      </div>
      <div className="fn-me"><Icon name={me.icon} size={22} /><b>{me.title}</b>{me.step && <small>SOP {me.step}</small>}</div>
      <div className="fn-col">
        <span className="fn-k">下游</span>
        {next.length ? next.map((n) => (
          <Link key={n.key + n.label} href={n.href} className="chip"><Icon name={n.icon} size={16} />{n.title}<small>{n.label}</small></Link>
        )) : <span className="fn-none">終點</span>}
      </div>
    </nav>
  );
}
