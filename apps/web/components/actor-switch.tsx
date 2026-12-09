'use client';
import { useRef } from 'react';

export function ActorSwitch({ action, current, people }: { action: (fd: FormData) => void; current?: string; people: { id: string; name: string; duties: string[] }[] }) {
  const f = useRef<HTMLFormElement>(null);
  return (
    <form ref={f} action={action} className="actor">
      <label htmlFor="actor">目前身份</label>
      <select id="actor" name="actor" defaultValue={current} onChange={() => f.current?.requestSubmit()}>
        {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.duties.length ? `（${p.duties.slice(0, 2).join('、')}）` : ''}</option>)}
      </select>
      <noscript><button type="submit">切換</button></noscript>
    </form>
  );
}
