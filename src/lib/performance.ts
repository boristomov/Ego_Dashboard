/**
 * Performance figures from the per-take ledger (GET /stats on ego-projects).
 *
 * Everything here is pure: a list of take facts (and shift events, once the
 * stations send them) in, per-person summaries out. Breaks are gaps between
 * one take's end and the next take's start, longer than the project's
 * breakAfterMin (15 min by default) and shorter than OFF_SHIFT_MIN (beyond
 * that the person went home, it is not a break).
 */

export type TakeFact = {
  id: string;
  src: "card" | "meta";
  station: string | null;
  operatorId: string | null;
  operatorCode?: string | null;
  operatorName: string | null;
  site: string | null;
  project: string | null;
  task: string | null;
  startedAt: string;
  durationSec: number | null;
  verdict: "ok" | "warn" | "fail" | null;
  failed?: string[];
  warned?: string[];
  dropPct?: number | null;
  calibrationAgeH?: number | null;
  exposureVerdict?: string | null;
  hands?: { inFramePct?: number; outEvents?: number; speedP95?: number; fastPct?: number } | null;
  audio?: { enabled?: boolean | null; required?: boolean | null; recorded?: boolean | null; ok?: boolean | null } | null;
  upload?: string | null;
};

export type ShiftEvent = {
  station: string;
  operatorId: string;
  operatorName?: string;
  event: "login" | "logout" | "auto-logout";
  at: string;
  projectId?: string | null;
  shiftId?: string;
};

export type StatsOperator = { id: string; name: string; code: string; site: string; role?: "operator" | "lead"; state?: string; stationIds?: string[] };

export type StatsDoc = {
  from: string;
  to: string;
  generatedAt: string;
  takes: TakeFact[];
  shifts: ShiftEvent[];
  operators: StatsOperator[];
  projects: { id: string; name: string; rules?: { breakAfterMin?: number } }[];
};

export const DEFAULT_BREAK_MIN = 15;
export const OFF_SHIFT_MIN = 180;

/** Plain-language reason for a failed or flagged check, as an operator would read it. */
export const REASON: Record<string, { short: string; tip: string }> = {
  clip_duration: { short: "Wrong length", tip: "Keep each take within the project's length: start and stop on time." },
  dropped_frames_left: { short: "Dropped frames", tip: "Frames were lost. Tell a lead if it keeps happening; it is usually the station, not you." },
  dropped_frames_right: { short: "Dropped frames", tip: "Frames were lost. Tell a lead if it keeps happening; it is usually the station, not you." },
  longest_gap_left: { short: "Video froze", tip: "The video froze for a moment. Tell a lead if it repeats." },
  longest_gap_right: { short: "Video froze", tip: "The video froze for a moment. Tell a lead if it repeats." },
  recorder_report: { short: "Station reported a problem", tip: "The station flagged the take. Check the camera cable and that nothing is covering the lens." },
  exposure_brightness: { short: "Too dark or too bright", tip: "Recalibrate the exposure when the light changes, and avoid pointing at windows or lamps." },
  camera_stability: { short: "Head moved too fast", tip: "Turn your head slowly and smoothly; fast head turns blur the video." },
  hands_in_frame: { short: "Hands out of view", tip: "Keep both hands in front of you and in view of the camera while you work." },
  hand_speed: { short: "Hands moved too fast", tip: "Work at a calm, steady pace; very fast hand movements blur and are hard to use." },
  dark_footage: { short: "Footage too dark", tip: "Too much of the take was dark. Add light where you work, and in the setup wizard stand in the darkest spot of the task." },
  exposure_calibration: { short: "Exposure not calibrated well", tip: "Run the exposure calibration at the start of each task and whenever the light changes, standing in the darkest spot for the dark step." },
  calibration_age: { short: "Calibration too old", tip: "Recalibrate: the last calibration is older than the project allows." },
  calibration_present: { short: "Camera calibration missing", tip: "Tell a lead: the camera calibration file was not saved." },
  imu_samples: { short: "Motion sensor data missing", tip: "Tell a lead: the motion sensor did not record properly." },
  narration_audio_present: { short: "No narration", tip: "Speak through what you are doing for the whole take." },
  task_in_project: { short: "Task not in the project", tip: "Pick one of the project's tasks on the station screen." },
  site_location: { short: "Wrong site", tip: "Check the site shown on the station screen is where you are." },
  operator_recorded: { short: "Not logged in", tip: "Log in with your staff code before recording." },
  clock_set: { short: "Station clock not set", tip: "Tell a lead: the station's clock was wrong." },
  upload_complete: { short: "Upload incomplete", tip: "Leave the station on and connected after the shift so uploads finish." },
  resolution: { short: "Wrong resolution", tip: "Tell a lead: the station is set to the wrong resolution." },
  frame_rate: { short: "Wrong frame rate", tip: "Tell a lead: the station is set to the wrong frame rate." },
};

