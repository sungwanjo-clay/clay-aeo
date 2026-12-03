import { addDays, type ISODate } from './dates'

/**
 * Clay's fiscal calendar: the year starts Feb 1. Q1 = Feb–Apr, Q2 = May–Jul, Q3 = Aug–Oct, Q4 = Nov–Jan (ends in the
 * next calendar year). Derived from the date, so quarter-to-date and year-to-date work for any day, whether or not a
 * goal is configured for that quarter (lib/plg/config.ts DEFAULT_QUARTERS holds the goals).
 */
const pad = (n: number) => String(n).padStart(2, '0')
const firstOf = (y: number, m: number): ISODate => { const yy = y + Math.floor((m - 1) / 12), mm = ((m - 1) % 12 + 12) % 12 + 1; return `${yy}-${pad(mm)}-01` as ISODate }

/** Feb 1 that starts the fiscal year containing `d`. */
export function fiscalYearStart(d: ISODate): ISODate {
  const y = +d.slice(0, 4), m = +d.slice(5, 7)
  return firstOf(m >= 2 ? y : y - 1, 2)
}

/** The fiscal quarter containing `d`: label Q1–Q4, first and last day. */
export function fiscalQuarter(d: ISODate): { label: string; start: ISODate; end: ISODate } {
  const fy = fiscalYearStart(d), y = +fy.slice(0, 4)
  const monthsIn = (+d.slice(0, 4) - y) * 12 + (+d.slice(5, 7) - 2)   // 0 = Feb of the fiscal year
  const q = Math.floor(monthsIn / 3)                                    // 0..3
  const start = firstOf(y, 2 + q * 3)
  const end = addDays(firstOf(y, 5 + q * 3), -1)
  return { label: `Q${q + 1}`, start, end }
}
