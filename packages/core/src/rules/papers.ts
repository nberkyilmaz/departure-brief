/**
 * Whether the pilot and the aircraft are in date on the day of the flight.
 *
 * A flight can be legal on weather and illegal on paperwork, and nothing
 * else in a briefing would say so. Each finding says when something runs
 * out, how that was worked out, and the regulation it was worked out from —
 * a date with its arithmetic, never a tick.
 *
 * These are Canadian rules, for a Canadian licence and a small aircraft
 * flown privately. A school's aircraft, or one flown for hire, is kept on a
 * schedule of its own, and a medical for hire or reward runs out sooner.
 *
 * Read on 4 December 2026: CARs 401.05 and 404.04, current to 12 November
 * 2026; Standard 625, section 625.86, revised 13 August 2026; Standard 625
 * Appendix C, items 12 to 14.
 */
import { addMonths, daysBetween, endOfMonthAfter, type AircraftPapers, type Day, type PilotPapers } from '../domain/papers.js';
import type { Attention, Finding } from './types.js';

/** This close to running out is worth saying while there is time to do something about it. */
export const SOON_DAYS = 30;

export interface PapersContext {
  /** Where the flight leaves from, which is where a paper has to be in order. */
  readonly waypoint: string;
  readonly at: Date;
  /** The last calendar day the flight touches, where it is then. */
  readonly day: Day;
  /** Any of it at night, which is what decides which landings count. */
  readonly night: boolean;
  readonly passengers: boolean;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** `4 Dec 2026`: a day with the month in letters cannot be read the wrong way round. */
export const dayText = (d: Day): string => `${Number(d.slice(8))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
const days = (n: number): string => `${n} day${n === 1 ? '' : 's'}`;

interface Paper {
  readonly rule: string;
  readonly kind: 'profile' | 'aircraft';
  /** What it is, as the subject of a sentence. */
  readonly what: string;
  /** When it was done; null for a date that is itself the end. */
  readonly done: Day | null;
  /** The last day it is good for. */
  readonly until: Day;
  /** How the end was worked out, and from where. */
  readonly source: string;
  /** What it is when it has run out. An alert, unless the rule only bites on some flights. */
  readonly over?: Attention;
  /** What running out means for this flight, when that needs saying. */
  readonly means?: string;
}

function judged(ctx: PapersContext, p: Paper): Finding {
  const left = daysBetween(ctx.day, p.until);
  // A date after the flight has not happened yet: a slip in typing, or a plan for a day before the inspection.
  const ahead = p.done !== null && p.done > ctx.day;
  const attention: Attention = ahead ? 'caution' : left < 0 ? (p.over ?? 'alert') : left <= SOON_DAYS ? 'note' : 'routine';
  const means = p.means ? `; ${p.means}` : '';
  const summary = ahead
    ? `${p.what} is dated ${dayText(p.done!)}, which is after this flight`
    : left < 0
      ? `${p.what} ran out on ${dayText(p.until)}, ${days(-left)} before this flight${means}`
      : left === 0
        ? `${p.what} is good to ${dayText(p.until)}, the day of this flight`
        : `${p.what} is good to ${dayText(p.until)}${left <= SOON_DAYS ? `, ${days(left)} after this flight` : ''}`;
  return {
    rule: p.rule,
    attention,
    summary: `${summary} (${p.source})`,
    waypoint: ctx.waypoint,
    basis: 'dates you entered',
    basisKind: 'plan',
    at: ctx.at.toISOString(),
    values: { until: p.until, done: p.done, daysLeft: left, day: ctx.day },
    citations: [{ kind: p.kind, station: null, raw: null, span: null, text: `${p.done ? `done ${p.done}; ` : ''}${p.source}`, sha256: null }],
  };
}

/** What was left out of a set that was otherwise filled in: said once, in one line. */
function notGiven(ctx: PapersContext, kind: 'profile' | 'aircraft', missing: readonly string[]): Finding[] {
  if (missing.length === 0) return [];
  return [
    {
      rule: kind === 'profile' ? 'papers.pilotMissing' : 'papers.aircraftMissing',
      attention: 'note',
      summary: `not given, so not checked: ${missing.join(', ')}`,
      waypoint: ctx.waypoint,
      basis: 'dates you entered',
      basisKind: 'plan',
      at: ctx.at.toISOString(),
      values: { missing },
      citations: [{ kind, station: null, raw: null, span: null, text: `no date for ${missing.join(', ')}`, sha256: null }],
    },
  ];
}

/** How long a medical is good for, privately: CARs 404.04(6), by what is held and the age on the day of the exam. */
export function medicalMonths(p: Pick<PilotPapers, 'holds' | 'fortyOrOver'>): 24 | 60 {
  return p.holds === 'student-permit' || !p.fortyOrOver ? 60 : 24;
}

export function checkPilotPapers(ctx: PapersContext, p: PilotPapers): Finding[] {
  const out: Finding[] = [];
  const missing: string[] = [];

  if (p.medicalExam) {
    const months = medicalMonths(p);
    const why = p.holds === 'student-permit' ? 'for a student pilot permit' : p.fortyOrOver ? 'at 40 or older' : 'under 40';
    out.push(
      judged(ctx, {
        rule: 'papers.medical',
        kind: 'profile',
        what: 'your medical',
        done: p.medicalExam,
        // Counted from the first day of the month after the exam, so it ends with a month.
        until: endOfMonthAfter(p.medicalExam, months),
        source: `${months} months ${why}, from the month after the exam: CARs 404.04(6) and (7); sooner for hire or reward`,
      }),
    );
  } else missing.push('your medical');

  // A student permit is not a licence to keep recent: the instructor who authorizes the flight does that.
  if (p.holds !== 'student-permit') {
    if (p.recurrentTraining) {
      out.push(
        judged(ctx, {
          rule: 'papers.recurrent',
          kind: 'profile',
          what: 'your recurrent training',
          done: p.recurrentTraining,
          until: addMonths(p.recurrentTraining, 24),
          source: 'within the 24 months before the flight: CARs 401.05(2)(a)',
        }),
      );
    } else missing.push('your recurrent training');

    /*
     * Five takeoffs and five landings in six months is kept to the day the
     * oldest of the five was flown, so that is the one date asked for. By
     * night only those at night count; by day, any do.
     */
    const landing = ctx.night ? p.fifthNightLanding : p.fifthLanding;
    const which = ctx.night ? 'five night takeoffs and landings' : 'five takeoffs and landings';
    if (landing) {
      out.push(
        judged(ctx, {
          rule: ctx.night ? 'papers.passengersNight' : 'papers.passengersDay',
          kind: 'profile',
          what: `your recency for carrying passengers ${ctx.night ? 'at night' : 'by day'}`,
          done: landing,
          until: addMonths(landing, 6),
          source: `${which} within the 6 months before the flight: CARs 401.05(2)(b)`,
          over: ctx.passengers ? 'alert' : 'note',
          means: ctx.passengers ? 'this flight carries them' : 'this flight carries none',
        }),
      );
    } else if (ctx.passengers) missing.push(`your last ${which}`);
  }
  return [...out, ...notGiven(ctx, 'profile', missing)];
}

export function checkAircraftPapers(ctx: PapersContext, a: AircraftPapers): Finding[] {
  const papers: (Paper | null)[] = [
    a.annual
      ? {
          rule: 'papers.annual',
          kind: 'aircraft',
          what: 'the annual inspection',
          done: a.annual,
          until: endOfMonthAfter(a.annual, 12),
          source: 'to the last day of the 12th month after it: Standard 625.86(2)(a)',
        }
      : null,
    a.altimeter
      ? {
          rule: 'papers.altimeter',
          kind: 'aircraft',
          what: 'the altimeter calibration',
          done: a.altimeter,
          until: addMonths(a.altimeter, 24),
          source: '24 months: Standard 625 Appendix C, item 13',
          // Asked of every IFR aircraft, and of a VFR one only where the transponder is.
          over: 'caution',
          means: 'needed VFR in Class B, C and transponder airspace, and for any IFR flight',
        }
      : null,
    a.transponder
      ? {
          rule: 'papers.transponder',
          kind: 'aircraft',
          what: 'the transponder test',
          done: a.transponder,
          until: addMonths(a.transponder, 24),
          source: '24 months: Standard 625 Appendix C, item 14',
        }
      : null,
    a.eltOperational
      ? {
          rule: 'papers.elt',
          kind: 'aircraft',
          what: 'the ELT operational test',
          done: a.eltOperational,
          until: addMonths(a.eltOperational, 12),
          source: '12 months: Standard 625 Appendix C, item 12',
        }
      : null,
    a.eltPerformance
      ? {
          rule: 'papers.eltPerformance',
          kind: 'aircraft',
          what: 'the ELT performance test',
          done: a.eltPerformance,
          until: addMonths(a.eltPerformance, 24),
          source: '24 months for a 406 MHz ELT: Standard 625 Appendix C, item 12(b)',
        }
      : null,
    a.eltBattery
      ? {
          rule: 'papers.eltBattery',
          kind: 'aircraft',
          what: 'the ELT battery',
          done: null,
          until: a.eltBattery,
          source: 'the date on the battery: Standard 625 Appendix C, item 12',
        }
      : null,
  ];
  const missing = [
    a.annual ? null : 'the annual inspection',
    a.altimeter ? null : 'the altimeter calibration',
    a.transponder ? null : 'the transponder test',
    a.eltOperational ? null : 'the ELT test',
    a.eltBattery ? null : 'the ELT battery',
  ].filter((m): m is string => m !== null);
  return [...papers.filter((p): p is Paper => p !== null).map((p) => judged(ctx, p)), ...notGiven(ctx, 'aircraft', missing)];
}
