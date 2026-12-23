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
  up?: number; // upload rate, mean MB/s (recorders from late Dec 2026)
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

/** One part of the station that the boards measure on their own. */
export type PowerPart = {
  key: string;
  label: string;
  hint: string;
  recW: number | null;
  betweenW: number | null;
  shiftW: number | null;
  shiftWh: number;
};

export type PowerSummary = {
  /** Mean watts of the whole station while a take records, between takes, and over the shift. */
  recW: number | null;
  betweenW: number | null;
  shiftW: number | null;
  shiftWh: number;
  /** First take's start to last take's end, epoch seconds; the latest day's when several are shown. */
  from: number | null;
  to: number | null;
  shifts: number;
  parts: PowerPart[];
};

const boxW = (m: TelemetryMinute): number | null => m.w.VDD_IN ?? null;
const rail = (k: string) => (m: TelemetryMinute): number | null => m.w[k] ?? null;

const PARTS: { key: string; label: string; hint: string; w: (m: TelemetryMinute) => number | null }[] = [
  { key: "compute", label: "Camera box: processor and graphics", hint: "Reads the cameras, prepares the video, tracks the hands", w: rail("VDD_CPU_GPU_CV") },
  { key: "soc", label: "Camera box: memory and video chips", hint: "Memory, camera input and video encoder", w: rail("VDD_SOC") },
  {
    key: "rest",
    label: "Camera box: storage, network, other",
    hint: "What is left of the box's own total after the two parts above",
    w: (m) => {
      const all = boxW(m);
      return all === null || m.w.VDD_CPU_GPU_CV === undefined || m.w.VDD_SOC === undefined
        ? null
        : Math.max(0, all - m.w.VDD_CPU_GPU_CV - m.w.VDD_SOC);
    },
  },
  { key: "screen", label: "Screen computer: processor", hint: "Runs the station screen, sound and part of the video work", w: (m) => m.op ?? null },
];

const mean = (xs: (number | null)[]): number | null => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const energy = (ms: TelemetryMinute[], w: (m: TelemetryMinute) => number | null) =>
  ms.reduce((a, m) => a + ((w(m) || 0) * Math.min(1, (m.n || 60) / 60)) / 60, 0);

/**
 * Average power while recording and over the shift, and which part used it. A
 * shift is a day's first take to its last: a station left on overnight to
 * upload would otherwise pull the average down. The Jetson's own "ch4" channel
 * is left out: it is the sensor chip's sum of its other channels, not a load. Pure.
 */
export function powerSummary(docs: TelemetryDoc[]): PowerSummary {
  const shifts = docs
    .map((d) => {
      const rec = d.minutes.filter((m) => m.rec > 0);
      if (!rec.length) return [];
      const [a, b] = [rec[0].t, rec[rec.length - 1].t];
      return d.minutes.filter((m) => m.t >= a && m.t <= b);
    })
    .filter((x) => x.length);
  const shift = shifts.flat();
  const rec = shift.filter((m) => m.rec >= 30);
  const between = shift.filter((m) => m.rec === 0);
  const total = (m: TelemetryMinute) => {
    const b = boxW(m);
    return b === null || m.op === undefined ? null : b + m.op;
  };
  const latest = shifts[0];
  return {
    recW: mean(rec.map(total)),
    betweenW: mean(between.map(total)),
    shiftW: mean(shift.map(total)),
    shiftWh: energy(shift, (m) => (boxW(m) || 0) + (m.op || 0)),
    from: latest ? latest[0].t : null,
    to: latest ? latest[latest.length - 1].t + 60 : null,
    shifts: shifts.length,
    parts: PARTS.map(({ w, ...p }) => ({
      ...p,
      recW: mean(rec.map(w)),
      betweenW: mean(between.map(w)),
      shiftW: mean(shift.map(w)),
      shiftWh: energy(shift, w),
    })).filter((p) => p.shiftW !== null),
  };
}
