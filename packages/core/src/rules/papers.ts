/**
 * Whether the pilot and the aircraft are in date on the day of the flight.
 *
 * A flight can be legal on weather and illegal on paperwork, and nothing
 * else in a briefing would say so. Each finding says when something runs
 * out, how that was worked out, and the regulation it was worked out from —
 * a date with its arithmetic, never a tick.
 *
 * The pilot's dates go by the rules of the country that issued the licence,
 * and the aircraft's by the country it is registered in: Canada's or the
 * United States'. Both are for a small aircraft flown privately. A school's
 * aircraft, or one flown for hire, is kept on a schedule of its own, and a
 * medical for hire or reward runs out sooner.
 *
 * Canada, read on 4 December 2026: CARs 401.05 and 404.04, current to 12
 * November 2026; Standard 625, section 625.86, revised 13 August 2026;
 * Standard 625 Appendix C, items 12 to 14.
 *
 * United States, read on 20 December 2026 from the eCFR, up to date as of
 * 17 December 2026: 14 CFR 61.23, 61.56, 61.57, 61.113(i), 91.207, 91.409,
 * 91.411 and 91.413. The amendment to 91.409 published on 10 November 2026
 * (91 FR 72405, in force 11 January 2027) leaves the annual inspection's
 * "within the preceding 12 calendar months" as it was.
 */
import { addDays, addMonths, daysBetween, endOfMonthAfter, type AircraftPapers, type Day, type PilotPapers, type Rules } from '../domain/papers.js';
import type { Attention, Finding } from './types.js';

/** This close to running out is worth saying while there is time to do something about it. */
export const SOON_DAYS = 30;

