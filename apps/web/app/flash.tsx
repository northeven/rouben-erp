export function Flash({ sp }: { sp: Record<string, string | string[] | undefined> }) {
  const err = typeof sp.error === 'string' ? sp.error : null;
  const ok = typeof sp.ok === 'string' ? sp.ok : null;
  if (err) return <div className="flash err" role="alert">{err}</div>;
  if (ok) return <div className="flash" role="status">{ok}</div>;
  return null;
}
export type SP = Promise<Record<string, string | string[] | undefined>>;
