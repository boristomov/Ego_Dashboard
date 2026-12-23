/**
 * A station's power: average while recording and over the shift, and which part
 * used it. From each station's daily telemetry document (see lib/telemetry.ts);
 * the page fetches it once for every station (useStationTelemetry).
 */
import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight, Loader2, Zap } from "lucide-react";
import { api } from "../lib/api";
import { formatDuration } from "../lib/stations";
import { powerSummary, type PowerPart, type TelemetryDoc, type TelemetryResponse } from "../lib/telemetry";

const REFRESH_MS = 5 * 60 * 1000; // stations send a new document about this often
const COLOURS = ["#22d3ee", "#60a5fa", "#94a3b8", "#a78bfa"];

const watts = (n: number | null) => (n === null ? "—" : `${n.toFixed(1)} W`);
const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Telemetry for every station, newest day first per station. */
export function useStationTelemetry() {
  const [days, setDays] = useState(1);
  const [data, setData] = useState<TelemetryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      api
        .telemetry(days)
        .then((d) => {
          if (!alive) return;
          if (d) setData(d);
          setError(d ? null : "Power records are not available right now.");
        })
        .catch((e) => alive && setError(String(e)))
        .finally(() => alive && setLoading(false));
    setLoading(true);
    void load();
    const timer = setInterval(load, REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [days]);

  const byStation = useMemo(() => {
    const m = new Map<string, TelemetryDoc[]>();
    for (const day of data?.days || []) {
      for (const doc of day.stations) m.set(doc.station, [...(m.get(doc.station) || []), doc]);
    }
    for (const list of m.values()) list.sort((a, b) => b.date.localeCompare(a.date));
    return m;
  }, [data]);

  return { days, setDays, loading, error, byStation };
}

export type StationTelemetryState = ReturnType<typeof useStationTelemetry>;

function Figure({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-border bg-bg/40 px-3 py-2">
      <div className="text-xs text-text-muted">{label}</div>
      <div className="text-2xl font-semibold tabular-nums text-text">{value}</div>
      <div className="text-xs text-text-dim">{sub}</div>
    </div>
  );
}

function Breakdown({ parts, totalWh }: { parts: PowerPart[]; totalWh: number }) {
  const share = (p: PowerPart) => (totalWh > 0 ? (p.shiftWh / totalWh) * 100 : 0);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex h-3 overflow-hidden rounded-full bg-input">
        {parts.map((p, i) => (
          <span key={p.key} style={{ width: `${share(p)}%`, background: COLOURS[i % COLOURS.length] }} title={`${p.label}: ${share(p).toFixed(0)}%`} />
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm tabular-nums">
          <thead className="text-left text-xs text-text-dim">
            <tr>
              <th className="py-1 pr-3 font-normal">Used by</th>
              <th className="py-1 pr-3 text-right font-normal">Recording</th>
              <th className="py-1 pr-3 text-right font-normal">Between takes</th>
              <th className="hidden py-1 pr-3 text-right font-normal sm:table-cell">Shift energy</th>
              <th className="py-1 text-right font-normal">Share</th>
            </tr>
          </thead>
          <tbody>
            {parts.map((p, i) => (
              <tr key={p.key} className="border-t border-border/60">
                <td className="py-1.5 pr-3">
                  <span className="flex items-center gap-2 text-text">
                    <span className="h-2.5 w-2.5 flex-shrink-0 rounded-sm" style={{ background: COLOURS[i % COLOURS.length] }} />
                    {p.label}
                  </span>
                  <span className="hidden pl-[1.125rem] text-xs text-text-dim sm:block">{p.hint}</span>
                </td>
                <td className="py-1.5 pr-3 text-right">{watts(p.recW)}</td>
                <td className="py-1.5 pr-3 text-right">{watts(p.betweenW)}</td>
                <td className="hidden py-1.5 pr-3 text-right sm:table-cell">{p.shiftWh.toFixed(0)} Wh</td>
                <td className="py-1.5 text-right">{share(p).toFixed(0)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Two averages; opening it shows which part of the station used the power. */
export function StationPowerPanel({
  stationId,
  telemetry,
  nowW,
}: {
  stationId: string;
  telemetry: StationTelemetryState;
  /** The heartbeat's own total, for stations that keep no record of it. */
  nowW?: number | null;
}) {
  const { days, setDays, loading, error, byStation } = telemetry;
  const [open, setOpen] = useState(false);
  const docs = useMemo(() => byStation.get(stationId) || [], [byStation, stationId]);
  const sum = useMemo(() => powerSummary(docs), [docs]);
  const none = !loading && sum.shifts === 0;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-text">
          <Zap size={14} className="text-accent-cyan" /> Power
        </h3>
        <div className="flex gap-1">
          {[1, 7].map((d) => (
            <button key={d} type="button" onClick={() => setDays(d)} aria-pressed={days === d}
              className={`rounded-md border px-2 py-1 text-xs ${days === d ? "border-accent/60 bg-accent/15 text-text" : "border-border text-text-muted hover:text-text"}`}>
              {d === 1 ? "Today" : "7 days"}
            </button>
          ))}
        </div>
      </div>
      {loading && <p className="flex items-center gap-2 text-xs text-text-muted"><Loader2 size={13} className="animate-spin" /> Loading…</p>}
      {none && (
        <p className="text-sm text-text-muted">
          {error
            ? error
            : docs.length
              ? `No takes ${days === 1 ? "today" : "in the last 7 days"}, so there is no shift to average.`
              : "This station's recorder does not keep a power record yet, so there are no averages."}
          {typeof nowW === "number" ? ` It draws ${nowW.toFixed(1)} W now.` : ""}
        </p>
      )}
      {!loading && sum.shifts > 0 && (
        <>
          <div className="grid gap-2 sm:grid-cols-2">
            <Figure label="Average while recording" value={watts(sum.recW)} sub={`${watts(sum.betweenW)} between takes`} />
            <Figure
              label={sum.shifts > 1 ? `Average over a shift (${sum.shifts} shifts)` : "Average over the shift"}
              value={watts(sum.shiftW)}
              sub={
                sum.shifts > 1
                  ? `${(sum.shiftWh / sum.shifts).toFixed(0)} Wh per shift`
                  : `${sum.shiftWh.toFixed(0)} Wh, first to last take: ${clock(sum.from!)}–${clock(sum.to!)} (${formatDuration(sum.to! - sum.from!)})`
              }
            />
          </div>
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
            className="flex items-center gap-1 self-start text-sm text-accent-cyan hover:underline">
            {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />} What used the power
          </button>
          {open && (
            <>
              <Breakdown parts={sum.parts} totalWh={sum.shiftWh} />
              <p className="text-xs text-text-dim">
                Not measured, so not counted: the cameras, screens, glasses and power supply losses. The real draw is higher.
              </p>
            </>
          )}
        </>
      )}
    </div>
  );
}
