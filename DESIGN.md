# Design notes

The decisions that shaped Departure Brief, and what each one cost.

## 1. Report, don't decide

The first version produced a GO / NO-GO verdict. I took it out. A tool
can't know what the pilot knows — their currency, the aircraft, how the day
feels — and a confident "GO" invites someone to stop reading. Now the only
summary is the flight category (VFR / MVFR / IFR / LIFR), which is a
classification of ceiling and visibility, not an opinion. Everything else is
a finding with an attention level:

- **alert** — a limit crossed in the prevailing forecast or the current
  observation
- **caution** — the same limit crossed inside a TEMPO, PROB or an in-progress
  BECMG, because that product is less certain
- **routine** — checked, and fine

Findings are ranked so the important ones come first. Nothing is ever
dropped.

## 2. Decoders: hand-written, total, and span-annotated

METAR and TAF are small grammars with a long tail of regional quirks. I
wrote the decoders by hand rather than using a library, for two reasons:

- **Spans.** Every decoded value carries the character range it came from.
  That is what lets the UI highlight the exact text behind a finding, and
  what lets a test assert that every token in a report is claimed exactly
  once.
- **Totality.** A decoder never throws. Anything it doesn't understand comes
  back as an explicit "unparsed" span instead of being silently dropped.
  Keeping it was only half the job: for a while the rules read only what
  was decoded, so a TAF whose change group had a mistyped time
  (`FM52000`) lost that group's weather without a word. Now any unread
  text in a report's body becomes a caution in the briefing, quoted and
  highlighted in the report, so the pilot reads it themselves.

I drove it with a corpus of 8,000 real reports and a script that lists the
unparsed tokens by frequency. Under 0.3 % remain, mostly rare remarks.

## 3. Storage: append-only and content-addressed

Every raw report is stored verbatim and named by the SHA-256 of its bytes.
Decodings are stored per decoder version, so improving a decoder never
rewrites history. Every report also records when it was first fetched. A
briefing is assembled "as known by" an instant, and the briefing itself is
hashed. Re-running a briefing for the same instant reproduces it byte for
byte, which is what makes the "what changed since you last looked" diff
meaningful.

The store has two implementations, Postgres and in-memory. One contract
test suite runs against both.

## 4. Resolving a route in time

A forecast is only useful for the time you'll be at a place. The resolver
computes an ETA for each waypoint, then picks the TAF period that governs
it: the prevailing conditions, plus any TEMPO or PROB groups overlapping
that time, judged separately. When a field isn't reporting (CYSN closes
overnight) it borrows the nearest station that is, and every finding says
whose observation it was and how far away.

A flight flown direct names two places, and a briefing of two places can
say VFR at both ends of a flight that crosses IFR half way. So every
station within 25 nm of the track is read as well, at the time the
aircraft would be abeam it, with its own TAF and its own METAR and never a
neighbour's. On one afternoon's live weather, about one random flight in
four had a station near its track reporting worse than either end. More
than 10 nm off the line a station describes the weather beside the route
rather than on it, so a limit it crosses is a caution rather than an
alert, the same step down a hazard near the route gets. A dense corridor
can hold twenty stations, so the page says them as one line per topic and
keeps the quiet ones folded away.

## 5. The same pipeline in the browser

The core package has a second entry point, `judge`, containing only
deterministic code with no Node dependencies. A test bundles it for the
browser and fails if anything reaches for `fs` or `crypto`. That lets the
web app load reports into an in-memory store and build the briefing itself.
Changing a personal minimum re-judges instantly, and the briefing has the
same content hash the server would produce.

## 6. Live weather without paying for a server

Neither aviationweather.gov nor NAV CANADA sends CORS headers, so a page
can't fetch from them directly. The obvious fix is a server. The free tiers
sleep, though (a 50-second cold start), and the always-on ones cost money
every month.

Instead, a Cloudflare Worker on the free plan acts as a relay:

- **It fetches on a timer, not per visitor.** Every five minutes it
  refreshes whatever is due — METARs every 5 minutes, TAFs and SIGMETs every
  15, Canadian upper winds hourly — and stores the latest copy in KV.
  Visitors read the copy, so traffic never multiplies requests to the
  weather services. That comes to about 600 KV writes a day, against a free
  limit of 1,000, and a test simulates the day to check it. (It was 820
  while the relay also carried NOAA's US winds aloft bulletins, which NOAA
  discontinued in November 2026.)
- **It holds no weather logic.** It moves bytes and timestamps them. The
  browser parses them with the same client classes the server uses, so the
  relay can't drift from the pipeline. It also fits in the free plan's
  10 ms of CPU time per request.
- **It never mixes sources.** If live METARs or TAFs can't be had, the page
  falls back entirely to a recorded snapshot and says so. A briefing built
  on today's METAR and last month's TAF would be worse than either alone.

