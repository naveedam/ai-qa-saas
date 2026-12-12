import { useQuery } from '@tanstack/react-query';
import { supabase } from '../lib/supabase';

/** Screenshots live in a private bucket; show them through short-lived signed URLs. */
export function Screenshot({ path, alt }: { path: string; alt: string }) {
  const q = useQuery({
    queryKey: ['signed', path],
    staleTime: 50 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.storage.from('artifacts').createSignedUrl(path, 3600);
      if (error) throw error;
      return data.signedUrl;
    },
  });
  if (!q.data) return <div className="h-40 w-full animate-pulse rounded-md bg-muted" />;
  return (
    <a href={q.data} target="_blank" rel="noreferrer">
      <img src={q.data} alt={alt} loading="lazy" className="max-h-72 w-full rounded-md border border-border object-cover object-top" />
    </a>
  );
}

export function ReproSteps({ steps }: { steps: unknown }) {
  const list = Array.isArray(steps) ? steps.filter((s): s is string => typeof s === 'string') : [];
  if (!list.length) return null;
  return (
    <ol className="list-decimal space-y-0.5 pl-5 text-sm">
      {list.map((s, i) => <li key={i}>{s}</li>)}
    </ol>
  );
}

export function EvidenceList({ title, items }: { title: string; items: unknown }) {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return null;
  return (
    <div>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      <ul className="mt-1 space-y-0.5 font-mono text-xs">
        {list.slice(0, 10).map((x, i) => (
          <li key={i} className="break-all">
            {typeof x === 'string' ? x : x && typeof x === 'object' && 'url' in x
              ? `${(x as { method?: string }).method ?? ''} ${(x as { url: string }).url} → ${(x as { status?: number; error?: string }).status ?? (x as { error?: string }).error ?? ''}`
              : JSON.stringify(x)}
          </li>
        ))}
      </ul>
    </div>
  );
}
