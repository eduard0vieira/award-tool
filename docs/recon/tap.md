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

## 2. The cash answer already carries the connections

`data.listOutbound` held 32 itineraries: 11 with one stop (GRU-LIS-FCO) and 21
with two (GRU-GIG-LIS-FCO, GRU-REC-LIS-FCO, GRU-CNF-LIS-FCO...), every segment
`carrier` TP. Each itinerary has `idFlight`, `duration` (minutes),
`numberOfStops`, `relateOffer[]` and `listSegment[]` with `departureAirport`,
`arrivalAirport`, `departureDate`, `arrivalDate`, `carrier`, `flightNumber`,
`operationCarrier`, `equipment`.

`data.offers.listOffers[]` holds the fares: `idOffer`, `outCabin` and
`groupFlights[]`, which ties each offer to itineraries (`idOutBound`) with the
seats left (`seatOutBound`, 9 is the cap).

Whether the miles answer has the same shape, and where the miles price sits
(cheap-flights read `totalPoints.price`), is still to be seen on a real
response.
