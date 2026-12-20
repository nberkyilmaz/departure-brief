/**
 * The graphic area forecast: NAV CANADA's charts of cloud and weather, and
 * of icing, turbulence and freezing level, for each of the country's GFA
 * regions, issued four times a day with pictures for now, six and twelve
 * hours on.
 *
 * It is the area forecast a Canadian VFR pilot reads, and the one thing
 * the briefing cannot: between the stations it only knows what the pilot
 * reports and the advisories say. So the charts are shown beside it, as
 * NAV CANADA draws them, and not judged. Which charts a field falls in, and
 * which picture is nearest a time, comes from NAV CANADA's own list,
 * through the relay because that list is not served to other sites; the
 * pictures themselves are, and come straight from NAV CANADA.
 */
import type { PointReview, StoredBriefing } from './types.js';

export const GFA_IMAGES = 'https://plan.navcanada.ca/weather/images/';
/** NAV CANADA's own page, for when the charts cannot be shown here. */
export const GFA_PAGE = 'https://plan.navcanada.ca/wxrecall/';
/** The Aviation Weather Center's, for the American part of a flight. */
export const US_GFA_PAGE = 'https://aviationweather.gov/gfa/';

const HOUR = 3_600_000;
/** The list is fetched now, so it only goes with a briefing of about now. */
export const FRESH_BRIEFING_MS = 3 * HOUR;
/** Half the six hours between one picture and the next: further from all of them than this, none is shown. */
const NEAREST_MS = 3 * HOUR;

export type GfaChart = 'CLDWX' | 'TURBC';
export const CHART_NAME: Readonly<Record<GfaChart, string>> = {
  CLDWX: 'Clouds and weather',
  TURBC: 'Icing, turbulence and freezing level',
};

/** The regions, as NAV CANADA names them. */
export const REGION_NAME: Readonly<Record<string, string>> = {
  GFACN31: 'Pacific',
  GFACN32: 'Prairies',
  GFACN33: 'Ontario and Quebec',
  GFACN34: 'Atlantic',
  GFACN35: 'Yukon and Northwest Territories',
  GFACN36: 'Nunavut',
  GFACN37: 'Arctic',
};

export interface GfaFrame {
  /** GFACN31 to GFACN37. */
  readonly region: string;
  readonly chart: GfaChart;
  /** The instant the picture is of. */
  readonly validAt: string;
  /** When NAV CANADA made the picture. */
  readonly madeAt: string;
  /** Drawn again after the issue, as an amendment. */
  readonly amended: boolean;
  readonly url: string;
}

/** CFPS writes UTC without saying so. */
const utc = (t: string): number => Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(t) ? t : `${t}Z`);
const iso = (ms: number): string => new Date(ms).toISOString();

interface FrameList {
  readonly sv: string;
  readonly frames: readonly { readonly sv: string; readonly images: readonly { readonly id: number; readonly created: string }[] }[];
}

/**
 * From NAV CANADA's answer for one field, the picture of each chart nearest
 * the time given, from the latest issue. A chart whose pictures are all
 * more than three hours from it gives none.
 */
export function framesNear(answer: unknown, at: number): GfaFrame[] {
  const data = (answer as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: GfaFrame[] = [];
  for (const item of data) {
    let record: { sub_product?: unknown; geography?: unknown; frame_lists?: unknown };
    try {
      record = JSON.parse((item as { text: string }).text);
    } catch {
      continue;
    }
    const chart = record.sub_product;
    if ((chart !== 'CLDWX' && chart !== 'TURBC') || typeof record.geography !== 'string' || !Array.isArray(record.frame_lists)) continue;
    const latest = (record.frame_lists as FrameList[]).reduce<FrameList | null>((a, b) => (a === null || utc(b.sv) > utc(a.sv) ? b : a), null);
    let best: { at: number; id: number; made: number; amended: boolean } | null = null;
    for (const frame of latest?.frames ?? []) {
      // An amendment is a further picture of the same frame, made later; the last made is the one in force.
      const made = frame.images.map((i) => ({ id: i.id, made: utc(i.created) })).filter((i) => Number.isFinite(i.made));
      const image = made.reduce<{ id: number; made: number } | null>((a, b) => (a === null || b.made > a.made ? b : a), null);
      const validAt = utc(frame.sv);
      if (!image || !Number.isFinite(validAt)) continue;
      if (best === null || Math.abs(validAt - at) < Math.abs(best.at - at)) best = { at: validAt, id: image.id, made: image.made, amended: made.length > 1 };
    }
    if (best === null || Math.abs(best.at - at) > NEAREST_MS) continue;
    out.push({ region: record.geography, chart, validAt: iso(best.at), madeAt: iso(best.made), amended: best.amended, url: `${GFA_IMAGES}${best.id}.image` });
  }
  return out;
}

/** A Canadian aerodrome's identifier, rather than an American one or a position typed in. */
const canadian = (id: string): boolean => /^C[A-Z0-9]{3}$/.test(id);
const american = (id: string): boolean => /^(K[A-Z0-9]{3}|P[AHGFJKMOPW][A-Z0-9]{2})$/.test(id);

/**
 * The Canadian fields to ask about, each with the time to show the charts
 * for: the middle of the time the flight is at its Canadian ends, so a
 * short flight in one region gets one picture of each chart. The alternate
 * is asked about too, at its own time, in case it lies in another region.
 */
export function gfaAsks(stored: StoredBriefing): { site: string; at: number }[] {
  const b = stored.document.briefing;
  const ends = b.points.filter((p) => canadian(p.waypoint));
  const asks: { site: string; at: number }[] = [];
  if (ends.length > 0) {
    const times = ends.map((p) => Date.parse(p.at));
    const middle = (Math.min(...times) + Math.max(...times)) / 2;
    for (const p of ends) asks.push({ site: p.waypoint, at: middle });
  }
  const alternate: PointReview | null = b.alternate ?? null;
  if (alternate && canadian(alternate.waypoint)) asks.push({ site: alternate.waypoint, at: Date.parse(alternate.at) });
  return asks;
}

export const touchesUS = (stored: StoredBriefing): boolean => {
  const b = stored.document.briefing;
  return [...b.points, ...(b.alternate ? [b.alternate] : [])].some((p) => american(p.waypoint));
};
