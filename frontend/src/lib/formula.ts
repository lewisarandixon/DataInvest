// Workbench formula language: tokenizer, recursive-descent parser and evaluator over time series.
// Series are Point[] = [epoch ms UTC, value][], sorted ascending.
import type { Point } from '../api'

const DAY = 86_400_000
/** Forward-fill a series at most this long past its last observation when aligning with others. */
const FFILL_TAIL = 45 * DAY

/* ------------------------------------------------------------------ errors */

export class FormulaError extends Error {
  pos: number
  constructor(message: string, pos: number) {
    super(message)
    this.pos = pos
  }
}

/* --------------------------------------------------------------- tokenizer */

type TokType = 'num' | 'ident' | 'ref' | 'str' | 'op' | 'lp' | 'rp' | 'comma' | 'eof'
interface Tok { type: TokType; text: string; pos: number; value?: number }

export function tokenize(src: string): Tok[] {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    const start = i
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i))
      if (!m) throw new FormulaError(`Invalid number`, i)
      i += m[0].length
      out.push({ type: 'num', text: m[0], pos: start, value: Number(m[0]) })
    } else if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!
      i += m[0].length
      out.push({ type: 'ident', text: m[0], pos: start })
    } else if (c === '[') {
      const end = src.indexOf(']', i)
      if (end < 0) throw new FormulaError(`Missing "]" to close series reference`, i)
      const id = src.slice(i + 1, end).trim()
      if (!id) throw new FormulaError(`Empty series reference "[]"`, i)
      out.push({ type: 'ref', text: id, pos: start })
      i = end + 1
    } else if (c === "'" || c === '"') {
      const end = src.indexOf(c, i + 1)
      if (end < 0) throw new FormulaError(`Unterminated string`, i)
      out.push({ type: 'str', text: src.slice(i + 1, end), pos: start })
      i = end + 1
    } else if ('+-*/^'.includes(c)) {
      out.push({ type: 'op', text: c, pos: start }); i++
    } else if (c === '(') { out.push({ type: 'lp', text: c, pos: start }); i++ }
    else if (c === ')') { out.push({ type: 'rp', text: c, pos: start }); i++ }
    else if (c === ',') { out.push({ type: 'comma', text: c, pos: start }); i++ }
    else throw new FormulaError(`Unexpected character "${c}"`, i)
  }
  out.push({ type: 'eof', text: '', pos: src.length })
  return out
}

/* ------------------------------------------------------------------ parser */

export type Node =
  | { type: 'num'; value: number; pos: number }
  | { type: 'str'; value: string; pos: number }
  | { type: 'ref'; id: string; pos: number }
  | { type: 'var'; name: string; pos: number }
  | { type: 'call'; name: string; args: Node[]; pos: number }
  | { type: 'bin'; op: string; l: Node; r: Node; pos: number }
  | { type: 'neg'; x: Node; pos: number }

/**
 * Grammar (lowest to highest precedence):
 *   expr  := term (('+'|'-') term)*
 *   term  := unary (('*'|'/') unary)*
 *   unary := '-' unary | '+' unary | power
 *   power := atom ('^' unary)?          (right-associative; -2^2 = -(2^2))
 *   atom  := number | string | [series.id] | ident | ident '(' args ')' | '(' expr ')'
 */
