// Client for the Monitoring Worker (infra/monitoring).
//
// Previews come from the bucket, never from a station: each take's recorder
// cuts a 15 s clip after the take is uploaded and indexes it under _monitor/.
// The Worker lists that index and hands back short-lived signed clip URLs.
// It accepts the registry sign-in, so there is no second password.
//
// Like registryApi, this is inert with no endpoint configured.

import { withView } from "./viewAs";
import { RegistryApiError, registryToken, signOut } from "./registryApi";
import { gapMsTone, integrityIssue, integrityTone, type VideoIntegrity } from "./videoIntegrity";

type ViteEnv = { env?: { VITE_MONITOR_ENDPOINT?: string } };
const ENV = (import.meta as unknown as ViteEnv).env ?? {};
const ENDPOINT = (ENV.VITE_MONITOR_ENDPOINT || "").replace(/\/+$/, "");

export const MONITOR_CONFIGURED = !!ENDPOINT;

export type ExposureVerdict = "good" | "usable" | "too_dark" | "too_bright" | string;

export interface MonitorQuality {
  status: string;
  durationSec: number;
  frameCount: number;
  fpsNominal: number | null;
  fpsMeasured: number | null;
  /** Frames captured / frames the take's length should hold at the nominal rate. */
  frameYield: number | null;
  /** Frames that reached each eye's video (recorder from 9 Dec 2026). */
  framesWritten?: { left?: number; right?: number } | null;
  /** The worst eye's written frames / nominal frames: what QA and the client get. */
  videoYield?: number | null;
  /**
   * What each eye's delivered video holds, from frames.csv (recorder from 9 Dec 2026,
   * backfilled for earlier takes): missing frames, gaps, never captured vs not written.
   */
  integrity?: VideoIntegrity | null;
  /** Frames in the worse eye's video / the take's span. */
  fpsInVideo?: number | null;
  grabFailures: number;
  gapViolations: number;
  maxFrameGapMs: number | null;
  exposure: { label?: string; verdict: ExposureVerdict; note?: string }[];
  /** Absent on takes recorded before the operator device judged its audio. */
  audio?: AudioVerdict | null;
}

/**
 * The operator device's judgement of a take's whole audio (ThothAI_FRONTEND
 * station/audio_quality.py). Only faults that make the narration unusable
 * are concerns; ok means voice was heard clearly and without cuts.
 */
export interface AudioVerdict {
  ok: boolean;
  summary: string;
  concerns: { code: string; message: string }[];
}

// No usable narration at all, against a take whose narration is damaged.
const AUDIO_LOST = new Set(["silent", "static", "no_voice", "not_recorded"]);

export function audioTone(v: AudioVerdict | null | undefined): Tone {
  if (!v) return "muted";
  if (v.ok) return "ok";
  return v.concerns.some((c) => AUDIO_LOST.has(c.code)) ? "bad" : "warn";
}

export function audioLabel(v: AudioVerdict | null | undefined): string {
  if (!v) return "—";
  if (v.ok) return "OK";
  const c = v.concerns[0]?.code;
  return (
    { silent: "silent", static: "static", no_voice: "no voice", not_recorded: "none", dropout: "cut out",
      unplugged: "unplugged", muffled: "muffled", clipping: "distorted" } as Record<string, string>
  )[c] || "check";
}

/**
 * The clip's audio snippet: on the clip's own timeline, frame for frame, so
 * playing it from the video's currentTime is in sync. Or why there is none.
 */
export interface MonitorAudio {
  clip?: string;
  sampleRate?: number;
  durationSec?: number;
  /** Raised to make the snippet audible; the take's own level is peakDbfs. */
  gainDb?: number;
  peakDbfs?: number | null;
  /** Runs of frames between frame gaps; each gap is a jump in the audio too. */
  segments?: number;
  longestJumpMs?: number;
  /** Share of the clip the take's audio covers. */
  covered?: number;
  off?: boolean;
  error?: string | null;
}

export interface MonitorClip {
  indexKey: string;
  clipUrl: string;
  audioUrl?: string;
  audioKey?: string | null;
  audio?: MonitorAudio;
  recordedAt: string;
  publishedAt?: string;
  station: string | null;
  recorder: string;
  session: string;
  task: string;
  taskId: string | null;
  /** Takes recorded since the projects upgrade (R<station>-<UTC start>). */
  takeId?: string | null;
  project?: string | null;
  operator: string;
  operatorId: string | null;
  site: string;
  prefix: string;
  clipKey: string;
  clip: {
    startSec?: number;
    durationSec?: number;
    fps?: number;
    width?: number;
    height?: number;
    bytes?: number;
  };
  quality: MonitorQuality;
}

export interface MonitorWindow {
  generatedAt: string;
  windowMinutes: number;
  totalInWindow: number;
  clips: MonitorClip[];
  clipUrlTtlSec: number;
  warnings?: string[];
}

