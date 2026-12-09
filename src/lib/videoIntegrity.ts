// What a take's delivered video holds, from the recorder's frames.csv
// (EgoRec backend/app/video_integrity.py). The MP4s are encoded at a constant
// rate, so their own timing always reads a perfect 60/60 fps: a missing second
// is a jump cut. frames.csv records every frame the camera delivered and
// whether each eye's file got it, so it is the one honest measure of what
// ships to the client.
//
// Missing frames are split by cause:
//   capture - the camera delivered no frame for that slot
//   writer  - the camera delivered it, the eye's file does not have it
// and capture + writer always equals missing.

export type Tone = "ok" | "warn" | "bad" | "muted";

export interface IntegrityBucket {
  label: string;
  maxMs: number | null;
  gaps: number;
  frames: number;
  capture?: number;
  writer?: number;
}

export interface IntegrityGap {
  /** Seconds into the take. */
  t: number;
  /** Time between the two frames either side of the gap. */
  ms: number;
  missing: number;
  capture: number;
  writer: number;
}

export interface IntegrityEye {
  writtenFrames: number;
  expectedFrames: number;
  missingFrames: number;
  missingPct: number;
  missingCapture: number;
  missingWriter: number;
  gapCount: number;
  maxGapMs: number | null;
  histogram: IntegrityBucket[];
  topGaps: IntegrityGap[];
}

export interface VideoIntegrity {
  v?: number;
  fps: number;
  spanSec: number;
  expectedFrames: number;
  /** The worse eye. */
  missingFrames: number;
  missingPct: number;
  maxGapMs: number;
  eyes: { left: IntegrityEye | null; right: IntegrityEye | null };
}

/** The worse eye (most frames missing, then longest gap). */
export function worseEye(v: VideoIntegrity): { eye: "left" | "right"; e: IntegrityEye } | null {
  const { left, right } = v.eyes;
  if (!left && !right) return null;
  if (!right) return { eye: "left", e: left! };
  if (!left) return { eye: "right", e: right };
  const l = [left.missingFrames, left.maxGapMs ?? 0];
  const r = [right.missingFrames, right.maxGapMs ?? 0];
  return l[0] > r[0] || (l[0] === r[0] && l[1] >= r[1]) ? { eye: "left", e: left } : { eye: "right", e: right };
}

// One missing frame at 60 fps is a 33 ms gap; two is 50 ms. Anything past
// that is a visible jump in the delivered video. QA's dropped-frame limit is
// 0.5 % per eye.
export function gapMsTone(ms: number | null | undefined, fps = 60): Tone {
  if (ms == null) return "muted";
  const period = 1000 / (fps || 60);
  if (ms <= period * 1.5) return "ok";
  if (ms <= 50) return "warn";
  return "bad";
}

export function missingTone(v: VideoIntegrity): Tone {
  if (v.missingFrames === 0) return "ok";
  return v.missingPct < 0.5 ? "warn" : "bad";
}

export function integrityTone(v: VideoIntegrity | null | undefined): Tone {
  if (!v) return "muted";
  const t = [missingTone(v), gapMsTone(v.maxGapMs, v.fps)];
  return t.includes("bad") ? "bad" : t.includes("warn") ? "warn" : "ok";
}

export function fmtGap(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

export function fmtPct(p: number | null | undefined): string {
  if (p == null) return "—";
  if (p === 0) return "0%";
  return p < 0.01 ? "<0.01%" : `${p < 1 ? p.toFixed(2) : p.toFixed(1)}%`;
}

/** "capture", "writer" or "mix" for a set of missing frames. */
export function cause(capture: number, writer: number): "capture" | "writer" | "mix" | "none" {
  if (capture + writer === 0) return "none";
  if (writer === 0) return "capture";
  if (capture === 0) return "writer";
  return "mix";
}

export const CAUSE_LABEL = {
  capture: "Never captured",
  writer: "Not written to disk",
  mix: "Mixed",
  none: "—",
} as const;

/** Plain-language summary of what the delivered video is missing, or null when nothing is. */
export function integrityIssue(v: VideoIntegrity | null | undefined): string | null {
  if (!v || (v.missingFrames === 0 && gapMsTone(v.maxGapMs, v.fps) === "ok")) return null;
  const w = worseEye(v);
  const why = w ? cause(w.e.missingCapture, w.e.missingWriter) : "none";
  const src =
    why === "capture" ? "never captured" : why === "writer" ? "not written to disk" : why === "mix" && w
      ? `${w.e.missingCapture} never captured, ${w.e.missingWriter} not written` : "";
  return `Video missing ${v.missingFrames.toLocaleString()} frames (${fmtPct(v.missingPct)}), largest gap ${fmtGap(v.maxGapMs)}${src ? ` — ${src}` : ""}`;
}
