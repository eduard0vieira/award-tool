# TAP Miles&Go on flytap.com

Recon of the direct source, to search TAP awards live with connections again
(the AwardTool route only brings stored data). Measured on 2026-12-05 and
2026-12-06 from the Mac, GRU→FCO on 2027-03-15, in the bot's visible Chrome.

## 1. A miles search needs a signed-in account

The results page (`booking.flytap.com/booking/flights/deeplink?...`) gives every
visitor an anonymous token (`sessionStorage.token`, scope `ROLE_ANONYMOUS_USER`)
and searches in cash with it:

`POST /bfm/rest/booking/availability/search?payWithMiles=false&starAlliance=false` → 200

The same call with `payWithMiles=true` and the anonymous token is refused by the
WAF: HTTP 429 with an HTML page "ACCESS DENIED. This request was blocked by our
security services", not JSON. It was refused both ways tried:

- a hand-built `fetch` from inside the page, with the cheap-flights body
- the site's own request, intercepted and flipped to `payWithMiles=true`, so the
  headers (Dynatrace `traceparent`/`tracestate`) and the full body were the
  site's

So the anonymous path cheap-flights used in 2025 is closed. On the page, ticking
Pay with Miles opens the login form (`input#login`, a password field and
`button.login-action`). A 429 here means "refused", never "no availability".

## 2. Signed in, the miles answer

Signed in, the site sends exactly the cheap-flights body (`market: "US"`, taxes
in USD, `cabinClass: "E"`) and gets 200 JSON. Saved in
`fixtures/tap-miles-gru-fco.json`.

**Fewer itineraries than in cash.** The same GRU→FCO day had 32 itineraries in
cash (11 via LIS, 21 with a Brazilian feeder: GIG, REC, CNF, BSB, FOR, NAT, FLN)
and 11 in miles, all GRU-LIS-FCO. The feeders are not sold with miles that day.

Shape:

- `data.listOutbound[]`: `idFlight`, `duration` (minutes), `numberOfStops`,
  `relateOffer[]`, `listSegment[]` (`departureAirport`, `arrivalAirport`,
  `departureDate`, `arrivalDate`, `carrier`, `flightNumber`,
  `operationCarrier`). Dates carry a `Z` but are the airports' local times:
  TP88 GRU 23:15 → LIS 12:10 is a 9h55 flight only read that way.
- `data.offers.listOffers[]`: `outCabin` Y or C, `outbound.cabin[]` one per leg
  (`Economy`, `Executive`), `outbound.rbd[]`, `outbound.fareFamily[]`
  (`AWBASIC`, `AWEXECU`), the miles in `totalPoints.price` and the taxes in
  `totalPrice.tax` + `totalPrice.obFee` (USD).
- `groupFlights[]` ties an offer to itineraries (`idOutBound`) with the seats
  left on that itinerary (`seatOutBound`, 9 is the cap) and `lastSeatOutBound`.
  The same itinerary sits in one Y offer and one C offer.
- On GRU→FCO 2027-03-15: Y from 38,000 (several price levels: 38, 60, 74, 89K),
  C 175,000. Over 20 days of March 2027 C swung between 135, 175 and 270K.

**A 7-day panel comes with every answer.** `data.outPanel.listTab[]` has the
asked day and 3 on each side: `date` (ddmmyyyy), `available` and
`totalPoints.price`, the cheapest miles of that day in any cabin, so economy in
practice. Sending `cabinClass: "C"` changes neither the panel nor the offers.
Business needs the day itself.

**No itinerary is an error body, not an empty list.** A day outside the schedule
(2027-12-20) answers HTTP 200 with `status: "400"`, `data: null` and
`errors: [{code: "931", desc: "NO ITINERARY FOUND FOR REQUESTED SEGMENT 1"}]`
(`fixtures/tap-miles-no-itinerary.json`). A sold-out day inside the schedule has
not been seen yet.

## 3. Star Alliance mode

`starAlliance=true` prices on the Star Alliance chart, much dearer: Y 85,000 and
C 130,000 on the same GRU→FCO days, still TP via LIS. It adds partner legs to
the connections: GRU→FRA on 2027-03-15 brought TP to LHR and then LH917
(`fixtures/tap-miles-gru-fra-star.json`). Nothing nonstop on a partner.

## 4. Pace

From a signed-in tab, a `fetch` with the token captured from the site's own
miles request (`authorization`, `x-dtpc`, `accept`, `content-type`) answered 20
days in a row, one every ~7 s (2 s answer + 5 s pause), without a refusal
(2026-12-06). One data point, not a quota. A request with `cabinClass: "B"`
never answered at all: every call needs a timeout.

The limit is DataDome, not the token. The token is `ROLE_ANONYMOUS_USER` even
signed in (the login lives in cookies) and lasts 300 min. The refusal is HTTP
401 with `{"url": "https://geo.captcha-delivery.com/captcha/..."}`
(`fixtures/tap-miles-captcha.json`):

| run (2026-12-06) | answered before the captcha |
|---|---|
| 1 at a time, ~7 s apart | ~27 days (~3 min); body not saved, same 401 |
| 3 at a time, no pause (the cheap-flights pace) | 48 days in 32 s |

So the cheap-flights pace no longer gets through, and neither pace covers a
year (355 requests) in one session.

Once flagged, the profile stays flagged: an hour after the parallel run the
results page itself loaded the captcha in an iframe (`geo.captcha-delivery.com`)
and even the cash search answered 401. The source then waits
`TAP_CAPTCHA_WAIT_MS` (5 min) for a person to solve it in the bot window.

## 5. The source (`tap-miles`)

- Opens the results page, turns on Pay with Miles, signs in from `.env` when the
  form shows, and takes `authorization` from the site's own miles request. That
  request answering JSON (not the WAF page) is the proof of login; no form on
  screen is not.
- Builds each day's body itself, the exact one above with `market: "US"`. The
  site once sent its miles search with `market: "BR"` and every replay of it
  came back `status 400`, code 41101 "Invalid FlightSearch data", field market,
  expected US (2026-12-06).
- One day per request, 5 s apart (`TAP_MILES_INTERVAL_MS`), over a window
  that fits the captcha budget: from tomorrow (or `from`) for 20 days by
  default, 45 at most. A round trip spends it twice. HTTP other than 200 or the WAF page ends the sweep and the rest is
  declared failed, the captcha included; the same body error 3 days in a row
  too. Codes 931 (out of schedule), 977 (no seat left) and 866 (no miles fare)
  are days with no availability.
- Business only when every leg of the offer is `Executive`.
- The login form came back several times on 2026-12-06, within an hour or two
  of signing in.

## 6. Tools

- `scripts/recon-tap-miles.ts`: opens the results page in the bot's profile
  (`AA_CHROME_PROFILE=~/.chrome-bot-tap`), turns on Pay with Miles, signs in
  with `TAP_EMAIL`/`TAP_PASSWORD` when asked and saves every `bfm/rest` call.
- `scripts/measure-tap-miles.ts`: days in a row from the saved session; stops
  at the first refusal and if the login form shows up. `TAP_BATCH=3` sends that
  many days at once.
