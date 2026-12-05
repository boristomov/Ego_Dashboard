/**
 * Station telemetry: one document per station per UTC day, written by the
 * recorder (app/telemetry.py in EgoRec) to _fleet/telemetry/<date>/<id>.json.gz
 * and served by the station-heartbeats Worker at GET /telemetry.
 */

export type TelemetryMinute = {
  t: number; // epoch seconds, start of the minute
  w: Record<string, number>; // Jetson INA3221 rails, mean W
  op?: number; // operator device's own W
  rec: number; // seconds of the minute spent recording
  n: number; // samples in the minute
  cpu?: number;
  temp?: number;
};

export type GapSummary = {
  frames: number;
  expectedFrames: number;
  missing: number;
  missingPct: number | null;
  gaps: { n: number; oneFrame: number; over40ms: number; over100ms: number; over500ms: number; maxMs: number; firstSecond: number };
  drops: { left: number; right: number; runs: number; longest: number };
  perMin: number[];
  sampledSeconds: number;
  gapSeconds: number;
  cpuAvgP95: number | null;
  cpuMaxP95: number | null;
  gpuP95: number | null;
  emcP95: number | null;
  tempMax: number | null;
  throttledSeconds: number;
  cpuMHzMin: number | null;
  diskWMBs: number | null;
  diskAwaitP95: number | null;
  dirtyMaxMB: number | null;
  uploadKBs: number | null;
  powerW: number | null;
  /** The operator device's side of the take (recorder 2026-12 and later). */
  peer?: PeerSummary;
};

export type PeerSummary = {
  sampledSeconds: number;
  aligned: boolean;
  cpuAvgP95: number | null;
  cpuMaxP95: number | null;
  gpuP95: number | null;
  tempMax: number | null;
  powerW: number | null;
  handHz: number | null;
  handMsP95: number | null;
  groups: Record<string, number | null>;
  clock?: { offsetMs: number; rttMs: number; spreadMs: number; readings: number };
};

type Col = (number | null)[];

/** One take's timeline (EgoRec gap_report.chart), from GET /telemetry/take. */
export type TakeChart = {
  v: number;
  station: string;
  take: string;
  at: string | null;
  durationSec: number | null;
  fps: number | null;
  summary: GapSummary | null;
  gaps: [number, number, number][]; // t s, ms, frames missing
  drops: [number, string, number][]; // t s, eye, frames
  zed: ({ x: number[]; rec: number[] } & Record<string, Col>) | null;
  lp: ({ x: number[] } & Record<string, Col>) | null;
  atGaps: {
    t: number;
    ms: number;
    zed: [string, number][] | null;
    zedThreads: [string, number][] | null;
    lp: [string, number][] | null;
    hand: { hz?: number; ms?: number; pace?: number; dg?: string; view?: string } | null;
  }[];
  clock: PeerSummary["clock"] | null;
};

export type TelemetryTake = {
  dir: string;
  at: string | null;
  durationSec: number | null;
  perf: GapSummary;
  corr: Record<string, [number, number, number, number]>; // sum gap, n gap, sum other, n other
  timeline?: string; // _fleet/takes/... key of its TakeChart
};

export type TelemetryDoc = {
  v: number;
  station: string;
  stationName: string;
  date: string;
  rails: string[];
  minutes: TelemetryMinute[];
  takes: TelemetryTake[];
  totals: {
    recorderWh: number;
    operatorWh: number;
    totalWh: number;
    recordedH: number;
    whPerRecordedH: number | null;
    measuredMin: number;
  };
  note?: string;
};

export type TelemetryResponse = {
  generatedAt: string;
  days: { date: string; stations: TelemetryDoc[] }[];
  warnings?: string[];
};

