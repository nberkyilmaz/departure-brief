import { EMPTY_CONDITIONS, type Conditions } from '../decode/conditions.js';
import { ceilingOf, flightCategory, flightCategoryOf, visibilityStatuteMiles, type DecodedMetar } from '../decode/metar/index.js';
import { localDay } from '../domain/papers.js';
import type { AircraftLimits, PilotProfile } from '../domain/profile.js';
import { inLandingNight, isNight } from '../domain/sun.js';
import { toZulu } from '../domain/time.js';
import { performanceFor } from '../perf/aircraft.js';
import type { PerformanceSpec } from '../perf/types.js';
import { ON_TRACK_NM, type EnrouteStation } from '../resolve/enroute.js';
import type { ResolvedFlight, ResolvedPoint } from '../resolve/flight.js';
import type { Overlay, ResolvedForecast } from '../resolve/taf.js';
import { checkCeiling, checkConditions, checkNight, checkVisibility, checkWeather, type CheckContext } from './checks.js';
import { checkDaylight } from './daylight.js';
import { checkHazards, type TripLeg } from './hazards.js';
import { ageText, checkObservation } from './observation.js';
import { checkAircraftPapers, checkPilotPapers } from './papers.js';
import { checkRunway, noRunwayHandbook } from './runway.js';
import { checkUnread } from './unread.js';
import { checkWindAloft } from './windAloft.js';
import { RULES_VERSION, type Briefing, type EnrouteReview, type Finding, type PointReview } from './types.js';

/** A METAR's body as forecast-shaped conditions, so the same checks apply. */
export function metarConditions(m: DecodedMetar): Conditions {
  return {
    ...EMPTY_CONDITIONS,
    wind: m.wind,
    visibility: m.visibility,
    weather: m.weather,
    sky: m.sky,
    altimeter: m.altimeter,
  };
}

const hhmm = (d: Date) => toZulu(d).slice(11, 16) + 'Z';

/** Prevailing visibility in statute miles, or null when none was forecast. */
const visibilityOf = (c: Conditions) => (c.visibility ? visibilityStatuteMiles(c.visibility.value) : null);

/** A TAF's temporary or probable period as a pilot names it: `TEMPO 15:00Z–17:00Z`, `PROB30 21:00Z–00:00Z`. */
function overlayLabel(o: Overlay): string {
  return `${o.probability ? `PROB${o.probability} ` : ''}${o.kind === 'PROB' ? '' : o.kind} ${hhmm(o.window.from)}–${hhmm(o.window.to)}`.replace(/\s+/g, ' ').trim();
}

/** The category of the prevailing forecast, when there is one to classify. */
function prevailingCategory(f: ResolvedForecast | undefined) {
  return f?.prevailing ? flightCategoryOf(ceilingOf(f.prevailing.conditions.sky)?.value ?? null, visibilityOf(f.prevailing.conditions)) : null;
}

/** How long a METAR is treated as describing "now" for a point's ETA. */
export const OBSERVATION_WINDOW_MS = 90 * 60_000;

/** Departure to the last arrival, which is when an advisory could matter. */
function flightWindow(flight: ResolvedFlight): { from: Date; to: Date } {
  const points = [...flight.points, ...(flight.alternate ? [flight.alternate] : [])];
  const times = points.map((p) => p.point.eta.getTime());
  return { from: new Date(Math.min(...times)), to: new Date(Math.max(...times)) };
}

/** The trip leg by leg, the way to the alternate included. */
function tripLegs(flight: ResolvedFlight): TripLeg[] {
  const { legs, points, total, alternate } = flight.route;
  const trip = legs.map((l, i) => ({ from: l.from.position, to: l.to.position, startNm: points[i]!.cumulative, distanceNm: l.distance }));
  return alternate ? [...trip, { from: alternate.leg.from.position, to: alternate.leg.to.position, startNm: total, distanceNm: alternate.leg.distance }] : trip;
}

/**
 * The runway a point is read for: the takeoff at the departure, the
 * landing at the destination and the alternate, none at a point the
 * flight only passes.
 */
interface RunwayUse {
  readonly what: 'takeoff' | 'landing';
  /** The handbook's tables, when there are some for the aircraft being flown. */
  readonly handbook: PerformanceSpec | null;
}

