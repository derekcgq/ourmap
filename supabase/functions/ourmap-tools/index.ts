// Two helpers for signed-in map members, each with a daily limit:
//  {do: 'where', text}  reads a pasted Google Maps, Apple Maps or Amap link and returns the spot and name
//  {do: 'tr', text, to} translates a short text between Chinese and English
const ORIGIN = 'https://derekcgq.github.io';
const cors = (r: Request) => ({ 'Access-Control-Allow-Origin': ORIGIN, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': r.headers.get('access-control-request-headers') ?? 'authorization, apikey, content-type, x-client-info', 'Vary': 'Origin, Access-Control-Request-Headers' });
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

async function allowed(req: Request, what: string) {
  const tok = req.headers.get('x-ourmap');                              // the database's own checks, for testing
  if (tok) { const r = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/ourmap_push_keys', { method: 'POST', headers: { authorization: 'Bearer ' + Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), apikey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, 'content-type': 'application/json' }, body: JSON.stringify({ tok }) }); return r.ok }
  const auth = req.headers.get('authorization') ?? '', apikey = req.headers.get('apikey') ?? '';
  if (!auth.startsWith('Bearer ') || !apikey) return false;
  const r = await fetch(Deno.env.get('SUPABASE_URL') + '/rest/v1/rpc/ourmap_use', { method: 'POST', headers: { authorization: auth, apikey, 'content-type': 'application/json' }, body: JSON.stringify({ what }) });
  return r.ok && (await r.json()) === true;
}

const MAP_HOSTS = /(^|\.)(google\.[a-z.]+|goo\.gl|maps\.app\.goo\.gl|g\.co|apple\.com|amap\.com|gaode\.com|baidu\.com|openstreetmap\.org)$/i;
const ok = (lat: number, lng: number) => Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && !(lat === 0 && lng === 0);
const dec = (s: string) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')) } catch { return s } };

function read(u: URL): { lat?: number; lng?: number; name?: string } {
  const s = u.href, q = u.searchParams, out: { lat?: number; lng?: number; name?: string } = {};
  const exact = s.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/), at = s.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
  const ll = (q.get('ll') || q.get('q') || q.get('query') || q.get('daddr') || q.get('center') || '').match(/^\s*(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)\s*$/);
  if (exact) { out.lat = +exact[1]; out.lng = +exact[2] } else if (ll) { out.lat = +ll[1]; out.lng = +ll[2] } else if (at) { out.lat = +at[1]; out.lng = +at[2] }
  const pos = q.get('position') || q.get('location');                  // Amap: lng,lat
  if (out.lat == null && pos) { const m = pos.match(/(-?\d+\.\d+),(-?\d+\.\d+)/); if (m) { out.lat = +m[2]; out.lng = +m[1] } }
  const place = u.pathname.match(/\/maps\/place\/([^/]+)/);
  const nm = place ? dec(place[1]) : q.get('name') || (q.get('q') && !ll ? q.get('q') : '') || q.get('query') || q.get('address') || '';
  if (nm && !/^-?\d+\.\d+,\s*-?\d+\.\d+$/.test(nm)) out.name = dec(nm).split(',')[0].trim().slice(0, 120);
  return out;
}

async function where(text: string) {
  const m = text.match(/https?:\/\/[^\s<>"'，。]+/); if (!m) return { none: true };
  let u: URL; try { u = new URL(m[0]) } catch { return { none: true } }
  let best: { lat?: number; lng?: number; name?: string } = read(u);
  for (let i = 0; i < 6 && !(best.lat != null && best.name); i++) {
    if (!MAP_HOSTS.test(u.hostname)) return { none: true };
    const r = await fetch(u.href, { redirect: 'manual', headers: { 'user-agent': UA, 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' } });
    const loc = r.headers.get('location');
    if (loc) {
      u = new URL(loc, u); const c = u.searchParams.get('continue'); if (/consent\./.test(u.hostname) && c) u = new URL(c);
      const x = read(u); best = { lat: best.lat ?? x.lat, lng: best.lng ?? x.lng, name: best.name || x.name }; continue;
    }
    if (r.ok && best.lat == null) {                                      // the page itself may carry the spot
      const html = (await r.text()).slice(0, 400000);
      const meta = html.match(/content="https:\/\/maps\.google\.com\/maps\/api\/staticmap\?center=(-?\d+\.\d+)%2C(-?\d+\.\d+)/) || html.match(/\[null,null,(-?\d+\.\d{4,}),(-?\d+\.\d{4,})\]/);
      if (meta) { best.lat = +meta[1]; best.lng = +meta[2] }
      const t = html.match(/<meta (?:property|itemprop)="(?:og:title|name)" content="([^"]+)"/);
      if (t && !best.name) best.name = t[1].split(' · ')[0].replace(/ - Google Maps$/, '').trim().slice(0, 120);
    } else await r.body?.cancel();
    break;
  }
  return best.lat != null && ok(best.lat, best.lng!) ? { lat: best.lat, lng: best.lng, name: best.name || '' } : best.name ? { name: best.name } : { none: true };
}

async function tr(text: string, to: string) {
  const tl = to === 'zh' ? 'zh-CN' : 'en';
  try {
    const r = await fetch('https://translate.googleapis.com/translate_a/single?' + new URLSearchParams({ client: 'gtx', sl: 'auto', tl, dt: 't', q: text }), { headers: { 'user-agent': UA } });
    if (r.ok) { const j = await r.json(); const t = (j?.[0] || []).map((x: unknown[]) => x?.[0] ?? '').join(''); if (t) return t }
  } catch (e) { console.warn('tr g', String(e)) }
  const sl = tl === 'en' ? 'zh-CN' : 'en';
  const r = await fetch('https://api.mymemory.translated.net/get?' + new URLSearchParams({ q: text.slice(0, 480), langpair: `${sl}|${tl}` }));
  const j = await r.json(); return String(j?.responseData?.translatedText || '');
}

Deno.serve(async req => {
  const out = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors(req), 'content-type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return out({ error: 'method' }, 405);
  try {
    const b = await req.json().catch(() => ({})), text = typeof b.text === 'string' ? b.text.slice(0, 2000) : '';
    if (!text.trim()) return out({ error: 'bad' }, 400);
    if (b.do === 'where') { if (!(await allowed(req, 'where'))) return out({ error: 'limit' }, 403); return out(await where(text)) }
    if (b.do === 'tr') { if (!(await allowed(req, 'tr'))) return out({ error: 'limit' }, 403); return out({ text: await tr(text, b.to === 'zh' ? 'zh' : 'en') }) }
    return out({ error: 'bad' }, 400);
  } catch (e) { console.error(String(e)); return out({ error: 'busy' }, 502) }
});