export function reasonLabel(id: string): string {
  return REASON[id]?.short ?? id.replace(/_/g, " ");
}

/** The person a take belongs to: their registry id, else their name. */
export function personKey(f: TakeFact): string {
  return f.operatorId || (f.operatorName ? `name:${f.operatorName}` : "unknown");
}

export function isTest(f: TakeFact): boolean {
  return (f.task || "").trim().toUpperCase() === "TEST";
}

const day = (iso: string) => iso.slice(0, 10);
const endMs = (f: TakeFact) => Date.parse(f.startedAt) + (f.durationSec || 0) * 1000;

export type Gap = { from: string; to: string; minutes: number; kind: "idle" | "break" };

/** Gaps between consecutive takes of one person on one day. */
export function gapsOf(takes: TakeFact[], breakAfterMin = DEFAULT_BREAK_MIN): Gap[] {
  const sorted = [...takes].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  const out: Gap[] = [];
  for (let i = 1; i < sorted.length; i++) {
    const a = endMs(sorted[i - 1]);
    const b = Date.parse(sorted[i].startedAt);
    const minutes = (b - a) / 60000;
    if (minutes <= 0 || minutes >= OFF_SHIFT_MIN) continue;
    out.push({ from: new Date(a).toISOString(), to: sorted[i].startedAt, minutes, kind: minutes > breakAfterMin ? "break" : "idle" });
  }
  return out;
}

export type DaySummary = {
  date: string;
  takes: number;
  okTakes: number;
  failTakes: number;
  warnTakes: number;
  recordedSec: number;
  acceptedSec: number;
  shiftSec: number;
  breakSec: number;
  breaks: number;
  idleSec: number;
};

export type PersonSummary = {
  key: string;
  id: string | null;
  name: string;
  code: string | null;
  /** From Staff: a Lead who also records. */
  role: "operator" | "lead";
  site: string | null;
  stations: string[];
  projects: string[];
  takes: number;
  okTakes: number;
  failTakes: number;
  warnTakes: number;
  recordedSec: number;
  acceptedSec: number;
  shiftSec: number;
  breakSec: number;
  breaks: number;
  longestBreakMin: number;
  idleSec: number;
  avgTakeSec: number;
  acceptedPct: number | null;
  breakSharePct: number | null;
  issues: { id: string; count: number }[];
  hands: { inFramePct: number | null; speedP95: number | null; fastPct: number | null; takes: number };
  calibration: { staleTakes: number; badExposureTakes: number; takes: number };
  days: DaySummary[];
  lastAt: string | null;
  facts: TakeFact[];
};

