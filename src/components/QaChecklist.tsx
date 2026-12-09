import { AlertTriangle, CheckCircle2, CircleDashed, MicOff, MinusCircle } from "lucide-react";
import type { ProjectCheck } from "../lib/projectsApi";

/*
 * The QA checklist of one recording, for the internal team (never shown to a client:
 * the projects Worker strips `checks` from a client's index).
 *
 * Every check comes from the publisher (scripts/wirestock_export.py for packaged
 * clips, scripts/project_feed.py for takes not packaged yet). ok is true or false,
 * or null for a check that cannot be decided yet (narration added in post).
 */

const LABEL: Record<string, string> = {
  upload_complete: "All files uploaded",
  task_in_project: "Task belongs to the project",
  hands_in_frame: "Hands in frame",
  hand_speed: "Hand speed",
  exposure_calibration: "Setup wizard (exposure)",
  dark_footage: "Dark footage (share of the take)",
  calibration_age: "Calibration age",
  clip_duration: "Length",
  resolution: "Resolution",
  frame_rate: "Frame rate",
  video_timestamps_increasing: "Video timestamps in order",
  dropped_frames_left: "Dropped frames, left",
  dropped_frames_right: "Dropped frames, right",
  longest_gap_left: "Longest freeze, left",
  longest_gap_right: "Longest freeze, right",
  recorder_report: "Station's own report",
  exposure_brightness: "Exposure (brightness)",
  imu_timestamps_increasing: "IMU timestamps in order",
  imu_samples: "IMU sample rate",
  camera_stability: "Head steadiness",
  calibration_present: "Camera calibration",
  sync_residual_p99: "Sync residual p99 (ms)",
  sync_total_offset: "Total sync offset (ms)",
  narration_audio_present: "Narration",
  task_category: "Task category",
  task_category_in_pilot_scope: "Category in the brief",
  environment: "Environment label",
  site_location: "Site",
  operator_recorded: "Operator signed in",
  clock_set: "Rig clock set",
  consent_reference: "Consent reference",
};

const GROUPS: { name: string; ids: (id: string) => boolean }[] = [
  {
    name: "Picture",
    ids: (id) =>
      [
        "clip_duration", "resolution", "frame_rate", "video_timestamps_increasing", "dropped_frames_left",
        "dropped_frames_right", "longest_gap_left", "longest_gap_right", "recorder_report", "exposure_brightness",
        "dark_footage",
      ].includes(id) || id.startsWith("delivered_frames_"),
  },
  {
    name: "Motion and sync",
    ids: (id) =>
      ["imu_timestamps_increasing", "imu_samples", "camera_stability", "calibration_present", "sync_residual_p99", "sync_total_offset"].includes(id),
  },
  { name: "Narration", ids: (id) => id.startsWith("narration") || id.startsWith("audio") },
  {
    name: "Labels and site",
    ids: (id) =>
      ["task_category", "task_category_in_pilot_scope", "environment", "site_location", "operator_recorded", "clock_set", "consent_reference"].includes(id),
  },
  { name: "Upload", ids: (id) => id === "upload_complete" },
];

export function checkLabel(id: string): string {
  if (LABEL[id]) return LABEL[id];
  if (id.startsWith("delivered_frames_")) return `Frames delivered, ${id.endsWith("_right.mp4") ? "right" : "left"}`;
  return id.replace(/_/g, " ");
}

export function fmtValue(v: unknown): string {
  if (v == null) return "";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/\.?0+$/, "");
  return String(v);
}

export type QaCounts = { pass: number; fail: number; warn: number; todo: number; na: number; noAudio: number };


/**
 * An audio check that does not apply: the take was recorded with audio switched
 * off, or the project adds narration in post. Shown as a notice, never as a
 * failure or a to-do.
 */
export function isAudioNotRequired(c: ProjectCheck): boolean {
  return c.ok == null && c.status !== "warn" && (c.id.startsWith("narration") || c.id.startsWith("audio"));
}

