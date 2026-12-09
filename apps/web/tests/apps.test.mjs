// «طلباتي» as its owner sees it: interviews first, what they sent themselves under its own name,
// questions that say which application asks them, and a save button that never looks dead.
// Run against a built site: node apps/web/tests/apps.test.mjs http://localhost:4173
import { testEnv, siteMatches } from '../../../scripts/test-env.mjs';
import { chromium } from 'playwright';

const env = await testEnv();
const URL_ = env.VITE_SUPABASE_URL, SRV = env.SUPABASE_SERVICE_KEY, PUB = env.VITE_SUPABASE_PUBLISHABLE_KEY;
const base = process.argv[2] || 'http://localhost:4173';
const shots = process.argv[3] || '/tmp';
await siteMatches(base, env);
const ref = new URL(URL_).hostname.split('.')[0];
const admin = (p, o = {}) => fetch(`${URL_}${p}`, { ...o,
  headers: { apikey: SRV, Authorization: `Bearer ${SRV}`, 'Content-Type': 'application/json', ...o.headers } });
let fails = 0;
const check = (what, ok, extra = '') => { console.log(`  ${ok ? '✓' : '✗'} ${what}${extra ? ' · ' + extra : ''}`); if (!ok) fails++; };

const email = `audit-apps-${Date.now()}@example.com`, password = 'Ap-' + Math.random().toString(36).slice(2) + '!A9';
const me = await admin('/auth/v1/admin/users', { method: 'POST', body: JSON.stringify({ email, password, email_confirm: true }) }).then((r) => r.json());
try {
  const sess = await fetch(`${URL_}/auth/v1/token?grant_type=password`, { method: 'POST',
    headers: { apikey: PUB, 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) }).then((r) => r.json());
  await admin(`/rest/v1/profiles?id=eq.${me.id}`, { method: 'PATCH', body: JSON.stringify({
    full_name: 'مختبِر الطلبات', cities: ['riyadh'], years_experience: 2, onboarded: true, min_score: 0, auto_apply: true,
    answers: { _fields: ['finance'] } }) });
  const jobs = await admin('/rest/v1/jobs?select=id,title,company&is_open=eq.true&country=eq.sa&limit=3').then((r) => r.json());
  const seed = [
    { status: 'interview', applied_on: '2026-12-01' },
    { status: 'applied', applied_on: '2026-12-03' },
    { status: 'saved', auto_status: 'needs_you', auto_report: { missing: [{ q: 'Do you have a valid driving licence?', options: ['Yes', 'No'] }] } }
  ];
  for (let i = 0; i < 3; i++) await admin('/rest/v1/applications', { method: 'POST', body: JSON.stringify({ user_id: me.id, job_id: jobs[i].id, ...seed[i] }) });

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.evaluate(([k, v]) => { localStorage.setItem(k, v); localStorage.removeItem('qaddim:apps-view'); },
    [`sb-${ref}-auth-token`, JSON.stringify({ ...sess, expires_at: Math.floor(Date.now() / 1000) + sess.expires_in })]);
  await page.goto(base + '/#applications', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.apps-sum', { timeout: 20000 });
  await page.waitForTimeout(800);
  const text = await page.locator('.app-wrap').textContent();

  check('المقابلة في أول الصفحة، باسمها', /مقابلات وعروض · 1/.test(text) && text.indexOf('مقابلات وعروض') < text.indexOf('أُرسل فعلاً'));
  check('ما قدّمه صاحبه بنفسه ظاهر تحت اسمه، لا «أُرسل»', /قدّمتَ بنفسك · 1/.test(text) && /أُرسل فعلاً: 0/.test(text));
  check('لا «لم يُرسل أي طلب بعد» لمن عنده مقابلة', !/لم يُرسل أي طلب بعد/.test(text));
  check('السؤال يقول أي طلب يسأله', (await page.locator('.questions .hint').first().textContent()).includes('في طلبك لدى'));
  const save = page.locator('.questions .formbar .btn').first();
  check('«احفظ» لا يبدو معطّلاً وهو فارغ', !(await save.isDisabled()));
  await save.click();
  await page.waitForTimeout(300);
  check('ضغطه فارغاً يقول ما المطلوب', /اكتب جواباً واحداً على الأقل/.test(await page.locator('.questions .formbar').textContent()));
  const box = await page.locator('.questions .pick').first().boundingBox();
  const chips = await page.locator('.questions .pick .chip').count();
  check('خيارات السؤال أزرار عادية، لا محشورة في حبّة فلتر', chips === 2 && box && box.height > 38 && box.height < 200,
    `${chips} خيار · ارتفاع ${box && Math.round(box.height)}`);
  await page.screenshot({ path: `${shots}/apps-after.png`, fullPage: true });
  check('لا أخطاء في المتصفح', errs.length === 0, errs.slice(0, 2).join(' | '));
  await browser.close();
} finally {
  await admin(`/auth/v1/admin/users/${me.id}`, { method: 'DELETE' });
}
console.log(fails ? `\n✗ ${fails} فحص فشل` : '\n✓ كل فحوص «طلباتي» نجحت');
process.exit(fails ? 1 : 0);
