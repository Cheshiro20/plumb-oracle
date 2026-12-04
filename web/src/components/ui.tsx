"use client";

import type { ReactNode } from "react";

export function Card({ title, aside, children, className = "" }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-hairline bg-surface p-5 ${className}`}>
      {(title || aside) && (
        <header className="mb-4 flex items-baseline justify-between gap-4">
          {title && <h2 className="text-base font-semibold">{title}</h2>}
          {aside && <div className="text-sm text-ink-2">{aside}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** A headline number: label, value, and one line saying where it comes from. */
export function StatTile({ label, value, note }: { label: string; value: string; note?: ReactNode }) {
  return (
    <div className="rounded-xl border border-hairline bg-surface p-5">
      <p className="text-sm text-ink-2">{label}</p>
      <p className="mt-1 text-3xl font-semibold tracking-tight">{value}</p>
      {note && <p className="mt-1 text-sm text-ink-2">{note}</p>}
    </div>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  variant = "primary",
  type = "button",
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary";
  type?: "button" | "submit";
  title?: string;
}) {
  const base =
    "inline-flex items-center justify-center rounded-lg px-3.5 py-2 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-45";
  const look =
    variant === "primary"
      ? "bg-button text-white hover:brightness-110"
      : "border border-hairline bg-surface text-ink hover:bg-wash";
  return (
    <button type={type} onClick={onClick} disabled={disabled} title={title} className={`${base} ${look}`}>
      {children}
    </button>
  );
}

export type Tone = "neutral" | "good" | "warning" | "critical" | "accent";

const ICONS: Record<Tone, ReactNode> = {
  neutral: <circle cx="6" cy="6" r="3" />,
  accent: <circle cx="6" cy="6" r="3" />,
  good: <path d="M2.5 6.5 5 9l4.5-5.5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />,
  warning: <path d="M6 1.5 11 10.5H1Z" />,
  critical: <rect x="2" y="2" width="8" height="8" rx="1.5" />,
};

const TONE_COLOR: Record<Tone, string> = {
  neutral: "var(--ink-2)",
  accent: "var(--accent)",
  good: "var(--good)",
  warning: "var(--warning)",
  critical: "var(--critical)",
};

/** A state, always as an icon plus words. The color is on the icon; the words stay in text ink. */
export function Chip({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-hairline bg-surface px-2.5 py-0.5 text-xs font-medium text-ink">
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" style={{ color: TONE_COLOR[tone], fill: TONE_COLOR[tone] }}>
        {ICONS[tone]}
      </svg>
      {children}
    </span>
  );
}

/**
 * A ratio against a limit. The fill carries the severity and the track is a lighter step of
 * the same color. `mark` draws a tick, used here for the point where the fee turns steep.
 */
export function Meter({ ratio, tone, label, mark }: { ratio: number; tone: Tone; label: string; mark?: number }) {
  const color = TONE_COLOR[tone === "neutral" ? "accent" : tone];
  const track = tone === "accent" || tone === "neutral" ? "var(--accent-track)" : `color-mix(in oklab, ${color} 24%, var(--surface))`;
  const width = `${Math.max(0, Math.min(1, ratio)) * 100}%`;
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(Math.min(ratio, 9.99) * 100)}
      className="relative h-2 w-full rounded-full"
      style={{ background: track }}
    >
      <div className="h-2 rounded-full" style={{ width, background: color, minWidth: ratio > 0 ? 4 : 0 }} />
      {mark !== undefined && (
        <div className="absolute -top-0.5 h-3 w-px bg-ink-2" style={{ left: `${mark * 100}%` }} aria-hidden="true" />
      )}
    </div>
  );
}

/** A label above a value, for definition-style rows inside cards. */
export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-t border-hairline py-2 first:border-t-0 first:pt-0 last:pb-0">
      <dt className="text-sm text-ink-2">{label}</dt>
      <dd className="text-right text-sm font-medium tabular-nums">{children}</dd>
    </div>
  );
}

export function Field({
  label,
  value,
  onChange,
  suffix,
  placeholder,
  hint,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  suffix?: string;
  placeholder?: string;
  hint?: ReactNode;
}) {
  return (
    <label className="block">
      <span className="text-sm text-ink-2">{label}</span>
      <span className="mt-1 flex items-center rounded-lg border border-hairline bg-surface focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
        <input
          inputMode="decimal"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className="w-full min-w-0 bg-transparent px-3 py-2 text-sm tabular-nums outline-none"
        />
        {suffix && <span className="pr-3 text-sm text-ink-2">{suffix}</span>}
      </span>
      {hint && <span className="mt-1 block text-xs text-ink-2">{hint}</span>}
    </label>
  );
}

/** How close a market is to the cap, as a tone and words. */
export function capState(utilization: number, kink: number): { tone: Tone; label: string } {
  if (utilization > 1) return { tone: "critical", label: "Over cap" };
  if (utilization >= kink) return { tone: "warning", label: "Near cap" };
  return { tone: "good", label: "Within cap" };
}