export function parse(src: string): Node {
  const toks = tokenize(src)
  let k = 0
  const peek = () => toks[k]
  const next = () => toks[k++]
  const expect = (type: TokType, what: string) => {
    const t = peek()
    if (t.type !== type) throw new FormulaError(`Expected ${what}${t.type === 'eof' ? ' but the formula ended' : ` but found "${t.text}"`}`, t.pos)
    return next()
  }

  function expr(): Node {
    let l = term()
    while (peek().type === 'op' && (peek().text === '+' || peek().text === '-')) {
      const t = next()
      l = { type: 'bin', op: t.text, l, r: term(), pos: t.pos }
    }
    return l
  }
  function term(): Node {
    let l = unary()
    while (peek().type === 'op' && (peek().text === '*' || peek().text === '/')) {
      const t = next()
      l = { type: 'bin', op: t.text, l, r: unary(), pos: t.pos }
    }
    return l
  }
  function unary(): Node {
    const t = peek()
    if (t.type === 'op' && t.text === '-') { next(); return { type: 'neg', x: unary(), pos: t.pos } }
    if (t.type === 'op' && t.text === '+') { next(); return unary() }
    return power()
  }
  function power(): Node {
    const base = atom()
    if (peek().type === 'op' && peek().text === '^') {
      const t = next()
      return { type: 'bin', op: '^', l: base, r: unary(), pos: t.pos }
    }
    return base
  }
  function atom(): Node {
    const t = next()
    switch (t.type) {
      case 'num': return { type: 'num', value: t.value!, pos: t.pos }
      case 'str': return { type: 'str', value: t.text, pos: t.pos }
      case 'ref': return { type: 'ref', id: t.text, pos: t.pos }
      case 'lp': {
        const e = expr()
        expect('rp', '")"')
        return e
      }
      case 'ident': {
        if (peek().type === 'lp') {
          next()
          const args: Node[] = []
          if (peek().type !== 'rp') {
            args.push(expr())
            while (peek().type === 'comma') { next(); args.push(expr()) }
          }
          expect('rp', `")" to close ${t.text}(`)
          return { type: 'call', name: t.text.toLowerCase(), args, pos: t.pos }
        }
        return { type: 'var', name: t.text, pos: t.pos }
      }
      case 'eof': throw new FormulaError('Formula ended unexpectedly', t.pos)
      default: throw new FormulaError(`Unexpected "${t.text}"`, t.pos)
    }
  }

  const root = expr()
  const t = peek()
  if (t.type !== 'eof') throw new FormulaError(`Unexpected "${t.text}" (missing operator?)`, t.pos)
  return root
}

/** Variables (m1, f2, …) and bracketed series ids a parsed formula uses. */
export function references(node: Node): { vars: Set<string>; ids: Set<string> } {
  const vars = new Set<string>()
  const ids = new Set<string>()
  const walk = (n: Node) => {
    if (n.type === 'var') { if (!(n.name.toLowerCase() in CONSTANTS)) vars.add(n.name.toLowerCase()) }
    else if (n.type === 'ref') ids.add(n.id)
    else if (n.type === 'call') n.args.forEach(walk)
    else if (n.type === 'bin') { walk(n.l); walk(n.r) }
    else if (n.type === 'neg') walk(n.x)
  }
  walk(node)
  return { vars, ids }
}

/* -------------------------------------------------------------- evaluation */

export type Value = number | string | Point[]

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E }

export interface EvalEnv {
  /** m1.., f1.. (lower-case keys) */
  vars: Record<string, Point[] | number>
  /** raw series by id for [id] references */
  series: Record<string, Point[]>
}

const isSeries = (v: Value): v is Point[] => Array.isArray(v)

/** Median spacing of a series in days (Infinity for < 2 points). */
function spacingDays(s: Point[]): number {
  if (s.length < 2) return Infinity
  const n = Math.min(s.length - 1, 400)
  const gaps: number[] = []
  const from = s.length - 1 - n
  for (let i = from + 1; i < s.length; i++) gaps.push((s[i][0] - s[i - 1][0]) / DAY)
  gaps.sort((a, b) => a - b)
  return gaps[gaps.length >> 1]
}
/** Daily-ish series (crypto 7-day, stocks 5-day): windows are calendar days. Otherwise observations. */
const isDaily = (s: Point[]) => spacingDays(s) <= 1.5

const finite = (s: Point[]): Point[] => s.filter((p) => Number.isFinite(p[1]))

/**
 * Combine two series on the union of their dates. Each side is forward-filled from its first
 * observation until its last observation + 45 days (never before its start).
 */
