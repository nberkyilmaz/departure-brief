import { isDay, medicalMonths, endOfMonthAfter, addMonths, dayText } from '@depbrief/core/judge';
import type { AircraftInput, AircraftPapersInput, PilotPapersInput, ProfileInput } from './types.js';

const noPilot: PilotPapersInput = { holds: 'licence', medicalExam: '', fortyOrOver: false, recurrentTraining: '', fifthLanding: '', fifthNightLanding: '' };
const noAircraft: AircraftPapersInput = { annual: '', altimeter: '', transponder: '', eltOperational: '', eltPerformance: '', eltBattery: '' };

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
 * regulation's arithmetic says until when.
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
  return (
    <>
      <h3 className="section-title">Dates, by the Canadian rules</h3>
      <p className="explain">
        For a Canadian licence and a small aircraft flown privately. A school&apos;s aircraft is kept on its own schedule, and a medical for hire or reward runs out
        sooner. Each is checked for the day of the flight. Leave out what you don&apos;t have, and the briefing says it wasn&apos;t checked.
      </p>
      <fieldset>
        <legend>You</legend>
        <div className="grid">
          <label>
            You hold
            <select value={me.holds} onChange={(e) => pilot({ holds: e.target.value as PilotPapersInput['holds'] })}>
              <option value="licence">a pilot licence</option>
              <option value="recreational-permit">a recreational permit</option>
              <option value="student-permit">a student pilot permit</option>
            </select>
          </label>
          <DayField label="Medical exam" value={me.medicalExam} note="the day of the exam or the declaration" until={(d) => endOfMonthAfter(d, medicalMonths(me))} onChange={(v) => pilot({ medicalExam: v })} />
          {!student && (
            <>
              <DayField label="Recurrent training" value={me.recurrentTraining} note="a flight review, a seminar, the questionnaire or a flight test" until={(d) => addMonths(d, 24)} onChange={(v) => pilot({ recurrentTraining: v })} />
              <DayField label="Fifth landing back" value={me.fifthLanding} note="count back five takeoffs and landings in your logbook, and give that day" until={(d) => addMonths(d, 6)} onChange={(v) => pilot({ fifthLanding: v })} />
              <DayField label="Fifth night landing back" value={me.fifthNightLanding} note="the same, counting only those at night" until={(d) => addMonths(d, 6)} onChange={(v) => pilot({ fifthNightLanding: v })} />
            </>
          )}
        </div>
        {!student && (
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
          <DayField label="Annual inspection" value={ship.annual} note="the day it was signed out" until={(d) => endOfMonthAfter(d, 12)} onChange={(v) => craft({ annual: v })} />
          <DayField label="Altimeter calibration" value={ship.altimeter} note="for IFR, and VFR in Class B, C and transponder airspace" until={(d) => addMonths(d, 24)} onChange={(v) => craft({ altimeter: v })} />
          <DayField label="Transponder test" value={ship.transponder} note="with its altitude reporting" until={(d) => addMonths(d, 24)} onChange={(v) => craft({ transponder: v })} />
          <DayField label="ELT operational test" value={ship.eltOperational} note="every 12 months" until={(d) => addMonths(d, 12)} onChange={(v) => craft({ eltOperational: v })} />
          <DayField label="ELT performance test" value={ship.eltPerformance} note="for a 406 MHz ELT; leave empty for an older one" until={(d) => addMonths(d, 24)} onChange={(v) => craft({ eltPerformance: v })} />
          <DayField label="ELT battery runs out" value={ship.eltBattery} note="the date printed on it" onChange={(v) => craft({ eltBattery: v })} />
        </div>
      </fieldset>
    </>
  );
}