/** Human labels for the per-second features the gap report correlates. */
export const FEATURE_LABELS: Record<string, string> = {
  cpuAvg: "CPU, all cores (%)",
  cpuMax: "Busiest core (%)",
  iowait: "I/O wait (%)",
  gpu: "GPU (%)",
  emc: "Memory controller (%)",
  tempMax: "Hottest sensor (°C)",
  throttled: "Clock capped (share of s)",
  cpuMHzMin: "Slowest core clock (MHz)",
  diskWMBs: "Disk writes (MB/s)",
  diskQueue: "Disk I/O in flight",
  diskAwaitMs: "Disk write wait (ms)",
  diskBusy: "Disk busy (%)",
  dirtyMB: "Dirty + writeback (MB)",
  memAvailMB: "Memory free (MB)",
  psi_cpu: "CPU stall (ms/s)",
  psi_io: "I/O stall (ms/s)",
  psi_mem: "Memory stall (ms/s)",
  netTxKBs: "Network out (KB/s)",
  netRxKBs: "Network in (KB/s)",
  uploadKBs: "S3 upload (KB/s)",
  proc_x264: "x264 / GStreamer CPU (%)",
  proc_ssh: "ssh (remote encode) CPU (%)",
  powerW: "Jetson power (W)",
  lp_cpuAvg: "LattePanda CPU, all cores (%)",
  lp_cpuMax: "LattePanda busiest core (%)",
  lp_gpu: "LattePanda iGPU (%)",
  lp_tempMax: "LattePanda hottest sensor (°C)",
  lp_cpuMHzMin: "LattePanda slowest core clock (MHz)",
  lp_memAvailMB: "LattePanda memory free (MB)",
  lp_powerW: "LattePanda CPU package (W)",
  lp_handHz: "Hand tracking looks per second",
  lp_handMs: "Hand tracking time per look (ms)",
  lp_voiceOn: "Voice search listening (share of s)",
  lp_kiosk: "Kiosk browser CPU (%)",
  lp_ui: "UI server CPU (%)",
  lp_receiver: "Receiver CPU (%)",
  lp_audio: "Microphone service CPU (%)",
  lp_voice: "Voice search CPU (%)",
};

export type FeatureLift = { feature: string; label: string; gap: number; other: number; ratio: number; nGap: number };

/** Mean of each feature in seconds that held a gap vs seconds that did not, over all takes. */
export function featureLifts(takes: TelemetryTake[]): FeatureLift[] {
  const acc = new Map<string, [number, number, number, number]>();
  for (const t of takes) {
    for (const [k, v] of Object.entries(t.corr || {})) {
      const a = acc.get(k) || [0, 0, 0, 0];
      for (let i = 0; i < 4; i++) a[i] += v[i] || 0;
      acc.set(k, a);
    }
  }
  const out: FeatureLift[] = [];
  for (const [k, [sg, ng, so, no]] of acc) {
    if (ng < 3 || no < 3) continue;
    const gap = sg / ng;
    const other = so / no;
    const ratio = other === 0 ? (gap === 0 ? 1 : Infinity) : gap / other;
    out.push({ feature: k, label: FEATURE_LABELS[k] || k, gap, other, ratio, nGap: ng });
  }
  out.sort((a, b) => Math.abs(Math.log(b.ratio || 1e-9)) - Math.abs(Math.log(a.ratio || 1e-9)));
  return out;
}

/** Mean watts while recording and while not, from the per-minute rows. */
export function wattsByState(minutes: TelemetryMinute[]): { recW: number | null; idleW: number | null; opRecW: number | null; opIdleW: number | null } {
  const jet = (m: TelemetryMinute) => m.w.VDD_IN ?? (Object.values(m.w).length ? Math.max(...Object.values(m.w)) : undefined);
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const rec = minutes.filter((m) => m.rec >= 30);
  const idle = minutes.filter((m) => m.rec === 0);
  return {
    recW: avg(rec.map(jet).filter((x): x is number => x !== undefined)),
    idleW: avg(idle.map(jet).filter((x): x is number => x !== undefined)),
    opRecW: avg(rec.map((m) => m.op).filter((x): x is number => x !== undefined)),
    opIdleW: avg(idle.map((m) => m.op).filter((x): x is number => x !== undefined)),
  };
}
