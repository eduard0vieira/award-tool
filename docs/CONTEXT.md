# Award Tool: project context

Internal tool of a travel agency that issues tickets with miles. It sweeps award
availability across several sources and returns the dates with availability
under a miles/price ceiling, in the format we use to notify the clients' group.

No credentials here: everything related to login lives in `.env` (keys below,
values left out).

---

## 1. What it does today

Each source has its own tab in the front:

| Source | What it is | Login | How it extracts |
|---|---|---|---|
| **AwardTool** (TAP) | paid aggregator | yes (user/password in `.env`) | Panorama sub-tab (default): the route calendar's stored data, one request per leg, read from the page's own response; "Site da TAP" sub-tab: a live search straight on flytap.com with the Miles&Go account (`TAP_EMAIL`/`TAP_PASSWORD`), one day per request over a 20-day window (TAP answers a captcha after ~25 to 45 requests), connections included, see `docs/recon/tap.md` (it replaced the AwardTool live search, which TAP left in Aug 2026); the Brazil→Europe showcase sweeps Panorama by region plus the Brazil–Portugal calendars. See `docs/recon/awardtool-panorama.md` |
| **SeatSpy** | paid aggregator, 9 programs (AF, B6, BA, CX, EY, IB, KLM, QF, VIR) | yes | intercepts the network response of the internal API |
| **American** | aa.com, award search | no | `fetch` from inside the page on the calendar endpoint |
| **LATAM** | latamairlines.com | browser session | calendar endpoint (cash) + real search (miles) |
| **Smiles** | smiles.com.br (GOL) | browser session | the site's own search API, one day per request (two when GOL's answer hides the partners); optionally guided by Seats Aero, see `docs/recon/smiles-blocking.md` |
| **Iberia** | iberia.com, Avios | yes | monthly calendar + optional flight detail |
| **Seats Aero** | aggregator, 28 programs, official Partner API | API key | `/partnerapi/search`, direct flights, a year per leg; no browser. See "Seats Aero" below |

Every source has the same output: `min`, `max` and the list of dates grouped by
month, `Ago 2026: 07 (9), 25 (3)` (on SeatSpy the number in parentheses is the
seat count). The format exists because it is exactly what the alert generator
already knows how to read.

**Request volume per search:** ~13 (a 12-month sweep, one month per request),
with a rate limiter between them: 15s on AwardTool, 8s on LATAM, 6s on AA.

---

## 2. How it runs today

**On my machine, by hand.** No VPS, no cron, no deploy.

```
npm run server     # NestJS with --watch → http://localhost:5555
npm test           # server end to end with a fake source, no browser
npm run chrome     # opens a Chrome with a dedicated profile + debugging port
npm run tunnel     # ngrok, when I want to trigger searches from my phone
```

I open the browser on `localhost:5555`, fill origin/destination/cabin/ceiling and
click search. Each search becomes a card in the tab's queue, with a progress bar
fed by SSE. Several can run at once (session pool: 3 AwardTool, 3 SeatSpy, 2 AA,
2 LATAM), and switching tabs does not drop the others' progress.

The server requires a login precisely because, when it is exposed through
ngrok, anyone who found the URL could trigger searches on the paid accounts.
Each person has a user in the database (`SEED_USERS` in `.env` creates the
missing ones on start; `scripts/set-password.ts` changes a password). The page
at `/login` sets a signed, HttpOnly, SameSite=Strict session cookie that lasts
30 days; changing someone's password ends only that person's sessions. The
`BOT_AUTH_USER`/`BOT_AUTH_PASS` pair is the machine credential, accepted only as
Basic in the header, because the alert renderer and `scripts/run-server.ts`
use it. The cookie is signed with `.session-secret` (created on first start,
never committed). `LOGIN_DISABLED=true` turns the login off for local work.

**Stack:** TypeScript + Node, NestJS (on Express) running through the SWC
loader, class-validator on request bodies, Playwright, Prisma 7 on SQLite
(`better-sqlite3` driver adapter). The front is plain HTML + JS, no framework, no bundler:
`public/index.html` + `public/app.js`.

