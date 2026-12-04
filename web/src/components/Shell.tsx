"use client";

import { use, useState, type ReactNode } from "react";
import { browser } from "react-dom";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { QueryClient, QueryClientProvider, useQueryClient } from "@tanstack/react-query";
import { ActorsProvider, useActors } from "@/chain/actors";
import { testClient } from "@/chain/clients";
import { chain, chainId, isDeployed, isLocal, rpcUrl } from "@/chain/config";
import { useChainNow, useSnapshot } from "@/chain/hooks";
import { TxProvider, useTx } from "@/chain/tx";
import { shortAddress } from "@/lib/format";
import { Button } from "./ui";

/** Providers plus the page frame. Rendered only in the browser: every figure comes from a chain. */
export function Shell({ children }: { children: ReactNode }) {
  use(browser("Chain state is read by the browser."));
  const [queryClient] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={queryClient}>
      <ActorsProvider>
        <TxProvider>
          <Frame>{children}</Frame>
        </TxProvider>
      </ActorsProvider>
    </QueryClientProvider>
  );
}

const NAV = [
  { href: "/", label: "Overview" },
  { href: "/court", label: "Court" },
  { href: "/calculator", label: "Calculator" },
];

function Frame({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const snapshot = useSnapshot();
  return (
    <div className="flex min-h-screen flex-col">
      <header className="border-b border-hairline bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-8 gap-y-3 px-5 py-3">
          <Link href="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight">
            <svg width="18" height="22" viewBox="0 0 18 22" aria-hidden="true">
              <path d="M9 0v9" stroke="var(--ink-2)" strokeWidth="1.5" />
              <path d="M9 21 3.5 12.5 9 9l5.5 3.5Z" fill="var(--accent)" />
            </svg>
            Plumb
          </Link>
          <nav className="flex gap-1" aria-label="Main">
            {NAV.map((item) => {
              const active = item.href === "/" ? pathname === "/" || pathname.startsWith("/markets") : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium ${active ? "bg-wash text-ink" : "text-ink-2 hover:text-ink"}`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
          <div className="ml-auto flex min-w-0 items-center gap-3 max-sm:w-full">
            <span className="whitespace-nowrap rounded-full border border-hairline px-2.5 py-0.5 text-xs text-ink-2">
              {isLocal ? "Local test chain" : chain.name}
            </span>
            <ActorPicker />
          </div>
        </div>
        {isLocal && <ClockBar />}
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-5 py-8">
        {!isDeployed ? (
          <Problem title={`Nothing is deployed on chain ${chainId} yet`}>
            Run the deploy script in <code className="font-mono">contracts/</code> for this chain, then rebuild the app.
          </Problem>
        ) : snapshot.isError ? (
          <Problem title="The chain is not answering">
            The app could not read from <code className="font-mono">{rpcUrl}</code>.
            {isLocal && (
              <>
                {" "}
                Start the local chain with <code className="font-mono">npm run node</code> in{" "}
                <code className="font-mono">contracts/</code>, then deploy and seed it.
              </>
            )}
          </Problem>
        ) : (
          children
        )}
      </main>

      <footer className="border-t border-hairline">
        <p className="mx-auto max-w-6xl px-5 py-4 text-xs text-ink-2">
          A course project. Everything here runs on a test network with test tokens; none of it is money.
        </p>
      </footer>
      <Notices />
    </div>
  );
}

function Problem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-hairline bg-surface p-6">
      <h1 className="text-lg font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-ink-2">{children}</p>
    </div>
  );
}

function ActorPicker() {
  const { actors, actor, select, connect, hasInjected } = useActors();
  if (isLocal) {
    return (
      <label className="flex min-w-0 flex-1 items-center gap-2 text-sm">
        <span className="whitespace-nowrap text-ink-2">Acting as</span>
        <select
          value={actor?.id ?? ""}
          onChange={(e) => select(e.target.value)}
          className="min-w-0 flex-1 truncate rounded-lg border border-hairline bg-surface px-2.5 py-1.5 text-sm font-medium"
        >
          {actors.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.role})
            </option>
          ))}
        </select>
      </label>
    );
  }
  if (actor) return <span className="font-mono text-sm">{shortAddress(actor.address)}</span>;
  if (!hasInjected) return <span className="text-sm text-ink-2">Install a browser wallet to take part</span>;
  return <Button onClick={() => void connect()}>Connect wallet</Button>;
}

const JUMPS: { label: string; seconds: number }[] = [
  { label: "+2 min", seconds: 120 },
  { label: "+1 hour", seconds: 3600 },
  { label: "+1 day", seconds: 86_400 },
  { label: "+30 days", seconds: 30 * 86_400 },
];

/** Local chain only. Moves the chain's clock so fees, deadlines and votes can be shown in minutes. */
function ClockBar() {
  const snapshot = useSnapshot();
  const now = useChainNow(snapshot.data);
  const queryClient = useQueryClient();
  const { busy } = useTx();
  const [jumping, setJumping] = useState(false);

  const jump = async (seconds: number) => {
    setJumping(true);
    try {
      await testClient.increaseTime({ seconds });
      await testClient.mine({ blocks: 1 });
      await queryClient.invalidateQueries();
    } finally {
      setJumping(false);
    }
  };

  return (
    <div className="border-t border-hairline bg-plane">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-5 py-2 text-xs text-ink-2">
        <span>
          Chain time{" "}
          <span className="font-medium tabular-nums text-ink">
            {snapshot.data ? new Date(now * 1000).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "medium" }) : "…"}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="whitespace-nowrap">Move the clock forward</span>
          {JUMPS.map((j) => (
            <button
              key={j.label}
              type="button"
              disabled={jumping || busy !== null}
              onClick={() => void jump(j.seconds)}
              className="whitespace-nowrap rounded-md border border-hairline bg-surface px-2 py-0.5 font-medium text-ink hover:bg-wash disabled:opacity-45"
            >
              {j.label}
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}

function Notices() {
  const { notices, dismiss } = useTx();
  if (notices.length === 0) return null;
  return (
    <div className="fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2" role="status" aria-live="polite">
      {notices.map((n) => (
        <div key={n.id} className="flex items-start gap-3 rounded-lg border border-hairline bg-surface p-3 text-sm shadow-lg">
          <span
            aria-hidden="true"
            className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
            style={{ background: n.kind === "failed" ? "var(--critical)" : n.kind === "done" ? "var(--good)" : "var(--accent)" }}
          />
          <p className="flex-1">{n.text}</p>
          <button type="button" onClick={() => dismiss(n.id)} className="text-ink-2 hover:text-ink" aria-label="Dismiss">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
