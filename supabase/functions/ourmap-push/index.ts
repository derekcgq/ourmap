// Phone notifications (Web Push) for a new change. Called by the database for each change.
// {"setup": true} makes the key pair once; the private half never leaves the database and this function.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const SITE = 'https://derekcgq.github.io/ourmap/';
const TEXT: Record<string, [string, string]> = {
  place: ['加了地方', 'added a place'],
  moment: ['记录了回忆', 'saved a moment'],
  memory: ['写下了记忆', 'wrote a memory'],
  photo: ['上传了照片', 'added photos'],
  message: ['给你留言了', 'left you a message'],
  letter: ['给你封了一封时光信 🔒', 'sealed a time capsule letter for you 🔒'],
  like: ['也想去', 'wants to go too'],
};

Deno.serve(async req => {
  const tok = req.headers.get('x-ourmap') || '';
  if (!tok) return new Response('not allowed', { status: 401 });
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const body = await req.json().catch(() => ({}));

  if (body.setup === true) {
    const { data, error } = await sb.rpc('ourmap_push_keys', { tok });
    if (error) return new Response('not allowed', { status: 401 });
    if (data?.pub) return Response.json({ ready: true });
    const k = webpush.generateVAPIDKeys();
    const r = await sb.rpc('ourmap_push_setkeys', { tok, pub: k.publicKey, priv: k.privateKey });
    return r.error ? new Response('not allowed', { status: 401 }) : Response.json({ ready: true, made: true });
  }

  const { data, error } = await sb.rpc('ourmap_push_take', { tok, aid: Number(body.id) || 0 });
  if (error) return new Response('not allowed', { status: 401 });
  if (!data || !data.subs?.length || data.what === 'open') return Response.json({ sent: 0 });
  webpush.setVapidDetails(SITE, data.pub, data.priv);
  const [zh, en] = TEXT[data.what] || ['有新动态', 'added something'];
  const label = data.label && data.what !== 'message' && data.what !== 'letter' ? data.label : '';
  const payload = JSON.stringify({
    title: `${data.name}${zh}`,
    body: [label, `${data.name} ${en}`].filter(Boolean).join('\n'),
    url: data.what === 'message' ? SITE + '#chat' : SITE + '#story',
  });
  let sent = 0;
  for (const s of data.subs) {
    try { await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: 'normal' }); sent++ }
    catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sb.rpc('ourmap_push_drop', { tok, ep: s.endpoint });
      else console.error('push failed', code, String(e).slice(0, 200));
    }
  }
  return Response.json({ sent });
});
