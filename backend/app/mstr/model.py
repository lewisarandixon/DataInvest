"""Strategy (MSTR) vs Bitcoin: pure valuation maths.  No I/O, no constants: every number comes in as an argument.

Definitions follow Strategy's own dashboard (strategy.com) so the results can be checked against it:

    BTC reserve        = BTC held x BTC price
    Net reserve        = BTC reserve + USD reserve + USD cash - debt - preferred notional
    NAV per share      = Net reserve / diluted shares
    Equity mNAV        = market cap / Net reserve                  (market cap = MSTR price x diluted shares)
    Enterprise value   = market cap + debt + preferred - USD cash - USD reserve
    Enterprise mNAV    = EV / BTC reserve
    Fair MSTR price    = m x (BTC held x P + USD reserve + USD cash - debt - preferred) / diluted shares

Convertible notes are counted once, as debt, so the share count must exclude conversion shares.
`usd_cash` must not include the USD reserve if `usd_reserve` is also given (that would count it twice).

Every function returns None instead of raising when an input is missing or the result is undefined
(e.g. equity mNAV when net reserve is zero or negative), so callers can show "unavailable".
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Iterable, Optional

Num = Optional[float]


@dataclass(frozen=True)
class BalanceSheet:
    """Strategy's balance-sheet inputs (USD and units, not millions)."""
    btc_held: Num
    diluted_shares: Num
    debt: Num
    preferred: Num
    usd_reserve: Num = 0.0
    usd_cash: Num = 0.0

    def missing(self) -> list[str]:
        """Names of inputs that are None or not finite."""
        return [k for k, v in self.__dict__.items() if not _ok(v)]


def _ok(v: Num) -> bool:
    return v is not None and isinstance(v, (int, float)) and math.isfinite(v)


def _all(*vals: Num) -> bool:
    return all(_ok(v) for v in vals)


def btc_reserve(bs: BalanceSheet, btc_price: Num) -> Num:
    """BTC reserve = BTC held x BTC price."""
    if not _all(bs.btc_held, btc_price):
        return None
    return bs.btc_held * btc_price  # type: ignore[operator]


def other_net(bs: BalanceSheet) -> Num:
    """The non-bitcoin part of net reserve: USD reserve + USD cash - debt - preferred."""
    if not _all(bs.usd_reserve, bs.usd_cash, bs.debt, bs.preferred):
        return None
    return bs.usd_reserve + bs.usd_cash - bs.debt - bs.preferred  # type: ignore[operator]


def net_reserve(bs: BalanceSheet, btc_price: Num) -> Num:
    """Net reserve = BTC reserve + USD reserve + USD cash - debt - preferred notional."""
    r, o = btc_reserve(bs, btc_price), other_net(bs)
    return None if r is None or o is None else r + o


def nav_per_share(bs: BalanceSheet, btc_price: Num) -> Num:
    """NAV per share = Net reserve / diluted shares.  Can be negative (shown as such, not hidden)."""
    n = net_reserve(bs, btc_price)
    if n is None or not _ok(bs.diluted_shares) or bs.diluted_shares <= 0:  # type: ignore[operator]
        return None
    return n / bs.diluted_shares  # type: ignore[operator]


def market_cap(bs: BalanceSheet, mstr_price: Num) -> Num:
    """Market cap = MSTR price x diluted shares."""
    if not _all(mstr_price, bs.diluted_shares):
        return None
    return mstr_price * bs.diluted_shares  # type: ignore[operator]


def equity_mnav(bs: BalanceSheet, btc_price: Num, mstr_price: Num) -> Num:
    """Equity mNAV = market cap / Net reserve.  None when net reserve <= 0 (the ratio has no meaning there)."""
    mc, n = market_cap(bs, mstr_price), net_reserve(bs, btc_price)
    if mc is None or n is None or n <= 0:
        return None
    return mc / n


def premium_pct(bs: BalanceSheet, btc_price: Num, mstr_price: Num) -> Num:
    """Premium (+) or discount (-) to NAV in percent = (equity mNAV - 1) x 100."""
    m = equity_mnav(bs, btc_price, mstr_price)
    return None if m is None else (m - 1.0) * 100.0


def enterprise_value(bs: BalanceSheet, mstr_price: Num) -> Num:
    """EV = market cap + debt + preferred - USD cash - USD reserve."""
    mc = market_cap(bs, mstr_price)
    if mc is None or not _all(bs.debt, bs.preferred, bs.usd_cash, bs.usd_reserve):
        return None
    return mc + bs.debt + bs.preferred - bs.usd_cash - bs.usd_reserve  # type: ignore[operator]