```
src/
  scrapers/                  one folder per program; this is where scraping lives
    tap/tap.scraper.ts         AwardTool/TAP, live search
    tap/tap-calendar.ts        AwardTool/TAP, stored route calendar
    tap/tap-panorama.ts        AwardTool/TAP, Panorama search by region
    tap/tap-upgrade.ts         TAP economy-to-business upgrade price
    tap/tap-miles.ts           TAP Miles&Go on flytap.com, live day by day
    tap/tap-login.ts           TAP Miles&Go login and "Pay with Miles"
    seatspy/seatspy.scraper.ts SeatSpy (9 programs)
    aa/aa.scraper.ts           American
    latam/latam.scraper.ts     LATAM (calendar in R$ + confirmation in miles)
    smiles/smiles.scraper.ts   Smiles/GOL
    iberia/iberia.scraper.ts   Iberia (Avios)
    seatsaero/                 Seats Aero Partner API: reader, report, programs and airline map
  core/                      what every source uses
    common.ts                  rate limiter, date formatting, types
    chrome-session.ts          one Chrome per process (CDP or its own profile)
    session-pool.ts            reuses logged-in sessions across searches
    paths.ts                   every disk path comes from here
  outputs/                   what becomes a deliverable
    alerts.ts                  generates the alert image from the result
    spreadsheet.ts             CSV + Google Sheets (one tab per search)
  server/                    NestJS app
    main.ts                    boots the app; configure-app.ts wires the login, static files, filter and validation
    jobs/                      job state, SSE events, pool queue, cancel/answer
    search/                    POST /api/searches: picks the source in the registry and validates with its DTO
    sources/<source>/          one Nest module per source: session pool, DTO and runner
    alerts/                    POST /api/alerts
  cli.ts                     search from the terminal, no server
public/                      front (plain HTML + JS, no bundler)
docs/                        this document and the recon notes
scripts/                     recon, probes and setup (not part of the server)
fixtures/                    raw API responses, to work on a parser without spending requests
prisma/                      database schema
```

**Why this way:** one source per folder because that is the unit where work
happens. When Smiles changes its schema, everything that has to change is in one
place, and nothing in `core/` should need to know Smiles exists. Dependencies
only point inward: `scrapers/` and `outputs/` use `core/`, `server/` uses all
three, and `core/` imports nothing.

---

## 3. Storage

- **SQLite in `data/bot.db`** (Prisma, schema in `prisma/schema.prisma`). On
  every start the server compares the folders in `prisma/migrations` with the
  applied ones and runs `prisma migrate deploy` only when one is missing, so a
  pulled migration is in place before anything queries it without paying the
  `npx` start on every restart. Backup is copying that file.
  - `User`: one row per person, scrypt password hash.
  - `Search`: every search started, with who started it, its normalized request,
    status (`queued`, `running`, `done`, `partial`, `error`, `cancelled`) and the
    final result. Read through `GET /api/history` and `GET /api/history/:id`.
    Each row also keeps the card it belongs to (`groupId`, `groupLeg`,
    `groupArgs`, sent by the front as `group` on every leg), and
    `GET /api/history/groups/:groupId` returns all its legs: the Histórico's
    "Abrir" rebuilds the whole card from that without searching again. Rows from
    before 2026-10-08 have no card and cannot be opened.
    Results older than `SEARCH_RESULT_RETENTION_DAYS` (30) lose the payload and
    keep the row.
- **Identical searches.** Each source declares an `identity()`; with the
  source and the day in São Paulo it forms the search key. A request whose key
  is already running joins that job instead of starting another. With
  `reuseRecent: true` in the body, a finished, non-partial identical search from
  the last `SEARCH_REUSE_HOURS` (6) comes back as an already finished job. The
  front always asks for it and shows "Buscar de novo" on such a card, which
  repeats the search with `reuseRecent: false`. A card that joined someone
  else's job hides its stop button, so nobody stops another person's search.
- **Queue** (`QueueItem`, the Fila tab, `/api/queue`): a card queued from a
  form's "Adicionar à fila", to run now or from a set hour. The server keeps one
  queue per program (AwardTool, SeatSpy, Smiles, AA, LATAM with its three modes,
  Qatar), all side by side, each running one item at a time in order and
  waiting while a search from that program's tab runs. Until 2026-12-01 AA,
  LATAM and Smiles shared one lane because they share the real Chrome; the tabs
  already ran them at once, so the queue now does too. Each leg runs as an ordinary
  search of whoever queued it under the item's id as `groupId`, always with
  `reuseRecent: false`. So the card shows up live for everyone, the Histórico
  opens it, and the supervisor sees it as a running search. `nextLeg` lets a
  restart resume at the leg it cut; a leg past `QUEUE_LEG_MAX_HOURS` (4) is
  stopped. The TAP live search (now the Miles&Go one) is not queued: its form has no
  queue button yet. The front builds every leg from `LEG_BODIES_BY_SOURCE`, the same
  function "Buscar" uses.
