"use client";

import { useState } from "react";
import { params } from "@/chain/config";
import { liveMarket, useChainNow, useSnapshot } from "@/chain/hooks";
import { STATUS } from "@/chain/snapshot";
import { percentFromNumber, usdFromNumber, usdNumber } from "@/lib/format";
import { Card, StatTile } from "./ui";

interface Inputs {
  /** Staked tokens, in millions. */
  stake: number;
  price: number;
  /** Largest market, in millions of dollars. */
  market: number;
  safety: number;
  /** Return stakers ask for, as a fraction. */
  yield: number;
  days: number;
}

/** UMA and Polymarket on 13 October 2026, the figures the accompanying paper analyzes. */
const UMA: Inputs = { stake: 19.4, price: 0.405, market: 34.2, safety: Number(params.safetyBps) / 10_000, yield: 0.2, days: 30 };

const CONTROL = 0.65;
const TO_STAKERS = 0.9;

export function Calculator() {
  const { data: s } = useSnapshot();
  const now = useChainNow(s);
  const [v, setV] = useState<Inputs>(UMA);
  const set = (patch: Partial<Inputs>) => setV((old) => ({ ...old, ...patch }));

  const stakedValue = v.stake * 1e6 * v.price;
  const cost = stakedValue * CONTROL;
  const cap = cost / v.safety;
  const market = v.market * 1e6;
  const factor = cost > 0 ? (cost - market) / cost : 0;
  const covered = market <= cap;

  const stakeNeeded = (market * v.safety) / CONTROL;
  const multiple = stakedValue > 0 ? stakeNeeded / stakedValue : 0;
  const feesPerYear = (stakeNeeded * v.yield) / TO_STAKERS;
  const rateOnMarket = market > 0 ? feesPerYear / market : 0;
  const per100 = 100 * rateOnMarket * (v.days / 365);

  const useDeployment = () => {
    if (!s) return;
    const largest = s.markets
      .filter((m) => m.status !== STATUS.Resolved)
      .reduce((max, m) => Math.max(max, usdNumber(liveMarket(m, s, now).pot)), 0);
    set({ stake: Number(s.stakedTokens) / 1e24, price: Number(s.price) / 1e6, market: Math.max(0.1, Math.round(largest / 1e4) / 100) });
  };

  return (
    <div className="space-y-8">
      <div className="max-w-3xl">
        <h1 className="text-3xl font-semibold tracking-tight">What security costs</h1>
        <p className="mt-3 text-ink-2">
          How much stake does it take to make a market not worth attacking, and what would markets have to pay for it?
          The starting figures are UMA&apos;s stake and Polymarket&apos;s largest sampled market on 13 October 2026.
        </p>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Card title="Assumptions">
          <div className="mb-4 flex flex-wrap gap-2">
            <Preset onClick={() => setV(UMA)}>UMA, 13 Oct 2026</Preset>
            <Preset onClick={useDeployment}>This deployment</Preset>
          </div>
          <div className="space-y-4">
            <Slider label="Tokens staked" value={v.stake} min={1} max={150} step={0.1} show={`${v.stake.toFixed(1)}M`} onChange={(stake) => set({ stake })} />
            <Slider label="Token price" value={v.price} min={0.05} max={5} step={0.005} show={`$${v.price.toFixed(3)}`} onChange={(price) => set({ price })} />
            <Slider label="Largest market" value={v.market} min={0.1} max={100} step={0.1} show={`$${v.market.toFixed(1)}M`} onChange={(market) => set({ market })} />
            <Slider label="Safety multiple" value={v.safety} min={1} max={3} step={0.05} show={`${v.safety.toFixed(2)}×`} onChange={(safety) => set({ safety })} />
            <Slider label="Return stakers ask for" value={v.yield} min={0.02} max={0.4} step={0.01} show={percentFromNumber(v.yield, 0)} onChange={(y) => set({ yield: y })} />
            <Slider label="How long a bet is held" value={v.days} min={1} max={365} step={1} show={`${v.days} days`} onChange={(days) => set({ days })} />
          </div>
        </Card>

        <div className="space-y-4">
          <Card title="Where things stand" aside={covered ? "The market fits under the cap" : "The market is larger than the cap"}>
            <Bars
              rows={[
                { label: "Largest market", value: market },
                { label: "Cost to buy a winning vote", value: cost },
                { label: "Cap per market", value: cap },
              ]}
              cap={cap}
            />
            <p className="mt-4 text-sm text-ink-2">
              {covered
                ? `Buying the vote would cost ${usdFromNumber(cost)}, more than the ${usdFromNumber(market)} it could win.`
                : market > cost
                  ? `Buying the vote costs ${usdFromNumber(cost)} and the market holds ${usdFromNumber(market)}: the prize is ${(market / cost).toFixed(1)} times the cost. The safety factor is ${percentFromNumber(factor, 0)}.`
                  : `The vote costs more than the market holds, but not by the ${v.safety.toFixed(2)}× margin the cap requires.`}
            </p>
          </Card>

          <div className="grid gap-4 sm:grid-cols-3">
            <StatTile label="Stake needed to cover it" value={usdFromNumber(stakeNeeded)} note={`${multiple.toFixed(1)} times the stake assumed here`} />
            <StatTile label="Fees needed each year" value={usdFromNumber(feesPerYear)} note={`${percentFromNumber(rateOnMarket)} of that market, every year`} />
            <StatTile label="On a $100 bet" value={usdFromNumber(per100)} note={`Held for ${v.days} days`} />
          </div>

          <Card title="How these are worked out">
            <ol className="space-y-2 text-sm text-ink-2">
              <li>
                <span className="font-medium text-ink">Cost to buy a winning vote</span> = tokens staked × price × 65%. A vote
                needs more than 65% of the staked weight.
              </li>
              <li>
                <span className="font-medium text-ink">Cap per market</span> = that cost ÷ the safety multiple.
              </li>
              <li>
                <span className="font-medium text-ink">Stake needed</span> = largest market × safety multiple ÷ 65%.
              </li>
              <li>
                <span className="font-medium text-ink">Fees needed</span> = stake needed × the return stakers ask for ÷ 90%,
                because the treasury keeps 10% of every fee.
              </li>
            </ol>
            <p className="mt-3 text-sm text-ink-2">
              This is arithmetic on a benchmark, not a forecast. It assumes one market is attacked at a time, that the
              whole of it can be taken, and that the largest market carries the entire cost of the stake.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Preset({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="rounded-lg border border-hairline bg-surface px-2.5 py-1 text-xs font-medium hover:bg-wash">
      {children}
    </button>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  show,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  show: string;
  onChange: (v: number) => void;
}) {
  return (
    <label className="block">
      <span className="flex items-baseline justify-between text-sm">
        <span className="text-ink-2">{label}</span>
        <span className="font-medium tabular-nums">{show}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1.5 w-full accent-[var(--accent)]"
      />
    </label>
  );
}

/** Magnitudes on one baseline, one color, each labeled at its tip. Hover adds the exact figure. */
function Bars({ rows, cap }: { rows: { label: string; value: number }[]; cap: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="space-y-3" role="list">
      {rows.map((r, i) => {
        const width = (r.value / max) * 100;
        return (
          <div
            key={r.label}
            role="listitem"
            tabIndex={0}
            onPointerEnter={() => setHover(i)}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover(i)}
            onBlur={() => setHover(null)}
            className="relative grid grid-cols-[11rem_minmax(0,1fr)] items-center gap-3 rounded-md py-1 text-sm"
          >
            <span className="text-ink-2">{r.label}</span>
            <span className="flex items-center gap-2">
              <span
                className="block h-5 rounded-r-[4px] bg-accent transition-opacity"
                style={{ width: `calc(${width}% * 0.78)`, minWidth: 2, opacity: hover === null || hover === i ? 1 : 0.55 }}
              />
              <span className="font-medium tabular-nums">{usdFromNumber(r.value)}</span>
            </span>
            {hover === i && (
              <span className="pointer-events-none absolute left-[11.75rem] top-full z-10 mt-1 w-max rounded-lg border border-hairline bg-surface px-3 py-2 text-xs shadow-md">
                <span className="block text-sm font-semibold tabular-nums">
                  ${r.value.toLocaleString("en-US", { maximumFractionDigits: 0 })}
                </span>
                <span className="text-ink-2">
                  {r.label}
                  {cap > 0 && `, ${(r.value / cap).toFixed(2)} times the cap`}
                </span>
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
