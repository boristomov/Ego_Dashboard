/**
 * One take, both machines: what the ZED box and the LattePanda were doing
 * around every frame gap, on one time axis (seconds since the first frame).
 *
 * Small multiples sharing the x axis, one unit per chart (never two y scales),
 * each frame gap a thin rule through all of them, and one hover readout for
 * every chart at once. Below: the busiest processes at each gap and how well
 * the two clocks were lined up. Data: EgoRec gap_report.chart, served by the
 * stations Worker (lib/telemetry.ts TakeChart).
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { api } from "../lib/api";
import type { TakeChart } from "../lib/telemetry";

// Identity colours shared with the power chart (StationTelemetry.tsx).
const ZED = "#22d3ee";
const LP = "#a78bfa";
// Categorical slots 1-4 (dark), for the programs chart.
const CAT = ["#3987e5", "#d95926", "#199e70", "#c98500"];
const GAP = "#f59e0b";
const GAP_BAD = "#ef4444";
const GRID = "#1c1f2a";
const INK_DIM = "#7c8598";

type Col = (number | null)[];
type Hover = { x: number; cx: number; cy: number };
type Series = { key: string; label: string; color: string; dash?: boolean; xs: number[]; ys: Col };
type Panel = { id: string; title: string; unit: string; series: Series[]; max?: number; band?: { label: string; xs: number[]; on: (number | null)[] } };

const W = 760;
const PAD = { l: 40, r: 10, t: 6, b: 4 };
const PANEL_H = 92;

function fmt(n: number | null | undefined, d = 0, unit = ""): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${n.toFixed(d)}${unit}`;
}

function mmss(s: number): string {
  const sign = s < 0 ? "−" : "";
  const a = Math.abs(s);
  return `${sign}${Math.floor(a / 60)}:${String(Math.floor(a % 60)).padStart(2, "0")}`;
}

/** Value of a series at x: the nearest sample within 1.5 s. */
function at(xs: number[], ys: Col, x: number): number | null {
  if (!xs.length) return null;
  let lo = 0;
  let hi = xs.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (xs[mid] < x) lo = mid;
    else hi = mid;
  }
  const i = Math.abs(xs[lo] - x) <= Math.abs(xs[hi] - x) ? lo : hi;
  return Math.abs(xs[i] - x) <= 1.5 ? ys[i] ?? null : null;
}

function panelsOf(c: TakeChart): Panel[] {
  const z = c.zed;
  const l = c.lp;
  const out: Panel[] = [];
  const s = (src: typeof z | typeof l, key: string, label: string, color: string, dash = false): Series[] =>
    src && src[key] ? [{ key: `${src === z ? "zed" : "lp"}-${key}`, label, color, dash, xs: src.x, ys: src[key] as Col }] : [];
  const zcpu = [...s(z, "cpuAvg", "All cores", ZED), ...s(z, "cpuMax", "Busiest core", ZED, true)];
  if (zcpu.length) out.push({ id: "zcpu", title: "ZED box CPU", unit: "%", max: 100, series: zcpu });
  const zgpu = [...s(z, "gpu", "GPU", ZED), ...s(z, "emc", "Memory controller", ZED, true)];
  if (zgpu.length) out.push({ id: "zgpu", title: "ZED box GPU and memory controller", unit: "%", max: 100, series: zgpu });
  const lcpu = [...s(l, "cpuAvg", "All cores", LP), ...s(l, "cpuMax", "Busiest core", LP, true)];
  if (lcpu.length) out.push({ id: "lcpu", title: "LattePanda CPU", unit: "%", max: 100, series: lcpu });
  const lgpu = s(l, "gpu", "iGPU", LP);
  if (lgpu.length) out.push({ id: "lgpu", title: "LattePanda iGPU", unit: "%", max: 100, series: lgpu });
  const hand = [...s(l, "handMs", "Time per look", LP), ...s(l, "handPace", "Time between looks", LP, true)];
  if (hand.length) out.push({ id: "hand", title: "Hand tracking (on the LattePanda)", unit: " ms", series: hand });
  const progs = (
    [
      ["kiosk", "Kiosk browser"],
      ["ui", "UI server"],
      ["audio", "Microphone service"],
      ["voice", "Voice search"],
    ] as const
  ).flatMap(([k, label], i) => s(l, k, label, CAT[i]));
  if (progs.length) {
    out.push({
      id: "progs",
      title: "LattePanda programs (CPU, 100% = one core)",
      unit: "%",
      series: progs,
      band: l?.voiceOn ? { label: "Voice search listening", xs: l.x, on: l.voiceOn } : undefined,
    });
  }
  const temps = [...s(z, "tempMax", "ZED box hottest", ZED), ...s(l, "tempMax", "LattePanda hottest", LP)];
  if (temps.length) out.push({ id: "temp", title: "Temperatures", unit: "°C", series: temps });
  return out;
}