export function qaCounts(checks: ProjectCheck[] | undefined): QaCounts {
  const c = { pass: 0, fail: 0, warn: 0, todo: 0, na: 0, noAudio: 0 };
  for (const k of checks ?? []) {
    if (isAudioNotRequired(k)) c.noAudio++;
    else if (k.status === "warn") c.warn++;
    else if (k.status === "na") c.na++;
    else if (k.ok === true) c.pass++;
    else if (k.ok === false) c.fail++;
    else c.todo++;
  }
  return c;
}

const byId = (checks: ProjectCheck[] | undefined, id: string) => checks?.find((c) => c.id === id);

type Tone = "ok" | "bad" | "none";

const TONE: Record<Tone, string> = {
  ok: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  bad: "border-red-500/50 bg-red-500/15 text-red-200",
  none: "border-border bg-input/50 text-text-dim",
};

function worst(checks: ProjectCheck[] | undefined, ids: string[]): { tone: Tone; value: number | null; limit?: string } {
  const found = ids.map((id) => byId(checks, id)).filter(Boolean) as ProjectCheck[];
  if (!found.length) return { tone: "none", value: null };
  const nums = found.map((c) => (typeof c.value === "number" ? c.value : null)).filter((n): n is number => n != null);
  const failed = found.some((c) => c.ok === false);
  return { tone: failed ? "bad" : found.every((c) => c.ok === true) ? "ok" : "none", value: nums.length ? Math.max(...nums) : null, limit: found[0].limit };
}

/**
 * A gap check's value in ms. Station take cards store ms ("<= 500 ms"); the QA feed
 * and older index entries store seconds ("<= 0.5 s").
 */
function gapValueMs(value: number, limit?: string): number {
  return /\bms\b/.test(limit ?? "") ? value : value * 1000;
}

function fmtGapMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)} s` : `${Math.round(ms)} ms`;
}

/**
 * The IMU check's value as a share of the expected rate, in %. Station take cards
 * store a percentage (99.75); the QA feed stores a fraction (0.9975).
 */
function imuPct(value: number): number {
  return value <= 1.5 ? value * 100 : value;
}

/** The measurements people look at first, always visible on the card. With the
 * delivered-video measurement (shown above the strip) its drop and gap figures
 * are not repeated here. */
export function QaStrip({ checks, durationSec, hasVideoCheck = false }: { checks: ProjectCheck[] | undefined; durationSec: number | null; hasVideoCheck?: boolean }) {
  if (!checks?.length) return null;
  const drops = worst(checks, ["dropped_frames_left", "dropped_frames_right"]);
  const gap = worst(checks, ["longest_gap_left", "longest_gap_right"]);
  const len = worst(checks, ["clip_duration"]);
  // Tone from both: the mean can pass while most of the take is dark.
  const light = worst(checks, ["exposure_brightness", "dark_footage"]);
  const mean = worst(checks, ["exposure_brightness"]);
  const dark = worst(checks, ["dark_footage"]);
  const imu = worst(checks, ["imu_samples"]);
  const steady = worst(checks, ["camera_stability"]);
  const imuRate = Number(/of\s+(\d+(?:\.\d+)?)\s*Hz/i.exec(imu.limit ?? "")?.[1] ?? 200);
  const imuP = imu.value == null ? null : imuPct(imu.value);
  const chips: { label: string; value: string; tone: Tone; title: string }[] = [
    ...(hasVideoCheck ? [] : [
      { label: "Drops", value: drops.value == null ? "?" : `${drops.value.toFixed(2)}%`, tone: drops.tone,
        title: `Frames missing from the worse eye's video, ${drops.limit ?? "<= 0.5 %"}` },
      { label: "Longest gap", value: gap.value == null ? "?" : fmtGapMs(gapValueMs(gap.value, gap.limit)), tone: gap.tone,
        title: `Longest time without a new frame beyond one frame (17 ms at 60 fps), worse eye; limit ${gap.limit ?? "<= 0.5 s"}` },
    ]),
    {
      label: "Length",
      value: durationSec == null ? "?" : `${Math.floor(durationSec / 60)}:${String(Math.round(durationSec % 60)).padStart(2, "0")}`,
      tone: len.tone,
      title: len.limit ?? "60-1200 s",
    },
    {
      label: "Light",
      value: mean.value == null ? "?" : `${Math.round(mean.value)}/255`,
      tone: light.tone,
      title:
        `Average brightness of the video, weighted to where the hands are, on a 0-255 scale (0 black, 255 white); ` +
        `the project accepts ${mean.limit ?? "40-225"}` +
        (dark.value == null ? "" : `. ${Math.round(dark.value)} % of the take too dark (${dark.limit ?? "<= 10 %"})`),
    },
    {
      label: "IMU",
      value: imuP == null ? "?" : `${((imuP / 100) * imuRate).toFixed(imuP >= 99.95 ? 0 : 1)} Hz`,
      tone: imu.tone,
      title: imuP == null ? (imu.limit ?? ">= 90 % of 200 Hz")
        : `Motion sensor samples: ${imuP.toFixed(1)} % of the ${imuRate} Hz expected; the project needs ${imu.limit ?? ">= 90 % of 200 Hz"}`,
    },
    { label: "Fast turns", value: steady.value == null ? "?" : `${steady.value.toFixed(1)}%`, tone: steady.tone,
      title: `Share of the take with fast head rotation (over 150 deg/s); ${steady.limit ?? "<= 15 %"}` },
  ].filter((c) => c.tone !== "none" || c.value !== "?");
  return (
    <div className="grid grid-cols-3 gap-1">
      {chips.map((c) => (
        <div key={c.label} className={`rounded-md border px-1.5 py-1 leading-tight ${TONE[c.tone]}`} title={c.title}>
          <div className="text-[0.58rem] font-semibold uppercase tracking-wider opacity-75">{c.label}</div>
          <div className="font-mono text-[0.78rem] font-semibold tabular-nums">{c.value}</div>
        </div>
      ))}
    </div>
  );
}

