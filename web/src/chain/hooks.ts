"use client";

import { useSyncExternalStore } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useActors } from "./actors";
import { isDeployed, isLocal, params } from "./config";
import { fetchSnapshot, type MarketView, type Snapshot } from "./snapshot";
import { fee, rateAt, utilization, type Curve } from "@/model/security";

export const curve: Curve = {
  baseRate: params.baseRate,
  slope1: params.slope1,
  slope2: params.slope2,
  kink: params.kink,
};

/** Everything the screens show, read from the chain every few seconds. */
export function useSnapshot() {
  const { actor } = useActors();
  return useQuery<Snapshot>({
    queryKey: ["snapshot", actor?.address ?? "nobody"],
    queryFn: () => fetchSnapshot(actor?.address),
    enabled: isDeployed,
    refetchInterval: isLocal ? 3_000 : 8_000,
    // Hold the previous numbers while new ones load, so nothing flashes or jumps.
    placeholderData: keepPreviousData,
    retry: 1,
  });
}

// A one-second clock shared by every component that shows a countdown or a running fee.
const listeners = new Set<() => void>();
let timer: number | undefined;

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (timer === undefined) timer = window.setInterval(() => listeners.forEach((l) => l()), 1_000);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      window.clearInterval(timer);
      timer = undefined;
    }
  };
}

const wallSeconds = () => Math.floor(Date.now() / 1000);

/**
 * The chain's clock, in seconds, ticking between reads. It is the chain's time and not the
 * computer's, because on the local chain the demo can move the clock forward.
 */
export function useChainNow(snapshot: Snapshot | undefined): number {
  const wall = useSyncExternalStore(subscribe, wallSeconds, () => 0);
  if (!snapshot) return wall;
  return snapshot.chainTime + Math.max(0, wall - Math.floor(snapshot.fetchedAt / 1000));
}

export interface MarketLive {
  /** Money the market holds right now, after the fee that has built up since the last payment. */
  pot: bigint;
  pendingFee: bigint;
  utilization: bigint;
  rate: bigint;
}

/** The figures that move with time, computed locally with the same formulas as the contract. */
export function liveMarket(m: MarketView, s: Snapshot, now: number): MarketLive {
  const resolved = m.status === 2;
  const pending = resolved ? 0n : fee(m.pot, s.capacity, BigInt(Math.max(0, now - m.lastAccrual)), curve);
  const pot = resolved ? m.payoutPot : m.pot - pending;
  const u = utilization(pot, s.capacity);
  return { pot, pendingFee: pending, utilization: u, rate: rateAt(u, curve) };
}