- **Jobs in memory**: a `Map<jobId, {...}>` in the process. Restart the server
  and everything that was running is gone; the history marks those as errors.
- **The Histórico tab and the repeat warning** read `/api/history`, so they
  show everyone's searches with who ran them. The browser's `localStorage` now
  only keeps the last day's cards to restore them after a reload.
- **SeatSpy route map** in `data/seatspy-routes.json`: per airline, every
  origin with its destinations, read off SeatSpy's own search form (no credit).
  Each SeatSpy search refreshes its airline; `GET /api/seatspy/routes/:airline`
  reads a missing or week-old one, waiting for a free SeatSpy session. The
  form only uses it to advise; the search checks the live form itself.
- **Alert images on disk**, in `./alerts/<timestamp>-<class>/`.
- **Search log** in `./spreadsheets/buscas.csv`, one row per day found, and in
  Google Sheets when configured.
- What went to the group is recorded in the alert portal's Supabase, not here:
  see "Alert portal: Reenvios" below. **"Is this route cheaper than last
  month?" still cannot be answered**: the `Search` table keeps the results, but
  nothing reads them for that yet.

---

## 4. Where manual work still comes in (this is where it hurts)

End to end, today:

1. **I decide which routes to search** and type them one by one. There is no
   list of monitored routes; it is memory and feeling.
2. **I trigger each search by hand.** One form at a time, per cabin. A
   round-trip sweep of one cabin takes ~2–4 min; a work session is dozens of
   them.
3. **I read the result and decide what becomes an alert.** No criterion in code.
   Each leg shows a "Busca anterior" line: the same source and pair's last
   finished search from another card (`GET /api/history/:id/previous`), with its
   lowest value per cabin, why an empty cabin was empty, and which request fields
   changed (ceiling, period, programs…). Comparing is still my call.
4. **I click "generate alert"** per cabin, **download the images**, open
   WhatsApp and **forward them to the group** with the caption. That is 100%
   manual.
5. **The LATAM alert takes its price from the miles confirmation**: without a
   confirmed pair there is no button, since a card without the points number
   would carry a blank price.
6. **Session maintenance:** when AA or LATAM start blocking, I run
   `scripts/import-cookies.sh <domain>`, which copies that domain's cookies from
   my everyday Chrome into the bot's profile.
7. **What was sent only counts if someone marked it.** The Reenvios tab lists the
   portal routes with no recorded send in the last N days, but it only knows the
   sends marked in the portal ("Baixar PNG + marcar enviado") or in the bot
   ("Marcar como enviado" under a generated alert). An alert forwarded without
   either does not exist for it.

**Where the biggest gain is, as I read it:** steps 1, 2 and 4. A route list +
scheduled sweep + comparison with the previous round would turn this into "in
the morning there is a folder with the alerts worth sending, I review and
forward".

---

## 5. How the alert is generated (the part already automated)

There is a second repository, `vcc-alertas-portal` (React + Vite), the alert
image generator the team uses by hand. Instead of reimplementing the card layout
in the bot, and ending up with two templates drifting apart, the bot **reuses
the portal**:

- the bot's server serves the portal's `dist/` under `/portal`;
- the portal gained a public `?render` page, which builds the card from a JSON
  serialized in the URL hash (no Supabase, no login);
- `alerts.ts` opens that page in a headless Chromium, screenshots the
  `#render-card-N` elements and reads the ready WhatsApp caption.