function avg(xs: (number | null | undefined)[]): number | null {
  const v = xs.filter((x): x is number => typeof x === "number" && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/** Every date from `from` to `to` inclusive (YYYY-MM-DD). */
export function datesBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

export function summarise(
  doc: StatsDoc,
  opts: { includeTests?: boolean; project?: string; site?: string; breakAfterMin?: number } = {},
): PersonSummary[] {
  const breakMin = opts.breakAfterMin ?? DEFAULT_BREAK_MIN;
  const byId = new Map(doc.operators.map((o) => [o.id, o]));
  const facts = doc.takes.filter(
    (f) =>
      (opts.includeTests || !isTest(f)) &&
      (!opts.project || f.project === opts.project) &&
      (!opts.site || (f.site || byId.get(f.operatorId || "")?.site) === opts.site),
  );
  const groups = new Map<string, TakeFact[]>();
  for (const f of facts) {
    const k = personKey(f);
    groups.set(k, [...(groups.get(k) || []), f]);
  }
  const dates = datesBetween(doc.from, doc.to);
  const out: PersonSummary[] = [];
  for (const [key, list] of groups) {
    const op = list[0].operatorId ? byId.get(list[0].operatorId) : undefined;
    const byDay = new Map<string, TakeFact[]>();
    for (const f of list) byDay.set(day(f.startedAt), [...(byDay.get(day(f.startedAt)) || []), f]);
    const days: DaySummary[] = dates.map((date) => {
      const t = byDay.get(date) || [];
      const gaps = gapsOf(t, breakMin);
      const recordedSec = t.reduce((a, f) => a + (f.durationSec || 0), 0);
      const first = t.length ? Math.min(...t.map((f) => Date.parse(f.startedAt))) : 0;
      const last = t.length ? Math.max(...t.map(endMs)) : 0;
      return {
        date,
        takes: t.length,
        okTakes: t.filter((f) => f.verdict !== "fail").length,
        failTakes: t.filter((f) => f.verdict === "fail").length,
        warnTakes: t.filter((f) => f.verdict === "warn").length,
        recordedSec,
        acceptedSec: t.filter((f) => f.verdict !== "fail").reduce((a, f) => a + (f.durationSec || 0), 0),
        shiftSec: t.length ? (last - first) / 1000 : 0,
        breakSec: gaps.filter((g) => g.kind === "break").reduce((a, g) => a + g.minutes * 60, 0),
        breaks: gaps.filter((g) => g.kind === "break").length,
        idleSec: gaps.filter((g) => g.kind === "idle").reduce((a, g) => a + g.minutes * 60, 0),
      };
    });
    const sum = (k: keyof DaySummary) => days.reduce((a, d) => a + (d[k] as number), 0);
    const issues = new Map<string, number>();
    for (const f of list) for (const id of [...(f.failed || []), ...(f.warned || [])]) issues.set(id, (issues.get(id) || 0) + 1);
    const withHands = list.filter((f) => f.hands);
    const withCal = list.filter((f) => f.calibrationAgeH != null || f.exposureVerdict);
    const allGaps = [...byDay.values()].flatMap((t) => gapsOf(t, breakMin));
    const takes = list.length;
    const okTakes = list.filter((f) => f.verdict !== "fail").length;
    const shiftSec = sum("shiftSec");
    out.push({
      key,
      id: list[0].operatorId,
      name: op?.name || list[0].operatorName || "Unknown",
      code: op?.code || list[0].operatorCode || null,
      role: op?.role === "lead" ? "lead" : "operator",
      site: op?.site || list.find((f) => f.site)?.site || null,
      stations: [...new Set(list.map((f) => f.station).filter((s): s is string => !!s))].sort(),
      projects: [...new Set(list.map((f) => f.project).filter((s): s is string => !!s))],
      takes,
      okTakes,
      failTakes: takes - okTakes,
      warnTakes: list.filter((f) => f.verdict === "warn").length,
      recordedSec: sum("recordedSec"),
      acceptedSec: sum("acceptedSec"),
      shiftSec,
      breakSec: sum("breakSec"),
      breaks: sum("breaks"),
      longestBreakMin: Math.max(0, ...allGaps.filter((g) => g.kind === "break").map((g) => g.minutes)),
      idleSec: sum("idleSec"),
      avgTakeSec: takes ? sum("recordedSec") / takes : 0,
      acceptedPct: takes ? (100 * okTakes) / takes : null,
      breakSharePct: shiftSec > 0 ? (100 * sum("breakSec")) / shiftSec : null,
      issues: [...issues.entries()].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count),
      hands: {
        inFramePct: avg(withHands.map((f) => f.hands?.inFramePct)),
        speedP95: avg(withHands.map((f) => f.hands?.speedP95)),
        fastPct: avg(withHands.map((f) => f.hands?.fastPct)),
        takes: withHands.length,
      },
      calibration: {
        staleTakes: list.filter((f) => (f.failed || []).includes("calibration_age") || (f.warned || []).includes("calibration_age")).length,
        badExposureTakes: list.filter((f) => f.exposureVerdict && !["good", "calibrated"].includes(f.exposureVerdict)).length,
        takes: withCal.length,
      },
      days,
      lastAt: list.length ? list.map((f) => f.startedAt).sort().slice(-1)[0] : null,
      facts: [...list].sort((a, b) => b.startedAt.localeCompare(a.startedAt)),
    });
  }
  return out.sort((a, b) => b.acceptedSec - a.acceptedSec);
}

/** Two or three things this person can do better, from their most common issues and breaks. */
export function tipsFor(p: PersonSummary, breakAfterMin = DEFAULT_BREAK_MIN): string[] {
  const tips: string[] = [];
  const seen = new Set<string>();
  for (const i of p.issues) {
    const t = REASON[i.id]?.tip;
    if (t && !seen.has(t) && i.count >= Math.max(2, p.takes * 0.1)) {
      tips.push(t);
      seen.add(t);
    }
    if (tips.length >= 2) break;
  }
  if (p.breakSharePct != null && p.breakSharePct > 20) {
    tips.push(`Breaks were ${Math.round(p.breakSharePct)}% of your shift time. Take the agreed breaks, and keep the gaps between takes under ${breakAfterMin} minutes otherwise.`);
  }
  if (p.avgTakeSec > 0 && p.avgTakeSec < 45) tips.push("Most takes are very short. Record each task from start to finish in one take.");
  if (!tips.length && p.takes) tips.push("Good work: no recurring problems in this period.");
  return tips.slice(0, 3);
}

export function fmtHours(sec: number): string {
  if (sec < 60) return `${Math.round(sec)} s`;
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  const h = sec / 3600;
  return `${h < 10 ? h.toFixed(1) : Math.round(h)} h`;
}
