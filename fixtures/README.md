# Fixtures

Raw API responses, saved byte for byte, with no parsing and no transformation.

They let you work on a parser without spending requests. That matters on Smiles,
where the budget per IP is limited and every test search burns part of it (see
the 406 in `docs/CONTEXT.md`).

| file | source | how to regenerate |
|---|---|---|
| `smiles-real.json` | Smiles, GRU→MIA search | `npx tsx scripts/recon-smiles.ts` |
| `smiles-real-congener.json` | Smiles, a day that also brings congener airlines | saved by hand from a real response |
| `smiles-452-date.json` | Smiles, 452 for a date outside the sale window | saved by hand from a real response |
| `smiles-452-airport.json` | Smiles, 452 for an unknown airport | saved by hand from a real response |
| `smiles-452-upstream-503.json` | Smiles, 452 wrapping a 503 from its search backend | saved by hand from a real response |
| `smiles-452-flightlist.json` | Smiles, 452 for a crash inside its search service, gone when asked again | saved by hand from a real response |
| `smiles-406-budget.json` | Smiles, 406 from the Akamai edge when the IP is over its budget (`clientIP` anonymized) | `npx tsx scripts/measure-smiles-budget.ts GRU CUN` |
| `azul-real.json` | Azul, one date, called by the site itself | `npx tsx scripts/recon-azul.ts` |
| `azul-real-multidata.json` | Azul, six dates, hijacked call | `BATCHES=6 npx tsx scripts/recon-azul.ts` |
| `iberia-real.json` | Iberia, day availability | `npm run recon:iberia` (logged-in session) |
| `iberia-real-plus1.json`, `iberia-real-plus30.json` | Iberia, the same route 1 and 30 days later | `npm run recon:iberia` (logged-in session) |
| `iberia-monthly-0.json` | Iberia, monthly calendar | saved by hand from a real response |
| `iberia-availability-gru-fco-connection.json` | Iberia, day availability for GRU→FCO on 2026-12-12: three British Airways connections via London, a route the calendar does not price | `npx tsx scripts/recon-iberia-connection.ts GRU MAD FCO 2026-12-12` (logged-in session) |
| `iberia-availability-gru-fco-2027-02-10.json` | Iberia, day availability for GRU→FCO on 2027-02-10: a LATAM nonstop in business and LATAM + Iberia connections via Rio, Lisbon and Madrid, with no price | `npx tsx scripts/drive-iberia.ts GRU FCO 2027-02-10` (logged-in session) |
| `iberia-fare-gru-fco-connection-economy.json` | Iberia, `/fare` for slice 5 of that day (GRU→GIG→MAD→FCO in economy): 53,250 Avios + 118.50 USD and the Avios & Money options | the same session, after picking a fare on every leg |
| `iberia-fare-gru-fco-direct-business.json` | Iberia, `/fare` for slice 1 (LATAM nonstop in business): 153,500 Avios + 29.40 USD | the same session, the call replayed from the page |
| `tap-miles-gru-fco.json` | TAP Miles&Go, signed-in miles search GRU→FCO on 2027-03-15: 11 itineraries via LIS, Y and C offers | `npx tsx scripts/recon-tap-miles.ts GRU FCO 2027-03-15` (bot profile) |
| `tap-miles-gru-fra-star.json` | TAP Miles&Go, `starAlliance=true` GRU→FRA on 2027-03-15, with a LH leg via LHR | `npx tsx scripts/measure-tap-miles.ts GRU FRA 2027-03-15 1 5000 star` |
| `tap-miles-no-itinerary.json` | TAP Miles&Go, error 931 for a day outside the schedule | `npx tsx scripts/measure-tap-miles.ts GRU FCO 2027-12-20 1` |
| `tap-miles-sold-out.json` | TAP Miles&Go, error 977 GRU→FCO on 2027-01-02: flights listed, no seat left | `TAP_BATCH=3 npx tsx scripts/measure-tap-miles.ts GRU FCO 2027-01-02 60 0` |
| `tap-miles-no-fare.json` | TAP Miles&Go, error 866 GRU→FCO on 2027-01-06: flights listed, no miles fare | same run |
| `tap-miles-captcha.json` | TAP Miles&Go, HTTP 401 DataDome captcha after 48 days at 3 in parallel (ids redacted) | same run |
| `latam-redemption-options-real.json` | LATAM, the 4 miles+cash combinations of a round-trip pair | `npm run recon:latam GRU JNB <outbound> <return>` (logged-in session) |
| `seatspy-route-options.json` | SeatSpy, not an API response: the airport options of the search form as the scraper reads them (`key`, `iata`, `iatas`, `title`), after picking the airline and GRU | `npx tsx scripts/recon-seatspy-routes.ts AF GRU MAD` and `IB GRU MAD` (logged-in session, no credit spent) |
| `seatspy-route-map-AF.json` | SeatSpy, not an API response: every Air France origin in the search form's `#outbound` options with its `destinations`, as the page holds them (DOM references removed) | `ROUTE_MAP=1 npx tsx scripts/recon-seatspy-routes.ts AF GRU MAD` (logged-in session, no credit spent) |
| `awardtool-route-calendar-GRU-LIS.json` | AwardTool, `routes_calendar_v2` for GRU-LIS (every program, one year), still in its `ciphered_data` wrapper (base64 of zlib) | `npx tsx scripts/recon-awardtool-calendar.ts GRU-LIS fixtures` (logged-in session) |
| `awardtool-panorama-BR_2-EUMAJOR_1.json` | AwardTool, the first 2-day `routes_data_v2` response of a Panorama search from Brazil to Europe, TAP only, still in its `ciphered_data` wrapper | `npx tsx scripts/recon-awardtool-panorama.ts BR_2 EUMAJOR_1 2026-12-01 fixtures` (logged-in session) |
| `google-flights-calendar-GRU-JFK.txt` | Google Flights, `GetCalendarPicker` for GRU⇄JFK, business, LATAM only, 7-day round trips, Jan–Feb 2027, raw batch format | replay of the page's own call with a 2-month range (see `src/scrapers/google-flights/google-flights.scraper.ts`) |
| `google-flights-calendar-refused.txt` | Google Flights, the same call refused for a 12-month range | same, with a 12-month range |
| `portal-routes.json`, `portal-sent-alerts.json` | Alert portal's Supabase, `routes` and `alertas_enviados` read with a portal login: a subset of real rows (duplicates, inactive, never sent, log rows without a route), user UUIDs anonymized | saved by hand from a real read (`/rest/v1/<table>?select=*`) |
| `portal-route-dates.json` | Alert portal's `routes`, one real row per date-text variant the bot must read: ready, emoji lines, `MON/YY`, `(4+)`, bare days, inbound only, off-peak, a leg expired, all expired, no dates, and a typo the portal itself cannot read (`26 (2,2,2)`); `created_by` anonymized | saved by hand from a real read on 2026-12-01 (`/rest/v1/routes?select=*`) |
| `portal-recipes.json` | Alert portal's `prompts` (Seats Aero search recipes), one real row per shape: a plain ceiling, an empty one, none at all, an unclear `"108"`, per-leg values the portal no longer reads, and two recipes on the same route; `created_by` anonymized | saved by hand from a real read on 2026-12-01 (`/rest/v1/prompts?select=*`) |
| `seatsaero-search-*.json`, `seatsaero-availability-bad-source.json` | Seats Aero Partner API: GRU→FRA business direct for a year (Aeroplan, United, LifeMiles), two pages of 5 (`cursor` + `skip`), an empty result, Azul VCP→FLL, a search with an unknown source (200, empty) and the bulk endpoint's 400 for it | saved by hand from real calls on 2026-12-01 (`/partnerapi/search`, `/partnerapi/availability`) |
| `seatsaero-trips-gru-yyz-smiles.json` | Seats Aero `/trips` for GRU→YYZ on Smiles, 2026-12-10: 27 itineraries, each with `OptionalPrices.SMILESCLUB` (83,200 economy, 430,800 business, as smiles.com.br showed) | one call on 2026-12-07 (`/partnerapi/trips/{id}`) |

## Rule before committing a new fixture

Check before adding one:

- no token, cookie, `Authorization` or API key (the scripts save only the
  **response** headers, never the request ones);
- no client data (name, CPF, e-mail, loyalty number, booking).

If the response carries any of these, it stays out of git. The screenshots in
this folder come from logged-in sessions and are ignored for that reason.
