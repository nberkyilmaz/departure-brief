/**
 * The dates a flight rests on. What matters is the arithmetic at the edges:
 * the last day something is good, the day after it, and the short months.
 */
import { describe, expect, it } from 'vitest';
import { addMonths, endOfMonthAfter, isDay, localDay, parseAircraftPapers, parsePilotPapers, type AircraftPapers, type PilotPapers } from '../../src/domain/papers.js';
import { parseFlightPlan } from '../../src/domain/flight.js';
import { parseAircraftLimits, parsePilotProfile } from '../../src/domain/profile.js';
import { checkAircraftPapers, checkPilotPapers, medicalMonths, type PapersContext } from '../../src/rules/papers.js';

const ctx = (over: Partial<PapersContext> = {}): PapersContext => ({
  waypoint: 'CYKF',
  at: new Date('2026-12-04T17:00:00Z'),
  day: '2026-12-04',
  night: false,
  passengers: false,
  ...over,
});
const pilot = (over: Partial<PilotPapers> = {}): PilotPapers => ({
  holds: 'licence',
  medicalExam: '2025-06-10',
  fortyOrOver: false,
  recurrentTraining: '2025-12-20',
  fifthLanding: '2026-10-11',
  fifthNightLanding: null,
  ...over,
});
const aircraft = (over: Partial<AircraftPapers> = {}): AircraftPapers => ({
  annual: '2026-03-15',
  altimeter: '2026-03-15',
  transponder: '2026-03-15',
  eltOperational: '2026-03-15',
  eltPerformance: '2026-03-15',
  eltBattery: '2029-01-31',
  ...over,
});
const one = (fs: ReturnType<typeof checkPilotPapers>, rule: string) => fs.find((f) => f.rule === rule)!;

describe('days', () => {
  it('knows a day that exists from one that does not', () => {
    expect(isDay('2028-02-29')).toBe(true);
    for (const no of ['2026-02-29', '2026-13-01', '2026-1-5', '04/12/2026', '', null, 20261204]) expect(isDay(no)).toBe(false);
  });
  it('counts months to the same day, or to the end of a month that is too short for it', () => {
    expect(addMonths('2026-06-04', 6)).toBe('2026-12-04');
    expect(addMonths('2025-08-31', 6)).toBe('2026-02-28');
    expect(addMonths('2024-02-29', 24)).toBe('2026-02-28');
    expect(endOfMonthAfter('2025-12-04', 12)).toBe('2026-12-31');
    expect(endOfMonthAfter('2026-12-31', 60)).toBe('2031-12-31');
    expect(endOfMonthAfter('2026-01-31', 1)).toBe('2026-02-28');
  });
  it('takes the day from where the aeroplane is, not from Zulu', () => {
    // Eight in the evening in Ontario, already tomorrow in Zulu.
    expect(localDay({ lon: -80.4 }, new Date('2026-12-05T01:00:00Z'))).toBe('2026-12-04');
    expect(localDay({ lon: -80.4 }, new Date('2026-12-04T17:00:00Z'))).toBe('2026-12-04');
  });
});

describe('the pilot', () => {
  it('counts the medical from the first day of the month after the exam', () => {
    expect(medicalMonths({ holds: 'licence', fortyOrOver: false })).toBe(60);
    expect(medicalMonths({ holds: 'licence', fortyOrOver: true })).toBe(24);
    expect(medicalMonths({ holds: 'recreational-permit', fortyOrOver: true })).toBe(24);
    // CARs 404.04(6) gives a student pilot permit sixty months at any age.
    expect(medicalMonths({ holds: 'student-permit', fortyOrOver: true })).toBe(60);

    const last = one(checkPilotPapers(ctx({ day: '2026-12-31' }), pilot({ medicalExam: '2024-12-02', fortyOrOver: true })), 'papers.medical');
    expect(last).toMatchObject({ attention: 'note', values: { until: '2026-12-31', daysLeft: 0 } });
    expect(last.summary).toMatch(/good to 31 Dec 2026, the day of this flight/);
    const next = one(checkPilotPapers(ctx({ day: '2027-01-01' }), pilot({ medicalExam: '2024-12-02', fortyOrOver: true })), 'papers.medical');
    expect(next.attention).toBe('alert');
    expect(next.summary).toMatch(/ran out on 31 Dec 2026, 1 day before this flight/);
  });

  it('says when each is good to, with the regulation it was worked out from', () => {
    const fs = checkPilotPapers(ctx(), pilot());
    expect(fs.map((f) => [f.rule, f.attention])).toEqual([
      ['papers.medical', 'routine'],
      ['papers.recurrent', 'routine'],
      ['papers.passengersDay', 'routine'],
    ]);
    expect(one(fs, 'papers.medical').summary).toBe('your medical is good to 30 Jun 2030 (60 months under 40, from the month after the exam: CARs 404.04(6) and (7); sooner for hire or reward)');
    for (const f of fs) expect(f.citations[0]?.text).toMatch(/^done \d{4}-\d{2}-\d{2}; .*CARs 40/);
  });

  it('asks for five landings only when somebody is carried, and by night only for those at night', () => {
    const stale = pilot({ fifthLanding: '2026-06-03' });
    const alone = one(checkPilotPapers(ctx(), stale), 'papers.passengersDay');
    expect(alone.attention).toBe('note');
    expect(alone.summary).toMatch(/ran out on 3 Dec 2026, 1 day before this flight; this flight carries none/);
    expect(one(checkPilotPapers(ctx({ passengers: true }), stale), 'papers.passengersDay').attention).toBe('alert');
    expect(one(checkPilotPapers(ctx({ passengers: true }), pilot({ fifthLanding: '2026-06-04' })), 'papers.passengersDay').attention).toBe('note');

    // Plenty of landings by day say nothing about a flight at night.
    const night = checkPilotPapers(ctx({ passengers: true, night: true }), pilot());
    expect(night.some((f) => f.rule.startsWith('papers.passengers'))).toBe(false);
    expect(one(night, 'papers.pilotMissing').summary).toBe('not given, so not checked: your last five night takeoffs and landings');
    expect(one(checkPilotPapers(ctx({ passengers: true, night: true }), pilot({ fifthNightLanding: '2026-05-01' })), 'papers.passengersNight').attention).toBe('alert');
  });

  it('asks a student for a medical and nothing else', () => {
    const fs = checkPilotPapers(ctx({ passengers: true }), pilot({ holds: 'student-permit', recurrentTraining: null, fifthLanding: null }));
    expect(fs.map((f) => f.rule)).toEqual(['papers.medical']);
  });

  it('never takes a date that was not given to be fine', () => {
    const fs = checkPilotPapers(ctx({ passengers: true }), pilot({ medicalExam: null, recurrentTraining: null, fifthLanding: '2026-11-01' }));
    expect(one(fs, 'papers.pilotMissing')).toMatchObject({ attention: 'note', values: { missing: ['your medical', 'your recurrent training'] } });
  });

  it('asks about a date later than the flight', () => {
    const f = one(checkPilotPapers(ctx(), pilot({ medicalExam: '2027-06-10' })), 'papers.medical');
    expect(f).toMatchObject({ attention: 'caution' });
    expect(f.summary).toMatch(/dated 10 Jun 2027, which is after this flight/);
  });
});

