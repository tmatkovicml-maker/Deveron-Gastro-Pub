// Deveron orders: table orders, takeaway orders and an anonymous loyalty card.
//
// Guests (from deveronpub.com):
//   POST /api/order                    order from a table QR code
//   POST /api/takeaway                 takeaway order (name, phone, pickup time, optional loyalty card)
//   GET  /api/takeaway/:id?token=…     {state: new|accepted|rejected|done, ready_at}
//   GET  /api/loyalty?card=DEV-XXXX-XXXX  discount and spend of a loyalty card
//   GET  /api/status                   {takeaway, ai, soldout} – switches and today's sold-out items
//   POST /api/chat                     {messages, lang} → {reply}  AI assistant (Claude)
//   POST /api/call                     {table, kind: waiter|bill, pay?: cash|card}  call the waiter / ask for the bill
//   GET  /api/tables                   [{id, name, area}] – table names for the QR cards and the site
//   POST /api/reservation              {day, time, guests, area, name, phone, note, lang, fish?, meat?} → {id, token}
//                                      (31.12. sittings: fish + meat menus must equal guests)
//   GET  /api/reservation/:id?token=   {state: new|confirmed|rejected|cancelled|arrived|noshow, tables}
//   POST /api/reservation/:id/cancel   {token}  guest cancels
// Tables are kept by a fixed id (the number in the QR code, ?stol=12); the name, place on the
// floor plan and seats can be changed in the admin page without reprinting the QR cards.
// Waiter tablet (X-Waiter-Pin = WAITER_PIN):
//   GET  /api/orders                   open table and takeaway orders
//   POST /api/orders/:id/done          table order entered in the till
//   POST /api/takeaway/:id/accept      {minutes}  accept with ready time
//   POST /api/takeaway/:id/reject
//   POST /api/takeaway/:id/done        collected and paid (adds to the loyalty card)
//   POST /api/calls/:id/done           guest's call handled
//   GET  /api/menu-names               dishes and drinks for the sold-out list
//   POST /api/kitchen/(table|tk)/:id/served   ready food taken to the guest
// Kitchen screen (X-Kitchen-Pin = KITCHEN_PIN, or WAITER_PIN if KITCHEN_PIN is not set):
//   GET  /api/kitchen                  food from table orders and accepted takeaway orders
//   POST /api/kitchen/(table|tk)/:id/(prep|ready|undo)
//   POST /api/soldout                  {name, on}  mark an item sold out for today
//   GET  /api/reservations?day=        reservations of a day (plus all waiting for confirmation)
//   POST /api/reservations             phone booking {day, time, guests, name, phone, note, tables}
//   POST /api/reservations/:id/(confirm|reject|arrived|noshow|cancel)  {tables?}
// HACCP tablet (X-Haccp-Pin = the kitchen PIN: KITCHEN_PIN, or WAITER_PIN if it is not set):
//   GET  /api/haccp                    devices, tasks and what is already recorded today / this week / month
//   POST /api/haccp/temp               {point, value, action?, who}  fridge / freezer temperature
//   POST /api/haccp/task               {point, who, note?}  cleaning or other task done
//   POST /api/haccp/goods              {supplier, product, temp?, lot?, expiry?, pack_ok, accepted, note?, who}
// Admins (X-Admin-Pin = ADMIN_PIN or OWNER_PIN, two separate logins with the same rights):
//   GET  /api/admin/orders?from=&to=   all table and takeaway orders in a period
//   GET  /api/admin/cards              loyalty cards
//   DELETE /api/admin/cards/:code
//   POST /api/admin/settings           {takeaway?, ai?} – pause / resume takeaway orders and the AI assistant
//   GET|POST /api/admin/tables         floor plan: [{id, name, area, x, y, seats}]
//   GET  /api/admin/haccp?from=&to=    HACCP records of a period (days) for the inspection printout
//   POST /api/admin/haccp/points       {points: [{id?, kind, name, lo?, hi?, times?, freq?}]}  devices and tasks
// Pages: /  waiter tablet · /kuhinja  kitchen screen · /haccp  HACCP records · /admin  orders and loyalty cards
//
// Loyalty is anonymous: a card is only a random code kept on the guest's phone plus the
// amount spent. Takeaway orders need a name and phone for pickup; these are removed after
// 7 days, the anonymous order stays for the statistics. Tiers come from LOYALTY_TIERS,
// e.g. "100:10,300:15" = from 100 € spent 10 % off, from 300 € 15 % off.
// Everything is stored in one Durable Object (SQLite).
import { DurableObject } from 'cloudflare:workers';
import WAITER_PAGE from './waiter.html';
import ADMIN_PAGE from './admin.html';
import KITCHEN_PAGE from './kitchen.html';
import HACCP_PAGE from './haccp.html';
import ROSTER_UI from './roster.html';
import { askClaude, validChat, menuNames, draftOffer, draftNewsletter } from './ai.js';
import { grokConfigured, grokDaily, grokTrends, grokImage } from './grok.js';
import { newsConfigured, newsDaily, newsLang, validEmail, newsHtml, newsText, sendEmail } from './news.js';
import { CODE_DAYS, KINDS, randomCode, normClubCode, shortDate, smsConfigured, sendSms, smsLang, codeSms, offerFooter, inviteLink } from './club.js';

const SITE_ORIGINS = ['https://deveronpub.com', 'https://www.deveronpub.com'];
// Terrace as in the till (x, y = centre in per cent of the floor plan); ids stay the QR numbers
const DEFAULT_TABLES = [[1,"S-1",6.2,67.2],[2,"S-2",16.3,67.2],[3,"S-3",26.3,67.2],[4,"S-4",36.4,67.2],[5,"S-5",5.7,53.6],[6,"S-6",15.8,53.6],[7,"S-7",26,53.6],[8,"S-8",35.9,53.6],[9,"S-9",45.4,53.6],[10,"S-10",6.6,38.8],[11,"S-11",30.8,38.8],[12,"S-12",5.7,21.3],[13,"S-13",29.2,21.3],[14,"S-14",44,21.3],[15,"S-15",55.6,67.2],[16,"S-16",67.9,67.2],[17,"S-17",80.9,67.2],[18,"S-18",92.6,67.2],[19,"S-19",55.4,53.6],[20,"S-20",67.4,53.6],[21,"S-21",80.7,53.6],[22,"S-22",92.8,53.6],[23,"S-23",55.7,38.8],[24,"S-24",67.7,38.8],[25,"S-25",80.9,38.8],[26,"S-26",92.8,38.8],[27,"S-27",55.3,21.3],[28,"S-28",67.8,21.3],[29,"S-29",80.7,21.3],[30,"S-30",93.2,21.3],[31,"S-31",9.5,92.9],[32,"S-32",20.1,92.9],[33,"S-33",79,92.9],[34,"S-34",90.6,92.9],[35,"VATRA 1",17.8,38.8],[36,"VATRA 2",16,21.3],[37,"DINO 05",46.1,92.9]];
// Indoor dining room as in the till (names without the waiters); added once, then edited in the admin page
const DEFAULT_INDOOR = [["REGAL",8,8.4],["ZID 2",52.6,8],["IZLOG 1D",10.1,25.9],["ZID 1",54.7,25.9],["IZLOG 2D",55.9,42.1],["KUĆA",90.5,38],["ŠANK",91.1,53],["VITRINA",56.5,63.2],["IZLOG L2",19.8,67.7],["VELIKI",89.8,69.7],["ORMAR",57.4,77.4],["IZLOG L1",21.4,83.9],["IZLOG BOK",55.9,92],["NAŠ",92,87.1]];
const AREAS = ['terasa', 'restoran'];
// Online reservations: every 30 min from 12:00 to 21:30, up to 12 guests, 60 days ahead,
// at least an hour in advance. Name and phone are removed 30 days after the visit.
const RES_FROM = 12 * 60, RES_UNTIL = 21 * 60 + 30, RES_STEP = 30, RES_MAX_GUESTS = 12, RES_DAYS = 60;
const KEEP_RES_CONTACT_DAYS = 30;
// A reservation holds its tables for res_hours (admin setting, default 2 h); a group needs one table per
// RES_PER_TABLE guests. Online times with no free tables in the chosen area are not offered.
const RES_PER_TABLE = 4, RES_HOURS_DEFAULT = '2';
const HOUR = 3600 * 1000, DAY = 24 * HOUR;
const KEEP_ORDERS = 365 * DAY, KEEP_CONTACT = 7 * DAY, KEEP_CARDS = 730 * DAY;
// HACCP: records are kept 2 years. Starting list of devices (limits in °C, checks a day) and tasks,
// changed afterwards in the admin page.
const KEEP_HACCP = 730 * DAY;
const HACCP_FREQ = ['daily', 'weekly', 'monthly'];
const DEFAULT_HACCP = [
  ['temp', 'Hladnjak – kuhinja', 0, 5, 2], ['temp', 'Hladnjak – riba i plodovi mora', 0, 2, 2],
  ['temp', 'Zamrzivač – kuhinja', -30, -18, 2], ['temp', 'Hladnjak – šank', 0, 5, 2],
  ['task', 'Čišćenje i dezinfekcija radnih površina', 'daily'], ['task', 'Pranje i dezinfekcija dasaka i noževa', 'daily'],
  ['task', 'Čišćenje podova u kuhinji', 'daily'], ['task', 'Pražnjenje i pranje kanti za otpad', 'daily'],
  ['task', 'Provjera rokova trajanja u hladnjacima', 'daily'], ['task', 'Čišćenje sanitarnog čvora za osoblje', 'daily'],
  ['task', 'Čišćenje unutrašnjosti hladnjaka', 'weekly'], ['task', 'Čišćenje nape i filtera', 'weekly'],
  ['task', 'Pregled klopki za štetnike (DDD)', 'monthly'], ['task', 'Odmrzavanje i čišćenje zamrzivača', 'monthly'],
];
// Deveron klub: SMS go out between 09:00 and 20:30, at most 40 per run of the 15-minute timer.
// Members who have not come for two years are removed; the message log is kept 90 days.
const SMS_FROM = 9 * 60, SMS_UNTIL = 20 * 60 + 30, SMS_BATCH = 40;
const KEEP_CLUB = 730 * DAY, KEEP_CLUB_MSGS = 90 * DAY, BACK_AFTER = 30 * DAY, BACK_REPEAT = 60 * DAY;
// Staff schedule (bar and terrace): starting shifts, changed in the admin page.
// "required" shifts are flagged when nobody is on them; a full week is 40 hours.
const ROSTER_AREAS = ['sank', 'terasa'];
const DEFAULT_SHIFTS = [['Jutro', '08:00', '15:00', 1], ['Međusmjena', '12:00', '20:00', 0], ['Večer', '15:00', '22:00', 1]];
const LEAVE_KINDS = ['slobodno', 'godisnji', 'bolovanje'];
const TAKEAWAY_FROM = 8 * 60, TAKEAWAY_UNTIL = 21 * 60 + 30;   // minutes of the day, Croatian time
const CLOSED_DAYS = [[12, 25]];                                // [month, day]
// Days with a shorter à la carte day: last online booking time and end of takeaway orders (minutes)
// 31 Dec: à la carte until 16:00, then only the New Year's dinner in two sittings (18–20:45, 21–23:59).
// The sittings can be booked online too; each has a number of seats (NYE_SEATS, default 40), not tables.
const SHORT_DAYS = { '12-31': { res: 15 * 60, takeaway: 15 * 60 + 30, sittings: ['18:00', '21:00'] } };
const shortDay = day => SHORT_DAYS[day.slice(5, 10)];
const isSitting = (day, time) => !!shortDay(day)?.sittings?.includes(time);
const resUntil = day => Math.min(RES_UNTIL, shortDay(day)?.res ?? RES_UNTIL);
const DEFAULT_TIERS = '100:10,300:15';
const CARD_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';        // no 0/O, 1/I
const dailyLimit = env => parseInt(env.AI_DAILY_LIMIT, 10) || 300;   // AI questions per day

function zagrebNow() {
  const d = new Date(new Date().toLocaleString('en-US', { timeZone: 'Europe/Zagreb' }));
  return { month: d.getMonth() + 1, day: d.getDate(), min: d.getHours() * 60 + d.getMinutes() };
}
// "2026-09-25" in Croatian time; sold-out marks only count for that day
function zagrebDay() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Zagreb' });
}
// Start of the current HACCP period of a task: today, Monday of this week or the 1st of the month
function periodStart(freq, day) {
  if (freq === 'monthly') return day.slice(0, 8) + '01';
  if (freq === 'weekly') return addDays(day, -((new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7));
  return day;
}
const addDays = (day, n) => { const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const isClosedDay = day => CLOSED_DAYS.some(([m, d]) => +day.slice(5, 7) === m && +day.slice(8, 10) === d);
function takeawayOpen() {
  const z = zagrebNow();
  if (CLOSED_DAYS.some(([m, d]) => m === z.month && d === z.day)) return false;
  const short = SHORT_DAYS[String(z.month).padStart(2, '0') + '-' + String(z.day).padStart(2, '0')];
  return z.min >= TAKEAWAY_FROM && z.min < (short ? short.takeaway : TAKEAWAY_UNTIL);
}

function tiers(env) {
  return String(env.LOYALTY_TIERS || DEFAULT_TIERS).split(',')
    .map(t => t.split(':').map(Number)).filter(([a, p]) => a >= 0 && p > 0 && p < 100)
    .sort((a, b) => a[0] - b[0]);
}
function discountFor(spent, env) {
  let d = 0;
  for (const [at, pct] of tiers(env)) if (spent >= at) d = pct;
  return d;
}
function nextTier(spent, env) {
  const t = tiers(env).find(([at]) => spent < at);
  return t ? { at: t[0], discount: t[1] } : null;
}

function newCardCode() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const c = [...b].map(x => CARD_CHARS[x % CARD_CHARS.length]).join('');
  return `DEV-${c.slice(0, 4)}-${c.slice(4)}`;
}
// "dev 7k3q9xw2" -> "DEV-7K3Q-9XW2"
function normCard(v) {
  const c = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^DEV/, '');
  return c.length === 8 ? `DEV-${c.slice(0, 4)}-${c.slice(4)}` : '';
}