export interface PapersContext {
  /** Where the flight leaves from, which is where a paper has to be in order. */
  readonly waypoint: string;
  readonly at: Date;
  /** The last calendar day the flight touches, where it is then. */
  readonly day: Day;
  /** Any of it at night, which is what decides which landings count in Canada. */
  readonly night: boolean;
  /** Any of it between an hour after sunset and an hour before sunrise, which is the American night for landings. */
  readonly landingNight: boolean;
  readonly passengers: boolean;
  /** The fields it uses outside the United States, which BasicMed does not reach without that country's leave. */
  readonly outsideUS: readonly string[];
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

/**
 * How long a medical certificate is good for, privately, by the age on the
 * day of the exam: CARs 404.04(6), where a student pilot permit has sixty
 * months at any age, or 14 CFR 61.23(d), where it does not.
 */
export function medicalMonths(p: Pick<PilotPapers, 'holds' | 'fortyOrOver'> & { readonly rules?: Rules }): 24 | 60 {
  return (p.rules !== 'US' && p.holds === 'student-permit') || !p.fortyOrOver ? 60 : 24;
}

/** BasicMed: the doctor's examination every 48 calendar months and the course every 24, 14 CFR 61.23(c)(3). */
export const BASICMED_EXAM_MONTHS = 48;
export const BASICMED_COURSE_MONTHS = 24;

/**
 * The last day three takeoffs and landings are good for carrying anyone,
 * 14 CFR 61.57: "within the preceding 90 days". The FAA has not said
 * whether the day of the flight is one of the ninety, so they are counted
 * the way that is right either way: the day of the oldest is the first,
 * and the ninetieth is the last.
 */
export const landingsUntil = (third: Day): Day => addDays(third, 89);

export function checkPilotPapers(ctx: PapersContext, p: PilotPapers): Finding[] {
  return p.rules === 'US' ? checkAmericanPilot(ctx, p) : checkCanadianPilot(ctx, p);
}

export function checkAircraftPapers(ctx: PapersContext, a: AircraftPapers): Finding[] {
  return a.rules === 'US' ? checkAmericanAircraft(ctx, a) : checkCanadianAircraft(ctx, a);
}

function checkCanadianPilot(ctx: PapersContext, p: PilotPapers): Finding[] {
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

function checkCanadianAircraft(ctx: PapersContext, a: AircraftPapers): Finding[] {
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

function checkAmericanPilot(ctx: PapersContext, p: PilotPapers): Finding[] {
  const out: Finding[] = [];
  const missing: string[] = [];

  if (p.medical === 'basicmed') {
    if (p.medicalExam) {
      out.push(
        judged(ctx, {
          rule: 'papers.medical',
          kind: 'profile',
          what: "your BasicMed doctor's examination",
          done: p.medicalExam,
          until: endOfMonthAfter(p.medicalExam, BASICMED_EXAM_MONTHS),
          source: `${BASICMED_EXAM_MONTHS} calendar months: 14 CFR 61.23(c)(3)(i)(D)`,
        }),
      );
    } else missing.push("your BasicMed doctor's examination");
    if (p.basicMedCourse) {
      out.push(
        judged(ctx, {
          rule: 'papers.basicMedCourse',
          kind: 'profile',
          what: 'your BasicMed course',
          done: p.basicMedCourse,
          until: endOfMonthAfter(p.basicMedCourse, BASICMED_COURSE_MONTHS),
          source: `${BASICMED_COURSE_MONTHS} calendar months: 14 CFR 61.23(c)(3)(i)(C)`,
        }),
      );
    } else missing.push('your BasicMed course');
    if (ctx.outsideUS.length > 0) {
      out.push({
        rule: 'papers.basicMedAbroad',
        attention: 'caution',
        summary: `this flight uses ${ctx.outsideUS.join(', ')}, outside the United States, and BasicMed counts there only if that country allows it (14 CFR 61.113(i)(2)(ii))`,
        waypoint: ctx.waypoint,
        basis: 'dates you entered',
        basisKind: 'plan',
        at: ctx.at.toISOString(),
        values: { outsideUS: [...ctx.outsideUS] },
        citations: [{ kind: 'profile', station: null, raw: null, span: null, text: 'BasicMed; 14 CFR 61.113(i)(2)(ii)', sha256: null }],
      });
    }
  } else if (p.medicalExam) {
    const months = medicalMonths(p);
    out.push(
      judged(ctx, {
        rule: 'papers.medical',
        kind: 'profile',
        what: 'your medical',
        done: p.medicalExam,
        // "The end of the last day of the 24th (or 60th) month after the month of the date of examination."
        until: endOfMonthAfter(p.medicalExam, months),
        source: `to the end of the ${months}th month after the exam, ${p.fortyOrOver ? 'at 40 or older' : 'under 40'}: 14 CFR 61.23(d), for private, recreational and student privileges`,
      }),
    );
  } else missing.push('your medical');

  // A student pilot with a current solo endorsement needs no flight review (61.56(g)), and carries nobody.
  if (p.holds !== 'student-permit') {
    if (p.recurrentTraining) {
      out.push(
        judged(ctx, {
          rule: 'papers.flightReview',
          kind: 'profile',
          what: 'your flight review',
          done: p.recurrentTraining,
          // Since the beginning of the 24th calendar month before the month of the flight.
          until: endOfMonthAfter(p.recurrentTraining, 24),
          source: 'to the end of the 24th calendar month after it: 14 CFR 61.56(c); a checkride, a proficiency check or a WINGS phase counts the same',
        }),
      );
    } else missing.push('your flight review');

    if (p.thirdLanding) {
      out.push(
        judged(ctx, {
          rule: 'papers.passengersDay',
          kind: 'profile',
          what: 'your recency for carrying anyone',
          done: p.thirdLanding,
          until: landingsUntil(p.thirdLanding),
          source: 'three takeoffs and landings within the preceding 90 days, the day of the oldest counted as the first, to a full stop in a tailwheel aeroplane: 14 CFR 61.57(a)',
          over: ctx.passengers ? 'alert' : 'note',
          means: ctx.passengers ? 'this flight carries someone' : 'this flight carries nobody',
        }),
      );
    } else if (ctx.passengers) missing.push('your last three takeoffs and landings');

    // Only a flight inside the hour-after-sunset night asks for night landings, and only with someone aboard.
    if (ctx.landingNight) {
      if (p.thirdNightLanding) {
        out.push(
          judged(ctx, {
            rule: 'papers.passengersNight',
            kind: 'profile',
            what: 'your recency for carrying anyone at night',
            done: p.thirdNightLanding,
            until: landingsUntil(p.thirdNightLanding),
            source: 'three takeoffs and landings to a full stop between an hour after sunset and an hour before sunrise, within the preceding 90 days: 14 CFR 61.57(b)',
            over: ctx.passengers ? 'alert' : 'note',
            means: ctx.passengers ? 'this flight carries someone between an hour after sunset and an hour before sunrise' : 'this flight carries nobody',
          }),
        );
      } else if (ctx.passengers) missing.push('your last three night takeoffs and landings');
    }
  }
  return [...out, ...notGiven(ctx, 'profile', missing)];
}

function checkAmericanAircraft(ctx: PapersContext, a: AircraftPapers): Finding[] {
  const papers: (Paper | null)[] = [
    a.annual
      ? {
          rule: 'papers.annual',
          kind: 'aircraft',
          what: 'the annual inspection',
          done: a.annual,
          until: endOfMonthAfter(a.annual, 12),
          source: 'within the preceding 12 calendar months: 14 CFR 91.409(a)',
        }
      : null,
    a.altimeter
      ? {
          rule: 'papers.altimeter',
          kind: 'aircraft',
          what: 'the altimeter and static system test',
          done: a.altimeter,
          until: endOfMonthAfter(a.altimeter, 24),
          source: '24 calendar months: 14 CFR 91.411',
          // Asked only of IFR flight in controlled airspace.
          over: 'note',
          means: 'it is needed only under IFR in controlled airspace',
        }
      : null,
    a.transponder
      ? {
          rule: 'papers.transponder',
          kind: 'aircraft',
          what: 'the transponder test',
          done: a.transponder,
          until: endOfMonthAfter(a.transponder, 24),
          source: '24 calendar months: 14 CFR 91.413',
          // Without the test it may not be used, which keeps the flight out of where one is required.
          over: 'caution',
          means: 'it may not be used, so the flight has to stay out of the airspace that requires one (14 CFR 91.215)',
        }
      : null,
    a.eltOperational
      ? {
          rule: 'papers.elt',
          kind: 'aircraft',
          what: 'the ELT inspection',
          done: a.eltOperational,
          until: endOfMonthAfter(a.eltOperational, 12),
          source: 'within 12 calendar months of the last: 14 CFR 91.207(d)',
        }
      : null,
    a.eltBattery
      ? {
          rule: 'papers.eltBattery',
          kind: 'aircraft',
          what: 'the ELT battery',
          done: null,
          until: a.eltBattery,
          source: 'the date marked on the transmitter: 14 CFR 91.207(c)',
        }
      : null,
  ];
  // The altimeter test is for IFR only, so a VFR briefing does not miss it.
  const missing = [
    a.annual ? null : 'the annual inspection',
    a.transponder ? null : 'the transponder test',
    a.eltOperational ? null : 'the ELT inspection',
    a.eltBattery ? null : 'the ELT battery',
  ].filter((m): m is string => m !== null);
  return [...papers.filter((p): p is Paper => p !== null).map((p) => judged(ctx, p)), ...notGiven(ctx, 'aircraft', missing)];
}