function evaluatePoint(
  p: ResolvedPoint,
  flight: ResolvedFlight,
  profile: PilotProfile,
  aircraft: AircraftLimits | null,
  previous: ResolvedPoint | null,
  use: RunwayUse | null,
): PointReview {
  const w = p.point.waypoint;
  const at = p.point.eta;
  const night = isNight(w.position, at);
  const base = {
    waypoint: w.id,
    at,
    profile,
    aircraft,
    airport: w.airport,
    airspace: flight.plan.airspace?.[w.id] ?? null,
    cruiseAltitude: flight.plan.cruise.altitude,
    night,
  };
  const findings: Finding[] = [];

  /*
   * Every set of conditions the crosswind is judged on is judged for the
   * runway too, as the wind along it is what changes; the temperature and
   * altimeter setting are always the latest observation's.
   */
  const handbook = use?.handbook ?? null;
  const runway = use && handbook ? { what: use.what, handbook, observation: p.metar } : null;
  const judge = (ctx: CheckContext, c: Conditions): Finding[] => [...checkConditions(ctx, c), ...(runway ? checkRunway(ctx, c, runway) : [])];
  if (use && !handbook && aircraft && w.airport) findings.push(noRunwayHandbook(w.id, at, use.what, aircraft.type));

  if (p.forecast) {
    const f = p.forecast.resolved;
    const source = { kind: 'taf' as const, station: p.forecast.station, raw: f.raw, sha256: p.forecast.report.sha256 };
    const borrowed = p.forecast.source === 'nearby' ? ` (TAF ${p.forecast.station}, ${Math.round(p.forecast.distance)} nm away)` : '';
    const reportElevation = p.forecast.source === 'nearby' ? (p.forecast.stationElevation ?? null) : null;
    if (f.prevailing) {
      findings.push(...judge({ ...base, basis: `prevailing${borrowed}`, basisKind: 'prevailing', violation: 'alert', source, reportElevation }, f.prevailing.conditions));
      for (const o of f.overlays) {
        findings.push(...judge({ ...base, basis: `${overlayLabel(o)}${borrowed}`, basisKind: 'overlay', violation: 'caution', source, reportElevation }, o.conditions));
      }
    } else {
      findings.push({
        rule: 'forecast.coverage',
        attention: 'caution',
        summary: `TAF ${p.forecast.station} does not cover ${toZulu(at)}${f.outsideValidity ? ' (outside its validity)' : ''} — no forecast to evaluate`,
        waypoint: w.id,
        basis: 'forecast',
        basisKind: 'forecast',
        at: at.toISOString(),
        values: { outsideValidity: f.outsideValidity },
        citations: [{ kind: 'taf', station: p.forecast.station, raw: f.raw, span: null, text: null, sha256: p.forecast.report.sha256 }],
      });
    }
    findings.push(...checkUnread({ waypoint: w.id, at, basis: 'forecast', basisKind: 'forecast', source }, p.forecast.taf.unparsed));
    if (p.forecast.source === 'nearby') {
      findings.push({
        rule: 'forecast.borrowed',
        attention: 'note',
        summary: `${w.id} has no TAF; conditions above are from ${p.forecast.station}, ${Math.round(p.forecast.distance)} nm away`,
        waypoint: w.id,
        basis: 'forecast',
        basisKind: 'forecast',
        at: at.toISOString(),
        values: { station: p.forecast.station, distanceNm: p.forecast.distance },
        citations: [],
      });
    }
  } else {
    findings.push({
      rule: 'forecast.coverage',
      attention: 'caution',
      summary: `no TAF for ${w.id} and none within reach — nothing to evaluate at ETA`,
      waypoint: w.id,
      basis: 'forecast',
      basisKind: 'forecast',
      at: at.toISOString(),
      values: {},
      citations: [],
    });
  }

  findings.push(...checkObservation({ waypoint: w.id, at }, p.metar));

  if (p.metar && p.metar.report.issuedAt) {
    const age = at.getTime() - p.metar.report.issuedAt.getTime();
    /*
     * The basis says whose observation it is and how old, so every line
     * derived from it carries that with it — a reading borrowed from
     * twelve miles away should not look like the field's own halfway down
     * a list of findings.
     */
    const borrowed = p.metar.source === 'nearby' ? ` at ${p.metar.station}, ${Math.round(p.metar.distance)} nm` : '';
    const ctx: CheckContext = {
      ...base,
      basis: `observed ${hhmm(p.metar.report.issuedAt)}${borrowed}${p.metar.ageMinutes > 60 ? `, ${ageText(p.metar.ageMinutes)}` : ''}`,
      basisKind: 'observed',
      // A current observation is hard evidence at departure; hours before an ETA it is context.
      violation: Math.abs(age) <= OBSERVATION_WINDOW_MS ? 'alert' : 'caution',
      source: { kind: 'metar', station: p.metar.decoded.station?.value ?? null, raw: p.metar.report.body, sha256: p.metar.report.sha256 },
      reportElevation: p.metar.source === 'nearby' ? (p.metar.stationElevation ?? null) : null,
    };
    findings.push(...judge(ctx, metarConditions(p.metar.decoded)));
    findings.push(...checkUnread(ctx, p.metar.decoded.unparsed));
  }

  findings.push(...checkWindAloft({ waypoint: w.id, at, cruiseAltitude: flight.plan.cruise.altitude }, p.wind));

  findings.push(...checkDaylight({ waypoint: w.id, position: w.position, at, nightAllowed: profile.nightAllowed }));

  /*
   * A hazard belongs to the leg that arrives here, not to the point alone:
   * a route can pass through an area without any of its waypoints being
   * inside one. The departure has no leg before it, so it is judged on its
   * own position.
   */
  const arriving = previous ? [previous.point.waypoint.position, w.position] : [w.position];
  findings.push(
    ...checkHazards(
      {
        waypoint: w.id,
        at,
        route: arriving,
        window: flightWindow(flight),
        leg: { from: previous?.point.eta ?? at, to: at },
        trip: tripLegs(flight),
        tasKt: flight.plan.cruise.tas,
        cruiseAltitudeFt: flight.plan.cruise.altitude,
      },
      flight.hazards,
    ),
  );

  findings.push(...checkNight({ ...base, basis: 'time', basisKind: 'time', violation: 'alert', source: { kind: 'taf', station: null, raw: '', sha256: null } }));

  /*
   * The category is an objective classification of what the products say —
   * the same one every weather service publishes — not a judgement about
   * this flight. The observation and the forecast are reported separately,
   * because a field that is VFR now and forecast IFR at your arrival is two
   * different facts and collapsing them would lose the one that matters.
   */
  const observed = p.metar ? flightCategory(p.metar.decoded) : null;
  const forecast = prevailingCategory(p.forecast?.resolved);
  return { waypoint: w.id, at: at.toISOString(), category: observed, forecastCategory: forecast, night, findings };
}