export function alignWith(a: Point[], b: Point[], f: (x: number, y: number) => number): Point[] {
  const times: number[] = []
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    const ta = i < a.length ? a[i][0] : Infinity
    const tb = j < b.length ? b[j][0] : Infinity
    const t = Math.min(ta, tb)
    times.push(t)
    if (ta === t) i++
    if (tb === t) j++
  }
  const out: Point[] = []
  if (!a.length || !b.length) return out
  const aEnd = a[a.length - 1][0] + FFILL_TAIL
  const bEnd = b[b.length - 1][0] + FFILL_TAIL
  i = 0; j = 0
  let av: number | undefined, bv: number | undefined
  for (const t of times) {
    while (i < a.length && a[i][0] <= t) av = a[i++][1]
    while (j < b.length && b[j][0] <= t) bv = b[j++][1]
    if (av === undefined || bv === undefined || t > aEnd || t > bEnd) continue
    const v = f(av, bv)
    if (Number.isFinite(v)) out.push([t, v])
  }
  return out
}

function mapS(s: Point[], f: (v: number) => number): Point[] {
  const out: Point[] = []
  for (const [t, v] of s) { const r = f(v); if (Number.isFinite(r)) out.push([t, r]) }
  return out
}

/** Elementwise combination of any two numeric values (series or scalars). */
function combine(a: Value, b: Value, f: (x: number, y: number) => number, pos: number, what: string): Value {
  if (typeof a === 'string' || typeof b === 'string') throw new FormulaError(`Text can't be used in ${what}`, pos)
  if (isSeries(a) && isSeries(b)) return alignWith(a, b, f)
  if (isSeries(a)) return mapS(a, (x) => f(x, b as number))
  if (isSeries(b)) return mapS(b, (y) => f(a as number, y))
  return f(a, b)
}

/**
 * Start index of the trailing window ending at i, or -1 while the window is still warming up.
 * Daily-ish: window = n calendar days. Otherwise: n observations.
 */
function windowStarts(s: Point[], n: number): number[] {
  const starts = new Array<number>(s.length)
  if (isDaily(s)) {
    const span = n * DAY
    let i0 = 0
    for (let i = 0; i < s.length; i++) {
      while (s[i0][0] <= s[i][0] - span) i0++
      starts[i] = s[i][0] - s[0][0] >= span - DAY ? i0 : -1
    }
  } else {
    for (let i = 0; i < s.length; i++) starts[i] = i - n + 1 >= 0 ? i - n + 1 : -1
  }
  return starts
}

function rolling(s: Point[], n: number, f: (vals: number[]) => number): Point[] {
  const starts = windowStarts(s, n)
  const out: Point[] = []
  // O(n·w) is fine for workbench sizes; sums use running totals below where it matters.
  for (let i = 0; i < s.length; i++) {
    if (starts[i] < 0) continue
    const vals: number[] = []
    for (let k = starts[i]; k <= i; k++) vals.push(s[k][1])
    const v = f(vals)
    if (Number.isFinite(v)) out.push([s[i][0], v])
  }
  return out
}

function rollingSum(s: Point[], n: number, mean: boolean): Point[] {
  const starts = windowStarts(s, n)
  const out: Point[] = []
  let sum = 0
  let i0 = 0
  for (let i = 0; i < s.length; i++) {
    sum += s[i][1]
    if (starts[i] < 0) continue
    while (i0 < starts[i]) sum -= s[i0++][1]
    out.push([s[i][0], mean ? sum / (i - i0 + 1) : sum])
  }
  return out
}

/** Value n periods earlier (calendar days for daily-ish series, observations otherwise). */
function lookback(s: Point[], n: number): Point[] {
  const out: Point[] = []
  if (isDaily(s)) {
    let j = 0
    for (const [t] of s) {
      const target = t - n * DAY
      if (target < s[0][0]) continue
      while (j + 1 < s.length && s[j + 1][0] <= target) j++
      out.push([t, s[j][1]])
    }
  } else {
    for (let i = n; i < s.length; i++) out.push([s[i][0], s[i - n][1]])
  }
  return out
}