```ts
const url = `${baseUrl}/portal/?render#dados=${encodeURIComponent(JSON.stringify(route))}`;
// ... screenshot of #render-card-0, -1 ... + #render-combo (outbound+return combinations)
// file name identical to the portal's manual download: alerta-GRU-MIA.png
```

The `dados` hash key and the fields inside it are the portal's contract and stay
in Portuguese.

Result: the bot's alert comes out identical to the one made by hand, with the
same file name. **Only the forwarding is still manual.**

---

## 6. What breaks, and how I find out

I find out **by looking**: the card turns red or the result looks odd. There is
no structured logging, no metrics, no failure alerting. What exists is
`console.log` in the server terminal and a partial-result notice on the card.

By frequency:

1. **American's anti-bot (Akamai).** The most expensive problem of the project.
   The ladder I worked out empirically: Playwright's Chromium → 403 right away;
   real Chrome with the automation flag hidden + warming up on the home page →
   passes; a request made outside the browser → 403 (the TLS is not Chrome's);
   `fetch` from inside the page → 200. And the final root cause: **Akamai blocks
   any browser that does not have its cookies**, even a clean Chrome with no
   automation at all. Hence the cookie import script.
2. **Session/cookie expiring** (mostly LATAM). Symptom: the miles confirmation
   step fails. Fix: import the cookies again.
3. **LATAM screenshot failing** (the fare panel closes when the page scrolls).
   It used to cost me the whole search; today there is a layered fallback, so
   the screenshot can fail while the dates (the expensive part) survive.
4. **Stale server in memory.** It caught me twice: the front files are read from
   disk on every request, so an interface change shows up immediately, but the
   server and scrapers kept the old code. I would see the new field on screen
   and it silently did nothing. Mitigated with `node --watch` + showing in the
   result the value that was actually applied.
5. **A route that does not exist on the source.** It used to hang until a
   timeout; today it answers right away with an error naming the airline and
   the route.

The class of bug I fear: **a failure that looks like an empty result.** I found
one on AA: status 400 means both "this month is not on sale yet" and "your
request is wrong", and the code handled both the same way. A refused request
would stop the sweep at the first month and come out as "no availability", with
no error at all. Fixed by reading the reason in the response body.

---

## 7. Code that shows the structure

**Common output type** (`src/core/common.ts`): what makes every source fit the
same front and the same alert generator:

```ts
export type ReportSection = {
  min: number | null;
  max: number | null;
  days: FormattedDay[];       // chronological
  text: string;               // "Ago 2026: 07 (9), 25 (3)"
  unit?: "K" | "BRL";         // LATAM in cash; absent = miles
};
```

**AA extraction**: the calendar does not depend on session state, so the year
can be swept by changing only the date:

```ts
const result = await page.evaluate(async (body) => {
  const response = await fetch("/booking/api/search/calendar", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: response.status, text: await response.text() };
}, calendarRequestBody(params, departureDate));
```

**LATAM in two phases**: the cash calendar is cheap (6 requests cover the year,
each response brings 2 months in both directions) and is used to find
candidates; only the best outbound/return pair is confirmed in miles with a real
search, which produces the screenshot. The premise is that a flight cheap in
cash is cheap in miles.

**Session pool**: each source has a pool that reuses the logged-in session
across searches, because logging in again for every search is slow and draws
the anti-bot's attention. An idle session also costs: a SeatSpy one measured
here sits at ~450 MB idle, and the server stays up for days. So a slot closes
its session after `IDLE_MINUTES` without use and recreates it on the next
search; reopening costs ~6s (launch + login), paid once per burst. AA, LATAM and
Smiles share a single Chrome, so for them idleness only closes the tab.

---

## 8. Configuration keys (names only)

See `.env.example` for the full list.

```
LOGIN_URL, EMAIL_ACCOUNT, PASSWORD_ACCOUNT        # AwardTool
SEATSPY_LOGIN_URL, SEATSPY_EMAIL, SEATSPY_PASSWORD
BOT_AUTH_USER, BOT_AUTH_PASS                      # machine credential (alerts, supervisor)
SEED_USERS                                        # people's users, created on start if missing
LOGIN_DISABLED                                    # true turns the login off (local only)
SEARCH_REUSE_HOURS, SEARCH_RESULT_RETENTION_DAYS  # identical-search reuse and history size
QUEUE_LEG_MAX_HOURS                               # a queued leg running longer is stopped
*_CONCURRENCY                                     # simultaneous jobs per source
IDLE_MINUTES                                      # closes an idle session (0 turns it off)
*_SEARCH_INTERVAL_MS                              # rate limiter
SMILES_PARALLEL                                   # Smiles calls in flight in a sweep (1)
SMILES_MAX_INTERVAL_MS                            # slowest Smiles pace after repeated blocks (60 s)
AA_CHROME_PROFILE, AA_CDP_PORT                    # the bot Chrome's profile/port
PORTAL_SUPABASE_URL, PORTAL_SUPABASE_KEY          # the alert portal's Supabase (Reenvios)
PORTAL_EMAIL, PORTAL_PASSWORD                     # a person's portal login, typed by that person
PORTAL_DIST_DIR                                   # another portal build for the alerts (../vcc-alertas-portal/dist)
SEATS_AERO_API_KEY                                # Seats Aero Partner API (shared quota with the portal)
SEATSAERO_MAX_TRIP_CALLS, SEATSAERO_MAX_CLUB_CALLS # /trips calls per leg: airline check (30), Smiles club price (40)
```

## Alert portal: Reenvios

The team mostly sends alerts from the portal, not the bot, so what was sent
lives in the portal's Supabase: `routes` (every route the team watches, with
`last_sent_at`) and `alertas_enviados` (one row per send, from 2026-10-07). The
Reenvios tab (`GET /api/portal/resend?days=7`) reads both live and lists the
active routes whose last send is older than N days, with the routes that have
no send at all kept apart. "Marcar como enviado" under a bot alert
(`POST /api/portal/sent`) writes a row to `alertas_enviados` and moves
`last_sent_at` forward on the matching routes, so the portal's own Pendentes
tab agrees.

What bit while building it:

- **The publishable key alone reads nothing, without failing.** RLS answers
  `routes` with 200 and 0 rows and `alertas_enviados` with 401. The bot logs in
  with a person's portal user (`PORTAL_EMAIL`/`PORTAL_PASSWORD`); nobody here
  has admin access to create a dedicated one. Zero routes is treated as an
  error, never as an empty portal.
- **Last send is the later of two places.** "Marcar como enviado" in the portal
  only sets `last_sent_at`; the download logs a row and sets the column, and the
  two sometimes disagree in both directions.
- **The portal has duplicate routes** (same airports, airline and cabin: 77
  keys on 2026-12-01). They count as one entry, or sending one copy would leave
  the other looking forgotten.
- **A bot send is matched by the portal's own naming** (`portalRoute` in
  `src/outputs/alerts.ts`): airline and cabin as the alert card shows them. A
  bot alert with no such portal route is logged with `route_id` null.
- **"Buscar de novo" opens the program's tab prefilled; it does not queue.**
  Queueing would mean picking ceilings and periods for the person. Airlines no
  tab searches (Azul, JAL, Lufthansa…) get "Sem aba no bot".
- **The Smiles queue is the exception** (decided on 2026-12-05): a route whose
  last alert had a Smiles value gets "Smiles na fila", and the tab can queue
  every shown stale route at once. Each is a guided Smiles search with that
  value as the ceiling of the route's cabin (the top of the range when the
  alert showed one, `milesMax`), at the Fila tab's hour. A route already
  waiting in the Smiles queue is not queued twice. On 2026-12-05, 166 active
  routes had a readable Smiles value; one was in Avios and is left out.

**Is it worth resending?** Each entry carries a verdict on its dates
(`src/server/portal/route-dates.ts`), and the tab filters by it, by airline,
program and airport:

- **Pronto**: every leg with dates still has one ahead, and the Seats Aero
  worker (`last_search_at`, written whenever it refreshes the route's dates)
  ran in the last 7 days.
- **Conferir**: dates ahead, but that search is older or never ran, or one leg's
  dates all passed. Search again before sending.
- **Vencido**: every date already passed. **Sem datas**: nothing typed.
- **Ilegível**: a date line the reader cannot take, shown with the line itself
  so someone fixes it in the portal.

What bit while building it:

- **Most dates are old.** On 2026-12-01, of 693 active routes: 108 ready,
  411 to check (314 never searched by the worker), 88 expired, 76 with no dates,
  10 unreadable. Resending as is would put departed flights in the group.
- **The reader follows the portal's `parseDates`** (vcc-alertas-portal,
  `src/aiParser.js`): 📆 prefixes, `MAR/27`, English months, `07 (4+)`,
  `12 (?)`, days split by spaces. Where the portal silently drops a line it
  cannot read, the bot reports it: the dropped line could be the only date
  ahead. Off-peak and partner texts (`*_offpeak`, `*_parceira`) count too.
- **"Today" is São Paulo's**, and a date for today no longer counts.
- **The bot's own search of the pair never makes a route ready**: it matches
  only the airports, so a LATAM search would vouch for a Qatar route.
- **`programas[].miles` is text in most rows and a number in old ones**, and
  can be empty. Programs are shown and filtered, never ranked by miles: the
  units differ (milhas, pontos, Avios).

## Seats Aero

The tab for the airlines no other tab searches. One job per direction, like
Qatar, so the queue (its own `seatsaero` lane), the history pairs and the live
feed treat it like the rest. Each leg is one `/search` call: origin,
destination, cabin, the checked programs, direct flights only, a year ahead.
The "session" in its pool is just an `AbortController`, so stopping cancels the
call in flight.

- **Programs and airlines** live in `src/scrapers/seatsaero/seatsaero-programs.ts`
  and reach the front through `GET /api/seatsaero/options`. Choosing the
  operating airline checks its programs (the portal's `CARRIER_TO_SOURCES`, plus
  the airline's own program where the API serves it: azul, iberia, jal, latam,
  saudia, singapore, turkish) and keeps only the dates that airline flies
  (`JDirectAirlines` and its siblings).
- **Results are one section per program**, each with its own price, and one
  alert button per program; the alert names the program and takes the airline
  from the dates' operating carrier, as with Smiles.
- **What a result leaves out is said, not hidden**: days whose data is older
  than the age limit (48 h by default), days of another airline, days over the
  ceiling. Each count shows as a notice on the card.
- **Zero seats or zero miles on an available day are unknown**, shown without a
  number, never as 0.
- **Smiles shows the Clube Smiles price.** `/search` and `MileageCost` carry
  the fare without the club, about 5.5 % above it and rounded to the thousand
  (measured 2026-12-07 on GRU→YYZ: 0 of 429 day/cabin pairs matched the Smiles
  tab, 400 were higher). The day's `/trips` detail has the club fare in
  `OptionalPrices.SMILESCLUB.MileageCost`, equal to what smiles.com.br shows
  (83,200 economy and 430,800 business on 2026-12-10). So every Smiles day
  costs one `/trips` call, cheapest days first, up to `SEATSAERO_MAX_CLUB_CALLS`
  (40) per leg; the rest is declared partial, never shown at the other price.
  The portal-values card still shows the price without the club: it is one
  call for every program, and the club price would cost one call per day.
- **Reenvios** gives "Buscar no Seats Aero" to every route whose airline has no
  tab but is in the airline map; it fills the tab, it does not search.
- **Portal recipes** (`prompts` table: route, programs, ceilings) are read
  live with the resend list. A route with a recipe gets "Receita no Seats
  Aero", even when it has a tab of its own. Since 2026-12-05 the tab is filled
  the way the portal's search joins them: every recipe of the route, the union
  of their programs, each program with its highest ceiling per direction
  (`maxMilesIda`/`maxMilesVolta`, falling back to `maxMiles`). The tab takes one
  ceiling, so it gets the highest, or none when a program has none, and the
  notice lists each program's own ceiling when they differ. Connecting-flight
  routes (`conexao_via`) are still searched direct, below.

What bit with the recipes:

- **Read the portal from `origin/main`, not the local checkout.** The local
  `vcc-alertas-portal` sits on another branch weeks behind; it said the Seats
  Aero search was direct only and ignored `maxMilesIda`/`maxMilesVolta`. The
  deployed function (`supabase/functions/seats-aero-search`, read on
  2026-12-01) does more; the bot now matches the first two points:
  - it searches with **every** recipe of the route, the union of their
    programs, not only the newest;
  - each program gets a **ceiling per direction**: `max_miles_ida` /
    `max_miles_volta`, falling back to `max_miles` (the highest across
    recipes, none if any recipe has none);
  - a route with `conexao_via` searches connecting flights
    (`only_direct_flights=false`, `include_trips=true`, `carriers=<IATA>`) and
    keeps a trip only when all its flights are the route's airline (or the
    route's `conexao_parceira`), with exactly one connection at one of the
    listed airports; partner flights sold under the airline's number (QR4000+)
    go to `datas_*_text_parceira` and get ◆ on the alert;
  - stale cut at 48 h, widened to 72 h when fewer than 5 dates come back;
  - `dry_run: true` (with `route_id`, or `rota_teste` for no route) returns the
    date texts and writes nothing.
- **The ceiling is free text in the recipe.** `""` or absent means none; values
  under 1,000 (`"90"`, `"108"`) are most likely thousands typed short, so the
  bot does not apply them and says so.
- **Recipe names are free text, `routeId` is the truth**: one recipe named
  "MAD-DOH" points at the LAX-PPT route. Three point at deleted routes.
- **GRU-FCO "Swiss"** is a route via Zurich: direct business on 2026-12-01 was
  all ITA (62 days) and LATAM (4). Searched direct, the bot's airline filter
  drops them; searched with connections, Swiss via ZRH had 115 days.

## Seats Aero: recon (2026-12-01)

Planned as the source for the airlines no tab searches (221 of 693 active portal
routes: Azul, JAL, Air Canada, Emirates, Lufthansa, United, Turkish…). It is an
official API (`https://seats.aero/partnerapi/`, header `Partner-Authorization`,
key `SEATS_AERO_API_KEY`), so no browser. The portal already calls it from a
Supabase Edge Function (`vcc-alertas-portal/supabase/functions/seats-aero-search`)
with the same key, so **both share one quota**. Responses in
`fixtures/seatsaero-*`.