describe('the aircraft', () => {
  it('keeps the annual to the end of its twelfth month, and the tests to the day', () => {
    const at = (day: string) => new Map(checkAircraftPapers(ctx({ day }), aircraft({ annual: '2025-12-04', eltOperational: '2025-12-04' })).map((f) => [f.rule, f]));
    expect(at('2026-12-04').get('papers.elt')?.values).toMatchObject({ until: '2026-12-04', daysLeft: 0 });
    expect(at('2026-12-05').get('papers.elt')?.attention).toBe('alert');
    expect(at('2026-12-31').get('papers.annual')?.attention).toBe('note');
    expect(at('2027-01-01').get('papers.annual')?.attention).toBe('alert');
  });

  it('puts a late altimeter down as something to look at, since it only binds some flights', () => {
    const fs = checkAircraftPapers(ctx(), aircraft({ altimeter: '2024-11-30', transponder: '2024-11-30' }));
    expect(one(fs, 'papers.altimeter')).toMatchObject({ attention: 'caution' });
    expect(one(fs, 'papers.altimeter').summary).toMatch(/needed VFR in Class B, C and transponder airspace, and for any IFR flight/);
    expect(one(fs, 'papers.transponder').attention).toBe('alert');
  });

  it('reads the battery as the day it runs out', () => {
    const f = one(checkAircraftPapers(ctx(), aircraft({ eltBattery: '2026-12-03' })), 'papers.eltBattery');
    expect(f.attention).toBe('alert');
    expect(f.citations[0]?.text).not.toMatch(/^done/);
  });

  it('names what it was not given, and does not ask an older ELT for a performance test', () => {
    const fs = checkAircraftPapers(ctx(), aircraft({ altimeter: null, transponder: null, eltPerformance: null }));
    expect(one(fs, 'papers.aircraftMissing').summary).toBe('not given, so not checked: the altimeter calibration, the transponder test');
  });
});

describe('what is typed in', () => {
  it('is nothing at all when every box is empty', () => {
    expect(parsePilotPapers({ holds: 'licence', medicalExam: '', fortyOrOver: true, recurrentTraining: '', fifthLanding: '', fifthNightLanding: '' })).toBeNull();
    expect(parseAircraftPapers({ annual: '', eltBattery: null })).toBeNull();
    const bare = { ceilingAglFt: 2500, visibilitySm: 5, crosswindKt: 15 };
    expect(parsePilotProfile({ ...bare, papers: { medicalExam: '' } })).toEqual(parsePilotProfile(bare));
    expect(parseAircraftLimits({ type: 'C172', papers: {} })).toEqual(parseAircraftLimits({ type: 'C172' }));
  });
  it('is refused by name when it is not a day', () => {
    expect(() => parsePilotPapers({ medicalExam: '2026-02-30' })).toThrow('"medicalExam"');
    expect(() => parseAircraftPapers({ annual: 'last spring' })).toThrow('"annual"');
    expect(() => parsePilotPapers({ holds: 'a kite', medicalExam: '2026-02-03' })).toThrow('papers.holds');
  });
  it('keeps a plan with nobody aboard the same plan it was', () => {
    const plan = { departure: 'CYKF', destination: 'CYSN', departureTime: '2026-12-04T17:00:00Z', cruise: { tas: 105, altitude: 3500 } };
    expect(parseFlightPlan({ ...plan, passengers: false })).toEqual(parseFlightPlan(plan));
    expect(parseFlightPlan({ ...plan, passengers: true }).passengers).toBe(true);
  });
});
