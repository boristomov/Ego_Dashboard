// The delivered video's integrity: pills for the tile, a panel for the expanded
// view. Shared by Monitoring and the data browser so both say the same thing.

import { useState } from "react";
import {
  CAUSE_LABEL,
  cause,
  fmtGap,
  fmtPct,
  gapMsTone,
  missingTone,
  type IntegrityEye,
  type Tone,
  type VideoIntegrity,
} from "../lib/videoIntegrity";

const CHIP: Record<Tone, string> = {
  ok: "border-ok/40 bg-ok/15 text-emerald-200",
  warn: "border-warn/50 bg-warn/20 text-amber-200",
  bad: "border-err/50 bg-err/25 text-red-200",
  muted: "border-white/15 bg-black/40 text-text-muted",
};

const BIG: Record<Tone, string> = {
  ok: "text-emerald-300",
  warn: "text-amber-300",
  bad: "text-red-300",
  muted: "text-text-muted",
};

// Categorical pair, validated on the panel surface (dark slots 1 and 2):
// identity, not severity, so neither is a status colour.
const CAPTURE = "#3987e5";
const WRITER = "#d95926";

function Chip({ tone, label, value, title }: { tone: Tone; label: string; value: string; title?: string }) {
  return (
    <span title={title} className={`inline-flex items-baseline gap-1 rounded-md border px-2 py-0.5 text-[0.8rem] ${CHIP[tone]}`}>
      <span className="opacity-80">{label}</span>
      <span className="font-semibold tabular-nums">{value}</span>
    </span>
  );
}

/** Two pills: frames missing from the delivered video, and its largest gap. */
export function IntegrityPills({ v, compact = false }: { v: VideoIntegrity; compact?: boolean }) {
  const missing = v.missingFrames === 0 ? "none" : `${v.missingFrames.toLocaleString()} · ${fmtPct(v.missingPct)}`;
  return (
    <>
      <Chip tone={missingTone(v)} label={compact ? "Missing" : "Missing in video"} value={missing}
        title="Frames the delivered video (worse eye) should have at the nominal rate but does not" />
      <Chip tone={gapMsTone(v.maxGapMs, v.fps)} label={compact ? "Gap" : "Largest gap"} value={fmtGap(v.maxGapMs)}
        title="Longest time between two consecutive frames of the delivered video (one frame is 17 ms at 60 fps)" />
    </>
  );
}

function MixBar({ capture, writer, height = 10 }: { capture: number; writer: number; height?: number }) {
  const total = capture + writer;
  if (!total) return <div className="rounded-sm bg-white/5" style={{ height }} />;
  return (
    <div className="flex w-full gap-[2px]" style={{ height }} role="img"
      aria-label={`${capture} never captured, ${writer} not written to disk`}>
      {capture > 0 && <div className="rounded-sm" style={{ flexGrow: capture, background: CAPTURE }} title={`${capture} never captured`} />}
      {writer > 0 && <div className="rounded-sm" style={{ flexGrow: writer, background: WRITER }} title={`${writer} not written to disk`} />}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: CAPTURE }} /> Never captured (camera gave no frame)
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ background: WRITER }} /> Not written to disk (captured, then lost)
      </span>
    </div>
  );
}

function EyeSummary({ name, e, fps }: { name: string; e: IntegrityEye; fps: number }) {
  const why = cause(e.missingCapture, e.missingWriter);
  const share = (n: number) => (e.missingFrames ? Math.round((n / e.missingFrames) * 100) : 0);
  const tone: Tone = e.missingFrames === 0 ? "ok" : e.missingPct < 0.5 ? "warn" : "bad";
  return (
    <div className="flex flex-col gap-1.5 rounded-lg border border-border bg-black/20 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wider text-text-muted">{name} eye</span>
        <span className="text-xs text-text-muted tabular-nums">
          {e.writtenFrames.toLocaleString()} of {e.expectedFrames.toLocaleString()} frames
        </span>
      </div>
      <div className="flex items-baseline gap-3">
        <span className={`text-2xl font-bold tabular-nums ${BIG[tone]}`}>{e.missingFrames.toLocaleString()}</span>
        <span className="text-sm text-text-muted">missing · {fmtPct(e.missingPct)}</span>
        <span className={`ml-auto text-sm tabular-nums ${BIG[gapMsTone(e.maxGapMs, fps)]}`}>largest {fmtGap(e.maxGapMs)}</span>
      </div>
      {e.missingFrames > 0 && (
        <>
          <MixBar capture={e.missingCapture} writer={e.missingWriter} />
          <div className="text-xs text-text-muted tabular-nums">
            <span className="font-semibold text-text">{CAUSE_LABEL[why]}</span>
            {" · "}never captured {e.missingCapture.toLocaleString()} ({share(e.missingCapture)}%) · not written{" "}
            {e.missingWriter.toLocaleString()} ({share(e.missingWriter)}%) · {e.gapCount} {e.gapCount === 1 ? "gap" : "gaps"}
          </div>
        </>
      )}
    </div>
  );
}