/**
 * What a station beside the route is read for: what is falling, how low
 * the cloud, how far you can see. Not the runways, which are for the fields
 * you land at, and not the legal minima, which need an airspace class
 * nobody has given for a place the flight only passes.
 */
function checkAlongTheWay(ctx: CheckContext, c: Conditions): Finding[] {
  return [...checkWeather(ctx, c), ...checkCeiling(ctx, c), ...checkVisibility(ctx, c)];
}

/**
 * A station near the track, at the time the aircraft is abeam it, judged
 * by the same checks against the same limits as the ends.
 *
 * Off the line it is a step quieter. A station fifteen miles to the side
 * describes the weather beside the route, not on it, so a limit it crosses
 * is a caution there — as a hazard near the route is — and not an alert.
 */
function evaluateEnroute(s: EnrouteStation, flight: ResolvedFlight, profile: PilotProfile, aircraft: AircraftLimits | null): EnrouteReview {
  const at = s.eta;
  const night = isNight(s.airport, at);
  const onTrack = Math.abs(s.offset) <= ON_TRACK_NM;
  const base = {
    waypoint: s.station,
    at,
    profile,
    aircraft,
    airport: s.airport,
    airspace: null,
    cruiseAltitude: flight.plan.cruise.altitude,
    night,
  };
  const findings: Finding[] = [];
  const f = s.forecast?.resolved;
  if (s.forecast && f?.prevailing) {
    const source = { kind: 'taf' as const, station: s.station, raw: f.raw, sha256: s.forecast.report.sha256 };
    findings.push(...checkAlongTheWay({ ...base, basis: 'prevailing', basisKind: 'prevailing', violation: onTrack ? 'alert' : 'caution', source }, f.prevailing.conditions));
    for (const o of f.overlays) {
      findings.push(...checkAlongTheWay({ ...base, basis: overlayLabel(o), basisKind: 'overlay', violation: 'caution', source }, o.conditions));
    }
    findings.push(...checkUnread({ waypoint: s.station, at, basis: 'forecast', basisKind: 'forecast', source }, s.forecast.taf.unparsed));
  }
  if (s.metar?.report.issuedAt) {
    const age = at.getTime() - s.metar.report.issuedAt.getTime();
    const ctx: CheckContext = {
      ...base,
      basis: `observed ${hhmm(s.metar.report.issuedAt)}${s.metar.ageMinutes > 60 ? `, ${ageText(s.metar.ageMinutes)}` : ''}`,
      basisKind: 'observed',
      violation: onTrack && Math.abs(age) <= OBSERVATION_WINDOW_MS ? 'alert' : 'caution',
      source: { kind: 'metar', station: s.station, raw: s.metar.report.body, sha256: s.metar.report.sha256 },
    };
    findings.push(...checkAlongTheWay(ctx, metarConditions(s.metar.decoded)), ...checkUnread(ctx, s.metar.decoded.unparsed));
  }
  return {
    station: s.station,
    leg: s.leg,
    alongNm: s.cumulative,
    offsetNm: s.offset,
    at: at.toISOString(),
    category: s.metar ? flightCategory(s.metar.decoded) : null,
    forecastCategory: prevailingCategory(f),
    night,
    findings,
  };
}

