import { addMonths, BASICMED_COURSE_MONTHS, BASICMED_EXAM_MONTHS, dayText, endOfMonthAfter, isDay, landingsUntil, medicalMonths } from '@depbrief/core/judge';
import type { AircraftInput, AircraftPapersInput, PapersRules, PilotPapersInput, ProfileInput } from './types.js';

const noPilot: PilotPapersInput = {
  rules: 'CA',
  holds: 'licence',
  medical: 'certificate',
  medicalExam: '',
  fortyOrOver: false,
  recurrentTraining: '',
  basicMedCourse: '',
  fifthLanding: '',
  fifthNightLanding: '',
  thirdLanding: '',
  thirdNightLanding: '',
};
const noAircraft: AircraftPapersInput = { rules: 'CA', annual: '', altimeter: '', transponder: '', eltOperational: '', eltPerformance: '', eltBattery: '' };

/** What a licence, permit or certificate is called, by whose it is. */
const HOLDS: Record<PapersRules, readonly [PilotPapersInput['holds'], string][]> = {
  CA: [
    ['licence', 'a pilot licence'],
    ['recreational-permit', 'a recreational permit'],
    ['student-permit', 'a student pilot permit'],
  ],
  US: [
    ['licence', 'a private pilot certificate or higher'],
    ['recreational-permit', 'a recreational pilot certificate'],
    ['student-permit', 'a student pilot certificate'],
  ],
};

/** The browser's own day, which is the one on the pilot's wall. */
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const endText = (until: string) => (until < today() ? `ran out on ${dayText(until)}` : `good to ${dayText(until)}`);

/** A date box, with the day it makes something good to under it. A day half typed says nothing yet. */
function DayField({ label, value, note, until, onChange }: { label: string; value: string; note: string; until?: (day: string) => string; onChange: (v: string) => void }) {
  return (
    <label>
      {label}
      <input type="date" value={value} max="2099-12-31" onChange={(e) => onChange(e.target.value)} />
      <span className="field-note-line">
        <span className="field-note">{until && isDay(value) ? endText(until(value)) : note}</span>
      </span>
    </label>
  );
}

/**
 * The dates only the pilot has. All optional: a briefing says which were not
 * given. They ask when things were done, as a logbook shows it, and the
 * regulation's arithmetic says until when: the pilot's by the country that
 * issued the licence, the aircraft's by the one it is registered in.
 */
