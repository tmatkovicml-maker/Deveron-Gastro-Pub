// E-mail newsletter: guests who tick "send me news by e-mail" (club page, reservation form) get the
// owner's newsletters, sent through Brevo (brevo.com, free up to 300 e-mails a day).
// Secrets/variables: BREVO_API_KEY (Brevo → SMTP & API → API keys), NEWS_FROM (a sender address
// verified in Brevo, e.g. info@deveronpub.com), optional NEWS_FROM_NAME, NEWS_DAILY (default 280),
// NEWS_URL (another API address, for testing).

export const NEWS_PAGE = 'https://deveronpub.com/klub.html';
const BREVO_API = 'https://api.brevo.com/v3/smtp/email';

export const newsConfigured = env => !!(String(env.BREVO_API_KEY || '').trim() && String(env.NEWS_FROM || '').trim());
export const newsDaily = env => parseInt(env.NEWS_DAILY, 10) || 280;
export const newsLang = lang => String(lang || '').toUpperCase() === 'HR' ? 'hr' : 'en';
export const newsOutLink = token => `${NEWS_PAGE}?n=${token}`;

export function validEmail(v) {
  const e = String(v || '').trim().toLowerCase().slice(0, 120);
  return /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/.test(e) ? e : '';
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const T = {
  hr: { book: 'Rezerviraj stol', menu: 'Jelovnik', why: 'Ovu poruku primate jer ste se prijavili na Deveronove novosti.', out: 'Odjava s novosti' },
  en: { book: 'Book a table', menu: 'Menu', why: 'You receive this because you signed up for news from Deveron.', out: 'Unsubscribe' },
};

// Plain text from the owner / Claude: paragraphs separated by a blank line
export function newsHtml(lang, subject, body, token) {
  const t = T[newsLang(lang)], out = newsOutLink(token);
  const paras = String(body).trim().split(/\n\s*\n/).map(p => `<p style="margin:0 0 16px;font-size:16px;line-height:1.6;color:#1d2433">${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
  return `<!DOCTYPE html><html lang="${newsLang(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eef0f3;font-family:Georgia,'Times New Roman',serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eef0f3"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:10px;overflow:hidden">
<tr><td align="center" style="background:#0a1628;padding:28px 20px"><img src="https://deveronpub.com/brand/email-logo.png" width="180" alt="Deveron Gastro Pub · Mali Lošinj" style="display:block;width:180px;max-width:60%;height:auto;border:0"></td></tr>
<tr><td style="padding:28px 28px 8px"><h1 style="margin:0 0 18px;font-size:24px;line-height:1.3;color:#0a1628;font-weight:normal">${esc(subject)}</h1>${paras}</td></tr>
<tr><td align="center" style="padding:4px 28px 28px">
<a href="https://deveronpub.com/#res" style="display:inline-block;background:#c9a84c;color:#0a1628;text-decoration:none;font-family:Arial,sans-serif;font-weight:bold;font-size:16px;padding:13px 26px;border-radius:8px">${t.book}</a>
<p style="margin:14px 0 0;font-family:Arial,sans-serif;font-size:14px"><a href="https://deveronpub.com/jelovnik.html" style="color:#9a7a1c">${t.menu}</a> · <a href="tel:+38551231234" style="color:#9a7a1c">+385 51 231 234</a></p></td></tr>
<tr><td style="background:#f5f2ea;padding:18px 28px;font-family:Arial,sans-serif;font-size:12px;line-height:1.6;color:#6b6f78;text-align:center">
Deveron Gastro Pub · Ulica Vladimira Gortana 32 · 51550 Mali Lošinj · <a href="https://deveronpub.com/" style="color:#6b6f78">deveronpub.com</a><br>${t.why} <a href="${out}" style="color:#6b6f78">${t.out}</a></td></tr>
</table></td></tr></table></body></html>`;
}

export function newsText(lang, subject, body, token) {
  const t = T[newsLang(lang)];
  return `${subject}\n\n${String(body).trim()}\n\n${t.book}: https://deveronpub.com/#res\n${t.menu}: https://deveronpub.com/jelovnik.html\n+385 51 231 234\n\n` +
    `Deveron Gastro Pub · Ulica Vladimira Gortana 32 · 51550 Mali Lošinj\n${t.why}\n${t.out}: ${newsOutLink(token)}`;
}

export async function sendEmail(env, to, subject, html, text, token) {
  const r = await fetch(env.NEWS_URL || BREVO_API, {
    method: 'POST',
    headers: { 'api-key': String(env.BREVO_API_KEY).trim(), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: { name: env.NEWS_FROM_NAME || 'Deveron Gastro Pub', email: String(env.NEWS_FROM).trim() },
      to: [{ email: to }], subject, htmlContent: html, textContent: text,
      headers: { 'List-Unsubscribe': `<${newsOutLink(token)}>` },
    }),
  });
  if (!r.ok) throw new Error('email ' + r.status + ' ' + (await r.text()).slice(0, 200));
}