function sampleStd(vals: number[]): number {
  if (vals.length < 2) return NaN
  const m = vals.reduce((a, b) => a + b, 0) / vals.length
  return Math.sqrt(vals.reduce((a, b) => a + (b - m) ** 2, 0) / (vals.length - 1))
}

function pearson(xs: number[], ys: number[]): number {
  const n = xs.length
  if (n < 3) return NaN
  let sx = 0, sy = 0
  for (let i = 0; i < n; i++) { sx += xs[i]; sy += ys[i] }
  const mx = sx / n, my = sy / n
  let cov = 0, vx = 0, vy = 0
  for (let i = 0; i < n; i++) {
    const dx = xs[i] - mx, dy = ys[i] - my
    cov += dx * dy; vx += dx * dx; vy += dy * dy
  }
  return cov / Math.sqrt(vx * vy)
}

const parseDate = (s: string, pos: number): number => {
  const t = Date.parse(s)
  if (!Number.isFinite(t)) throw new FormulaError(`"${s}" is not a date (use 'YYYY-MM-DD')`, pos)
  return t
}

/* --------------------------------------------------------- function table */

interface FnDoc { sig: string; desc: string }

/** Reference shown on the Workbench page. */
export const FUNCTION_DOCS: FnDoc[] = [
  { sig: 'sma(x, n)', desc: 'Simple moving average over the trailing window.' },
  { sig: 'ema(x, n)', desc: 'Exponential moving average, span n (α = 2/(n+1)); on daily series decay is per calendar day.' },
  { sig: 'std(x, n)', desc: 'Rolling sample standard deviation.' },
  { sig: 'cumstd(x)', desc: 'Expanding (all history to date) standard deviation.' },
  { sig: 'cumsum(x)', desc: 'Running total.' },
  { sig: 'sum(x, n)', desc: 'Rolling sum over the trailing window.' },
  { sig: 'roc(x, n)', desc: 'Rate of change in % versus n periods earlier: (x / lookback(x, n) − 1) × 100.' },
  { sig: 'lookback(x, n)', desc: 'The value n periods earlier.' },
  { sig: 'corr(a, b, n)', desc: 'Rolling Pearson correlation of two series (aligned on dates).' },
  { sig: 'log(x, base?)', desc: 'Logarithm; natural log if no base. Also log10(x), log2(x).' },
  { sig: 'pow(x, y)', desc: 'x to the power y (same as x ^ y).' },
  { sig: 'sqrt(x) · exp(x) · abs(x)', desc: 'Square root, eˣ, absolute value.' },
  { sig: 'sin(x) · cos(x)', desc: 'Trigonometry (radians).' },
  { sig: "min(x, 'from'?, 'to'?)", desc: 'With one series: its minimum over the whole range (or the date range) as a constant. min(a, b): elementwise minimum. Same for max.' },
  { sig: 'cummin(x) · cummax(x)', desc: 'Running minimum / maximum to date (e.g. drawdown = x / cummax(x) − 1).' },
  { sig: "startfrom(x, 'YYYY-MM-DD')", desc: 'Drop values before a date.' },
  { sig: "slice(x, 'from', 'to')", desc: 'Keep values between two dates (inclusive).' },
]

/* -------------------------------------------------------------- evaluator */