export async function fetchMonitorClips(minutes: number, limit = 24): Promise<MonitorWindow> {
  if (!ENDPOINT) throw new RegistryApiError(0, "No monitoring endpoint configured");
  const t = registryToken();
  if (!t) throw new RegistryApiError(401, "Not signed in");
  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}/clips?minutes=${minutes}&limit=${limit}`, {
      headers: withView({ Authorization: `Bearer ${t}` }),
    });
  } catch (e) {
    throw new RegistryApiError(0, e instanceof Error ? e.message : "Monitoring endpoint unreachable");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* status-based message below */
  }
  if (!res.ok) {
    if (res.status === 401) signOut();
    throw new RegistryApiError(res.status, (body as { error?: string })?.error || `HTTP ${res.status}`);
  }
  return body as MonitorWindow;
}

// ---------------- Judging the numbers ----------------
//
// The overlay colours each figure so a manager scanning a wall of clips sees
// the bad one without reading. The thresholds match how the recorder itself
// grades a take: at 30 fps, losing more than ~5 % of frames is visible in the
// data, and any single gap past 200 ms is a stutter an annotator will notice.

export type Tone = "ok" | "warn" | "bad" | "muted";

/**
 * Frames per second the take actually recorded. From the frame yield when there is one:
 * fpsMeasured is the recorder's last instantaneous reading, which on stereo-MP4 rigs
 * (frames arrive in bursts) read 0.6-32 fps on takes that kept 99.7% of 60 fps.
 */
export function takeFps(q: MonitorQuality): number | null {
  if (q.fpsInVideo != null) return q.fpsInVideo;
  if (q.fpsNominal && q.frameYield != null) return q.fpsNominal * q.frameYield;
  return q.fpsMeasured || null;
}

export function fpsTone(q: MonitorQuality): Tone {
  const fps = takeFps(q);
  if (!fps || !q.fpsNominal) return "muted";
  const r = fps / q.fpsNominal;
  return r >= 0.95 ? "ok" : r >= 0.85 ? "warn" : "bad";
}

/**
 * Share of the take's frames that are in the delivered video, worst eye. A frame the
 * camera delivered but the writer never saved (the disk stalled) is lost all the same,
 * so this is the number that matters; takes from older recorders only report frames
 * captured, which is used instead and labelled as such.
 */
export function framesInVideo(q: MonitorQuality): { share: number | null; source: "video" | "captured"; left: number | null; right: number | null } {
  const iv = q.integrity?.eyes;
  if (iv && (iv.left || iv.right)) {
    const per = (e: typeof iv.left) => (e && e.expectedFrames ? e.writtenFrames / e.expectedFrames : null);
    const left = per(iv.left), right = per(iv.right);
    return { share: left != null && right != null ? Math.min(left, right) : left ?? right, source: "video", left, right };
  }
  const nominal = q.fpsNominal && q.durationSec ? q.fpsNominal * q.durationSec : 0;
  const w = q.framesWritten || {};
  const per = (n: number | undefined) => (nominal > 0 && typeof n === "number" ? n / nominal : null);
  const left = per(w.left), right = per(w.right);
  const worst = left != null && right != null ? Math.min(left, right) : left ?? right;
  const share = q.videoYield ?? worst;
  if (share != null) return { share, source: "video", left, right };
  // Older recorders: the worst eye's loss is in the status ("DEGRADED – 924 frames lost").
  const lost = /(\d+)\s+frames?\s+lost/i.exec(q.status || "");
  if (lost && nominal > 0 && q.frameCount) {
    return { share: Math.max(0, q.frameCount - Number(lost[1])) / nominal, source: "video", left: null, right: null };
  }
  return { share: q.frameYield, source: "captured", left: null, right: null };
}

/** Green within QA's 0.5% dropped-frame limit, amber to 2%, red beyond. */
export function yieldTone(q: MonitorQuality): Tone {
  const { share } = framesInVideo(q);
  if (share == null) return "muted";
  return share >= 0.995 ? "ok" : share >= 0.98 ? "warn" : "bad";
}

export function gapTone(q: MonitorQuality): Tone {
  if (q.integrity) return gapMsTone(q.integrity.maxGapMs, q.integrity.fps);
  if ((q.maxFrameGapMs ?? 0) > 500 || q.gapViolations > 10) return "bad";
  if ((q.maxFrameGapMs ?? 0) > 200 || q.gapViolations > 0) return "warn";
  return "ok";
}

export function grabTone(q: MonitorQuality): Tone {
  return q.grabFailures > 5 ? "bad" : q.grabFailures > 0 ? "warn" : "ok";
}

export function exposureTone(v: ExposureVerdict): Tone {
  return v === "good" ? "ok" : v === "usable" ? "warn" : v === "too_dark" || v === "too_bright" ? "bad" : "muted";
}

export function statusTone(status: string): Tone {
  const s = status.toUpperCase();
  if (s === "OK") return "ok";
  if (s.startsWith("DEGRADED") || s.startsWith("WARN")) return "warn";
  if (s.startsWith("FAIL") || s.startsWith("BAD")) return "bad";
  return "muted";
}

/** The worst tone across everything on the overlay. */
export function clipTone(q: MonitorQuality): Tone {
  const tones = [
    integrityTone(q.integrity),
    statusTone(q.status),
    fpsTone(q),
    yieldTone(q),
    gapTone(q),
    grabTone(q),
    ...q.exposure.map((e) => exposureTone(e.verdict)),
    audioTone(q.audio),
  ];
  return tones.includes("bad") ? "bad" : tones.includes("warn") ? "warn" : "ok";
}

/** Plain-language reasons a clip is flagged, worst first. */
export function clipIssues(q: MonitorQuality): string[] {
  const out: string[] = [];
  // What ships first: the delivered video, when the take has the frames.csv measurement.
  const video = integrityIssue(q.integrity);
  if (video) out.push(video);
  if (statusTone(q.status) !== "ok" && statusTone(q.status) !== "muted") out.push(q.status);
  if (!q.integrity && (fpsTone(q) === "bad" || fpsTone(q) === "warn")) out.push(`Frame rate ${takeFps(q)?.toFixed(1)} of ${q.fpsNominal}`);
  if (!q.integrity && gapTone(q) !== "ok") out.push(`${q.gapViolations} frame gaps, longest ${Math.round(q.maxFrameGapMs ?? 0)} ms`);
  if (q.grabFailures > 0) out.push(`${q.grabFailures} camera read failures`);
  for (const e of q.exposure) {
    if (exposureTone(e.verdict) === "bad") out.push(`${e.label || "Scene"} ${e.verdict.replace("_", " ")}`);
  }
  if (q.audio && !q.audio.ok) out.push(`Audio: ${q.audio.summary}`);
  return out;
}

/**
 * A clip's bytes through the Worker, as an object URL a canvas may read. The
 * presigned clipUrl plays in a <video>, but with no CORS on the bucket its
 * frames cannot be drawn into a canvas the page can export.
 */
export async function fetchClipBlobUrl(clipKey: string): Promise<string> {
  if (!ENDPOINT) throw new RegistryApiError(0, "No monitoring endpoint configured");
  const t = registryToken();
  if (!t) throw new RegistryApiError(401, "Not signed in");
  const res = await fetch(`${ENDPOINT}/clipbytes?key=${encodeURIComponent(clipKey)}`, {
    headers: withView({ Authorization: `Bearer ${t}` }),
  });
  if (!res.ok) {
    if (res.status === 401) signOut();
    let msg = `HTTP ${res.status}`;
    try {
      msg = ((await res.json()) as { error?: string }).error || msg;
    } catch {
      /* keep the status */
    }
    throw new RegistryApiError(res.status, msg);
  }
  return URL.createObjectURL(await res.blob());
}

// ---------------- Guardrail stops ----------------
//
// Takes the recorder's hands-left guardrail stopped (EgoRec app/hand_guardrail.py):
// a take ends only on proof a hand went >= 50% out of the frame and stayed gone,
// and the recorder files what decided it under _monitor/guardrail/. A Dev or Lead
// looks at the three frames and says whether the stop was fair.

export interface GuardrailSighting {
  seq: number;
  t: number;
  box: [number, number, number, number];
  out: number;
  presence: number | null;
  handedness: number | null;
}

export interface GuardrailStop {
  key: string;
  framesKey: string;
  at: number;
  takeId?: string | null;
  rawPrefix?: string | null;
  station?: string | null;
  task?: string;
  session?: string;
  operator?: string | null;
  operatorId?: string | null;
  project?: string | null;
  reason: string;
  side: string;
  out: number;
  travel: number;
  goneS: number;
  takeS: number;
  hand?: string | null;
  track: GuardrailSighting[];
  frameNames?: string[];
}

async function monitorGet<T>(path: string): Promise<T> {
  if (!ENDPOINT) throw new RegistryApiError(0, "No monitoring endpoint configured");
  const t = registryToken();
  if (!t) throw new RegistryApiError(401, "Not signed in");
  let res: Response;
  try {
    res = await fetch(`${ENDPOINT}${path}`, { headers: withView({ Authorization: `Bearer ${t}` }) });
  } catch (e) {
    throw new RegistryApiError(0, e instanceof Error ? e.message : "Monitoring endpoint unreachable");
  }
  const text = await res.text();
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    /* status-based message below */
  }
  if (!res.ok) {
    if (res.status === 401) signOut();
    throw new RegistryApiError(res.status, (body as { error?: string })?.error || `HTTP ${res.status}`);
  }
  return body as T;
}

export function fetchGuardrailStops(days = 7): Promise<{ stops: GuardrailStop[]; warnings?: string[] }> {
  return monitorGet(`/guardrail?days=${days}`);
}

/** One stop's three frames as data URLs (crossing, halfOut, trigger). */
export async function fetchGuardrailFrames(framesKey: string): Promise<Record<string, string>> {
  const doc = await monitorGet<{ frames?: Record<string, string> }>(`/guardrail/frames?key=${encodeURIComponent(framesKey)}`);
  const out: Record<string, string> = {};
  for (const [name, b64] of Object.entries(doc.frames || {})) out[name] = `data:image/jpeg;base64,${b64}`;
  return out;
}
