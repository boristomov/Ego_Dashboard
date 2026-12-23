/**
 * A station's upload in plain figures: what is being sent, how fast, how much
 * is left, and the rate over the last hours. Rates are Mbit/s, the unit of the
 * internet speed shown beside them; heartbeats and telemetry carry MB/s.
 */
import type { TelemetryDoc } from "./telemetry";
import { formatBytes, formatDuration, isRecording, notInBucket, type StationHeartbeat } from "./stations";

/** [epoch seconds, Mbit/s] */
export type RatePoint = [number, number];

export const RATE_WINDOW_S = 3 * 3600;
const KEEP_POINTS = 24 * 60;

const mbit = (MBps: number) => MBps * 8;

/** Mbit/s now: the station's own average, or its last sample until it has one. Null when unknown. */
export function currentRate(s: StationHeartbeat): number | null {
  const v = s.upload?.averageMbps ?? s.upload?.throughputMbps;
  return typeof v === "number" && Number.isFinite(v) ? mbit(v) : null;
}

/** Adds this heartbeat's rate to a station's history, once per heartbeat. Pure. */
export function addRate(list: RatePoint[], s: StationHeartbeat): RatePoint[] {
  const at = Math.floor(Date.parse(s.reportedAt) / 1000);
  const v = s.upload?.throughputMbps;
  if (!Number.isFinite(at) || typeof v !== "number" || !Number.isFinite(v)) return list;
  if (list.length && list[list.length - 1][0] >= at) return list;
  return [...list, [at, Math.round(mbit(v) * 10) / 10] as RatePoint].slice(-KEEP_POINTS);
}

/** Every minute the station itself recorded (recorders that send `up`), in Mbit/s. */
export function telemetryRates(docs: TelemetryDoc[]): RatePoint[] {
  return docs
    .flatMap((d) => d.minutes)
    .filter((m) => typeof m.up === "number")
    .map((m) => [m.t + 30, mbit(m.up!)] as RatePoint)
    .sort((a, b) => a[0] - b[0]);
}

/** The last hours in equal steps, each the mean of its points; null where nothing was measured. Pure. */
export function rateBars(points: RatePoint[], nowS: number, bars: number, windowS = RATE_WINDOW_S): { t: number; v: number | null }[] {
  const step = windowS / bars;
  const from = nowS - windowS;
  const sum = Array.from({ length: bars }, () => [0, 0]);
  for (const [t, v] of points) {
    const i = Math.floor((t - from) / step);
    if (i < 0 || i >= bars) continue;
    sum[i][0] += v;
    sum[i][1] += 1;
  }
  return sum.map(([total, n], i) => ({ t: from + i * step, v: n ? total / n : null }));
}

export type UploadState = "off" | "sending" | "recording" | "stalled" | "paused" | "waiting" | "failed" | "done";

/** What the upload is doing, for the headline. */
export function uploadState(s: StationHeartbeat, referenceMs: number): UploadState {
  const u = s.upload;
  if (!u || u.configured === false) return "off";
  if (!u.active && !(u.backlog || 0)) return u.failed ? "failed" : "done";
  if (u.paused) return "paused";
  if (!u.active) return "waiting";
  if (isRecording(s, referenceMs)) return "recording";
  const r = currentRate(s);
  return r !== null && r < 0.5 && (u.averageWindowSec || 0) >= 120 ? "stalled" : "sending";
}

/** The take being sent: its task, when it was recorded, length and size. */
export function currentTake(s: StationHeartbeat): { task: string; detail: string } | null {
  const id = s.upload?.active ? s.upload.sessionId : null;
  if (!id) return null;
  const take = s.library?.recentTakes?.find((t) => t.episodeId === id);
  const m = /^(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)$/.exec(id);
  const at = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6])) : null;
  const when = at
    ? `recorded ${at.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}`
    : id;
  return {
    task: take?.taskName || "Earlier take",
    detail: [when, take?.durationSec ? formatDuration(take.durationSec) : "", take?.bytes ? formatBytes(take.bytes) : ""].filter(Boolean).join(" · "),
  };
}

/** "148.5 GB in 41 takes · about 9h 21m" */
export function leftToSend(s: StationHeartbeat): string {
  const nb = notInBucket(s);
  if (!nb.queuedTakes) return "";
  const size = nb.exact && nb.queuedBytes ? `${formatBytes(nb.queuedBytes)} in ` : "";
  return `${size}${nb.queuedTakes} take${nb.queuedTakes === 1 ? "" : "s"}${nb.etaSec ? ` · about ${formatDuration(nb.etaSec)}` : ""}`;
}
