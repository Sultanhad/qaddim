// Sends the morning email (scripts/digest.mjs) to whoever turned it on — after the worker's pass,
// so the day's matches are in. Runs every pass and does nothing until it is morning in Riyadh
// (08:00, UTC+3) and a person's last email is a day old; a day with nothing new sends nothing.
//
//   node scripts/send-digests.mjs                  as the worker runs it
//   node scripts/send-digests.mjs --dry            say what would be sent; send nothing, record nothing
//   node scripts/send-digests.mjs --to=delivered@resend.dev --user=<id> --now
//                                                  one person's email, to a test inbox, at any hour
//
// The log names no one and no employer: counts only — where it runs, the log is public.
import dns from 'node:dns';
import { createClient } from '@supabase/supabase-js';
import ws from 'ws';
import { buildDigest } from './digest.mjs';
import { loadEnv } from './env.mjs';

dns.setDefaultResultOrder('ipv4first');
const env = await loadEnv();
const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const DRY = process.argv.includes('--dry'), NOW = process.argv.includes('--now');
const TO = arg('to'), ONLY = arg('user');

if (!env.VITE_SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) { console.error('digest: SUPABASE_SERVICE_KEY is not set'); process.exit(2); }
if (!DRY && (!env.RESEND_API_KEY || !env.RESEND_FROM)) {
  console.log('digest: RESEND_API_KEY / RESEND_FROM not set here — nothing sent');
  process.exit(0);
}
const db = createClient(env.VITE_SUPABASE_URL, env.SUPABASE_SERVICE_KEY, { auth: { persistSession: false }, realtime: { transport: ws } });

// Morning in Riyadh, from 08:00 until noon — a pass every quarter hour lands in it several times,
// and the day-old rule below keeps it to one email.
const riyadhHour = (new Date().getUTCHours() + 3) % 24;
if (!NOW && (riyadhHour < 8 || riyadhHour >= 12)) process.exit(0);

let q = db.from('profiles').select('id, full_name, min_score, answers').eq('onboarded', true)
  .eq('answers->_settings->>digest', 'true');
if (ONLY) q = q.eq('id', ONLY);
const { data: people, error } = await q;
if (error) { console.error('digest: ' + error.message); process.exit(1); }

let sent = 0, quiet = 0, notYet = 0;
for (const p of people ?? []) {
  const last = p.answers?._digest_at ? new Date(p.answers._digest_at).getTime() : 0;
  if (!NOW && Date.now() - last < 20 * 3600e3) { notYet++; continue; }
  // New since the last email, but never more than three days back.
  const since = new Date(Math.max(last, Date.now() - 72 * 3600e3)).toISOString();
  const { data: rows } = await db.from('matches')
    .select('score, created_at, job:jobs(id, title, company, city, location, is_open)')
    .eq('user_id', p.id).gte('created_at', since).gte('score', p.min_score ?? 45)
    .order('score', { ascending: false }).limit(40);
  const open = (rows ?? []).filter((r) => r.job?.is_open);
  const msg = buildDigest({
    name: p.full_name ?? '',
    rows: open.slice(0, 8).map((r) => ({ ...r.job, score: r.score })),
    more: Math.max(0, open.length - 8)
  });
  if (!msg) { quiet++; continue; }

  const { data: u } = await db.auth.admin.getUserById(p.id);
  const to = TO || u?.user?.email;
  if (!to) { quiet++; continue; }
  if (DRY) { console.log(`digest (dry): one email · ${open.length} job(s) · subject «${msg.subject}»`); sent++; continue; }

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.RESEND_FROM, to: [to], subject: msg.subject, html: msg.html, text: msg.text })
  });
  if (!res.ok) { console.warn(`digest: one email refused (${res.status})`); continue; }
  sent++;
  // Recorded only for a real send to the person: a test address must not use up their morning.
  if (!TO) {
    const { data: fresh } = await db.from('profiles').select('answers').eq('id', p.id).single();
    await db.from('profiles').update({ answers: { ...(fresh?.answers ?? {}), _digest_at: new Date().toISOString() } }).eq('id', p.id);
  }
}
console.log(`digest: ${sent} sent · ${quiet} with nothing new · ${notYet} already sent today`);
process.exit(0);
