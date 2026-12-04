"use client";

import Link from "next/link";
import { params, PROTOCOL_FEE_BPS } from "@/chain/config";
import { curve, liveMarket, useChainNow, useSnapshot } from "@/chain/hooks";
import { STATUS } from "@/chain/snapshot";
import { percent, percentFromNumber, tokens, usd, usdNumber } from "@/lib/format";
import { BPS, curveToNumbers, ONE } from "@/model/security";
import { FeeCurveChart, type CurvePoint } from "./FeeCurveChart";
import { marketStage } from "./market-helpers";
import { capState, Card, Chip, Meter, StatTile } from "./ui";

const kink = Number(params.kink) / 1e18;
const safety = Number(params.safetyBps) / 10_000;

export function Overview() {
  const { data: s } = useSnapshot();
  const now = useChainNow(s);
  if (!s) return <p className="text-sm text-ink-2">Reading the chain…</p>;

  const rows = s.markets
    .map((m) => ({ m, live: liveMarket(m, s, now) }))
    .sort((a, b) => Number(a.m.status === STATUS.Resolved) - Number(b.m.status === STATUS.Resolved) || Number(b.live.pot - a.live.pot));
  const active = rows.filter((r) => r.m.status !== STATUS.Resolved);

  // What stakers have earned: fees already paid in, plus their share of what has built up since.
  const toStakers = (v: bigint) => (v * (BPS - PROTOCOL_FEE_BPS)) / BPS;
  const earned = s.feesToStakers + toStakers(active.reduce((sum, r) => sum + r.live.pendingFee, 0n));
  const perYear = toStakers(active.reduce((sum, r) => sum + (r.live.pot * r.live.rate) / ONE, 0n));
  const stakerYield = s.stakedValue > 0n ? Number(perYear) / Number(s.stakedValue) : 0;

  const points: CurvePoint[] = active.map((r) => ({
    id: r.m.id,
    name: r.m.question,
    utilization: Number(r.live.utilization) / 1e18,
    rate: Number(r.live.rate) / 1e18,
    pot: usdNumber(r.live.pot),
  }));

  return (
    <div className="space-y-8">
      <div className="max-w-3xl">
        <h1 className="text-3xl font-semibold tracking-tight">Security that grows with the money it protects</h1>
        <p className="mt-3 text-ink-2">
          Plumb is an optimistic oracle for yes/no questions. It keeps UMA&apos;s voting and changes how the voters are
          paid. Every market pays a fee on the money it holds, the fee goes in dollars to the stakers who vote on
          disputes, and no market may hold more than a set fraction of what a winning vote would cost to buy.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile label="Staked value" value={usd(s.stakedValue)} note={`${tokens(s.stakedTokens)} PLMB at $${(Number(s.price) / 1e6).toFixed(3)}`} />
        <StatTile label="Cost to buy a winning vote" value={usd(s.costToCorrupt)} note="65% of the staked value" />
        <StatTile label="Cap per market" value={usd(s.capacity)} note={`That cost divided by ${safety}`} />
        <StatTile
          label="Earned by stakers"
          value={usd(earned)}
          note={`${usd(perYear)} a year at today's rates, ${percentFromNumber(stakerYield)} on stake`}
        />
      </div>

      <Card title="Markets" aside={`${active.length} open, each measured against the ${usd(s.capacity)} cap`}>
        {rows.length === 0 ? (
          <p className="text-sm text-ink-2">No markets yet.</p>
        ) : (
          <ul className="divide-y divide-hairline">
            {rows.map(({ m, live }) => {
              const u = Number(live.utilization) / 1e18;
              const resolved = m.status === STATUS.Resolved;
              const state = capState(u, kink);
              const stage = marketStage(m, now);
              return (
                <li key={m.id} className="grid items-center gap-x-6 gap-y-2 py-3.5 first:pt-0 last:pb-0 md:grid-cols-[minmax(0,1fr)_17rem_7rem_7.5rem]">
                  <div className="min-w-0">
                    <Link href={`/markets/${m.id}`} className="font-medium text-ink underline-offset-4 hover:underline">
                      {m.question}
                    </Link>
                    <div className="mt-1">
                      <Chip tone={stage.tone}>{stage.label}</Chip>
                    </div>
                  </div>
                  {resolved ? (
                    <p className="text-sm text-ink-2 md:col-span-3">Paid out {usd(m.payoutPot)}. Security fees paid: {usd(m.feesPaid)}.</p>
                  ) : (
                    <>
                      <div>
                        <Meter ratio={u} tone={state.tone === "good" ? "accent" : state.tone} label={`${m.question}: share of the cap in use`} mark={kink} />
                        <p className="mt-1.5 text-sm tabular-nums">
                          <span className="font-medium">{usd(live.pot)}</span>
                          <span className="text-ink-2"> held, {percent(live.utilization, 0)} of the cap</span>
                        </p>
                      </div>
                      <p className="text-sm tabular-nums">
                        <span className="font-medium">{percent(live.rate)}</span>
                        <span className="text-ink-2"> a year</span>
                      </p>
                      <div>
                        <Chip tone={state.tone}>{state.label}</Chip>
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Card title="The fee curve" aside="Annual rate on the money a market holds">
          <FeeCurveChart curve={curveToNumbers(curve)} points={points} />
          <p className="mt-2 text-sm text-ink-2">
            Each dot is an open market. The tick on a market&apos;s bar above marks {percentFromNumber(kink, 0)} of the
            cap, where the curve turns steep.
          </p>
        </Card>

        <Card title="Three rules">
          <ol className="space-y-4 text-sm">
            <li>
              <p className="font-medium">1. A market pays for the money it holds.</p>
              <p className="mt-1 text-ink-2">
                The fee is charged on the pot for as long as it is held and paid in dollars to the stakers who vote on
                disputes. No tokens are issued to pay them.
              </p>
            </li>
            <li>
              <p className="font-medium">2. A market cannot outgrow the vote.</p>
              <p className="mt-1 text-ink-2">
                A market may hold at most the cost of a winning vote divided by {safety}. A bet that would break the cap
                is refused until more stake arrives.
              </p>
            </li>
            <li>
              <p className="font-medium">3. The fee rises as the cap gets close.</p>
              <p className="mt-1 text-ink-2">
                Small markets pay about {percent(curve.baseRate, 0)} a year. A market at the cap pays{" "}
                {percent(curve.baseRate + curve.slope1 + curve.slope2, 0)}. Higher fees draw in stake, which raises the
                cap and brings the rate back down.
              </p>
            </li>
          </ol>
        </Card>
      </div>

      <Card title="What this does not solve">
        <ul className="grid gap-x-8 gap-y-3 text-sm text-ink-2 md:grid-cols-2">
          <li>
            <span className="font-medium text-ink">The cap is per market.</span> Someone who has bought a winning vote
            can use it on several disputed markets at once, and their total is not capped.
          </li>
          <li>
            <span className="font-medium text-ink">The cap follows the token price.</span> Here the price is set by
            hand. If it falls, the cap shrinks while markets are already full.
          </li>
          <li>
            <span className="font-medium text-ink">A platform still has to choose this oracle.</span> The fee is paid by
            bettors and not out of the platform&apos;s revenue, but that alone does not win adoption.
          </li>
          <li>
            <span className="font-medium text-ink">The cost of a vote is a benchmark.</span> It is 65% of the staked
            value at the quoted price, not the price of a real attack.
          </li>
        </ul>
      </Card>
    </div>
  );
}
