"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createWalletClient, custom, http, type Account, type Address, type EIP1193Provider, type WalletClient } from "viem";
import { mnemonicToAccount } from "viem/accounts";
import { chain, isLocal, rpcUrl } from "./config";

/**
 * Who is acting.
 *
 * On the local chain the app signs with Hardhat's published test accounts, so one person can
 * play every role in a dispute without a wallet extension. Those keys are public and only ever
 * used against chain 31337.
 *
 * On any other chain the actor is the visitor's own browser wallet.
 */
export interface Actor {
  id: string;
  name: string;
  role: string;
  address: Address;
}

const HARDHAT_MNEMONIC = "test test test test test test test test test test test junk";

const LOCAL_CAST: { index: number; name: string; role: string }[] = [
  { index: 2, name: "Alice", role: "Staker, 8.0M PLMB" },
  { index: 3, name: "Bob", role: "Staker, 6.4M PLMB" },
  { index: 4, name: "Carol", role: "Staker, 5.0M PLMB" },
  { index: 5, name: "Dave", role: "Bettor" },
  { index: 6, name: "Erin", role: "Bettor" },
  { index: 7, name: "Pat", role: "Proposer" },
  { index: 8, name: "Drew", role: "Disputer" },
  { index: 9, name: "Whale", role: "Holds 40M PLMB, unstaked" },
  { index: 0, name: "Deployer", role: "Owns the price feed" },
];

const localAccounts: Record<string, Account> = {};
const localActors: Actor[] = isLocal
  ? LOCAL_CAST.map(({ index, name, role }) => {
      const account = mnemonicToAccount(HARDHAT_MNEMONIC, { addressIndex: index });
      localAccounts[name] = account;
      return { id: name, name, role, address: account.address };
    })
  : [];

interface ActorsValue {
  actors: Actor[];
  actor: Actor | null;
  select: (id: string) => void;
  /** Ask the browser wallet for an account (non-local chains). */
  connect: () => Promise<void>;
  hasInjected: boolean;
  /** A client that can sign for the current actor. */
  wallet: () => { client: WalletClient; account: Account | Address } | null;
}

const ActorsContext = createContext<ActorsValue | null>(null);
const STORAGE_KEY = "plumb:actor";

function injected(): EIP1193Provider | undefined {
  return (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
}

export function ActorsProvider({ children }: { children: React.ReactNode }) {
  const [localId, setLocalId] = useState<string>(() => {
    if (!isLocal) return "";
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved && localAccounts[saved] ? saved : "Dave";
  });
  const [injectedAddress, setInjectedAddress] = useState<Address | null>(null);

  // Follow the browser wallet when the visitor switches account in it.
  useEffect(() => {
    if (isLocal) return;
    const provider = injected();
    if (!provider) return;
    const onAccounts = (accounts: readonly Address[]) => setInjectedAddress(accounts[0] ?? null);
    provider.on("accountsChanged", onAccounts);
    provider.request({ method: "eth_accounts" }).then(onAccounts).catch(() => {});
    return () => provider.removeListener("accountsChanged", onAccounts);
  }, []);

  const select = useCallback((id: string) => {
    window.localStorage.setItem(STORAGE_KEY, id);
    setLocalId(id);
  }, []);

  const connect = useCallback(async () => {
    const provider = injected();
    if (!provider) return;
    const client = createWalletClient({ chain, transport: custom(provider) });
    const [address] = await client.requestAddresses();
    try {
      await client.switchChain({ id: chain.id });
    } catch {
      await client.addChain({ chain });
    }
    setInjectedAddress(address ?? null);
  }, []);

  const value = useMemo<ActorsValue>(() => {
    const actor: Actor | null = isLocal
      ? (localActors.find((a) => a.id === localId) ?? null)
      : injectedAddress
        ? { id: injectedAddress, name: "Your wallet", role: "Browser wallet", address: injectedAddress }
        : null;
    return {
      actors: localActors,
      actor,
      select,
      connect,
      hasInjected: !isLocal && typeof window !== "undefined" && injected() !== undefined,
      wallet: () => {
        if (!actor) return null;
        if (isLocal) {
          const account = localAccounts[actor.id];
          return { client: createWalletClient({ account, chain, transport: http(rpcUrl) }), account };
        }
        const provider = injected();
        if (!provider) return null;
        return { client: createWalletClient({ chain, transport: custom(provider) }), account: actor.address };
      },
    };
  }, [localId, injectedAddress, select, connect]);

  return <ActorsContext.Provider value={value}>{children}</ActorsContext.Provider>;
}

export function useActors(): ActorsValue {
  const v = useContext(ActorsContext);
  if (!v) throw new Error("useActors must be used inside ActorsProvider");
  return v;
}