- **Quota: 1,000 calls a day**, `x-ratelimit-limit` / `-remaining` / `-reset`
  (seconds) on every response; it resets at 00:00 UTC (21:00 in São Paulo).
- **`/search` is cached availability, one row per day per program**, with the
  four cabins side by side (`Y`/`W`/`J`/`F` + `Available`, `RemainingSeats`,
  `MileageCost`, `TotalTaxes`, `Airlines`, `Direct`, each also as `Direct*` and
  `*Raw`). `UpdatedAt` says how old the row is. `cabin=business` returns only
  the days with business available.
- **The operating carrier comes per cabin** (`JDirectAirlines: "LH"`): a
  "Lufthansa" alert can be held to LH flights. The portal does not check it.
- **Pagination is `cursor` + `skip`.** The cursor stays the same across pages;
  sending only the cursor returns the first page again. The portal's function
  sends only the cursor, so a search over 1,000 rows would repeat page one.
- **An unknown source is not an error on `/search`**: 200 with 0 rows, the same
  as no availability (`sources=united,notaprogram` silently keeps United only).
  `/availability` does answer 400 `invalid or missing source parameter`. The bot
  must check sources against the known list before searching.
- **An unknown airport is 200 with 0 rows too.**
- **Sources that exist** (probed one by one on `/availability`): aeromexico,
  aeroplan, alaska, american, azul, british, delta, emirates, ethiopian,
  etihad, eurobonus, finnair, flyingblue, iberia, jal, jetblue, latam,
  lifemiles, lufthansa, qantas, qatar, saudia, singapore, smiles, turkish,
  united, velocity, virginatlantic. **Not served:** tap, aegean, ana, cathay,
  korean, connectmiles. The portal's list misses azul, latam, iberia, turkish,
  singapore, eurobonus, saudia and jal, which is why its recipes with `azul` or
  `latam` were refused there.