function Histogram({ e }: { e: IntegrityEye }) {
  const max = Math.max(1, ...e.histogram.map((h) => h.frames));
  return (
    <table className="w-full text-xs tabular-nums">
      <thead>
        <tr className="text-left text-text-muted">
          <th className="w-20 py-1 font-medium">Gap length</th>
          <th className="py-1 font-medium">Frames lost</th>
          <th className="w-24 py-1 text-right font-medium">Gaps · frames</th>
        </tr>
      </thead>
      <tbody>
        {e.histogram.map((h) => {
          const cap = h.capture ?? (h.writer == null ? h.frames : 0);
          const wr = h.writer ?? 0;
          return (
            <tr key={h.label} className={h.gaps ? "" : "text-text-dim"}>
              <td className="py-1 pr-2">{h.label} ms</td>
              <td className="py-1 pr-2">
                <div style={{ width: `${Math.max(h.frames ? 2 : 0, (h.frames / max) * 100)}%` }}>
                  {h.frames > 0 ? <MixBar capture={cap} writer={wr} height={8} /> : <div className="h-2" />}
                </div>
              </td>
              <td className="py-1 text-right">{h.gaps} · {h.frames.toLocaleString()}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function TopGaps({ e }: { e: IntegrityEye }) {
  if (!e.topGaps.length) return null;
  const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
  return (
    <table className="w-full text-xs tabular-nums">
      <thead>
        <tr className="text-left text-text-muted">
          <th className="py-1 font-medium">At</th>
          <th className="py-1 font-medium">Gap</th>
          <th className="py-1 text-right font-medium">Missing</th>
          <th className="py-1 pl-3 font-medium">Cause</th>
        </tr>
      </thead>
      <tbody>
        {e.topGaps.map((g, i) => {
          const why = cause(g.capture, g.writer);
          return (
            <tr key={i}>
              <td className="py-0.5">{clock(g.t)}</td>
              <td className={`py-0.5 ${BIG[gapMsTone(g.ms)]}`}>{fmtGap(g.ms)}</td>
              <td className="py-0.5 text-right">{g.missing}</td>
              <td className="py-0.5 pl-3">
                {why === "mix" ? `${g.capture} not captured · ${g.writer} not written` : CAUSE_LABEL[why]}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** The expanded view: per eye, what is missing, why, and the distribution of gaps. */
export function IntegrityPanel({ v, narrow = false }: { v: VideoIntegrity; narrow?: boolean }) {
  const eyes = (["left", "right"] as const).filter((k) => v.eyes[k]);
  const [eye, setEye] = useState<"left" | "right">(
    (v.eyes.right?.missingFrames ?? 0) > (v.eyes.left?.missingFrames ?? 0) ? "right" : "left",
  );
  const sel = v.eyes[eye] || v.eyes[eyes[0]]!;
  const clean = v.missingFrames === 0;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-xs font-semibold uppercase tracking-wider text-text-muted">The delivered video</div>
        <div className="text-xs text-text-muted">
          {v.expectedFrames.toLocaleString()} frames expected over {Math.round(v.spanSec)} s at {v.fps} fps · from frames.csv
        </div>
      </div>
      <div className={`grid gap-2 ${narrow ? "" : "sm:grid-cols-2"}`}>
        {eyes.map((k) => <EyeSummary key={k} name={k === "left" ? "Left" : "Right"} e={v.eyes[k]!} fps={v.fps} />)}
      </div>
      {clean ? (
        <div className="rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-sm text-emerald-200">
          Every frame is in both eyes' video: no gaps longer than one frame.
        </div>
      ) : (
        <>
          <Legend />
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-text-muted">Gaps in the</span>
            {eyes.map((k) => (
              <button key={k} type="button" onClick={() => setEye(k)}
                className={`rounded-md border px-2 py-0.5 text-xs ${eye === k ? "border-accent/60 bg-accent/15 text-text" : "border-border text-text-muted"}`}>
                {k} eye
              </button>
            ))}
          </div>
          <Histogram e={sel} />
          {sel.topGaps.length > 0 && (
            <>
              <div className="text-xs font-semibold uppercase tracking-wider text-text-muted">Longest gaps</div>
              <TopGaps e={sel} />
            </>
          )}
          <p className="text-xs text-text-muted">
            The video file plays at a constant {v.fps} fps, so each gap is a jump cut: later frames play early against
            the audio and IMU unless frames.csv timestamps are used.
          </p>
        </>
      )}
    </div>
  );
}
