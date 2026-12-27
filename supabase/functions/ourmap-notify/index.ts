// Emails a short summary of new changes to the other person. Called every 15 minutes by the database.
// Sends through Gmail (smtp.gmail.com, port 465) with an app password. Stays off until one is set (see README).
import { createClient } from 'npm:@supabase/supabase-js@2';
import nodemailer from 'npm:nodemailer@6.9.16';

const SITE = 'https://derekcgq.github.io/ourmap/';
const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
type Item = { who: 'a' | 'b'; what: string; label: string };

const LINES: Record<string, (n: number) => [string, string]> = {
  place: n => [`加了 ${n} 个地方`, `added ${n} place${n > 1 ? 's' : ''}`],
  moment: n => [`记录了 ${n} 个回忆`, `saved ${n} moment${n > 1 ? 's' : ''}`],
  memory: n => [`写下了 ${n} 段记忆`, `wrote ${n} memor${n > 1 ? 'ies' : 'y'}`],
  photo: n => [`上传了 ${n} 张照片或视频`, `added ${n} photo${n > 1 ? 's or videos' : ' or video'}`],
  message: n => [`给你留言 ${n} 条`, `left you ${n} message${n > 1 ? 's' : ''}`],
  letter: n => [`给你封了 ${n} 封时光信 🔒`, `sealed ${n} time capsule letter${n > 1 ? 's' : ''} for you 🔒`],
};

Deno.serve(async req => {
  const tok = req.headers.get('x-ourmap') || '';
  if (!tok) return new Response('not allowed', { status: 401 });
  const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const test = (await req.json().catch(() => ({})))?.test === true;
  const { data, error } = await sb.rpc(test ? 'ourmap_mail_peek' : 'ourmap_mail_take', { tok });
  if (error) return new Response('not allowed', { status: 401 });
  if (data.off) return Response.json({ off: true });
  const gmail = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: data.from, pass: String(data.key).replace(/\s+/g, '') } });
  if (test) {                                                          // one test email to each address that is set
    const out: Record<string, string> = {};
    for (const k of ['a', 'b']) {
      const address = data.to?.[k]; if (!address) { out[k] = 'no address'; continue }
      try { await gmail.sendMail({ from: { name: '一起去的地图', address: data.from }, to: address, subject: '一起去的地图：邮件提醒已开启', text: `你好 ${data.names?.[k] || ''}，以后有新动态会发邮件到这里。\nHi ${data.names?.[k] || ''}, alerts from our map will come to this address.\n\n${SITE}` }); out[k] = 'sent' }
      catch (e) { out[k] = 'failed: ' + String(e).slice(0, 160) }
    }
    return Response.json({ test: out });
  }
  const items: Item[] = data.items || [];
  const sent: string[] = [];
  for (const from of ['a', 'b'] as const) {
    const to = from === 'a' ? 'b' : 'a', address = data.to?.[to], mine = items.filter(i => i.who === from);
    if (!address || !mine.length) continue;
    const who = data.names?.[from] || '', groups: Record<string, Item[]> = {};
    for (const i of mine) (groups[i.what] ||= []).push(i);
    const rows = Object.entries(groups).filter(([k]) => LINES[k]).map(([k, l]) => {
      const [zh, en] = LINES[k](l.length), names = k === 'message' || k === 'letter' ? '' : [...new Set(l.map(i => i.label).filter(Boolean))].slice(0, 3).join('、');
      return { zh, en, names };
    });
    const html = `<div style="font-family:-apple-system,'PingFang SC','Noto Sans SC',sans-serif;max-width:480px;margin:auto;color:#1d2b33">
<h2 style="color:#1f5f6b;margin:0 0 4px">✨ ${esc(who)}有新动态</h2><p style="color:#55656d;margin:0 0 16px">New from ${esc(who)} on 一起去的地图</p>
${rows.map(r => `<p style="background:#eef2f3;border-radius:12px;padding:10px 14px;margin:0 0 8px"><b>${esc(r.zh)}</b><br><span style="color:#55656d">${esc(who)} ${esc(r.en)}</span>${r.names ? `<br><span style="color:#55656d">${esc(r.names)}</span>` : ''}</p>`).join('')}
<p style="margin:20px 0"><a href="${SITE}" style="background:#1f5f6b;color:#fff;text-decoration:none;border-radius:12px;padding:12px 20px;display:inline-block">打开地图 · Open the map</a></p>
<p style="color:#8a979d;font-size:12px">不想收邮件？在地图的设置里把邮箱删掉就好。To stop these emails, clear your address in the map's settings.</p></div>`;
    const text = `${who}有新动态 / New from ${who}\n\n` + rows.map(r => `- ${r.zh} (${who} ${r.en})${r.names ? '：' + r.names : ''}`).join('\n') + `\n\n${SITE}`;
    try { await gmail.sendMail({ from: { name: '一起去的地图', address: data.from }, to: address, subject: `一起去的地图：${who}有新动态`, html, text }); sent.push(to) }
    catch (e) { console.error('send failed', String(e)) }
  }
  return Response.json({ sent });
});
