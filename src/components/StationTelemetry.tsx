/**
 * Power over the day and frame gaps per take, from each station's daily
 * telemetry document (see lib/telemetry.ts). Shown inside each station's box on
 * the Stations page; the page fetches it once (useStationTelemetry).
 */
import { Fragment, useEffect, useMemo, useState } from "react";
import { Activity, ChevronDown, ChevronRight, Loader2, Zap } from "lucide-react";
import { TakeTimeline } from "./TakeTimeline";
import { api } from "../lib/api";
import {
  featureLifts,
  wattsByState,
  type TelemetryDoc,
  type TelemetryMinute,
  type TelemetryResponse,
  type TelemetryTake,
} from "../lib/telemetry";

const JETSON = "#22d3ee";
const OPERATOR = "#a78bfa";
const REC = "#ef4444";

function fmt(n: number | null | undefined, digits = 1, unit = ""): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${n.toFixed(digits)}${unit}`;
}

function jetsonW(m: TelemetryMinute): number | undefined {
  if (m.w.VDD_IN !== undefined) return m.w.VDD_IN;
  const v = Object.values(m.w);
  return v.length ? Math.max(...v) : undefined;
}

/** Stacked area: Jetson input power, operator device on top; red band where recording. */
function PowerDay({ minutes, height = 140 }: { minutes: TelemetryMinute[]; height?: number }) {
  const W = 720;
  const H = height;
  const pad = { l: 34, r: 8, t: 8, b: 26 };
  if (minutes.length < 2) return <p className="text-xs text-text-dim">Not enough samples yet.</p>;
  const t0 = minutes[0].t;
  const t1 = minutes[minutes.length - 1].t + 60;
  const maxW = Math.max(5, ...minutes.map((m) => (jetsonW(m) || 0) + (m.op || 0))) * 1.1;
  const x = (t: number) => pad.l + ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r);
  const y = (w: number) => H - pad.b - (w / maxW) * (H - pad.t - pad.b);
  const pts = (f: (m: TelemetryMinute) => number) => minutes.map((m) => `${x(m.t + 30).toFixed(1)},${y(f(m)).toFixed(1)}`);
  const base = `${x(minutes[minutes.length - 1].t + 30).toFixed(1)},${y(0)} ${x(t0 + 30).toFixed(1)},${y(0)}`;
  const jet = pts((m) => jetsonW(m) || 0);
  const both = pts((m) => (jetsonW(m) || 0) + (m.op || 0));
  const hours: number[] = [];
  for (let h = Math.ceil(t0 / 3600) * 3600; h <= t1; h += 3600) hours.push(h);
  const step = Math.max(1, Math.ceil(hours.length / 12));
  const ticks = [0, maxW / 2, maxW].map((v) => Math.round(v));
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Power over the day">
      {ticks.map((v) => (
        <g key={v}>
          <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} stroke="#1c1f2a" />
          <text x={pad.l - 4} y={y(v) + 3} textAnchor="end" fontSize="9" fill="#7c8598">{v} W</text>
        </g>
      ))}
      {minutes.filter((m) => m.rec > 0).map((m) => (
        <rect key={m.t} x={x(m.t)} y={H - pad.b + 2} width={Math.max(1, x(m.t + 60) - x(m.t))} height={5}
          fill={REC} opacity={0.35 + 0.65 * Math.min(1, m.rec / 60)} />
      ))}
      <polygon points={`${both.join(" ")} ${[...jet].reverse().join(" ")}`} fill={OPERATOR} opacity={0.35} />
      <polygon points={`${jet.join(" ")} ${base}`} fill={JETSON} opacity={0.35} />
      <polyline points={jet.join(" ")} fill="none" stroke={JETSON} strokeWidth={1.2} />
      <polyline points={both.join(" ")} fill="none" stroke={OPERATOR} strokeWidth={1.2} />
      {hours.filter((_, i) => i % step === 0).map((h) => (
        <text key={h} x={x(h)} y={H - 4} textAnchor="middle" fontSize="9" fill="#7c8598">
          {new Date(h * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </text>
      ))}
    </svg>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-border bg-bg/40 px-3 py-2">
      <div className="text-[11px] uppercase tracking-wide text-text-dim">{label}</div>
      <div className="text-lg font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-text-muted">{sub}</div>}
    </div>
  );
}

function StationPower({ docs }: { docs: TelemetryDoc[] }) {
  // docs: one per day for this station, newest first
  const today = docs[0];
  const minutes = today.minutes;
  const all = docs.flatMap((d) => d.minutes);
  const sum = docs.reduce(
    (a, d) => ({ wh: a.wh + d.totals.totalWh, rec: a.rec + d.totals.recordedH, jet: a.jet + d.totals.recorderWh, op: a.op + d.totals.operatorWh }),
    { wh: 0, rec: 0, jet: 0, op: 0 },
  );
  const st = wattsByState(all);
  const railsRec = useMemo(() => {
    const rec = all.filter((m) => m.rec >= 30);
    const keys = Array.from(new Set(rec.flatMap((m) => Object.keys(m.w))));
    return keys.map((k) => {
      const v = rec.map((m) => m.w[k]).filter((x) => x !== undefined);
      return { k, w: v.length ? v.reduce((a, b) => a + b, 0) / v.length : null };
    });
  }, [all]);
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label={docs.length > 1 ? `Energy, ${docs.length} days` : "Energy today"} value={fmt(sum.wh, 1, " Wh")}
          sub={`Jetson ${fmt(sum.jet, 0)} · operator ${fmt(sum.op, 0)}`} />
        <Tile label="Per recorded hour" value={sum.rec > 0.01 ? fmt(sum.wh / sum.rec, 0, " Wh") : "—"}
          sub={`${fmt(sum.rec, 2)} h recorded`} />
        <Tile label="Jetson, recording" value={fmt(st.recW, 1, " W")} sub={`idle ${fmt(st.idleW, 1, " W")}`} />
        <Tile label="Operator device" value={fmt(st.opRecW, 1, " W")} sub={`idle ${fmt(st.opIdleW, 1, " W")}`} />
      </div>
      <PowerDay minutes={minutes} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-text-muted">
        <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: JETSON }} />Jetson input (VDD_IN)</span>
        <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: OPERATOR }} />Operator device (CPU package)</span>
        <span><span className="mr-1 inline-block h-2 w-3 rounded-sm" style={{ background: REC }} />Recording</span>
        {railsRec.length > 1 && (
          <span className="text-text-dim">
            While recording: {railsRec.map((r) => `${r.k} ${fmt(r.w, 1, " W")}`).join(" · ")}
          </span>
        )}
      </div>
      {today.note && <p className="text-[11px] text-text-dim">{today.note}</p>}
    </div>
  );
}

function GapTakes({ takes }: { takes: TelemetryTake[] }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!takes.length) return <p className="text-xs text-text-dim">No takes with a gap report yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs tabular-nums">
        <thead className="text-left text-text-dim">
          <tr>
            <th className="py-1 pr-3 font-normal">Take</th>
            <th className="py-1 pr-3 font-normal">Length</th>
            <th className="py-1 pr-3 font-normal">Missing</th>
            <th className="py-1 pr-3 font-normal">Gaps (1 frame / &gt;40 ms / max)</th>
            <th className="py-1 pr-3 font-normal">Encoder drops L/R</th>
            <th className="py-1 pr-3 font-normal">Per minute</th>
            <th className="py-1 pr-3 font-normal">Hottest</th>
            <th className="py-1 pr-3 font-normal">CPU p95</th>
            <th className="py-1 pr-3 font-normal">Disk</th>
            <th className="py-1 pr-3 font-normal">LattePanda CPU p95</th>
          </tr>
        </thead>
        <tbody>
          {takes.map((t) => {
            const p = t.perf;
            const bad = (p.missingPct || 0) >= 0.5;
            const isOpen = open === t.dir && !!t.timeline;
            const when = t.at ? new Date(t.at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : t.dir;
            return (
              <Fragment key={t.dir}>
              <tr className="border-t border-border/60">
                <td className="py-1 pr-3 text-text-muted">
                  {t.timeline ? (
                    <button type="button" onClick={() => setOpen(isOpen ? null : t.dir)} aria-expanded={isOpen}
                      className="flex items-center gap-1 text-accent-cyan hover:underline" title="Open this take's timeline: both machines around every gap">
                      {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}{when}
                    </button>
                  ) : when}
                </td>
                <td className="py-1 pr-3">{!t.durationSec ? "—" : t.durationSec < 60 ? `${Math.round(t.durationSec)} s` : `${Math.round(t.durationSec / 60)} min`}</td>
                <td className={`py-1 pr-3 ${bad ? "text-red-300" : ""}`}>{p.missing} ({fmt(p.missingPct, 2, "%")})</td>
                <td className="py-1 pr-3">{p.gaps.oneFrame} / {p.gaps.over40ms} / {fmt(p.gaps.maxMs, 0, " ms")}</td>
                <td className={`py-1 pr-3 ${p.drops.longest >= 30 ? "text-red-300" : ""}`}>{p.drops.left}/{p.drops.right}{p.drops.runs ? ` (${p.drops.runs} runs)` : ""}</td>
                <td className="py-1 pr-3 font-mono text-[10px] text-text-muted">{(p.perMin || []).join(" ")}</td>
                <td className="py-1 pr-3">{fmt(p.tempMax, 0, "°C")}{p.throttledSeconds ? ` · capped ${p.throttledSeconds}s` : ""}</td>
                <td className="py-1 pr-3">{fmt(p.cpuAvgP95, 0, "%")} / {fmt(p.cpuMaxP95, 0, "%")}</td>
                <td className="py-1 pr-3">{fmt(p.diskWMBs, 0, " MB/s")}</td>
                <td className="py-1 pr-3">{p.peer ? `${fmt(p.peer.cpuAvgP95, 0, "%")} / ${fmt(p.peer.cpuMaxP95, 0, "%")}` : "—"}</td>
              </tr>
              {isOpen && (
                <tr>
                  <td colSpan={10} className="pb-3 pt-1">
                    <TakeTimeline timelineKey={t.timeline!} />
                  </td>
                </tr>
              )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Lifts({ takes }: { takes: TelemetryTake[] }) {
  const lifts = featureLifts(takes);
  if (!lifts.length) return null;
  const gapS = takes.reduce((n, t) => n + (t.perf.gapSeconds || 0), 0);
  const allS = takes.reduce((n, t) => n + (t.perf.sampledSeconds || 0), 0);
  return (
    <div>
      <h4 className="mb-1 text-xs font-medium text-text-muted">
        Seconds with a gap vs without ({gapS} of {allS} sampled seconds held a gap or drop)
      </h4>
      <table className="text-xs tabular-nums">
        <thead className="text-left text-text-dim">
          <tr>
            <th className="py-1 pr-4 font-normal">Resource</th>
            <th className="py-1 pr-4 font-normal">With gap</th>
            <th className="py-1 pr-4 font-normal">Without</th>
            <th className="py-1 pr-4 font-normal">Ratio</th>
          </tr>
        </thead>
        <tbody>
          {lifts.slice(0, 12).map((l) => (
            <tr key={l.feature} className="border-t border-border/60">
              <td className="py-1 pr-4 text-text-muted">{l.label}</td>
              <td className="py-1 pr-4">{fmt(l.gap, 1)}</td>
              <td className="py-1 pr-4">{fmt(l.other, 1)}</td>
              <td className={`py-1 pr-4 ${l.ratio > 1.3 || l.ratio < 0.77 ? "text-amber-300" : ""}`}>
                {Number.isFinite(l.ratio) ? `×${l.ratio.toFixed(2)}` : "only in gaps"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Telemetry for every station, fetched once for the Stations page and handed to
 *  each station's box (newest day first per station). */
export function useStationTelemetry() {
  const [days, setDays] = useState(1);
  const [data, setData] = useState<TelemetryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api
      .telemetry(days)
      .then((d) => {
        if (!alive) return;
        setData(d);
        setError(d ? null : "Telemetry is not available (the station-heartbeats Worker is not configured or not updated).");
      })
      .catch((e) => alive && setError(String(e)))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [days]);

  const byStation = useMemo(() => {
    const m = new Map<string, TelemetryDoc[]>();
    for (const day of data?.days || []) {
      for (const doc of day.stations) {
        const list = m.get(doc.station) || [];
        list.push(doc);
        m.set(doc.station, list);
      }
    }
    for (const list of m.values()) list.sort((a, b) => b.date.localeCompare(a.date));
    return m;
  }, [data]);

  return { days, setDays, loading, error, byStation };
}

export type StationTelemetryState = ReturnType<typeof useStationTelemetry>;

/** One station's power over the day, frame gaps by take and the gap/no-gap comparison. */
export function StationPowerPanel({ stationId, telemetry }: { stationId: string; telemetry: StationTelemetryState }) {
  const { days, setDays, loading, error, byStation } = telemetry;
  const docs = byStation.get(stationId) || [];
  const takes = docs.flatMap((d) => d.takes).sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text-muted">
          <Zap size={14} className="text-accent-cyan" /> Power and frame gaps
        </h3>
        <div className="flex gap-1">
          {[1, 7].map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)}
              className={`rounded-md border px-2 py-1 text-xs ${days === d ? "border-accent/60 bg-accent/15 text-text" : "border-border text-text-muted hover:text-text"}`}>
              {d === 1 ? "Today (UTC)" : "7 days"}
            </button>
          ))}
        </div>
      </div>
      {loading && <p className="flex items-center gap-2 text-xs text-text-muted"><Loader2 size={13} className="animate-spin" /> Loading telemetry…</p>}
      {!loading && error && <p className="text-xs text-text-muted">{error}</p>}
      {!loading && !error && docs.length === 0 && (
        <p className="text-xs text-text-muted">This station has sent no telemetry for this range yet.</p>
      )}
      {!loading && !error && docs.length > 0 && (
        <>
          <StationPower docs={docs} />
          <h4 className="flex items-center gap-1 text-xs font-medium text-text-muted"><Activity size={12} /> Frame gaps by take</h4>
          <GapTakes takes={takes} />
          <Lifts takes={takes} />
        </>
      )}
    </div>
  );
}
