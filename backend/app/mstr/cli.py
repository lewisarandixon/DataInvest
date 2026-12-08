"""MSTR vs Bitcoin command line.  Run from backend/:

    python -m app.mstr.cli snapshot                      live BTC, MSTR, mNAV, NAV per share, implied BTC
    python -m app.mstr.cli price 80000 --mnav 1.0        MSTR fair price at BTC $80k and mNAV 1.0
    python -m app.mstr.cli grid --lo 30000 --hi 120000 --step 10000 [--mnav 1.2 1.0 0.8]
    python -m app.mstr.cli reverse 60                    BTC price implied by an MSTR limit of $60 at each mNAV
    python -m app.mstr.cli ladder 45000:1000 40000:1000 --mnav 0.9 [--fx-fee 0.0015] [--gbpusd 1.27]
    python -m app.mstr.cli inputs                        every input with source, as-of date and status
    python -m app.mstr.cli set diluted_shares 438200000 --source "strategy.com/shares" --as-of 2026-12-07
    python -m app.mstr.cli clear diluted_shares          remove a manual override
    python -m app.mstr.cli history-add diluted_shares 2026-09-30 425966000 --source "strategy.com/shares"
    python -m app.mstr.cli update-inputs                 refresh from SEC EDGAR (run weekly, e.g. Monday evening)
"""
from __future__ import annotations

import argparse
import sys

from . import edgar, inputs, model, service


def _money(v, d=2):
    return "      n/a" if v is None else f"{v:>12,.{d}f}"


def _bs():
    doc = inputs.load()
    bs = inputs.balance_sheet(doc)
    miss = bs.missing()
    if miss:
        print(f"! missing inputs: {', '.join(miss)} -> results unavailable. Set them with: python -m app.mstr.cli set <key> <value>")
    return bs


def cmd_snapshot(_a) -> None:
    s = service.snapshot()
    for k in ("btc", "mstr", "gbpusd"):
        q = s["prices"][k]
        print(f"{k.upper():7} {_money(q['value'], 4 if k == 'gbpusd' else 2)}  {q['status']:10} {q['ts']}  ({q['source']})")
    m = s["metrics"]
    print()
    for k, label, d in (("equity_mnav", "Equity mNAV", 3), ("enterprise_mnav", "Enterprise mNAV", 3),
                        ("premium_pct", "Premium to NAV %", 1), ("nav_per_share", "NAV per share $", 2),
                        ("implied_btc", "Implied BTC (mNAV 1) $", 0), ("leverage", "NAV leverage to BTC x", 2),
                        ("breakeven_btc", "Net-reserve breakeven BTC $", 0)):
        print(f"{label:28} {_money(m[k], d)}")
    for w in s["warnings"]:
        print(f"! {w}")


def cmd_price(a) -> None:
    bs = _bs()
    for m in a.mnav:
        print(f"BTC ${a.btc:,.0f}  mNAV {m:<5} -> MSTR {_money(model.fair_price(bs, a.btc, m))}")


def cmd_grid(a) -> None:
    bs = _bs()
    ms = a.mnav or inputs.settings()["mnav_scenarios"]
    print(f"{'BTC':>10} " + " ".join(f"{'mNAV ' + str(m):>12}" for m in ms))
    for row in model.sensitivity_grid(bs, model.btc_range(a.lo, a.hi, a.step), ms):
        print(f"{row['btc']:>10,.0f} " + " ".join(_money(p) for p in row["prices"]))


def cmd_reverse(a) -> None:
    bs = _bs()
    ms = a.mnav or inputs.settings()["mnav_scenarios"]
    for r in model.reverse_table(bs, a.limit, ms):
        print(f"MSTR ${a.limit:,.2f} at mNAV {r['mnav']:<5} <- BTC {_money(r['btc'], 0)}")


