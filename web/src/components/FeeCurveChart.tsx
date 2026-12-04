"use client";

import { useRef, useState } from "react";
import { percentFromNumber, usdFromNumber } from "@/lib/format";
import { rateAtN, type CurveN } from "@/model/security";

export interface CurvePoint {
  id: number;
  name: string;
  utilization: number;
  rate: number;
  pot: number;
}

const W = 560;
const H = 300;
const PAD = { top: 16, right: 20, bottom: 44, left: 52 };
const PLOT_W = W - PAD.left - PAD.right;
const PLOT_H = H - PAD.top - PAD.bottom;

/**
 * Rule 3 as a picture: the annual fee rate against how full a market is. One series, so no
 * legend; the markets sit on the curve as dots. Hovering reads the curve at any point.
 */
export function FeeCurveChart({ curve, points }: { curve: CurveN; points: CurvePoint[] }) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [hoverU, setHoverU] = useState<number | null>(null);
  const [hoverPoint, setHoverPoint] = useState<CurvePoint | null>(null);

  const maxRate = curve.baseRate + curve.slope1 + curve.slope2;
  const yMax = Math.ceil(maxRate * 10) / 10;
  const x = (u: number) => PAD.left + Math.min(1, Math.max(0, u)) * PLOT_W;
  const y = (r: number) => PAD.top + (1 - r / yMax) * PLOT_H;

  const line = `M${x(0)},${y(curve.baseRate)} L${x(curve.kink)},${y(curve.baseRate + curve.slope1)} L${x(1)},${y(maxRate)}`;
  const area = `${line} L${x(1)},${y(0)} L${x(0)},${y(0)} Z`;
  const yTicks = Array.from({ length: Math.round(yMax * 10) + 1 }, (_, i) => i / 10);
  const xTicks = [0, 0.2, 0.4, 0.6, 0.8, 1];

  const onMove = (e: React.PointerEvent<SVGRectElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setHoverU(Math.min(1, Math.max(0, (px - PAD.left) / PLOT_W)));
  };

  const shown = hoverPoint
    ? { u: Math.min(1, hoverPoint.utilization), r: hoverPoint.rate }
    : hoverU !== null
      ? { u: hoverU, r: rateAtN(hoverU, curve) }
      : null;

  return (
    <figure className="relative">
      <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-labelledby="fee-curve-title fee-curve-desc">
        <title id="fee-curve-title">Annual fee rate by how full a market is</title>
        <desc id="fee-curve-desc">
          {`The rate starts at ${percentFromNumber(curve.baseRate)} for an empty market, reaches ${percentFromNumber(curve.baseRate + curve.slope1)} at ${percentFromNumber(curve.kink, 0)} of the cap, and ${percentFromNumber(maxRate)} at the cap.`}
        </desc>

        {yTicks.map((t) => (
          <g key={t}>
            <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} strokeWidth="1" />
            <text x={PAD.left - 8} y={y(t) + 4} textAnchor="end" fontSize="12" fill="var(--ink-2)" style={{ fontVariantNumeric: "tabular-nums" }}>
              {Math.round(t * 100)}%
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} x={x(t)} y={H - PAD.bottom + 18} textAnchor="middle" fontSize="12" fill="var(--ink-2)" style={{ fontVariantNumeric: "tabular-nums" }}>
            {Math.round(t * 100)}%
          </text>
        ))}
        <text x={PAD.left + PLOT_W / 2} y={H - 6} textAnchor="middle" fontSize="12" fill="var(--ink-2)">
          Share of the cap the market uses
        </text>

        <path d={area} fill="var(--accent)" opacity="0.1" />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />

        {/* The two places the curve is defined by, labeled directly. */}
        <text x={x(curve.kink) - 8} y={y(curve.baseRate + curve.slope1) - 8} textAnchor="end" fontSize="12" fill="var(--ink)">
          {percentFromNumber(curve.baseRate + curve.slope1, 0)} at {percentFromNumber(curve.kink, 0)} full
        </text>
        <text x={x(1) - 40} y={y(maxRate) + 4} textAnchor="end" fontSize="12" fill="var(--ink)">
          {percentFromNumber(maxRate, 0)} at the cap
        </text>

        {shown && (
          <line x1={x(shown.u)} x2={x(shown.u)} y1={PAD.top} y2={y(0)} stroke="var(--axis)" strokeWidth="1" />
        )}

        {/* The plot is the hover target for the curve itself. */}
        <rect
          x={PAD.left}
          y={PAD.top}
          width={PLOT_W}
          height={PLOT_H}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHoverU(null)}
        />

        {points.map((p) => (
          <g key={p.id}>
            <circle cx={x(p.utilization)} cy={y(p.rate)} r="5" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" />
            {/* A target larger than the dot, reachable by keyboard. */}
            <circle
              cx={x(p.utilization)}
              cy={y(p.rate)}
              r="14"
              fill="transparent"
              tabIndex={0}
              role="img"
              aria-label={`${p.name}: ${percentFromNumber(p.utilization)} of the cap, fee ${percentFromNumber(p.rate)} a year`}
              onPointerEnter={() => setHoverPoint(p)}
              onPointerLeave={() => setHoverPoint(null)}
              onFocus={() => setHoverPoint(p)}
              onBlur={() => setHoverPoint(null)}
              style={{ outline: "none" }}
            />
          </g>
        ))}
        {shown && !hoverPoint && <circle cx={x(shown.u)} cy={y(shown.r)} r="4" fill="var(--accent)" stroke="var(--surface)" strokeWidth="2" pointerEvents="none" />}
      </svg>

      {shown && (
        <div
          className="pointer-events-none absolute z-10 w-max max-w-64 rounded-lg border border-hairline bg-surface px-3 py-2 text-xs shadow-md"
          style={{
            left: `${(x(shown.u) / W) * 100}%`,
            top: `${(y(shown.r) / H) * 100}%`,
            transform: `translate(${shown.u > 0.6 ? "calc(-100% - 12px)" : "12px"}, -50%)`,
          }}
        >
          {hoverPoint && <p className="mb-1 font-medium">{hoverPoint.name}</p>}
          <p>
            <span className="text-sm font-semibold tabular-nums">{percentFromNumber(shown.r)}</span>{" "}
            <span className="text-ink-2">a year</span>
          </p>
          <p className="text-ink-2">
            at {percentFromNumber(hoverPoint ? hoverPoint.utilization : shown.u, 0)} of the cap
            {hoverPoint && `, holding ${usdFromNumber(hoverPoint.pot)}`}
          </p>
        </div>
      )}
    </figure>
  );
}
