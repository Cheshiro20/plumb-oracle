"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BaseError, ContractFunctionRevertedError, erc20Abi, maxUint256, type Abi, type Address } from "viem";
import { useActors } from "./actors";
import { publicClient } from "./clients";
import { chain, isLocal, PICK_ACTOR } from "./config";
import { ensureGas } from "./gas";

/** One contract call. */
export interface Call {
  address: Address;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
}

/** A token allowance the call depends on. It is granted first if it is missing. */
export interface Allowance {
  token: Address;
  spender: Address;
  amount: bigint;
}

export interface Notice {
  id: number;
  kind: "pending" | "done" | "failed";
  text: string;
}

interface TxValue {
  /** Send a transaction as the current actor. Resolves true once it is mined. */
  send: (label: string, call: Call, allowance?: Allowance) => Promise<boolean>;
  /** Label of the transaction in flight, if any. */
  busy: string | null;
  /** Show a message that is not about a transaction, such as a wallet that would not connect. */
  notify: (kind: Notice["kind"], text: string) => void;
  notices: Notice[];
  dismiss: (id: number) => void;
}

const TxContext = createContext<TxValue | null>(null);

/** The contract's own words where it gave some, otherwise the shortest honest description. */
function reason(error: unknown): string {
  if (error instanceof BaseError) {
    const revert = error.walk((e) => e instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.reason) return revert.reason;
    return error.shortMessage;
  }
  return error instanceof Error ? error.message : "The transaction failed.";
}

export function TxProvider({ children }: { children: React.ReactNode }) {
  const { wallet, actor } = useActors();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [notices, setNotices] = useState<Notice[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => setNotices((n) => n.filter((x) => x.id !== id)), []);

  const notify = useCallback((kind: Notice["kind"], text: string) => {
    const id = nextId.current++;
    setNotices((n) => [...n, { id, kind, text }].slice(-4));
  }, []);

  const send = useCallback(
    async (label: string, call: Call, allowance?: Allowance) => {
      const id = nextId.current++;
      const put = (kind: Notice["kind"], text: string) =>
        setNotices((n) => [...n.filter((x) => x.id !== id), { id, kind, text }].slice(-4));
      const signer = wallet();
      if (!signer || !actor) {
        put("failed", `${PICK_ACTOR} before sending a transaction.`);
        return false;
      }
      setBusy(label);
      put("pending", `${label}…`);
      try {
        const run = async (c: Call) => {
          // Simulate first, so a refusal comes back with the contract's reason and costs nothing.
          const { request } = await publicClient.simulateContract({ ...c, account: signer.account } as never);
          // A call that touches a market may or may not have to pay the security fee, depending on
          // what happens between this estimate and the block it lands in. Leave room for both paths.
          const estimated = await publicClient.estimateContractGas({ ...c, account: signer.account } as never);
          const gas = (estimated * 3n) / 2n + 120_000n;
          const hash = await signer.client.writeContract({ ...(request as object), gas, chain } as never);
          // A public endpoint is several nodes; a second confirmation lets them all catch up
          // before the next read. The local chain mines one block per transaction and no more.
          const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: isLocal ? 1 : 2 });
          if (receipt.status !== "success") throw new Error("The transaction was mined but reverted.");
        };

        if (actor.kind === "demo") {
          await ensureGas(actor.address, () => put("pending", `${label}: getting test ETH for gas first…`));
          put("pending", `${label}…`);
        }

        if (allowance && allowance.amount > 0n) {
          const current = await publicClient.readContract({
            address: allowance.token,
            abi: erc20Abi,
            functionName: "allowance",
            args: [actor.address, allowance.spender],
          });
          if (current < allowance.amount) {
            put("pending", `${label}: approving the token first…`);
            await run({
              address: allowance.token,
              abi: erc20Abi,
              functionName: "approve",
              args: [allowance.spender, maxUint256],
            });
            put("pending", `${label}…`);
          }
        }

        await run(call);
        put("done", `${label}: done.`);
        window.setTimeout(() => dismiss(id), 5_000);
        await queryClient.invalidateQueries();
        return true;
      } catch (error) {
        put("failed", `${label} did not go through. ${reason(error)}`);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [wallet, actor, queryClient, dismiss],
  );

  const value = useMemo(() => ({ send, busy, notify, notices, dismiss }), [send, busy, notify, notices, dismiss]);
  return <TxContext.Provider value={value}>{children}</TxContext.Provider>;
}

export function useTx(): TxValue {
  const v = useContext(TxContext);
  if (!v) throw new Error("useTx must be used inside TxProvider");
  return v;
}
