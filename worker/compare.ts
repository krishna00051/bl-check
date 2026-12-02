// Field comparison rules. Pure functions: no I/O.
import type { MatchRule } from '../shared/domain';

/** Rule used while a field's rule is still "To be defined" in the Field map. */
export const DEFAULT_RULE: Record<string, MatchRule> = {
  consignee_details: 'normalised',
  notify_details: 'normalised',
  notify2_details: 'normalised',
  delivery_address: 'normalised',
  booking_no: 'exact',
  port_of_loading: 'normalised',
  port_of_discharge: 'normalised',
  place_of_delivery: 'normalised',
  item_description: 'normalised',
  package_quantity: 'number_tolerance',
  gross_weight: 'number_tolerance',
  net_weight: 'number_tolerance',
  hs_code: 'exact',
  invoice_no: 'exact',
  invoice_date: 'date',
  consignee_code: 'exact',
  marks_numbers: 'normalised',
  container_size: 'exact',
  container_no: 'exact',
  seal_no: 'exact',
  vessel_voyage: 'normalised',
  shipping_bill_no: 'exact',
  shipping_bill_date: 'date',
};

export const RULE_EXPLAIN: Record<MatchRule, string> = {
  tbd: '',
  exact: 'Letters and digits must be identical (spaces, dots, dashes ignored)',
  normalised: 'Every word of the source must appear on the BL (case, punctuation, line breaks ignored)',
  number_tolerance: 'Numbers must agree within the tolerance (units and commas ignored)',
  date: 'Same calendar date, whatever the format',
};

const blank = (v: unknown): v is null | undefined | '' => v === null || v === undefined || String(v).trim() === '';
export const alnum = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');
const words = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter(Boolean);

function containerSize(s: string) {
  return alnum(s)
    .replace(/(FT|FEET|FOOT)/g, '')
    .replace(/(HIGHCUBE|HQ|HCUBE)/g, 'HC')
    .replace(/(GENERALPURPOSE|DRYVAN|DRY|DV|STANDARD|STD)/g, 'GP');
}

export function parseNumber(s: string): number | null {
  const m = s.replace(/,/g, '').match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
/** Returns YYYY-MM-DD or null. Day-first for numeric dates (Indian convention). */
export function parseDate(s: string): string | null {
  const t = s.trim().toUpperCase();
  let m = t.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = t.match(/^(\d{1,2})[-\s.]*([A-Z]{3})[A-Z]*[-\s.,]*(\d{2,4})/);
  if (m && MONTHS.includes(m[2])) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${String(MONTHS.indexOf(m[2]) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return null;
}

/** true = match, false = mismatch. Caller handles a blank source as "no source". */
export function valuesMatch(rule: MatchRule, key: string, bl: string | null | undefined, src: string, tolerance: number | null): boolean {
  if (blank(bl)) return false;
  const b = String(bl);
  switch (rule) {
    case 'number_tolerance': {
      const x = parseNumber(b);
      const y = parseNumber(src);
      return x !== null && y !== null && Math.abs(x - y) <= (tolerance ?? 0) + 1e-9;
    }
    case 'date': {
      const x = parseDate(b);
      const y = parseDate(src);
      return x !== null && x === y;
    }
    case 'exact':
    case 'tbd':
      return key === 'container_size' ? containerSize(b) === containerSize(src) : alnum(b) === alnum(src);
    case 'normalised': {
      const bw = new Set(words(b));
      return words(src).every((w) => bw.has(w));
    }
  }
}

export { blank };