// "091 234 5678" / "+385 91…" / "0038591…" -> "+38591…"
function normPhone(v) {
  let p = String(v || '').replace(/[^\d+]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  else if (p.startsWith('0')) p = '+385' + p.slice(1);
  else if (!p.startsWith('+')) p = '+' + p;
  return /^\+\d{8,15}$/.test(p) ? p : '';
}
const euros = v => { const m = String(v || '').match(/\d+(?:[.,]\d+)?/); return m ? parseFloat(m[0].replace(',', '.')) : 0; };
const fmtEur = x => x.toFixed(2).replace('.', ',') + ' €';
const toPay = (total, discount) => discount ? fmtEur(euros(total) * (100 - discount) / 100) : total;

export class Orders extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, tbl INTEGER NOT NULL,
      lang TEXT, note TEXT, lines TEXT NOT NULL, total TEXT, done INTEGER NOT NULL DEFAULT 0)`);
    const cols = this.sql.exec('PRAGMA table_info(orders)').toArray().map(c => c.name);
    if (!cols.includes('done_at')) this.sql.exec('ALTER TABLE orders ADD COLUMN done_at INTEGER');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS limits (k TEXT NOT NULL, at INTEGER NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS takeaway (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, token TEXT NOT NULL,
      name TEXT, phone TEXT, pickup TEXT, lang TEXT, note TEXT, lines TEXT NOT NULL,
      total TEXT, discount INTEGER NOT NULL DEFAULT 0, card TEXT,
      status TEXT NOT NULL DEFAULT 'new', ready_at INTEGER, closed INTEGER)`);
    // Kitchen progress: k_state '' → 'prep' → 'ready', k_served when the waiter has taken it out
    for (const t of ['orders', 'takeaway']) {
      const have = this.sql.exec(`PRAGMA table_info(${t})`).toArray().map(c => c.name);
      for (const [col, type] of [['k_state', "TEXT NOT NULL DEFAULT ''"], ['k_prep', 'INTEGER'], ['k_ready', 'INTEGER'], ['k_served', 'INTEGER']])
        if (!have.includes(col)) this.sql.exec(`ALTER TABLE ${t} ADD COLUMN ${col} ${type}`);
    }
    // Settings changed from the admin page; takeaway starts paused until switched on
    this.sql.exec(`CREATE TABLE IF NOT EXISTS settings (k TEXT PRIMARY KEY, v TEXT)`);
    this.sql.exec("INSERT OR IGNORE INTO settings (k, v) VALUES ('takeaway', '0'), ('ai', '1'), ('ai_day', ''), ('res', '0'), ('review', ''), ('res_hours', '2')");
    this.sql.exec('CREATE TABLE IF NOT EXISTS soldout (name TEXT PRIMARY KEY, day TEXT NOT NULL)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS reservations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, token TEXT NOT NULL, source TEXT NOT NULL,
      day TEXT NOT NULL, time TEXT NOT NULL, guests INTEGER NOT NULL, area TEXT, name TEXT, phone TEXT, note TEXT,
      lang TEXT, status TEXT NOT NULL DEFAULT 'new', tables TEXT NOT NULL DEFAULT '[]', decided INTEGER)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS res_day ON reservations (day)');
    // New Year's dinner: how many fish and meat menus, as JSON {fish, meat}
    if (!this.sql.exec('PRAGMA table_info(reservations)').toArray().some(c => c.name === 'menus'))
      this.sql.exec('ALTER TABLE reservations ADD COLUMN menus TEXT');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS tables (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL, area TEXT NOT NULL, x REAL NOT NULL, y REAL NOT NULL,
      seats INTEGER NOT NULL DEFAULT 4)`);
    if (!this.sql.exec('SELECT COUNT(*) AS n FROM tables').one().n) {
      for (const [id, name, x, y] of DEFAULT_TABLES)
        this.sql.exec('INSERT INTO tables (id, name, area, x, y, seats) VALUES (?, ?, ?, ?, ?, 4)', id, name, 'terasa', x, y);
    }
    // Once: the indoor dining room, unless indoor tables were already made in the admin page.
    // New ids continue after the highest one, so printed QR cards keep their numbers.
    this.sql.exec("INSERT OR IGNORE INTO settings (k, v) VALUES ('tables_indoor', '0')");
    if (this.sql.exec("SELECT v FROM settings WHERE k = 'tables_indoor'").one().v !== '1') {
      if (!this.sql.exec("SELECT COUNT(*) AS n FROM tables WHERE area = 'restoran'").one().n) {
        let id = this.sql.exec('SELECT COALESCE(MAX(id), 0) AS m FROM tables').one().m;
        for (const [name, x, y] of DEFAULT_INDOOR)
          this.sql.exec('INSERT INTO tables (id, name, area, x, y, seats) VALUES (?, ?, ?, ?, ?, 4)', ++id, name, 'restoran', x, y);
      }
      this.sql.exec("UPDATE settings SET v = '1' WHERE k = 'tables_indoor'");
    }
    this.sql.exec(`CREATE TABLE IF NOT EXISTS calls (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, tbl INTEGER NOT NULL,
      kind TEXT NOT NULL, pay TEXT, done INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS cards (
      code TEXT PRIMARY KEY, spent REAL NOT NULL DEFAULT 0, orders INTEGER NOT NULL DEFAULT 0,
      created INTEGER NOT NULL, last_used INTEGER)`);
    // HACCP: devices whose temperature is measured and tasks (cleaning, pest control) to tick off
    this.sql.exec(`CREATE TABLE IF NOT EXISTS haccp_points (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL, lo REAL, hi REAL,
      times INTEGER NOT NULL DEFAULT 2, freq TEXT NOT NULL DEFAULT 'daily', sort INTEGER NOT NULL DEFAULT 0)`);
    if (!this.sql.exec('SELECT COUNT(*) AS n FROM haccp_points').one().n) {
      DEFAULT_HACCP.forEach(([kind, name, a, b, times], i) => kind === 'temp'
        ? this.sql.exec('INSERT INTO haccp_points (kind, name, lo, hi, times, sort) VALUES (?, ?, ?, ?, ?, ?)', kind, name, a, b, times, i)
        : this.sql.exec('INSERT INTO haccp_points (kind, name, freq, sort) VALUES (?, ?, ?, ?)', kind, name, a, i));
    }
    // One row per record; the device / task name is copied so old records stay readable after renaming
    this.sql.exec(`CREATE TABLE IF NOT EXISTS haccp_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, day TEXT NOT NULL, kind TEXT NOT NULL,
      point INTEGER, name TEXT, value REAL, ok INTEGER NOT NULL DEFAULT 1, action TEXT, who TEXT NOT NULL, data TEXT)`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS haccp_day ON haccp_log (day)');
    // Deveron klub (see club.js). bday is "MM-DD" or ''; token is for the unsubscribe link, ref for invite links
    this.sql.exec(`CREATE TABLE IF NOT EXISTS club_members (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, name TEXT NOT NULL, phone TEXT NOT NULL UNIQUE,
      bday TEXT NOT NULL DEFAULT '', lang TEXT, token TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, ref_by INTEGER,
      last_visit INTEGER, visits INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS club_codes (
      code TEXT PRIMARY KEY, member INTEGER NOT NULL, kind TEXT NOT NULL, gift TEXT NOT NULL,
      created INTEGER NOT NULL, expires INTEGER NOT NULL, used INTEGER)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS club_msgs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, member INTEGER, phone TEXT NOT NULL, kind TEXT NOT NULL,
      text TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', tries INTEGER NOT NULL DEFAULT 0, tried INTEGER, sent INTEGER, error TEXT)`);
    // Staff schedule: people, shifts, who works which shift where on which day, and days off
    this.sql.exec(`CREATE TABLE IF NOT EXISTS staff (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, area TEXT NOT NULL DEFAULT 'terasa',
      active INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, start TEXT NOT NULL, end TEXT NOT NULL,
      required INTEGER NOT NULL DEFAULT 1, sort INTEGER NOT NULL DEFAULT 0)`);
    if (!this.sql.exec('SELECT COUNT(*) AS n FROM shifts').one().n)
      DEFAULT_SHIFTS.forEach(([name, a, b, req], i) => this.sql.exec('INSERT INTO shifts (name, start, end, required, sort) VALUES (?, ?, ?, ?, ?)', name, a, b, req, i));
    this.sql.exec(`CREATE TABLE IF NOT EXISTS roster (
      id INTEGER PRIMARY KEY AUTOINCREMENT, day TEXT NOT NULL, shift INTEGER NOT NULL, area TEXT NOT NULL, staff INTEGER NOT NULL,
      start TEXT, end TEXT, note TEXT, UNIQUE (day, shift, area, staff))`);
    this.sql.exec('CREATE INDEX IF NOT EXISTS roster_day ON roster (day)');
    this.sql.exec(`CREATE TABLE IF NOT EXISTS leave (
      id INTEGER PRIMARY KEY AUTOINCREMENT, staff INTEGER NOT NULL, day_from TEXT NOT NULL, day_to TEXT NOT NULL, kind TEXT NOT NULL)`);
    // E-mail newsletter (see news.js): subscribers who ticked the consent box, and the send queue
    this.sql.exec(`CREATE TABLE IF NOT EXISTS news_subs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, email TEXT NOT NULL UNIQUE, name TEXT,
      lang TEXT, source TEXT, token TEXT NOT NULL)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS news_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT, created INTEGER NOT NULL, sub INTEGER, email TEXT NOT NULL, subject TEXT NOT NULL,
      html TEXT NOT NULL, text TEXT NOT NULL, token TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'news',
      status TEXT NOT NULL DEFAULT 'queued', tries INTEGER NOT NULL DEFAULT 0, tried INTEGER, sent INTEGER, error TEXT)`);
    this.sql.exec("INSERT OR IGNORE INTO settings (k, v) VALUES ('news_owner', ''), ('news_day', '')");
    // The tablets ask every few seconds for the last hours only; without these every ask read the whole year
    this.sql.exec('CREATE INDEX IF NOT EXISTS orders_created ON orders (created)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS takeaway_created ON takeaway (created)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS calls_created ON calls (created)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS limits_k ON limits (k, at)');
    this.lastCleanup = 0;
    this.tablesCache = null;
    this.sql.exec(`INSERT OR IGNORE INTO settings (k, v) VALUES ('club', '0'), ('club_gifts', '{}'), ('club_owner', ''),
      ('club_daily', ''), ('club_monday', '')`);
  }

  // Deleting old rows reads whole tables, so it runs at most once an hour (the cron also calls it)
  cleanup(now) {
    if (now - this.lastCleanup < HOUR) return;
    this.lastCleanup = now;
    this.sql.exec('DELETE FROM limits WHERE at < ?', now - HOUR);
    this.sql.exec('DELETE FROM orders WHERE created < ?', now - KEEP_ORDERS);
    this.sql.exec('DELETE FROM takeaway WHERE created < ?', now - KEEP_ORDERS);
    // Name and phone are only needed for pickup
    this.sql.exec("UPDATE takeaway SET name = '', phone = '' WHERE created < ? AND phone != ''", now - KEEP_CONTACT);
    this.sql.exec('DELETE FROM cards WHERE COALESCE(last_used, created) < ?', now - KEEP_CARDS);
    this.sql.exec('DELETE FROM calls WHERE created < ?', now - DAY);
    this.sql.exec('DELETE FROM reservations WHERE created < ?', now - KEEP_ORDERS);
    this.sql.exec("UPDATE reservations SET name = '', phone = '' WHERE day < ? AND phone != ''", addDays(zagrebDay(), -KEEP_RES_CONTACT_DAYS));
    this.sql.exec('DELETE FROM haccp_log WHERE created < ?', now - KEEP_HACCP);
    this.sql.exec('DELETE FROM club_msgs WHERE created < ?', now - KEEP_CLUB_MSGS);
    this.sql.exec("DELETE FROM news_queue WHERE created < ? AND status IN ('sent', 'failed')", now - KEEP_CLUB_MSGS);
    this.sql.exec('DELETE FROM club_members WHERE COALESCE(last_visit, created) < ?', now - KEEP_CLUB);
    this.sql.exec('DELETE FROM club_codes WHERE expires < ? OR member NOT IN (SELECT id FROM club_members)', now - 90 * DAY);
  }

  // ---- HACCP ----
  haccpPoints() {
    return this.sql.exec('SELECT * FROM haccp_points ORDER BY kind DESC, sort, id').toArray();
  }

  haccpPoint(id, kind) {
    return this.sql.exec('SELECT * FROM haccp_points WHERE id = ? AND kind = ?', id, kind).toArray()[0];
  }

  // For the tablet: today's temperatures and goods, and each task's records in its current period
  haccp() {
    const day = zagrebDay(), since = periodStart('monthly', day) < periodStart('weekly', day) ? periodStart('monthly', day) : periodStart('weekly', day);
    const points = this.haccpPoints().map(p => p.kind === 'task' ? { ...p, since: periodStart(p.freq, day) } : p);
    const log = this.sql.exec(`SELECT * FROM haccp_log WHERE day = ? OR (kind = 'task' AND day >= ?) ORDER BY created`, day, since).toArray()
      .map(r => ({ ...r, data: r.data ? JSON.parse(r.data) : null }));
    return { day, points, log };
  }

  addHaccp(kind, r) {
    const now = Date.now();
    this.cleanup(now);
    let row;
    if (kind === 'temp') {
      const p = this.haccpPoint(r.point, 'temp');
      if (!p) return { error: 'no_point', status: 400 };
      const ok = r.value >= p.lo && r.value <= p.hi ? 1 : 0;
      if (!ok && !r.action) return { error: 'action_needed', status: 400 };
      row = this.sql.exec(`INSERT INTO haccp_log (created, day, kind, point, name, value, ok, action, who)
        VALUES (?, ?, 'temp', ?, ?, ?, ?, ?, ?) RETURNING id`, now, zagrebDay(), p.id, p.name, r.value, ok, r.action, r.who).one();
    } else if (kind === 'task') {
      const p = this.haccpPoint(r.point, 'task');
      if (!p) return { error: 'no_point', status: 400 };
      row = this.sql.exec(`INSERT INTO haccp_log (created, day, kind, point, name, action, who)
        VALUES (?, ?, 'task', ?, ?, ?, ?) RETURNING id`, now, zagrebDay(), p.id, p.name, r.note, r.who).one();
    } else {
      const ok = r.accepted && r.pack_ok ? 1 : 0;
      row = this.sql.exec(`INSERT INTO haccp_log (created, day, kind, name, value, ok, action, who, data)
        VALUES (?, ?, 'goods', ?, ?, ?, ?, ?, ?) RETURNING id`, now, zagrebDay(), r.product, r.temp, ok, r.note, r.who,
        JSON.stringify({ supplier: r.supplier, lot: r.lot, expiry: r.expiry, pack_ok: r.pack_ok, accepted: r.accepted })).one();
    }
    return { id: row.id, ...this.haccp() };
  }

  haccpHistory(from, to) {
    const log = this.sql.exec('SELECT * FROM haccp_log WHERE day >= ? AND day <= ? ORDER BY created', from, to).toArray()
      .map(r => ({ ...r, data: r.data ? JSON.parse(r.data) : null }));
    return { points: this.haccpPoints(), log, from, to };
  }

  // Devices and tasks from the admin page: kept ids are updated, new ones added, missing ones removed
  // (their old records keep the name)
  saveHaccpPoints(list) {
    const keep = list.filter(p => p.id).map(p => p.id);
    for (const p of this.haccpPoints()) if (!keep.includes(p.id)) this.sql.exec('DELETE FROM haccp_points WHERE id = ?', p.id);
    list.forEach((p, i) => {
      if (p.id && this.haccpPoint(p.id, p.kind))
        this.sql.exec('UPDATE haccp_points SET name = ?, lo = ?, hi = ?, times = ?, freq = ?, sort = ? WHERE id = ?', p.name, p.lo, p.hi, p.times, p.freq, i, p.id);
      else
        this.sql.exec('INSERT INTO haccp_points (kind, name, lo, hi, times, freq, sort) VALUES (?, ?, ?, ?, ?, ?, ?)', p.kind, p.name, p.lo, p.hi, p.times, p.freq, i);
    });
    return { points: this.haccpPoints() };
  }

  // ---- reservations ----
  resEnabled() {
    return this.setting('res') === '1';
  }

  resRow(r) {
    const names = this.tableNames();
    const ids = JSON.parse(r.tables || '[]');
    let menus = null;
    try { menus = r.menus ? JSON.parse(r.menus) : null; } catch {}
    return { ...r, tables: ids, table_names: ids.map(i => names[i] || String(i)), menus };
  }

  resMinutes() {
    return Math.round((parseFloat(this.setting('res_hours')) || +RES_HOURS_DEFAULT) * 60);
  }

  // Free tables per area at a time of a day: tables of the area minus those held by reservations within
  // res_hours. Reservations with tables count those; without, ceil(guests / 4) in their area (or anywhere).
  resFree(day, time) {
    const dur = this.resMinutes(), at = hm(time);
    const total = {}, used = {};
    for (const t of this.tables()) total[t.area] = (total[t.area] || 0) + 1;
    const areaOf = Object.fromEntries(this.tables().map(t => [t.id, t.area]));
    let any = 0;
    const rows = this.sql.exec(`SELECT * FROM reservations WHERE day = ? AND status IN ('new', 'confirmed', 'arrived')`, day).toArray();
    for (const r of rows) {
      if (Math.abs(hm(r.time) - at) >= dur) continue;
      const ids = JSON.parse(r.tables || '[]').filter(i => areaOf[i]);
      if (ids.length) ids.forEach(i => { used[areaOf[i]] = (used[areaOf[i]] || 0) + 1; });
      else if (total[r.area]) used[r.area] = (used[r.area] || 0) + Math.ceil(r.guests / RES_PER_TABLE);
      else any += Math.ceil(r.guests / RES_PER_TABLE);
    }
    const free = {};
    let all = 0;
    for (const a of Object.keys(total)) { free[a] = total[a] - (used[a] || 0); all += free[a]; }
    return { free, all: all - any };
  }

  // Seats still free in a New Year's dinner sitting (phone bookings count too)
  sittingLeft(day, time) {
    const seats = parseInt(this.env.NYE_SEATS, 10) || 40;
    const taken = this.sql.exec(`SELECT COALESCE(SUM(guests), 0) AS n FROM reservations
      WHERE day = ? AND time = ? AND status IN ('new', 'confirmed', 'arrived')`, day, time).one().n;
    return Math.max(0, seats - taken);
  }

  resFits(day, time, guests, area) {
    if (isSitting(day, time)) return guests <= this.sittingLeft(day, time);
    const need = Math.ceil(guests / RES_PER_TABLE), f = this.resFree(day, time);
    return f.all >= need && (!area || f.free[area] === undefined || f.free[area] >= need);
  }

  // For the guest form: which times of a day still have room for this group, per area
  resSlots(day, guests) {
    const areas = [...new Set(this.tables().map(t => t.area))], slots = {};
    for (let m = RES_FROM; m <= resUntil(day); m += RES_STEP) {
      const time = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
      slots[time] = { any: this.resFits(day, time, guests, '') };
      for (const a of areas) slots[time][a] = this.resFits(day, time, guests, a);
    }
    for (const time of shortDay(day)?.sittings || []) {
      const left = this.sittingLeft(day, time), ok = guests <= left;
      slots[time] = { any: ok, sitting: true, left };
      for (const a of areas) slots[time][a] = ok;
    }
    return { slots, hours: this.resMinutes() / 60 };
  }

  addReservation(r, ip) {
    if (!this.resEnabled()) return { error: 'paused', status: 403 };
    if (!this.resFits(r.day, r.time, r.guests, r.area)) return { error: 'full', status: 409 };
    const now = Date.now();
    this.cleanup(now);
    if (this.count('rp:' + r.phone, now - DAY) >= 3 || this.count('rip:' + ip, now - 10 * 60 * 1000) >= 10) return { error: 'too_many', status: 429 };
    this.sql.exec('INSERT INTO limits (k, at) VALUES (?, ?), (?, ?)', 'rp:' + r.phone, now, 'rip:' + ip, now);
    const token = crypto.randomUUID();
    const row = this.sql.exec(`INSERT INTO reservations (created, token, source, day, time, guests, area, name, phone, note, lang, menus)
      VALUES (?, ?, 'web', ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      now, token, r.day, r.time, r.guests, r.area, r.name, r.phone, r.note, r.lang, r.menus).one();
    return { id: row.id, token };
  }

  // Phone booking entered on the tablet: confirmed straight away
  addPhoneReservation(r) {
    const row = this.sql.exec(`INSERT INTO reservations (created, token, source, day, time, guests, area, name, phone, note, lang, status, tables, decided, menus)
      VALUES (?, ?, 'phone', ?, ?, ?, '', ?, ?, ?, 'HR', 'confirmed', ?, ?, ?) RETURNING id`,
      Date.now(), crypto.randomUUID(), r.day, r.time, r.guests, r.name, r.phone, r.note, JSON.stringify(r.tables), Date.now(), r.menus).one();
    return { id: row.id };
  }

  reservationStatus(id, token) {
    const r = this.sql.exec('SELECT * FROM reservations WHERE id = ? AND token = ?', id, token).toArray()[0];
    if (!r) return { error: 'not_found', status: 404 };
    const x = this.resRow(r);
    return { state: x.status, day: x.day, time: x.time, guests: x.guests, tables: x.table_names, menus: x.menus };
  }

  cancelReservation(id, token) {
    const r = this.sql.exec('SELECT status FROM reservations WHERE id = ? AND token = ?', id, token).toArray()[0];
    if (!r) return { error: 'not_found', status: 404 };
    if (r.status === 'new' || r.status === 'confirmed')
      this.sql.exec("UPDATE reservations SET status = 'cancelled', decided = ? WHERE id = ?", Date.now(), id);
    return { ok: true };
  }

  reservations(day) {
    const rows = this.sql.exec(`SELECT * FROM reservations WHERE day = ? OR (status = 'new' AND day >= ?)
      ORDER BY day, time, id`, day, zagrebDay()).toArray();
    return { reservations: rows.map(r => this.resRow(r)), tables: this.tables(), day, hours: this.resMinutes() / 60,
      nye_seats: parseInt(this.env.NYE_SEATS, 10) || 40 };
  }

  setReservation(id, action, tables) {
    const r = this.sql.exec('SELECT * FROM reservations WHERE id = ?', id).toArray()[0];
    if (!r) return { error: 'not_found', status: 404 };
    const status = { confirm: 'confirmed', reject: 'rejected', arrived: 'arrived', noshow: 'noshow', cancel: 'cancelled' }[action];
    if (action === 'confirm') {
      const known = this.tableNames();
      const ids = (tables || []).filter(i => known[i]);
      this.sql.exec('UPDATE reservations SET status = ?, tables = ?, decided = ? WHERE id = ?', status, JSON.stringify(ids), Date.now(), id);
    } else {
      this.sql.exec('UPDATE reservations SET status = ?, decided = ? WHERE id = ?', status, Date.now(), id);
      if (action === 'arrived') this.clubVisit(r.phone);
    }
    return { ok: true };
  }

  resHistory(from, to) {
    return this.sql.exec('SELECT * FROM reservations WHERE day >= ? AND day <= ? ORDER BY day, time', from, to).toArray()
      .map(r => this.resRow(r));
  }

  // ---- tables and floor plan ----
  // Kept in memory: the tablets read the floor plan on every refresh, and it changes only when saved
  tables() {
    if (!this.tablesCache) this.tablesCache = this.sql.exec('SELECT * FROM tables ORDER BY id').toArray();
    return this.tablesCache.map(t => ({ ...t }));
  }

  tableNames() {
    return Object.fromEntries(this.tables().map(t => [t.id, t.name]));
  }

  // base = the table ids the admin page loaded; if tables were added or removed since (another admin, a new
  // version adding tables), saving that old copy would delete them, so it is refused
  // Waiters may change only the number of seats, and only of indoor tables
  setSeats(id, seats) {
    const t = this.sql.exec('SELECT area FROM tables WHERE id = ?', id).toArray()[0];
    if (!t) return { error: 'not_found', status: 404 };
    if (t.area !== 'restoran') return { error: 'not_indoor', status: 403 };
    this.sql.exec('UPDATE tables SET seats = ? WHERE id = ?', seats, id);
    this.tablesCache = null;
    return { tables: this.tables() };
  }

  saveTables(list, base) {
    if (Array.isArray(base)) {
      const now = this.tables().map(t => t.id).sort((a, b) => a - b).join(',');
      if (now !== base.map(Number).sort((a, b) => a - b).join(',')) return { error: 'changed', status: 409 };
    }
    this.sql.exec('DELETE FROM tables');
    for (const t of list)
      this.sql.exec('INSERT INTO tables (id, name, area, x, y, seats) VALUES (?, ?, ?, ?, ?, ?)', t.id, t.name, t.area, t.x, t.y, t.seats);
    this.tablesCache = null;
    return { tables: this.tables() };
  }

  // ---- sold out today (resets by itself the next day) ----
  soldout() {
    const today = zagrebDay();
    this.sql.exec('DELETE FROM soldout WHERE day != ?', today);
    return this.sql.exec('SELECT name FROM soldout ORDER BY name').toArray().map(r => r.name);
  }

  setSoldout(name, on) {
    if (on) this.sql.exec('INSERT OR REPLACE INTO soldout (name, day) VALUES (?, ?)', name, zagrebDay());
    else this.sql.exec('DELETE FROM soldout WHERE name = ?', name);
    return { soldout: this.soldout() };
  }

  // Order lines are "Naziv HR" or "Naziv HR (0,5 L)"
  soldoutIn(lines) {
    const sold = this.soldout();
    return lines.map(l => l.name).filter(n => sold.some(s => n === s || n.startsWith(s + ' (')));
  }

  // ---- guest calls the waiter or asks for the bill ----
  addCall(c, ip) {
    if (!this.tableNames()[c.table]) return { error: 'no_table', status: 400 };
    const now = Date.now();
    this.cleanup(now);
    const open = this.sql.exec('SELECT id FROM calls WHERE tbl = ? AND kind = ? AND done = 0 AND created >= ?',
      c.table, c.kind, now - 2 * HOUR).toArray()[0];
    if (open) {
      if (c.pay) this.sql.exec('UPDATE calls SET pay = ? WHERE id = ?', c.pay, open.id);
      return { id: open.id };
    }
    if (this.count('call:' + ip, now - 10 * 60 * 1000) >= 20) return { error: 'too_many', status: 429 };
    this.sql.exec('INSERT INTO limits (k, at) VALUES (?, ?)', 'call:' + ip, now);
    const row = this.sql.exec('INSERT INTO calls (created, tbl, kind, pay) VALUES (?, ?, ?, ?) RETURNING id',
      now, c.table, c.kind, c.pay).one();
    return { id: row.id };
  }

  callDone(id) {
    this.sql.exec('UPDATE calls SET done = 1 WHERE id = ?', id);
    return { ok: true };
  }

  count(k, since) {
    return this.sql.exec('SELECT COUNT(*) AS n FROM limits WHERE k = ? AND at >= ?', k, since).one().n;
  }

  add(order, ip) {
    const now = Date.now();
    this.cleanup(now);
    // Limits per 10 minutes: 5 orders per table, 60 per internet connection
    // (guests on the restaurant WiFi share one address)
    if (!this.tableNames()[order.table]) return { error: 'no_table', status: 400 };
    const sold = this.soldoutIn(order.lines);
    if (sold.length) return { error: 'soldout', items: sold, status: 409 };
    const since = now - 10 * 60 * 1000;
    if (this.count('t:' + order.table, since) >= 5 || this.count('ip:' + ip, since) >= 60) return { error: 'too_many', status: 429 };
    this.sql.exec('INSERT INTO limits (k, at) VALUES (?, ?), (?, ?)', 't:' + order.table, now, 'ip:' + ip, now);
    const row = this.sql.exec(
      'INSERT INTO orders (created, tbl, lang, note, lines, total) VALUES (?, ?, ?, ?, ?, ?) RETURNING id',
      now, order.table, order.lang, order.note, JSON.stringify(order.lines), order.total
    ).one();
    return { id: row.id };
  }

  takeawayEnabled() {
    return this.sql.exec("SELECT v FROM settings WHERE k = 'takeaway'").one().v === '1';
  }

  setting(k) {
    return this.sql.exec('SELECT v FROM settings WHERE k = ?', k).one().v;
  }

  // Grok searches and pictures used today ("YYYY-MM-DD:n"); take = count one more if under the limit
  grokUse(daily, take) {
    this.sql.exec("INSERT OR IGNORE INTO settings (k, v) VALUES ('grok_day', '')");
    const today = zagrebDay(), [day, n] = this.setting('grok_day').split(':');
    const used = day === today ? +n || 0 : 0;
    if (!take) return { used, daily };
    if (used >= daily) return { error: 'limit', used, daily, status: 429 };
    this.sql.exec("UPDATE settings SET v = ? WHERE k = 'grok_day'", today + ':' + (used + 1));
    return { used: used + 1, daily };
  }

  aiEnabled() {
    return this.setting('ai') === '1' && !!this.env.ANTHROPIC_API_KEY;
  }

  status(table) {
    const res = { takeaway: this.takeawayEnabled(), ai: this.aiEnabled(), soldout: this.soldout(), reservations: this.resEnabled(),
      review: this.setting('review') || '', club: this.clubOn(),
      club_gift: this.clubOn() ? (this.clubGifts().welcome || null) : null };
    if (table) res.table = this.tableNames()[table] || null;
    return res;
  }

  // For the admin page: switches plus today's AI usage
  adminStatus() {
    const [day, n] = (this.setting('ai_day') || ':0').split(':');
    return { ...this.status(), ai_switch: this.setting('ai') === '1', ai_key: !!this.env.ANTHROPIC_API_KEY,
      ai_today: day === new Date().toISOString().slice(0, 10) ? +n : 0, ai_limit: dailyLimit(this.env), res_hours: this.resMinutes() / 60,
      club_sms: smsConfigured(this.env), club_members: this.sql.exec('SELECT COUNT(*) AS n FROM club_members').one().n };
  }

  setSettings(s) {
    if (typeof s.takeaway === 'boolean') this.sql.exec("UPDATE settings SET v = ? WHERE k = 'takeaway'", s.takeaway ? '1' : '0');
    if (typeof s.ai === 'boolean') this.sql.exec("UPDATE settings SET v = ? WHERE k = 'ai'", s.ai ? '1' : '0');
    if (typeof s.res === 'boolean') this.sql.exec("UPDATE settings SET v = ? WHERE k = 'res'", s.res ? '1' : '0');
    if (typeof s.review === 'string') this.sql.exec("UPDATE settings SET v = ? WHERE k = 'review'", s.review);
    if (typeof s.res_hours === 'number' && s.res_hours >= 1 && s.res_hours <= 4) this.sql.exec("UPDATE settings SET v = ? WHERE k = 'res_hours'", String(s.res_hours));
    return this.adminStatus();
  }

  // Protects the AI budget: 30 questions per connection per 10 minutes and a daily maximum
  allowChat(ip) {
    const now = Date.now();
    this.cleanup(now);
    if (this.count('ai:' + ip, now - 10 * 60 * 1000) >= 30) return { error: 'too_many', status: 429 };
    const today = new Date().toISOString().slice(0, 10);
    const [day, n] = (this.setting('ai_day') || ':0').split(':');
    const used = day === today ? +n : 0;
    if (used >= dailyLimit(this.env)) return { error: 'daily_limit', status: 429 };
    this.sql.exec("UPDATE settings SET v = ? WHERE k = 'ai_day'", today + ':' + (used + 1));
    this.sql.exec('INSERT INTO limits (k, at) VALUES (?, ?)', 'ai:' + ip, now);
    return { ok: true };
  }

  // ---- Deveron klub ----
  clubOn() {
    return this.setting('club') === '1';
  }

  clubGifts() {
    try { return JSON.parse(this.setting('club_gifts') || '{}'); } catch { return {}; }
  }

  clubMember(id) {
    return id ? this.sql.exec('SELECT * FROM club_members WHERE id = ?', id).toArray()[0] : null;
  }

  queueSms(member, phone, kind, text) {
    this.sql.exec('INSERT INTO club_msgs (created, member, phone, kind, text) VALUES (?, ?, ?, ?, ?)', Date.now(), member, phone, kind, text);
  }

  // A new code for a member with the gift set in the admin page for that kind, and its SMS
  clubGift(m, kind) {
    const g = this.clubGifts()[kind] || {};
    const gift = smsLang(m.lang) === 'hr' ? g.hr : (g.en || g.hr);
    if (!gift) return null;
    let code;
    do { code = 'DK-' + randomCode(4); } while (this.sql.exec('SELECT code FROM club_codes WHERE code = ?', code).toArray()[0]);
    const now = Date.now(), expires = now + CODE_DAYS[kind] * DAY;
    this.sql.exec('INSERT INTO club_codes (code, member, kind, gift, created, expires) VALUES (?, ?, ?, ?, ?, ?)', code, m.id, kind, gift, now, expires);
    this.queueSms(m.id, m.phone, kind, codeSms(kind, m.lang, {
      name: m.name.split(/\s+/)[0], gift, code, until: shortDate(expires), invite: inviteLink(m.ref), token: m.token }));
    return code;
  }

  clubJoin(r, ip) {
    if (!this.clubOn()) return { error: 'paused', status: 403 };
    const now = Date.now();
    this.cleanup(now);
    if (this.count('cj:' + ip, now - 10 * 60 * 1000) >= 5 || this.count('cjp:' + r.phone, now - DAY) >= 2) return { error: 'too_many', status: 429 };
    this.sql.exec('INSERT INTO limits (k, at) VALUES (?, ?), (?, ?)', 'cj:' + ip, now, 'cjp:' + r.phone, now);
    // Already a member: no second welcome gift
    if (this.sql.exec('SELECT id FROM club_members WHERE phone = ?', r.phone).toArray()[0]) return { ok: true, already: true };
    let ref;
    do { ref = randomCode(6); } while (this.sql.exec('SELECT id FROM club_members WHERE ref = ?', ref).toArray()[0]);
    const by = r.ref ? this.sql.exec('SELECT id FROM club_members WHERE ref = ?', r.ref).toArray()[0] : null;
    const m = this.sql.exec(`INSERT INTO club_members (created, name, phone, bday, lang, token, ref, ref_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, now, r.name, r.phone, r.bday, r.lang, randomCode(10), ref, by ? by.id : null).one();
    this.clubGift(m, 'welcome');
    return { ok: true };
  }

  // Unsubscribe: the member, their codes and unsent messages are deleted
  clubOut(token) {
    const m = this.sql.exec('SELECT id FROM club_members WHERE token = ?', token).toArray()[0];
    if (m) this.clubDelete(m.id);
    return { ok: true };
  }

  clubDelete(id) {
    this.sql.exec("DELETE FROM club_msgs WHERE member = ? AND status IN ('queued', 'sending')", id);
    this.sql.exec('DELETE FROM club_codes WHERE member = ?', id);
    this.sql.exec('DELETE FROM club_members WHERE id = ?', id);
    return { ok: true };
  }

  clubCode(code) {
    const c = this.sql.exec(`SELECT c.*, m.name FROM club_codes c JOIN club_members m ON m.id = c.member WHERE c.code = ?`, code).toArray()[0];
    if (!c) return { found: false };
    return { found: true, code: c.code, kind: c.kind, gift: c.gift, name: c.name, expires: c.expires, used: c.used,
      valid: !c.used && c.expires >= Date.now() };
  }

  // The waiter redeems a code: counts as a visit; the first visit of an invited guest earns the inviter a gift
  clubUse(code) {
    const c = this.clubCode(code);
    if (!c.found) return { error: 'not_found', status: 404 };
    if (!c.valid) return { error: c.used ? 'used' : 'expired', status: 409 };
    const now = Date.now();
    const row = this.sql.exec('SELECT member FROM club_codes WHERE code = ?', code).one();
    this.sql.exec('UPDATE club_codes SET used = ? WHERE code = ?', now, code);
    this.sql.exec('UPDATE club_members SET last_visit = ?, visits = visits + 1 WHERE id = ?', now, row.member);
    const m = this.clubMember(row.member);
    if (c.kind === 'welcome' && m && m.ref_by && this.clubOn()) {
      const by = this.clubMember(m.ref_by);
      if (by) this.clubGift(by, 'friend');
    }
    return { ok: true, ...this.clubCode(code) };
  }

  clubVisit(phone) {
    if (phone) this.sql.exec('UPDATE club_members SET last_visit = ?, visits = visits + 1 WHERE phone = ?', Date.now(), phone);
  }

  // Once a day: birthday gifts a week ahead, and a gift for members who have not come for 30 days
  clubDaily() {
    if (!this.clubOn()) return;
    const now = Date.now();
    const target = addDays(zagrebDay(), 7).slice(5);
    const bdays = this.sql.exec(`SELECT * FROM club_members m WHERE bday = ? AND NOT EXISTS
      (SELECT 1 FROM club_codes c WHERE c.member = m.id AND c.kind = 'birthday' AND c.created > ?)`, target, now - 300 * DAY).toArray();
    for (const m of bdays) this.clubGift(m, 'birthday');
    const away = this.sql.exec(`SELECT * FROM club_members m WHERE COALESCE(last_visit, created) < ?
      AND NOT EXISTS (SELECT 1 FROM club_codes c WHERE c.member = m.id AND c.kind = 'back' AND c.created > ?)
      AND NOT EXISTS (SELECT 1 FROM club_codes c WHERE c.member = m.id AND c.used IS NULL AND c.expires > ?)
      ORDER BY id LIMIT 50`, now - BACK_AFTER, now - BACK_REPEAT, now).toArray();
    for (const m of away) this.clubGift(m, 'back');
  }

  // Monday morning: last week in one SMS to the owner
  clubMonday() {
    const owner = this.setting('club_owner');
    if (!owner) return;
    const now = Date.now(), from = now - 7 * DAY, today = zagrebDay();
    const n = (q, ...a) => this.sql.exec(q, ...a).one().n;
    const next = Array.from({ length: 7 }, (_, i) => addDays(today, i).slice(5));
    const text = [
      `Deveron · tjedan ${shortDate(from)}–${shortDate(now - DAY)}`,
      `Narudžbe za stolom: ${n('SELECT COUNT(*) AS n FROM orders WHERE created >= ?', from)}`,
      `Za van: ${n("SELECT COUNT(*) AS n FROM takeaway WHERE created >= ? AND status = 'done'", from)}`,
      `Rezervacije: ${n("SELECT COUNT(*) AS n FROM reservations WHERE day >= ? AND day < ? AND status IN ('confirmed', 'arrived')", addDays(today, -7), today)}`,
      `Klub: ${n('SELECT COUNT(*) AS n FROM club_members WHERE created >= ?', from)} novih (ukupno ${n('SELECT COUNT(*) AS n FROM club_members')}), iskorišteno kodova ${n('SELECT COUNT(*) AS n FROM club_codes WHERE used >= ?', from)}`,
      `Rođendani idući tjedan: ${n(`SELECT COUNT(*) AS n FROM club_members WHERE bday IN (${next.map(() => '?').join(',')})`, ...next)}`,
      `HACCP odstupanja: ${n("SELECT COUNT(*) AS n FROM haccp_log WHERE created >= ? AND ok = 0", from)}`,
    ].join('\n');
    this.queueSms(null, owner, 'summary', text);
  }

  // Every 15 minutes (cron): the daily and Monday jobs when due, then send what is waiting
  async tick() {
    const z = zagrebNow(), today = zagrebDay();
    this.cleanup(Date.now());
    if (z.min >= 10 * 60 && this.setting('club_daily') !== today) {
      this.sql.exec("UPDATE settings SET v = ? WHERE k = 'club_daily'", today);
      this.clubDaily();
    }
    if (new Date(today + 'T12:00:00Z').getUTCDay() === 1 && z.min >= 9 * 60 && this.setting('club_monday') !== today) {
      this.sql.exec("UPDATE settings SET v = ? WHERE k = 'club_monday'", today);
      this.clubMonday();
    }
    const club = await this.clubFlush();
    return { club, news: await this.newsFlush() };
  }

  // Sends waiting messages through the SMS gateway (daytime only unless forced); each is tried three times
  async clubFlush(force = false) {
    if (!smsConfigured(this.env)) return { sent: 0, reason: 'no_sms' };
    const z = zagrebNow();
    if (!force && (z.min < SMS_FROM || z.min > SMS_UNTIL)) return { sent: 0, reason: 'night' };
    const now = Date.now();
    this.sql.exec("UPDATE club_msgs SET status = 'queued' WHERE status = 'sending' AND tried < ?", now - 10 * 60 * 1000);
    const rows = this.sql.exec(`SELECT * FROM club_msgs WHERE status = 'queued' ${this.clubOn() ? '' : "AND kind IN ('summary', 'test')"}
      ORDER BY id LIMIT ?`, SMS_BATCH).toArray();
    // Claimed before sending, so a second run at the same time does not send them twice
    for (const r of rows) this.sql.exec("UPDATE club_msgs SET status = 'sending', tried = ? WHERE id = ?", now, r.id);
    let sent = 0;
    for (const r of rows) {
      try {
        await sendSms(this.env, r.phone, r.text);
        this.sql.exec("UPDATE club_msgs SET status = 'sent', sent = ?, error = NULL WHERE id = ?", Date.now(), r.id);
        sent++;
      } catch (e) {
        const tries = r.tries + 1;
        this.sql.exec('UPDATE club_msgs SET status = ?, tries = ?, error = ? WHERE id = ?',
          tries >= 3 ? 'failed' : 'queued', tries, String(e?.message || e).slice(0, 300), r.id);
      }
    }
    return { sent, of: rows.length };
  }

  // An offer for all members, in Croatian or English depending on the member, each with their unsubscribe link
  clubCampaign(texts) {
    if (!this.clubOn()) return { error: 'club_off', status: 409 };
    const members = this.sql.exec('SELECT * FROM club_members').toArray();
    for (const m of members) {
      const text = smsLang(m.lang) === 'hr' ? texts.hr : (texts.en || texts.hr);
      this.queueSms(m.id, m.phone, 'offer', text + '\n' + offerFooter(m.lang, m.token));
    }
    return { queued: members.length };
  }

  async clubTest() {
    const owner = this.setting('club_owner');
    if (!owner) return { error: 'no_owner', status: 400 };
    if (!smsConfigured(this.env)) return { error: 'no_sms', status: 400 };
    this.queueSms(null, owner, 'test', 'Deveron: probna poruka iz sustava. SMS radi.');
    const id = this.sql.exec('SELECT MAX(id) AS id FROM club_msgs').one().id;
    await this.clubFlush(true);
    return this.sql.exec('SELECT status AS state, error FROM club_msgs WHERE id = ?', id).one();
  }

  adminClub() {
    const now = Date.now(), n = (q, ...a) => this.sql.exec(q, ...a).one().n;
    const members = this.sql.exec(`SELECT m.id, m.created, m.name, m.phone, m.bday, m.lang, m.last_visit, m.visits, b.name AS ref_name
      FROM club_members m LEFT JOIN club_members b ON b.id = m.ref_by ORDER BY m.id DESC`).toArray();
    const msgs = this.sql.exec('SELECT id, created, phone, kind, text, status, error, sent FROM club_msgs ORDER BY id DESC LIMIT 80').toArray();
    return {
      on: this.clubOn(), gifts: this.clubGifts(), owner: this.setting('club_owner'), sms: smsConfigured(this.env),
      stats: {
        members: members.length, new7: n('SELECT COUNT(*) AS n FROM club_members WHERE created >= ?', now - 7 * DAY),
        used30: n('SELECT COUNT(*) AS n FROM club_codes WHERE used >= ?', now - 30 * DAY),
        open: n('SELECT COUNT(*) AS n FROM club_codes WHERE used IS NULL AND expires >= ?', now),
        queued: n("SELECT COUNT(*) AS n FROM club_msgs WHERE status IN ('queued', 'sending')"),
        failed7: n("SELECT COUNT(*) AS n FROM club_msgs WHERE status = 'failed' AND created >= ?", now - 7 * DAY),
      },
      members, msgs,
    };
  }

  setClub(s) {
    if (s.gifts) this.sql.exec("UPDATE settings SET v = ? WHERE k = 'club_gifts'", JSON.stringify(s.gifts));
    if (typeof s.owner === 'string') this.sql.exec("UPDATE settings SET v = ? WHERE k = 'club_owner'", s.owner);
    if (typeof s.on === 'boolean') {
      if (s.on && !(this.clubGifts().welcome || {}).hr) return { error: 'gift_needed', status: 400 };
      this.sql.exec("UPDATE settings SET v = ? WHERE k = 'club'", s.on ? '1' : '0');
      if (!s.on) this.sql.exec(`UPDATE club_msgs SET status = 'failed', error = 'Klub isključen – nije poslano'
        WHERE status IN ('queued', 'sending') AND kind NOT IN ('summary', 'test')`);
    }
    return this.adminClub();
  }

  // ---- staff schedule (bar and terrace) ----
  // Everything for one week (Monday..Sunday): people, shifts, assignments, days off and hours per person
  week(monday) {
    const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
    const staff = this.sql.exec('SELECT * FROM staff ORDER BY active DESC, sort, name').toArray();
    const shifts = this.sql.exec('SELECT * FROM shifts ORDER BY sort, start').toArray();
    const roster = this.sql.exec('SELECT * FROM roster WHERE day >= ? AND day <= ? ORDER BY day, shift, area, id', days[0], days[6]).toArray();
    // The days just before and after the week, for the rest checks around a day off (not counted in hours)
    const from = addDays(days[0], -2), to = addDays(days[6], 2);
    const edges = this.sql.exec('SELECT * FROM roster WHERE (day >= ? AND day < ?) OR (day > ? AND day <= ?) ORDER BY day',
      from, days[0], days[6], to).toArray();
    const leave = this.sql.exec('SELECT * FROM leave WHERE day_to >= ? AND day_from <= ? ORDER BY day_from', from, to).toArray();
    const byShift = Object.fromEntries(shifts.map(x => [x.id, x]));
    const hours = {};
    for (const r of roster) {
      const sh = byShift[r.shift];
      if (sh) hours[r.staff] = (hours[r.staff] || 0) + shiftHours(r.start || sh.start, r.end || sh.end);
    }
    return { monday, days, staff, shifts, roster, edges, leave, hours };
  }

  assign(a) {
    if (!this.sql.exec('SELECT id FROM staff WHERE id = ? AND active = 1', a.staff).toArray()[0]) return { error: 'no_staff', status: 400 };
    if (!this.sql.exec('SELECT id FROM shifts WHERE id = ?', a.shift).toArray()[0]) return { error: 'no_shift', status: 400 };
    this.sql.exec('INSERT OR IGNORE INTO roster (day, shift, area, staff) VALUES (?, ?, ?, ?)', a.day, a.shift, a.area, a.staff);
    return this.week(periodStart('weekly', a.day));
  }

  // Actual times when someone came early or stayed longer, and a note
  updateAssignment(id, u) {
    const r = this.sql.exec('SELECT day FROM roster WHERE id = ?', id).toArray()[0];
    if (!r) return { error: 'not_found', status: 404 };
    this.sql.exec('UPDATE roster SET start = ?, end = ?, note = ? WHERE id = ?', u.start || null, u.end || null, u.note || null, id);
    return this.week(periodStart('weekly', r.day));
  }

  unassign(id) {
    const r = this.sql.exec('SELECT day FROM roster WHERE id = ?', id).toArray()[0];
    if (!r) return { error: 'not_found', status: 404 };
    this.sql.exec('DELETE FROM roster WHERE id = ?', id);
    return this.week(periodStart('weekly', r.day));
  }

  // Last week's shifts into this week (standard times), skipping people who are off or no longer working
  copyWeek(monday) {
    let added = 0, skipped = 0;
    const prev = this.sql.exec(`SELECT r.* FROM roster r JOIN staff s ON s.id = r.staff WHERE s.active = 1 AND r.day >= ? AND r.day <= ?`,
      addDays(monday, -7), addDays(monday, -1)).toArray();
    for (const r of prev) {
      const day = addDays(r.day, 7);
      if (this.sql.exec('SELECT id FROM leave WHERE staff = ? AND day_from <= ? AND day_to >= ?', r.staff, day, day).toArray()[0]) { skipped++; continue; }
      const before = this.sql.exec('SELECT COUNT(*) AS n FROM roster WHERE day = ?', day).one().n;
      this.sql.exec('INSERT OR IGNORE INTO roster (day, shift, area, staff) VALUES (?, ?, ?, ?)', day, r.shift, r.area, r.staff);
      if (this.sql.exec('SELECT COUNT(*) AS n FROM roster WHERE day = ?', day).one().n > before) added++;
    }
    return { ...this.week(monday), copied: added, skipped };
  }

  saveStaff(list) {
    const keep = list.filter(x => x.id).map(x => x.id);
    // People are never deleted (old weeks keep their names); leaving the list makes them inactive
    for (const x of this.sql.exec('SELECT id FROM staff').toArray())
      if (!keep.includes(x.id)) this.sql.exec('UPDATE staff SET active = 0 WHERE id = ?', x.id);
    list.forEach((x, i) => {
      if (x.id && this.sql.exec('SELECT id FROM staff WHERE id = ?', x.id).toArray()[0])
        this.sql.exec('UPDATE staff SET name = ?, area = ?, active = ?, sort = ? WHERE id = ?', x.name, x.area, x.active ? 1 : 0, i, x.id);
      else this.sql.exec('INSERT INTO staff (name, area, active, sort) VALUES (?, ?, ?, ?)', x.name, x.area, x.active ? 1 : 0, i);
    });
    return { ok: true };
  }

  saveShifts(list) {
    const keep = list.filter(x => x.id).map(x => x.id);
    for (const x of this.sql.exec('SELECT id FROM shifts').toArray())
      if (!keep.includes(x.id) && !this.sql.exec('SELECT id FROM roster WHERE shift = ? LIMIT 1', x.id).toArray()[0])
        this.sql.exec('DELETE FROM shifts WHERE id = ?', x.id);
    list.forEach((x, i) => {
      if (x.id && this.sql.exec('SELECT id FROM shifts WHERE id = ?', x.id).toArray()[0])
        this.sql.exec('UPDATE shifts SET name = ?, start = ?, end = ?, required = ?, sort = ? WHERE id = ?', x.name, x.start, x.end, x.required ? 1 : 0, i, x.id);
      else this.sql.exec('INSERT INTO shifts (name, start, end, required, sort) VALUES (?, ?, ?, ?, ?)', x.name, x.start, x.end, x.required ? 1 : 0, i);
    });
    return { ok: true };
  }

  addLeave(l) {
    if (!this.sql.exec('SELECT id FROM staff WHERE id = ?', l.staff).toArray()[0]) return { error: 'no_staff', status: 400 };
    this.sql.exec('INSERT INTO leave (staff, day_from, day_to, kind) VALUES (?, ?, ?, ?)', l.staff, l.from, l.to, l.kind);
    return this.week(periodStart('weekly', l.from));
  }

  deleteLeave(id, monday) {
    this.sql.exec('DELETE FROM leave WHERE id = ?', id);
    return this.week(monday);
  }

  // ---- e-mail newsletter ----
  newsJoin(r, ip) {
    const now = Date.now();
    this.cleanup(now);
    if (this.count('nj:' + ip, now - 10 * 60 * 1000) >= 10) return { error: 'too_many', status: 429 };
    this.sql.exec('INSERT INTO limits (k, at) VALUES (?, ?)', 'nj:' + ip, now);
    const old = this.sql.exec('SELECT id FROM news_subs WHERE email = ?', r.email).toArray()[0];
    if (old) {
      this.sql.exec('UPDATE news_subs SET name = COALESCE(NULLIF(?, \'\'), name), lang = COALESCE(NULLIF(?, \'\'), lang) WHERE id = ?', r.name, r.lang, old.id);
      return { ok: true, already: true };
    }
    this.sql.exec('INSERT INTO news_subs (created, email, name, lang, source, token) VALUES (?, ?, ?, ?, ?, ?)',
      now, r.email, r.name, r.lang, r.source, randomCode(10));
    return { ok: true };
  }

  // Unsubscribe link in every e-mail: the address and its unsent e-mails are deleted
  newsOut(token) {
    const sub = this.sql.exec('SELECT id FROM news_subs WHERE token = ?', token).toArray()[0];
    if (sub) this.newsDelete(sub.id);
    return { ok: true };
  }

  newsDelete(id) {
    this.sql.exec("DELETE FROM news_queue WHERE sub = ? AND status IN ('queued', 'sending')", id);
    this.sql.exec('DELETE FROM news_subs WHERE id = ?', id);
    return { ok: true };
  }

  newsQueue(sub, email, lang, token, subject, body, kind) {
    this.sql.exec('INSERT INTO news_queue (created, sub, email, subject, html, text, token, kind) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      Date.now(), sub, email, subject, newsHtml(lang, subject, body, token), newsText(lang, subject, body, token), token, kind);
  }

  // A newsletter to every subscriber, Croatian or English depending on the subscriber
  newsCampaign(c) {
    const subs = this.sql.exec('SELECT * FROM news_subs').toArray();
    for (const x of subs) {
      const v = newsLang(x.lang) === 'hr' || !c.en.subject ? c.hr : c.en;
      this.newsQueue(x.id, x.email, newsLang(x.lang) === 'hr' || !c.en.subject ? 'HR' : 'EN', x.token, v.subject, v.body, 'news');
    }
    return { queued: subs.length };
  }

  // Preview to the owner's address, sent straight away
  async newsTest(c) {
    const owner = this.setting('news_owner');
    if (!owner) return { error: 'no_owner', status: 400 };
    if (!newsConfigured(this.env)) return { error: 'no_email', status: 400 };
    this.newsQueue(null, owner, 'HR', 'TEST', '[PROBA] ' + c.hr.subject, c.hr.body, 'test');
    const id = this.sql.exec('SELECT MAX(id) AS id FROM news_queue').one().id;
    await this.newsFlush(true);
    return this.sql.exec('SELECT status AS state, error FROM news_queue WHERE id = ?', id).one();
  }

  // Sends waiting e-mails within the daily limit of the free Brevo plan; each is tried three times
  async newsFlush(force = false) {
    if (!newsConfigured(this.env)) return { sent: 0, reason: 'no_email' };
    const z = zagrebNow(), today = zagrebDay();
    if (!force && (z.min < 8 * 60 || z.min > 21 * 60)) return { sent: 0, reason: 'night' };
    const [d, n] = (this.setting('news_day') || ':0').split(':');
    let used = d === today ? +n : 0;
    const room = Math.min(50, newsDaily(this.env) - used);
    if (room <= 0) return { sent: 0, reason: 'daily_limit' };
    const now = Date.now();
    this.sql.exec("UPDATE news_queue SET status = 'queued' WHERE status = 'sending' AND tried < ?", now - 10 * 60 * 1000);
    const rows = this.sql.exec(`SELECT * FROM news_queue WHERE status = 'queued' ORDER BY kind = 'test' DESC, id LIMIT ?`, room).toArray();
    for (const r of rows) this.sql.exec("UPDATE news_queue SET status = 'sending', tried = ? WHERE id = ?", now, r.id);
    let sent = 0;
    for (const r of rows) {
      try {
        await sendEmail(this.env, r.email, r.subject, r.html, r.text, r.token);
        this.sql.exec("UPDATE news_queue SET status = 'sent', sent = ?, error = NULL WHERE id = ?", Date.now(), r.id);
        sent++;
      } catch (e) {
        const tries = r.tries + 1;
        this.sql.exec('UPDATE news_queue SET status = ?, tries = ?, error = ? WHERE id = ?',
          tries >= 3 ? 'failed' : 'queued', tries, String(e?.message || e).slice(0, 300), r.id);
      }
    }
    this.sql.exec("UPDATE settings SET v = ? WHERE k = 'news_day'", today + ':' + (used + rows.length));
    return { sent, of: rows.length };
  }

  adminNews() {
    const now = Date.now(), n = (q, ...a) => this.sql.exec(q, ...a).one().n;
    const [d, c] = (this.setting('news_day') || ':0').split(':');
    return {
      configured: newsConfigured(this.env), owner: this.setting('news_owner'), daily: newsDaily(this.env),
      today: d === zagrebDay() ? +c : 0,
      stats: {
        subs: n('SELECT COUNT(*) AS n FROM news_subs'), new30: n('SELECT COUNT(*) AS n FROM news_subs WHERE created >= ?', now - 30 * DAY),
        queued: n("SELECT COUNT(*) AS n FROM news_queue WHERE status IN ('queued', 'sending')"),
        failed: n("SELECT COUNT(*) AS n FROM news_queue WHERE status = 'failed' AND created >= ?", now - 30 * DAY),
      },
      subs: this.sql.exec('SELECT id, created, email, name, lang, source FROM news_subs ORDER BY id DESC').toArray(),
      sends: this.sql.exec(`SELECT subject, kind, MIN(created) AS created, COUNT(*) AS total, SUM(status = 'sent') AS sent,
        SUM(status IN ('queued', 'sending')) AS waiting, SUM(status = 'failed') AS failed, MAX(error) AS error
        FROM news_queue GROUP BY subject, kind ORDER BY created DESC LIMIT 20`).toArray(),
    };
  }

  setNewsOwner(email) {
    this.sql.exec("UPDATE settings SET v = ? WHERE k = 'news_owner'", email);
    return this.adminNews();
  }

  card(code) {
    return code ? this.sql.exec('SELECT * FROM cards WHERE code = ?', code).toArray()[0] || null : null;
  }

  loyalty(code) {
    const c = this.card(code);
    if (!c) return { valid: false };
    return { valid: true, code: c.code, spent: c.spent, discount: discountFor(c.spent, this.env), next: nextTier(c.spent, this.env) };
  }

  addTakeaway(o, ip) {
    if (!this.takeawayEnabled()) return { error: 'paused', status: 403 };
    const sold = this.soldoutIn(o.lines);
    if (sold.length) return { error: 'soldout', items: sold, status: 409 };
    const now = Date.now();
    this.cleanup(now);
    // Max 3 takeaway orders per phone per hour and 20 per connection per 10 minutes
    if (this.count('p:' + o.phone, now - HOUR) >= 3 || this.count('tip:' + ip, now - 10 * 60 * 1000) >= 20) return { error: 'too_many', status: 429 };
    this.sql.exec('INSERT INTO limits (k, at) VALUES (?, ?), (?, ?)', 'p:' + o.phone, now, 'tip:' + ip, now);

    let card = null;
    if (o.loyalty) {
      card = this.card(o.card);
      if (!card) {
        let code;
        do { code = newCardCode(); } while (this.card(code));
        this.sql.exec('INSERT INTO cards (code, created) VALUES (?, ?)', code, now);
        card = this.card(code);
      }
    }
    const discount = card ? discountFor(card.spent, this.env) : 0;
    const token = crypto.randomUUID();
    const row = this.sql.exec(
      `INSERT INTO takeaway (created, token, name, phone, pickup, lang, note, lines, total, discount, card)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      now, token, o.name, o.phone, o.pickup, o.lang, o.note, JSON.stringify(o.lines), o.total, discount, card ? card.code : null
    ).one();
    return { id: row.id, token, discount, card: card ? card.code : null };
  }

  // ---- kitchen screen ----
  kitchen() {
    const now = Date.now(), since = now - 12 * HOUR, shown = now - 15 * 60 * 1000;
    const pick = "(k_state IN ('', 'prep') OR (k_state = 'ready' AND k_ready >= ?))";
    const table = this.sql.exec(`SELECT id, created, tbl, note, lines, k_state, k_prep, k_ready FROM orders
      WHERE created >= ? AND ${pick} ORDER BY created`, since, shown).toArray()
      .map(o => ({ ...o, type: 'table', lines: JSON.parse(o.lines) }));
    const tk = this.sql.exec(`SELECT id, created, name, pickup, ready_at, note, lines, k_state, k_prep, k_ready FROM takeaway
      WHERE status IN ('accepted', 'done') AND created >= ? AND ${pick} ORDER BY created`, since, shown).toArray()
      .map(o => ({ ...o, type: 'tk', lines: JSON.parse(o.lines) }));
    return { tickets: table.concat(tk), names: this.tableNames(), now };
  }

  setKitchen(type, id, action) {
    const t = type === 'tk' ? 'takeaway' : 'orders', now = Date.now();
    if (action === 'prep') this.sql.exec(`UPDATE ${t} SET k_state = 'prep', k_prep = COALESCE(k_prep, ?) WHERE id = ?`, now, id);
    else if (action === 'ready') this.sql.exec(`UPDATE ${t} SET k_state = 'ready', k_ready = ?, k_served = NULL WHERE id = ?`, now, id);
    else if (action === 'undo') this.sql.exec(`UPDATE ${t} SET k_state = 'prep', k_ready = NULL WHERE id = ?`, id);
    else if (action === 'served') this.sql.exec(`UPDATE ${t} SET k_served = ? WHERE id = ?`, now, id);
    return { ok: true };
  }

  // Food ready in the kitchen and not yet taken out, for the waiter tablet
  readyFood() {
    const since = Date.now() - 12 * HOUR;
    const t = this.sql.exec(`SELECT id, tbl, k_ready FROM orders WHERE k_state = 'ready' AND k_served IS NULL AND created >= ?`, since).toArray()
      .map(o => ({ type: 'table', id: o.id, tbl: o.tbl, k_ready: o.k_ready }));
    const k = this.sql.exec(`SELECT id, name, k_ready FROM takeaway WHERE k_state = 'ready' AND k_served IS NULL AND status != 'done' AND created >= ?`, since).toArray()
      .map(o => ({ type: 'tk', id: o.id, name: o.name, k_ready: o.k_ready }));
    return t.concat(k).sort((a, b) => a.k_ready - b.k_ready);
  }

  takeawayStatus(id, token) {
    const t = this.sql.exec('SELECT status AS state, ready_at, discount, k_state FROM takeaway WHERE id = ? AND token = ?', id, token).toArray()[0];
    return t || { error: 'not_found', status: 404 };
  }

  // Open orders for the waiter tablet (older than a day are left out)
  list() {
    const now = Date.now();
    this.cleanup(now);
    const orders = this.sql.exec('SELECT * FROM orders WHERE done = 0 AND created >= ? ORDER BY created', now - DAY).toArray()
      .map(o => ({ ...o, lines: JSON.parse(o.lines) }));
    const takeaway = this.sql.exec(`SELECT id, created, name, phone, pickup, lang, note, lines, total, discount, card, status, ready_at
      FROM takeaway WHERE status IN ('new', 'accepted') AND created >= ? ORDER BY created`, now - DAY).toArray()
      .map(o => ({ ...o, lines: JSON.parse(o.lines), to_pay: toPay(o.total, o.discount) }));
    const calls = this.sql.exec('SELECT * FROM calls WHERE done = 0 AND created >= ? ORDER BY created', now - 2 * HOUR).toArray();
    const today = zagrebDay();
    const res = this.sql.exec(`SELECT * FROM reservations WHERE day >= ? AND (status = 'new' OR (day = ? AND status IN ('confirmed', 'arrived')))
      ORDER BY day, time`, today, today).toArray().map(r => this.resRow(r));
    return { orders, takeaway, calls, soldout: this.soldout(), tables: this.tables(), reservations: res, today, ready: this.readyFood() };
  }

  done(id) {
    this.sql.exec('UPDATE orders SET done = 1, done_at = ? WHERE id = ?', Date.now(), id);
    return { ok: true };
  }

  setTakeaway(id, action, minutes) {
    const t = this.sql.exec('SELECT * FROM takeaway WHERE id = ?', id).toArray()[0];
    if (!t) return { error: 'not_found', status: 404 };
    const now = Date.now();
    if (action === 'accept') {
      this.sql.exec("UPDATE takeaway SET status = 'accepted', ready_at = ? WHERE id = ?", now + minutes * 60 * 1000, id);
    } else if (action === 'reject') {
      this.sql.exec("UPDATE takeaway SET status = 'rejected', closed = ? WHERE id = ?", now, id);
    } else if (action === 'done' && t.status !== 'done') {
      this.sql.exec("UPDATE takeaway SET status = 'done', closed = ? WHERE id = ?", now, id);
      this.clubVisit(t.phone);
      if (t.card) {
        const paid = Math.round(euros(t.total) * (100 - t.discount)) / 100;
        this.sql.exec('UPDATE cards SET spent = spent + ?, orders = orders + 1, last_used = ? WHERE code = ?', paid, now, t.card);
      }
    }
    return { ok: true };
  }

  // Everything in a period, for the admin pages
  history(from, to) {
    this.cleanup(Date.now());
    const table = this.sql.exec('SELECT * FROM orders WHERE created >= ? AND created < ? ORDER BY created DESC', from, to).toArray()
      .map(o => ({ ...o, lines: JSON.parse(o.lines) }));
    const takeaway = this.sql.exec(`SELECT id, created, name, phone, pickup, lang, note, lines, total, discount, card, status, ready_at, closed
      FROM takeaway WHERE created >= ? AND created < ? ORDER BY created DESC`, from, to).toArray()
      .map(o => ({ ...o, lines: JSON.parse(o.lines), to_pay: toPay(o.total, o.discount) }));
    return { table, takeaway, names: this.tableNames() };
  }

  cards() {
    return this.sql.exec('SELECT * FROM cards ORDER BY spent DESC').toArray()
      .map(c => ({ ...c, discount: discountFor(c.spent, this.env) }));
  }

  deleteCard(code) {
    this.sql.exec('DELETE FROM cards WHERE code = ?', code);
    return { ok: true };
  }
}

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } });

function cors(request, env) {
  const origin = request.headers.get('Origin');
  const extra = (env.EXTRA_ORIGINS || '').split(',').filter(Boolean);   // local testing only
  return SITE_ORIGINS.includes(origin) || extra.includes(origin)
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type', 'Vary': 'Origin' }
    : {};
}

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function validLines(lines) {
  if (!Array.isArray(lines) || !lines.length || lines.length > 40) return null;
  const out = [];
  for (const l of lines) {
    const qty = parseInt(l?.qty, 10);
    const name = str(l?.name, 160);
    if (!name || !(qty >= 1 && qty <= 30)) return null;
    out.push({ qty, name, price: str(l?.price, 20) });
  }
  return out;
}

// Accept only a small, well-formed order
const tableId = v => { const n = parseInt(v, 10); return n >= 1 && n <= 999 ? n : 0; };

// Floor plan from the admin page
function validTables(body) {
  const list = Array.isArray(body?.tables) ? body.tables : null;
  if (!list || list.length > 300) return null;
  const ids = new Set(), out = [];
  for (const t of list) {
    const id = tableId(t?.id), name = str(t?.name, 20), area = AREAS.includes(t?.area) ? t.area : '';
    const x = Number(t?.x), y = Number(t?.y), seats = parseInt(t?.seats, 10);
    if (!id || ids.has(id) || !name || !area || !(x >= 0 && x <= 100) || !(y >= 0 && y <= 100) || !(seats >= 1 && seats <= 30)) return null;
    ids.add(id);
    out.push({ id, name, area, x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, seats });
  }
  return out;
}

function validOrder(body) {
  const table = tableId(body?.table);
  if (!table) return null;
  const lines = validLines(body.lines);
  if (!lines) return null;
  return { table, lines, note: str(body.note, 300), lang: str(body.lang, 4), total: str(body.total, 20) };
}

function validDayTime(day, time, online) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !/^\d{2}:\d{2}$/.test(time)) return false;
  const today = zagrebDay(), min = +time.slice(0, 2) * 60 + +time.slice(3);
  if (!online) return day >= addDays(today, -1) && day <= addDays(today, 366) && min >= 0 && min < 24 * 60;
  if (day < today || day > addDays(today, RES_DAYS) || isClosedDay(day)) return false;
  if (!isSitting(day, time) && (min < RES_FROM || min > resUntil(day) || (min - RES_FROM) % RES_STEP)) return false;
  return day > today || min >= zagrebNow().min + 60;
}

// New Year's dinner: fish + meat menus must add up to the guests. Required online, optional by phone.
function nyeMenus(body, day, time, guests, required) {
  if (!isSitting(day, time)) return { menus: null };
  const fish = parseInt(body?.fish, 10), meat = parseInt(body?.meat, 10);
  if (fish >= 0 && meat >= 0 && fish + meat === guests) return { menus: JSON.stringify({ fish, meat }) };
  return required ? null : { menus: null };
}

function validReservation(body) {
  const day = str(body?.day, 10), time = str(body?.time, 5), guests = parseInt(body?.guests, 10);
  const name = str(body?.name, 60), phone = normPhone(body?.phone);
  if (!validDayTime(day, time, true) || !(guests >= 1 && guests <= RES_MAX_GUESTS) || !name || !phone) return null;
  const area = AREAS.includes(body.area) ? body.area : '';
  const m = nyeMenus(body, day, time, guests, true);
  if (!m) return null;
  return { day, time, guests, area, name, phone, note: str(body.note, 300), lang: str(body.lang, 4), menus: m.menus };
}

function validPhoneReservation(body) {
  const day = str(body?.day, 10), time = str(body?.time, 5), guests = parseInt(body?.guests, 10);
  const name = str(body?.name, 60);
  if (!validDayTime(day, time, false) || !(guests >= 1 && guests <= 200) || !name) return null;
  const tables = Array.isArray(body.tables) ? body.tables.map(tableId).filter(Boolean).slice(0, 20) : [];
  return { day, time, guests, name, phone: normPhone(body.phone) || str(body.phone, 30), note: str(body.note, 300), tables,
    menus: nyeMenus(body, day, time, guests, false).menus };
}

function validCall(body) {
  const table = tableId(body?.table);
  if (!table || !['waiter', 'bill'].includes(body.kind)) return null;
  const pay = body.kind === 'bill' && ['cash', 'card'].includes(body.pay) ? body.pay : null;
  return { table, kind: body.kind, pay };
}

function validTakeaway(body) {
  const lines = validLines(body?.lines);
  const name = str(body?.name, 60);
  const phone = normPhone(body?.phone);
  const pickup = str(body?.pickup, 5);
  if (!lines || !name || !phone) return null;
  if (pickup !== 'asap') {
    const m = pickup.match(/^(\d{2}):(\d{2})$/);
    if (!m) return null;
    const min = +m[1] * 60 + +m[2];
    if (min < TAKEAWAY_FROM || min > TAKEAWAY_UNTIL) return null;
  }
  return { lines, name, phone, pickup, note: str(body.note, 300), lang: str(body.lang, 4),
    total: str(body.total, 20), loyalty: body.loyalty === true, card: normCard(body.card) };
}

// null = PIN matches; otherwise the error to return
function pinError(request, env) {
  const expected = String(env.WAITER_PIN || '').trim();
  if (!expected) return 'no_pin';
  return (request.headers.get('X-Waiter-Pin') || '').trim() === expected ? null : 'pin';
}
// Kitchen screen: its own PIN if set, otherwise the waiters' PIN
function kitchenError(request, env) {
  const pin = String(env.KITCHEN_PIN || env.WAITER_PIN || '').trim();
  if (!pin) return 'no_pin';
  return (request.headers.get('X-Kitchen-Pin') || '').trim() === pin ? null : 'pin';
}
// Kitchen gets food only: dishes, specials, desserts and breakfast food (drinks stay at the bar)
const KITCHEN_TABS = ['Jelovnik', 'Specijaliteti', 'Deserti'];
function isFood(name, items) {
  const it = items.find(i => name === i.name || name.startsWith(i.name + ' ('));
  if (!it) return true;   // unknown: better to show it
  return KITCHEN_TABS.includes(it.tab) || (it.tab === 'Doručak' && !/pić|smoothie|frappe/i.test(it.cat));
}

// HACCP records belong to the kitchen: same PIN as the kitchen screen (KITCHEN_PIN, otherwise the waiters')
function haccpError(request, env) {
  const pin = String(env.KITCHEN_PIN || env.WAITER_PIN || '').trim();
  if (!pin) return 'no_pin';
  return (request.headers.get('X-Haccp-Pin') || '').trim() === pin ? null : 'pin';
}

const temp = v => { const n = Number(String(v ?? '').replace(',', '.')); return String(v ?? '').trim() !== '' && n >= -50 && n <= 120 ? Math.round(n * 10) / 10 : null; };
const isDay = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '');

function validHaccp(kind, body) {
  const who = str(body?.who, 40);
  if (!who) return null;
  if (kind === 'temp') {
    const value = temp(body.value), point = parseInt(body.point, 10);
    return value === null || !point ? null : { point, value, who, action: str(body.action, 300) };
  }
  if (kind === 'task') {
    const point = parseInt(body.point, 10);
    return point ? { point, who, note: str(body.note, 300) } : null;
  }
  const supplier = str(body.supplier, 80), product = str(body.product, 120), expiry = str(body.expiry, 10);
  if (!supplier || !product || (expiry && !isDay(expiry))) return null;
  const t = str(String(body.temp ?? ''), 10) ? temp(body.temp) : null;
  if (str(String(body.temp ?? ''), 10) && t === null) return null;
  return { supplier, product, temp: t, lot: str(body.lot, 60), expiry, pack_ok: body.pack_ok === true,
    accepted: body.accepted === true, note: str(body.note, 300), who };
}

function validHaccpPoints(body) {
  const list = Array.isArray(body?.points) ? body.points : null;
  if (!list || list.length > 100) return null;
  const out = [];
  for (const p of list) {
    const id = parseInt(p?.id, 10) || 0, name = str(p?.name, 80), kind = p?.kind;
    if (!name) return null;
    if (kind === 'temp') {
      const lo = temp(p.lo), hi = temp(p.hi), times = parseInt(p.times, 10);
      if (lo === null || hi === null || lo > hi || !(times >= 1 && times <= 6)) return null;
      out.push({ id, kind, name, lo, hi, times, freq: 'daily' });
    } else if (kind === 'task') {
      if (!HACCP_FREQ.includes(p.freq)) return null;
      out.push({ id, kind, name, lo: null, hi: null, times: 1, freq: p.freq });
    } else return null;
  }
  return out;
}

// Hours of a shift; an end before the start means after midnight (15:00–00:30)
function shiftHours(start, end) {
  const m = t => +t.slice(0, 2) * 60 + +t.slice(3);
  let d = m(end) - m(start);
  if (d <= 0) d += 24 * 60;
  return Math.round(d / 60 * 100) / 100;
}
const hm = t => +String(t).slice(0, 2) * 60 + +String(t).slice(3, 5);
const isTime = v => /^([01]\d|2[0-3]):[0-5]\d$/.test(v || '');
const mondayOf = v => periodStart('weekly', isDay(v) ? v : zagrebDay());

function validStaffList(body) {
  const list = Array.isArray(body?.staff) ? body.staff : null;
  if (!list || list.length > 100) return null;
  const out = [];
  for (const x of list) {
    const name = str(x?.name, 40), area = ROSTER_AREAS.includes(x?.area) ? x.area : 'oboje';
    if (!name) return null;
    out.push({ id: parseInt(x.id, 10) || 0, name, area: ['sank', 'terasa', 'oboje'].includes(x?.area) ? x.area : area, active: x.active !== false });
  }
  return out;
}

function validShiftList(body) {
  const list = Array.isArray(body?.shifts) ? body.shifts : null;
  if (!list || !list.length || list.length > 10) return null;
  const out = [];
  for (const x of list) {
    const name = str(x?.name, 30);
    if (!name || !isTime(x.start) || !isTime(x.end)) return null;
    out.push({ id: parseInt(x.id, 10) || 0, name, start: x.start, end: x.end, required: x.required === true });
  }
  return out;
}

// Joining the club: name, phone, optional birthday ("MM-DD") and the guest's consent to SMS offers
function validClubJoin(body) {
  const name = str(body?.name, 60), phone = normPhone(body?.phone), b = str(body?.bday, 5);
  if (!name || !phone || body.consent !== true) return null;
  let bday = '';
  if (b) {
    const m = b.match(/^(\d{2})-(\d{2})$/);
    if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) return null;
    bday = b;
  }
  const ref = str(body.ref, 6).toUpperCase();
  return { name, phone, bday, lang: str(body.lang, 4).toUpperCase(), ref: /^[A-Z0-9]{6}$/.test(ref) ? ref : '' };
}

// Gift texts per kind of code, Croatian and English
function validClubSettings(body) {
  const out = {};
  if (body?.gifts !== undefined) {
    if (typeof body.gifts !== 'object' || !body.gifts) return null;
    out.gifts = {};
    for (const k of KINDS) {
      const g = body.gifts[k] || {};
      out.gifts[k] = { hr: str(g.hr, 80), en: str(g.en, 80) };
    }
  }
  if (body?.owner !== undefined) {
    out.owner = str(body.owner, 30) ? normPhone(body.owner) : '';
    if (str(body.owner, 30) && !out.owner) return null;
  }
  if (typeof body?.on === 'boolean') out.on = body.on;
  return out;
}

// Two admin logins (you and the owner), same rights
function adminError(request, env) {
  const pins = [env.ADMIN_PIN, env.OWNER_PIN].map(p => String(p || '').trim()).filter(Boolean);
  if (!pins.length) return 'no_pin';
  return pins.includes((request.headers.get('X-Admin-Pin') || '').trim()) ? null : 'pin';
}

const html = page => new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    const store = env.ORDERS.get(env.ORDERS.idFromName('deveron'));
    const ip = request.headers.get('CF-Connecting-IP') || 'local';
    const c = cors(request, env);

    if (request.method === 'OPTIONS' && path.startsWith('/api/')) return new Response(null, { status: 204, headers: c });

    // ---- guests ----
    if (path === '/api/order' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, c); }
      const order = validOrder(body);
      if (!order) return json({ error: 'invalid' }, 400, c);
      const res = await store.add(order, ip);
      return json(res, res.status || 200, c);
    }

    if (path === '/api/takeaway' && request.method === 'POST') {
      if (!takeawayOpen()) return json({ error: 'closed' }, 403, c);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, c); }
      const o = validTakeaway(body);
      if (!o) return json({ error: 'invalid' }, 400, c);
      const res = await store.addTakeaway(o, ip);
      return json(res, res.status || 200, c);
    }

    let m = path.match(/^\/api\/takeaway\/(\d+)$/);
    if (m && request.method === 'GET') {
      const res = await store.takeawayStatus(+m[1], url.searchParams.get('token') || '');
      return json(res, res.status || 200, { ...c, 'Cache-Control': 'no-store' });
    }

    if (path === '/api/status' && request.method === 'GET') {
      return json(await store.status(tableId(url.searchParams.get('stol'))), 200, { ...c, 'Cache-Control': 'no-store' });
    }

    if (path === '/api/tables' && request.method === 'GET') {
      const list = (await store.tables()).map(t => ({ id: t.id, name: t.name, area: t.area }));
      return json({ tables: list }, 200, { ...c, 'Cache-Control': 'no-store' });
    }

    if (path === '/api/chat' && request.method === 'POST') {
      if (!(await store.aiEnabled())) return json({ error: 'ai_off' }, 503, c);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, c); }
      const chat = validChat(body);
      if (!chat) return json({ error: 'invalid' }, 400, c);
      const allowed = await store.allowChat(ip);
      if (allowed.error) return json(allowed, allowed.status, c);
      try {
        const res = await askClaude(env, chat, await store.soldout());
        return json(res.reply ? { reply: res.reply } : { error: 'no_answer' }, res.reply ? 200 : 502, c);
      } catch (e) {
        console.error('AI error', e?.status, e?.message);
        return json({ error: 'ai_error' }, 502, c);
      }
    }

    if (path === '/api/call' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, c); }
      const call = validCall(body);
      if (!call) return json({ error: 'invalid' }, 400, c);
      const res = await store.addCall(call, ip);
      return json(res, res.status || 200, c);
    }

    if (path === '/api/reservation' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, c); }
      const r = validReservation(body);
      if (!r) return json({ error: 'invalid' }, 400, c);
      const res = await store.addReservation(r, ip);
      return json(res, res.status || 200, c);
    }

    if (path === '/api/reservation/slots' && request.method === 'GET') {
      const day = url.searchParams.get('day'), guests = parseInt(url.searchParams.get('guests'), 10);
      if (!isDay(day) || !(guests >= 1 && guests <= RES_MAX_GUESTS)) return json({ error: 'invalid' }, 400, c);
      return json(await store.resSlots(day, guests), 200, { ...c, 'Cache-Control': 'no-store' });
    }

    m = path.match(/^\/api\/reservation\/(\d+)$/);
    if (m && request.method === 'GET') {
      const res = await store.reservationStatus(+m[1], url.searchParams.get('token') || '');
      return json(res, res.status || 200, { ...c, 'Cache-Control': 'no-store' });
    }

    m = path.match(/^\/api\/reservation\/(\d+)\/cancel$/);
    if (m && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}
      const res = await store.cancelReservation(+m[1], str(body.token, 60));
      return json(res, res.status || 200, c);
    }

    if (path === '/api/club/join' && request.method === 'POST') {
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400, c); }
      const r = validClubJoin(body);
      if (!r) return json({ error: 'invalid' }, 400, c);
      const res = await store.clubJoin(r, ip);
      if (res.ok && !res.already) ctx.waitUntil(store.clubFlush());
      return json(res, res.status || 200, c);
    }

    if (path === '/api/news/join' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}
      const email = validEmail(body.email);
      if (!email || body.consent !== true) return json({ error: 'invalid' }, 400, c);
      const source = ['klub', 'rezervacija', 'web'].includes(body.source) ? body.source : 'web';
      return json(await store.newsJoin({ email, name: str(body.name, 60), lang: str(body.lang, 4).toUpperCase(), source }, ip), 200, c);
    }

    if (path === '/api/news/out' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}
      const t = str(body.t, 10).toUpperCase();
      return json(/^[A-Z0-9]{10}$/.test(t) ? await store.newsOut(t) : { ok: true }, 200, c);
    }

    if (path === '/api/club/out' && request.method === 'POST') {
      let body = {};
      try { body = await request.json(); } catch {}
      const t = str(body.t, 10).toUpperCase();
      return json(/^[A-Z0-9]{10}$/.test(t) ? await store.clubOut(t) : { ok: true }, 200, c);
    }

    if (path === '/api/loyalty' && request.method === 'GET') {
      const code = normCard(url.searchParams.get('card'));
      return json(code ? await store.loyalty(code) : { valid: false }, 200, { ...c, 'Cache-Control': 'no-store' });
    }

    // ---- waiter tablet ----
    if (path === '/api/orders' && request.method === 'GET') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      return json({ ...(await store.list()), now: Date.now() });
    }

    m = path.match(/^\/api\/orders\/(\d+)\/done$/);
    if (m && request.method === 'POST') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      return json(await store.done(+m[1]));
    }

    if (path === '/api/kitchen' && request.method === 'GET') {
      const err = kitchenError(request, env);
      if (err) return json({ error: err }, 401);
      const [data, items] = await Promise.all([store.kitchen(), menuNames(env)]);
      data.tickets = data.tickets.map(t => ({ ...t, lines: t.lines.filter(l => isFood(l.name, items)) })).filter(t => t.lines.length);
      return json(data);
    }

    m = path.match(/^\/api\/kitchen\/(table|tk)\/(\d+)\/(prep|ready|undo|served)$/);
    if (m && request.method === 'POST') {
      const err = m[3] === 'served' ? pinError(request, env) : kitchenError(request, env);
      if (err) return json({ error: err }, 401);
      return json(await store.setKitchen(m[1], +m[2], m[3]));
    }

    m = path.match(/^\/api\/calls\/(\d+)\/done$/);
    if (m && request.method === 'POST') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      return json(await store.callDone(+m[1]));
    }

    if (path === '/api/reservations' && request.method === 'GET') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      const day = /^\d{4}-\d{2}-\d{2}$/.test(url.searchParams.get('day') || '') ? url.searchParams.get('day') : zagrebDay();
      return json(await store.reservations(day));
    }

    if (path === '/api/reservations' && request.method === 'POST') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
      const r = validPhoneReservation(body);
      if (!r) return json({ error: 'invalid' }, 400);
      return json(await store.addPhoneReservation(r));
    }

    m = path.match(/^\/api\/reservations\/(\d+)\/(confirm|reject|arrived|noshow|cancel)$/);
    if (m && request.method === 'POST') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      let body = {};
      try { body = await request.json(); } catch {}
      const tables = Array.isArray(body.tables) ? body.tables.map(tableId).filter(Boolean).slice(0, 20) : [];
      const res = await store.setReservation(+m[1], m[2], tables);
      return json(res, res.status || 200);
    }

    m = path.match(/^\/api\/club\/code\/([A-Za-z0-9-]+)(\/use)?$/);
    if (m) {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      const code = normClubCode(m[1]);
      if (!code) return json({ found: false });
      if (m[2] && request.method === 'POST') {
        const res = await store.clubUse(code);
        if (res.ok) ctx.waitUntil(store.clubFlush());
        return json(res, res.status || 200);
      }
      if (!m[2] && request.method === 'GET') return json(await store.clubCode(code));
    }

    // ---- staff schedule (bar and terrace): the waiters make it on the tablet, admins can too ----
    if (path === '/api/roster' || path.startsWith('/api/roster/')) {
      if (pinError(request, env) && adminError(request, env)) return json({ error: pinError(request, env) }, 401);
      if (path === '/api/roster' && request.method === 'GET') {
        return json(await store.week(mondayOf(url.searchParams.get('week'))));
      }
      if (path.startsWith('/api/roster/') && request.method === 'POST') {
        let body = {};
        try { body = await request.json(); } catch {}
        const what = path.slice('/api/roster/'.length);
        let res;
        if (what === 'assign') {
          const a = { day: str(body.day, 10), shift: parseInt(body.shift, 10), area: body.area, staff: parseInt(body.staff, 10) };
          if (!isDay(a.day) || !a.shift || !a.staff || !ROSTER_AREAS.includes(a.area)) return json({ error: 'invalid' }, 400);
          res = await store.assign(a);
        } else if (/^\d+$/.test(what)) {
          const u = { start: str(body.start, 5), end: str(body.end, 5), note: str(body.note, 120) };
          if ((u.start && !isTime(u.start)) || (u.end && !isTime(u.end))) return json({ error: 'invalid' }, 400);
          res = await store.updateAssignment(+what, u);
        } else if (what === 'copy') {
          res = await store.copyWeek(mondayOf(body.week));
        } else if (what === 'staff') {
          const list = validStaffList(body);
          if (!list) return json({ error: 'invalid' }, 400);
          await store.saveStaff(list);
          res = await store.week(mondayOf(body.week));
        } else if (what === 'shifts') {
          const list = validShiftList(body);
          if (!list) return json({ error: 'invalid' }, 400);
          await store.saveShifts(list);
          res = await store.week(mondayOf(body.week));
        } else if (what === 'leave') {
          const l = { staff: parseInt(body.staff, 10), from: str(body.from, 10), to: str(body.to, 10), kind: body.kind };
          if (!l.staff || !isDay(l.from) || !isDay(l.to) || l.to < l.from || !LEAVE_KINDS.includes(l.kind)) return json({ error: 'invalid' }, 400);
          res = await store.addLeave(l);
        } else return json({ error: 'not_found' }, 404);
        return json(res, res.status || 200);
      }
      m = path.match(/^\/api\/roster\/(\d+)$/);
      if (m && request.method === 'DELETE') {
        const res = await store.unassign(+m[1]);
        return json(res, res.status || 200);
      }
      m = path.match(/^\/api\/roster\/leave\/(\d+)$/);
      if (m && request.method === 'DELETE') return json(await store.deleteLeave(+m[1], mondayOf(url.searchParams.get('week'))));
      return json({ error: 'not_found' }, 404);
    }

    m = path.match(/^\/api\/tables\/(\d+)\/seats$/);
    if (m && request.method === 'POST') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      let body = {};
      try { body = await request.json(); } catch {}
      const seats = parseInt(body.seats, 10);
      if (!(seats >= 1 && seats <= 30)) return json({ error: 'invalid' }, 400);
      const res = await store.setSeats(+m[1], seats);
      return json(res, res.status || 200);
    }

    if (path === '/api/menu-names' && request.method === 'GET') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      return json({ items: await menuNames(env), soldout: await store.soldout() });
    }

    if (path === '/api/soldout' && request.method === 'POST') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      let body = {};
      try { body = await request.json(); } catch {}
      const name = str(body.name, 160);
      if (!name) return json({ error: 'invalid' }, 400);
      return json(await store.setSoldout(name, body.on === true));
    }

    m = path.match(/^\/api\/takeaway\/(\d+)\/(accept|reject|done)$/);
    if (m && request.method === 'POST') {
      const err = pinError(request, env);
      if (err) return json({ error: err }, 401);
      let minutes = 20;
      if (m[2] === 'accept') {
        try { minutes = Math.min(180, Math.max(5, parseInt((await request.json()).minutes, 10) || 20)); } catch {}
      }
      const res = await store.setTakeaway(+m[1], m[2], minutes);
      return json(res, res.status || 200);
    }

    // ---- HACCP tablet ----
    if (path === '/api/haccp' && request.method === 'GET') {
      const err = haccpError(request, env);
      if (err) return json({ error: err }, 401);
      return json(await store.haccp());
    }

    m = path.match(/^\/api\/haccp\/(temp|task|goods)$/);
    if (m && request.method === 'POST') {
      const err = haccpError(request, env);
      if (err) return json({ error: err }, 401);
      let body;
      try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
      const r = validHaccp(m[1], body);
      if (!r) return json({ error: 'invalid' }, 400);
      const res = await store.addHaccp(m[1], r);
      return json(res, res.status || 200);
    }

    // ---- admins ----
    if (path.startsWith('/api/admin/')) {
      const err = adminError(request, env);
      if (err) return json({ error: err }, 401);

      if (path === '/api/admin/orders' && request.method === 'GET') {
        const to = parseInt(url.searchParams.get('to'), 10) || Date.now() + DAY;
        const from = parseInt(url.searchParams.get('from'), 10) || to - 7 * DAY;
        return json({ ...(await store.history(from, to)), now: Date.now() });
      }
      if (path === '/api/admin/settings' && request.method === 'POST') {
        let body = {};
        try { body = await request.json(); } catch {}
        // Google review link: only a Google address, or empty to hide the buttons
        if ('review' in body) {
          const v = str(body.review, 300);
          let ok = v === '';
          try { ok = ok || (new URL(v).protocol === 'https:' && /(^|\.)(google\.[a-z.]+|g\.page|goo\.gl|g\.co)$/.test(new URL(v).hostname)); } catch {}
          if (!ok) return json({ error: 'review_url' }, 400);
          body.review = v;
        }
        return json(await store.setSettings(body));
      }
      if (path === '/api/admin/settings' && request.method === 'GET') {
        return json(await store.adminStatus());
      }
      if (path === '/api/admin/reservations' && request.method === 'GET') {
        const from = str(url.searchParams.get('from'), 10), to = str(url.searchParams.get('to'), 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return json({ error: 'invalid' }, 400);
        return json({ reservations: await store.resHistory(from, to) });
      }
      if (path === '/api/admin/tables' && request.method === 'GET') {
        return json({ tables: await store.tables() });
      }
      if (path === '/api/admin/tables' && request.method === 'POST') {
        let body;
        try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
        const list = validTables(body);
        if (!list) return json({ error: 'invalid' }, 400);
        const res = await store.saveTables(list, Array.isArray(body.base) ? body.base.slice(0, 400) : null);
        return json(res, res.status || 200);
      }
      if (path === '/api/admin/haccp' && request.method === 'GET') {
        const from = url.searchParams.get('from'), to = url.searchParams.get('to');
        if (!isDay(from) || !isDay(to)) return json({ error: 'invalid' }, 400);
        return json(await store.haccpHistory(from, to));
      }
      if (path === '/api/admin/haccp/points' && request.method === 'POST') {
        let body;
        try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
        const list = validHaccpPoints(body);
        if (!list) return json({ error: 'invalid' }, 400);
        return json(await store.saveHaccpPoints(list));
      }
      if (path === '/api/admin/news' && request.method === 'GET') return json(await store.adminNews());
      if (path === '/api/admin/news/owner' && request.method === 'POST') {
        let body = {};
        try { body = await request.json(); } catch {}
        const email = str(body.email, 120) ? validEmail(body.email) : '';
        if (str(body.email, 120) && !email) return json({ error: 'invalid' }, 400);
        return json(await store.setNewsOwner(email));
      }
      if (path === '/api/admin/news/draft' && request.method === 'POST') {
        if (!env.ANTHROPIC_API_KEY) return json({ error: 'ai_off' }, 503);
        let body = {};
        try { body = await request.json(); } catch {}
        const line = str(body.line, 500);
        if (!line) return json({ error: 'invalid' }, 400);
        try {
          const [hr, en] = await Promise.all([draftNewsletter(env, line, 'Croatian'), draftNewsletter(env, line, 'English')]);
          return json({ hr, en });
        } catch (e) {
          console.error('AI newsletter error', e?.status, e?.message);
          return json({ error: 'ai_error' }, 502);
        }
      }
      // ---- Grok: trends and pictures for social media posts ----
      if (path === '/api/admin/grok' && request.method === 'GET') {
        return json({ on: grokConfigured(env), ...(await store.grokUse(grokDaily(env), false)) });
      }
      if ((path === '/api/admin/grok/trends' || path === '/api/admin/grok/image') && request.method === 'POST') {
        if (!grokConfigured(env)) return json({ error: 'grok_off' }, 503);
        let body = {};
        try { body = await request.json(); } catch {}
        const isImage = path.endsWith('/image'), prompt = str(body.prompt, 1500);
        if (isImage && !prompt) return json({ error: 'invalid' }, 400);
        const use = await store.grokUse(grokDaily(env), true);
        if (use.error) return json(use, use.status);
        try {
          const out = isImage ? await grokImage(env, prompt, str(body.aspect, 6)) : await grokTrends(env, str(body.focus, 300), zagrebDay());
          return json({ ...out, used: use.used, daily: use.daily });
        } catch (e) {
          console.error('Grok error', e?.status, e?.message);
          return json({ error: 'grok_error', detail: String(e?.message || '').slice(0, 300) }, 502);
        }
      }

      if ((path === '/api/admin/news/send' || path === '/api/admin/news/test') && request.method === 'POST') {
        let body = {};
        try { body = await request.json(); } catch {}
        const part = x => ({ subject: str(x?.subject, 150), body: str(x?.body, 4000) });
        const msg = { hr: part(body.hr), en: part(body.en) };
        if (!msg.hr.subject || !msg.hr.body) return json({ error: 'invalid' }, 400);
        if (path.endsWith('/test')) { const res = await store.newsTest(msg); return json(res, res.status || 200); }
        const res = await store.newsCampaign(msg);
        ctx.waitUntil(store.newsFlush());
        return json(res);
      }
      m = path.match(/^\/api\/admin\/news\/subs\/(\d+)$/);
      if (m && request.method === 'DELETE') return json(await store.newsDelete(+m[1]));

      if (path === '/api/admin/club' && request.method === 'GET') {
        return json(await store.adminClub());
      }
      if (path === '/api/admin/club/settings' && request.method === 'POST') {
        let body;
        try { body = await request.json(); } catch { return json({ error: 'bad_json' }, 400); }
        const s = validClubSettings(body);
        if (!s) return json({ error: 'invalid' }, 400);
        const res = await store.setClub(s);
        return json(res, res.status || 200);
      }
      if (path === '/api/admin/club/draft' && request.method === 'POST') {
        if (!env.ANTHROPIC_API_KEY) return json({ error: 'ai_off' }, 503);
        let body = {};
        try { body = await request.json(); } catch {}
        const line = str(body.line, 300);
        if (!line) return json({ error: 'invalid' }, 400);
        try {
          const [hr, en] = await Promise.all([draftOffer(env, line, 'Croatian'), draftOffer(env, line, 'English')]);
          return json({ hr, en });
        } catch (e) {
          console.error('AI draft error', e?.status, e?.message);
          return json({ error: 'ai_error' }, 502);
        }
      }
      if (path === '/api/admin/club/campaign' && request.method === 'POST') {
        let body = {};
        try { body = await request.json(); } catch {}
        const hr = str(body.hr, 320), en = str(body.en, 320);
        if (!hr) return json({ error: 'invalid' }, 400);
        const res = await store.clubCampaign({ hr, en });
        if (res.error) return json(res, res.status);
        ctx.waitUntil(store.clubFlush());
        return json(res);
      }
      if (path === '/api/admin/club/test' && request.method === 'POST') {
        const res = await store.clubTest();
        return json(res, res.status || 200);
      }
      m = path.match(/^\/api\/admin\/club\/members\/(\d+)$/);
      if (m && request.method === 'DELETE') return json(await store.clubDelete(+m[1]));
      if (path === '/api/admin/cards' && request.method === 'GET') {
        return json({ cards: await store.cards(), tiers: tiers(env) });
      }
      m = path.match(/^\/api\/admin\/cards\/([A-Z0-9-]+)$/);
      if (m && request.method === 'DELETE') return json(await store.deleteCard(m[1]));
      return json({ error: 'not_found' }, 404);
    }

    if (path === '/' || path === '/konobar') return html(WAITER_PAGE.replace('<!--ROSTER-->', ROSTER_UI));
    if (path === '/kuhinja') return html(KITCHEN_PAGE);
    if (path === '/haccp') return html(HACCP_PAGE);
    if (path === '/brand-logo.png' && request.method === 'GET') {
      const r = await fetch('https://deveronpub.com/brand/Deveron_logo_zlatni_prozirno.png', { cf: { cacheTtl: 86400, cacheEverything: true } });
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
    }
    if (path === '/admin') return html(ADMIN_PAGE.replace('<!--ROSTER-->', ROSTER_UI));
    return new Response('Not found', { status: 404 });
  },

  // Every 15 minutes (wrangler.toml): club birthdays and reminders, the Monday summary, sending SMS
  async scheduled(event, env, ctx) {
    const store = env.ORDERS.get(env.ORDERS.idFromName('deveron'));
    ctx.waitUntil(store.tick());
  },
};