export function PapersForm({
  profile,
  aircraft,
  onProfile,
  onAircraft,
}: {
  profile: ProfileInput;
  aircraft: AircraftInput;
  onProfile: (p: ProfileInput) => void;
  onAircraft: (a: AircraftInput) => void;
}) {
  const me = { ...noPilot, ...profile.papers };
  const ship = { ...noAircraft, ...aircraft.papers };
  const pilot = (patch: Partial<PilotPapersInput>) => onProfile({ ...profile, papers: { ...me, ...patch } });
  const craft = (patch: Partial<AircraftPapersInput>) => onAircraft({ ...aircraft, papers: { ...ship, ...patch } });
  const student = me.holds === 'student-permit';
  const american = me.rules === 'US';
  const basicMed = american && me.medical === 'basicmed';
  // Age decides a certificate's length; a Canadian student permit's is the same at any age, and BasicMed's is the same for everyone.
  const ageMatters = american ? !basicMed : !student;
  return (
    <>
      <h3 className="section-title">Dates</h3>
      <p className="explain">
        For a small aircraft flown privately, by the rules of the country that issued your licence and the one the aircraft is registered in. A school&apos;s aircraft
        is kept on its own schedule, and a medical for hire or reward runs out sooner. Each is checked for the day of the flight. Leave out what you don&apos;t have,
        and the briefing says it wasn&apos;t checked.
      </p>
      <fieldset>
        <legend>You</legend>
        <div className="grid">
          <label>
            Your licence is from
            <select value={me.rules} onChange={(e) => pilot({ rules: e.target.value as PapersRules })}>
              <option value="CA">Canada</option>
              <option value="US">the United States</option>
            </select>
          </label>
          <label>
            You hold
            <select value={me.holds} onChange={(e) => pilot({ holds: e.target.value as PilotPapersInput['holds'] })}>
              {HOLDS[me.rules].map(([value, words]) => (
                <option key={value} value={value}>
                  {words}
                </option>
              ))}
            </select>
          </label>
          {american && (
            <label>
              Your medical
              <select value={me.medical} onChange={(e) => pilot({ medical: e.target.value as PilotPapersInput['medical'] })}>
                <option value="certificate">a medical certificate</option>
                <option value="basicmed">BasicMed</option>
              </select>
            </label>
          )}
          {basicMed ? (
            <>
              <DayField
                label="BasicMed doctor's exam"
                value={me.medicalExam}
                note="the day on the comprehensive medical examination checklist"
                until={(d) => endOfMonthAfter(d, BASICMED_EXAM_MONTHS)}
                onChange={(v) => pilot({ medicalExam: v })}
              />
              <DayField label="BasicMed course" value={me.basicMedCourse} note="the day on the course completion certificate" until={(d) => endOfMonthAfter(d, BASICMED_COURSE_MONTHS)} onChange={(v) => pilot({ basicMedCourse: v })} />
            </>
          ) : (
            <DayField
              label="Medical exam"
              value={me.medicalExam}
              note={american ? 'the date of examination on the certificate' : 'the day of the exam or the declaration'}
              until={(d) => endOfMonthAfter(d, medicalMonths(me))}
              onChange={(v) => pilot({ medicalExam: v })}
            />
          )}
          {!student &&
            (american ? (
              <>
                <DayField label="Flight review" value={me.recurrentTraining} note="or a checkride, a proficiency check or a WINGS phase" until={(d) => endOfMonthAfter(d, 24)} onChange={(v) => pilot({ recurrentTraining: v })} />
                <DayField
                  label="Third landing back"
                  value={me.thirdLanding}
                  note="count back three takeoffs and landings in the same category, class and type, and give that day"
                  until={landingsUntil}
                  onChange={(v) => pilot({ thirdLanding: v })}
                />
                <DayField
                  label="Third night landing back"
                  value={me.thirdNightLanding}
                  note="the same, to a full stop, from an hour after sunset to an hour before sunrise"
                  until={landingsUntil}
                  onChange={(v) => pilot({ thirdNightLanding: v })}
                />
              </>
            ) : (
              <>
                <DayField label="Recurrent training" value={me.recurrentTraining} note="a flight review, a seminar, the questionnaire or a flight test" until={(d) => addMonths(d, 24)} onChange={(v) => pilot({ recurrentTraining: v })} />
                <DayField label="Fifth landing back" value={me.fifthLanding} note="count back five takeoffs and landings in your logbook, and give that day" until={(d) => addMonths(d, 6)} onChange={(v) => pilot({ fifthLanding: v })} />
                <DayField label="Fifth night landing back" value={me.fifthNightLanding} note="the same, counting only those at night" until={(d) => addMonths(d, 6)} onChange={(v) => pilot({ fifthNightLanding: v })} />
              </>
            ))}
        </div>
        {ageMatters && (
          <div className="checks">
            <label className="check">
              <input type="checkbox" checked={me.fortyOrOver} onChange={(e) => pilot({ fortyOrOver: e.target.checked })} />
              40 or older on the day of the medical exam
            </label>
          </div>
        )}
      </fieldset>
      <fieldset>
        <legend>The aircraft</legend>
        <div className="grid">
          <label>
            Registered in
            <select value={ship.rules} onChange={(e) => craft({ rules: e.target.value as PapersRules })}>
              <option value="CA">Canada (C-)</option>
              <option value="US">the United States (N-)</option>
            </select>
          </label>
          {ship.rules === 'US' ? (
            <>
              <DayField label="Annual inspection" value={ship.annual} note="the day it was signed off" until={(d) => endOfMonthAfter(d, 12)} onChange={(v) => craft({ annual: v })} />
              <DayField label="Altimeter and static test" value={ship.altimeter} note="needed for IFR in controlled airspace" until={(d) => endOfMonthAfter(d, 24)} onChange={(v) => craft({ altimeter: v })} />
              <DayField label="Transponder test" value={ship.transponder} note="with its altitude reporting" until={(d) => endOfMonthAfter(d, 24)} onChange={(v) => craft({ transponder: v })} />
              <DayField label="ELT inspection" value={ship.eltOperational} note="every 12 calendar months" until={(d) => endOfMonthAfter(d, 12)} onChange={(v) => craft({ eltOperational: v })} />
              <DayField label="ELT battery runs out" value={ship.eltBattery} note="the date marked on the transmitter" onChange={(v) => craft({ eltBattery: v })} />
            </>
          ) : (
            <>
              <DayField label="Annual inspection" value={ship.annual} note="the day it was signed out" until={(d) => endOfMonthAfter(d, 12)} onChange={(v) => craft({ annual: v })} />
              <DayField label="Altimeter calibration" value={ship.altimeter} note="for IFR, and VFR in Class B, C and transponder airspace" until={(d) => addMonths(d, 24)} onChange={(v) => craft({ altimeter: v })} />
              <DayField label="Transponder test" value={ship.transponder} note="with its altitude reporting" until={(d) => addMonths(d, 24)} onChange={(v) => craft({ transponder: v })} />
              <DayField label="ELT operational test" value={ship.eltOperational} note="every 12 months" until={(d) => addMonths(d, 12)} onChange={(v) => craft({ eltOperational: v })} />
              <DayField label="ELT performance test" value={ship.eltPerformance} note="for a 406 MHz ELT; leave empty for an older one" until={(d) => addMonths(d, 24)} onChange={(v) => craft({ eltPerformance: v })} />
              <DayField label="ELT battery runs out" value={ship.eltBattery} note="the date printed on it" onChange={(v) => craft({ eltBattery: v })} />
            </>
          )}
        </div>
      </fieldset>
    </>
  );
}