function MiniChart({
  p,
  x0,
  x1,
  gaps,
  hover,
  onHover,
}: {
  p: Panel;
  x0: number;
  x1: number;
  gaps: TakeChart["gaps"];
  hover: number | null;
  onHover: (h: Hover | null) => void;
}) {
  const all = p.series.flatMap((s) => s.ys.filter((v): v is number => v !== null));
  const top = p.max ?? Math.max(1, ...all) * 1.15;
  const H = PANEL_H;
  const sx = (x: number) => PAD.l + ((x - x0) / Math.max(1e-6, x1 - x0)) * (W - PAD.l - PAD.r);
  const sy = (v: number) => H - PAD.b - (Math.min(v, top) / top) * (H - PAD.t - PAD.b);
  const ref = useRef<SVGSVGElement>(null);
  const path = (s: Series) => {
    let d = "";
    let pen = false;
    s.xs.forEach((x, i) => {
      const v = s.ys[i];
      const gap = i > 0 && x - s.xs[i - 1] > 3; // a missing stretch is not drawn across
      if (v === null || v === undefined || gap) pen = false;
      if (v === null || v === undefined) return;
      d += `${pen ? "L" : "M"}${sx(x).toFixed(1)},${sy(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  const move = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const px = ((e.clientX - r.left) / r.width) * W;
    if (px < PAD.l || px > W - PAD.r) return onHover(null);
    onHover({ x: x0 + ((px - PAD.l) / (W - PAD.l - PAD.r)) * (x1 - x0), cx: e.clientX, cy: e.clientY });
  };
  return (
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3 text-xs">
        <span className="font-medium text-text">{p.title}</span>
        {p.series.map((s) => (
          <span key={s.key} className="flex items-center gap-1 text-text-muted">
            <svg width="16" height="6" aria-hidden>
              <line x1="0" x2="16" y1="3" y2="3" stroke={s.color} strokeWidth="2" strokeDasharray={s.dash ? "3 2" : undefined} />
            </svg>
            {s.label}
          </span>
        ))}
        {p.band && (
          <span className="flex items-center gap-1 text-text-muted">
            <span className="inline-block h-2 w-3 rounded-sm" style={{ background: "rgba(167,139,250,0.25)" }} />
            {p.band.label}
          </span>
        )}
      </div>
      <svg
        ref={ref}
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full cursor-crosshair"
        role="img"
        aria-label={p.title}
        onMouseMove={move}
        onMouseLeave={() => onHover(null)}
      >
        {[0, top / 2, top].map((v) => (
          <g key={v}>
            <line x1={PAD.l} x2={W - PAD.r} y1={sy(v)} y2={sy(v)} stroke={GRID} />
            <text x={PAD.l - 4} y={sy(v) + 3} textAnchor="end" fontSize="9" fill={INK_DIM}>
              {Math.round(v)}
              {p.unit.trim() === "%" ? "%" : v === top ? p.unit : ""}
            </text>
          </g>
        ))}
        {p.band &&
          p.band.xs.map((x, i) =>
            p.band!.on[i] ? (
              <rect key={i} x={sx(x - 1)} y={PAD.t} width={Math.max(1, sx(x) - sx(x - 1))} height={H - PAD.t - PAD.b} fill="rgba(167,139,250,0.18)" />
            ) : null,
          )}
        {gaps.map(([t, ms]) => (
          <line key={`${t}`} x1={sx(t)} x2={sx(t)} y1={PAD.t} y2={H - PAD.b} stroke={ms > 100 ? GAP_BAD : GAP} strokeWidth={1} opacity={0.55} />
        ))}
        {p.series.map((s) => (
          <path key={s.key} d={path(s)} fill="none" stroke={s.color} strokeWidth={s.dash ? 1.4 : 2} strokeDasharray={s.dash ? "4 3" : undefined} strokeLinejoin="round" />
        ))}
        {hover !== null && hover >= x0 && hover <= x1 && (
          <>
            <line x1={sx(hover)} x2={sx(hover)} y1={PAD.t} y2={H - PAD.b} stroke="#cbd5e1" strokeWidth={1} opacity={0.6} />
            {p.series.map((s) => {
              const v = at(s.xs, s.ys, hover);
              return v === null ? null : <circle key={s.key} cx={sx(hover)} cy={sy(v)} r={3.5} fill={s.color} stroke="#0f1117" strokeWidth={2} />;
            })}
          </>
        )}
      </svg>
    </div>
  );
}

function Axis({ x0, x1 }: { x0: number; x1: number }) {
  const span = x1 - x0;
  const step = [10, 30, 60, 120, 300, 600, 1200].find((s) => span / s <= 10) || 1800;
  const ticks: number[] = [];
  for (let t = Math.ceil(x0 / step) * step; t <= x1; t += step) ticks.push(t);
  const sx = (x: number) => PAD.l + ((x - x0) / Math.max(1e-6, span)) * (W - PAD.l - PAD.r);
  return (
    <svg viewBox={`0 0 ${W} 16`} className="h-auto w-full" aria-hidden>
      {ticks.map((t) => (
        <text key={t} x={sx(t)} y={11} textAnchor="middle" fontSize="9" fill={INK_DIM}>
          {mmss(t)}
        </text>
      ))}
    </svg>
  );
}

const TIP_W = 360;

/** Every chart's value at the cursor, beside the cursor (never under it, never off screen). */
function Readout({ c, panels, h }: { c: TakeChart; panels: Panel[]; h: Hover }) {
  const x = h.x;
  const near = c.atGaps.find((g) => Math.abs(g.t - x) <= 1.5);
  const gapsHere = c.gaps.filter(([t]) => Math.abs(t - x) <= 1.5);
  const ref = useRef<HTMLDivElement>(null);
  const [tipH, setTipH] = useState(220);
  useEffect(() => {
    if (ref.current) setTipH(ref.current.offsetHeight);
  });
  const vw = typeof window !== "undefined" ? window.innerWidth : 1200;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const cx = Number.isFinite(h.cx) ? h.cx : vw / 2;
  const cy = Number.isFinite(h.cy) ? h.cy : vh / 2;
  const left = cx + 16 + TIP_W > vw - 8 ? Math.max(8, cx - 16 - TIP_W) : cx + 16;
  const top = Math.max(8, Math.min(cy - tipH / 2, vh - tipH - 8));
  return (
    <div
      ref={ref}
      role="status"
      style={{ position: "fixed", left, top, width: TIP_W, pointerEvents: "none", zIndex: 50 }}
      className="rounded-lg border border-border bg-panel/95 px-3 py-2 text-xs tabular-nums shadow-xl"
    >
      <div className="mb-1 font-medium text-text">
        {mmss(x)} into the take
        {gapsHere.length > 0 && (
          <span className="ml-2 text-amber-300">
            gap {gapsHere.map(([, ms, miss]) => `${fmt(ms, 0)} ms (${miss} frame${miss === 1 ? "" : "s"})`).join(", ")}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-y-0.5">
        {panels.flatMap((p) =>
          p.series.map((s) => (
            <div key={`${p.id}-${s.key}`} className="flex justify-between gap-3">
              <span className="text-text-muted">
                {p.title.replace(/ \(.*\)$/, "")} · {s.label}
              </span>
              <span className="text-text">{fmt(at(s.xs, s.ys, x), 0, p.unit)}</span>
            </div>
          )),
        )}
      </div>
      {near && (
        <div className="mt-1 border-t border-border/60 pt-1 text-text-muted">
          {near.zed && <div>ZED box busiest: {near.zed.map(([n, v]) => `${n} ${fmt(v, 0)}%`).join(", ")}</div>}
          {near.lp && <div>LattePanda busiest: {near.lp.map(([n, v]) => `${n} ${fmt(v, 0)}%`).join(", ")}</div>}
        </div>
      )}
    </div>
  );
}

export function TakeTimeline({ timelineKey }: { timelineKey: string }) {
  const [c, setC] = useState<TakeChart | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  const [hover, setHover] = useState<Hover | null>(null);

  useEffect(() => {
    let alive = true;
    setC(undefined);
    setErr(null);
    api
      .takeTimeline(timelineKey)
      .then((d) => alive && setC(d))
      .catch((e) => alive && setErr(String(e)));
    return () => {
      alive = false;
    };
  }, [timelineKey]);

  const panels = useMemo(() => (c ? panelsOf(c) : []), [c]);
  const [x0, x1] = useMemo(() => {
    if (!c) return [0, 1];
    const xs = [...(c.zed?.x || []), ...(c.lp?.x || [])];
    const end = c.durationSec || (xs.length ? Math.max(...xs) : 1);
    const lo = xs.reduce((a, b) => Math.min(a, b), 0);
    return [lo, Math.max(end, 1)];
  }, [c]);

  if (err) return <p className="text-xs text-red-300">Could not load the timeline: {err}</p>;
  if (c === undefined)
    return (
      <p className="flex items-center gap-2 text-xs text-text-muted">
        <Loader2 size={13} className="animate-spin" /> Loading the take's timeline…
      </p>
    );
  if (c === null) return <p className="text-xs text-text-muted">This take has no timeline (recorded before the station sent them).</p>;

  const peer = c.summary?.peer;
  const missing: string[] = [];
  if (!c.zed) missing.push("The ZED box recorded no system samples for this take (its sampler was stuck before the 2026-12-05 fix).");
  if (!c.lp) missing.push("No LattePanda samples: its UI code predates the sampler, or the recorder could not reach it.");

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-bg/30 p-3">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-text-muted">
        <span>
          <span className="mr-1 inline-block h-3 w-px align-middle" style={{ background: GAP }} />
          Frame gap ({c.gaps.length})
        </span>
        <span>
          <span className="mr-1 inline-block h-3 w-px align-middle" style={{ background: GAP_BAD }} />
          Gap over 100 ms
        </span>
        {c.clock && (
          <span>
            Clocks: LattePanda {c.clock.offsetMs >= 0 ? "+" : ""}
            {fmt(c.clock.offsetMs, 0, " ms")} vs ZED box, lined up to ±{fmt(c.clock.rttMs / 2, 1, " ms")}
            {c.clock.spreadMs > 20 ? ` (drifted ${fmt(c.clock.spreadMs, 0, " ms")} over the take)` : ""}
          </span>
        )}
        {peer && !peer.aligned && <span className="text-amber-300">LattePanda samples could not be placed on the take's axis.</span>}
      </div>
      {missing.map((m) => (
        <p key={m} className="text-xs text-text-dim">
          {m}
        </p>
      ))}
      {/* Narrow screens scroll the charts sideways, not the page: below ~560 px the axis text is unreadable. */}
      <div className="-mx-1 overflow-x-auto px-1">
        <div className="flex min-w-[560px] flex-col gap-3">
          {panels.map((p) => (
            <MiniChart key={p.id} p={p} x0={x0} x1={x1} gaps={c.gaps} hover={hover?.x ?? null} onHover={setHover} />
          ))}
          {panels.length > 0 && <Axis x0={x0} x1={x1} />}
        </div>
      </div>
      {hover !== null && <Readout c={c} panels={panels} h={hover} />}
      {c.atGaps.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-text-muted">At each gap: the busiest processes ({c.atGaps.length})</summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full tabular-nums">
              <thead className="text-left text-text-dim">
                <tr>
                  <th className="py-1 pr-3 font-normal">When</th>
                  <th className="py-1 pr-3 font-normal">Gap</th>
                  <th className="py-1 pr-3 font-normal">ZED box processes</th>
                  <th className="py-1 pr-3 font-normal">Recorder threads</th>
                  <th className="py-1 pr-3 font-normal">LattePanda processes</th>
                  <th className="py-1 pr-3 font-normal">Hand tracking</th>
                </tr>
              </thead>
              <tbody>
                {c.atGaps.map((g) => (
                  <tr key={g.t} className="border-t border-border/60 align-top">
                    <td className="py-1 pr-3">{mmss(g.t)}</td>
                    <td className={`py-1 pr-3 ${g.ms > 100 ? "text-red-300" : ""}`}>{fmt(g.ms, 0, " ms")}</td>
                    <td className="py-1 pr-3 text-text-muted">{g.zed?.map(([n, v]) => `${n} ${fmt(v, 0)}%`).join(", ") || "—"}</td>
                    <td className="py-1 pr-3 text-text-muted">{g.zedThreads?.map(([n, v]) => `${n} ${fmt(v, 0)}%`).join(", ") || "—"}</td>
                    <td className="py-1 pr-3 text-text-muted">{g.lp?.map(([n, v]) => `${n} ${fmt(v, 0)}%`).join(", ") || "—"}</td>
                    <td className="py-1 pr-3 text-text-muted">
                      {g.hand ? `${fmt(g.hand.hz, 0)}/s, ${fmt(g.hand.ms, 0, " ms")} a look${g.hand.dg ? ` on ${g.hand.dg}` : ""}` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
