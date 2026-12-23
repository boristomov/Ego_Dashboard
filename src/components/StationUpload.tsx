/**
 * A station's upload at a glance: how fast, which take, how much is left, and
 * the rate over the last three hours. The figures change with every heartbeat.
 */
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, CloudOff, CloudUpload } from "lucide-react";
import type { StationHeartbeat } from "../lib/stations";
import type { TelemetryDoc } from "../lib/telemetry";
import {
  addRate,
  currentRate,
  currentTake,
  leftToSend,
  rateBars,
  telemetryRates,
  uploadState,
  type RatePoint,
  type UploadState,
} from "../lib/uploadRate";

const STORE = "egodash-upload-rates";

/** Rates seen while this page is open, kept in the browser for a day so a reload keeps the graph. */
export function useUploadRates(stations: StationHeartbeat[]): Record<string, RatePoint[]> {
  const [seen, setSeen] = useState<Record<string, RatePoint[]>>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORE) || "{}") || {};
    } catch {
      return {};
    }
  });
  useEffect(() => {
    setSeen((prev) => {
      let next = prev;
      for (const s of stations) {
        const before = prev[s.stationId] || [];
        const after = addRate(before, s);
        if (after !== before) next = { ...next, [s.stationId]: after };
      }
      if (next !== prev) {
        try {
          localStorage.setItem(STORE, JSON.stringify(next));
        } catch {
          // Private windows: the graph then starts again with the page.
        }
      }
      return next;
    });
  }, [stations]);
  return seen;
}

const HEAD: Record<UploadState, { label: string; tone: string }> = {
  off: { label: "Upload off", tone: "text-text-dim" },
  sending: { label: "Uploading", tone: "text-cyan-300" },
  recording: { label: "Uploading slowly while recording", tone: "text-cyan-300" },
  stalled: { label: "Upload is barely moving", tone: "text-amber-300" },
  paused: { label: "Upload paused", tone: "text-amber-300" },
  waiting: { label: "Waiting to upload", tone: "text-text-muted" },
  failed: { label: "Some uploads failed", tone: "text-amber-300" },
  done: { label: "Everything is uploaded", tone: "text-emerald-300" },
};

const clock = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function RateGraph({ points, nowS }: { points: RatePoint[]; nowS: number }) {
  const bars = rateBars(points, nowS, 60);
  const known = bars.filter((b) => b.v !== null);
  if (known.length < 2) return null;
  const highest = Math.max(...known.map((b) => b.v!));
  const top = Math.max(10, highest); // a slow line stays visibly low
  return (
    <div className="mt-1">
      <svg viewBox="0 0 240 34" preserveAspectRatio="none" className="h-9 w-full" role="img"
        aria-label={`Upload rate over the last 3 hours, highest ${Math.round(highest)} Mbit/s`}>
        <line x1="0" x2="240" y1="33.5" y2="33.5" stroke="currentColor" className="text-border" />
        {bars.map((b, i) =>
          b.v === null ? null : (
            <rect key={i} x={i * 4 + 0.5} width={3} y={33 - Math.max(1, (b.v / top) * 31)} height={Math.max(1, (b.v / top) * 31)}
              rx={0.8} className={i === bars.length - 1 ? "fill-cyan-300" : "fill-cyan-500/60"}>
              <title>{`${clock(b.t)}: ${b.v.toFixed(0)} Mbit/s`}</title>
            </rect>
          ),
        )}
      </svg>
      <div className="flex justify-between text-[11px] text-text-dim">
        <span>{clock(bars[0].t)}</span>
        <span>highest {Math.round(highest)} Mbit/s</span>
        <span>now</span>
      </div>
    </div>
  );
}

export function UploadStrip({
  station,
  referenceMs,
  offline,
  seen,
  docs,
}: {
  station: StationHeartbeat;
  referenceMs: number;
  offline: boolean;
  seen: RatePoint[];
  docs: TelemetryDoc[];
}) {
  const state = uploadState(station, referenceMs);
  const head = HEAD[state];
  const moving = !offline && (state === "sending" || state === "recording");
  const rate = ["sending", "recording", "stalled"].includes(state) ? currentRate(station) : null;
  const take = currentTake(station);
  const left = leftToSend(station);
  const failed = station.upload?.failed || 0;
  // The station's own record covers the whole day; what this page saw fills in the rest.
  const own = telemetryRates(docs);
  const points = own.length ? [...own, ...seen.filter(([t]) => t > own[own.length - 1][0])] : seen;
  const Icon = state === "off" ? CloudOff : state === "done" ? CheckCircle2 : state === "stalled" || state === "failed" ? AlertTriangle : CloudUpload;

  return (
    <div className={`rounded-lg border border-border bg-input/40 px-3 py-2 ${offline ? "opacity-60" : ""}`}>
      <div className="flex items-center justify-between gap-2">
        <span className={`flex min-w-0 items-center gap-1.5 text-sm font-semibold ${head.tone}`}>
          <Icon size={15} className={`flex-shrink-0 ${moving ? "animate-pulse" : ""}`} />
          <span className="truncate">
            {head.label}
            {offline ? " (last report)" : ""}
          </span>
        </span>
        {rate !== null && (
          <span className="flex-shrink-0 tabular-nums text-text"
            title={`Average over the last ${Math.max(1, Math.round((station.upload?.averageWindowSec || 60) / 60))} min`}>
            <span className="text-lg font-semibold">{rate < 10 ? rate.toFixed(1) : Math.round(rate)}</span>
            <span className="ml-1 text-xs text-text-muted">Mbit/s</span>
          </span>
        )}
      </div>
      {state === "paused" && station.upload?.reason && <p className="text-xs text-amber-300">{station.upload.reason}</p>}
      {take && (
        <p className="mt-0.5 min-w-0 text-sm">
          <span className="block truncate text-text" title={take.task}>{take.task}</span>
          <span className="block truncate text-xs text-text-muted">{take.detail}</span>
        </p>
      )}
      {left && <p className="mt-1 text-xs text-text-muted">Left to upload: <span className="text-text">{left}</span></p>}
      {failed > 0 && <p className="mt-1 text-xs text-amber-300">{failed} upload{failed === 1 ? "" : "s"} failed</p>}
      {state !== "off" && <RateGraph points={points} nowS={Math.floor(referenceMs / 1000)} />}
    </div>
  );
}