function Row({ c }: { c: ProjectCheck }) {
  const value = fmtValue(c.value);
  return (
    <li className="flex items-start gap-1.5 py-0.5" title={c.note}>
      {c.ok === true ? (
        <CheckCircle2 size={13} className="mt-[1px] shrink-0 text-emerald-400" aria-label="pass" />
      ) : c.ok === false ? (
        <AlertTriangle size={13} className="mt-[1px] shrink-0 text-red-400" aria-label="fail" />
      ) : isAudioNotRequired(c) ? (
        <MicOff size={13} className="mt-[1px] shrink-0 text-sky-300" aria-label="not required" />
      ) : c.status === "warn" ? (
        <AlertTriangle size={13} className="mt-[1px] shrink-0 text-amber-300" aria-label="look at" />
      ) : c.status === "na" ? (
        <MinusCircle size={13} className="mt-[1px] shrink-0 text-text-dim" aria-label="not a project rule" />
      ) : (
        <CircleDashed size={13} className="mt-[1px] shrink-0 text-text-dim" aria-label="to do" />
      )}
      <span className="min-w-0 flex-1">
        <span className={c.ok === false ? "font-medium text-red-200" : c.status === "warn" ? "font-medium text-amber-200" : c.status === "na" ? "text-text-dim" : "text-text"}>
          {checkLabel(c.id)}
        </span>
        {value && <span className="ml-1 font-mono text-text-muted">{value}</span>}
        {c.limit && <span className="ml-1 text-text-dim">({c.limit})</span>}
        {c.status === "na" && !isAudioNotRequired(c) && <span className="block text-[0.68rem] text-text-dim">Not one of this project's rules: shown, not judged.</span>}
        {isAudioNotRequired(c) && <span className="block text-[0.68rem] text-sky-200/80">No audio on this take: not required, so not counted as a problem.</span>}
        {c.note && (c.ok !== true || c.id === "recorder_report") && <span className="block text-[0.68rem] text-text-dim">{c.note}</span>}
      </span>
    </li>
  );
}

/** Failing checks always shown; the whole list, grouped, one click away. */
export function QaChecklist({ checks }: { checks: ProjectCheck[] | undefined }) {
  if (!checks?.length) {
    return (
      <div className="rounded-md border border-dashed border-border px-2 py-1.5 text-[0.7rem] text-text-dim">
        QA not run yet for this recording.
      </div>
    );
  }
  const n = qaCounts(checks);
  const failing = checks.filter((c) => c.ok === false);
  const warning = checks.filter((c) => c.status === "warn");
  const used = new Set<string>();
  const groups = [...GROUPS, { name: "Other", ids: () => true }]
    .map((g) => {
      const list = checks.filter((c) => !used.has(c.id) && g.ids(c.id));
      list.forEach((c) => used.add(c.id));
      return { name: g.name, list };
    })
    .filter((g) => g.list.length);
  return (
    <div className="flex flex-col gap-1.5 text-[0.74rem]">
      {failing.length > 0 && (
        <ul className="rounded-md border border-red-500/40 bg-red-500/10 px-2 py-1">
          {failing.map((c) => (
            <Row key={c.id} c={c} />
          ))}
        </ul>
      )}
      {warning.length > 0 && (
        <ul className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1">
          {warning.map((c) => (
            <Row key={c.id} c={c} />
          ))}
        </ul>
      )}
      <details className="rounded-md border border-border bg-input/40 px-2 py-1">
        <summary className="cursor-pointer select-none text-text-muted">
          Full checklist: {n.pass} pass{n.fail ? `, ${n.fail} fail` : ""}
          {n.warn ? `, ${n.warn} to look at` : ""}
          {n.na ? `, ${n.na} not project rules` : ""}
          {n.todo ? `, ${n.todo} to do` : ""}
          {n.noAudio ? ", no audio (not required)" : ""}
        </summary>
        <div className="mt-1 flex flex-col gap-1.5">
          {groups.map((g) => {
            const gc = qaCounts(g.list);
            return (
              <div key={g.name}>
                <div className="flex items-center justify-between border-b border-border/60 pb-0.5 text-[0.62rem] font-semibold uppercase tracking-wider text-text-muted">
                  <span>{g.name}</span>
                  <span className={gc.fail ? "text-red-300" : "text-emerald-300"}>
                    {gc.noAudio === g.list.length
                      ? "not required"
                      : g.list.length - gc.noAudio - gc.na === 0
                        ? "not project rules"
                        : `${gc.pass}/${g.list.length - gc.noAudio - gc.na}`}
                  </span>
                </div>
                <ul>
                  {[...g.list.filter((c) => c.ok === false), ...g.list.filter((c) => c.ok !== false)].map((c) => (
                    <Row key={c.id} c={c} />
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </details>
    </div>
  );
}

/** The QA chip on the thumbnail. */
export function QaBadge({ checks }: { checks: ProjectCheck[] | undefined }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <QaBadgeInner checks={checks} />
      <NoAudioChip checks={checks} />
    </span>
  );
}

function QaBadgeInner({ checks }: { checks: ProjectCheck[] | undefined }) {
  if (!checks?.length) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-white/20 bg-black/55 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wider text-white/80 backdrop-blur">
        <CircleDashed size={11} /> QA not run
      </span>
    );
  }
  const n = qaCounts(checks);
  if (!n.fail && n.warn) {
    return (
      <span className="inline-flex items-center gap-1 rounded-md border border-amber-300/60 bg-amber-600/70 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wider text-white backdrop-blur">
        <AlertTriangle size={11} /> {n.warn} to look at
      </span>
    );
  }
  return n.fail ? (
    <span className="inline-flex items-center gap-1 rounded-md border border-red-400/60 bg-red-600/70 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wider text-white backdrop-blur">
      <AlertTriangle size={11} /> {n.fail} check{n.fail === 1 ? "" : "s"} fail
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-md border border-emerald-400/60 bg-emerald-600/70 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wider text-white backdrop-blur">
      <CheckCircle2 size={11} /> QA pass{n.todo ? ` · ${n.todo} to do` : ""}
    </span>
  );
}

/** Calls attention to a take without audio where audio is not required, without calling it a fault. */
export function NoAudioChip({ checks }: { checks: ProjectCheck[] | undefined }) {
  if (!checks?.some(isAudioNotRequired)) return null;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-md border border-sky-300/60 bg-sky-600/70 px-2 py-0.5 text-[0.62rem] font-semibold uppercase tracking-wider text-white backdrop-blur"
      title="Recorded without audio. Audio is switched off for this take or the project adds narration in post, so this is not a fault."
    >
      <MicOff size={11} /> No audio · not required
    </span>
  );
}
