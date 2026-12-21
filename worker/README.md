# Deveron narudžbe (Cloudflare Worker)

Prima narudžbe sa stolova (`deveronpub.com/?stol=N`) i narudžbe za van, prikazuje ih na tabletu kod šanka, vodi anonimne loyalty kartice i čuva povijest narudžbi za administraciju.

## Postavljanje (jednom)
1. Cloudflare → **Workers & Pages** → **Create** → **Import a repository** → `Deveron-Gastro-Pub`.
2. **Root directory**: `worker` (ostalo ostaviti kako jest) → **Deploy**.
3. Worker `deveron-gastro-pub` → **Settings** → **Runtime variables and secrets** → **Add** (type **Secret**):
   - `WAITER_PIN` – PIN za konobare (tablet)
   - `ADMIN_PIN` i `OWNER_PIN` – dva odvojena administratorska PIN-a (administrator i vlasnik) za stranicu `/admin`
   - `KITCHEN_PIN` – neobavezno, PIN za kuhinjski ekran `/kuhinja` i HACCP evidenciju `/haccp` (bez njega vrijedi `WAITER_PIN`)
4. Neobavezno (type **Text**): `LOYALTY_TIERS` – pragovi popusta, npr. `100:10,300:15`
   (od 100 € potrošnje 10 %, od 300 € 15 %). Bez nje vrijedi `100:10,300:15`.
5. Adresa Workera (`https://deveron-gastro-pub.t-matkovicml.workers.dev`) upisana je u `index.html` kao `ORDER_API`.

## Tablet
Otvoriti adresu Workera u pregledniku tableta, upisati `WAITER_PIN` i dodirnuti „Uključi zvuk i počni".
- Narudžba sa stola: „✓ Otkucano".
- Narudžba za van: „✓ 15/30/45 min" (prihvati), „✗ Odbij", „📞 Nazovi", a nakon preuzimanja „✓ Preuzeto i plaćeno"
  (tek tada se iznos, umanjen za loyalty popust, pribraja loyalty kartici).
- Poziv sa stola (gumb 🙋 na mobitelu gosta): „🙋 POZIV KONOBARA" ili „🧾 RAČUN · 💳 KARTICA / 💶 GOTOVINA" → „✓ Riješeno".
- „📅 Rezervacije": nova rezervacija s weba zasvira i pojavi se kao narančasta kartica → „✓ Potvrdi i odaberi stol" (dodir na stol u tlocrtu, može i više stolova; sivo = zauzeto drugom rezervacijom ±2 h) ili „✗ Nema mjesta". Popis po danu: „✓ Stigli", „Stol", „Nisu došli", „Otkaži" i „＋ Rezervacija (telefon)" za rezervacije primljene telefonom. U „🗺 Tlocrt" današnje rezervacije su plave.
- „💬 Javi gostu": nakon potvrde ili odbijanja web rezervacije otvori se gotova poruka na jeziku gosta (može se izmijeniti) s gumbima „💬 WhatsApp" i „✉️ SMS". Konobar samo pritisne Pošalji u WhatsAppu ili porukama, pa nema troška ni SMS servisa (tablet treba WhatsApp ili SIM; inače se koristi mobitel lokala). Poruka se kasnije može ponovno poslati gumbom 💬 u popisu rezervacija; ✓ znači da je na tom tabletu već poslana.
- „🚫 Rasprodano" (gore desno): jelo ili piće označeno kao rasprodano gostima piše „Trenutno nije dostupno",
  ne može se naručiti i AI ga ne preporučuje. Oznaka vrijedi do kraja dana.

