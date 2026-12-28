'use strict';
{
const C = window.OURMAP, $ = i => document.getElementById(i);
const sb = supabase.createClient(C.url, C.key);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const keep = { get(k) { try { return localStorage.getItem('ourmap-' + k) } catch { return null } }, set(k, v) { try { localStorage.setItem('ourmap-' + k, v) } catch {} } };

let zh = keep.get('lang') !== 'en', who = keep.get('who'), names = null, places = [], photos = [], msgs = [], moments = [], caps = [], ready = false, heard = '', starOnly = false, md = null;
let off = {}, tab = 'map', cur = null, mode = null, draft = null, map = null, markers = new Map(), busy = false;
const wiki = new Map(), urls = new Map();

const T = (a, b) => zh ? a : b;                                          // one language
const two = (a, b) => { const p = zh ? (a || b) : (b || a), s = zh ? b : a; return esc(p) + (s && s !== p ? `<small>${esc(s)}</small>` : '') };
const nm = k => (names && names['name_' + k]) || (k === 'a' ? 'A' : 'B');
const KIND = () => ({
  together: ['一起去过的', 'Been there together', '--both'],
  a: [nm('a') + '喜欢的', nm('a') + "'s favourites", '--me'],
  b: [nm('b') + '喜欢的', nm('b') + "'s favourites", '--her'],
  been_a: [nm('a') + '去过的', nm('a') + ' has been', '--been-a'],
  been_b: [nm('b') + '去过的', nm('b') + ' has been', '--been-b'],
  want: ['想一起去', 'Go together', '--want'],
  trip: ['周边小旅行', 'Nearby trips', '--trip'] });
const keys = p => p.visited_on ? ['together'] : p.kind === 'been' ? (p.liked_a && p.liked_b ? ['been_a', 'been_b'] : ['been_' + p.added_by]) : p.kind !== 'like' ? [p.kind] : ['a', 'b'].filter(k => p['liked_' + k]).concat(p.liked_a || p.liked_b ? [] : [p.added_by]);
const col = p => `var(${KIND()[keys(p).at(-1)][2]})`;
const shown = p => keys(p).some(k => !off[k]);
const ICON = { together: 'M13 21l3-3 5 5 10-10 3 3-13 13z', been: 'M15 12h2.500v21h-2.500zM17.500 13h14l-3.500 4.500 3.500 4.500h-14z', like: 'M23 31l-8-8a5 5 0 0 1 8-6a5 5 0 0 1 8 6z', want: 'M23 12l3 7 7 .6-5.4 4.7 1.7 7.1-6.3-3.8-6.3 3.8 1.7-7.1-5.4-4.7 7-.6z', trip: 'M13 24h20l-4 7H17zM22 11v11h-8zM24 13v9h7z' };
const pin = p => `<svg viewBox="0 0 46 56" aria-hidden="true"><path d="M23 54C18 44 4 36 4 22a19 19 0 0 1 38 0C42 36 28 44 23 54z" fill="${col(p)}" stroke="#fff" stroke-width="2.5"/>${keys(p).length > 1 ? `<path d="M23 54C28 44 42 36 42 22A19 19 0 0 0 23 3z" fill="var(${KIND()[keys(p)[0]][2]})"/>` : ''}<path d="${ICON[p.visited_on ? 'together' : p.kind]}" fill="#fff"/></svg>`;
const today = () => { const t = new Date(); return [t.getFullYear(), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0')].join('-') };

let tt; const toast = (a, b) => { $('toast').textContent = T(a, b); $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => $('toast').hidden = true, 4000) };
const oops = e => { console.error(e); toast('没有保存成功，请检查网络再试一次。', "That didn't save. Check your connection and try again.") };
const ok = r => { if (r.error) throw r.error; return r.data };

/* ---------- data ---------- */
async function load() {
  const [s, p, f, m, mo, ca, ac] = await Promise.all([
    sb.from('settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('places').select('*').order('created_at'),
    sb.from('photos').select('*').order('created_at', { ascending: false }),
    sb.from('messages').select('*').order('created_at'),
    sb.from('moments').select('*').order('created_at'),
    sb.rpc('ourmap_capsules'),
    sb.from('activity').select('*').order('id', { ascending: false }).limit(300)]).then(r => r.map(ok));
  const before = JSON.stringify([names, places, photos, msgs, moments, caps, acts]);
  names = s; places = p; photos = f; msgs = m; moments = mo; caps = ca; acts = ac; ready = true;
  await sign();
  return before !== JSON.stringify([names, places, photos, msgs, moments, caps, acts]);
}
async function sign() {                                                  // private photos need short-lived links
  const now = Date.now(), need = [...photos.flatMap(f => f.thumb ? [f.path, f.thumb] : [f.path]), ...msgs.filter(m => m.path).map(m => m.path)].filter(p => !(urls.get(p)?.till > now + 6e5));
  if (!need.length) return;
  const r = await sb.storage.from(C.bucket).createSignedUrls(need, 86400);
  for (const u of r.data || []) if (u.signedUrl) urls.set(u.path, { url: u.signedUrl, till: now + 864e5 });
}
const pics = p => photos.filter(f => f.place_id === p.id && urls.has(f.path));
const isVid = f => /\.(mp4|mov|webm)$/i.test(f.path);
let filling2 = false;
async function thumbFill() {                                           // older photos get a small preview, a few at a time
  if (filling2 || busy || document.hidden) return; const todo = photos.filter(f => !f.thumb && !isVid(f) && urls.has(f.path)).slice(0, 4); if (!todo.length) return;
  filling2 = true; let done = 0;
  for (const f of todo) {
    try {
      const blob = await (await fetch(urls.get(f.path).url)).blob(), t = await shrink(blob, 960), tp = f.path.replace(/\.\w+$/, '.t.jpg');
      ok(await sb.storage.from(C.bucket).upload(tp, t, { contentType: 'image/jpeg', cacheControl: '31536000', upsert: true }));
      const r = ok(await sb.from('photos').update({ thumb: tp }).eq('id', f.id).select()); if (r.length) { f.thumb = tp; done++ }
    } catch (x) { console.warn(x); break }
  }
  filling2 = false; if (done) { await sign().catch(console.warn); setTimeout(thumbFill, 3000) }
}
const big = f => urls.get(f.path)?.url || '', little = f => (f.thumb && urls.get(f.thumb)?.url) || big(f);   // full photo, and its small preview
async function refresh() {
  if (!ready || busy || document.hidden) return;
  try { if (await load()) { draw(); if (mode === 'chat') chat(); else hear(); live() } thumbFill() } catch (e) { console.warn(e) }
}
async function patch(p, v) { const r = ok(await sb.from('places').update(v).eq('id', p.id).select()); if (!r.length) throw Error('not saved'); Object.assign(p, r[0]); if ('visited_on' in v) await load().catch(console.warn); draw() }

/* Wikipedia: many titles per request, remembered on this phone for 30 days */
let wikiStop = 0;
try { const c = JSON.parse(keep.get('wiki4') || '{}'), old = Date.now() - 2592e6; for (const [k, v] of Object.entries(c)) if (v.t > old) wiki.set(k, v) } catch {}
let wt; const wikiKeep = () => { clearTimeout(wt); wt = setTimeout(() => keep.set('wiki4', JSON.stringify(Object.fromEntries([...wiki].slice(-700)))), 800) };
const get = async u => { const r = await fetch(u); if (r.status === 429) { wikiStop = Date.now() + 12e4; throw Error('busy') } if (!r.ok) throw Error(r.status); return r.json() };
const api = (lang, q) => `https://${lang}.wikipedia.org/w/api.php?` + new URLSearchParams({ action: 'query', format: 'json', formatversion: 2, origin: '*', ...(lang === 'zh' ? { variant: 'zh-cn' } : {}), ...q });
const PAGE = lang => ({ prop: 'extracts|pageimages|coordinates|langlinks|pageprops|info', exintro: 1, explaintext: 1, exsentences: 2, exlimit: 20, piprop: 'thumbnail', pithumbsize: 960, pilimit: 20, colimit: 20, lllang: lang === 'zh' ? 'en' : 'zh', lllimit: 20, ppprop: 'disambiguation', inprop: 'varianttitles' });
const pack = (lang, g) => g.missing || g.invalid || g.pageprops?.disambiguation !== undefined ? { t: Date.now(), none: 1 } : {
  t: Date.now(), title: g.title, name: (lang === 'zh' && g.varianttitles?.['zh-cn']) || g.title, text: (g.extract || '').trim(), img: g.thumbnail?.source || '', other: g.langlinks?.[0]?.title || '',
  lat: g.coordinates?.[0]?.lat ?? null, lng: g.coordinates?.[0]?.lon ?? null, link: `https://${lang}.m.wikipedia.org/wiki/${encodeURIComponent(g.title.replace(/ /g, '_'))}` };
async function pages(lang, titles) {
  const need = [...new Set(titles.filter(t => t && !/[|#<>\[\]{}]/.test(t) && !wiki.has(lang + ':' + t)))];
  for (let i = 0; i < need.length; i += 20) {
    if (Date.now() < wikiStop) throw Error('busy');
    const part = need.slice(i, i + 20), q = (await get(api(lang, { ...PAGE(lang), redirects: 1, ...(lang === 'zh' ? { converttitles: 1 } : {}), titles: part.join('|') }))).query || {};
    const step = {}; for (const k of ['normalized', 'converted', 'redirects']) for (const m of q[k] || []) step[m.from] = m.to;
    const by = new Map((q.pages || []).map(g => [g.title, g]));
    for (const t of part) { let x = t; for (let n = 0; n < 6 && !by.has(x) && step[x]; n++) x = step[x]; const g = by.get(x); wiki.set(lang + ':' + t, g ? pack(lang, g) : { t: Date.now(), none: 1 }) }
  }
  if (need.length) wikiKeep();
}
const W = (lang, t) => { const w = t && wiki.get(lang + ':' + t); return w && !w.none ? w : null };
const wk = p => ({ zh: W('zh', p.wiki_zh), en: W('en', p.wiki_en) });
const https = u => u && u.startsWith('https://') ? u : '';
const small = u => u.replace('/960px-', '/500px-');
const wimg = p => { const w = wk(p); return https(w.en?.img) || https(w.zh?.img) };

/* Pexels: nicer photos through our own members-only service; titles must name the place */
const px = new Map(); let pxStop = 0, pxBusy = false;
try { const old = Date.now() - 2592e6; for (const [k, v] of Object.entries(JSON.parse(keep.get('px1') || '{}'))) if (v.t > old) px.set(k, v) } catch {}
const pxName = o => (o.name_en || '').replace(/\(.*?\)/g, '').replace(/^(the|around)\s+/i, '').trim().slice(0, 70);
const PX = o => (px.get(pxName(o))?.p || []).filter(f => https(f.src) && https(f.small) && https(f.url));
async function pexels(list) {
  if (pxBusy || Date.now() < pxStop || !ready) return;
  const need = [...new Set(list.map(pxName).filter(n => n.length > 1 && !px.has(n)))].slice(0, 60); if (!need.length) return;
  pxBusy = true; let got = false;
  try {
    for (let i = 0; i < need.length; i += 20) {
      const { data, error } = await sb.functions.invoke('ourmap-photos', { body: { q: need.slice(i, i + 20) } });
      if (error || data?.off || data?.bad) { pxStop = Date.now() + 6e5; break }
      for (const [k, p] of Object.entries(data.photos || {})) { px.set(k, { t: Date.now(), p }); got = true }
      if (data.limited) { pxStop = Date.now() + 36e5; break }
    }
  } catch (x) { console.warn(x); pxStop = Date.now() + 6e5 }
  pxBusy = false;
  if (got) { keep.set('px1', JSON.stringify(Object.fromEntries([...px].slice(-500)))); if (mode === 'card') card(); if (mode === 'ask') askDraw(); list0() }
}
/* Wikimedia Commons: reviewed "quality" photos, one request when a place is opened */
const cm = new Map();
try { const old = Date.now() - 2592e6; for (const [k, v] of Object.entries(JSON.parse(keep.get('cm1') || '{}'))) if (v.t > old) cm.set(k, v) } catch {}
const plain = t => new DOMParser().parseFromString(t || '', 'text/html').body.textContent.trim().replace(/\s+/g, ' ');
const flat = t => ' ' + (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() + ' ';
const cmKey = p => pxName(p).split(',')[0].replace(/ (ancient|old) town$/i, '').trim();
const SCENE = /skyline|panorama|view|aerial|night|sunset|sunrise|old town|lake|beach|bay|bridge|temple|tower|mountain|harbou?r|river|street|square|garden|pagoda|village|landscape|from /i;
const ODD = /aircraft|airbus|boeing|locomotive|\btrain|\btram|\bbus\b|\bcar\b|station|airport|portrait|\bmap\b|coin|stamp|painting|drawing|manuscript|beetle|butterfly|\bbird|\bfly\b|spider|lizard|frog|snake|specimen|mineral|fossil|bronze|statuette|interior|football|match|conference|\bship\b|19\d\d[- ]/i;
async function commons(p) {
  const k = cmKey(p); if (k.length < 3 || cm.has(p.id + k) || Date.now() < wikiStop) return;
  cm.set(p.id + k, { t: Date.now(), p: [] });
  const g = guide(p), a = g && g[3] <= 60 ? g[0].split(' and ')[0] : '', more = a && !flat(k).includes(flat(a)) && !flat(a).includes(flat(k)) ? ` "${a}"` : '';
  try {
    const q = (await get('https://commons.wikimedia.org/w/api.php?' + new URLSearchParams({ action: 'query', format: 'json', formatversion: 2, origin: '*', generator: 'search', gsrnamespace: 6, gsrlimit: 30, gsrsearch: `"${k.replace(/"/g, '')}"${more} filetype:bitmap haswbstatement:P6731=Q63348069|P6731=Q63348049`, prop: 'imageinfo', iiprop: 'url|size|extmetadata', iiurlwidth: 960, iiextmetadatafilter: 'Artist|LicenseShortName|ImageDescription' }))).query;
    const found = (q?.pages || []).map(x => ({ i: x.imageinfo?.[0], n: x.title.replace(/^File:|\.\w+$/g, ''), o: x.index })).filter(x => x.i && https(x.i.thumburl) && x.i.width >= 1200 && x.i.width > x.i.height * 1.15 && !ODD.test(x.n) && flat(x.n + ' ' + plain(x.i.extmetadata?.ImageDescription?.value)).includes(flat(k)))
      .map(x => ({ src: x.i.thumburl, by: plain(x.i.extmetadata?.Artist?.value).slice(0, 60) || 'Wikimedia Commons', lic: plain(x.i.extmetadata?.LicenseShortName?.value).slice(0, 30), url: x.i.descriptionurl, alt: x.n, good: SCENE.test(x.n), o: x.o }));
    cm.set(p.id + k, { t: Date.now(), p: found.sort((x, y) => y.good - x.good || x.o - y.o).slice(0, 5) });
    keep.set('cm1', JSON.stringify(Object.fromEntries([...cm].slice(-200))));
  } catch (x) { cm.delete(p.id + k); console.warn(x); return }
  if (cur === p.id && mode === 'card') card();
}
const CM = p => (cm.get(p.id + cmKey(p))?.p || []).filter(f => https(f.src) && https(f.url));
const list0 = () => { if (ready && names) list() };
let filling = false;
async function wikiAll() {                                                // photos and descriptions fill themselves in
  if (filling || Date.now() < wikiStop) return;
  const z = places.map(p => p.wiki_zh).filter(t => t && !wiki.has('zh:' + t)), e = places.map(p => p.wiki_en).filter(t => t && !wiki.has('en:' + t));
  if (!z.length && !e.length) return pexels(places);
  filling = true; try { await pages('zh', z); await pages('en', e) } catch (x) { console.warn(x) } filling = false;
  if (mode === 'card') card(); list(); pexels(places);
}

/* ---------- finding places by name ---------- */
const cjk = s => /[\u3400-\u9fff]/.test(s || '');
const km = (a, b, c, d) => { const q = Math.PI / 180, x = (d - b) * q * Math.cos((a + c) / 2 * q), y = (c - a) * q; return 6371 * Math.hypot(x, y) };
let last = 0;
async function osm(q, n = 6, near = false) {                                            // OpenStreetMap search, at most one a second
  const wait = last + 1100 - Date.now(); last = Math.max(Date.now(), last + 1100); if (wait > 0) await new Promise(y => setTimeout(y, wait));
  return get('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q, format: 'jsonv2', limit: n, namedetails: 1, extratags: 1, addressdetails: 1, 'accept-language': zh ? 'zh-Hans,zh,en' : 'en', ...(near ? { viewbox: '103.6,1.48,104.1,1.15', bounded: 1 } : {}) }));
}
async function links(x) {                                                 // map result -> Wikipedia page names
  x = x || {};
  if (/^Q\d+$/.test(x.wikidata || '')) { const s = (await get(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${x.wikidata}&props=sitelinks&sitefilter=enwiki|zhwiki&format=json&origin=*`)).entities?.[x.wikidata]?.sitelinks || {}; return { wiki_en: s.enwiki?.title || '', wiki_zh: s.zhwiki?.title || '' } }
  const o = { wiki_zh: '', wiki_en: '' }; if (/^(en|zh):/.test(x.wikipedia || '')) o['wiki_' + x.wikipedia.slice(0, 2)] = x.wikipedia.slice(3); return o;
}
const PROV = /^(中国|黑龙江|内蒙古?|北京|天津|上海|重庆|河北|山西|辽宁|吉林|江苏|浙江|安徽|安微|福建|江西|山东|河南|湖北|湖南|广东|广西|海南|四川|贵州|云南|西藏|陕西|甘肃|青海|宁夏|新疆|台湾|新加坡|马来西亚|印尼|日本|泰国|韩国)省?(?=.{2,})/;
const tries = n => { const b = cjk(n) ? n.replace(PROV, '').trim() : ''; return b && b !== n ? [n, b] : [n] };
async function lookup(names, tick = () => {}) {                           // names -> places with spot, photo and text
  const out = names.map(n => ({ q: n, name_zh: '', name_en: '', wiki_zh: '', wiki_en: '', lat: null, lng: null }));
  try {
    await pages('zh', names.filter(cjk).flatMap(tries)); await pages('en', names.filter(n => !cjk(n)));
    for (const o of out) for (const t of tries(o.q)) {
      const l = cjk(o.q) ? 'zh' : 'en', w = W(l, t); if (!w || o['wiki_' + l]) continue;
      o['wiki_' + l] = w.title; o['name_' + l] = l === 'zh' ? t : w.title; o.lat = w.lat; o.lng = w.lng; wiki.set(l + ':' + w.title, w);
      const m = l === 'zh' ? 'en' : 'zh'; o['wiki_' + m] = w.other;
    }
    await pages('zh', out.map(o => o.wiki_zh)); await pages('en', out.map(o => o.wiki_en));
    for (const o of out) { const z = W('zh', o.wiki_zh), e = W('en', o.wiki_en); if (o.lat == null) { const g = [z, e].find(w => w?.lat != null); if (g) { o.lat = g.lat; o.lng = g.lng } } o.name_zh ||= z?.name || ''; o.name_en ||= e?.name || '' }
  } catch (x) { console.warn(x) }
  let n = 0; const left = out.filter(o => o.lat == null);
  for (const o of left) {
    tick(++n, left.length);
    try {
      const h = (await osm(o.q, 1))[0]; if (!h) continue;
      const d = h.namedetails || {}; o.lat = +h.lat; o.lng = +h.lon;
      if (!o.wiki_zh && !o.wiki_en) {
        Object.assign(o, await links(h.extratags).catch(() => ({}))); await pages('zh', [o.wiki_zh]).catch(() => {}); await pages('en', [o.wiki_en]).catch(() => {});
        o.name_zh = cjk(o.q) ? tries(o.q).at(-1) : d['name:zh-Hans'] || d['name:zh'] || W('zh', o.wiki_zh)?.name || ''; o.name_en = cjk(o.q) ? d['name:en'] || W('en', o.wiki_en)?.name || '' : o.q;
      }
    } catch (x) { console.warn(x) }
  }
  for (const o of out) if (!o.name_zh && !o.name_en) o[cjk(o.q) ? 'name_zh' : 'name_en'] = o.q;
  return out;
}
const onMap = o => places.find(p => (o.wiki_zh && p.wiki_zh === o.wiki_zh) || (o.wiki_en && p.wiki_en === o.wiki_en) || (o.name_zh && p.name_zh === o.name_zh) || (o.name_en && p.name_en.toLowerCase() === o.name_en.toLowerCase()));
const fresh = (o, kind, by, v = {}) => ({ name_zh: o.name_zh, name_en: o.name_en, wiki_zh: o.wiki_zh, wiki_en: o.wiki_en, lat: o.lat, lng: o.lng, kind, added_by: by, liked_a: kind === 'like' && by === 'a', liked_b: kind === 'like' && by === 'b', ...v });

/* ---------- nearby ideas: sights and food ---------- */
const ideas = new Map();
const DULL = /站$|车厂|[中小]学|学院|大学|学校|医院|大[厦廈]|酒店|电信|電信|能源|公司|集团|银行|銀行|[领領]事[馆館]|大使[馆館]|机场$|機場$|理事会|高速|隧道|地铁|地鐵|选区|選區|街道$|社区|监狱|工业|事件|空难|火灾|地震|线$|線$|航空|电视|電視|广播|法院|警察|派出所/;
const item = (s, food) => { const [a, b, t, c] = s.split('|'), [lat, lng] = (c || '').split(',').map(Number); return { name_zh: a, name_en: b, wiki_zh: t === '-' || (food && t === '') ? '' : t || a, wiki_en: '', lat: c ? lat : null, lng: c ? lng : null } };
const guide = p => (window.OURMAP_GUIDE || []).filter(g => km(p.lat, p.lng, g[1], g[2]) < g[3]).sort((a, b) => a[3] - b[3])[0];
async function findIdeas(p) {
  if (ideas.has(p.id)) return; const v = { see: [], eat: [], busy: true }; ideas.set(p.id, v);
  const g = guide(p), same = o => o.name_zh === p.name_zh || (p.wiki_zh && o.wiki_zh === p.wiki_zh);
  if (g) { v.see = g[4].split(';').map(x => item(x)).filter(o => !same(o)); v.eat = g[5].split(';').map(x => item(x, true)) }
  try {
    await pages('zh', [...v.see, ...v.eat].map(o => o.wiki_zh));
    for (const o of v.see) { const w = W('zh', o.wiki_zh); if (w?.lat != null && km(w.lat, w.lng, g[1], g[2]) > g[3] + 150) o.wiki_zh = '' }   // same name, wrong place
    if (!g || g[3] < 150) {                                               // add well-known places within 10 km
      const q = (await get(api('zh', { generator: 'geosearch', ggscoord: p.lat + '|' + p.lng, ggsradius: 10000, ggslimit: 50, prop: 'pageimages|langlinks', piprop: 'name', pilimit: 50, lllimit: 500 }))).query;
      const top = (q?.pages || []).filter(x => x.pageimage && !DULL.test(x.title) && !/\.svg$/i.test(x.pageimage)).sort((a, b) => (b.langlinks?.length || 0) - (a.langlinks?.length || 0)).slice(0, 10).map(x => x.title);
      await pages('zh', top);
      const have = new Set(v.see.flatMap(o => [o.name_zh, W('zh', o.wiki_zh)?.title]));
      for (const t of top) { const w = W('zh', t); if (!w || v.see.length >= 8 || have.has(w.title) || have.has(w.name) || DULL.test(w.name) || p.wiki_zh === t || w.name === p.name_zh) continue; v.see.push({ name_zh: w.name, name_en: w.other, wiki_zh: w.title, wiki_en: w.other, lat: w.lat, lng: w.lng }) }
    }
  } catch (x) { console.warn(x); v.later = true }
  pexels([...v.see, ...v.eat].filter(o => !https(W('zh', o.wiki_zh)?.img)));
  v.busy = false; if (v.later) setTimeout(() => ideas.delete(p.id), 12e4);
  if (cur === p.id && mode === 'card') card();
}
const idea = (o, i, food, at = 'data-want') => {
  const w = W('zh', o.wiki_zh) || W('en', o.wiki_en), fx = https(w?.img) ? null : PX(o)[0], u = small(https(w?.img) || '') || fx?.small, en = o.name_en || w?.other || '', has = !food && onMap({ ...o, wiki_zh: w?.title || o.wiki_zh });
  const pic = u ? `<img src="${esc(u)}" alt="" loading="lazy">` : `<span class="nopic" aria-hidden="true">${food ? '<svg viewBox="0 0 24 24"><path d="M3 11h18a9 9 0 0 1-5 8v1H8v-1a9 9 0 0 1-5-8zM8 8c0-2 2-2 2-4M13 8c0-2 2-2 2-4"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M3 19l6-10 4 6 2-3 6 7z"/></svg>'}</span>`;
  const inner = `${pic}<b>${esc(T(o.name_zh, en || o.name_zh))}</b><small>${esc(T(en, o.name_zh))}</small>${o.area ? `<small class="area">${esc(o.area)}</small>` : ''}${o.why ? `<em>${esc(o.why)}</em>` : zh && w?.text && cjk(w.text) ? `<em>${esc(w.text)}</em>` : ''}${o.food ? `<em>${T('吃：', 'Eat: ')}${esc(o.food)}</em>` : ''}`;
  return `<div class="idea">${w ? `<a href="${esc(w.link)}" target="_blank" rel="noopener">${inner}</a>` : `<div>${inner}</div>`}${fx ? `<a class="credit" href="${esc(fx.url)}" target="_blank" rel="noopener">${esc(fx.by)} / Pexels</a>` : ''}${food ? '' : has ? '<span class="has">✓ 已在地图上<small>On our map</small></span>' : `<button ${at}="${i}">＋ 想一起去<small>Go together</small></button>`}</div>`;
};
function near(p) {
  const v = ideas.get(p.id); if (!v) { findIdeas(p); return near(p) }
  const eatUrl = inCN(p) ? `https://uri.amap.com/search?keyword=${encodeURIComponent('美食')}&center=${p.lng},${p.lat}` : `https://www.google.com/maps/search/restaurants/@${p.lat},${p.lng},14z`;
  const wait = v.busy ? `<p class="src">${T('正在找图片和介绍…', 'Finding photos and details…')}</p>` : '';
  return `<section class="near"><h3>附近景点 · Places to see nearby</h3>${v.see.length ? `<div class="row2" data-row="see" tabindex="0">${v.see.map((o, i) => idea(o, i)).join('')}</div>` : v.busy ? '' : `<p class="src">${T('暂时没找到推荐。', 'No suggestions found yet.')}</p>`}${wait}
<h3>当地美食 · Local food</h3>${v.eat.length ? `<div class="row2" data-row="eat" tabindex="0">${v.eat.map((o, i) => idea(o, i, true)).join('')}</div>` : ''}<a class="btn" href="${esc(eatUrl)}" target="_blank" rel="noopener">找附近的餐厅<small>Find restaurants nearby</small></a>
<p class="src">${T('图片和介绍来自维基百科，去之前请先确认开放时间。', 'Photos and details from Wikipedia. Check opening times before you go.')}</p></section>`;
}
async function wantIdea(it, b) {
  const o = { ...it }, again = () => mode === 'ask' ? askDraw() : mode === 'card' && card(); b.disabled = true; b.textContent = T('正在添加…', 'Adding…');
  const w = W('zh', o.wiki_zh); if (w) { o.wiki_zh = w.title; o.wiki_en ||= w.other; if (w.lat != null && o.lat == null) { o.lat = w.lat; o.lng = w.lng } } else o.wiki_zh = '';
  if (o.lat == null && o.wiki_en) { await pages('en', [o.wiki_en]).catch(() => {}); const e = W('en', o.wiki_en); if (e?.lat != null) { o.lat = e.lat; o.lng = e.lng } }
  if (o.lat == null) { const h = (await osm(o.name_zh, 1))[0]; if (h) { o.lat = +h.lat; o.lng = +h.lon } }
  if (o.lat == null) { toast('找不到准确位置，可以用“添加”在地图上选。', "Couldn't find the exact spot. Use Add to choose it on the map."); return again() }
  const r = ok(await sb.from('places').insert(fresh(o, 'want', who)).select()); places.push(...r); draw(); again(); toast('已加到“想一起去”', 'Added to Go together');
}

/* ---------- search and ask ---------- */
const asking = { q: '', see: null, eat: [], ai: null, busy: false, note: '', past: [], run: 0 }; let aiOff = !C.ai;   // paid in-page AI stays off; people use their own Claude instead
const THEME = [
  [/海边|海滩|沙滩|海岛|岛|beach|island|seaside/i, /滩|湾|岛|beach|island|\bbay\b/i], [/爬山|登山|山|hik|mountain/i, /山|岭|高原|mount|hill|peak/i],
  [/古镇|古城|老街|历史|old town|histor|ancient/i, /古镇|古城|老街|老城|城墙|故宫|old town|ancient|old street|fortress|castle|wall/i], [/寺|庙|教堂|temple|church/i, /寺|庙|教堂|宫|temple|cathedral|church/i],
  [/博物馆|museum/i, /博物|museum/i], [/瀑布|湖|公园|自然|花|waterfall|lake|park|garden|nature/i, /瀑布|湖|公园|花园|植物园|湿地|falls|lake|park|garden|wetland/i],
  [/乐园|迪士尼|环球|孩子|小孩|theme park|disney|kids|famil/i, /乐园|迪士尼|环球|动物园|熊猫|legoland|disney|universal|zoo|panda/i], [/夜市|市场|购物|逛街|market|shopping/i, /街|市场|巷|market|street/i]];
const TASTE = [
  [/面|粉|米线|noodle/i, /面|粉|米线|noodle|pho|laksa|ramen/i], [/辣|麻|spicy/i, /辣|麻婆|水煮|剁椒|冷吃|火锅|担担|钵钵|口味虾|冬阴|spicy|chilli|hotpot|mapo|dan dan|tom yum/i], [/火锅|hotpot|hot pot|steamboat/i, /火锅|steamboat|hotpot/i],
  [/海鲜|鱼|虾|蟹|蚝|seafood|fish|crab|prawn|oyster/i, /鱼|虾|蟹|蚝|蛤|海鲜|生腌|螺|seafood|fish|crab|oyster|clam|shrimp|conch|salmon/i], [/甜|蛋糕|冰|dessert|sweet|cake|ice cream/i, /糕|饼|甜|冰淇淋|蛋挞|清补凉|煎蕊|双皮奶|提拉米苏|拉明顿|林明顿|cake|dessert|gelato|tiramisu|egg tart|churros|crêpe|macaron/i],
  [/烤|烧烤|bbq|barbecue|grill/i, /烤|烧鹅|barbecue|braai|grilled|satay|roast/i], [/包子|饺子|点心|dumpling|dim sum|bun/i, /包|饺|点心|烧麦|馒头|dumpling|dim sum|bun/i], [/牛|羊|beef|lamb|mutton/i, /牛|羊|beef|mutton|lamb/i], [/咖啡|奶茶|茶|coffee|tea/i, /咖啡|奶茶|茶|coffee|tea/i]];
const AREAS = window.OURMAP_AREAS || {};
function find(q) {                                                        // works with no key: our guide and our own map
  const l = q.toLowerCase(), G = window.OURMAP_GUIDE || [], close = /附近|近一点|近点|不远|周末|周边|一日|两天|短途|weekend|near|day trip|close|short trip/i.test(q);
  const eatWord = /吃|美食|菜|餐|饿|小吃|food|eat|dish|restaurant|hungry/i.test(q), words = g => [g[0], ...g[0].split(/ and /), ...(AREAS[g[0]] || '').split(' ')].filter(n => n.length > 1 && l.includes(n.toLowerCase()));
  const area = G.filter(g => words(g).length && !(close && g[0] === 'Singapore'));
  let rest = l; for (const g of G) for (const n of words(g)) rest = rest.replaceAll(n.toLowerCase(), ' ');   // so 西湖 is not read as "lake"
  const th = THEME.filter(t => t[0].test(rest)), ta = TASTE.filter(t => t[0].test(rest));
  const core = l.replace(/[?？!！。，,.]/g, '').trim(), hit = o => [o.name_zh, o.name_en].some(n => n && n.length > 1 && (l.includes(n.toLowerCase()) || (core.length > 1 && n.toLowerCase().includes(core))));
  const see = [], eat = [];
  for (const g of G) {
    const dist = km(1.352, 103.82, g[1], g[2]), inA = area.includes(g); if (close && !area.length && dist > 1300) continue;
    const label = T((AREAS[g[0]] || g[0]).split(' ')[0], g[0]), add = (o, to, sc) => { o.area = label; o.sc = sc + (inA ? 10 : 0) - dist / (close ? 400 : 20000); o.g = g[0]; to.push(o) };
    for (const x of g[4].split(';')) { const o = item(x), t = th.some(t => t[1].test(o.name_zh + ' ' + o.name_en)); if (hit(o)) add(o, see, 100); else if (area.length ? inA && (t || (!th.length && !(eatWord && !/玩|看|去|see|do|visit/i.test(q)))) : t || (close && !th.length && !ta.length && !eatWord)) add(o, see, t ? 5 : 1) }
    for (const x of g[5].split(';')) { const o = item(x, true), t = ta.some(t => t[1].test(o.name_zh + ' ' + o.name_en)); if (hit(o)) add(o, eat, 100); else if (area.length ? inA && (t || (!ta.length && (!th.length || eatWord))) : t || (close && eatWord && !ta.length)) add(o, eat, t ? 5 : 1) }
  }
  const top = (a, cap) => { const n = {}, seen = new Set(); return a.sort((x, y) => y.sc - x.sc).filter(o => !seen.has(o.name_zh) && seen.add(o.name_zh) && (n[o.g] = (n[o.g] || 0) + 1) <= (area.length ? 9 : 2)).slice(0, cap) };
  return { mem: moments.filter(m => core.length > 1 && [m.title, m.story, m.mem_a, m.mem_b, firstHere(m) ? mPlace(m)?.why_zh : '', firstHere(m) ? mPlace(m)?.why_en : ''].some(t => t && t.toLowerCase().includes(core))).sort(byDay).slice(0, 8), mine: places.filter(p => core.length > 1 && [p.name_zh, p.name_en, p.why_zh, p.why_en, p.todo_zh, p.todo_en].some(n => n && (n.toLowerCase().includes(core) || (n.length > 1 && l.includes(n.toLowerCase()))))).slice(0, 8), see: top(see, 10), eat: top(eat, 10) };
}
function askText(q) {                                                     // place names only: no names of people, notes or photos
  const by = k => places.filter(p => keys(p).includes(k)).map(p => T(p.name_zh || p.name_en, p.name_en || p.name_zh)).join(T('、', ', ')), L = [
    ['一起去过', 'Been together', by('together')], ['喜欢的', 'Liked', [by('a'), by('b')].filter(Boolean).join(T('、', ', '))], ['去过的', 'Been to separately', [by('been_a'), by('been_b')].filter(Boolean).join(T('、', ', '))], ['想一起去', 'Want to go together', by('want')]].filter(x => x[2]).map(x => T(x[0] + '：' + x[2], x[1] + ': ' + x[2])).join('\n');
  return T(`请帮我们推荐地方。我们两个人住在新加坡。\n\n问题：${q}\n\n我们地图上的地方：\n${L}\n\n请推荐3到5个真实存在、地图上还没有的地方，用简单的中文和英文各写一句理由，并写上当地值得吃的东西。开放时间、价格和签证请提醒我们自己确认。\n\n最后请单独给一个方便复制的清单，一行一个，格式是“地名：理由”，不要编号。`,
    `Please recommend places for the two of us. We live in Singapore.\n\nQuestion: ${q}\n\nPlaces on our map:\n${L}\n\nSuggest 3 to 5 real places that are not on our map yet. Give one short reason each in simple English and Chinese, and the local food worth trying. Remind us to check opening hours, prices and visas ourselves.\n\nFinish with a separate list that is easy to copy: one per line, in the form "Place: reason", with no numbers.`);
}
async function copy(t) { try { await navigator.clipboard.writeText(t); return true } catch { return false } }
function askDraw() {
  mode = 'ask'; const a = asking, y = $('sheet').scrollTop, rows = [...$('sheet').querySelectorAll('[data-row]')].map(e => [e.dataset.row, e.scrollLeft]), typed = $('aq')?.value;
  const tries = [['周末近一点的海边', 'A beach close by for the weekend'], ['想吃辣的', 'Something spicy'], ['云南有什么好玩好吃的？', 'What to see and eat in Yunnan'], ['马六甲吃什么？', 'What to eat in Malacca']];
  const row = (k, l, at, food) => `<div class="row2" data-row="${k}" tabindex="0">${l.map((o, i) => idea(o, i, food, at)).join('')}</div>`, none = a.see && !a.mine.length && !a.mem?.length && !a.see.length && !a.eat.length;
  $('sheet').innerHTML = `${X}<div class="in"><h2>${two('找地方', 'Find a place')}</h2><br><form id="af" class="row"><input id="aq" type="search" enterkeyhint="search" maxlength="300" aria-label="${T('搜索或提问', 'Search or ask')}" placeholder="${T('搜索，或者问一问', 'Search or ask a question')}" value="${esc(typed ?? a.q)}"><button class="btn go">${T('查找', 'Find')}</button></form>
${a.see ? '' : `<div class="tries">${tries.map(t => `<button data-try="${esc(T(...t))}">${esc(T(...t))}</button>`).join('')}</div>`}
${a.see && !C.ai ? `<section class="near"><h3>问 AI · Ask AI</h3><p class="src">${T('用你自己的 Claude 回答，不另外收费。问题和地图上的地名会自动填好。', 'Uses your own Claude, at no extra cost. Your question and the place names on our map are filled in for you.')}</p>
<div class="acts" style="margin-top:10px"><a class="btn go wide" data-claude href="https://claude.ai/new?q=${encodeURIComponent(askText(a.q))}" target="_blank" rel="noopener">问 Claude<small>Ask Claude</small></a><button class="btn" data-copyask>复制问题<small>Copy for another AI</small></button><button class="btn" data-bulk>粘贴清单<small>Paste its list here</small></button></div></section>` : ''}
${a.busy ? `<p class="src" role="status"><br>${T('正在想推荐…', 'Working on suggestions…')}</p>` : ''}${a.note ? `<p class="src" role="status"><br>${esc(a.note)}</p>` : ''}
${a.ai ? `<section class="near"><h3>推荐 · Suggestions</h3><p>${two(a.ai.reply_zh, a.ai.reply_en)}</p>${a.ai.places.length ? row('ai', a.ai.places, 'data-aiwant') : ''}<p class="src">${T('由 AI 推荐，可能有错，去之前请先确认。', 'Suggested by AI and can be wrong. Check before you go.')}</p></section>` : ''}
${a.mem?.length ? `<section class="near"><h3>我们的回忆 · Our memories</h3>${a.mem.map(m => `<button class="here" data-otdgo="${m.id}"><b>${dayLabel(m)} · ${esc(mTitle(m))}</b><span>${esc((m.story || m['mem_' + who] || m.mem_a || m.mem_b || '').slice(0, 80))}</span></button>`).join('')}</section>` : ''}
${a.mine?.length ? `<section class="near"><h3>我们的地图 · On our map</h3><div class="tries">${a.mine.map(p => `<button data-open="${p.id}" style="--c:${col(p)}"><i class="dot"></i> ${esc(T(p.name_zh || p.name_en, p.name_en || p.name_zh))}</button>`).join('')}</div></section>` : ''}
${a.see?.length ? `<section class="near"><h3>景点 · Places to see</h3>${row('asee', a.see, 'data-awant')}</section>` : ''}${a.eat.length ? `<section class="near"><h3>美食 · Food</h3>${row('aeat', a.eat, '', true)}</section>` : ''}
${none && !a.busy && !a.ai ? `<p class="src"><br>${T('没找到。试试城市名、食物，或者“海边”“古镇”这样的词。', 'Nothing found. Try a city, a food, or words like "beach" or "old town".')}</p>` : ''}</div>`;
  for (const [k, x] of rows) { const e = $('sheet').querySelector(`[data-row=${k}]`); if (e) e.scrollLeft = x }
  openSheet(); $('sheet').scrollTop = y;
}
function askOpen() { cur = null; draft = null; askDraw(); $('sheet').scrollTop = 0; pins() }
async function askRun() {
  const q = $('aq').value.trim(); if (!q) return; const a = asking, run = ++a.run, live = () => a.run === run;
  const show = () => { if (live() && mode === 'ask') askDraw() };
  Object.assign(a, { q, ai: null, note: '', busy: !aiOff }, find(q)); $('aq').value = q; $('aq').blur(); $('sheet').scrollTop = 0; show();
  pages('zh', [...a.see, ...a.eat].map(o => o.wiki_zh)).catch(console.warn).then(() => { show(); if (live()) pexels([...a.see, ...a.eat].filter(o => !https(W('zh', o.wiki_zh)?.img))) });
  if (aiOff) return;
  const by = (k, w) => places.filter(p => keys(p)[0] === k || (w && keys(p).includes(w))).map(p => p.name_en || p.name_zh).join('; ');
  const ctx = [['Been there together', 'together'], ['A likes', 'a'], ['B likes', 'b'], ['A has been', 'been_a'], ['B has been', 'been_b'], ['Want to go together', 'want'], ['Nearby trips', 'trip']].map(([t, k]) => `${t}: ${by(k, k) || '-'}`).join('\n');
  try {
    const { data, error } = await sb.functions.invoke('ourmap-ask', { body: { q, map: ctx, past: a.past } });
    if (!live()) return;
    if (data?.off) { aiOff = true; a.busy = false; return show() }
    if (error) { const e = (await error.context?.json?.().catch(() => null))?.error; throw Error(e || 'busy') }
    const ps = (data.places || []).filter(p => p.name_zh || p.name_en).map(p => ({ name_zh: p.name_zh, name_en: p.name_en, area: p.area_en, why: T(p.why_zh, p.why_en), food: T(p.food_zh, p.food_en), wiki_zh: '', wiki_en: '', lat: null, lng: null }));
    a.ai = { reply_zh: data.reply_zh, reply_en: data.reply_en, places: ps }; a.busy = false; a.past = [...a.past, { q, a: ps.map(p => p.name_en).join(', ') }].slice(-3); show();
    const found = await lookup(ps.map(p => p.name_en || p.name_zh)); if (!live()) return;
    ps.forEach((p, i) => { const f = found[i]; for (const k of ['wiki_zh', 'wiki_en', 'lat', 'lng']) p[k] = f[k] }); show(); pexels(ps.filter(p => !https((W('zh', p.wiki_zh) || W('en', p.wiki_en))?.img)));
  } catch (x) {
    if (!live()) return; console.warn(x); a.busy = false;
    a.note = { limit: T('今天的 AI 提问次数用完了，搜索还可以用。', "Today's AI questions are used up. Search still works."), key: T('AI 钥匙不对，请检查 Supabase 里的设置。', 'The AI key was not accepted. Check it in Supabase.'), credit: T('AI 账户余额不足。', 'The AI account is out of credit.') }[x.message] || T('AI 暂时没有回应，搜索还可以用。', "The AI didn't answer this time. Search still works."); show();
  }
}

/* ---------- add a whole list ---------- */
let bulk = null;
function split(t) {
  const many = (t.match(/\n/g) || []).length > 0, seen = new Set(), out = [];
  for (let l of t.split(many ? /[\n，、；;]+/ : /[\n，、；;,]+/)) {
    l = l.replace(/^[\s\-*•·○●✓☐□.]+|^\s*\d+[.)、）]\s*/g, '').replace(/[。.\s]+$/, '').trim(); if (!l || /[：:]$/.test(l)) continue;
    const m = l.match(/^(.+?)\s*(?:[：:]|\s[-–—]\s)\s*(.+)$/), name = (m ? m[1] : l).trim(), note = m ? m[2].trim() : '';
    if (name.length > 80 || seen.has(name.toLowerCase())) continue; seen.add(name.toLowerCase()); out.push({ name, note });
  }
  return out;
}
function bulkForm() {
  mode = 'bulk'; cur = null; const b = bulk ||= { text: '', kind: 'want', by: who, rows: null, run: 0 };
  const head = `${X}<div class="in"><h2>${two('一次添加多个地点', 'Add a list')}</h2>`;
  if (b.working) $('sheet').innerHTML = `${head}<p class="work" role="status">${esc(b.working)}</p></div>`;
  else if (!b.rows) $('sheet').innerHTML = `${head}<br><form id="bf"><label class="f"><span>把地点贴在这里，一行一个，或用逗号分开 <small>Paste places here, one per line or with commas</small></span><textarea id="b-text" rows="7" maxlength="4000" placeholder="东海岸公园&#10;马六甲：想吃娘惹菜&#10;Table Mountain, Cape Town">${esc(b.text)}</textarea></label>
<p class="src">${T('照片、介绍和位置会自动找好，你再检查一遍。冒号后面的字会变成“为什么”。', 'Photos, descriptions and locations are found for you to check. Words after a colon become the "Why" note.')}</p>
<fieldset class="seg four"><legend>类型 Type</legend>${radios('b-kind', b.kind, KINDS)}</fieldset>${dateBox('b-date', b.kind === 'together', b.date)}<fieldset class="seg"><legend>谁加的 Added by</legend>${radios('b-by', b.by, [['a', nm('a')], ['b', nm('b')]])}</fieldset>
<p class="bad" id="berr" role="alert"></p><button class="btn go">查找这些地点<small>Find these places</small></button></form></div>`;
  else {
    const n = b.rows.filter(r => r.on).length;
    $('sheet').innerHTML = `${head}<p class="src">${T('勾选要加的地点。', 'Tick the ones to add.')}</p><br>${b.rows.map((r, i) => { const w = W('zh', r.wiki_zh), e = W('en', r.wiki_en), u = https(e?.img) || https(w?.img), d = T(w?.text || e?.text, e?.text || w?.text) || '';
      return `<label class="hit"><input type="checkbox" data-brow="${i}" ${r.on ? 'checked' : ''} ${r.lat == null || r.dup ? 'disabled' : ''}>${u ? `<img src="${esc(u)}" alt="" loading="lazy">` : '<span class="nopic"></span>'}<span><b>${esc(T(r.name_zh || r.name_en, r.name_en || r.name_zh))}</b><small>${esc(T(r.name_en, r.name_zh))}</small>${r.dup ? `<small class="bad">${T('已经在地图上了', 'Already on the map')}</small>` : r.lat == null ? `<small class="bad">${T('没找到位置，请单独添加', 'Not found. Add it on its own')}</small>` : `<em>${esc(d)}</em>`}</span></label>` }).join('')}
<div class="acts"><button class="btn" data-bback>返回修改<small>Back</small></button><button class="btn go" data-bsave ${n ? '' : 'disabled'}>添加 ${n} 个<small>Add ${n}</small></button></div></div>`;
  }
  openSheet();
}
function bulkGrab() { if (!$('bf')) return; bulk.text = $('b-text').value; const r = n => document.querySelector(`input[name=${n}]:checked`)?.value; bulk.kind = r('b-kind'); bulk.date = $('b-date').value || NODATE; bulk.by = r('b-by') }
async function bulkFind() {
  bulkGrab(); const b = bulk, all = split(b.text), er = (x, y) => $('berr').textContent = T(x, y);
  if (!all.length) return er('请先写上地点。', 'Please add some places first.');
  if (all.length > 40) return er('一次最多40个，请分开添加。', 'Up to 40 at a time, please split the list.');
  const run = ++b.run, say = (x, y) => { if (bulk !== b || b.run !== run) return; b.working = T(x, y); if (mode === 'bulk') bulkForm() };
  say(`正在找 ${all.length} 个地点…`, `Looking up ${all.length} places…`);
  const found = await lookup(all.map(x => x.name), (i, n) => say(`正在找位置 ${i} / ${n}…`, `Finding locations ${i} of ${n}…`));
  if (bulk !== b || b.run !== run) return;
  b.rows = found.map((o, i) => { const dup = !!onMap(o); return { ...o, note: all[i].note, dup, on: o.lat != null && !dup } }); b.working = ''; if (mode === 'bulk') { bulkForm(); $('sheet').scrollTop = 0 }
}
async function bulkSave(btn) {
  btn.disabled = true; const b = bulk, v = b.rows.filter(r => r.on).map(r => fresh(r, b.kind === 'together' ? 'want' : b.kind, b.by, { visited_on: b.kind === 'together' ? b.date || today() : null, ...(r.note ? { [cjk(r.note) ? 'why_zh' : 'why_en']: r.note } : {}) }));
  const r = ok(await sb.from('places').insert(v.map(x => ({ why_zh: '', why_en: '', ...x }))).select()); places.push(...r); await load().catch(console.warn); bulk = null; shut(); tab = 'map'; draw(); toast(`已添加 ${r.length} 个地点`, `Added ${r.length} places`);
  if (map && r.length) { const bb = new maplibregl.LngLatBounds(); r.forEach(p => bb.extend([p.lng, p.lat])); map.fitBounds(bb, { padding: { top: 145, bottom: 110, left: 46, right: 46 }, maxZoom: 13 }) }
}

/* ---------- map ---------- */
const AREA = { sg: [[103.6, 1.2], [104.05, 1.48]], near: [[101.9, 0.75], [104.75, 2.7]], cn: [[98, 21], [123, 41]] };
const inCN = p => p.lng > 73 && p.lng < 135 && p.lat > 18 && p.lat < 54;
function labels() {                                                      // base-map names in her language or his
  for (const l of map.getStyle().layers) {
    if (l.type !== 'symbol' || !l.layout?.['text-field'] || JSON.stringify(l.layout['text-field']).includes('"ref"')) continue;
    const z = ['coalesce', ['get', 'name:zh-Hans'], ['get', 'name:zh'], ['get', 'name'], ''], e = ['coalesce', ['get', 'name:en'], ['get', 'name_en'], ['get', 'name:latin'], ['get', 'name'], ''];
    const a = zh ? z : e, b = zh ? e : z;
    map.setLayoutProperty(l.id, 'text-field', l.id.startsWith('label') ? ['case', ['==', a, b], a, ['concat', a, '\n', b]] : a);
  }
}
async function startMap() {
  const fail = () => { $('maperr').textContent = T('地图暂时打不开，可以先看“列表”。', "The map can't load right now. The list still works."); $('maperr').hidden = false };
  try {
    await new Promise((y, n) => { const s = document.createElement('script'); s.src = 'vendor/maplibre-gl.js'; s.onload = y; s.onerror = n; document.head.append(s) });
    map = new maplibregl.Map({ container: 'map', style: 'https://tiles.openfreemap.org/styles/bright', bounds: AREA.sg, fitBoundsOptions: { padding: 24 }, dragRotate: false, pitchWithRotate: false, attributionControl: { compact: true }, localIdeographFontFamily: '"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif' });
    map.touchZoomRotate.disableRotation();
    const slow = setTimeout(fail, 15000);
    map.on('style.load', () => { clearTimeout(slow); $('maperr').hidden = true; labels() });
    const far = () => $('map').classList.toggle('far', map.getZoom() < 7.5); map.on('zoom', far);
    map.on('click', () => { if (mode === 'card') shut() });
    draw();
    if (places.length && !places.some(p => p.lng > 103.5 && p.lng < 104.1 && p.lat > 1.15 && p.lat < 1.5)) jumpTo('all');
  } catch (e) { console.error(e); map = null; fail() }
}
function pins() {
  if (!map) return;
  const want = new Set();
  for (const p of places) {
    if (!shown(p)) continue; want.add(p.id);
    let m = markers.get(p.id);
    if (!m) {
      const el = document.createElement('button'); el.className = 'pin';
      el.addEventListener('click', e => { e.stopPropagation(); open(p.id) });
      m = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.lng, p.lat]).addTo(map); markers.set(p.id, m);
    }
    m.setLngLat([p.lng, p.lat]);
    const el = m.getElement(); el.classList.toggle('on', cur === p.id);
    el.setAttribute('aria-label', [p.name_zh, p.name_en].filter(Boolean).join(' '));
    el.innerHTML = `<b>${pin(p)}</b><span>${esc(T(p.name_zh || p.name_en, p.name_en || p.name_zh))}</span>`;
  }
  for (const [id, m] of markers) if (!want.has(id)) { m.remove(); markers.delete(id) }
}
function jumpTo(k) {
  if (!map) return; let b = AREA[k];
  const ps = k === 'cn' ? places.filter(inCN) : k === 'all' ? places : null;
  if (ps?.length) { b = new maplibregl.LngLatBounds(); ps.forEach(p => b.extend([p.lng, p.lat])) }
  if (b) map.fitBounds(b, { padding: { top: 145, bottom: 110, left: 46, right: 46 }, maxZoom: 13 });
}

/* ---------- drawing ---------- */
const thumb = p => { const f = pics(p).find(x => !isVid(x)), u = f ? little(f) : PX(p)[0]?.small || small(wimg(p)); return u ? `<img class="th" src="${esc(u)}" alt="" loading="lazy">` : `<span class="th ph" style="--c:${col(p)}">${pin(p)}</span>` };
const list = () => {
  const v = places.filter(shown);
  $('list').innerHTML = v.length ? v.map(p => `<button data-open="${p.id}" style="--c:${col(p)}">${thumb(p)}<span><b>${esc(T(p.name_zh || p.name_en, p.name_en || p.name_zh))}</b><small>${esc(T(p.name_en, p.name_zh))}</small><small>${esc(nm(p.added_by))}</small></span>${p.visited_on ? '<b style="color:var(--rose)">✓</b>' : '<i class="dot"></i>'}</button>`).join('')
    : `<p class="empty">${places.length ? T('这些分类里还没有地点。', 'No places in these groups.') : T('还没有地点。点“添加”开始。', 'No places yet. Tap Add to put in the first one.')}</p>`;
};
function draw() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  document.title = $('ttl').textContent = T('一起去的地图', 'Places to go together');
  $('lang').textContent = zh ? 'EN' : '中文'; $('gear').hidden = !ready || !names; $('chat').hidden = !ready || !names || (who !== 'a' && who !== 'b'); const u = unread().length; $('unread').textContent = u || ''; $('unread').hidden = !u; $('chat').setAttribute('aria-label', u ? `留言 Messages, ${u} new` : '留言 Messages');
  if (!ready || !names) return;
  const v = places.filter(p => p.visited_on).length;
  const dn = dayN(); $('prog').textContent = (dn ? T(`在一起第 ${dn} 天 · `, `Day ${dn} together · `) : '') + T(`一起去过 ${v} 个地方`, `${v} places together`);
  const sx = $('chips').scrollLeft;
  $('chips').innerHTML = Object.entries(KIND()).map(([k, c]) => `<button data-chip="${k}" aria-pressed="${!off[k]}" style="--c:var(${c[2]})"><i class="dot"></i><span>${two(c[0], c[1])}</span></button>`).join(''); $('chips').scrollLeft = sx;
  $('jump').innerHTML = `<button class="ask" data-ask><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l5 5"/></svg>${T('找地方：搜索或问一问', 'Find a place: search or ask')}</button>` + (tab !== 'map' ? [] : [['all', '全部', 'All'], ['sg', '新加坡', 'Singapore'], ['near', '周边', 'Nearby'], ['cn', '中国', 'China']].map(([k, a, b]) => `<button data-jump="${k}">${T(a, b)}</button>`)).join('');
  $('tabs').innerHTML = [['map', '地图', 'Map'], ['list', '列表', 'List'], ['story', '故事', 'Story']].map(([k, a, b]) => `<button data-tab="${k}" aria-pressed="${tab === k}">${a} <small>${b}</small>${k === 'story' && tab !== 'story' && storyNew() ? '<i class="newdot" aria-label="new"></i>' : ''}</button>`).join('') + `<button class="add" data-add>＋ 添加 <small>Add</small></button>`;
  $('map').style.visibility = tab === 'map' ? '' : 'hidden'; $('jump').hidden = !$('pick').hidden || tab === 'story'; $('list').hidden = tab !== 'list'; $('story').hidden = tab !== 'story';
  pins(); list(); if (tab === 'story') { story(); storySeen() } if (mode === 'card') card(); wikiAll();
}
const X = '<button class="x" data-shut aria-label="关闭 Close">×</button>';
const sec = (a, b, x, y) => x || y ? `<h3>${a} · ${b}</h3><p>${two(x, y)}</p>` : '';
function card() {
  const p = places.find(q => q.id === cur); if (!p) return shut();
  const w = wk(p), K = KIND(), ks = keys(p), c = ks.length > 1 ? (p.kind === 'been' ? ['两人都去过（分开去的）', 'Both of us have been (separately)'] : ['两人都喜欢', 'Both of us like it']) : K[ks[0]];
  const az = p.about_zh || w.zh?.text, ae = p.about_en || w.en?.text, wl = (zh ? w.zh?.link || w.en?.link : w.en?.link || w.zh?.link) || '';
  const usesWiki = (!p.about_zh && w.zh?.text) || (!p.about_en && w.en?.text), gi = wimg(p), link = wl.startsWith('https://') ? wl : 'https://www.wikipedia.org/';
  const figs = pics(p).map(f => isVid(f) ? `<figure class="vid"><video src="${esc(urls.get(f.path).url)}" controls playsinline preload="metadata"></video><figcaption><button data-delphoto="${f.id}">${T('删除视频', 'Delete video')}</button></figcaption></figure>` : `<figure><img src="${esc(little(f))}" data-full="${esc(big(f))}" alt="${esc(T('我们的照片', 'Our photo'))}" loading="lazy"><img class="bgblur" src="${esc(little(f))}" alt="" aria-hidden="true"><figcaption><button data-delphoto="${f.id}">${T('删除照片', 'Delete photo')}</button></figcaption></figure>`);
  for (const f of PX(p)) figs.push(`<figure><img src="${esc(f.src)}" alt="${esc(f.alt || p.name_en)}" loading="lazy"><figcaption><a href="${esc(f.url)}" target="_blank" rel="noopener">${T('图片：', 'Photo: ')}${esc(f.by)} / Pexels</a></figcaption></figure>`);
  const cfig = f => `<figure><img src="${esc(f.src)}" alt="${esc(f.alt)}" loading="lazy"><figcaption><a href="${esc(f.url)}" target="_blank" rel="noopener">${esc(f.by)} / Wikimedia Commons${f.lic ? ' · ' + esc(f.lic) : ''}</a></figcaption></figure>`, cs = CM(p);
  if (cs[0]?.good) figs.push(cfig(cs.shift()));
  if (gi) figs.push(`<figure><img src="${esc(gi)}" alt="${esc(p.name_zh || p.name_en)}"><figcaption><a href="${esc(link)}" target="_blank" rel="noopener">${T('图片：维基百科', 'Photo: Wikipedia')}</a></figcaption></figure>`);
  figs.push(...cs.map(cfig));
  if (!figs.length) figs.push(`<figure><div class="ph" style="--c:${col(p)}">${pin(p)}</div></figure>`);
  const mine = !p.visited_on && (p.kind === 'like' || p.kind === 'been') && who && !p['liked_' + who] && p.added_by !== who;
  const dir = inCN(p) ? `https://uri.amap.com/marker?position=${p.lng},${p.lat}&coordinate=wgs84&name=${encodeURIComponent(p.name_zh || p.name_en)}` : `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
  const st = $('sheet').scrollTop, rows = [...$('sheet').querySelectorAll('[data-row]')].map(e => [e.dataset.row, e.scrollLeft]);
  $('sheet').innerHTML = `${X}<div class="pics" data-row="pics" tabindex="0">${figs.join('')}</div>${figs.length > 1 ? `<p class="count">${T(`共 ${figs.length} 张，左右滑动`, `${figs.length} photos, swipe to see more`)}</p>` : ''}<div class="in"><h2>${two(p.name_zh, p.name_en)}</h2>
<div class="tag"><span style="--c:${col(p)}"><i class="dot"></i>${esc(c[0])} ${esc(c[1])}</span><span>${T('添加：', 'Added by ')}${esc(nm(p.added_by))}</span>${p.again === null ? '' : `<span>${p.again ? '会再去 Would go again' : '去一次就好 Once is enough'}</span>`}</div>
${az || ae ? `<p>${two(az, ae)}</p>` : ''}${usesWiki ? `<a class="src" href="${esc(link)}" target="_blank" rel="noopener">${T('介绍来自维基百科', 'From Wikipedia')} (CC BY-SA)</a>` : ''}
${sec('为什么', 'Why', p.why_zh, p.why_en)}${sec('想做什么', 'What to do', p.todo_zh, p.todo_en)}
<div class="acts"><button class="btn go wide ${p.visited_on ? 'done' : ''}" data-visit aria-pressed="${!!p.visited_on}">${p.visited_on ? `✓ 一起去过<small>Visited together${p.visited_on === NODATE ? T('，日期未填', ', date not set') : ' · ' + esc(p.visited_on)}</small>` : '标记为一起去过<small>Mark as visited together</small>'}</button>
${mine ? (p.kind === 'been' ? '<button class="btn wide" data-metoo>我也去过<small>I\'ve been too</small></button>' : '<button class="btn wide" data-metoo>我也喜欢<small>I like it too</small></button>') : ''}
<label class="btn">${busy ? '正在上传…<small>Uploading…</small>' : '上传照片/视频<small>Add photos or videos</small>'}<input id="file" type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple ${busy ? 'disabled' : ''}></label>
<a class="btn" href="${esc(dir)}" target="_blank" rel="noopener">怎么去<small>Directions</small></a>
<button class="btn" data-edit>修改<small>Edit</small></button><button class="btn" data-del>删除地点<small>Delete place</small></button></div>${here(p)}${near(p)}</div>`;
  for (const [k, x] of rows) { const e = $('sheet').querySelector(`[data-row=${k}]`); if (e) e.scrollLeft = x }
  $('sheet').scrollTop = st;
}
function open(id) { if (cur !== id) $('sheet').innerHTML = ''; cur = id; mode = 'card'; card(); commons(places.find(q => q.id === id)); openSheet(); $('sheet').scrollTop = 0; pins() }
const openSheet = () => { $('sheet').classList.toggle('chatmode', mode === 'chat'); $('sheet').classList.add('open') };
function shut() { cur = null; mode = null; draft = null; $('sheet').classList.remove('open', 'chatmode'); pins() }

/* ---------- add / edit ---------- */
const KINDS = [['like', '去过，喜欢', 'Liked it'], ['been', '去过', 'Been there'], ['want', '想一起去', 'Go together'], ['trip', '周边旅行', 'Nearby trip'], ['together', '一起去过', 'Been there together']];
const NODATE = '1900-01-01';                                              // been together, day not filled in yet
const dateBox = (id, on, v) => `<label class="f when" ${on ? '' : 'hidden'}><span>哪天一起去的 <small>Date we went</small></span><input id="${id}" type="date" max="${today()}" value="${v === NODATE ? '' : esc(v || today())}"></label>`;
const F = ['name_zh', 'name_en', 'about_zh', 'about_en', 'why_zh', 'why_en', 'todo_zh', 'todo_en'];
const radios = (n, v, o) => o.map(([k, a, b]) => `<label><input type="radio" name="${n}" value="${k}" ${String(v) === k ? 'checked' : ''}><span>${esc(a)}${b ? `<small>${esc(b)}</small>` : ''}</span></label>`).join('');
const box = (k, a, b, area) => `<label class="f"><span>${a} <small>${b}</small></span>${area ? `<textarea id="f-${k}" maxlength="1000">${esc(draft[k])}</textarea>` : `<input id="f-${k}" maxlength="120" value="${esc(draft[k])}">`}</label>`;
function form(hits = '') {
  mode = 'form'; const d = draft; d.sel ||= d.visited_on ? 'together' : d.kind;
  $('sheet').innerHTML = `${X}<div class="in"><h2>${d.id ? two('修改地点', 'Edit place') : two('添加地点', 'Add a place')}</h2><br><form id="pf">
<label class="f"><span>找地点 <small>Find the place</small></span><span class="row"><input id="f-q" type="search" enterkeyhint="search" autocomplete="off" value="${esc(d.q || '')}" placeholder="${esc(T('输入地名，或贴上地图链接', 'Type a name, or paste a map link'))}"><button type="button" class="btn" data-search>${T('找', 'Find')}</button></span></label>
<div class="hits" id="hits">${hits}</div>
${d.lat != null ? `<p class="where-ok">✓ ${T('位置已选好', 'Location set')}${d.name_zh || d.name_en ? '：' + esc(T(d.name_zh || d.name_en, d.name_en || d.name_zh)) : ''}</p>` : ''}
<div class="acts where"><button type="button" class="btn" data-here>📍 我在这里<small>Where I am now</small></button><button type="button" class="btn" data-pick>🗺️ ${d.lat != null ? '在地图上调整<small>Adjust on the map</small>' : '在地图上选<small>Choose on the map</small>'}</button></div>
${d.id || d.lat != null ? '' : `<p class="src tip">${T('找不到？在 Google 地图或高德地图里找到这个地方，点“分享”→“复制链接”，再贴到上面的框里。', 'Can\'t find it? Find the place in Google Maps or Apple Maps, tap Share, then Copy link, and paste it in the box above.')}</p>`}
${d.id || d.lat != null ? '' : '<button type="button" class="linkbtn" data-bulk>一次加很多个地点 · Add a whole list</button><div hidden>'}
${box('name_zh', '中文名', 'Chinese name')}${box('name_en', '英文名', 'English name')}
<fieldset class="seg four"><legend>类型 Type</legend>${radios('kind', d.sel, KINDS)}</fieldset>${dateBox('f-visited_on', d.sel === 'together', d.visited_on)}
<fieldset class="seg"><legend>谁加的 Added by</legend>${radios('added_by', d.added_by, [['a', nm('a')], ['b', nm('b')]])}</fieldset>
${box('why_zh', '为什么喜欢或想去', 'Why', 1)}${box('todo_zh', '想做什么', 'What to do', 1)}
<details ${d.why_en || d.todo_en || d.about_zh || d.about_en || d.again !== null ? 'open' : ''}><summary>更多选项 <small>More options</small></summary><div class="more"><fieldset class="seg"><legend>会再去吗 Go again?</legend>${radios('again', d.again === null ? 'null' : d.again, [['true', '会', 'Yes'], ['false', '不会', 'No'], ['null', '还没想好', 'Not sure']])}</fieldset>

${box('why_en', '为什么（英文）', 'Why (in English)', 1)}${box('todo_en', '想做什么（英文）', 'What to do (in English)', 1)}
${box('about_zh', '介绍（中文）', 'Leave empty to use Wikipedia', 1)}${box('about_en', '介绍（英文）', 'Description in English', 1)}</div></details>
${d.id || d.lat != null ? '' : '</div>'}<p class="bad" id="ferr" role="alert"></p>${d.id || d.lat != null ? '<button class="btn go">保存<small>Save</small></button>' : ''}</form></div>`;
  openSheet(); if (!d.id && d.lat == null && !hits && !matchMedia('(hover:none)').matches) setTimeout(() => $('f-q')?.focus(), 300);
}
function grab() {
  if (!$('pf')) return; for (const k of F) draft[k] = $('f-' + k).value.trim();
  draft.q = $('f-q').value.trim(); 
  const r = n => document.querySelector(`input[name=${n}]:checked`)?.value; draft.sel = r('kind'); if (draft.sel !== 'together') draft.kind = draft.sel; draft.visited_on = draft.sel === 'together' ? $('f-visited_on').value || NODATE : null; draft.added_by = r('added_by'); draft.again = { true: true, false: false }[r('again')] ?? null;
}
let found = [], sRun = 0, sTimer;
const tools = async (body) => { const { data, error } = await sb.functions.invoke('ourmap-tools', { body }); if (error || data?.error) throw error || Error(data.error); return data };
const trCache = new Map(); try { for (const [k, v] of Object.entries(JSON.parse(keep.get('tr1') || '{}'))) trCache.set(k, v) } catch {}
async function tr(text, to) {                                          // Chinese <-> English, remembered on this phone
  text = String(text || '').trim(); if (!text) return ''; const k = to + ':' + text; if (trCache.has(k)) return trCache.get(k);
  const t = (await tools({ do: 'tr', text, to })).text || ''; if (t) { trCache.set(k, t); keep.set('tr1', JSON.stringify(Object.fromEntries([...trCache].slice(-400)))) } return t;
}
const addr = h => { const a = h.address || {}; return [a.road && (a.house_number ? a.house_number + ' ' : '') + a.road, a.suburb || a.neighbourhood || a.quarter, a.city || a.town || a.state, a.country].filter(Boolean).filter((x, i, l) => l.indexOf(x) === i).slice(0, 3).join(', ') || h.display_name };
async function search(auto) {
  grab(); const q = draft.q, run = ++sRun, live = () => run === sRun && mode === 'form' && $('hits');
  if (!q) { $('hits').innerHTML = ''; return } if (auto && q.length < 2) return;
  $('hits').innerHTML = `<p class="src">${T('正在找…', 'Searching…')}</p>`; found = [];
  const show = (more = '') => { if (!live()) return; const mine = places.filter(p => [p.name_zh, p.name_en].some(n => n && q.length > 1 && n.toLowerCase().includes(q.toLowerCase()))).slice(0, 3);
    $('hits').innerHTML = mine.map(p => `<button type="button" class="mine" data-open="${p.id}">✓ ${esc(T(p.name_zh || p.name_en, p.name_en || p.name_zh))}<small>${T('已经在我们的地图上，点开看看', 'Already on our map. Tap to open')}</small></button>`).join('')
      + found.map((h, i) => `<button type="button" data-hit="${i}">${esc(h.title)}<small>${esc(h.sub)}</small></button>`).join('') + more };
  const add = (list, near) => { for (const h of list) { if (found.some(x => Math.abs(x.lat - h.lat) < 2e-4 && Math.abs(x.lng - h.lon) < 2e-4)) continue; const n = h.namedetails || {}; found.push({ ...h, lat: +h.lat, lng: +h.lon, title: (zh ? n['name:zh-Hans'] || n['name:zh'] : n['name:en']) || n.name || h.name || h.display_name.split(',')[0], sub: (near ? '🇸🇬 ' : '') + addr(h) }) } };
  try {
    if (/https?:\/\//i.test(q)) {                                       // a pasted map link
      $('hits').innerHTML = `<p class="src">${T('正在读这个地图链接…', 'Reading the map link…')}</p>`;
      const w = await tools({ do: 'where', text: q }); if (!live()) return;
      if (w.lat != null) return choose({ ready: { lat: w.lat, lng: w.lng, name_zh: cjk(w.name) ? w.name : '', name_en: !cjk(w.name) ? w.name || '' : '', wiki_zh: '', wiki_en: '' } });
      if (!w.name) { $('hits').innerHTML = `<p class="src">${T('这个链接里没有找到位置。试试直接输入地名。', 'No location found in this link. Try typing the name.')}</p>`; return }
      draft.q = w.name; $('f-q').value = w.name; return search();
    }
    add(await osm(q, 5, true), true); show(`<p class="src">${T('还在找更多…', 'Finding more…')}</p>`);
    if (found.length < 3) { add(await osm(q, 5)); show() }
    if (found.length < 2 && cjk(q)) { const en = await tr(q, 'en').catch(() => ''); if (en && live()) { add(await osm(en, 5, true), true); if (found.length < 2) add(await osm(en, 5)) } }
    if (!found.length) { const o = (await lookup([q]))[0]; if (o.lat != null) found.push({ ready: o, lat: o.lat, lng: o.lng, title: T(o.name_zh || o.name_en, o.name_en || o.name_zh), sub: ((W('zh', o.wiki_zh) || W('en', o.wiki_en))?.text || '').slice(0, 80) }) }
  } catch (x) { console.warn(x) }
  if (!live()) return;
  show(found.length ? '' : `<p class="src">${T('没找到。可以试试：换个写法、用英文名、贴上 Google 地图的链接，或者点“在地图上选”。', 'Nothing found. Try another spelling or the English name, paste a Google Maps link, or choose it on the map.')}</p>`);
}
async function hereNow(b) {                                               // the spot she is standing on
  if (!navigator.geolocation) return toast('这台手机不能定位。', 'This phone cannot share its location.');
  grab(); b.disabled = true; b.innerHTML = T('正在定位…', 'Finding you…');
  navigator.geolocation.getCurrentPosition(async p => {
    const d = draft; d.lat = +p.coords.latitude.toFixed(6); d.lng = +p.coords.longitude.toFixed(6);
    try { const h = await get('https://nominatim.openstreetmap.org/reverse?' + new URLSearchParams({ lat: d.lat, lon: d.lng, format: 'jsonv2', zoom: 18, namedetails: 1, 'accept-language': 'zh-Hans,zh,en' })); const n = h?.namedetails || {};
      if (h?.name) { d.name_zh ||= n['name:zh-Hans'] || n['name:zh'] || (cjk(n.name) ? n.name : ''); d.name_en ||= n['name:en'] || (!cjk(n.name) ? n.name : '') } } catch (x) { console.warn(x) }
    if (mode === 'form') form(); toast('位置已选好，写上名字就可以保存', 'Location set. Add a name and save');
  }, () => { b.disabled = false; b.innerHTML = '📍 我在这里<small>Where I am now</small>'; toast('没能定位。请在手机设置里允许这个网页使用位置。', 'Could not get your location. Allow location for this page in your phone settings.') }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
}

async function choose(h) {
  grab(); const d = draft;
  if (h.ready) { const o = h.ready; for (const k of ['lat', 'lng', 'wiki_zh', 'wiki_en']) d[k] = o[k]; d.name_zh = o.name_zh || d.name_zh || (cjk(d.q) && !/https?:/.test(d.q) ? d.q : ''); d.name_en = o.name_en || d.name_en || (!cjk(d.q) && !/https?:/.test(d.q) ? d.q : ''); return form() }
  const n = h.namedetails || {};
  d.lat = +h.lat; d.lng = +h.lon;
  d.name_zh = n['name:zh-Hans'] || n['name:zh'] || (cjk(n.name) ? n.name : '') || (cjk(d.q) ? d.q : d.name_zh);
  d.name_en = n['name:en'] || (n.name && !cjk(n.name) ? n.name : '') || (!cjk(d.q) ? d.q : d.name_en);
  d.wiki_zh = d.wiki_en = ''; form();
  try { Object.assign(d, await links(h.extratags)) } catch (e) { console.warn(e) }
}
async function autoWiki(d) {                                              // no page yet: use one with this name close by
  if (d.wiki_zh || d.wiki_en) return;
  try {
    await pages('zh', [d.name_zh]); await pages('en', [d.name_en]);
    for (const [l, m, t] of [['zh', 'en', d.name_zh], ['en', 'zh', d.name_en]]) { const w = W(l, t); if (w?.lat != null && km(w.lat, w.lng, d.lat, d.lng) < 60) { d['wiki_' + l] = w.title; d['wiki_' + m] = w.other; return } }
  } catch (x) { console.warn(x) }
}
async function save(e) {
  e.preventDefault(); grab(); const d = draft, er = (a, b) => $('ferr').textContent = T(a, b);
  if (!d.name_zh && !d.name_en) return er('请写上地点的名字。', 'Please give the place a name.');
  if (d.lat == null) return er('请先搜索地点，或在地图上选位置。', 'Please search for the place or choose it on the map.');
  const b = e.target.querySelector('.go'); b.disabled = true; b.innerHTML = T('正在保存…', 'Saving…');
  const pairs = [['name_zh', 'name_en'], ['why_zh', 'why_en'], ['todo_zh', 'todo_en']];
  await Promise.all(pairs.map(async ([z, en]) => { try { if (d[z] && !d[en]) d[en] = await tr(d[z], 'en'); else if (d[en] && !d[z]) d[z] = await tr(d[en], 'zh') } catch (x) { console.warn(x) } }));
  await autoWiki(d);
  const v = { kind: d.kind, added_by: d.added_by, again: d.again, visited_on: d.visited_on, lat: d.lat, lng: d.lng, wiki_zh: d.wiki_zh, wiki_en: d.wiki_en, liked_a: d.liked_a, liked_b: d.liked_b };
  for (const k of F) v[k] = d[k]; if (d.kind === 'like') v['liked_' + d.added_by] = true; else if (d.kind !== 'been') v.liked_a = v.liked_b = false;
  try {
    const r = ok(await (d.id ? sb.from('places').update(v).eq('id', d.id) : sb.from('places').insert(v)).select()); if (!r.length) throw Error('not saved');
    const i = places.findIndex(p => p.id === r[0].id); if (i < 0) places.push(r[0]); else places[i] = r[0];
    await load().catch(console.warn); draft = null; cur = r[0].id; mode = 'card'; draw(); open(cur); map?.flyTo({ center: [d.lng, d.lat], zoom: Math.max(map.getZoom(), 11) });
  } catch (x) { b.disabled = false; oops(x) }
}
function picking(on) {
  $('pick').hidden = !on; $('tabs').hidden = on; $('jump').hidden = on;
  if (on) { tab = 'map'; draw(); $('jump').hidden = true; $('sheet').classList.remove('open'); if (draft.lat != null) map.jumpTo({ center: [draft.lng, draft.lat], zoom: Math.max(map.getZoom(), 14) });
    $('pick').innerHTML = `<svg viewBox="0 0 46 56" aria-hidden="true"><path d="M23 54C18 44 4 36 4 22a19 19 0 0 1 38 0C42 36 28 44 23 54z" fill="#1d2b33" stroke="#fff" stroke-width="2.5"/></svg><div><button class="btn" data-pickno>取消<small>Cancel</small></button><button class="btn go" data-pickok>就是这里<small>Use this spot</small></button></div>` }
  else { draw(); form() }
}

/* ---------- photos ---------- */
async function shrink(file, max = 1600) {                                            // resize, and drop hidden data such as GPS
  let im; try { im = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { im = new Image(); const u = URL.createObjectURL(file); im.src = u; try { await im.decode() } finally { URL.revokeObjectURL(u) } }
  const w = im.width, h = im.height, k = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
  return new Promise((y, n) => c.toBlob(b => b ? y(b) : n(Error('encode')), 'image/jpeg', .82));
}
async function upFiles(files, own) {                                    // own: { place_id, moment_id }
  let bad = 0, unread = 0, big = 0;
  const VID = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
  for (const f of files) {
    let b, ext = 'jpg', type = 'image/jpeg';
    if (f.type.startsWith('video/')) {
      ext = VID[f.type] || (/\.mov$/i.test(f.name) ? 'mov' : /\.mp4$/i.test(f.name) ? 'mp4' : ''); type = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }[ext];
      if (!ext) { unread++; continue } if (f.size > 50 * 1024 * 1024) { big++; continue } b = f;
    } else { try { b = await shrink(f) } catch { unread++; continue } }
    const path = `${own.place_id || 'm-' + own.moment_id}/${crypto.randomUUID()}.${ext}`;
    let thumb = null;
    try {
      ok(await sb.storage.from(C.bucket).upload(path, b, { contentType: type, cacheControl: '31536000' }));
      if (ext === 'jpg') try { const t = await shrink(b, 960), tp = path.replace(/\.jpg$/, '.t.jpg'); ok(await sb.storage.from(C.bucket).upload(tp, t, { contentType: 'image/jpeg', cacheControl: '31536000' })); thumb = tp } catch (x) { console.warn(x) }
      const r = await sb.from('photos').insert({ place_id: own.place_id || null, moment_id: own.moment_id || null, path, thumb, added_by: who }).select();
      if (r.error) { await sb.storage.from(C.bucket).remove([path, thumb].filter(Boolean)); throw r.error }
      photos.unshift(r.data[0]);
    } catch (e) { console.error(e); bad++ }
  }
  await sign().catch(console.warn);
  if (big) toast('视频太大了，最多 50MB，大约手机拍的 20 秒。', 'That video is too big. The limit is 50 MB, about 20 seconds from a phone.'); else if (unread) toast('有文件打不开，照片请用 JPG 或 PNG，视频请用 MP4 或 MOV。', 'A file could not be read. Use JPG or PNG for photos, MP4 or MOV for videos.'); else if (bad) oops(Error('upload'));
}
async function upload(files) {
  busy = true; card(); await upFiles(files, { place_id: cur }); busy = false; draw(); if (mode === 'card') $('sheet').scrollTop = 0;
}

/* ---------- sign-in, names ---------- */
const gate = h => { $('gate').innerHTML = h; $('gate').querySelector('input')?.focus() };
const lock = m => gate(`<form id="lf"><h2>一起去的地图</h2><label class="f"><span>密码 <small>Passcode</small></span><input id="pw" type="password" autocomplete="current-password" required></label><p class="bad" role="alert">${esc(m || '')}</p><button class="btn go">进入<small>Open</small></button></form>`);
const askNames = () => gate(`<form id="nf"><h2>${two('我们是谁', 'Who we are')}</h2><label class="f"><span>蓝色的名字 <small>Name for blue pins</small></span><input id="na" maxlength="40" required value="${esc(names?.name_a)}"></label><label class="f"><span>粉色的名字 <small>Name for pink pins</small></span><input id="nb" maxlength="40" required value="${esc(names?.name_b)}"></label><button class="btn go">保存<small>Save</small></button></form>`);
const askWho = () => gate(`<form><h2>${two('你是谁？', 'Who are you?')}</h2><button type="button" class="btn" data-who="a">${esc(nm('a'))}</button><button type="button" class="btn" data-who="b">${esc(nm('b'))}</button></form>`);
function pwForm() {
  mode = 'pw'; $('sheet').innerHTML = `${X}<div class="in"><h2>${two('改密码', 'Change passcode')}</h2><br><form id="pwf"><label class="f"><span>新密码 <small>New passcode, at least 6 characters</small></span><input id="pw1" type="password" autocomplete="new-password" minlength="6" maxlength="72" required></label><label class="f"><span>再输入一次 <small>Type it again</small></span><input id="pw2" type="password" autocomplete="new-password" minlength="6" maxlength="72" required></label><p class="src">${T('换了以后，两个人都用新密码登录。已经登录的手机不受影响。', 'Both of you sign in with the new one. Phones already signed in stay signed in.')}</p><p class="bad" id="pwerr" role="alert"></p><button class="btn go">保存<small>Save</small></button></form></div>`;
  openSheet(); $('pw1').focus();
}
function noteShow() {
  const n = names; if (!n?.note_id) return; if (n.note_for === who) keep.set('note', String(n.note_id));
  const link = https(n.note_link), label = n.note_label || '打开', yt = link.match(/^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?v=|youtu\.be\/)([\w-]{11})/)?.[1];
  const media = yt ? `<div class="yt"><iframe src="https://www.youtube-nocookie.com/embed/${yt}?rel=0&playsinline=1" title="醉赤壁" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy"></iframe></div><a class="src" href="${esc(link)}" target="_blank" rel="noopener">播放不了？在 YouTube 打开</a>`
    : link ? `<a class="btn go" href="${esc(link)}" target="_blank" rel="noopener">${esc(label)}</a>` : '';
  $('gate').innerHTML = `<form class="note" onsubmit="return false"><h2>给你的</h2><p>${esc(n.note_zh)}</p>${media}<button type="button" class="btn go" data-noteshut>进入地图</button></form>`;
}
/* ---------- messages to each other ---------- */
/* ---------- what's new from the other person ---------- */
let acts = [], liveTop = null;
const VERB = { place: ['加了地方', 'added a place'], moment: ['记录了回忆', 'saved a moment'], memory: ['写下了记忆', 'wrote a memory'], photo: ['上传了照片', 'added photos'], message: ['给你留言', 'left you a message'], letter: ['封了一封时光信给你 🔒', 'sealed a time capsule letter for you 🔒'], like: ['也想去', 'wants to go too'], open: ['打开了地图', 'opened the map'] };
const QUIET = new Set(['open']);
const fresh_ = since => acts.filter(a => a.who !== who && !QUIET.has(a.what) && (!since || a.created_at > since));
const markSeen = () => keep.set('seen-' + who, acts[0]?.created_at || new Date().toISOString());
function newsLines(list) {
  const g = {}; for (const a of list.slice().reverse()) (g[a.what] ||= []).push(a);
  const names_ = l => [...new Set(l.map(a => a.label).filter(Boolean))].slice(0, 3).join(T('、', ', '));
  const row = (k, zh_, en_) => { const l = g[k]; if (!l) return ''; const n = l.length, x = names_(l); return `<li>${esc(T(zh_(n), en_(n)))}${x && k !== 'message' && k !== 'letter' ? `<small>${esc(x)}</small>` : ''}</li>` };
  return row('place', n => `加了 ${n} 个地方`, n => `Added ${n} place${n > 1 ? 's' : ''}`)
    + row('moment', n => `记录了 ${n} 个回忆`, n => `Saved ${n} moment${n > 1 ? 's' : ''}`)
    + row('memory', n => `写下了 ${n} 段记忆`, n => `Wrote ${n} memor${n > 1 ? 'ies' : 'y'}`)
    + row('photo', n => `上传了 ${n} 张照片或视频`, n => `Added ${n} photo${n > 1 ? 's or videos' : ' or video'}`)
    + row('message', n => `给你留言 ${n} 条`, n => `Left you ${n} message${n > 1 ? 's' : ''}`)
    + row('letter', n => `给你封了 ${n} 封时光信 🔒`, n => `Sealed ${n} time capsule letter${n > 1 ? 's' : ''} for you 🔒`)
    + row('like', n => `也想去 ${n} 个地方`, n => `Wants to go to ${n} of your place${n > 1 ? 's' : ''} too`);
}
function whatsNew() {                                                  // once after opening: what changed since last time
  const since = keep.get('seen-' + who); if (!since) { markSeen(); return false }
  const list = fresh_(since); if (!list.length) return false;
  markSeen(); const onlyMsg = list.every(a => a.what === 'message');
  gate(`<form class="note news" onsubmit="return false"><h2>✨ ${esc(T(`${nm(other())}有新动态`, `New from ${nm(other())}`))}</h2><p class="src">${T('自从你上次打开以后', 'Since you last opened the map')}</p><ul>${newsLines(list)}</ul>
<button type="button" class="btn go" data-newsgo="${onlyMsg ? 'chat' : 'story'}">去看看<small>Show me</small></button><button type="button" class="btn" data-noteshut data-after="news">${T('好的', 'OK')}</button></form>`);
  return true;
}
function fromLink() { const h = location.hash; if (!h) return; history.replaceState(null, '', location.pathname); if (h === '#chat') { gate(''); chat() } else if (h === '#story') { gate(''); shut(); tab = 'story'; draw() } }
addEventListener('hashchange', () => { if (ready && names && (who === 'a' || who === 'b')) fromLink() });
const after = () => { if (!whatsNew() && !otd()) hear() };
function live() {                                                     // while the map is open: a short note for each new change
  const top = acts[0]?.id ?? 0; if (liveTop === null) { liveTop = top; return }
  const list = acts.filter(a => a.id > liveTop && a.who !== who && a.what !== 'message' && !QUIET.has(a.what)); liveTop = top;
  if (!list.length) return; markSeen(); const a = list[0];
  toast(`${nm(a.who)}刚刚${VERB[a.what][0]}${a.label && a.what !== 'letter' ? '：' + a.label : ''}`, `${nm(a.who)} just ${VERB[a.what][1]}${a.label && a.what !== 'letter' ? ': ' + a.label : ''}`);
}
const storyNew = () => { const s = keep.get('story-' + who); return s ? fresh_(s).filter(a => a.what !== 'message' && a.what !== 'place' && a.what !== 'like').length : 0 };
const storySeen = () => keep.set('story-' + who, acts[0]?.created_at || new Date().toISOString());
const unread = () => msgs.filter(m => m.from_who !== who && !m.read_at);
function hear() {                                                       // a gentle nudge when a new message arrives
  const u = unread(), k = u.map(m => m.id).join();
  if (u.length && k !== heard) toast(`${nm(other())}给你留言了，点右上角的 💬 看看`, `${nm(other())} left you a message. Tap 💬 at the top to read it`);
  heard = k;
}
const other = () => who === 'a' ? 'b' : 'a';
let pend = [];                                                          // files picked but not sent yet
const URLS = /(https?:\/\/[^\s<>"\u3000-\u303f\u3400-\u9fff\uff00-\uffef]+)/g;   // stops at Chinese text and punctuation
const tidyUrl = u => { const m = u.match(/[)）\]】。，、,.!?！？:;'"]+$/); return m ? [u.slice(0, -m[0].length), m[0]] : [u, ''] };
function rich(t) {                                                      // text with tappable links, and a YouTube preview
  let yt = '', out = '';
  for (const part of String(t || '').split(URLS)) {
    if (!/^https?:\/\//.test(part)) { out += esc(part); continue }
    const [u, tail] = tidyUrl(part); let host = ''; try { host = new URL(u).hostname.replace(/^www\./, '') } catch { out += esc(part); continue }
    out += `<a href="${esc(u)}" target="_blank" rel="noopener nofollow">${esc(u.length > 60 ? u.slice(0, 57) + '…' : u)}</a>${esc(tail)}`;
    const id = !yt && u.match(/^https:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/)|youtu\.be\/)([\w-]{11})/)?.[1];
    if (id) yt = `<a class="ytl" href="${esc(u)}" target="_blank" rel="noopener"><img src="https://i.ytimg.com/vi/${id}/hqdefault.jpg" alt="" loading="lazy"><span>▶ YouTube</span></a>`;
  }
  return { html: out, yt };
}
const day = t => { const d = new Date(t), n = new Date(), y = new Date(n - 864e5), same = (a, b) => a.toDateString() === b.toDateString(); return same(d, n) ? T('今天', 'Today') : same(d, y) ? T('昨天', 'Yesterday') : d.toLocaleDateString(zh ? 'zh-CN' : 'en-SG', { year: d.getFullYear() === n.getFullYear() ? undefined : 'numeric', month: 'short', day: 'numeric', weekday: 'short' }) };
const hm = t => new Date(t).toLocaleTimeString(zh ? 'zh-CN' : 'en-SG', { hour: '2-digit', minute: '2-digit', hour12: false });
function chat() {
  const old = $('m-text')?.value || '', box = $('msgs'), atEnd = !box || box.scrollHeight - box.scrollTop - box.clientHeight < 80, keepY = box?.scrollTop;
  cur = null; mode = 'chat';
  let lastDay = '', lastBy = '';
  const list = msgs.map(m => {
    const me = m.from_who === who, d = day(m.created_at), sep = d !== lastDay ? `<li class="day"><span>${esc(d)}</span></li>` : '', first = sep || m.from_who !== lastBy;
    lastDay = d; lastBy = m.from_who;
    const u = m.path && urls.get(m.path)?.url, r = rich(m.body);
    const media = !m.path ? '' : !u ? `<p class="src">${T('文件加载中…', 'Loading the file…')}</p>` : isVid(m) ? `<video src="${esc(u)}" controls playsinline preload="metadata"></video>` : `<figure><img src="${esc(u)}" alt="${esc(T('照片', 'Photo'))}" loading="lazy"></figure>`;
    return `${sep}<li class="${me ? 'me' : 'you'}${first ? ' first' : ''}" data-trbox>${first && !me ? `<span class="by">${esc(nm(m.from_who))}</span>` : ''}${media}${r.html ? `<p data-trsrc>${r.html}</p>` : ''}${r.yt}<span class="tm">${m.body ? '<button class="trbtn" data-tr>翻译</button> · ' : ''}${esc(hm(m.created_at))}${me && m.read_at ? ' · ' + T('已读', 'Read') : ''}${me ? ` · <button class="del" data-mdel="${m.id}">${T('删除', 'Delete')}</button>` : ''}</span></li>`;
  }).join('');
  const chips = pend.map((f, i) => `<span class="pend">${f.type.startsWith('video/') ? '🎬' : '🖼️'} ${esc(f.name.slice(0, 24))}<button data-unpend="${i}" aria-label="${T('移除', 'Remove')}">×</button></span>`).join('');
  $('sheet').innerHTML = `${X}<div class="in"><h2>${esc(T(`和${nm(other())}的留言`, `Messages with ${nm(other())}`))}</h2>
<ul class="msgs pics" id="msgs">${list || `<li class="day"><span>${esc(T(`还没有留言。写一句给${nm(other())}吧。`, `No messages yet. Write something to ${nm(other())}.`))}</span></li>`}</ul>
${chips ? `<div class="pends">${chips}</div>` : ''}<form class="compose" id="mf" onsubmit="return false"><label class="clip" aria-label="${T('添加照片或视频', 'Add a photo or video')}"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M21 11l-8.5 8.5a5 5 0 0 1-7-7L14 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L15 7"/></svg><input id="m-file" type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple hidden></label><textarea id="m-text" rows="1" maxlength="1000" aria-label="${esc(T(`写给${nm(other())}`, `Message to ${nm(other())}`))}" placeholder="${esc(T('写留言，可以贴链接', 'Write a message or paste a link'))}">${esc(old)}</textarea><button class="send" data-send aria-label="${T('发送', 'Send')}"><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true"><path d="M3 20l18-8L3 4v6l12 2-12 2z"/></svg></button></form></div>`;
  openSheet();
  const l = $('msgs'); l.scrollTop = atEnd ? l.scrollHeight : keepY; grow();
  l.querySelectorAll('img,video').forEach(x => x.addEventListener(x.tagName === 'IMG' ? 'load' : 'loadedmetadata', () => { if (atEnd) l.scrollTop = l.scrollHeight }, { once: true }));
  const u = unread(); heard = '';
  if (u.length) { const at = new Date().toISOString(); u.forEach(m => m.read_at = at); draw(); sb.from('messages').update({ read_at: at }).in('id', u.map(m => m.id)).then(r => r.error && console.warn(r.error)) }
}
const grow = () => { const t = $('m-text'); if (!t) return; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight, 140) + 'px' };
async function send(b) {
  const t = $('m-text'), body = t.value.trim(), files = pend.slice(0, 10);
  if (!body && !files.length) return t.focus();
  b.disabled = true; busy = true; let bad = 0, big = 0, n = 0;
  const VID = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
  try {
    for (const [i, f] of files.entries()) {
      toast(`正在上传 ${i + 1} / ${files.length}…`, `Uploading ${i + 1} of ${files.length}…`);
      let blob, ext = 'jpg', type = 'image/jpeg';
      if (f.type.startsWith('video/') || /\.(mov|mp4)$/i.test(f.name)) { ext = VID[f.type] || (/\.mov$/i.test(f.name) ? 'mov' : 'mp4'); type = { mp4: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm' }[ext]; if (f.size > 50 * 1024 * 1024) { big++; continue } blob = f }
      else { try { blob = await shrink(f) } catch { bad++; continue } }
      const path = `msg/${crypto.randomUUID()}.${ext}`;
      try {
        ok(await sb.storage.from(C.bucket).upload(path, blob, { contentType: type, cacheControl: '31536000' }));
        const r = await sb.from('messages').insert({ from_who: who, body: n ? '' : body, path }).select();
        if (r.error) { await sb.storage.from(C.bucket).remove([path]); throw r.error }
        msgs.push(...r.data); n++;
      } catch (e) { console.error(e); bad++ }
    }
    if (body && !n) { const r = ok(await sb.from('messages').insert({ from_who: who, body }).select()); msgs.push(...r); n++ }
    await sign().catch(console.warn);
    if (n) { pend = []; t.value = '' } else b.disabled = false;
    busy = false; if (mode === 'chat') { const l = $('msgs'); if (l) l.scrollTop = l.scrollHeight; chat() }
    if (big) toast('视频太大了，最多 50MB，大约手机拍的 20 秒。', 'That video is too big. The limit is 50 MB, about 20 seconds from a phone.'); else if (bad) oops(Error('send')); else toast('已发送', 'Sent');
  } catch (e) { busy = false; oops(e); b.disabled = false }
}

/* ---------- our story: moments, memories, letters ---------- */
let cd = null;                                                          // time capsule draft
const dd = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5 };
const fmtDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(zh ? 'zh-CN' : 'en-SG', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' }) };
const addDays = (s, n) => new Date((dd(s) + n) * 864e5).toISOString().slice(0, 10);
const dayN = () => names?.since && names.since <= today() ? dd(today()) - dd(names.since) + 1 : 0;
function nextMark() {                                                   // the next 100-day mark or anniversary
  const s = names?.since; if (!s || s > today()) return null; const t = today(), n = dayN(), out = [];
  const k = Math.max(1, Math.ceil(n / 100)); out.push({ day: addDays(s, k * 100 - 1), zh: `在一起 ${k * 100} 天`, en: `${k * 100} days together` });
  const [y0, m, d] = s.split('-'); for (let y = +y0 + 1; ; y++) { const day = `${y}-${m}-${d}`; if (day >= t) { out.push({ day, zh: `${y - y0} 周年`, en: `${y - y0} year${y - y0 > 1 ? 's' : ''} together` }); break } }
  const best = out.sort((a, b) => a.day.localeCompare(b.day))[0]; return { ...best, left: dd(best.day) - dd(t) };
}
const nextAnniv = () => { const s = names?.since; if (!s) return ''; const [, m, d] = s.split('-'); let k = `${today().slice(0, 4)}-${m}-${d}`; if (k <= today()) k = `${+today().slice(0, 4) + 1}-${m}-${d}`; return k };
const mPlace = m => places.find(p => p.id === m.place_id);
const pName = p => T(p.name_zh || p.name_en, p.name_en || p.name_zh);
const mTitle = m => m.title || (mPlace(m) ? pName(mPlace(m)) : T('一个瞬间', 'A moment'));
const firstHere = m => !!m.place_id && moments.filter(x => x.place_id === m.place_id).sort((a, b) => (a.happened_on || '9').localeCompare(b.happened_on || '9') || a.created_at.localeCompare(b.created_at))[0]?.id === m.id;
const same_ = (a, b) => !!a && !!b && a.replace(/\s+/g, '') === b.replace(/\s+/g, '');
const mStory = m => { if (m.story) return esc(m.story); if (!firstHere(m)) return ''; const p = mPlace(m); if ([m.mem_a, m.mem_b].some(t => same_(t, p?.why_zh) || same_(t, p?.why_en))) return ''; return two(p?.why_zh, p?.why_en) };
const mPics = m => photos.filter(f => urls.has(f.path) && (f.moment_id === m.id || (firstHere(m) && f.place_id === m.place_id && !f.moment_id)));
const byDay = (a, b) => (b.happened_on || '0').localeCompare(a.happened_on || '0') || b.created_at.localeCompare(a.created_at);
const dayLabel = m => (m.star ? '⭐ ' : '') + (m.happened_on ? esc(fmtDay(m.happened_on)) : T('日期未填', 'Date not set'));
const media = (f, del) => isVid(f) ? `<figure class="vid"><video src="${esc(urls.get(f.path).url)}" controls playsinline preload="metadata"></video>${del ? `<figcaption><button data-delphoto="${f.id}">${T('删除视频', 'Delete video')}</button></figcaption>` : ''}</figure>` : `<figure><img src="${esc(little(f))}" data-full="${esc(big(f))}" alt="${esc(T('我们的照片', 'Our photo'))}" loading="lazy"><img class="bgblur" src="${esc(little(f))}" alt="" aria-hidden="true">${del ? `<figcaption><button data-delphoto="${f.id}">${T('删除照片', 'Delete photo')}</button></figcaption>` : ''}</figure>`;
const trBtn = '<button class="trbtn" data-tr>翻译 · Translate</button>';
const memBox = (k, t) => t ? `<div class="mem mem-${k}" data-trbox><b>${esc(T(`${nm(k)}的记忆`, `${nm(k)} remembers`))}</b><p data-trsrc>${esc(t)}</p>${trBtn}</div>` : '';
function momentCard(m) {
  const p = mPlace(m), ps = mPics(m), st = mStory(m), o = other();
  return `<article class="mo${m.star ? ' star' : ''}" id="m-${m.id}">
${ps.length ? `<div class="pics" data-row="mp-${m.id}" tabindex="0">${ps.map(f => media(f)).join('')}</div>${ps.length > 1 ? `<p class="count">${T(`${ps.length} 张，左右滑动`, `${ps.length} photos, swipe`)}</p>` : ''}` : ''}
<div class="mo-in"><p class="mo-day">${dayLabel(m)}</p><h3>${esc(mTitle(m))}</h3>
${p && m.title ? `<button class="mo-place" data-open="${p.id}" style="--c:${col(p)}"><i class="dot"></i>${esc(pName(p))}</button>` : p ? `<button class="mo-place" data-open="${p.id}" style="--c:${col(p)}"><i class="dot"></i>${T('在地图上看', 'See on the map')}</button>` : ''}
${st ? `<p class="mo-story">${st}</p>` : ''}${memBox('a', m.mem_a)}${memBox('b', m.mem_b)}
<div class="mo-acts"><button class="btn" data-medit="${m.id}">${m['mem_' + who] ? '修改 · 加照片<small>Edit or add photos</small>' : '✏️ 写下我的记忆<small>Add my memory</small>'}</button></div>
${!m['mem_' + o] && m['mem_' + who] ? `<p class="src">${esc(T(`等${nm(o)}也写下这一天`, `Waiting for ${nm(o)}'s side of this day`))}</p>` : ''}</div></article>`;
}
function story() {
  const el = $('story'), y = el.scrollTop, n = dayN(), nx = nextMark(), t = today();
  const rows = [...el.querySelectorAll('[data-row]')].map(e => [e.dataset.row, e.scrollLeft]);
  let lastMonth = '', body = '';
  for (const m of moments.filter(m => !starOnly || m.star).sort(byDay)) {
    const mo = m.happened_on ? m.happened_on.slice(0, 7) : 'none';
    if (mo !== lastMonth) { body += `<h2 class="month">${mo === 'none' ? T('日期未填', 'Date not set') : esc(new Date(mo + '-01T00:00:00Z').toLocaleDateString(zh ? 'zh-CN' : 'en-SG', { timeZone: 'UTC', year: 'numeric', month: 'long' }))}</h2>`; lastMonth = mo }
    body += momentCard(m);
  }
  const to = c => c.from_who === 'a' ? 'b' : 'a', sealed = caps.filter(c => !c.is_open), opened = caps.filter(c => c.is_open).reverse();
  const capRow = c => c.is_open
    ? `<div class="cap open"><b>✉️ ${esc(T(`${nm(c.from_who)}写给${nm(to(c))}的时光信`, `${nm(c.from_who)}'s letter to ${nm(to(c))}`))}</b><small>${esc(T(`写于 ${fmtDay(c.created_at.slice(0, 10))} · ${fmtDay(c.open_on)} 打开`, `Written ${fmtDay(c.created_at.slice(0, 10))} · opened ${fmtDay(c.open_on)}`))}</small><p>${esc(c.body)}</p></div>`
    : `<div class="cap"><b>🔒 ${esc(T(`${nm(c.from_who)}写给${nm(to(c))}的信`, `${nm(c.from_who)}'s letter to ${nm(to(c))}`))}</b><small>${esc(T(`${fmtDay(c.open_on)} 打开 · 还有 ${dd(c.open_on) - dd(t)} 天`, `Opens ${fmtDay(c.open_on)} · ${dd(c.open_on) - dd(t)} days to go`))}</small>${c.from_who === who ? `<button class="del" data-cdel="${c.id}">${T('撤回这封信', 'Take this letter back')}</button>` : ''}</div>`;
  const together = places.filter(p => p.visited_on).length, stars = moments.filter(m => m.star).length;
  el.innerHTML = `<div class="story">
<section class="hero">${n ? `<p class="big">${T(`在一起第 <b>${n}</b> 天`, `Day <b>${n}</b> together`)}</p>${nx ? `<p>${nx.left === 0 ? `🎉 ${esc(T(`今天就是${nx.zh}！`, `Today is ${nx.en}!`))}` : esc(T(`距离${nx.zh}还有 ${nx.left} 天 · ${fmtDay(nx.day)}`, `${nx.left} days to ${nx.en} · ${fmtDay(nx.day)}`))}</p>` : ''}` : `<button class="btn" data-since>设置在一起的日子<small>Set the day we got together to count our days</small></button>`}
<p class="stats">${esc(T(`${moments.length} 个回忆 · 一起去过 ${together} 个地方 · ${stars} 个重要时刻`, `${moments.length} moments · ${together} places together · ${stars} milestones`))}</p></section>
<div class="acts3"><button class="btn go" data-mnew>＋ 记录回忆<small>Add a moment</small></button><button class="btn" data-cnew>✉️ 时光信<small>Time capsule</small></button><button class="btn" data-book>📖 纪念册<small>Keepsake</small></button></div>
${caps.length ? `<section class="caps"><h2 class="month">${T('时光信', 'Time capsule letters')}</h2>${opened.map(capRow).join('')}${sealed.map(capRow).join('')}</section>` : ''}
<button class="chipbtn" data-stars aria-pressed="${starOnly}">${starOnly ? T('⭐ 只看重要时刻 · 点这里看全部', '⭐ Milestones only · tap to see all') : T('⭐ 只看重要时刻', '⭐ Show milestones only')}</button>
${body || `<p class="empty">${starOnly ? T('还没有标星的重要时刻。', 'No milestones starred yet.') : T('还没有回忆。点“记录回忆”写下第一个。', 'No moments yet. Tap Add a moment.')}</p>`}</div>`;
  el.scrollTop = y; for (const [k, x] of rows) { const e = el.querySelector(`[data-row="${k}"]`); if (e) e.scrollLeft = x }
  const fresh = opened.filter(c => c.from_who !== who && !c.read_at);
  if (fresh.length) { const at = new Date().toISOString(); fresh.forEach(c => c.read_at = at); sb.from('capsules').update({ read_at: at }).in('id', fresh.map(c => c.id)).then(r => r.error && console.warn(r.error)) }
}
function here(p) {                                                     // the moments at this place, on its card
  const ms = moments.filter(m => m.place_id === p.id).sort(byDay);
  if (!ms.length && !p.visited_on) return '';
  return `<section class="near"><h3>我们在这里的回忆 · Our moments here</h3>${ms.map(m => `<button class="here" data-medit="${m.id}"><b>${dayLabel(m)}</b><span>${esc((m.story || m['mem_' + who] || m.mem_a || m.mem_b || m.title || T('还没写回忆，点这里写', 'No memory written yet. Tap to add one')).slice(0, 90))}</span></button>`).join('')}<button class="btn" data-mnew="${p.id}">又一起来了一次<small>We came again: add this visit</small></button></section>`;
}
let mpend = [];                                                         // photos picked for this moment, sent on save
function mform() {
  mode = 'moment'; cur = null; const m = md, o = other(), saved = m.id && moments.find(x => x.id === m.id), p = places.find(x => x.id === m.place_id);
  const opts = places.slice().sort((a, b) => (b.visited_on ? 1 : 0) - (a.visited_on ? 1 : 0) || pName(a).localeCompare(pName(b), zh ? 'zh' : 'en')).map(x => `<option value="${x.id}" ${m.place_id === x.id ? 'selected' : ''}>${esc(pName(x))}</option>`).join('');
  const ps = saved ? photos.filter(f => urls.has(f.path) && (f.moment_id === m.id || (firstHere(saved) && f.place_id === saved.place_id && !f.moment_id))) : [];
  const more = m.title || m.story || (!m.place_id && saved);
  $('sheet').innerHTML = `${X}<div class="in"><h2>${saved ? esc(mTitle(saved)) : p ? esc(pName(p)) : two('记录这一刻', 'Save this moment')}</h2><form id="mof" class="mof" onsubmit="return false">
<textarea id="mo-mine" rows="5" maxlength="2000" aria-label="${esc(T('我的记忆', 'My memory'))}" placeholder="${esc(T('那天发生了什么？你的感受…', 'What happened? How did it feel?'))}">${esc(m.mine)}</textarea>
${saved && saved['mem_' + o] ? memBox(o, saved['mem_' + o]) : ''}
${ps.length ? `<div class="pics" data-row="mph" tabindex="0">${ps.map(f => media(f, true)).join('')}</div>` : ''}
${mpend.length ? `<div class="pends">${mpend.map((f, i) => `<span class="pend">${f.type.startsWith('video/') ? '🎬' : '🖼️'} ${esc(f.name.slice(0, 22))}<button type="button" data-mounpend="${i}" aria-label="${T('移除', 'Remove')}">×</button></span>`).join('')}</div>` : ''}
<div class="mo-row"><label class="btn">${busy ? '正在上传…<small>Uploading…</small>' : '📷 加照片/视频<small>Add photos</small>'}<input id="mo-file" type="file" accept="image/*,video/mp4,video/quicktime,video/webm" multiple ${busy ? 'disabled' : ''}></label>
<label class="mo-date"><span>${T('日期', 'Date')}</span><input id="mo-day" type="date" max="${today()}" value="${esc(m.happened_on)}"></label></div>
<label class="tick"><input id="mo-star" type="checkbox" ${m.star ? 'checked' : ''}><span>⭐ ${T('重要时刻', 'Milestone')}</span></label>
<details ${more ? 'open' : ''}><summary>${T('更多：地点、标题', 'More: place, title')}</summary><div class="more">
<label class="f"><span>在哪里 <small>Where</small></span><select id="mo-place"><option value="">${T('不是一个地方', 'Not a place')}</option>${opts}</select></label>
<label class="f"><span>标题 <small>Title</small></span><input id="mo-title" maxlength="120" value="${esc(m.title)}" placeholder="${esc(T('比如：第一次说想你', 'e.g. The first "I miss you"'))}"></label>
<label class="f"><span>一起的描述 <small>Shared note, for both of us</small></span><textarea id="mo-story" rows="2" maxlength="2000">${esc(m.story)}</textarea></label></div></details>
<p class="bad" id="moerr" role="alert"></p>
<button class="btn go" data-msave ${busy ? 'disabled' : ''}>保存<small>Save</small></button>${saved ? `<button type="button" class="linkbtn" data-momdel>${T('删除这个回忆', 'Delete this moment')}</button>` : ''}</form></div>`;
  openSheet();
}
function mgrab() { if ($('mof')) Object.assign(md, { happened_on: $('mo-day').value, place_id: $('mo-place').value, title: $('mo-title').value.trim(), story: $('mo-story').value.trim(), mine: $('mo-mine').value.trim(), star: $('mo-star').checked }) }
async function msave(b) {
  mgrab(); const m = md;
  if (!m.place_id && !m.title && !m.story && !m.mine && !mpend.length) { $('moerr').textContent = T('写几句话，或者加一张照片。', 'Write a few words or add a photo.'); return $('mo-mine').focus() }
  b.disabled = true; busy = true;
  const v = { place_id: m.place_id || null, happened_on: m.happened_on || null, title: m.title, story: m.story, star: m.star, ['mem_' + who]: m.mine };
  try {
    const r = ok(await (m.id ? sb.from('moments').update(v).eq('id', m.id) : sb.from('moments').insert({ ...v, created_by: who })).select());
    if (!r.length) throw Error('not saved');
    if (mpend.length) { toast('正在上传照片…', 'Uploading photos…'); await upFiles(mpend, { place_id: r[0].place_id, moment_id: r[0].id }) }
    mpend = []; busy = false; await load(); md = null; shut(); tab = 'story'; draw(); toast('已保存', 'Saved');
    setTimeout(() => document.getElementById('m-' + r[0].id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
  } catch (x) { busy = false; b.disabled = false; oops(x) }
}
function mupload(files) { mgrab(); mpend = [...mpend, ...files].slice(0, 20); mform() }
function capForm() {
  mode = 'capsule'; cur = null; const o = other(), an = nextAnniv();
  $('sheet').innerHTML = `${X}<div class="in"><h2>${two('写一封时光信', 'Write a time capsule letter')}</h2><p class="src">${esc(T(`信会封起来，到了那天${nm(o)}才能打开。封好以后，你自己也看不到了。`, `The letter is sealed until the day you choose. Once sealed, not even you can read it until then.`))}</p><br><form id="cpf" onsubmit="return false">
<label class="f"><span>${esc(T(`写给${nm(o)}`, `To ${nm(o)}`))}</span><textarea id="cp-body" rows="7" maxlength="2000">${esc(cd.body)}</textarea></label>
<label class="f"><span>哪天打开 <small>Opens on</small></span><input id="cp-day" type="date" min="${addDays(today(), 1)}" value="${esc(cd.open_on)}"></label>
<div class="tries">${[[30, '一个月后', 'In a month'], [100, '一百天后', 'In 100 days'], [365, '一年后', 'In a year']].map(([n, a, e]) => `<button type="button" data-cday="${addDays(today(), n)}">${T(a, e)}</button>`).join('')}${an ? `<button type="button" data-cday="${an}">${T('下一个周年', 'Next anniversary')}</button>` : ''}</div>
<p class="bad" id="cperr" role="alert"></p><button class="btn go" data-csave>封起来<small>Seal the letter</small></button></form></div>`;
  openSheet();
}
function cgrab() { if ($('cpf')) { cd.body = $('cp-body').value; cd.open_on = $('cp-day').value } }
async function csave(b) {
  cgrab(); const er = (a, e) => $('cperr').textContent = T(a, e);
  if (!cd.body.trim()) return er('请先写信。', 'Please write the letter first.');
  if (!cd.open_on || cd.open_on <= today()) return er('请选一个以后的日子。', 'Please choose a day in the future.');
  b.disabled = true;
  try { ok(await sb.from('capsules').insert({ from_who: who, body: cd.body.trim(), open_on: cd.open_on })); cd = null; await load(); shut(); tab = 'story'; draw(); toast('信封好了 🔒', 'Letter sealed 🔒') }
  catch (x) { b.disabled = false; oops(x) }
}
async function mailForm() {
  mode = 'mail'; cur = null; const v = names?.['email_' + who] || '';
  $('sheet').innerHTML = `${X}<div class="in"><h2>${two('邮件提醒', 'Email alerts')}</h2><p class="src">${esc(T(`${nm(other())}加了地方、照片、回忆、留言或时光信时，大约每 15 分钟汇总发一封邮件给你。邮件里只写有什么新动态，不写回忆和信的内容。`, `When ${nm(other())} adds a place, photos, a memory, a message or a letter, you get one short summary email, about every 15 minutes. It says what is new, not what the memories or letters say.`))}</p><br><form onsubmit="return false"><label class="f"><span>${esc(T(`我的邮箱（${nm(who)}）`, `My email (${nm(who)})`))} <small>${T('留空就不发邮件', 'Leave empty for no emails')}</small></span><input id="mail-to" type="email" inputmode="email" autocomplete="email" maxlength="200" value="${esc(v)}"></label><p class="src" id="mail-ready"></p><p class="bad" id="mailerr" role="alert"></p><button class="btn go" data-mailsave>保存<small>Save</small></button></form></div>`;
  openSheet();
  const { data } = await sb.rpc('ourmap_mail_ready'); if (mode === 'mail' && $('mail-ready') && !data) $('mail-ready').textContent = T('发信服务还没接好，接好之前邮箱会先存着，不会发邮件。', 'Sending is not connected yet. Your address is saved and emails start once it is.');
}
function sinceForm() { mode = 'since'; cur = null; $('sheet').innerHTML = `${X}<div class="in"><h2>${two('在一起的日子', 'The day we got together')}</h2><br><form onsubmit="return false"><label class="f"><span>日期 <small>Date</small></span><input id="since-d" type="date" max="${today()}" value="${esc(names?.since || '')}"></label><p class="src">${T('用来算“在一起第几天”，以及一百天、周年的倒数。', 'Used for the day counter and the countdown to 100-day marks and anniversaries.')}</p><button class="btn go" data-sincesave>保存<small>Save</small></button></form></div>`; openSheet() }
function otd() {                                                       // "on this day": once a day, after the banner
  const t = today(); if (keep.get('otd') === t) return false;
  const [ty, tm] = t.split('-').map(Number);
  const letters = caps.filter(c => c.is_open && c.open_on === t && c.from_who !== who);
  const hits = moments.filter(m => m.happened_on && m.happened_on < t && m.happened_on.slice(8) === t.slice(8)).map(m => { const [y, mo] = m.happened_on.split('-').map(Number); return { m, months: (ty - y) * 12 + tm - mo } }).filter(x => x.months >= 1).sort((a, b) => b.months - a.months || b.m.star - a.m.star);
  if (!letters.length && !hits.length) return false;
  keep.set('otd', t);
  const h = hits[0], ago = h && (h.months % 12 === 0 ? T(`${h.months / 12} 年前的今天`, `${h.months / 12} year${h.months > 12 ? 's' : ''} ago today`) : T(`${h.months} 个月前的今天`, `${h.months} month${h.months > 1 ? 's' : ''} ago today`));
  const pic = h && mPics(h.m).find(f => !isVid(f)), text = h && (h.m.story || h.m['mem_' + who] || h.m.mem_a || h.m.mem_b || (firstHere(h.m) ? T(mPlace(h.m)?.why_zh || mPlace(h.m)?.why_en, mPlace(h.m)?.why_en || mPlace(h.m)?.why_zh) : ''));
  gate(`<form class="note" onsubmit="return false">${letters.length ? `<h2>✉️ ${T('今天有一封时光信打开了', 'A time capsule letter opened today')}</h2><p>${esc(T(`是${nm(letters[0].from_who)}写给你的，在“故事”里。`, `It's from ${nm(letters[0].from_who)}, in Story.`))}</p>` : ''}
${h ? `<h2>${h.months % 12 === 0 ? esc(T('那年今天', 'On this day')) + ' · ' : ''}${esc(ago)}</h2>${pic ? `<img class="otd-pic" src="${esc(little(pic))}" alt="">` : ''}<p><b>${esc(mTitle(h.m))}</b><br>${esc(fmtDay(h.m.happened_on))}${text ? '<br>' + esc(text.slice(0, 140)) : ''}</p>` : ''}
<button type="button" class="btn go" data-otdgo="${h ? h.m.id : ''}">去看看<small>Open our story</small></button><button type="button" class="btn" data-noteshut data-otd>${T('好的', 'OK')}</button></form>`);
  return true;
}
function book() {                                                      // a printable keepsake: "Save as PDF" from the print menu
  const list = moments.filter(m => m.happened_on).sort((a, b) => a.happened_on.localeCompare(b.happened_on) || a.created_at.localeCompare(b.created_at));
  const first = list[0]?.happened_on, last = list.at(-1)?.happened_on, n = dayN(), together = places.filter(p => p.visited_on).length;
  const v = document.createElement('div'); v.id = 'book'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-label', T('纪念册', 'Keepsake'));
  v.innerHTML = `<div class="bk-bar"><button class="btn go" data-bprint>存成 PDF / 打印<small>Save as PDF or print</small></button><button class="btn" data-bclose>关闭<small>Close</small></button></div>
<section class="bk-cover"><p class="bk-k">一起去的地图</p><h1>${esc(T('我们的故事', 'Our story'))}</h1><p class="bk-names">${esc(nm('a'))} &amp; ${esc(nm('b'))}</p>${first ? `<p>${esc(fmtDay(first))} – ${esc(fmtDay(last))}</p>` : ''}${n ? `<p>${esc(T(`在一起第 ${n} 天`, `Day ${n} together`))}</p>` : ''}<p>${esc(T(`${list.length} 个回忆 · 一起去过 ${together} 个地方`, `${list.length} moments · ${together} places together`))}</p></section>
${list.map(m => { const ps = mPics(m).filter(f => !isVid(f)).slice(0, 2), st = mStory(m); return `<section class="bk-page"><p class="bk-day">${dayLabel(m)}</p><h2>${esc(mTitle(m))}</h2>${ps.length ? `<div class="bk-pics n${ps.length}">${ps.map(f => `<img src="${esc(urls.get(f.path).url)}" alt="">`).join('')}</div>` : ''}${st ? `<p>${st}</p>` : ''}${memBox('a', m.mem_a)}${memBox('b', m.mem_b)}</section>` }).join('')}`;
  document.body.append(v); document.body.classList.add('booking');
  v.addEventListener('click', e => { const b = e.target.closest('button'); if (b?.hasAttribute('data-bprint')) window.print(); if (b?.hasAttribute('data-bclose')) { v.remove(); document.body.classList.remove('booking') } });
  v.querySelector('[data-bclose]').focus();
}

/* ---------- backup: everything in one .zip ---------- */
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 } return t })();
const crc32 = d => { let c = 0xffffffff; for (let i = 0; i < d.length; i++) c = CRC[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 };
function zip(files) {                                                  // stored (no compression): photos are compressed already
  const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
  const now = new Date(), dt = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)), dd_ = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate());
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, c = crc32(data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true); h.setUint16(10, dt, true); h.setUint16(12, dd_, true);
    h.setUint32(14, c, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h, name, data);
    const e = new DataView(new ArrayBuffer(46)); e.setUint32(0, 0x02014b50, true); e.setUint16(4, 20, true); e.setUint16(6, 20, true); e.setUint16(8, 0x0800, true); e.setUint16(10, 0, true); e.setUint16(12, dt, true); e.setUint16(14, dd_, true);
    e.setUint32(16, c, true); e.setUint32(20, data.length, true); e.setUint32(24, data.length, true); e.setUint16(28, name.length, true); e.setUint32(42, off, true);
    dir.push(e, name); off += 30 + name.length + data.length;
  }
  const size = dir.reduce((n, x) => n + (x.byteLength ?? x.length), 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...dir, end], { type: 'application/zip' });
}
async function backup(b) {
  busy = true; b.disabled = true; const enc = new TextEncoder(), files = [], clean = s => String(s || '').replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40) || 'x';
  try {
    await sign();
    const owner = f => { const m = moments.find(x => x.id === f.moment_id), p = places.find(x => x.id === (f.place_id || m?.place_id)); return clean(m?.title || p?.name_zh || p?.name_en || 'photo') };
    const media = [...photos.map(f => ({ path: f.path, name: `photos/${owner(f)}_${f.created_at.slice(0, 10)}_${f.id.slice(0, 6)}.${f.path.split('.').pop()}` })), ...msgs.filter(m => m.path).map(m => ({ path: m.path, name: `messages/${m.created_at.slice(0, 10)}_${m.id.slice(0, 6)}.${m.path.split('.').pop()}` }))];
    let i = 0;
    for (const x of media) {
      toast(`正在打包 ${++i} / ${media.length}…`, `Packing ${i} of ${media.length}…`);
      const u = urls.get(x.path)?.url; if (!u) continue;
      try { files.push({ name: x.name, data: new Uint8Array(await (await fetch(u)).arrayBuffer()) }) } catch (e) { console.warn(e) }
    }
    const day = m => m.happened_on || '日期未填 Date not set', lines = [`我们的故事 · Our story`, `${nm('a')} & ${nm('b')}`, `备份于 Backed up ${new Date().toLocaleString()}`, ''];
    for (const m of moments.slice().sort((a, b) => (a.happened_on || '9').localeCompare(b.happened_on || '9'))) {
      const p = mPlace(m); lines.push(`== ${day(m)}${m.star ? ' ⭐' : ''} · ${m.title || p?.name_zh || p?.name_en || ''}`);
      if (p) lines.push(`地点 Place: ${[p.name_zh, p.name_en].filter(Boolean).join(' / ')}`);
      if (m.story) lines.push(m.story); else if (firstHere(m) && (p?.why_zh || p?.why_en)) lines.push([p.why_zh, p.why_en].filter(Boolean).join('\n'));
      if (m.mem_a) lines.push(`[${nm('a')}] ${m.mem_a}`); if (m.mem_b) lines.push(`[${nm('b')}] ${m.mem_b}`); lines.push('');
    }
    lines.push('== 留言 Messages'); for (const m of msgs) lines.push(`${m.created_at.slice(0, 16).replace('T', ' ')} ${nm(m.from_who)}: ${m.body}${m.path ? ' [media]' : ''}`);
    lines.push('', '== 时光信 Letters'); for (const c of caps) lines.push(`${nm(c.from_who)} → ${c.open_on}: ${c.is_open ? c.body : '🔒 (sealed until then)'}`);
    const { email_a, email_b, ...settings } = names || {};
    const data = { exported_at: new Date().toISOString(), settings, places, moments, photos, messages: msgs, letters: caps.map(c => c.is_open ? c : { ...c, body: '' }) };
    files.unshift({ name: '我们的故事 Our story.txt', data: enc.encode(lines.join('\n')) }, { name: 'data.json', data: enc.encode(JSON.stringify(data, null, 1)) });
    const blob = zip(files), fname = `ourmap-backup-${today()}.zip`, file = new File([blob], fname, { type: 'application/zip' });
    if (navigator.canShare?.({ files: [file] }) && /iPhone|iPad|Android/i.test(navigator.userAgent)) await navigator.share({ files: [file], title: fname }).catch(() => {});
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fname; document.body.append(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove() }, 4000) }
    keep.set('backup', today()); toast(`备份好了：${(blob.size / 1048576).toFixed(1)} MB`, `Backup ready: ${(blob.size / 1048576).toFixed(1)} MB`);
  } catch (e) { oops(e) }
  busy = false; b.disabled = false;
}

/* ---------- phone app: home screen and notifications ---------- */
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const iOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let installEv = null; addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEv = e });
const swReady = () => 'serviceWorker' in navigator ? navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready) : Promise.reject(Error('no sw'));
swReady().catch(() => {});
async function pushState() { try { if (!('PushManager' in window)) return 'none'; const r = await navigator.serviceWorker?.getRegistration(); const s = await r?.pushManager.getSubscription(); return s ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'off' } catch { return 'none' } }
const b64u = s => { const p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(r, c => c.charCodeAt(0)) };
async function appForm() {
  mode = 'app'; cur = null; const st_ = await pushState(); if (mode !== 'app') return;
  const how = iOS() ? T('在 Safari 里点底部的“分享”按钮 ⬆️，再点“添加到主屏幕”。以后从主屏幕的图标打开。', 'In Safari, tap the Share button ⬆️ at the bottom, then "Add to Home Screen". Open the map from that icon from now on.')
    : T('在 Chrome 里点右上角 ⋮，再点“添加到主屏幕”或“安装应用”。', 'In Chrome, tap ⋮ at the top right, then "Add to Home screen" or "Install app".');
  const push = st_ === 'on' ? `<p>✅ ${T('这台手机已经开了通知。', 'Notifications are on for this phone.')}</p><button class="btn" data-pushoff>关掉通知<small>Turn off</small></button><button class="btn" data-pushtest>发一条测试通知<small>Send a test notification</small></button>`
    : st_ === 'blocked' ? `<p class="bad">${T('通知被手机拦住了。请到手机的设置里，为这个地图打开通知，再回来点一次。', 'Notifications are blocked. Allow them for this map in your phone settings, then come back.')}</p>`
    : st_ === 'none' || (iOS() && !standalone()) ? `<p class="src">${T('iPhone 要先把地图加到主屏幕，从主屏幕打开以后才能开通知（需要 iOS 16.4 或更新）。', 'On iPhone, add the map to your Home Screen first and open it from there to turn on notifications (iOS 16.4 or later).')}</p>`
    : `<button class="btn go" data-pushon>开启手机通知<small>Turn on notifications for this phone</small></button>`;
  $('sheet').innerHTML = `${X}<div class="in"><h2>${two('手机上的地图', 'The map on your phone')}</h2><br>
<h3>📲 ${T('放到主屏幕', 'Add to your Home Screen')}</h3>${standalone() ? `<p>✅ ${T('已经是从主屏幕打开的了。', 'You are already using it from the Home Screen.')}</p>` : installEv ? `<button class="btn go" data-install>放到主屏幕<small>Install</small></button>` : `<p>${how}</p>`}
<h3>🔔 ${T('手机通知', 'Phone notifications')}</h3><p class="src">${esc(T(`${nm(other())}加了东西时，手机马上收到提醒，地图关着也会。`, `When ${nm(other())} adds something, this phone is told straight away, even with the map closed.`))}</p><div class="acts">${push}</div></div>`;
  openSheet();
}
async function pushOn(b) {
  b.disabled = true;
  try {
    if ((await Notification.requestPermission()) !== 'granted') return appForm();
    const key = ok(await sb.rpc('ourmap_push_key')); if (!key) throw Error('no key');
    const reg = await swReady(), sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(key) }), j = sub.toJSON();
    ok(await sb.from('push_subs').upsert({ who, endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth }, { onConflict: 'endpoint' }));
    toast('通知开好了', 'Notifications are on'); appForm();
  } catch (e) { b.disabled = false; oops(e) }
}
async function pushOff(b) {
  b.disabled = true;
  try { const r = await navigator.serviceWorker.getRegistration(), s = await r?.pushManager.getSubscription(); if (s) { await sb.from('push_subs').delete().eq('endpoint', s.endpoint); await s.unsubscribe() } toast('通知关了', 'Notifications are off'); appForm() }
  catch (e) { b.disabled = false; oops(e) }
}
async function pushTest() { const r = await navigator.serviceWorker.getRegistration(); r?.showNotification(T('一起去的地图', 'Places to go together'), { body: T('通知正常 ✓', 'Notifications work ✓'), icon: 'icons/icon-192.png', tag: 'ourmap-test' }) }

