// Deveron klub: guests join with name, phone and birthday (with consent) and get SMS codes for a
// gift: on joining, before their birthday, after 30 days without a visit and when a friend they
// invited comes. Messages go out through the "SMS Gateway for Android" app on the restaurant's
// Android tablet (its SIM card sends them): SMS_USER and SMS_PASS are the credentials the app
// shows under "Cloud server"; SMS_URL overrides the server address (own / local server).

export const CLUB_PAGE = 'https://deveronpub.com/klub.html';
export const CODE_DAYS = { welcome: 14, birthday: 14, back: 14, friend: 30 };
export const KINDS = Object.keys(CODE_DAYS);
const SMS_API = 'https://api.sms-gate.app/3rdparty/v1/message';
const CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // no 0/O, 1/I

export function randomCode(n) {
  const b = crypto.getRandomValues(new Uint8Array(n));
  return [...b].map(x => CHARS[x % CHARS.length]).join('');
}

// "dk 7k3q" -> "DK-7K3Q"
export function normClubCode(v) {
  const c = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^DK/, '');
  return c.length === 4 ? 'DK-' + c : '';
}

// 14.12. style, Croatian time
export function shortDate(ms) {
  return new Date(ms).toLocaleDateString('hr-HR', { timeZone: 'Europe/Zagreb', day: 'numeric', month: 'numeric' }).replace(/\s/g, '');
}

export const smsConfigured = env => !!(String(env.SMS_USER || '').trim() && String(env.SMS_PASS || '').trim());

export async function sendSms(env, phone, text) {
  const auth = btoa(unescape(encodeURIComponent(`${String(env.SMS_USER).trim()}:${String(env.SMS_PASS).trim()}`)));
  const r = await fetch(env.SMS_URL || SMS_API, {
    method: 'POST',
    headers: { Authorization: 'Basic ' + auth, 'Content-Type': 'application/json' },
    body: JSON.stringify({ textMessage: { text }, phoneNumbers: [phone] }),
  });
  if (!r.ok) throw new Error('sms ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

// Guests whose site language is Croatian get Croatian messages, everyone else English
export const smsLang = lang => String(lang || '').toUpperCase() === 'HR' ? 'hr' : 'en';

const T = {
  hr: {
    welcome: v => `Deveron klub: dobrodošli, ${v.name}! Vaš poklon: ${v.gift}. Kod ${v.code} pokažite konobaru do ${v.until} Pozovite prijatelja i oboje dobivate poklon: ${v.invite}`,
    birthday: v => `Sretan rođendan uskoro, ${v.name}! Deveron vas časti: ${v.gift}. Kod ${v.code} vrijedi do ${v.until} Rezervacije: 051 231 234`,
    back: v => `${v.name}, nedostajete nam u Deveronu! Uz sljedeći dolazak: ${v.gift}. Kod ${v.code} vrijedi do ${v.until}`,
    friend: v => `${v.name}, vaš prijatelj je bio u Deveronu, hvala na preporuci! Vaš poklon: ${v.gift}. Kod ${v.code} vrijedi do ${v.until}`,
    out: link => `Odjava: ${link}`,
  },
  en: {
    welcome: v => `Deveron club: welcome, ${v.name}! Your gift: ${v.gift}. Show code ${v.code} to your waiter by ${v.until} Invite a friend and you both get a gift: ${v.invite}`,
    birthday: v => `Happy birthday soon, ${v.name}! Deveron treats you: ${v.gift}. Code ${v.code} is valid until ${v.until} Bookings: +385 51 231 234`,
    back: v => `${v.name}, we miss you at Deveron! On your next visit: ${v.gift}. Code ${v.code} is valid until ${v.until}`,
    friend: v => `${v.name}, your friend visited Deveron, thank you! Your gift: ${v.gift}. Code ${v.code} is valid until ${v.until}`,
    out: link => `Unsubscribe: ${link}`,
  },
};

export const optOutLink = token => `${CLUB_PAGE}?o=${token}`;
export const inviteLink = ref => `${CLUB_PAGE}?r=${ref}`;

export function codeSms(kind, lang, v) {
  const t = T[smsLang(lang)];
  return t[kind](v) + ' ' + t.out(optOutLink(v.token));
}

export const offerFooter = (lang, token) => T[smsLang(lang)].out(optOutLink(token));