def enterprise_mnav(bs: BalanceSheet, btc_price: Num, mstr_price: Num) -> Num:
    """Enterprise mNAV = EV / BTC reserve."""
    ev, r = enterprise_value(bs, mstr_price), btc_reserve(bs, btc_price)
    if ev is None or r is None or r <= 0:
        return None
    return ev / r


def leverage(bs: BalanceSheet, btc_price: Num) -> Num:
    """Equity sensitivity to BTC = BTC reserve / Net reserve.  At a fixed mNAV, a 1% BTC move moves NAV per share
    by this many percent (e.g. 1.47 means MSTR's NAV is ~1.47x leveraged to BTC).  None if net reserve <= 0."""
    r, n = btc_reserve(bs, btc_price), net_reserve(bs, btc_price)
    if r is None or n is None or n <= 0:
        return None
    return r / n


def fair_price(bs: BalanceSheet, btc_price: Num, mnav: Num) -> Num:
    """Fair MSTR price at BTC price P and equity mNAV m:
    m x (BTC held x P + USD reserve + USD cash - debt - preferred) / diluted shares.
    Returns None if inputs are missing or the result is not positive (net reserve <= 0 has no fair price)."""
    nav = nav_per_share(bs, btc_price)
    if nav is None or not _ok(mnav) or mnav <= 0 or nav <= 0:  # type: ignore[operator]
        return None
    return mnav * nav  # type: ignore[operator]


def implied_btc(bs: BalanceSheet, mstr_price: Num, mnav: Num) -> Num:
    """Reverse solver: the BTC price at which `mstr_price` equals the fair price at equity mNAV m.
    P = (MSTR price x diluted shares / m - (USD reserve + USD cash - debt - preferred)) / BTC held."""
    o = other_net(bs)
    if o is None or not _all(mstr_price, mnav, bs.diluted_shares, bs.btc_held):
        return None
    if mnav <= 0 or bs.btc_held <= 0 or mstr_price <= 0:  # type: ignore[operator]
        return None
    p = (mstr_price * bs.diluted_shares / mnav - o) / bs.btc_held  # type: ignore[operator]
    return p if p > 0 else None


def breakeven_btc(bs: BalanceSheet) -> Num:
    """BTC price at which net reserve is zero (below it, equity NAV is negative): (debt + preferred - USD) / BTC held."""
    o = other_net(bs)
    if o is None or not _ok(bs.btc_held) or bs.btc_held <= 0:  # type: ignore[operator]
        return None
    return max(-o / bs.btc_held, 0.0)  # type: ignore[operator]


def btc_range(lo: float, hi: float, step: float) -> list[float]:
    """Inclusive BTC price ladder lo, lo+step, ..., <= hi."""
    if step <= 0 or hi < lo:
        return []
    n = int(math.floor((hi - lo) / step + 1e-9)) + 1
    return [lo + i * step for i in range(n)]


def sensitivity_grid(bs: BalanceSheet, btc_prices: Iterable[float], mnavs: Iterable[float]) -> list[dict]:
    """Rows of {"btc": P, "prices": [fair_price(P, m) for m in mnavs]}."""
    ms = list(mnavs)
    return [{"btc": p, "prices": [fair_price(bs, p, m) for m in ms]} for p in btc_prices]


def reverse_table(bs: BalanceSheet, mstr_price: float, mnavs: Iterable[float]) -> list[dict]:
    """For one MSTR limit price: the BTC price it implies at each mNAV."""
    return [{"mnav": m, "btc": implied_btc(bs, mstr_price, m)} for m in mnavs]


@dataclass
class LadderRung:
    btc: float
    alloc_gbp: float


@dataclass
class LadderResult:
    btc: float
    mnav: float
    limit_usd: Num
    alloc_gbp: float
    usd_available: Num
    shares: Num
    cost_usd: Num
    cost_gbp: Num
    fx_fee_gbp: Num
    notes: list[str] = field(default_factory=list)


def gbp_to_usd(gbp: float, gbpusd: float, fx_fee: float) -> float:
    """USD received for `gbp` after the broker's FX fee: gbp x (1 - fee) x GBPUSD."""
    return gbp * (1.0 - fx_fee) * gbpusd