One finding along the way: the AWC data API's bounding-box query
**silently thins stations over large areas**. One box over Canada returned
145 METARs; the same area split into four boxes returned 550. The relay
uses AWC's bulk cache files instead: every current report in one gzip file,
passed through still compressed with a `Content-Encoding` header so the
browser decompresses it.

## 7. Where a model is allowed, and how it's held to account

Two things use a model, both optional and both local through Ollama:

- **NOTAM relevance.** A deterministic rule decides first wherever there is
  one right answer (a closed runway at your departure aerodrome). The model
  ranks the rest and must cite the NOTAM text it relied on; citations are
  verified. An evaluation harness scores it against a labelled set, and CI
  fails if quality drops. The gate originally measured only agreement, which
  a model that refused to answer would pass with 100 %. It now requires
  coverage as well.
- **Reading a scanned handbook.** A vision model proposes weight-and-balance
  figures. A figure is used only if OCR finds it on the cited page. Anything
  else goes to a review queue. Precision is the hard gate, because these
  numbers feed a weight-and-balance calculation.

The handbook's performance tables use no model. A table cell has no label
beside it, only a place, and the scan reads the 172M's cruise table at 70 %
confidence, so the tables were copied by hand from the page images. Each
row is then matched to the scanned line that carries the most of its
figures in order, and every figure that line doesn't carry is named in the
file. Those figures are still used, since the page image is legible where
the OCR isn't, but anything citing one says it was read from the image
alone. Between printed rows and columns the fuel plan takes the highest
burn printed either side, not the nearest figure the handbook's own example
uses, because it feeds a legal reserve.

The takeoff and landing tables are read the way the handbook says to, at
the next printed altitude and temperature up, which for distances that only
grow is also the longest figure either side. A headwind earns nothing,
because the forecast wind need not be the one you get; a tailwind costs
what the note says, worked on the gust. The margin on top is the pilot's,
set with their minimums, and crossing it is an alert the same way a
crosswind over their limit is.

## 8. Dates

A flight can be legal on weather and illegal on paperwork: a medical that
ran out last month, an annual that ran out yesterday. No service publishes
those, so the pilot types them in, and they stay in the browser with the
minimums.

The form asks when a thing was *done*, because that is what a logbook shows,
and works out when it ends, because that is what people get wrong. A medical
counts from the first of the month after the exam, so it ends with a month.
An annual ends with its twelfth month. An altimeter calibration ends on the
day. Five takeoffs and landings in six months last until six months after
the oldest of the five, so that one date is all it needs, and a flight that
is in the dark anywhere counts only the ones flown at night.

Something that has run out is an alert. Two are less than that: the altimeter
calibration, which VFR flight needs only in some airspace, and the five
landings when nobody is carried. The day is the one where the aeroplane is,
since an evening takeoff in Ontario is already tomorrow in Zulu.

The pilot's dates go by the rules of the country that issued the licence and
the aircraft's by the country it is registered in, since a Canadian can fly
an N-registered aeroplane and the other way round. The American rules count
almost everything in calendar months, so the medical, the flight review,
BasicMed, the annual, the ELT and the 24-month tests all end with a month.
Three landings in 90 days are counted with the day of the oldest as the
first: the FAA has not said whether the day of the flight is one of the
ninety, and this way the answer is right either way. Night for landings is
the American one, from an hour after sunset to an hour before sunrise, which
the sun is asked about directly. The altimeter test is only a note for an
American aircraft, since only IFR flight in controlled airspace needs it,
and a late transponder test is a caution, because it keeps the aeroplane out
of the airspace that needs one rather than on the ground. BasicMed carries a
caution when the flight uses a field outside the United States.

The amendment to 14 CFR 91.409 published in November 2026 (in force 11
January 2027) was read before this went in: the annual's "within the
preceding 12 calendar months" is the same in both texts.

## 9. Testing

Every upstream client is tested against responses recorded from the real
services, and no fixture is invented. If no real response exists — FAA
NOTAMs, which need credentials — only the request shape is tested. No test
touches the network. CI runs typecheck, the full suite on Node 20 and 22
against real Postgres, the web build, and a container smoke test.

One bug worth recording: Postgres contract tests occasionally failed with
impossible results. The cause was two test runs sharing one database and
truncating each other's tables mid-test. Each run now gets its own database.

## What I'd do next

- **Airspace transit.** The US half is drawn from the FAA's layers, as a
  picture only. Canadian airspace geometry isn't published in a usable
  form.
- **PIREPs**, which are often the only honest answer about icing.
- **Memory across visits.** Briefing history and continuous forecast
  verification need the API's database; the relay deliberately has none.
