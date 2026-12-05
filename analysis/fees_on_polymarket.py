"""Apply Plumb's three rules to Polymarket's open interest.

Reproduces Table 1 and the figures in Sections 1 and 6 of the paper from the snapshot in this
folder. Run:  python3 fees_on_polymarket.py

What it assumes, all of which the paper states:
  - open interest stays what it was, although a fee would lower it;
  - open interest in events too small to be listed market by market pays the 1% base rate;
  - a market larger than the cap is held to the cap.
"""
import json
from pathlib import Path

THETA = 0.65        # share of stake that wins a vote
SAFETY = 1.5        # safety multiple m
TREASURY = 0.10     # treasury's share of fees
BASE, KINK_RATE, TOP, KINK = 0.01, 0.10, 0.50, 0.80


def rate(u: float) -> float:
    """Annual fee rate at utilization u (rule 3). Mirrors SecurityModel.rateAt."""
    if u >= 1:
        return TOP
    if u <= KINK:
        return BASE + (KINK_RATE - BASE) * u / KINK
    return KINK_RATE + (TOP - KINK_RATE) * (u - KINK) / (1 - KINK)


def fees(stake: float, units: list[float], rest: float) -> tuple[float, float]:
    """Annual fees and the cap, for a given staked value."""
    cap = THETA * stake / SAFETY
    total = sum(min(v, cap) * rate(min(v, cap) / cap) for v in units)
    return total + rest * BASE, cap


def supported_stake(required_return: float, units: list[float], rest: float) -> float:
    """The staked value at which the fees pay stakers exactly the return they ask for."""
    lo, hi = 1e5, 5e9
    for _ in range(200):
        mid = (lo * hi) ** 0.5
        total, _ = fees(mid, units, rest)
        if (1 - TREASURY) * total / mid > required_return:
            lo = mid
        else:
            hi = mid
    return lo


def table(label: str, units: list[float], rest: float, total_oi: float) -> None:
    print(f"\n{label}: largest ${units[0] / 1e6:.2f}M, {len(units)} priced, ${rest / 1e6:.1f}M at the base rate")
    print("  return   stake    cap   fees/yr  avg rate  largest pays")
    for r in (0.10, 0.15, 0.20):
        stake = supported_stake(r, units, rest)
        total, cap = fees(stake, units, rest)
        u = min(units[0], cap) / cap
        print(f"  {r:5.0%}  ${stake / 1e6:6.1f}M ${cap / 1e6:5.1f}M  ${total / 1e6:5.2f}M   {total / total_oi:6.2%}    {rate(u):6.1%}")


def main() -> None:
    snap = json.loads((Path(__file__).parent / "polymarket_2026-12-05.json").read_text())
    total_oi = snap["global_open_interest"]
    events = snap["events"]
    markets = sorted((m["open_interest"] for e in events for m in e["markets"]), reverse=True)
    event_sizes = sorted((e["open_interest"] for e in events), reverse=True)

    uma = snap["uma"]
    staked = uma["staked_tokens"] * uma["price_usd"]
    vote = THETA * staked
    above = [v for v in markets if v > vote]
    print(f"Snapshot {snap['fetched']}: open interest ${total_oi / 1e6:.1f}M")
    print(f"UMA stake ${staked / 1e6:.2f}M, a winning share ${vote / 1e6:.2f}M")
    print(f"Markets holding more than a winning share: {len(above)}, ${sum(above) / 1e6:.1f}M between them")

    table("Cap per market (Table 1)", markets, total_oi - sum(markets), total_oi)
    table("Cap per event (Section 6)", event_sizes, total_oi - sum(event_sizes), total_oi)

    everything = SAFETY * total_oi / THETA
    yearly = 0.10 * everything / (1 - TREASURY)
    print(f"\nCovering all open interest at once: stake ${everything / 1e6:.0f}M, "
          f"fees at 10% ${yearly / 1e6:.0f}M a year, {yearly / total_oi:.1%} of the money secured")


if __name__ == "__main__":
    main()
