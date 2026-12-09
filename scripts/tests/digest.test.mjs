// The morning email's content. Pure: nothing is sent. Run: node scripts/tests/digest.test.mjs
import { buildDigest, jobsAr } from '../digest.mjs';

let fail = 0;
const check = (name, ok, extra = '') => { if (!ok) fail++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : '  <-- ' + extra}`); };
const row = (i, o = {}) => ({ id: `j${i}`, title: `Accountant ${i}`, company: 'Acme', city: 'riyadh', score: 80 - i, ...o });

check('Nothing new: no email at all', buildDigest({ name: 'نورة', rows: [] }) === null);
const one = buildDigest({ name: 'نورة العتيبي', rows: [row(1)] });
check('One job: the subject says «وظيفة واحدة»', /^وظيفة واحدة جديدة تناسبك — قدّم$/.test(one.subject), one.subject);
check('Two: the dual agrees', buildDigest({ rows: [row(1), row(2)] }).subject.startsWith('وظيفتان جديدتان تناسبانك'));
check('Five: «٥ وظائف»', buildDigest({ rows: [1, 2, 3, 4, 5].map((i) => row(i)) }).subject.startsWith('5 وظائف جديدة'));
check('Plural forms agree', jobsAr(3) === '3 وظائف' && jobsAr(11) === '11 وظيفة' && jobsAr(103) === '103 وظائف');
check('Greets by first name', one.text.startsWith('صباح الخير يا نورة،') && one.html.includes('صباح الخير يا نورة،'));
check('Each job links to its own page in قدّم', one.html.includes('#job/j1') && one.text.includes('#job/j1'));
check('The city in Arabic, the score shown', one.html.includes('الرياض') && one.html.includes('79/100'));
check('Right to left', /<html lang="ar" dir="rtl">/.test(one.html));
check('Says how to stop it', one.html.includes('لإيقافه') && one.text.includes('لإيقاف الملخص'));
const more = buildDigest({ rows: [row(1)], more: 4 });
check('The rest are counted, not listed', more.subject.startsWith('5 وظائف') && more.html.includes('و4 وظائف غيرها'));
const evil = buildDigest({ rows: [row(1, { title: '<script>alert(1)</script>', company: 'A & B "C"' })] });
check('A title cannot write HTML into the email', !evil.html.includes('<script>') && evil.html.includes('&lt;script&gt;') && evil.html.includes('A &amp; B &quot;C&quot;'));

console.log(fail ? `\n✗ ${fail} failed` : '\n✓ all passed');
process.exit(fail ? 1 : 0);