- **What not to carry over from the portal's function**: unknown cabin becomes
  business, missing seats become 0, a row without `UpdatedAt` passes as fresh,
  and the freshness limit widens on its own from 12 h to 72 h when few dates
  come back.

## AA: calendar code 309

`POST /booking/api/search/calendar` answers **HTTP 200 with `error: "309"` and
`calendarMonths: []`** when there is no award that month for the route. It is
missing data, not a failure: measured on 2026-09-25 with HEL→NRT business, where
September to January give 309 and July 2027 gives 23 days at 75,000.

Treating it as an error made the sweep give up after three months in a row and
return "no availability" for the whole year on a seasonal route.

## Front design tokens

The front follows airport wayfinding signage (tokens in `public/styles.css`):

- Palette: background `#eff1f0`, surface `#ffffff`, ink `#1b1f23`, soft ink
  `#545c65`, lines `#d5d9dc`, sign yellow `#ffcc00` (also the favicon, a
  departures sign), error `#c8102e`. Light theme only.
- Type: Barlow (interface) and Barlow Semi Condensed (dates, codes, numbers,
  always `tabular-nums`), self-hosted in `public/fonts/` (OFL). The login page
  loads them before the session exists, so `src/server/auth/auth.ts` allows
  `/fonts/*.woff2` by a strict pattern, never by prefix.
- The yellow only marks "where": the route plate of a search card and the open
  tab. Cabins are ruled columns colored by cabin, not boxes. No emoji, no
  entrance animations, no " · " joins on screen (clipboard texts keep theirs).
