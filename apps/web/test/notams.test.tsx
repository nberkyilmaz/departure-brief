/**
 * The NOTAM list as a pilot reads it. Where nothing ranked them, the page
 * says what to do about it rather than how the software is set up.
 */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NotamPanel, rowText } from '../src/NotamPanel.js';
import type { NotamDocument, NotamItem } from '../src/types.js';

const item = (over: Partial<NotamItem>): NotamItem => ({
  sha256: 'a'.repeat(64),
  id: 'A1234/26',
  raw: 'CYSN RWY 06/24 CLSD',
  text: 'RWY 06/24 CLSD',
  qcode: 'QMRLC',
  qcodeMeaning: { subject: 'Runway', condition: 'Closed', traffic: null, purpose: null, scope: null },
  locations: ['CYSN'],
  from: null,
  to: null,
  schedule: null,
  sites: ['CYSN'],
  supersededBy: null,
  classification: { time: 'active', near: true, inScope: true, distanceNm: 0, reasons: ['in force during the flight'] },
  rank: 'not-assessed',
  assessment: null,
  assessmentError: null,
  rule: null,
  ...over,
});

const doc = (items: NotamItem[], model: string | null = null): NotamDocument => ({
  sites: ['CYSN'],
  model,
  promptVersion: 1,
  counts: { critical: 0, advisory: 0, unverified: 0, 'not-assessed': items.length, irrelevant: 0, 'out-of-scope': 0 },
  fetchErrors: [],
  items,
});

describe('NOTAMs nothing ranked', () => {
  it('asks the pilot to read them, and says nothing about a model', () => {
    const { container } = render(<NotamPanel doc={doc([item({})])} />);
    expect(screen.getByText('Not sorted, so read each one')).toBeTruthy();
    expect(container.textContent).not.toMatch(/model/i);
    expect(container.textContent).toMatch(/the rest are left for you to read/);
  });

  it('names the model when one did the ranking', () => {
    const { container } = render(<NotamPanel doc={doc([item({})], 'qwen2.5:7b')} />);
    expect(container.textContent).toMatch(/ranked by qwen2\.5:7b/);
  });
});

describe("a NOTAM's row", () => {
  const long =
    'MULTIPLE CRANES WITHIN 1000FT RADIUS CENTRED ON 431252N 0791228W APRX 1.4NM BFR THR 11 AND 1.1NM NORTH EXTENDED RCL. 213FT AGL 512FT AMSL. NOT LGTD';

  it('gives the ones nothing sorted whole, since the pilot has to read them', () => {
    const { container } = render(<NotamPanel doc={doc([item({ text: long })])} />);
    expect(container.querySelector('.notam-summary')!.textContent).toBe(long);
  });

  it('cuts any other long one at a word, and says it is cut', () => {
    const shown = rowText(item({ text: long, rank: 'irrelevant' }));
    expect(shown.endsWith('…')).toBe(true);
    expect(shown.length).toBeLessThanOrEqual(141);
    const kept = shown.slice(0, -1);
    expect(long.startsWith(kept)).toBe(true);
    expect(long[kept.length]).toMatch(/[\s,.;:]/);
    expect(rowText(item({ text: 'TWY L CLSD.', rank: 'irrelevant' }))).toBe('TWY L CLSD.');
  });
});
