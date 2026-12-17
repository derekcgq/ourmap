'use strict';
{
const C = window.OURMAP, $ = i => document.getElementById(i);
const sb = supabase.createClient(C.url, C.key);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const keep = { get(k) { try { return localStorage.getItem('ourmap-' + k) } catch { return null } }, set(k, v) { try { localStorage.setItem('ourmap-' + k, v) } catch {} } };

let zh = keep.get('lang') !== 'en', who = keep.get('who'), names = null, places = [], photos = [], ready = false;
let off = {}, tab = 'map', cur = null, mode = null, draft = null, map = null, markers = new Map(), busy = false;
const wiki = new Map(), urls = new Map();

const T = (a, b) => zh ? a : b;                                          // one language
const two = (a, b) => { const p = zh ? (a || b) : (b || a), s = zh ? b : a; return esc(p) + (s && s !== p ? `<small>${esc(s)}</small>` : '') };
const nm = k => (names && names['name_' + k]) || (k === 'a' ? 'A' : 'B');
const KIND = () => ({
  a: [nm('a') + '喜欢的', nm('a') + "'s favourites", '--me'],
  b: [nm('b') + '喜欢的', nm('b') + "'s favourites", '--her'],
  been: ['去过的地方', 'Been there', '--been'],
  want: ['想一起去', 'Go together', '--want'],
  trip: ['周边小旅行', 'Nearby trips', '--trip'] });
const keys = p => p.kind !== 'like' ? [p.kind] : ['a', 'b'].filter(k => p['liked_' + k]).concat(p.liked_a || p.liked_b ? [] : [p.added_by]);
const col = p => `var(${KIND()[keys(p).at(-1)][2]})`;
const shown = p => keys(p).some(k => !off[k]);
const ICON = { been: 'M15 12h2.500v21h-2.500zM17.500 13h14l-3.500 4.500 3.500 4.500h-14z', like: 'M23 31l-8-8a5 5 0 0 1 8-6a5 5 0 0 1 8 6z', want: 'M23 12l3 7 7 .6-5.4 4.7 1.7 7.1-6.3-3.8-6.3 3.8 1.7-7.1-5.4-4.7 7-.6z', trip: 'M13 24h20l-4 7H17zM22 11v11h-8zM24 13v9h7z' };
const pin = p => `<svg viewBox="0 0 46 56" aria-hidden="true"><path d="M23 54C18 44 4 36 4 22a19 19 0 0 1 38 0C42 36 28 44 23 54z" fill="${col(p)}" stroke="#fff" stroke-width="2.5"/>${keys(p).length > 1 ? '<path d="M23 54C28 44 42 36 42 22A19 19 0 0 0 23 3z" fill="var(--me)"/>' : ''}<path d="${ICON[p.kind]}" fill="#fff"/>${p.visited_on ? '<circle cx="39" cy="8" r="9" fill="#fff" stroke="#c2315f" stroke-width="2"/><path d="M35 8l3 3 5-6" fill="none" stroke="#c2315f" stroke-width="2.5"/>' : ''}</svg>`;
const today = () => { const t = new Date(); return [t.getFullYear(), String(t.getMonth() + 1).padStart(2, '0'), String(t.getDate()).padStart(2, '0')].join('-') };

let tt; const toast = (a, b) => { $('toast').textContent = T(a, b); $('toast').hidden = false; clearTimeout(tt); tt = setTimeout(() => $('toast').hidden = true, 4000) };
const oops = e => { console.error(e); toast('没有保存成功，请检查网络再试一次。', "That didn't save. Check your connection and try again.") };
const ok = r => { if (r.error) throw r.error; return r.data };

/* ---------- data ---------- */
async function load() {
  const [s, p, f] = await Promise.all([
    sb.from('settings').select('*').eq('id', 1).maybeSingle(),
    sb.from('places').select('*').order('created_at'),
    sb.from('photos').select('*').order('created_at', { ascending: false })]).then(r => r.map(ok));
  const before = JSON.stringify([names, places, photos]);
  names = s; places = p; photos = f; ready = true;
  await sign();
  return before !== JSON.stringify([names, places, photos]);
}
async function sign() {                                                  // private photos need short-lived links
  const now = Date.now(), need = photos.filter(f => !(urls.get(f.path)?.till > now + 6e5)).map(f => f.path);
  if (!need.length) return;
  const r = await sb.storage.from(C.bucket).createSignedUrls(need, 86400);
  for (const u of r.data || []) if (u.signedUrl) urls.set(u.path, { url: u.signedUrl, till: now + 864e5 });
}
const pics = p => photos.filter(f => f.place_id === p.id && urls.has(f.path));
async function refresh() {
  if (!ready || busy || document.hidden) return;
  try { if (await load()) draw() } catch (e) { console.warn(e) }
}
async function patch(p, v) { const r = ok(await sb.from('places').update(v).eq('id', p.id).select()); if (!r.length) throw Error('not saved'); Object.assign(p, r[0]); draw() }

async function wikiGet(lang, title) {
  if (!title) return null;
  const k = lang + ':' + title; if (wiki.has(k)) return wiki.get(k);
  let v = null;
  try {
    const r = await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`, lang === 'zh' ? { headers: { 'Accept-Language': 'zh-cn' } } : {});
    if (r.ok) { const j = await r.json(); v = { text: j.extract || '', img: j.thumbnail?.source || '', link: j.content_urls?.mobile?.page || '' } }
  } catch { return null }
  wiki.set(k, v); return v;
}
const wk = p => ({ zh: wiki.get('zh:' + p.wiki_zh) || null, en: wiki.get('en:' + p.wiki_en) || null });
const wimg = p => { const w = wk(p), u = w.en?.img || w.zh?.img || ''; return u.startsWith('https://') ? u : '' };
async function wikiAll() { for (const p of places) if ((p.wiki_zh && !wiki.has('zh:' + p.wiki_zh)) || (p.wiki_en && !wiki.has('en:' + p.wiki_en))) { await Promise.all([wikiGet('zh', p.wiki_zh), wikiGet('en', p.wiki_en)]); if (cur === p.id && mode === 'card') card(); if (tab === 'list') list() } }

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
  if (b) map.fitBounds(b, { padding: { top: 90, bottom: 110, left: 46, right: 46 }, maxZoom: 13 });
}

/* ---------- drawing ---------- */
const thumb = p => { const f = pics(p)[0], u = f ? urls.get(f.path).url : wimg(p); return u ? `<img class="th" src="${esc(u)}" alt="" loading="lazy">` : `<span class="th ph" style="--c:${col(p)}">${pin({ ...p, visited_on: null })}</span>` };
const list = () => {
  const v = places.filter(shown);
  $('list').innerHTML = v.length ? v.map(p => `<button data-open="${p.id}" style="--c:${col(p)}">${thumb(p)}<span><b>${esc(T(p.name_zh || p.name_en, p.name_en || p.name_zh))}</b><small>${esc(T(p.name_en, p.name_zh))}</small><small>${esc(nm(p.added_by))}</small></span>${p.visited_on ? '<b style="color:var(--rose)">✓</b>' : '<i class="dot"></i>'}</button>`).join('')
    : `<p class="empty">${places.length ? T('这些分类里还没有地点。', 'No places in these groups.') : T('还没有地点。点“添加”，放上第一个想一起去的地方吧。', 'No places yet. Tap Add to put in the first one.')}</p>`;
};
function draw() {
  document.documentElement.lang = zh ? 'zh-CN' : 'en';
  document.title = $('ttl').textContent = T('一起去的地图', 'Places to go together');
  $('lang').textContent = zh ? 'EN' : '中文'; $('gear').hidden = !ready || !names;
  if (!ready || !names) return;
  const v = places.filter(p => p.visited_on).length;
  $('prog').textContent = T(`一起去过 ${v} / ${places.length}`, `Visited together ${v} / ${places.length}`);
  const sx = $('chips').scrollLeft;
  $('chips').innerHTML = Object.entries(KIND()).map(([k, c]) => `<button data-chip="${k}" aria-pressed="${!off[k]}" style="--c:var(${c[2]})"><i class="dot"></i><span>${two(c[0], c[1])}</span></button>`).join(''); $('chips').scrollLeft = sx;
  $('jump').innerHTML = [['all', '全部', 'All'], ['sg', '新加坡', 'Singapore'], ['near', '周边', 'Nearby'], ['cn', '中国', 'China']].map(([k, a, b]) => `<button data-jump="${k}">${T(a, b)}</button>`).join('');
  $('tabs').innerHTML = [['map', '地图', 'Map'], ['list', '列表', 'List']].map(([k, a, b]) => `<button data-tab="${k}" aria-pressed="${tab === k}">${a} <small>${b}</small></button>`).join('') + `<button class="add" data-add>＋ 添加 <small>Add</small></button>`;
  $('map').style.visibility = tab === 'map' ? '' : 'hidden'; $('jump').hidden = tab !== 'map'; $('list').hidden = tab !== 'list';
  pins(); list(); if (mode === 'card') card(); wikiAll();
}
const X = '<button class="x" data-shut aria-label="关闭 Close">×</button>';
const sec = (a, b, x, y) => x || y ? `<h3>${a} · ${b}</h3><p>${two(x, y)}</p>` : '';
function card() {
  const p = places.find(q => q.id === cur); if (!p) return shut();
  const w = wk(p), K = KIND(), ks = keys(p), c = ks.length > 1 ? ['我们都喜欢', 'We both love it'] : K[ks[0]];
  const az = p.about_zh || w.zh?.text, ae = p.about_en || w.en?.text, wl = (zh ? w.zh?.link || w.en?.link : w.en?.link || w.zh?.link) || '';
  const usesWiki = (!p.about_zh && w.zh?.text) || (!p.about_en && w.en?.text), gi = wimg(p), link = wl.startsWith('https://') ? wl : 'https://www.wikipedia.org/';
  const figs = pics(p).map(f => `<figure><img src="${esc(urls.get(f.path).url)}" alt="${esc(T('我们的照片', 'Our photo'))}"><figcaption><button data-delphoto="${f.id}">${T('删除照片', 'Delete photo')}</button></figcaption></figure>`);
  if (gi) figs.push(`<figure><img src="${esc(gi)}" alt="${esc(p.name_zh || p.name_en)}"><figcaption><a href="${esc(link)}" target="_blank" rel="noopener">${T('图片：维基百科', 'Photo: Wikipedia')}</a></figcaption></figure>`);
  if (!figs.length) figs.push(`<figure><div class="ph" style="--c:${col(p)}">${pin({ ...p, visited_on: null })}</div></figure>`);
  const mine = p.kind === 'like' && who && !p['liked_' + who] && p.added_by !== who;
  const dir = inCN(p) ? `https://uri.amap.com/marker?position=${p.lng},${p.lat}&coordinate=wgs84&name=${encodeURIComponent(p.name_zh || p.name_en)}` : `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
  const st = $('sheet').scrollTop;
  $('sheet').innerHTML = `${X}<div class="pics" tabindex="0">${figs.join('')}</div><div class="in"><h2>${two(p.name_zh, p.name_en)}</h2>
<div class="tag"><span style="--c:${col(p)}"><i class="dot"></i>${esc(c[0])} ${esc(c[1])}</span><span>${T('添加：', 'Added by ')}${esc(nm(p.added_by))}</span>${p.again === null ? '' : `<span>${p.again ? '会再去 Would go again' : '去一次就好 Once is enough'}</span>`}</div>
${az || ae ? `<p>${two(az, ae)}</p>` : ''}${usesWiki ? `<a class="src" href="${esc(link)}" target="_blank" rel="noopener">${T('介绍来自维基百科', 'From Wikipedia')} (CC BY-SA)</a>` : ''}
${sec('为什么', 'Why', p.why_zh, p.why_en)}${sec('想做什么', 'What to do', p.todo_zh, p.todo_en)}
<div class="acts"><button class="btn go wide ${p.visited_on ? 'done' : ''}" data-visit aria-pressed="${!!p.visited_on}">${p.visited_on ? `✓ 一起去过<small>Visited together · ${esc(p.visited_on)}</small>` : '一起去过了！<small>Mark as visited together</small>'}</button>
${mine ? '<button class="btn wide" data-metoo>我也喜欢<small>I love it too</small></button>' : ''}
<label class="btn">${busy ? '正在上传…<small>Uploading…</small>' : '上传照片<small>Add photos</small>'}<input id="file" type="file" accept="image/*" multiple ${busy ? 'disabled' : ''}></label>
<a class="btn" href="${esc(dir)}" target="_blank" rel="noopener">怎么去<small>Directions</small></a>
<button class="btn" data-edit>修改<small>Edit</small></button><button class="btn" data-del>删除地点<small>Delete place</small></button></div></div>`;
  $('sheet').scrollTop = st;
}
function open(id) { cur = id; mode = 'card'; card(); $('sheet').classList.add('open'); $('sheet').scrollTop = 0; pins() }
function shut() { cur = null; mode = null; draft = null; $('sheet').classList.remove('open'); pins() }

/* ---------- add / edit ---------- */
const F = ['name_zh', 'name_en', 'about_zh', 'about_en', 'why_zh', 'why_en', 'todo_zh', 'todo_en'];
const radios = (n, v, o) => o.map(([k, a, b]) => `<label><input type="radio" name="${n}" value="${k}" ${String(v) === k ? 'checked' : ''}><span>${esc(a)}${b ? `<small>${esc(b)}</small>` : ''}</span></label>`).join('');
const box = (k, a, b, area) => `<label class="f"><span>${a} <small>${b}</small></span>${area ? `<textarea id="f-${k}" maxlength="1000">${esc(draft[k])}</textarea>` : `<input id="f-${k}" maxlength="120" value="${esc(draft[k])}">`}</label>`;
function form(hits = '') {
  mode = 'form'; const d = draft;
  $('sheet').innerHTML = `${X}<div class="in"><h2>${d.id ? two('修改地点', 'Edit place') : two('添加地点', 'Add a place')}</h2><br><form id="pf">
<label class="f"><span>搜索地点 <small>Search for the place</small></span><span class="row"><input id="f-q" type="search" enterkeyhint="search" value="${esc(d.q || '')}" placeholder="东海岸公园 / East Coast Park"><button type="button" class="btn" data-search>搜索</button></span></label>
<div class="hits" id="hits">${hits}</div>
<button type="button" class="btn" data-pick>${d.lat != null ? '✓ 位置已选好，点这里调整<small>Location set. Tap to adjust</small>' : '或者在地图上选位置<small>Or choose it on the map</small>'}</button>
${box('name_zh', '中文名', 'Chinese name')}${box('name_en', '英文名', 'English name')}
<fieldset class="seg four"><legend>类型 Type</legend>${radios('kind', d.kind, [['like', '去过，喜欢', 'Loved it'], ['been', '去过', 'Been there'], ['want', '想一起去', 'Go together'], ['trip', '周边旅行', 'Nearby trip']])}</fieldset>
<fieldset class="seg"><legend>谁加的 Added by</legend>${radios('added_by', d.added_by, [['a', nm('a')], ['b', nm('b')]])}</fieldset>
${box('why_zh', '为什么喜欢或想去', 'Why (in Chinese)', 1)}${box('todo_zh', '想在那里做什么', 'What to do (in Chinese)', 1)}
${box('why_en', '为什么（英文）', 'Why (in English)', 1)}${box('todo_en', '想做什么（英文）', 'What to do (in English)', 1)}
<fieldset class="seg"><legend>会再去吗 Go again?</legend>${radios('again', d.again === null ? 'null' : d.again, [['true', '会', 'Yes'], ['false', '不会', 'No'], ['null', '还没想好', 'Not sure']])}</fieldset>
<label class="f"><span>一起去过的日期 <small>Date visited together</small></span><input id="f-visited_on" type="date" value="${esc(d.visited_on || '')}"></label>
<details><summary>自己写介绍 Write your own description</summary><br>${box('about_zh', '介绍（中文）', 'Leave empty to use Wikipedia', 1)}${box('about_en', '介绍（英文）', 'Description in English', 1)}</details>
<p class="bad" id="ferr" role="alert"></p><button class="btn go">保存<small>Save</small></button></form></div>`;
  $('sheet').classList.add('open');
}
function grab() {
  if (!$('pf')) return; for (const k of F) draft[k] = $('f-' + k).value.trim();
  draft.q = $('f-q').value.trim(); draft.visited_on = $('f-visited_on').value || null;
  const r = n => document.querySelector(`input[name=${n}]:checked`)?.value; draft.kind = r('kind'); draft.added_by = r('added_by'); draft.again = { true: true, false: false }[r('again')] ?? null;
}
let found = [];
const cjk = s => /[\u3400-\u9fff]/.test(s || '');
async function search() {
  grab(); if (!draft.q) return; $('hits').textContent = T('正在搜索…', 'Searching…');
  try {
    const r = await fetch('https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q: draft.q, format: 'jsonv2', limit: 6, namedetails: 1, extratags: 1, 'accept-language': zh ? 'zh-Hans,zh,en' : 'en' }));
    if (!r.ok) throw Error(r.status); found = await r.json(); if (!$('hits')) return;
    $('hits').innerHTML = found.length ? found.map((h, i) => `<button type="button" data-hit="${i}">${esc(h.name || h.display_name.split(',')[0])}<small>${esc(h.display_name)}</small></button>`).join('') : T('没找到。换个名字试试，或者在地图上选。', 'Nothing found. Try another name, or choose it on the map.');
  } catch { if ($('hits')) $('hits').textContent = T('搜索暂时用不了，可以在地图上选位置。', 'Search is unavailable. You can choose the spot on the map.') }
}
async function choose(h) {
  grab(); const n = h.namedetails || {}, x = h.extratags || {}, d = draft;
  d.lat = +h.lat; d.lng = +h.lon;
  d.name_zh = n['name:zh-Hans'] || n['name:zh'] || (cjk(n.name) ? n.name : '') || (cjk(d.q) ? d.q : d.name_zh);
  d.name_en = n['name:en'] || (n.name && !cjk(n.name) ? n.name : '') || (!cjk(d.q) ? d.q : d.name_en);
  d.wiki_zh = d.wiki_en = ''; form();
  try {
    if (/^Q\d+$/.test(x.wikidata || '')) {
      const j = await (await fetch(`https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${x.wikidata}&props=sitelinks&sitefilter=enwiki|zhwiki&format=json&origin=*`)).json(), s = j.entities?.[x.wikidata]?.sitelinks || {};
      d.wiki_en = s.enwiki?.title || ''; d.wiki_zh = s.zhwiki?.title || '';
    } else if (/^(en|zh):/.test(x.wikipedia || '')) d['wiki_' + x.wikipedia.slice(0, 2)] = x.wikipedia.slice(3);
  } catch (e) { console.warn(e) }
}
async function save(e) {
  e.preventDefault(); grab(); const d = draft, er = (a, b) => $('ferr').textContent = T(a, b);
  if (!d.name_zh && !d.name_en) return er('请写上地点的名字。', 'Please give the place a name.');
  if (d.lat == null) return er('请先搜索地点，或在地图上选位置。', 'Please search for the place or choose it on the map.');
  const v = { kind: d.kind, added_by: d.added_by, again: d.again, visited_on: d.visited_on, lat: d.lat, lng: d.lng, wiki_zh: d.wiki_zh, wiki_en: d.wiki_en, liked_a: d.liked_a, liked_b: d.liked_b };
  for (const k of F) v[k] = d[k]; if (d.kind === 'like') v['liked_' + d.added_by] = true; else v.liked_a = v.liked_b = false;
  const b = e.target.querySelector('.go'); b.disabled = true;
  try {
    const r = ok(await (d.id ? sb.from('places').update(v).eq('id', d.id) : sb.from('places').insert(v)).select()); if (!r.length) throw Error('not saved');
    const i = places.findIndex(p => p.id === r[0].id); if (i < 0) places.push(r[0]); else places[i] = r[0];
    draft = null; cur = r[0].id; mode = 'card'; draw(); open(cur); map?.flyTo({ center: [d.lng, d.lat], zoom: Math.max(map.getZoom(), 11) });
  } catch (x) { b.disabled = false; oops(x) }
}
function picking(on) {
  $('pick').hidden = !on; $('tabs').hidden = on; $('jump').hidden = on;
  if (on) { tab = 'map'; draw(); $('jump').hidden = true; $('sheet').classList.remove('open'); if (draft.lat != null) map.jumpTo({ center: [draft.lng, draft.lat], zoom: Math.max(map.getZoom(), 14) });
    $('pick').innerHTML = `<svg viewBox="0 0 46 56" aria-hidden="true"><path d="M23 54C18 44 4 36 4 22a19 19 0 0 1 38 0C42 36 28 44 23 54z" fill="#43182b" stroke="#fff" stroke-width="2.5"/></svg><div><button class="btn" data-pickno>取消<small>Cancel</small></button><button class="btn go" data-pickok>就是这里<small>Use this spot</small></button></div>` }
  else { draw(); form() }
}

/* ---------- photos ---------- */
async function shrink(file) {                                            // resize, and drop hidden data such as GPS
  let im; try { im = await createImageBitmap(file, { imageOrientation: 'from-image' }) } catch { im = new Image(); const u = URL.createObjectURL(file); im.src = u; try { await im.decode() } finally { URL.revokeObjectURL(u) } }
  const w = im.width, h = im.height, k = Math.min(1, 1600 / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
  return new Promise((y, n) => c.toBlob(b => b ? y(b) : n(Error('encode')), 'image/jpeg', .82));
}
async function upload(files) {
  const id = cur; busy = true; card(); let bad = 0, unread = 0;
  for (const f of files) {
    let b; try { b = await shrink(f) } catch { unread++; continue }
    const path = `${id}/${crypto.randomUUID()}.jpg`;
    try {
      ok(await sb.storage.from(C.bucket).upload(path, b, { contentType: 'image/jpeg', cacheControl: '31536000' }));
      const r = await sb.from('photos').insert({ place_id: id, path, added_by: who }).select();
      if (r.error) { await sb.storage.from(C.bucket).remove([path]); throw r.error }
      photos.unshift(r.data[0]);
    } catch (e) { console.error(e); bad++ }
  }
  await sign().catch(console.warn); busy = false; draw(); if (mode === 'card') $('sheet').scrollTop = 0;
  if (unread) toast('有照片打不开，请换成 JPG 或 PNG。', 'A photo could not be read. Try JPG or PNG.'); else if (bad) oops(Error('upload'));
}

/* ---------- sign-in, names ---------- */
const gate = h => { $('gate').innerHTML = h; $('gate').querySelector('input')?.focus() };
const lock = m => gate(`<form id="lf"><h2>一起去的地图</h2><p>只有我们能看到的小地图。<br>A little map just for us.</p><label class="f"><span>我们的暗号 <small>Our passcode</small></span><input id="pw" type="password" autocomplete="current-password" required></label><p class="bad" role="alert">${esc(m || '')}</p><button class="btn go">进去<small>Open</small></button></form>`);
const askNames = () => gate(`<form id="nf"><h2>${two('我们是谁', 'Who we are')}</h2><label class="f"><span>蓝色的名字 <small>Name for blue pins</small></span><input id="na" maxlength="40" required value="${esc(names?.name_a)}"></label><label class="f"><span>粉色的名字 <small>Name for pink pins</small></span><input id="nb" maxlength="40" required value="${esc(names?.name_b)}"></label><button class="btn go">保存<small>Save</small></button></form>`);
const askWho = () => gate(`<form><h2>${two('你是谁？', 'Who are you?')}</h2><button type="button" class="btn" data-who="a">${esc(nm('a'))}</button><button type="button" class="btn" data-who="b">${esc(nm('b'))}</button></form>`);
function settings() { cur = null; mode = 'settings'; $('sheet').innerHTML = `${X}<div class="in"><h2>${two('设置', 'Settings')}</h2><div class="acts"><button class="btn wide" data-switch>现在是：${esc(nm(who))}<small>You are ${esc(nm(who))}. Tap to switch</small></button><button class="btn" data-names>改名字<small>Change names</small></button><button class="btn" data-out>退出<small>Lock this phone</small></button></div></div>`; $('sheet').classList.add('open') }
async function enter() {
  try { await load() } catch (e) { console.error(e); return gate(`<form><h2>${two('连不上', "Can't connect")}</h2><p>${T('请检查网络。如果很久没打开过，数据库可能睡着了，要先在 Supabase 里唤醒。', 'Check your connection. If the map has not been used for a while, the database may be paused and need resuming in Supabase.')}</p><button type="button" class="btn go" data-retry>再试一次<small>Try again</small></button></form>`) }
  next(); if (!map) startMap();
}
function next() { if (!names?.name_a || !names?.name_b) return askNames(); if (who !== 'a' && who !== 'b') return askWho(); gate(''); draw() }

/* ---------- events ---------- */
const sure = (b, a, e) => { if (b.dataset.sure) return true; b.dataset.sure = 1; b.textContent = T(a, e); setTimeout(() => { if (b.isConnected && mode === 'card') card() }, 4000); return false };
document.addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset, p = places.find(q => q.id === cur);
  try {
    if (b.id === 'lang') { if (mode === 'form') grab(); zh = !zh; keep.set('lang', zh ? 'zh' : 'en'); draw(); if (mode === 'form' && $('pick').hidden) form(); if (mode === 'settings') settings(); if (map?.isStyleLoaded()) labels() }
    else if (b.id === 'gear') settings();
    else if (d.open) open(d.open);
    else if (d.chip) { off[d.chip] = !off[d.chip]; draw() }
    else if (d.jump) jumpTo(d.jump);
    else if (d.tab) { tab = d.tab; draw() }
    else if ('shut' in d) shut();
    else if ('add' in d) { cur = null; draft = { kind: 'want', added_by: who, again: null, visited_on: null, lat: null, lng: null, wiki_zh: '', wiki_en: '', liked_a: false, liked_b: false }; F.forEach(k => draft[k] = ''); form(); $('sheet').scrollTop = 0 }
    else if ('edit' in d) { draft = { ...p }; cur = null; form(); $('sheet').scrollTop = 0 }
    else if ('search' in d) search();
    else if (d.hit) choose(found[d.hit]);
    else if ('pick' in d) { grab(); if (map) picking(true); else toast('地图还没打开。', 'The map has not loaded yet.') }
    else if ('pickno' in d) picking(false);
    else if ('pickok' in d) { const c = map.getCenter().wrap(); draft.lat = +c.lat.toFixed(6); draft.lng = +c.lng.toFixed(6); picking(false) }
    else if ('visit' in d) { b.disabled = true; await patch(p, { visited_on: p.visited_on ? null : today() }) }
    else if ('metoo' in d) { b.disabled = true; await patch(p, { ['liked_' + p.added_by]: true, ['liked_' + who]: true }) }
    else if (d.delphoto) { if (!sure(b, '再点一次就删除', 'Tap again to delete')) return; const f = photos.find(q => q.id === d.delphoto); ok(await sb.from('photos').delete().eq('id', f.id)); await sb.storage.from(C.bucket).remove([f.path]); photos = photos.filter(q => q !== f); draw() }
    else if ('del' in d) { if (!sure(b, '再点一次，地点和照片都会删除', 'Tap again to delete the place and its photos')) return; const ps = photos.filter(f => f.place_id === p.id).map(f => f.path); ok(await sb.from('places').delete().eq('id', p.id)); if (ps.length) await sb.storage.from(C.bucket).remove(ps); places = places.filter(q => q !== p); photos = photos.filter(f => f.place_id !== p.id); shut(); draw() }
    else if (d.who) { who = d.who; keep.set('who', who); next() }
    else if ('switch' in d) { who = who === 'a' ? 'b' : 'a'; keep.set('who', who); settings() }
    else if ('names' in d) { shut(); askNames() }
    else if ('out' in d) { await sb.auth.signOut({ scope: 'local' }); location.reload() }
    else if ('retry' in d) enter();
  } catch (x) { oops(x); if (mode === 'card') card() }
});
document.addEventListener('submit', async e => {
  e.preventDefault(); const b = e.target.querySelector('.go');
  if (e.target.id === 'pf') return save(e);
  if (e.target.id === 'lf') {
    b.disabled = true; const { error } = await sb.auth.signInWithPassword({ email: C.login, password: $('pw').value });
    if (!error) return enter();
    lock(error.status === 400 ? '暗号不对，再试一次。 Wrong passcode, try again.' : '连不上，请稍后再试。 Could not connect, try again shortly.');
  }
  if (e.target.id === 'nf') { b.disabled = true; try { names = ok(await sb.from('settings').upsert({ id: 1, name_a: $('na').value.trim(), name_b: $('nb').value.trim() }).select())[0]; next() } catch (x) { b.disabled = false; oops(x) } }
});
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'f-q') { e.preventDefault(); search() } if (e.key === 'Escape' && mode && $('pick').hidden) shut() });
document.addEventListener('change', e => { if (e.target.id === 'file' && e.target.files.length) upload([...e.target.files]) });
document.addEventListener('visibilitychange', refresh); setInterval(refresh, 60000);

draw();
sb.auth.getSession().then(({ data }) => data.session ? enter() : lock());
}