/**
 * The pilot's and the aircraft's dates, for the last day the flight touches
 * and with night anywhere along it counting as night. Nothing when nothing
 * was given: the page says what it was not shown.
 */
function papersFindings(flight: ResolvedFlight, profile: PilotProfile, aircraft: AircraftLimits | null): Finding[] {
  const first = flight.points[0];
  const last = flight.points[flight.points.length - 1];
  if (!first || !last || (!profile.papers && !aircraft?.papers)) return [];
  const days = [first, last].map((p) => localDay(p.point.waypoint.position, p.point.eta)).sort();
  const ctx = {
    waypoint: first.point.waypoint.id,
    at: first.point.eta,
    day: days[1]!,
    night: flight.points.some((p) => isNight(p.point.waypoint.position, p.point.eta)),
    landingNight: flight.points.some((p) => inLandingNight(p.point.waypoint.position, p.point.eta)),
    passengers: flight.plan.passengers === true,
    outsideUS: [...new Set(flight.points.flatMap((p) => (p.point.waypoint.airport && p.point.waypoint.airport.country !== 'US' ? [p.point.waypoint.id] : [])))],
  };
  return [...(profile.papers ? checkPilotPapers(ctx, profile.papers) : []), ...(aircraft?.papers ? checkAircraftPapers(ctx, aircraft.papers) : [])];
}

/**
 * Judge a resolved flight against a profile. Pure and deterministic: the
 * same inputs always give the same briefing, and every finding carries the
 * report text and span it came from.
 *
 * `performance` is the handbook's tables, read for the runways only when
 * they are for the aircraft being flown.
 */
export function evaluateFlight(flight: ResolvedFlight, profile: PilotProfile, aircraft: AircraftLimits | null, performance: PerformanceSpec | null = null): Briefing {
  const handbook = aircraft ? performanceFor(aircraft, performance) : null;
  const last = flight.points.length - 1;
  const useAt = (i: number): RunwayUse | null => (i === 0 ? { what: 'takeoff', handbook } : i === last ? { what: 'landing', handbook } : null);
  const points = flight.points.map((p, i) => evaluatePoint(p, flight, profile, aircraft, i > 0 ? (flight.points[i - 1] ?? null) : null, useAt(i)));
  const papers = papersFindings(flight, profile, aircraft);
  const alternate = flight.alternate
    ? evaluatePoint(flight.alternate, flight, profile, aircraft, flight.points[flight.points.length - 1] ?? null, { what: 'landing', handbook })
    : null;
  return {
    rulesVersion: RULES_VERSION,
    profile: { name: profile.name, version: profile.version },
    aircraft: aircraft?.type ?? null,
    asOf: flight.asOf.toISOString(),
    // The papers are the flight's and not a field's; they are read where it starts, which is where they have to be in order.
    points: points.map((p, i) => (i === 0 ? { ...p, findings: [...p.findings, ...papers] } : p)),
    alternate,
    enroute: flight.enroute.map((s) => evaluateEnroute(s, flight, profile, aircraft)),
  };
}
