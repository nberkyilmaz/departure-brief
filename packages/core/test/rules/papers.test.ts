/**
 * The dates a flight rests on. What matters is the arithmetic at the edges:
 * the last day something is good, the day after it, and the short months.
 */
import { describe, expect, it } from 'vitest';
import { addMonths, endOfMonthAfter, isDay, localDay, parseAircraftPapers, parsePilotPapers, type AircraftPapers, type PilotPapers } from '../../src/domain/papers.js';
import { parseFlightPlan } from '../../src/domain/flight.js';
import { parseAircraftLimits, parsePilotProfile } from '../../src/domain/profile.js';
import { inLandingNight } from '../../src/domain/sun.js';
import { checkAircraftPapers, checkPilotPapers, landingsUntil, medicalMonths, type PapersContext } from '../../src/rules/papers.js';

const ctx = (over: Partial<PapersContext> = {}): PapersContext => ({
  waypoint: 'CYKF',
  at: new Date('2026-12-04T17:00:00Z'),
  day: '2026-12-04',
  night: false,
  landingNight: false,
  passengers: false,
  outsideUS: [],
  ...over,
});
const pilot = (over: Partial<PilotPapers> = {}): PilotPapers => ({
  rules: 'CA',
  holds: 'licence',
  medical: 'certificate',
  medicalExam: '2025-06-10',
  fortyOrOver: false,
  recurrentTraining: '2025-12-20',
  basicMedCourse: null,
  fifthLanding: '2026-10-11',
  fifthNightLanding: null,
  thirdLanding: null,
  thirdNightLanding: null,
  ...over,
});
const aircraft = (over: Partial<AircraftPapers> = {}): AircraftPapers => ({
  rules: 'CA',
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

describe('an American pilot', () => {
  const us = (over: Partial<PilotPapers> = {}) =>
    pilot({ rules: 'US', fifthLanding: null, thirdLanding: '2026-11-20', recurrentTraining: '2025-03-14', medicalExam: '2022-07-19', ...over });

  it('ends a medical with the 60th or the 24th month after the exam, and gives a student no more than anyone else', () => {
    // 14 CFR 61.23(d): "at the end of the last day of the 60th month after the month of the date of examination".
    expect(one(checkPilotPapers(ctx(), us()), 'papers.medical').values).toMatchObject({ until: '2027-07-31' });
    expect(one(checkPilotPapers(ctx(), us({ fortyOrOver: true })), 'papers.medical')).toMatchObject({ attention: 'alert', values: { until: '2024-07-31' } });
    expect(medicalMonths({ rules: 'US', holds: 'student-permit', fortyOrOver: true })).toBe(24);
    expect(one(checkPilotPapers(ctx(), us()), 'papers.medical').summary).toMatch(/\(to the end of the 60th month after the exam, under 40: 14 CFR 61\.23\(d\)/);
  });

  it('keeps a flight review to the end of the 24th calendar month after it', () => {
    // "Since the beginning of the 24th calendar month before the month in which that pilot acts as pilot in command."
    const at = (day: string) => one(checkPilotPapers(ctx({ day }), us({ recurrentTraining: '2024-12-30' })), 'papers.flightReview');
    expect(at('2026-12-31').attention).toBe('note');
    expect(at('2027-01-01').attention).toBe('alert');
    // A student pilot is not asked for one, nor for landings.
    expect(checkPilotPapers(ctx({ passengers: true }), us({ holds: 'student-permit' })).map((f) => f.rule)).toEqual(['papers.medical']);
  });

  it('counts three landings to the ninetieth day, the day of the oldest being the first', () => {
    expect(landingsUntil('2026-09-06')).toBe('2026-12-04');
    const at = (third: string) => one(checkPilotPapers(ctx({ passengers: true }), us({ thirdLanding: third })), 'papers.passengersDay');
    expect(at('2026-09-06')).toMatchObject({ attention: 'note', values: { daysLeft: 0 } });
    expect(at('2026-09-05').attention).toBe('alert');
    expect(at('2026-09-05').summary).toMatch(/ran out on 3 Dec 2026, 1 day before this flight; this flight carries someone \(three takeoffs and landings within the preceding 90 days.*61\.57\(a\)\)$/);
    expect(one(checkPilotPapers(ctx(), us({ thirdLanding: '2026-09-05' })), 'papers.passengersDay').attention).toBe('note');
  });

  it('asks for night landings only between an hour after sunset and an hour before sunrise', () => {
    // Civil twilight is over, but sunset was less than an hour ago: Canada's night, not the FAA's night for landings.
    const dusk = checkPilotPapers(ctx({ passengers: true, night: true, landingNight: false }), us());
    expect(dusk.some((f) => f.rule === 'papers.passengersNight')).toBe(false);
    expect(dusk.find((f) => f.rule === 'papers.pilotMissing')).toBeUndefined();

    const late = checkPilotPapers(ctx({ passengers: true, night: true, landingNight: true }), us());
    expect(one(late, 'papers.pilotMissing').values).toEqual({ missing: ['your last three night takeoffs and landings'] });
    const done = checkPilotPapers(ctx({ passengers: true, night: true, landingNight: true }), us({ thirdNightLanding: '2026-08-01' }));
    expect(one(done, 'papers.passengersNight')).toMatchObject({ attention: 'alert' });
    expect(one(done, 'papers.passengersNight').summary).toMatch(/full stop between an hour after sunset and an hour before sunrise.*61\.57\(b\)/);
    // The day's three still count, at night too.
    expect(one(done, 'papers.passengersDay').attention).toBe('routine');
  });

  it('knows the hour-after-sunset night from the sun', () => {
    // Waterloo, Ontario, 4 December 2026: sunset about 21:45Z.
    const ykf = { lat: 43.46, lon: -80.38 };
    expect(inLandingNight(ykf, new Date('2026-12-04T22:15:00Z'))).toBe(false);
    expect(inLandingNight(ykf, new Date('2026-12-04T23:15:00Z'))).toBe(true);
    // Sunrise about 12:35Z the next morning.
    expect(inLandingNight(ykf, new Date('2026-12-05T11:00:00Z'))).toBe(true);
    expect(inLandingNight(ykf, new Date('2026-12-05T12:00:00Z'))).toBe(false);
  });

  it('checks BasicMed: the doctor every 48 calendar months, the course every 24, and only within the United States', () => {
    const basic = us({ medical: 'basicmed', medicalExam: '2023-01-15', basicMedCourse: '2025-01-15' });
    const fs = checkPilotPapers(ctx(), basic);
    expect(one(fs, 'papers.medical')).toMatchObject({ attention: 'routine', values: { until: '2027-01-31' } });
    expect(one(fs, 'papers.medical').summary).toMatch(/BasicMed doctor's examination is good to 31 Jan 2027.*61\.23\(c\)\(3\)\(i\)\(D\)/);
    // AC 68-1A's own example: a course done on 15 January 2020 is good to 31 January 2022.
    expect(one(checkPilotPapers(ctx({ day: '2022-01-31' }), us({ medical: 'basicmed', medicalExam: '2021-06-01', basicMedCourse: '2020-01-15' })), 'papers.basicMedCourse').values).toMatchObject({ until: '2022-01-31', daysLeft: 0 });
    expect(fs.some((f) => f.rule === 'papers.basicMedAbroad')).toBe(false);
    expect(one(checkPilotPapers(ctx(), us({ medical: 'basicmed', medicalExam: '2023-01-15', basicMedCourse: null })), 'papers.pilotMissing').values).toEqual({ missing: ['your BasicMed course'] });

    const abroad = one(checkPilotPapers(ctx({ outsideUS: ['CYKF'] }), basic), 'papers.basicMedAbroad');
    expect(abroad.attention).toBe('caution');
    expect(abroad.summary).toMatch(/uses CYKF, outside the United States, and BasicMed counts there only if that country allows it/);
  });
});

describe('an American aircraft', () => {
  const n = (over: Partial<AircraftPapers> = {}) => aircraft({ rules: 'US', eltPerformance: null, ...over });

  it('keeps the annual, the ELT and the 24-month tests to the end of a month', () => {
    const at = (day: string) =>
      new Map(checkAircraftPapers(ctx({ day }), n({ annual: '2025-12-04', eltOperational: '2025-12-04', transponder: '2024-12-04', altimeter: '2024-12-04' })).map((f) => [f.rule, f]));
    expect(at('2026-12-31').get('papers.annual')?.attention).toBe('note');
    expect(at('2026-12-31').get('papers.elt')?.values).toMatchObject({ until: '2026-12-31' });
    expect(at('2027-01-01').get('papers.annual')?.attention).toBe('alert');
    expect(at('2027-01-01').get('papers.elt')?.attention).toBe('alert');
    expect(at('2027-01-01').get('papers.annual')?.summary).toMatch(/within the preceding 12 calendar months: 14 CFR 91\.409\(a\)/);
    // A transponder out of its test keeps the flight out of airspace that needs one; the altimeter test is IFR's.
    expect(at('2027-01-01').get('papers.transponder')?.attention).toBe('caution');
    expect(at('2027-01-01').get('papers.altimeter')?.attention).toBe('note');
    expect(at('2027-01-01').get('papers.altimeter')?.summary).toMatch(/needed only under IFR in controlled airspace/);
  });

  it('has no performance test and does not miss the altimeter on a VFR flight', () => {
    const fs = checkAircraftPapers(ctx(), n({ altimeter: null, transponder: null, eltPerformance: '2026-03-15' }));
    expect(fs.some((f) => f.rule === 'papers.eltPerformance')).toBe(false);
    expect(one(fs, 'papers.aircraftMissing').values).toEqual({ missing: ['the transponder test'] });
    expect(one(checkAircraftPapers(ctx(), n()), 'papers.eltBattery').summary).toMatch(/date marked on the transmitter: 14 CFR 91\.207\(c\)/);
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
    expect(() => parsePilotPapers({ rules: 'FR', medicalExam: '2026-02-03' })).toThrow('papers.rules');
    expect(() => parseAircraftPapers({ rules: 'GB', annual: '2026-02-03' })).toThrow('papers.rules');
    expect(() => parsePilotPapers({ rules: 'US', medical: 'a note from mum', medicalExam: '2026-02-03' })).toThrow('papers.medical');
  });
  it('is Canadian when it does not say, as everything typed in before there was a choice was', () => {
    expect(parsePilotPapers({ medicalExam: '2026-02-03' })).toMatchObject({ rules: 'CA', medical: 'certificate' });
    expect(parseAircraftPapers({ annual: '2026-02-03' })).toMatchObject({ rules: 'CA' });
    // BasicMed is American; a Canadian licence has a certificate whatever the form was left saying.
    expect(parsePilotPapers({ rules: 'CA', medical: 'basicmed', medicalExam: '2026-02-03' })).toMatchObject({ medical: 'certificate' });
    expect(parsePilotPapers({ rules: 'US', medical: 'basicmed', basicMedCourse: '2026-02-03' })).toMatchObject({ rules: 'US', medical: 'basicmed', basicMedCourse: '2026-02-03' });
  });
  it('keeps a plan with nobody aboard the same plan it was', () => {
    const plan = { departure: 'CYKF', destination: 'CYSN', departureTime: '2026-12-04T17:00:00Z', cruise: { tas: 105, altitude: 3500 } };
    expect(parseFlightPlan({ ...plan, passengers: false })).toEqual(parseFlightPlan(plan));
    expect(parseFlightPlan({ ...plan, passengers: true }).passengers).toBe(true);
  });
});