export function evaluate(node: Node, env: EvalEnv): Value {
  const ev = (n: Node): Value => evaluate(n, env)
  switch (node.type) {
    case 'num': return node.value
    case 'str': return node.value
    case 'ref': {
      const s = env.series[node.id]
      if (!s) throw new FormulaError(`Unknown series [${node.id}]`, node.pos)
      if (!s.length) throw new FormulaError(`Series [${node.id}] has no data`, node.pos)
      return s
    }
    case 'var': {
      const name = node.name.toLowerCase()
      if (name in CONSTANTS) return CONSTANTS[name]
      const v = env.vars[name]
      if (v === undefined) throw new FormulaError(`Unknown name "${node.name}" (use m1…, earlier f…, a constant, or [series.id])`, node.pos)
      return v
    }
    case 'neg': {
      const v = ev(node.x)
      if (typeof v === 'string') throw new FormulaError(`Can't negate text`, node.pos)
      return isSeries(v) ? mapS(v, (x) => -x) : -v
    }
    case 'bin': {
      const l = ev(node.l), r = ev(node.r)
      const ops: Record<string, (x: number, y: number) => number> = {
        '+': (x, y) => x + y, '-': (x, y) => x - y, '*': (x, y) => x * y, '/': (x, y) => x / y, '^': (x, y) => x ** y,
      }
      return combine(l, r, ops[node.op], node.pos, `"${node.op}"`)
    }
    case 'call': return callFn(node, node.args.map(ev))
  }
}