## Kuhinja
Drugi tablet u kuhinji: `https://deveron-gastro-pub.t-matkovicml.workers.dev/kuhinja` → PIN (`KITCHEN_PIN`, a ako nije postavljen, `WAITER_PIN`) → „Uključi zvuk i počni".
- Stupci **Novo · U pripremi · Gotovo**. Stižu samo jela (Jelovnik, Specijaliteti, Deserti, hrana za doručak); pića ostaju na šanku.
- Narudžbe sa stola stižu odmah, narudžbe za van kad ih konobar prihvati (vidi se i do kad moraju biti gotove).
- „🔥 U pripremi" → „✅ Gotovo": konobaru na tabletu zasvira zelena kartica „🍽 HRANA GOTOVA · S-12" → „✓ Odneseno" (za van „✓ Spakirano", a gost na mobitelu vidi „Spremno za preuzimanje"). Na tlocrtu je takav stol zelen.
- Vrijeme čekanja postaje narančasto nakon 15 i crveno nakon 25 minuta.
- Narudžbe koje konobar upiše samo u blagajnu ovdje se ne vide.

## HACCP (digitalna evidencija)
Tablet u kuhinji: `https://deveron-gastro-pub.t-matkovicml.workers.dev/haccp` (ili gumb „🌡 HACCP" na kuhinjskom ekranu) → isti PIN kao kuhinja (`KITCHEN_PIN`, a ako nije postavljen, `WAITER_PIN`); prijava vrijedi za oba ekrana, a gumbi „🌡 HACCP” i „🍳 Kuhinja” prebacuju između njih bez ponovnog upisa PIN-a → ime ili inicijali osobe koja upisuje (gumb „👤 … · promijeni" kod smjene).
- **🌡 Temperature**: za svaki hladnjak i zamrzivač upisuje se temperatura (zadano 2 puta dnevno); gumb **+/−** za minus (zamrzivač je već na −). Ako je izvan granica, traži se korektivna mjera (npr. „Pozvan serviser") i zapis je crven.
- **🧽 Čišćenje i kontrole**: dnevni, tjedni i mjesečni zadaci → „✓ Obavljeno" (bilježi se tko i kada). Narančasto = još nije obavljeno u tom razdoblju.
- **📦 Prijem robe**: dobavljač, proizvod, temperatura pri prijemu, LOT, rok trajanja, ambalaža, prihvaćeno / odbijeno (uz razlog).
- Zapisi se ne mogu brisati ni mijenjati i čuvaju se 2 godine.

U `/admin` → **HACCP**: pregled po razdoblju (tablica temperatura po danima s propuštenim mjerenjima, zadaci, prijem robe), **🖨 Ispis / PDF za inspekciju** i izvoz u CSV. Ispod se uređuju hladnjaci (naziv, min/max °C, broj mjerenja dnevno) i zadaci (dnevno/tjedno/mjesečno).

## Administracija
`https://deveron-gastro-pub.t-matkovicml.workers.dev/admin` → `ADMIN_PIN` ili `OWNER_PIN`.
- **Narudžbe**: sve narudžbe za stolom i za van po razdoblju (danas, jučer, 7/30 dana, mjesec, od–do), zbrojevi, najprodavanije, izvoz u CSV.
- **Loyalty kartice**: anonimni kodovi, potrošnja, popust, brisanje.
- **Google recenzije**: zalijepite link s Google profila (business.google.com → „Zatraži recenzije”). Gumb „Ocijenite nas na Googleu” tada je na početnoj i u Info, a gost ga dobije i kad zatraži račun sa stola ili preuzme narudžbu za van. „🖨 QR kartica za stol” ispisuje QR kod za recenzije.
- **Online rezervacije na webu**: prekidač Uključi / Isključi (zadano isključeno). Dok je isključeno, gumb „Rezerviraj" vodi na resOS kao dosad; uključeno otvara naš obrazac (12:00–21:30 svakih 30 min, do 12 osoba, do 60 dana unaprijed, najmanje sat vremena prije).
- **Rezervacije**: popis po razdoblju sa zbrojevima (potvrđeno, čeka potvrdu, nisu došli, preko weba).
- **Tlocrt**: stolovi terase i restorana. Stol se povuče na novo mjesto, a dodirom mu se mijenja naziv, broj mjesta i prostor; tu se i dodaje ili briše. Broj u QR kodu (`?stol=12`) se ne mijenja, pa se QR kartice tiskaju samo za nove stolove (`deveronpub.com/qr.html` uvijek pokazuje trenutne nazive).
- **Narudžbe za van na webu**: prekidač Pauziraj / Uključi (zadano pauzirano). Dok je pauzirano, gumb „Naruči za van" je skriven, a Worker odbija narudžbe za van.

## Stolice u sali
Konobari na tabletu (Tlocrt → Restoran) dodirom na stol mijenjaju samo broj stolica za tim stolom (`POST /api/tables/:id/seats`, samo stolovi u sali). Sve ostalo na tlocrtu mijenja administrator.

## Rezervacije: popunjenost
Rezervacija drži stol 2 sata (`/admin` → Online rezervacije → „Rezervacija drži stol”, 1,5–3 h). Za svaki termin računa se koliko je stolova slobodno u sali i na terasi: rezervacije s dodijeljenim stolovima zauzimaju te stolove, one bez stolova jedan stol na svakih 4 osobe. Termin u kojem za tu grupu nema stola gostu se prikaže kao „popunjeno” i ne može se odabrati; ako se popuni dok gost ispunjava obrazac, slanje se odbije (409). Na tabletu se pri dodjeli stola isto razdoblje prikazuje kao zauzeto. Gosti bez rezervacije se ne broje – konobar i dalje može odbiti zahtjev.

## Raspored (šank i terasa)
Konobari ga slažu sami na tabletu: **👥 Raspored** (isto je i u `/admin` → **Raspored**). Tjedan po smjenama (Jutro 08–15, Međusmjena 12–20, Večer 15–22; mijenja se ispod tablice) i mjestu (šank, terasa).
- „＋ dodaj” u polju stavlja djelatnika u smjenu; dodir na ime → stvarno vrijeme (npr. ostao do 23:30), napomena ili uklanjanje.
- Crveno: obavezna smjena bez ikoga ili djelatnik koji je taj dan slobodan / na godišnjem / bolovanju.
- Narančasto: premalo odmora. Dan prije slobodnog dana radi se jutro, dan poslije popodne, tako da je oko slobodnog dana 48 sati odmora; između dvije smjene najmanje 12 sati. U popisu „＋ dodaj” uz ime piše „sutra slobodan → jutro” / „jučer slobodan → popodne”.
- **Sati ovaj tjedan** po osobi; preko 40 sati označeno je kao prekovremeno.
- **⧉ Kopiraj prošli tjedan** (preskače one koji su slobodni), **🖨 Ispis** za oglasnu ploču (A4 položeno).

## Deveron klub (SMS)
Gost se učlani na `https://deveronpub.com/klub.html` (ime, mobitel, rođendan, pristanak) i dobije SMS s kodom `DK-XXXX`. Konobar na tabletu: **🎁 Kod** → upiše kod → „✓ Iskoristi”. Kodovi:
- **dobrodošlica** odmah nakon učlanjenja (14 dana),
- **rođendan** tjedan prije rođendana (14 dana),
- **povratak** nakon 30 dana bez dolaska (14 dana, najviše jednom u 60 dana),
- **preporuka**: kad prijatelj s pozivnice prvi put iskoristi svoj kod, onaj tko ga je pozvao dobije poklon (30 dana).

Pokloni, uključivanje kluba i broj vlasnika: `/admin` → **Klub**. Tamo je i **Ponuda za mirne dane**: jedna rečenica → „✨ Claude složi poruku” → pregled → „Pošalji svim članovima”. Ponedjeljkom u 9 h vlasnik dobije SMS sa sažetkom prošlog tjedna.

SMS-ove šalje Android tablet sa SIM karticom:
1. Na tablet instalirati aplikaciju **SMS Gateway for Android** (sms-gate.app), dopustiti joj slanje SMS-a, uključiti **Cloud server** i pokrenuti je. Tablet mora biti uključen i na internetu.
2. U Cloudflareu (Workers & Pages → deveron-gastro-pub → Settings → Variables and Secrets) dodati tajne `SMS_USER` i `SMS_PASS` – korisničko ime i lozinka koje aplikacija prikazuje pod „Cloud server”. (`SMS_URL` samo ako se koristi vlastiti poslužitelj.)
3. U `/admin` → Klub upisati poklone i broj vlasnika, „📱 Probni SMS vlasniku”, pa uključiti klub.

SMS-ovi idu od 09:00 do 20:30, do 40 svakih 15 minuta (Cloudflare cron u `wrangler.toml`); neuspjeli se pokušaju još dvaput. Odjava (poveznica u svakoj poruci) briše člana i njegove kodove. Član koji dvije godine ne dođe briše se automatski.

## E-mail newsletter
Gosti se prijavljuju sami (kvačica „Želim primati novosti e-mailom” na `klub.html` i u obrascu za rezervaciju; nije unaprijed označena). `/admin` → **Newsletter**: jedna rečenica → „✨ Claude složi e-mail” (HR i EN) → „📧 Pošalji probu meni” → „Pošalji svima”. E-mail ima zlatni logo (`brand/email-logo.png` na deveronpub.com), gumb „Rezerviraj stol”, jelovnik, adresu i poveznicu za odjavu (`klub.html?n=…`, briše adresu).

Postavljanje (jednom):
1. Besplatan račun na **brevo.com**. U Brevu potvrditi adresu pošiljatelja (Senders → npr. `info@deveronpub.com`; za bolju dostavu i domenu deveronpub.com – Brevo daje DNS zapise za GoDaddy).
2. Brevo → SMTP & API → **API keys** → novi ključ.
3. Cloudflare → Variables and Secrets: tajna `BREVO_API_KEY` i varijabla `NEWS_FROM` (potvrđena adresa). Neobavezno `NEWS_FROM_NAME` (zadano „Deveron Gastro Pub”) i `NEWS_DAILY` (zadano 280 – besplatni Brevo šalje do 300 dnevno).

E-mailovi idu od 8 do 21 h, do 50 svakih 15 minuta i najviše `NEWS_DAILY` dnevno; ostatak ide sljedeći dan.

## Objave (Grok)
`/admin` → **Objave**: „🔎 Grok: trendovi i ideje” pretraži X i web (Grok, xAI) i vrati trendove, 5 ideja za objave s tekstom HR/EN, hashtagovima i prijedlogom slike. „🎨 Grok napravi sliku” napravi sliku atmosfere (bez teksta i logotipa), ili se učita vlastita fotografija; stranica doda naslov, zlatni logo i deveronpub.com i sprema JPG za Instagram (objava 1080×1350, story 1080×1920, kvadrat). Za jela koristiti prave fotografije. Grok ne dobiva podatke gostiju.

Postavljanje: [console.x.ai](https://console.x.ai) → API Keys → ključ; Cloudflare → Variables and Secrets → **Secret** `XAI_API_KEY`. Neobavezno (Text): `XAI_MODEL` (zadano `grok-4.6`), `XAI_IMAGE_MODEL` (zadano `grok-imagine-image`), `GROK_DAILY` (pretrage + slike dnevno, zadano 40). U xAI konzoli preporučuje se mjesečni limit potrošnje.

## AI asistent
Gosti na webu (kartica „AI Chat") pitaju o jelima, vinima, alergenima i restoranu; odgovara Claude (Anthropic) na jeziku gosta, samo iz `menu.csv` i podataka o restoranu u `src/ai.js`.
1. [console.anthropic.com](https://console.anthropic.com) → **API Keys** → **Create Key**. Ključ se nikome ne šalje.
2. Worker → **Settings** → **Runtime variables and secrets** → **Add** → type **Secret**, ime `ANTHROPIC_API_KEY`, vrijednost ključ.
3. Neobavezno (type **Text**): `AI_MODEL` (zadano `claude-opus-5`; jeftinije `claude-haiku-4-5`), `AI_DAILY_LIMIT` (najviše pitanja dnevno, zadano 300).
4. `/admin` → **AI asistent na webu**: Isključi / Uključi. Tamo piše i broj pitanja danas.
Kartica „AI Chat" vidi se samo kad je ključ upisan i prekidač uključen. Ograničenja: 30 pitanja po uređaju u 10 min i dnevni maksimum. Pitanja se ne spremaju. U Anthropic konzoli (Billing → Limits) preporučuje se postaviti mjesečni limit potrošnje.

## API
- `POST /api/order` – narudžba sa stola (samo s deveronpub.com; najviše 5 po stolu u 10 min)
- `POST /api/takeaway` – narudžba za van (08:00–21:30, ne 25.12.; najviše 3 po mobitelu na sat)
- `GET /api/takeaway/:id?token=` – stanje narudžbe za van (`new`, `accepted`, `rejected`, `done`)
- `GET /api/loyalty?card=` – popust i potrošnja loyalty kartice
- `GET /api/status?stol=12` – jesu li narudžbe za van i AI asistent uključeni, što je danas rasprodano i naziv stola
- `GET /api/tables` – stolovi (id, naziv, prostor) za QR kartice
- `POST /api/reservation`, `GET /api/reservation/:id?token=`, `POST /api/reservation/:id/cancel` – rezervacija gosta
- `POST /api/call` – gost sa stola zove konobara ili traži račun `{table, kind: waiter|bill, pay?: cash|card}`
- `POST /api/chat` – pitanje AI asistentu `{messages, lang}` → `{reply}` (samo s deveronpub.com)
- `GET /api/orders` – otvorene narudžbe (zaglavlje `X-Waiter-Pin`)
- `POST /api/orders/:id/done`, `POST /api/takeaway/:id/accept|reject|done`, `POST /api/calls/:id/done`,
  `GET /api/menu-names`, `POST /api/soldout {name, on}`, `GET|POST /api/reservations`,
  `POST /api/reservations/:id/confirm|reject|arrived|noshow|cancel` (zaglavlje `X-Waiter-Pin`)
- `GET /api/haccp`, `POST /api/haccp/temp|task|goods` (zaglavlje `X-Haccp-Pin`)
- `POST /api/club/join` {name, phone, bday?, consent, lang, ref?}, `POST /api/club/out` {t} (gosti)
- `GET /api/club/code/:code`, `POST /api/club/code/:code/use` (zaglavlje `X-Waiter-Pin`)
- `GET /api/reservation/slots?day=&guests=` → slobodni termini po prostoru (gosti)
- `GET /api/roster?week=`, `POST /api/roster/assign|copy|staff|shifts|leave|:id`, `DELETE /api/roster/:id`, `DELETE /api/roster/leave/:id` (zaglavlje `X-Waiter-Pin` ili `X-Admin-Pin`)
- `POST /api/news/join` {email, name, lang, source, consent}, `POST /api/news/out` {t} (gosti)
- `GET /api/admin/news`, `POST /api/admin/news/owner|draft|test|send`, `DELETE /api/admin/news/subs/:id`
- `GET /api/admin/club`, `POST /api/admin/club/settings|draft|campaign|test`, `DELETE /api/admin/club/members/:id`
- `GET /api/admin/orders?from=&to=`, `GET /api/admin/haccp?from=&to=`, `POST /api/admin/haccp/points`, `GET /api/admin/cards`, `DELETE /api/admin/cards/:code`, `GET|POST /api/admin/settings`, `GET|POST /api/admin/tables` (zaglavlje `X-Admin-Pin`)

Čuvanje: narudžbe (stol i za van) i rezervacije godinu dana; ime i mobitel gosta za van 7 dana, kod rezervacije 30 dana nakon datuma; loyalty kartice 2 godine od zadnjeg korištenja. Tablet prikazuje samo otvorene narudžbe iz zadnja 24 sata.
Lokalno testiranje: `npx wrangler dev` uz datoteku `.dev.vars` (npr. `WAITER_PIN=1234`, `ADMIN_PIN=9999`, `OWNER_PIN=8888`).
