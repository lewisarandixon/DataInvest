// US party control of the presidency, House and Senate since 1927, for the politics-and-markets charts.
// Each list holds [start date, party in control from that date]. Congress terms began on 4 March of odd years until
// 1933 and on 3 January from 1935. Sources: House/Senate party divisions (history.house.gov, senate.gov).
// Notes: the 72nd House (1931–33) was won narrowly by Republicans in Nov 1930 but Democrats held the majority by the
// time it organised (vacancies). The Senate was 50–50 in 2001 (Democratic until the 20 Jan inauguration via VP Gore,
// Republican via VP Cheney, then Democratic from 6 June after Jeffords left the GOP) and in 2021 (Democratic from 20 Jan
// via VP Harris). The 120th Congress (from 3 Jan 2027) follows Democrats winning both chambers in Nov 2026.

export type Party = 'D' | 'R'
export type Config = 'unified' | 'split' | 'opposition'

export const PRESIDENTS: [string, Party, string][] = [
  ['1923-08-02', 'R', 'Coolidge'], ['1929-03-04', 'R', 'Hoover'], ['1933-03-04', 'D', 'Roosevelt'], ['1945-04-12', 'D', 'Truman'],
  ['1953-01-20', 'R', 'Eisenhower'], ['1961-01-20', 'D', 'Kennedy'], ['1963-11-22', 'D', 'Johnson'], ['1969-01-20', 'R', 'Nixon'],
  ['1974-08-09', 'R', 'Ford'], ['1977-01-20', 'D', 'Carter'], ['1981-01-20', 'R', 'Reagan'], ['1989-01-20', 'R', 'Bush'],
  ['1993-01-20', 'D', 'Clinton'], ['2001-01-20', 'R', 'Bush'], ['2009-01-20', 'D', 'Obama'], ['2017-01-20', 'R', 'Trump'],
  ['2021-01-20', 'D', 'Biden'], ['2025-01-20', 'R', 'Trump'],
]
export const HOUSE: [string, Party][] = [
  ['1927-03-04', 'R'], ['1931-03-04', 'D'], ['1947-01-03', 'R'], ['1949-01-03', 'D'], ['1953-01-03', 'R'], ['1955-01-03', 'D'],
  ['1995-01-03', 'R'], ['2007-01-03', 'D'], ['2011-01-03', 'R'], ['2019-01-03', 'D'], ['2023-01-03', 'R'], ['2027-01-03', 'D'],
]
export const SENATE: [string, Party][] = [
  ['1927-03-04', 'R'], ['1933-03-04', 'D'], ['1947-01-03', 'R'], ['1949-01-03', 'D'], ['1953-01-03', 'R'], ['1955-01-03', 'D'],
  ['1981-01-03', 'R'], ['1987-01-03', 'D'], ['1995-01-03', 'R'], ['2001-01-03', 'D'], ['2001-01-20', 'R'], ['2001-06-06', 'D'],
  ['2003-01-03', 'R'], ['2007-01-03', 'D'], ['2015-01-03', 'R'], ['2021-01-20', 'D'], ['2025-01-03', 'R'], ['2027-01-03', 'D'],
]

const T = (d: string) => Date.parse(d)
function at<P>(tab: [string, P, ...unknown[]][], t: number): P {
  let v = tab[0][1]
  for (const row of tab) if (T(row[0]) <= t) v = row[1]
  return v
}

export interface Regime { pres: Party; house: Party; senate: Party; cfg: Config; president: string }

export function regimeAt(t: number): Regime {
  const pres = at(PRESIDENTS, t)
  const president = PRESIDENTS.filter((r) => T(r[0]) <= t).at(-1)?.[2] ?? ''
  const house = at(HOUSE, t)
  const senate = at(SENATE, t)
  const n = Number(house === pres) + Number(senate === pres)
  return { pres, house, senate, cfg: n === 2 ? 'unified' : n === 1 ? 'split' : 'opposition', president }
}

export const PARTY_NAME: Record<Party, string> = { D: 'Democratic', R: 'Republican' }
export const CFG_NAME: Record<Config, string> = { unified: 'unified', split: 'split Congress', opposition: 'opposition Congress' }
export const comboLabel = (r: { pres: Party; cfg: Config }) =>
  r.cfg === 'unified' ? `Unified ${r.pres}` : r.cfg === 'split' ? `${r.pres} president, split Congress` : `${r.pres} president, ${r.pres === 'D' ? 'R' : 'D'} Congress`

/** Every regime change (president, House or Senate) as [start, end) spans. */
export function regimeSpans(from: number, to: number): { a: number; b: number; r: Regime }[] {
  const dates = [...new Set([...PRESIDENTS, ...HOUSE, ...SENATE].map((r) => T(r[0])))].filter((t) => t > from && t < to).sort((a, b) => a - b)
  const cuts = [from, ...dates, to]
  return cuts.slice(0, -1).map((a, i) => ({ a, b: cuts[i + 1], r: regimeAt(a) }))
}

/** US federal election days (Tuesday after the first Monday in November). */
export function electionDay(y: number): number {
  const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay()
  return Date.UTC(y, 10, 1 + ((8 - nov1) % 7) + 1)
}
/** Day the Congress (and, in presidential years, the president) elected in year y takes office. */
export const newCongressDay = (y: number) => (y >= 1934 ? Date.UTC(y + 1, 0, 3) : Date.UTC(y + 1, 2, 4))
export const newPresidentDay = (y: number) => (y >= 1936 ? Date.UTC(y + 1, 0, 20, 12) : Date.UTC(y + 1, 2, 4, 12))