function callFn(node: Extract<Node, { type: 'call' }>, args: Value[]): Value {
  const { name, pos } = node
  const arity = (min: number, max = min) => {
    if (args.length < min || args.length > max) {
      const want = min === max ? `${min}` : `${min}–${max}`
      throw new FormulaError(`${name}() takes ${want} argument${max === 1 ? '' : 's'}, got ${args.length}`, pos)
    }
  }
  const series = (i: number): Point[] => {
    const v = args[i]
    if (!isSeries(v)) throw new FormulaError(`${name}(): argument ${i + 1} must be a series`, pos)
    return v
  }
  const num = (i: number): number => {
    const v = args[i]
    if (typeof v !== 'number') throw new FormulaError(`${name}(): argument ${i + 1} must be a number`, pos)
    return v
  }
  const period = (i: number): number => {
    const n = num(i)
    if (!(n >= 1) || !Number.isInteger(n)) throw new FormulaError(`${name}(): period must be a whole number ≥ 1`, pos)
    return n
  }
  const str = (i: number): string => {
    const v = args[i]
    if (typeof v !== 'string') throw new FormulaError(`${name}(): argument ${i + 1} must be a date in quotes, e.g. '2020-01-01'`, pos)
    return v
  }
  const unaryMath = (f: (x: number) => number): Value => {
    arity(1)
    const v = args[0]
    if (typeof v === 'string') throw new FormulaError(`${name}() needs a number or series`, pos)
    return isSeries(v) ? mapS(v, f) : f(v)
  }

  switch (name) {
    case 'sma': arity(2); return rollingSum(series(0), period(1), true)
    case 'sum': arity(2); return rollingSum(series(0), period(1), false)
    case 'std': arity(2); return rolling(series(0), period(1), sampleStd)
    case 'ema': {
      arity(2)
      const s = series(0), n = period(1)
      const alpha = 2 / (n + 1)
      const daily = isDaily(s)
      const out: Point[] = []
      let e: number | undefined
      s.forEach(([t, v], i) => {
        if (e === undefined) e = v
        else {
          const a = daily ? 1 - (1 - alpha) ** Math.max(1, (t - s[i - 1][0]) / DAY) : alpha
          e = a * v + (1 - a) * e
        }
        if (daily ? t - s[0][0] >= (n - 1) * DAY : i >= n - 1) out.push([t, e])
      })
      return out
    }
    case 'cumstd': {
      arity(1)
      const out: Point[] = []
      let n = 0, mean = 0, m2 = 0
      for (const [t, v] of series(0)) {
        n++
        const d = v - mean
        mean += d / n
        m2 += d * (v - mean)
        if (n >= 2) out.push([t, Math.sqrt(m2 / (n - 1))])
      }
      return out
    }
    case 'cumsum': {
      arity(1)
      let acc = 0
      return series(0).map(([t, v]) => [t, (acc += v)] as Point)
    }
    case 'cummax':
    case 'cummin': {
      arity(1)
      let m = name === 'cummax' ? -Infinity : Infinity
      const f = name === 'cummax' ? Math.max : Math.min
      return series(0).map(([t, v]) => [t, (m = f(m, v))] as Point)
    }
    case 'lookback': arity(2); return lookback(series(0), period(1))
    case 'roc': {
      arity(2)
      const s = series(0)
      const lb = lookback(s, period(1))
      // lookback() keeps s's dates, so pair them index by index from where it starts.
      const off = s.length - lb.length
      return finite(lb.map(([t, prev], i) => [t, (s[i + off][1] / prev - 1) * 100] as Point))
    }
    case 'corr': {
      arity(3)
      const a = series(0), b = series(1), n = period(2)
      // Align once (same dates on both sides), then roll a window over the pairs.
      const xs = alignWith(a, b, (x) => x)
      const ys = alignWith(a, b, (_x, y) => y)
      const starts = windowStarts(xs, n)
      const out: Point[] = []
      for (let i = 0; i < xs.length; i++) {
        if (starts[i] < 0) continue
        const wx: number[] = [], wy: number[] = []
        for (let k = starts[i]; k <= i; k++) { wx.push(xs[k][1]); wy.push(ys[k][1]) }
        const r = pearson(wx, wy)
        if (Number.isFinite(r)) out.push([xs[i][0], r])
      }
      return out
    }
    case 'log': {
      arity(1, 2)
      if (args.length === 1) return unaryMath(Math.log)
      const base = args[1]
      if (typeof base !== 'number') throw new FormulaError(`log(): the base must be a number`, pos)
      const lb = Math.log(base)
      const v = args[0]
      if (typeof v === 'string') throw new FormulaError(`log() needs a number or series`, pos)
      return isSeries(v) ? mapS(v, (x) => Math.log(x) / lb) : Math.log(v) / lb
    }
    case 'ln': return unaryMath(Math.log)
    case 'log10': return unaryMath(Math.log10)
    case 'log2': return unaryMath(Math.log2)
    case 'sqrt': return unaryMath(Math.sqrt)
    case 'exp': return unaryMath(Math.exp)
    case 'abs': return unaryMath(Math.abs)
    case 'sin': return unaryMath(Math.sin)
    case 'cos': return unaryMath(Math.cos)
    case 'pow': arity(2); return combine(args[0], args[1], (x, y) => x ** y, pos, 'pow()')
    case 'min':
    case 'max': {
      arity(1, 3)
      const f = name === 'min' ? Math.min : Math.max
      const rangeForm = args.length === 1 || typeof args[1] === 'string'
      if (rangeForm) {
        const s = series(0)
        const from = args.length >= 2 ? parseDate(str(1), pos) : -Infinity
        const to = args.length >= 3 ? parseDate(str(2), pos) : Infinity
        let m = name === 'min' ? Infinity : -Infinity
        for (const [t, v] of s) if (t >= from && t <= to) m = f(m, v)
        if (!Number.isFinite(m)) throw new FormulaError(`${name}(): no data in that range`, pos)
        return m
      }
      arity(2)
      return combine(args[0], args[1], f, pos, `${name}()`)
    }
    case 'startfrom': {
      arity(2)
      const t0 = parseDate(str(1), pos)
      return series(0).filter(([t]) => t >= t0)
    }
    case 'slice': {
      arity(3)
      const a = parseDate(str(1), pos), b = parseDate(str(2), pos)
      return series(0).filter(([t]) => t >= a && t <= b)
    }
    default:
      throw new FormulaError(`Unknown function "${name}()"`, pos)
  }
}

/* -------------------------------------------------------------- helpers */

/** Parse + evaluate; returns a result or an error with a character position. */
export function runFormula(src: string, env: EvalEnv): { value?: Value; error?: FormulaError } {
  try {
    return { value: evaluate(parse(src), env) }
  } catch (e) {
    if (e instanceof FormulaError) return { error: e }
    return { error: new FormulaError(String((e as Error)?.message ?? e), 0) }
  }
}