def cmd_ladder(a) -> None:
    bs = _bs()
    cfg = inputs.settings()
    rungs = []
    for r in a.rungs:
        btc, gbp = r.split(":")
        rungs.append(model.LadderRung(float(btc), float(gbp)))
    fx = a.gbpusd
    if fx is None:
        from . import prices
        q = prices.gbpusd()
        fx = q["value"]
        print(f"GBP/USD {fx} ({q['status']}, {q['source']})")
    fee = cfg["fx_fee"] if a.fx_fee is None else a.fx_fee
    mn = a.mnav if a.mnav is not None else cfg["ladder"]["default_mnav"]
    print(f"{'BTC':>10} {'limit $':>10} {'shares':>8} {'cost $':>12} {'cost £':>12} {'FX fee £':>9}  mNAV {mn}, FX fee {fee:.2%}")
    for r in model.ladder(bs, rungs, mn, fx, fee, cfg["ladder"]["whole_shares"]):
        print(f"{r.btc:>10,.0f} {_money(r.limit_usd)[2:]:>10} {(r.shares or 0):>8,.0f} {_money(r.cost_usd)} {_money(r.cost_gbp)} {_money(r.fx_fee_gbp)[3:]:>9}  {'; '.join(r.notes)}")


def cmd_inputs(_a) -> None:
    for r in inputs.health(inputs.load()):
        v = "missing" if r["value"] is None else f"{r['value']:,.0f}"
        print(f"{r['key']:15} {v:>18}  {r['status']:8} as of {r['as_of'] or '-':10}  {'[override] ' if r['override'] else ''}{r['source'] or ''}")


def cmd_set(a) -> None:
    inputs.set_override(a.key, a.value, a.source, a.as_of)
    print(f"override set: {a.key} = {a.value:,.0f}")


def cmd_clear(a) -> None:
    inputs.set_override(a.key, None)
    print(f"override cleared: {a.key}")


def cmd_history_add(a) -> None:
    from . import history
    replaced = history.add_point(a.key, a.date, a.value, a.source)
    print(f"{'replaced' if replaced else 'added'} history point: {a.key} {a.date} = {a.value:,.0f}  ({a.source})")


def cmd_update(_a) -> None:
    print("Updating MSTR inputs from SEC EDGAR...")
    rep = edgar.update()
    print("done." if not rep["errors"] else "finished with errors (see above).")
    cmd_inputs(None)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(prog="python -m app.mstr.cli", description="Strategy (MSTR) vs Bitcoin toolkit")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("snapshot").set_defaults(fn=cmd_snapshot)
    s = sub.add_parser("price"); s.add_argument("btc", type=float); s.add_argument("--mnav", type=float, nargs="+", default=[1.0]); s.set_defaults(fn=cmd_price)
    s = sub.add_parser("grid"); s.add_argument("--lo", type=float, required=True); s.add_argument("--hi", type=float, required=True)
    s.add_argument("--step", type=float, required=True); s.add_argument("--mnav", type=float, nargs="+"); s.set_defaults(fn=cmd_grid)
    s = sub.add_parser("reverse"); s.add_argument("limit", type=float); s.add_argument("--mnav", type=float, nargs="+"); s.set_defaults(fn=cmd_reverse)
    s = sub.add_parser("ladder"); s.add_argument("rungs", nargs="+", help="BTC:GBP pairs, e.g. 45000:1000")
    s.add_argument("--mnav", type=float); s.add_argument("--fx-fee", type=float); s.add_argument("--gbpusd", type=float); s.set_defaults(fn=cmd_ladder)
    sub.add_parser("inputs").set_defaults(fn=cmd_inputs)
    s = sub.add_parser("set"); s.add_argument("key", choices=inputs.ALL_KEYS); s.add_argument("value", type=float)
    s.add_argument("--source"); s.add_argument("--as-of"); s.set_defaults(fn=cmd_set)
    s = sub.add_parser("clear"); s.add_argument("key", choices=inputs.ALL_KEYS); s.set_defaults(fn=cmd_clear)
    s = sub.add_parser("history-add"); s.add_argument("key", choices=inputs.KEYS); s.add_argument("date")
    s.add_argument("value", type=float); s.add_argument("--source", default="manual"); s.set_defaults(fn=cmd_history_add)
    sub.add_parser("update-inputs").set_defaults(fn=cmd_update)
    a = p.parse_args(argv)
    a.fn(a)
    return 0


if __name__ == "__main__":
    sys.exit(main())
