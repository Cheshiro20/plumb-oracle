"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import {
  createWalletClient,
  custom,
  http,
  nonceManager,
  type Account,
  type Address,
  type EIP1193Provider,
  type Hex,
  type WalletClient,
} from "viem";
import { generatePrivateKey, mnemonicToAccount, privateKeyToAccount } from "viem/accounts";
import { chain, chainId, isLocal, rpcUrl } from "./config";

/**
 * Who is acting.
 *
 * On the local chain the app signs with Hardhat's published test accounts, so one person can
 * play every role in a dispute without a wallet extension. Those keys are public and only ever
 * used against chain 31337.
 *
 * On a public test network a visitor has two ways in. A demo wallet is a key made in this
 * browser and kept in its local storage: nothing to install, and the app's /api/gas route gives
 * it test ETH. It is for test tokens only. Or the visitor connects their own browser wallet.
 */
export interface Actor {
  id: string;
  name: string;
  role: string;
  address: Address;
  /** How this actor signs: a published local account, a key made in this browser, or a browser wallet. */
  kind: "local" | "demo" | "wallet";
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
      return { id: name, name, role, address: account.address, kind: "local" as const };
    })
  : [];

type Mode = "demo" | "wallet" | null;

interface ActorsValue {
  actors: Actor[];
  actor: Actor | null;
  select: (id: string) => void;
  /** Act with a key made in this browser (public test networks). */
  startDemo: () => void;
  /** Ask the browser wallet for an account (public test networks). Rejects with a readable reason. */
  connect: () => Promise<void>;
  /** Stop acting. The demo key stays in this browser, so the same wallet comes back. */
  leave: () => void;
  hasInjected: boolean;
  /** A client that can sign for the current actor. */
  wallet: () => { client: WalletClient; account: Account | Address } | null;
}

const ActorsContext = createContext<ActorsValue | null>(null);
const STORAGE_KEY = "plumb:actor";
const MODE_KEY = `plumb:mode:${chainId}`;
const DEMO_KEY = `plumb:demo-key:${chainId}`;

function injected(): EIP1193Provider | undefined {
  return (window as unknown as { ethereum?: EIP1193Provider }).ethereum;
}

// The public endpoint is several nodes, and one of them can answer with an old transaction
// count. The nonce manager remembers the last nonce used, so a second transaction never reuses it.
const demoAccountFrom = (key: Hex) => privateKeyToAccount(key, { nonceManager });

function savedDemoAccount(): Account | null {
  const key = window.localStorage.getItem(DEMO_KEY);
  return key && /^0x[0-9a-fA-F]{64}$/.test(key) ? demoAccountFrom(key as Hex) : null;
}

export function ActorsProvider({ children }: { children: React.ReactNode }) {
  const [localId, setLocalId] = useState<string>(() => {
    if (!isLocal) return "";
    const saved = window.localStorage.getItem(STORAGE_KEY);
    return saved && localAccounts[saved] ? saved : "Dave";
  });
  const [mode, setMode] = useState<Mode>(() => {
    if (isLocal) return null;
    const saved = window.localStorage.getItem(MODE_KEY);
    return saved === "demo" || saved === "wallet" ? saved : null;
  });
  const [demoAccount, setDemoAccount] = useState<Account | null>(() => (isLocal ? null : savedDemoAccount()));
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

  const choose = useCallback((next: Mode) => {
    if (next) window.localStorage.setItem(MODE_KEY, next);
    else window.localStorage.removeItem(MODE_KEY);
    setMode(next);
  }, []);

  const startDemo = useCallback(() => {
    if (!demoAccount) {
      const key = generatePrivateKey();
      window.localStorage.setItem(DEMO_KEY, key);
      setDemoAccount(demoAccountFrom(key));
    }
    choose("demo");
  }, [demoAccount, choose]);

  const connect = useCallback(async () => {
    const provider = injected();
    if (!provider) throw new Error("No browser wallet was found. Try a demo wallet instead.");
    const client = createWalletClient({ chain, transport: custom(provider) });
    let address: Address | undefined;
    try {
      [address] = await client.requestAddresses();
    } catch {
      throw new Error("The wallet did not share an account. Unlock it and approve the request, or try a demo wallet.");
    }
    if (!address) throw new Error("The wallet has no account to share.");
    try {
      await client.switchChain({ id: chain.id });
    } catch {
      try {
        await client.addChain({ chain });
        await client.switchChain({ id: chain.id });
      } catch {
        throw new Error(`The wallet did not switch to ${chain.name}. Switch to it in the wallet, then connect again.`);
      }
    }
    setInjectedAddress(address);
    choose("wallet");
  }, [choose]);

  const leave = useCallback(() => choose(null), [choose]);

  const value = useMemo<ActorsValue>(() => {
    const actor: Actor | null = isLocal
      ? (localActors.find((a) => a.id === localId) ?? null)
      : mode === "demo" && demoAccount
        ? { id: demoAccount.address, name: "Your wallet", role: "Demo wallet", address: demoAccount.address, kind: "demo" }
        : mode === "wallet" && injectedAddress
          ? { id: injectedAddress, name: "Your wallet", role: "Browser wallet", address: injectedAddress, kind: "wallet" }
          : null;
    return {
      actors: localActors,
      actor,
      select,
      startDemo,
      connect,
      leave,
      hasInjected: !isLocal && typeof window !== "undefined" && injected() !== undefined,
      wallet: () => {
        if (!actor) return null;
        if (actor.kind === "local") {
          const account = localAccounts[actor.id];
          return { client: createWalletClient({ account, chain, transport: http(rpcUrl) }), account };
        }
        if (actor.kind === "demo") {
          if (!demoAccount) return null;
          return { client: createWalletClient({ account: demoAccount, chain, transport: http(rpcUrl) }), account: demoAccount };
        }
        const provider = injected();
        if (!provider) return null;
        return { client: createWalletClient({ chain, transport: custom(provider) }), account: actor.address };
      },
    };
  }, [localId, mode, demoAccount, injectedAddress, select, startDemo, connect, leave]);

  return <ActorsContext.Provider value={value}>{children}</ActorsContext.Provider>;
}

export function useActors(): ActorsValue {
  const v = useContext(ActorsContext);
  if (!v) throw new Error("useActors must be used inside ActorsProvider");
  return v;
}
