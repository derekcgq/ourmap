// Pexels photo search for signed-in map members. The key stays here, never in the page.
const ORIGIN = 'https://derekcgq.github.io';
const cors = (r: Request) => ({ 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': r.headers.get('access-control-request-headers') ?? 'authorization, apikey, content-type, x-client-info', 'Vary': 'Origin, Access-Control-Request-Headers' });
const norm = (s: string) => ' ' + s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';

async function allowed(req: Request, what: string) {
  const auth = req.headers.get('authorization') ?? '', apikey = req.headers.get('apikey') ?? '';
  if (!auth.startsWith('Bearer ') || !apikey) return false;
  const r = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/ourmap_use', { method: 'POST', headers: { authorization: auth, apikey, 'content-type': 'application/json' }, body: JSON.stringify({ what }) });
  return r.ok && (await r.json()) === true;
}

Deno.serve(async (req) => {
  const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors(req), 'content-type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return out({ error: 'method' }, 405);
  try {
    if (!(await allowed(req, 'photos'))) return out({ error: 'not allowed' }, 403);
    const key = Deno.env.get('PEXELS_API_KEY')?.trim();
    if (!key) return out({ off: true, photos: {} });
    const body = await req.json().catch(() => ({}));
    const qs = [...new Set((Array.isArray(body.q) ? body.q : []).filter((x: unknown) => typeof x === 'string' && x.length > 1 && x.length <= 70))].slice(0, 20) as string[];
    const photos: Record<string, unknown[]> = {}; let limited = false, bad = false;
    await Promise.all(qs.map(async (q) => {
      const r = await fetch('https://api.pexels.com/v1/search?' + new URLSearchParams({ query: q, per_page: '20', orientation: 'landscape' }), { headers: { Authorization: key } });
      if (r.status === 429) { limited = true; return; }
      if (!r.ok) { if (r.status === 401 || r.status === 403) bad = true; return; }
      const want = norm(q.split(',')[0]);
      // keep only photos whose own title names the place or dish, so a wrong town is not shown
      photos[q] = ((await r.json()).photos ?? []).filter((p: any) => norm((p.alt ?? '') + ' ' + (p.url ?? '')).includes(want)).slice(0, 3)
        .map((p: any) => ({ src: p.src?.large, small: p.src?.medium, alt: p.alt ?? '', by: p.photographer ?? '', url: p.url }));
    }));
    return out({ photos, limited, bad });
  } catch (e) { console.error(e); return out({ error: 'failed' }, 500); }
});

