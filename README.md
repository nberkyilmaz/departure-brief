# Departure Brief

[![CI](https://github.com/nberkyilmaz/departure-brief/actions/workflows/ci.yml/badge.svg)](https://github.com/nberkyilmaz/departure-brief/actions/workflows/ci.yml)

A pre-flight briefing tool for VFR pilots. It decodes the raw aviation weather
and NOTAMs, works out which forecast applies at each point of the route at
the time you will actually be there, and checks it all against your own
personal minimums and the regulations — with every line citing the exact
characters of the report it came from.

**[Open the live site →](https://nberkyilmaz.com/departure-brief/)**
The whole pipeline runs in your browser, over live weather for every
aeroplane field in Canada and the United States — 17,647 of them.

> **Not for operational use.** This is a study and planning aid, not an
> official weather briefing. It does not decide whether to fly — that is the
> pilot's call. Always get an official briefing from an approved source.

![A briefing of CYSN to CYKF: the flight, when you could go, and each field at the time you are there](docs/img/briefing.png)

## Why I built it

I fly a Cessna 172 out of St. Catharines (CYSN). Before every flight I read
the same dozen products — METARs, TAFs, NOTAMs, upper winds, SIGMETs — and
relate them in my head: *this* forecast, at the time I will be *there*,
against the limits *I* set. Existing apps are excellent at fetching and
displaying, and leave that relating to the pilot. This does the relating,
and shows its working.

## What it does

- **Decodes** METAR, TAF, NOTAM, SIGMET/AIRMET and upper-wind reports with
  hand-written, span-annotated parsers: every decoded value knows which
  characters of the report it came from. Under 0.3 % of tokens go unparsed
  across a corpus of 8,000 real reports.
- **Resolves the route in time**: ETA at each waypoint, the TAF period that
  governs each one (prevailing versus TEMPO/PROB overlays), the nearest
  reporting station when a field has closed for the night.
- **Reads the weather between the ends**: every reporting station within
  25 nm of the track, at the time you would be abeam it, so VFR at both
  ends cannot hide IFR or a thunderstorm half way.
- **Checks** each point against personal minimums, Canadian VFR minima
  (CARs 602.114/115), US minima (FAR 91.155), crosswind per runway, daylight,
  fuel reserve (CARs 602.88), hazard areas crossing the route, the
  temperature at cruise, and the handbook's takeoff and landing distance
  against every runway, with your own margin on top.
- **Keeps the dates**: give it your medical, your flight review or
  recurrent training, your last landings and when the aircraft was inspected
  and tested, and it works out when each runs out, by the Canadian rules
  (CARs 401.05 and 404.04, Standard 625) or the American ones (14 CFR 61.23,
  61.56, 61.57, 91.207, 91.409, 91.411 and 91.413, BasicMed included), and
  says so for the day of the flight. A date you didn't give is listed as not
  checked.
- **Works the nav log**: the wind triangle leg by leg, from upper winds
  interpolated to the cruising altitude, and the fuel the way the
  handbook's own sample problem does it: the start and taxi allowance, the
  climb from its table, and the cruise at the burn its table prints for
  the power setting you choose.
- **Ranks NOTAMs** for the flight: deterministic rules where there is one
  right answer, an optional local model for the rest, gated by an
  evaluation harness that fails the build.
- **Diffs briefings**: what changed since you last looked, measured against
  your limits rather than the text.
- **Shows when you could go**: the same checks for each of the next twelve
  hours you might leave, the destination at the time you would arrive and
  the stations along the way when you would pass them, so an earlier or
  later departure can be compared at a glance and briefed with a tap.
- **Puts the route on a chart**: a map drawn in a sectional's colours, with
  the hills shaded, your route in magenta and dashed on to the alternate,
  every station along it at the time you would pass it, the aerodromes
  around it, the advisories you would be inside, pilot reports, and the US
  airspace the line goes through. At night it is printed dark.
- **Draws the route from the side**: the terrain under the line, the cloud
  bases forecast for when you pass each station, SIGMETs where you would be
  inside them, airspace, pilot reports and the freezing level, with what it
  cannot know said on the chart.
- **Reads the aircraft's own handbook**, a scanned 1976 Cessna 172M POH:
  weight and balance found on the page by OCR and used only once verified
  there, and the cruise, climb, takeoff and landing tables copied by hand
  and held up against the scan, figure by figure.

![The top of a briefing: the answer on a chart of the flight, Buffalo to Rochester with the alternate across the lake, the Class C rings and the aerodromes around it](docs/img/map.png)

![The field page for Hamilton (CYHM)](docs/img/field.png)

## How it fits together

```mermaid
flowchart LR
  AWC[aviationweather.gov] --> R
  CFPS[NAV CANADA CFPS] --> R
  R["apps/relay<br/>Cloudflare Worker<br/>fetches on a 5-min timer"] --> W
  W["apps/web<br/>React page<br/>runs the pipeline in the browser"]
  C["packages/core<br/>decoders · resolver · rules · briefing"] --- W
  C --- A["apps/api<br/>Fastify + Postgres<br/>stores every report and briefing"]
```

- **`packages/core`** is the pipeline, with no UI assumptions: decoders,
  the route/time resolver, the rules engine, briefing assembly and diff, the
  nav log, NOTAM ranking and the document reader. Its `judge` entry point
  is free of Node dependencies, and a test bundles it for the browser to
  prove it.
- **`apps/web`** runs that same code in the page, so changing a minimum
  rebuilds the briefing instantly — and produces a briefing with the same
  content hash the server would.
- **`apps/relay`** exists because neither weather service allows a browser to
  call it directly. It takes the whole continent's reports on a timer and
  keeps the latest copy, so visitors never multiply requests to the
  services. It runs on Cloudflare's free plan and holds no weather logic.
- **The aerodromes** travel as an index the page loads up front (300 KB)
  and two-degree squares of full records it fetches only when a question
  touches one. The store answers exactly as one holding all of them would,
  and a test holds it to that.
- **`apps/api`** is the full server: every raw report stored verbatim and
  content-addressed, briefings immutable and reproducible, forecast
  verification over time.

More on the decisions behind this, and the trade-offs, in
**[DESIGN.md](DESIGN.md)**.

## Engineering notes

- **Deterministic first.** No model anywhere near the decoders or the rules;
  a METAR has exactly one correct parse. The two optional model uses are
  local (Ollama) and measured.
- **Nothing is hidden.** Ranking changes order and what is collapsed, never
  what exists. A model error degrades to noise, never to a missing NOTAM.
- **Every finding cites its source**, down to the span within the report.
- **Zulu internally**, local time only at the display edge.
- **Reproducible.** Raw reports are append-only and content-addressed, so
  what was known at any moment can be reconstructed exactly.
- **Tested on real data.** About 1,400 tests, run in CI on Node 20 and 22
  against a real Postgres, all replaying recorded upstream responses — no
  test touches the network, and no fixture is invented.

## Measured, not estimated

**NOTAM relevance** — qwen2.5:7b against a reviewed labelled set of 31 real
NOTAMs for the demo flight: 85.7 % agreement, 100 % recall on the critical
ones, no unverifiable citations. Disagreements are all over-warning. A
closed runway at your departure aerodrome is settled by a rule from the Q
code, not by the model.

**Handbook extraction** — qwen2.5vl:3b reading a scanned 1976 POH: 28
figures proposed, 6 verified against the page and used (6 of 6 correct), 22
sent to a review queue. Precision is a hard gate because these go into a
weight-and-balance sum; recall is reported and deliberately not gated.

## Running it

Requires Node 20+. Docker is only needed for the Postgres-backed API.

```bash
npm install
npm test                  # the whole suite; Postgres tests run when the database is up
npm run typecheck

# The page, with live weather through a local relay:
npm run dev -w apps/relay
VITE_DEMO=1 VITE_RELAY=http://127.0.0.1:8787 npm run dev -w apps/web

# The CLI:
npm run depbrief -- decode "METAR CYSN 191800Z 24008KT 15SM FEW040 18/09 A3002"
npm run depbrief -- brief flights/demo-cysn-cykf.json --fetch
npm run depbrief -- notams flights/demo-cysn-cykf.json --fetch

# The API and Postgres:
cp .env.example .env      # put a contact address in DEPBRIEF_USER_AGENT
npm run db:up && npm run build -w apps/web && npm start
```

Deploying the relay and the API is covered in **[docs/deploy.md](docs/deploy.md)**;
what comes next is in **[docs/roadmap.md](docs/roadmap.md)**.

**Stack:** TypeScript throughout · React + Vite · MapLibre · Fastify ·
Postgres/PostGIS · Cloudflare Workers + KV · Vitest · GitHub Actions ·
pdf.js + Tesseract for OCR · Ollama for the optional local models.

## Data sources

All public. Those that ask to be credited are, here and, for the maps, on
the map itself:

- [aviationweather.gov](https://aviationweather.gov/) (NOAA/AWC) — METAR, TAF, SIGMET, G-AIRMET and pilot reports. Its US winds aloft (the FB bulletin) were read too, until NOAA discontinued them on 3 November 2026
- NOAA upper-air bulletins ([tgftp.nws.noaa.gov/data/raw/us](https://tgftp.nws.noaa.gov/data/raw/us/), and [api.weather.gov](https://api.weather.gov/) for Alaska) — US upper winds and freezing levels as the balloons measured them, with NCEI's IGRA station list for where each one goes up (public domain)
- NAV CANADA CFPS — Canadian NOTAMs and upper winds (the endpoint behind plan.navcanada.ca; unofficial, so the client fails loudly if its shape changes)
- FAA NASR — US airports, runways, magnetic variation
- The FAA's [Aeronautical Data Delivery Service](https://adds-faa.opendata.arcgis.com/) — the Class B, C and D and special use airspace a route goes through, fetched by the page itself (public domain)
- Copernicus DEM GLO-90, through Open-Meteo — the terrain under a route on the side view (CC BY 4.0)
- OpenStreetMap, through [OpenFreeMap](https://openfreemap.org/) — the land, water, towns and roads on every map, drawn here in a sectional's colours (ODbL; credited on the map)
- The [terrain tiles](https://registry.opendata.aws/terrain-tiles/) on AWS's open data registry — the hill shading on the maps, from USGS 3DEP, SRTM and GMTED2010, NOAA ETOPO1, ArcticDEM and Canadian data under the Open Government Licence – Canada
- OurAirports — airports and runways; the public site's whole set of Canadian and American fields (public domain)
- NOAA/NCEI World Magnetic Model (WMM2025) — magnetic variation anywhere, for the date flown (public domain)

Requests carry a real `User-Agent`, and nothing fetched is committed.

## Licence

The code is under the [MIT licence](LICENSE). The data isn't mine to license: each source above keeps its own terms.
