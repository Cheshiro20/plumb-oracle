import { NO, VOID, YES } from "@/chain/config";
import { REQUEST, STATUS, type MarketView } from "@/chain/snapshot";
import type { Tone } from "./ui";

export const answerWord = (a: number) => (a === YES ? "YES" : a === NO ? "NO" : a === VOID ? "Void" : "none");

/** Where a market is in its life, in words. */
export function marketStage(m: MarketView, now: number): { label: string; tone: Tone } {
  if (m.status === STATUS.Resolved) return { label: `Resolved: ${answerWord(m.outcome)}`, tone: "neutral" };
  if (m.status === STATUS.Open) {
    return now < m.closeTime ? { label: "Betting open", tone: "accent" } : { label: "Betting closed", tone: "neutral" };
  }
  switch (m.request?.state) {
    case REQUEST.Proposed:
      return { label: `Answer proposed: ${answerWord(m.request.proposed)}`, tone: "accent" };
    case REQUEST.Disputed:
      return { label: "In dispute", tone: "warning" };
    default:
      return { label: "Awaiting an answer", tone: "neutral" };
  }
}