function settings() { cur = null; mode = 'settings'; $('sheet').innerHTML = `${X}<div class="in"><h2>${two('设置', 'Settings')}</h2><div class="acts"><button class="btn wide" data-switch>现在是：${esc(nm(who))}<small>You are ${esc(nm(who))}. Tap to switch</small></button><button class="btn" data-names>改名字<small>Change names</small></button><button class="btn wide" data-pw>改密码<small>Change passcode</small></button><button class="btn wide" data-since>在一起的日子：${names?.since ? esc(fmtDay(names.since)) : T('还没设', 'not set')}<small>The day we got together</small></button><button class="btn wide" data-app>📲 手机上的地图：主屏幕和通知<small>Home Screen and phone notifications</small></button><button class="btn wide" data-backup>💾 下载备份${keep.get('backup') ? T('（上次 ' + keep.get('backup') + '）', ' (last ' + keep.get('backup') + ')') : ''}<small>Save all memories and photos to this phone</small></button><button class="btn wide" data-mail>📧 邮件提醒：${names?.['email_' + who] ? esc(names['email_' + who]) : T('关', 'off')}<small>Email me when ${esc(nm(other()))} adds something</small></button>${names?.note_id ? (names.note_for === who ? '<button class="btn wide" data-note>再看一次留言<small>See the message again</small></button>' : '<button class="btn wide" data-note>预览给对方的留言<small>Preview the message you sent</small></button>') : ''}<button class="btn wide" data-actlog>🕘 动态记录<small>Activity log, both of us can see it</small></button><button class="btn" data-out>退出<small>Lock this phone</small></button></div></div>`; openSheet() }
const when = t => new Date(t).toLocaleString(zh ? 'zh-CN' : 'en-SG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
function actLog() {
  mode = 'actlog'; cur = null; const list = acts.slice(0, 80);
  const rows = list.map(a => `<li><b>${esc(nm(a.who))}</b> ${esc(T(VERB[a.what]?.[0] || a.what, VERB[a.what]?.[1] || a.what))}${a.label && a.what !== 'letter' && a.what !== 'message' ? `<small>${esc(a.label)}</small>` : ''}<small>${esc(when(a.created_at))}</small></li>`).join('');
  $('sheet').innerHTML = `${X}<div class="in"><h2>${two('动态记录', 'Activity log')}</h2><p class="src">${esc(T(`${nm('a')}和${nm('b')}看到的是同一份记录：谁打开了地图（每 30 分钟最多记一次）、加了什么、喜欢了什么。不记录看了哪一页，也不记录留言和信的内容。`, `${nm('a')} and ${nm('b')} see the same log: who opened the map (at most once every 30 minutes), what was added and what was liked. It does not record which pages were viewed, or what messages and letters say.`))}</p><ul class="actlog">${rows || `<li>${T('还没有记录', 'Nothing yet')}</li>`}</ul><div class="acts"><button class="btn" data-settings>返回设置<small>Back to settings</small></button></div></div>`; openSheet()
}
async function enter() {
  try { await load() } catch (e) { console.error(e); return gate(`<form><h2>${two('连不上', "Can't connect")}</h2><p>${T('请检查网络。如果很久没打开过，数据库可能睡着了，要先在 Supabase 里唤醒。', 'Check your connection. If the map has not been used for a while, the database may be paused and need resuming in Supabase.')}</p><button type="button" class="btn go" data-retry>再试一次<small>Try again</small></button></form>`) }
  next(); if (!map) startMap();
}
const opened = new Set();
function logOpen() { if (opened.has(who)) return; opened.add(who); sb.rpc('ourmap_log_open', { w: who }).then(r => r.error && console.warn(r.error)) }
function next() { if (!names?.name_a || !names?.name_b) return askNames(); if (who !== 'a' && who !== 'b') return askWho(); logOpen(); gate(''); draw(); if (names.note_id && names.note_for === who && keep.get('note') !== String(names.note_id)) noteShow(); else after(); if (!keep.get('story-' + who)) storySeen(); live(); setTimeout(thumbFill, 4000); fromLink() }

/* ---------- events ---------- */
const sure = (b, a, e) => { if (b.dataset.sure) return true; b.dataset.sure = 1; b.textContent = T(a, e); setTimeout(() => { if (b.isConnected && mode === 'card') card() }, 4000); return false };
document.addEventListener('click', async e => {
  if (e.target.closest('[data-claude]')) copy(askText(asking.q));         // spare copy, in case the link opens blank
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, p = places.find(q => q.id === cur);
  try {
    if (b.id === 'lang') { if (mode === 'form') grab(); if (mode === 'bulk') bulkGrab(); zh = !zh; keep.set('lang', zh ? 'zh' : 'en'); draw(); if (mode === 'form' && $('pick').hidden) form(); if (mode === 'settings') settings(); if (mode === 'bulk') bulkForm(); if (mode === 'ask') askDraw(); if (mode === 'chat') chat(); if (mode === 'moment') { mgrab(); mform() } if (mode === 'capsule') { cgrab(); capForm() } if (mode === 'since') sinceForm(); if (mode === 'mail') mailForm(); if (mode === 'app') appForm(); if (mode === 'actlog') actLog(); if (map?.isStyleLoaded()) labels() }
    else if (b.id === 'gear') settings();
    else if (b.id === 'chat') chat();
    else if ('mnew' in d) { mpend = []; md = { id: null, place_id: d.mnew || '', happened_on: today(), title: '', story: '', mine: '', star: false }; mform(); $('sheet').scrollTop = 0 }
    else if (d.medit) { mpend = []; const m = moments.find(x => x.id === d.medit); md = { id: m.id, place_id: m.place_id || '', happened_on: m.happened_on || '', title: m.title, story: m.story, mine: m['mem_' + who], star: m.star }; mform(); $('sheet').scrollTop = 0 }
    else if ('msave' in d) await msave(b);
    else if (d.mounpend) { mgrab(); mpend.splice(+d.mounpend, 1); mform() }
    else if ('momdel' in d) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = T('再点一次就删除这个回忆', 'Tap again to delete this moment'); return } const ps = photos.filter(f => f.moment_id === md.id && !f.place_id).flatMap(f => [f.path, f.thumb].filter(Boolean)); ok(await sb.from('moments').delete().eq('id', md.id)); if (ps.length) await sb.storage.from(C.bucket).remove(ps); await load(); md = null; shut(); draw() }
    else if ('cnew' in d) { cd = { body: '', open_on: '' }; capForm() }
    else if (d.cday) { $('cp-day').value = d.cday }
    else if ('csave' in d) await csave(b);
    else if (d.cdel) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = T('再点一次撤回', 'Tap again to take it back'); return } ok(await sb.from('capsules').delete().eq('id', d.cdel)); caps = caps.filter(c => c.id !== d.cdel); draw() }
    else if ('stars' in d) { starOnly = !starOnly; story() }
    else if ('book' in d) book();
    else if ('since' in d) sinceForm();
    else if ('mail' in d) mailForm();
    else if ('app' in d) appForm();
    else if ('install' in d) { installEv?.prompt(); installEv = null; setTimeout(appForm, 1500) }
    else if ('pushon' in d) await pushOn(b);
    else if ('pushoff' in d) await pushOff(b);
    else if ('pushtest' in d) await pushTest();
    else if ('backup' in d) await backup(b);
    else if ('actlog' in d) actLog();
    else if ('settings' in d) settings();
    else if ('mailsave' in d) { const v = $('mail-to').value.trim(); if (v && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return $('mailerr').textContent = T('邮箱格式不对。', 'That email address does not look right.'); b.disabled = true; ok(await sb.from('settings').update({ ['email_' + who]: v }).eq('id', 1)); names['email_' + who] = v; shut(); toast(v ? '已保存，有新动态会发邮件给你' : '已关掉邮件提醒', v ? 'Saved. You will get an email when there is something new' : 'Email alerts turned off') }
    else if ('sincesave' in d) { const v = $('since-d').value || null; b.disabled = true; ok(await sb.from('settings').update({ since: v }).eq('id', 1)); names.since = v; shut(); draw(); toast('已保存', 'Saved') }
    else if ('otdgo' in d) { gate(''); shut(); tab = 'story'; draw(); const id = d.otdgo; if (id) setTimeout(() => document.getElementById('m-' + id)?.scrollIntoView({ block: 'center' }), 80) }
    else if (d.unpend) { pend.splice(+d.unpend, 1); chat() }
    else if ('send' in d) await send(b);
    else if (d.mdel) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = T('再点一次就删除', 'Tap again to delete'); return } const m = msgs.find(x => x.id === d.mdel); ok(await sb.from('messages').delete().eq('id', d.mdel)); if (m?.path) sb.storage.from(C.bucket).remove([m.path]).then(r => r.error && console.warn(r.error)); msgs = msgs.filter(x => x !== m); chat() }
    else if (d.open) open(d.open);
    else if (d.chip) { off[d.chip] = !off[d.chip]; draw() }
    else if (d.jump) jumpTo(d.jump);
    else if (d.tab) { tab = d.tab; draw() }
    else if ('shut' in d) shut();
    else if ('add' in d) { cur = null; draft = { kind: 'want', added_by: who, again: null, visited_on: null, lat: null, lng: null, wiki_zh: '', wiki_en: '', liked_a: false, liked_b: false }; F.forEach(k => draft[k] = ''); form(); $('sheet').scrollTop = 0 }
    else if ('edit' in d) { draft = { ...p }; cur = null; form(); $('sheet').scrollTop = 0 }
    else if ('bulk' in d) { draft = null; bulkForm(); $('sheet').scrollTop = 0 }
    else if ('bback' in d) { bulk.rows = null; bulkForm() }
    else if ('bsave' in d) await bulkSave(b);
    else if (d.want) await wantIdea(ideas.get(p.id).see[+d.want], b);
    else if (d.awant) await wantIdea(asking.see[+d.awant], b);
    else if (d.aiwant) await wantIdea(asking.ai.places[+d.aiwant], b);
    else if ('ask' in d) askOpen();
    else if ('copyask' in d) { if (await copy(askText(asking.q))) toast('已复制，可以粘贴到任何 AI', 'Copied. Paste it into any AI'); else toast('复制不了，请用“问 Claude”。', "Couldn't copy. Use Ask Claude instead.") }
    else if (d.try) { $('aq').value = d.try; askRun() }
    else if ('search' in d) search();
    else if ('here' in d) hereNow(b);
    else if ('tr' in d) { const box = b.closest('[data-trbox]'), src = box?.querySelector('[data-trsrc]'); if (!src) return; const old = box.querySelector('.trout'); if (old) { old.remove(); return } const t = src.textContent.trim(); b.disabled = true; try { const out = await tr(t, cjk(t) ? 'en' : 'zh'); const p = document.createElement('p'); p.className = 'trout'; p.textContent = out; src.after(p) } catch (x) { toast('翻译暂时用不了，请稍后再试。', 'Translation is not available right now. Try again later.') } b.disabled = false }
    else if (d.hit) choose(found[d.hit]);
    else if ('pick' in d) { grab(); if (map) picking(true); else toast('地图还没打开。', 'The map has not loaded yet.') }
    else if ('pickno' in d) picking(false);
    else if ('pickok' in d) { const c = map.getCenter().wrap(); draft.lat = +c.lat.toFixed(6); draft.lng = +c.lng.toFixed(6); picking(false) }
    else if ('visit' in d) { b.disabled = true; if (p.visited_on) { const empty = moments.filter(m => m.place_id === p.id && !m.story && !m.mem_a && !m.mem_b && !m.star && !m.title && !photos.some(f => f.moment_id === m.id)).map(m => m.id); if (empty.length) await sb.from('moments').delete().in('id', empty) } await patch(p, { visited_on: p.visited_on ? null : today() }) }
    else if ('metoo' in d) { b.disabled = true; await patch(p, { ['liked_' + p.added_by]: true, ['liked_' + who]: true }) }
    else if (d.delphoto) { if (!sure(b, '再点一次就删除', 'Tap again to delete')) return; const f = photos.find(q => q.id === d.delphoto); ok(await sb.from('photos').delete().eq('id', f.id)); await sb.storage.from(C.bucket).remove([f.path, f.thumb].filter(Boolean)); photos = photos.filter(q => q !== f); draw(); if (mode === 'moment') mform() }
    else if ('del' in d) { if (!sure(b, '再点一次，地点和照片都会删除', 'Tap again to delete the place and its photos')) return; const ps = photos.filter(f => f.place_id === p.id).flatMap(f => [f.path, f.thumb].filter(Boolean)); ok(await sb.from('places').delete().eq('id', p.id)); if (ps.length) await sb.storage.from(C.bucket).remove(ps); places = places.filter(q => q !== p); photos = photos.filter(f => f.place_id !== p.id); await load().catch(console.warn); shut(); draw() }
    else if (d.who) { who = d.who; keep.set('who', who); next() }
    else if ('switch' in d) { who = who === 'a' ? 'b' : 'a'; keep.set('who', who); settings() }
    else if ('pw' in d) pwForm();
    else if ('note' in d) { shut(); noteShow() }
    else if ('noteshut' in d) { gate(''); if (d.after === 'news') { if (!otd()) hear() } else if (d.otd !== undefined) hear(); else after() }
    else if (d.newsgo) { gate(''); shut(); if (d.newsgo === 'chat') chat(); else { tab = 'story'; draw() } }
    else if ('names' in d) { shut(); askNames() }
    else if ('out' in d) { await sb.auth.signOut({ scope: 'local' }); location.reload() }
    else if ('retry' in d) enter();
  } catch (x) { oops(x); if (mode === 'card') card(); if (mode === 'bulk') bulkForm() }
});
document.addEventListener('submit', async e => {
  e.preventDefault(); const b = e.target.querySelector('.go');
  if (e.target.id === 'pf') return save(e);
  if (e.target.id === 'bf') return bulkFind();
  if (e.target.id === 'af') return askRun();
  if (e.target.id === 'lf') {
    b.disabled = true; const { error } = await sb.auth.signInWithPassword({ email: C.login, password: $('pw').value });
    if (!error) return enter();
    lock(error.status === 400 ? '密码不对，请再试一次。 Wrong passcode, please try again.' : '连不上，请稍后再试。 Could not connect, try again shortly.');
  }
  if (e.target.id === 'pwf') {
    const a = $('pw1').value, er = (x, y) => $('pwerr').textContent = T(x, y);
    if (a !== $('pw2').value) return er('两次输入的不一样。', "The two don't match.");
    if (a.length < 6) return er('至少6个字符。', 'At least 6 characters, please.');
    b.disabled = true; const { error } = await sb.auth.updateUser({ password: a });
    if (error) { b.disabled = false; return er(/same/i.test(error.message) ? '和现在的密码一样。' : '没有改成功，请稍后再试。', /same/i.test(error.message) ? "That's already the passcode." : "Couldn't change it. Please try again later.") }
    $('pw1').value = $('pw2').value = ''; shut(); toast('密码已更改', 'Passcode changed'); return;
  }
  if (e.target.id === 'nf') { b.disabled = true; try { names = ok(await sb.from('settings').upsert({ id: 1, name_a: $('na').value.trim(), name_b: $('nb').value.trim() }).select())[0]; next() } catch (x) { b.disabled = false; oops(x) } }
});
/* full-screen photo viewer */
function viewer(from) {
  const figs = [...from.closest('.pics').querySelectorAll('figure')].filter(f => f.querySelector('img')), at = figs.indexOf(from.closest('figure'));
  const v = document.createElement('div'); v.id = 'view'; v.setAttribute('role', 'dialog'); v.setAttribute('aria-label', T('查看照片', 'Photo viewer'));
  v.innerHTML = `<div class="vrow">${figs.map(f => { const i = f.querySelector('img:not(.bgblur)'), a = f.querySelector('figcaption a'); return `<figure><div class="vimg"><img src="${esc(i.dataset.full || i.src)}" alt="${esc(i.alt)}" draggable="false"></div>${a ? `<a href="${esc(a.href)}" target="_blank" rel="noopener">${esc(a.textContent)}</a>` : ''}</figure>` }).join('')}</div>
<button class="vx" data-vclose aria-label="关闭 Close">×</button>${figs.length > 1 ? `<button class="vnav vp" data-vgo="-1" aria-label="上一张 Previous">‹</button><button class="vnav vn" data-vgo="1" aria-label="下一张 Next">›</button><p class="vcount" aria-live="polite"></p>` : ''}
<div class="vzoom"><button data-vz="-1" aria-label="${T('缩小', 'Zoom out')}">−</button><button class="vpct" data-vz="0" aria-label="${T('恢复原样', 'Fit to screen')}">100%</button><button data-vz="1" aria-label="${T('放大', 'Zoom in')}">+</button></div>`;
  document.body.append(v); const row = v.querySelector('.vrow'), n = () => Math.round(row.scrollLeft / row.clientWidth);
  const Z = new Map(), MAX = 5;                                          // per photo: scale and offset
  const st = box => Z.get(box) || (Z.set(box, { s: 1, x: 0, y: 0 }), Z.get(box));
  const cur_ = () => row.children[n()]?.querySelector('.vimg');
  function paint(box, smooth) {
    const z = st(box), img = box.querySelector('img'), mx = Math.max(0, (img.offsetWidth * z.s - box.clientWidth) / 2), my = Math.max(0, (img.offsetHeight * z.s - box.clientHeight) / 2);
    z.x = Math.max(-mx, Math.min(mx, z.x)); z.y = Math.max(-my, Math.min(my, z.y));
    img.style.transition = smooth ? 'transform .2s ease' : 'none'; img.style.transform = `translate(${z.x}px,${z.y}px) scale(${z.s})`;
    box.classList.toggle('zoomed', z.s > 1.01); row.classList.toggle('locked', z.s > 1.01);
    if (box === cur_()) v.querySelector('.vpct').textContent = Math.round(z.s * 100) + '%';
  }
  function zoomTo(box, s, px = 0, py = 0, smooth) {                     // px, py: point to keep still, from the photo's centre
    const z = st(box), s2 = Math.max(1, Math.min(MAX, s)); z.x = px - (px - z.x) * (s2 / z.s); z.y = py - (py - z.y) * (s2 / z.s); z.s = s2;
    if (s2 === 1) { z.x = 0; z.y = 0 } paint(box, smooth);
  }
  const rel = (box, cx, cy) => { const r = box.getBoundingClientRect(); return [cx - r.left - r.width / 2, cy - r.top - r.height / 2] };
  const count = () => { const c = v.querySelector('.vcount'); if (c) c.textContent = `${n() + 1} / ${figs.length}`; const b = cur_(); if (b) v.querySelector('.vpct').textContent = Math.round(st(b).s * 100) + '%' };
  row.scrollLeft = at * row.clientWidth; count();
  row.addEventListener('scroll', () => { count(); for (const [b, z] of Z) if (b !== cur_() && z.s !== 1) zoomTo(b, 1) }, { passive: true });
  // pinch, drag and double-tap
  const pts = new Map(); let pinch = null, drag = null, lastTap = 0, moved = false;
  row.addEventListener('pointerdown', e => {
    const box = e.target.closest('.vimg'); if (!box) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); moved = false;
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { box, d: Math.hypot(a.x - b.x, a.y - b.y), s: st(box).s, x0: st(box).x, y0: st(box).y, c: rel(box, (a.x + b.x) / 2, (a.y + b.y) / 2) }; drag = null; box.setPointerCapture?.(e.pointerId) }
    else if (st(box).s > 1.01) { drag = { box, x: e.clientX, y: e.clientY, ox: st(box).x, oy: st(box).y }; box.setPointerCapture?.(e.pointerId) }
  });
  row.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return; const p = pts.get(e.pointerId); if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6) moved = true;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) { const [a, b] = [...pts.values()], z = st(pinch.box); z.s = pinch.s; z.x = pinch.x0; z.y = pinch.y0; zoomTo(pinch.box, pinch.s * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d, ...pinch.c); e.preventDefault() }
    else if (drag) { const z = st(drag.box); z.x = drag.ox + e.clientX - drag.x; z.y = drag.oy + e.clientY - drag.y; paint(drag.box); e.preventDefault() }
  });
  const up = e => {
    const had = pts.has(e.pointerId); pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) drag = null;
    if (!had || e.type !== 'pointerup' || moved || pts.size) return;
    const box = e.target.closest('.vimg'); if (!box) return;
    const now = Date.now();
    if (now - lastTap < 320) { lastTap = 0; const z = st(box); if (z.s > 1.01) zoomTo(box, 1, 0, 0, true); else zoomTo(box, 2.5, ...rel(box, e.clientX, e.clientY), true) }
    else lastTap = now;
  };
  row.addEventListener('pointerup', up); row.addEventListener('pointercancel', up);
  row.addEventListener('wheel', e => { const box = e.target.closest('.vimg'); if (!box) return; e.preventDefault(); zoomTo(box, st(box).s * (e.deltaY < 0 ? 1.15 : 1 / 1.15), ...rel(box, e.clientX, e.clientY)) }, { passive: false });
  v.addEventListener('click', e => {
    const b = e.target.closest('button');
    if (b?.dataset.vgo) row.children[Math.max(0, Math.min(figs.length - 1, n() + +b.dataset.vgo))].scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
    else if (b?.hasAttribute('data-vclose')) shutView();
    else if (b?.dataset.vz) { const box = cur_(); if (!box) return; const k = +b.dataset.vz; zoomTo(box, k === 0 ? 1 : st(box).s * (k > 0 ? 1.5 : 1 / 1.5), 0, 0, true) }
  });
  v.addEventListener('keydown', e => { const box = cur_(); if (!box) return; if (e.key === '+' || e.key === '=') zoomTo(box, st(box).s * 1.5, 0, 0, true); else if (e.key === '-') zoomTo(box, st(box).s / 1.5, 0, 0, true); else if (e.key === '0') zoomTo(box, 1, 0, 0, true) });
  v.querySelector('.vx').focus();
}
const shutView = () => $('view')?.remove();
document.addEventListener('click', e => { const i = e.target.closest('#sheet .pics figure > img, #story .pics figure > img'); if (i) viewer(i.closest('figure').querySelector('img:not(.bgblur)')) });
document.addEventListener('keydown', e => { const v = $('view'); if (!v) return; if (e.key === 'Escape') { e.stopImmediatePropagation(); shutView() } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') v.querySelector(`[data-vgo="${e.key === 'ArrowRight' ? 1 : -1}"]`)?.click() }, true);
document.addEventListener('input', e => { if (e.target.id === 'f-q') { clearTimeout(sTimer); const v = e.target.value; sTimer = setTimeout(() => search(true), /https?:\/\//i.test(v) ? 200 : 800) } });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'f-q') { e.preventDefault(); search() } if (e.key === 'Escape' && mode && $('pick').hidden) shut() });
document.addEventListener('change', e => { if (e.target.id === 'mo-file' && e.target.files.length) mupload([...e.target.files]); if (e.target.id === 'm-file' && e.target.files.length) { pend = [...pend, ...e.target.files].slice(0, 10); chat(); $('m-text')?.focus() } if (e.target.id === 'file' && e.target.files.length) upload([...e.target.files]); if (/^(b-)?kind$/.test(e.target.name)) e.target.closest('form').querySelector('.when').hidden = e.target.value !== 'together'; if (e.target.dataset.brow) { const y = $('sheet').scrollTop; bulk.rows[+e.target.dataset.brow].on = e.target.checked; bulkForm(); $('sheet').scrollTop = y } });
document.addEventListener('visibilitychange', refresh); setInterval(refresh, 60000); setInterval(() => mode === 'chat' && refresh(), 15000);
document.addEventListener('input', e => { if (e.target.id === 'm-text') grow() });

draw();
sb.auth.getSession().then(({ data }) => data.session ? enter() : lock());
}
