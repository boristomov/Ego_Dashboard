// One person's performance: what they recorded, how much of it was accepted
// and why not, their breaks, how steady their hands were, and calibration.
// Shown to an operator as "My performance" and to the team when they open a
// person on the Performance tab.

import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, Coffee, Hand, Lightbulb, SunMedium, Timer, XCircle } from "lucide-react";
import {
  fmtHours,
  gapsOf,
  reasonLabel,
  tipsFor,
  type PersonSummary,
  type TakeFact,
  DEFAULT_BREAK_MIN,
} from "../lib/performance";

const fmtTime = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const fmtDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });

export function PersonDashboard({ p, targetHoursPerDay = 6, breakAfterMin = DEFAULT_BREAK_MIN }: { p: PersonSummary; targetHoursPerDay?: number; breakAfterMin?: number }) {
  const today = new Date().toISOString().slice(0, 10);
  const lastDay = [...p.days].reverse().find((d) => d.takes > 0)?.date || today;
  const [day, setDay] = useState(lastDay);
  const week = p.days.slice(-7);
  const weekSec = week.reduce((a, d) => a + d.acceptedSec, 0);
  const todaySum = p.days.find((d) => d.date === today);
  const tips = tipsFor(p, breakAfterMin);

  return (
    <div className="grid gap-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile icon={Clock} label="Accepted today" value={fmtHours(todaySum?.acceptedSec || 0)} sub={`target ${targetHoursPerDay} h`} pct={((todaySum?.acceptedSec || 0) / 3600 / targetHoursPerDay) * 100} />
        <Tile icon={Timer} label="Accepted, last 7 days" value={fmtHours(weekSec)} sub={`${week.reduce((a, d) => a + d.takes, 0)} takes`} pct={(weekSec / 3600 / (targetHoursPerDay * 5)) * 100} />
        <Tile
          icon={CheckCircle2}
          label="Takes accepted"
          value={p.acceptedPct == null ? "—" : `${Math.round(p.acceptedPct)}%`}
          sub={`${p.okTakes} of ${p.takes}`}
          tone={p.acceptedPct == null ? undefined : p.acceptedPct >= 90 ? "good" : p.acceptedPct >= 75 ? "warn" : "bad"}
        />
        <Tile
          icon={Coffee}
          label="Breaks"
          value={p.breakSharePct == null ? "—" : `${Math.round(p.breakSharePct)}% of shift`}
          sub={`${p.breaks} over ${breakAfterMin} min${p.longestBreakMin ? `, longest ${Math.round(p.longestBreakMin)} min` : ""}`}
          tone={p.breakSharePct == null ? undefined : p.breakSharePct <= 15 ? "good" : p.breakSharePct <= 25 ? "warn" : "bad"}
        />
      </div>

      <Card title="Recorded per day" sub="Accepted footage and takes that need redoing">
        <DailyBars p={p} target={targetHoursPerDay} selected={day} onSelect={setDay} />
      </Card>

      <Card title={`Shift on ${fmtDay(day)}`} sub="When you were recording, between takes, and on a break">
        <ShiftTimeline facts={p.facts.filter((f) => f.startedAt.slice(0, 10) === day)} breakAfterMin={breakAfterMin} />
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card title="Why takes were not accepted" sub="Most common first">
          {p.issues.length ? (
            <ul className="grid gap-1.5">
              {p.issues.slice(0, 6).map((i) => (
                <li key={i.id} className="flex items-center gap-2 text-sm">
                  <span className="w-40 flex-shrink-0 truncate text-text">{reasonLabel(i.id)}</span>
                  <span className="h-2 flex-1 overflow-hidden rounded-full bg-input">
                    <span className="block h-full rounded-full bg-amber-400/80" style={{ width: `${Math.min(100, (100 * i.count) / Math.max(1, p.takes))}%` }} />
                  </span>
                  <span className="w-16 flex-shrink-0 text-right tabular-nums text-text-muted">
                    {i.count} take{i.count === 1 ? "" : "s"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">No problems found in this period.</p>
          )}
        </Card>
        <Card title="Hands and camera" sub="From the station's hand tracking and calibration">
          <div className="grid grid-cols-2 gap-3 text-sm">
            <Mini icon={Hand} label="Hands in view" value={p.hands.inFramePct == null ? "no data yet" : `${Math.round(p.hands.inFramePct)}% of the time`} warn={p.hands.inFramePct != null && p.hands.inFramePct < 85} />
            <Mini icon={Hand} label="Moving too fast" value={p.hands.fastPct == null ? "no data yet" : `${Math.round(p.hands.fastPct)}% of the time`} warn={p.hands.fastPct != null && p.hands.fastPct > 10} />
            <Mini icon={SunMedium} label="Exposure off" value={p.calibration.takes ? `${p.calibration.badExposureTakes} of ${p.calibration.takes} takes` : "no data yet"} warn={p.calibration.badExposureTakes > 0} />
            <Mini icon={SunMedium} label="Calibration too old" value={p.calibration.takes ? `${p.calibration.staleTakes} takes` : "no data yet"} warn={p.calibration.staleTakes > 0} />
          </div>
          {!p.hands.takes && <p className="mt-2 text-xs text-text-dim">Hand figures start with takes recorded on the updated stations.</p>}
        </Card>
      </div>

      <Card title="What to work on" sub="From the most common issues">
        <ul className="grid gap-2">
          {tips.map((t) => (
            <li key={t} className="flex items-start gap-2 text-sm text-text">
              <Lightbulb size={15} className="mt-0.5 flex-shrink-0 text-accent-hover" /> {t}
            </li>
          ))}
        </ul>
      </Card>

      <Card title="Takes" sub={`${p.facts.length} in this period, newest first`}>
        <TakeList facts={p.facts.slice(0, 60)} />
      </Card>
    </div>
  );
}

function Card({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-panel/60 p-4">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <h3 className="text-base font-semibold text-text">{title}</h3>
        {sub && <span className="text-sm text-text-dim">{sub}</span>}
      </div>
      {children}
    </section>
  );
}

type Tone = "good" | "warn" | "bad";
const TONE_TEXT: Record<Tone, string> = { good: "text-emerald-300", warn: "text-amber-300", bad: "text-red-300" };

function Tile({ icon: Icon, label, value, sub, tone, pct }: { icon: typeof Clock; label: string; value: string; sub?: string; tone?: Tone; pct?: number }) {
  return (
    <div className="rounded-xl border border-border bg-panel/60 p-4">
      <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-text-dim">
        <Icon size={13} /> {label}
      </div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${tone ? TONE_TEXT[tone] : "text-text"}`}>{value}</div>
      {sub && <div className="text-sm text-text-muted">{sub}</div>}
      {pct != null && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-input" title={`${Math.round(pct)}% of target`}>
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
        </div>
      )}
    </div>
  );
}

function Mini({ icon: Icon, label, value, warn }: { icon: typeof Hand; label: string; value: string; warn?: boolean }) {
  return (
    <div className={`rounded-lg border p-2.5 ${warn ? "border-amber-400/40 bg-amber-500/10" : "border-border bg-input/30"}`}>
      <div className="flex items-center gap-1.5 text-xs text-text-dim">
        <Icon size={12} /> {label}
      </div>
      <div className={`mt-0.5 font-medium ${warn ? "text-amber-200" : "text-text"}`}>{value}</div>
    </div>
  );
}

/** Accepted hours (accent) and hours needing a redo (red) per day; a dashed line at the daily target. */
function DailyBars({ p, target, selected, onSelect }: { p: PersonSummary; target: number; selected: string; onSelect: (d: string) => void }) {
  const peak = Math.max(target, ...p.days.map((d) => d.recordedSec / 3600), 0.5);
  const H = 140;
  // All time can be months of days: thinner gaps, and month names instead of day numbers.
  const long = p.days.length > 31;
  return (
    <div>
      <div className={`relative flex items-end ${long ? "gap-px" : "gap-1"}`} style={{ height: H }}>
        <div className="pointer-events-none absolute inset-x-0 border-t border-dashed border-text-dim/40" style={{ bottom: (target / peak) * H }}>
          <span className="absolute -top-4 right-0 text-[0.65rem] text-text-dim">target {target} h</span>
        </div>
        {p.days.map((d) => {
          const ok = d.acceptedSec / 3600;
          const bad = (d.recordedSec - d.acceptedSec) / 3600;
          const on = d.date === selected;
          return (
            <button
              key={d.date}
              type="button"
              onClick={() => onSelect(d.date)}
              title={`${fmtDay(d.date)}: ${fmtHours(d.acceptedSec)} accepted, ${fmtHours(d.recordedSec - d.acceptedSec)} to redo, ${d.takes} takes, ${d.breaks} breaks`}
              className={`flex h-full min-w-0 flex-1 flex-col justify-end rounded-t px-[1px] ${on ? "bg-accent/10" : "hover:bg-panel-hover"}`}
            >
              {bad > 0 && <span className="block w-full rounded-t-[4px] bg-red-400/80" style={{ height: (bad / peak) * H, marginBottom: 2 }} />}
              {ok > 0 && <span className={`block w-full ${bad > 0 ? "" : "rounded-t-[4px]"} bg-accent`} style={{ height: (ok / peak) * H }} />}
            </button>
          );
        })}
      </div>
      <div className={`mt-1 flex ${long ? "gap-px" : "gap-1"}`}>
        {p.days.map((d, i) => (
          <span
            key={d.date}
            className={`min-w-0 flex-1 text-[0.65rem] ${long ? "overflow-visible whitespace-nowrap text-left" : "truncate text-center"} ${d.date === selected ? "text-accent-hover" : "text-text-dim"}`}
          >
            {long
              ? d.date.endsWith("-01") || i === 0
                ? new Date(`${d.date}T00:00:00Z`).toLocaleDateString(undefined, { month: "short", timeZone: "UTC" })
                : ""
              : p.days.length <= 14 || i % 2 === 0
                ? d.date.slice(8)
                : ""}
          </span>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent" /> Accepted</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-red-400/80" /> Needs redoing</span>
        <span className="text-text-dim">Click a day to see that shift.</span>
      </div>
    </div>
  );
}

/** One day: recording (accent), short gaps between takes (grey), breaks (amber). */
function ShiftTimeline({ facts, breakAfterMin }: { facts: TakeFact[]; breakAfterMin: number }) {
  const sorted = useMemo(() => [...facts].sort((a, b) => a.startedAt.localeCompare(b.startedAt)), [facts]);
  if (!sorted.length) return <p className="text-sm text-text-muted">No takes that day.</p>;
  const start = Date.parse(sorted[0].startedAt);
  const end = Math.max(...sorted.map((f) => Date.parse(f.startedAt) + (f.durationSec || 0) * 1000));
  const span = Math.max(1, end - start);
  const x = (t: number) => `${((t - start) / span) * 100}%`;
  const gaps = gapsOf(sorted, breakAfterMin);
  return (
    <div>
      <div className="relative h-9 overflow-hidden rounded-md bg-input/50">
        {gaps.map((g) => (
          <span
            key={g.from}
            title={`${g.kind === "break" ? "Break" : "Between takes"}: ${Math.round(g.minutes)} min (${fmtTime(g.from)}–${fmtTime(g.to)})`}
            className={`absolute inset-y-1 rounded-sm ${g.kind === "break" ? "bg-amber-400/70" : "bg-text-dim/25"}`}
            style={{ left: x(Date.parse(g.from)), width: `calc(${((Date.parse(g.to) - Date.parse(g.from)) / span) * 100}% - 2px)` }}
          />
        ))}
        {sorted.map((f) => (
          <span
            key={f.id}
            title={`${f.task || "Take"} at ${fmtTime(f.startedAt)}, ${fmtHours(f.durationSec || 0)}${f.verdict === "fail" ? ", needs redoing" : ""}`}
            className={`absolute inset-y-0 rounded-sm ${f.verdict === "fail" ? "bg-red-400/85" : "bg-accent"}`}
            style={{ left: x(Date.parse(f.startedAt)), width: `max(3px, calc(${(((f.durationSec || 0) * 1000) / span) * 100}% - 2px))` }}
          />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[0.65rem] text-text-dim">
        <span>{fmtTime(sorted[0].startedAt)}</span>
        <span>{fmtTime(new Date(end).toISOString())}</span>
      </div>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-text-muted">
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-accent" /> Recording</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-red-400/85" /> Take to redo</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-text-dim/40" /> Between takes</span>
        <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-amber-400/70" /> Break over {breakAfterMin} min</span>
      </div>
    </div>
  );
}

function TakeList({ facts }: { facts: TakeFact[] }) {
  if (!facts.length) return <p className="text-sm text-text-muted">No takes in this period.</p>;
  return (
    <ul className="grid gap-1">
      {facts.map((f) => {
        const reasons = [...(f.failed || []), ...(f.warned || [])].map(reasonLabel);
        return (
          <li key={f.id} className="flex items-start gap-2 rounded-md border border-border/60 bg-input/30 px-2.5 py-1.5 text-sm">
            {f.verdict === "fail" ? (
              <XCircle size={15} className="mt-0.5 flex-shrink-0 text-red-300" aria-label="needs redoing" />
            ) : f.verdict === "warn" ? (
              <AlertTriangle size={15} className="mt-0.5 flex-shrink-0 text-amber-300" aria-label="to look at" />
            ) : (
              <CheckCircle2 size={15} className="mt-0.5 flex-shrink-0 text-emerald-300" aria-label="accepted" />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap gap-x-2">
                <span className="font-medium text-text">{f.task || "Take"}</span>
                <span className="text-text-dim">{fmtHours(f.durationSec || 0)}</span>
                {f.station && <span className="text-text-dim">station {f.station}</span>}
              </div>
              {reasons.length > 0 && <div className={f.verdict === "fail" ? "text-red-200" : "text-amber-200"}>{[...new Set(reasons)].join(" · ")}</div>}
            </div>
            <span className="flex-shrink-0 text-xs text-text-dim">
              {fmtDay(f.startedAt.slice(0, 10))} {fmtTime(f.startedAt)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