def ladder(bs: BalanceSheet, rungs: Iterable[LadderRung], mnav: float, gbpusd: Num, fx_fee: float,
           whole_shares: bool = True) -> list[LadderResult]:
    """Limit-order ladder.  For each BTC level: MSTR limit (USD) = fair_price(BTC, mNAV); shares = USD available
    after FX fee / limit (rounded down to whole shares if `whole_shares`); cost in GBP = shares x limit / GBPUSD
    grossed up for the FX fee.  Limit prices stay in USD; only costs convert to GBP."""
    out = []
    for r in rungs:
        lim = fair_price(bs, r.btc, mnav)
        res = LadderResult(btc=r.btc, mnav=mnav, limit_usd=lim, alloc_gbp=r.alloc_gbp, usd_available=None,
                           shares=None, cost_usd=None, cost_gbp=None, fx_fee_gbp=None)
        if lim is None:
            res.notes.append("no fair price (missing inputs or net reserve <= 0)")
        elif not _ok(gbpusd) or gbpusd <= 0:  # type: ignore[operator]
            res.notes.append("GBP/USD unavailable")
        else:
            usd = gbp_to_usd(r.alloc_gbp, gbpusd, fx_fee)  # type: ignore[arg-type]
            sh = usd / lim
            if whole_shares:
                sh = float(math.floor(sh))
            cost_usd = sh * lim
            gross_gbp = cost_usd / gbpusd / (1.0 - fx_fee)  # type: ignore[operator]
            res.usd_available, res.shares, res.cost_usd = usd, sh, cost_usd
            res.cost_gbp, res.fx_fee_gbp = gross_gbp, gross_gbp * fx_fee
            if sh == 0:
                res.notes.append("allocation is below one share")
        out.append(res)
    return out


def snapshot(bs: BalanceSheet, btc_price: Num, mstr_price: Num) -> dict:
    """Every headline metric for one moment.  Values are None where unavailable."""
    m = equity_mnav(bs, btc_price, mstr_price)
    return {
        "btc_reserve": btc_reserve(bs, btc_price),
        "net_reserve": net_reserve(bs, btc_price),
        "nav_per_share": nav_per_share(bs, btc_price),
        "market_cap": market_cap(bs, mstr_price),
        "equity_mnav": m,
        "premium_pct": None if m is None else (m - 1) * 100,
        "enterprise_value": enterprise_value(bs, mstr_price),
        "enterprise_mnav": enterprise_mnav(bs, btc_price, mstr_price),
        "implied_btc": implied_btc(bs, mstr_price, 1.0) if mstr_price else None,
        "leverage": leverage(bs, btc_price),
        "breakeven_btc": breakeven_btc(bs),
        "btc_per_share": (bs.btc_held / bs.diluted_shares) if _all(bs.btc_held, bs.diluted_shares) and bs.diluted_shares else None,  # type: ignore[operator]
    }


# ----- empirical trendline: MSTR price vs BTC price -------------------------------------------------------------
def loglog_fit(btc: Iterable[float], mstr: Iterable[float], min_points: int = 30) -> Optional[dict]:
    """Least-squares trendline in log space: ln(MSTR) = a + b x ln(BTC), i.e. MSTR = e^a x BTC^b.
    b is how many % MSTR has typically moved per 1% BTC move.  sd is the standard deviation of the residuals
    (in log units), so the ±1 sd band is trend x e^(±sd).  Returns None with too few valid (positive) points."""
    pts = [(math.log(x), math.log(y)) for x, y in zip(btc, mstr) if _ok(x) and _ok(y) and x > 0 and y > 0]
    n = len(pts)
    if n < min_points:
        return None
    mx = sum(p[0] for p in pts) / n
    my = sum(p[1] for p in pts) / n
    sxx = sum((p[0] - mx) ** 2 for p in pts)
    if sxx == 0:
        return None
    b = sum((p[0] - mx) * (p[1] - my) for p in pts) / sxx
    a = my - b * mx
    res = [p[1] - (a + b * p[0]) for p in pts]
    sd = math.sqrt(sum(r * r for r in res) / (n - 2)) if n > 2 else 0.0
    syy = sum((p[1] - my) ** 2 for p in pts)
    r2 = 1 - sum(r * r for r in res) / syy if syy else 0.0
    return {"a": a, "b": b, "sd": sd, "r2": r2, "n": n}


def loglog_predict(fit: Optional[dict], btc_price: Num, k_sd: float = 0.0) -> Num:
    """Trend MSTR price at a BTC price, shifted by k standard deviations: e^(a + b x ln P + k x sd)."""
    if not fit or not _ok(btc_price) or btc_price <= 0:  # type: ignore[operator]
        return None
    return math.exp(fit["a"] + fit["b"] * math.log(btc_price) + k_sd * fit["sd"])  # type: ignore[arg-type]


def loglog_zscore(fit: Optional[dict], btc_price: Num, mstr_price: Num) -> Num:
    """How many standard deviations MSTR is above (+) or below (−) its trendline at this BTC price."""
    t = loglog_predict(fit, btc_price)
    if t is None or not _ok(mstr_price) or mstr_price <= 0 or not fit["sd"]:  # type: ignore[index, operator]
        return None
    return (math.log(mstr_price) - math.log(t)) / fit["sd"]  # type: ignore[arg-type, index]
