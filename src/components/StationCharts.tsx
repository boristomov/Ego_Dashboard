/**
 * Small SVG charts for the fleet page.
 *
 * Hand-rolled rather than pulled from a charting library: this is a static
 * site, the shapes needed are a donut and a meter, and the smallest usable
 * charting dependency would add more to the bundle than the entire page costs
 * today. Everything here is a handful of arcs and rects.
 */
import React from "react";

/**
 * Battery meter. Labelled as an estimate throughout, because it is integrated
 * from measured draw rather than read from the pack, which reports nothing.
 */
export function BatteryMeter({
  pct,
  tone,
  label,
  caption,
}: {
  pct: number;
  tone: "ok" | "warn" | "danger";
  label?: React.ReactNode;
  caption?: string;
}) {
  const fill = tone === "danger" ? "bg-err" : tone === "warn" ? "bg-warn" : "bg-ok";
  // The figure sits beside the bar rather than on it. Any colour readable over
  // the fill stops being readable over the empty track, and the crossover point
  // moves with the charge.
  const text =
    tone === "danger"
      ? "text-red-300"
      : tone === "warn"
        ? "text-amber-300"
        : "text-emerald-300";
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[0.6rem] uppercase tracking-wider text-text-dim">
          {label}
        </span>
        <span className={`font-mono text-[0.85rem] font-semibold tabular-nums ${text}`}>
          {pct.toFixed(0)}%
        </span>
      </div>
      <div className="flex h-3 items-stretch gap-0.5">
        {/* Body plus terminal nub, so it reads as a battery at a glance. */}
        <div className="flex-1 overflow-hidden rounded-sm border border-border bg-input">
          <div
            className={`h-full ${fill} transition-[width] duration-700`}
            style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
          />
        </div>
        <div className="my-0.5 w-1 rounded-r-sm bg-border" />
      </div>
      {caption && <div className="text-[0.65rem] leading-tight text-text-dim">{caption}</div>}
    </div>
  );
}
