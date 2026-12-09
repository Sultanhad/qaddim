// The morning email: the new jobs that fit, once a day, to whoever asked for it.
//
// A job site people forget is a job site that never finds them work: nothing brought anyone back
// to قدّم except remembering it. This is the one reason to return, and it is off unless the person
// turns it on (الحساب ← ما أبحث عنه). Nothing is sent on a day with nothing new.
//
// Pure: builds the message from rows it is handed, and sends nothing. scripts/send-digests.mjs
// finds the rows and sends; scripts/tests/digest.test.mjs checks this.

const SITE = 'https://sultanhad.github.io/qaddim/';
const CITY_AR = {
  riyadh: 'الرياض', jeddah: 'جدة', dammam: 'الدمام', khobar: 'الخبر', dhahran: 'الظهران', mecca: 'مكة', medina: 'المدينة',
  neom: 'نيوم', tabuk: 'تبوك', abha: 'أبها', qassim: 'القصيم', dubai: 'دبي', 'abu dhabi': 'أبوظبي', sharjah: 'الشارقة',
  doha: 'الدوحة', manama: 'المنامة', kuwait: 'الكويت', muscat: 'مسقط', cairo: 'القاهرة', amman: 'عمّان'
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** «وظيفة واحدة»، «وظيفتان»، «٣ وظائف»، «١١ وظيفة». */
export function jobsAr(n) {
  if (n === 1) return 'وظيفة واحدة';
  if (n === 2) return 'وظيفتان';
  return `${n} ${n % 100 >= 3 && n % 100 <= 10 ? 'وظائف' : 'وظيفة'}`;
}

/**
 * @param {{ name?: string, rows: { id: string, title: string, company: string, city?: string, location?: string, score: number }[], more?: number }} input
 * @returns {{ subject: string, html: string, text: string } | null} null when there is nothing to say
 */
export function buildDigest({ name = '', rows = [], more = 0 }) {
  if (!rows.length) return null;
  const total = rows.length + more;
  // The adjective and the verb agree too: «وظيفتان جديدتان تناسبانك».
  const subject = `${total === 2 ? 'وظيفتان جديدتان تناسبانك' : `${jobsAr(total)} جديدة تناسبك`} — قدّم`;
  const hello = name ? `صباح الخير يا ${name.split(' ')[0]}،` : 'صباح الخير،';
  const where = (r) => CITY_AR[r.city] || r.location || '';
  const link = (r) => `${SITE}#job/${encodeURIComponent(r.id)}`;

  const items = rows.map((r) => `
      <tr><td style="padding:14px 0;border-bottom:1px solid #e6e8ef">
        <a href="${link(r)}" style="font-size:16px;font-weight:700;color:#1b3fd8;text-decoration:none" dir="auto">${esc(r.title)}</a>
        <div style="font-size:14px;color:#555;margin-top:4px">${esc(r.company)}${where(r) ? ' · ' + esc(where(r)) : ''} · <b style="color:#1b3fd8">${Number(r.score) || 0}/100</b></div>
      </td></tr>`).join('');

  const html = `<!doctype html><html lang="ar" dir="rtl"><body style="margin:0;background:#f5f6fa;font-family:Tahoma,Arial,sans-serif">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f6fa;padding:24px 12px"><tr><td align="center">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;padding:24px;text-align:right" dir="rtl">
      <tr><td style="font-size:15px;color:#222;padding-bottom:6px">${esc(hello)}</td></tr>
      <tr><td style="font-size:15px;color:#222;padding-bottom:12px">نزلت ${jobsAr(total)} من آخر ملخص، تطابق ملفك:</td></tr>
      ${items}
      ${more > 0 ? `<tr><td style="padding:14px 0;font-size:14px;color:#555">و${jobsAr(more)} غيرها في <a href="${SITE}#jobs" style="color:#1b3fd8">قدّم</a>.</td></tr>` : ''}
      <tr><td style="padding-top:18px"><a href="${SITE}#jobs" style="display:inline-block;background:#2f6bff;color:#fff;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">افتح وظائفك</a></td></tr>
      <tr><td style="padding-top:22px;font-size:12px;color:#888;line-height:1.7">
        وصلك هذا لأنك فعّلت الملخص اليومي في قدّم. لإيقافه: <a href="${SITE}#settings" style="color:#888">الحساب ← ما أبحث عنه</a>.
      </td></tr>
    </table>
  </td></tr></table></body></html>`;

  const text = [hello, `نزلت ${jobsAr(total)} من آخر ملخص، تطابق ملفك:`, '',
    ...rows.map((r) => `• ${r.title} — ${r.company}${where(r) ? ' · ' + where(r) : ''} (${r.score}/100)\n  ${link(r)}`),
    more > 0 ? `\nو${jobsAr(more)} غيرها: ${SITE}#jobs` : '',
    '', `لإيقاف الملخص: الحساب ← ما أبحث عنه — ${SITE}#settings`].join('\n');

  return { subject, html, text };
}
