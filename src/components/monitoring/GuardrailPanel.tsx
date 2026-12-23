import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, CircleHelp, Hand, Loader2, RefreshCw, XCircle } from "lucide-react";
import { fetchGuardrailFrames, fetchGuardrailStops, type GuardrailStop } from "../../lib/monitorApi";
import { getGuardrailVerdicts, setGuardrailVerdict, type GuardrailVerdict, type GuardrailVerdictValue } from "../../lib/registryApi";
import { relativeAge } from "../../lib/stations";

// Takes the recorder's hands-left guardrail discarded, with the frames that
// decided it, for a Dev or Lead to judge: was it fair? The answers measure the
// guardrail (a take ends only on proof a hand went >= 50% out of the frame and
// stayed gone; the take is discarded and only these frames are kept).

const FRAMES: { name: string; label: string }[] = [
  { name: "crossing", label: "Crossing the edge" },
  { name: "halfOut", label: "Last seen, half or more out" },
  { name: "trigger", label: "Gone: take discarded" },
];

const VERDICT: Record<GuardrailVerdictValue | "open", { label: string; cls: string; Icon: typeof CheckCircle2 }> = {
  fair: { label: "Fair", cls: "border-ok/40 bg-ok/15 text-emerald-200", Icon: CheckCircle2 },
  not_fair: { label: "Not fair", cls: "border-err/50 bg-err/20 text-red-200", Icon: XCircle },
  open: { label: "To review", cls: "border-warn/50 bg-warn/15 text-amber-200", Icon: CircleHelp },
};

export function GuardrailPanel() {
  const [open, setOpen] = useState(true);
  const [stops, setStops] = useState<GuardrailStop[] | null>(null);
  const [verdicts, setVerdicts] = useState<Record<string, GuardrailVerdict>>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [s, v] = await Promise.all([fetchGuardrailStops(7), getGuardrailVerdicts().catch(() => ({ verdicts: {} }))]);
      setStops(s.stops);
      setVerdicts(v.verdicts || {});
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(() => document.visibilityState === "visible" && load(), 120_000);
    return () => window.clearInterval(id);
  }, [load]);

  const toReview = stops?.filter((s) => !verdicts[s.key]).length ?? 0;
  const unfair = stops?.filter((s) => verdicts[s.key]?.verdict === "not_fair").length ?? 0;

  return (
    <div className="panel flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button type="button" className="flex items-center gap-2 text-base font-semibold" onClick={() => setOpen((o) => !o)}>
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          <Hand size={16} className="text-accent-hover" /> Guardrail discards
          {stops && (
            <span className="text-sm font-normal text-text-muted">
              · {stops.length} in the last 7 days · {toReview} to review{unfair ? ` · ${unfair} not fair` : ""}
            </span>
          )}
        </button>
        <button type="button" className="btn !py-1 text-sm" onClick={load} disabled={loading} aria-label="Refresh guardrail discards">
          {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
        </button>
      </div>
      {open && (
        <div className="border-t border-border">
          {error && <div className="px-4 py-3 text-sm text-red-300">Could not load guardrail discards: {error}</div>}
          {stops && stops.length === 0 && (
            <div className="px-4 py-4 text-sm text-text-muted">
              No take was discarded by the guardrail in the last 7 days. A take is discarded only when a hand is seen
              at least half out of the frame and stays gone; only the frames that decided it are kept, here for 7 days
              and in _guardrail/ for good.
            </div>
          )}
          {stops && stops.length > 0 && (
            <ul className="max-h-[40rem] divide-y divide-border overflow-y-auto">
              {stops.map((s) => (
                <StopRow key={s.key} stop={s} verdict={verdicts[s.key]}
                  onVerdict={(v) => setVerdicts((all) => {
                    const next = { ...all };
                    if (v) next[s.key] = v; else delete next[s.key];
                    return next;
                  })} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function StopRow({ stop, verdict, onVerdict }: {
  stop: GuardrailStop;
  verdict?: GuardrailVerdict;
  onVerdict: (v: GuardrailVerdict | null) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [frames, setFrames] = useState<Record<string, string> | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const v = VERDICT[verdict?.verdict || "open"];

  const toggle = async () => {
    setExpanded((e) => !e);
    if (frames) return;
    try {
      setFrames(await fetchGuardrailFrames(stop.framesKey));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const judge = async (value: GuardrailVerdictValue | null) => {
    setBusy(true);
    setErr("");
    try {
      const r = await setGuardrailVerdict(stop.key, value, value ? note.trim() || undefined : undefined);
      onVerdict(r.verdict);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const last = stop.track?.[stop.track.length - 1];
  return (
    <li className="px-4 py-3">
      <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left" onClick={toggle}>
        {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${v.cls}`}>
          <v.Icon size={12} /> {v.label}
        </span>
        <span className="text-sm font-medium">Station {stop.station ?? "?"}</span>
        <span className="text-sm text-text-muted">{stop.operator || "—"} · {stop.task || "—"}</span>
        <span className="ml-auto text-xs text-text-muted tabular-nums">{relativeAge(stop.at * 1000)}</span>
        <span className="w-full pl-6 text-sm text-text-muted">
          {stop.reason} · {Math.floor(stop.takeS / 60)}:{String(Math.floor(stop.takeS % 60)).padStart(2, "0")} into the take
        </span>
      </button>
      {expanded && (
        <div className="mt-3 flex flex-col gap-3 pl-6">
          <div className="grid gap-2 md:grid-cols-3">
            {FRAMES.map((f) => (
              <figure key={f.name} className="flex flex-col gap-1">
                {frames?.[f.name] ? (
                  <img src={frames[f.name]} alt={f.label} className="w-full rounded-md border border-border" />
                ) : (
                  <div className="flex aspect-video items-center justify-center rounded-md border border-border bg-black/30 text-xs text-text-muted">
                    {frames ? "frame not kept" : <Loader2 size={14} className="animate-spin" />}
                  </div>
                )}
                <figcaption className="text-xs text-text-muted">{f.label}</figcaption>
              </figure>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-text-muted tabular-nums">
            <span>Edge: <span className="text-text">{stop.side}</span></span>
            <span>Out of frame: <span className="text-text">{Math.round(stop.out * 100)}%</span></span>
            <span>Moved out: <span className="text-text">{stop.travel.toFixed(2)}</span> of the frame</span>
            <span>Gone: <span className="text-text">{stop.goneS.toFixed(1)} s</span></span>
            {stop.hand && <span>Hand: <span className="text-text">{stop.hand === "L" ? "left" : "right"}</span></span>}
            {last?.presence != null && <span>Tracker confidence: <span className="text-text">{last.presence.toFixed(2)}</span></span>}
            {stop.takeId
              ? <span>Take: <span className="text-text">{stop.takeId}</span></span>
              : stop.session && <span>Session: <span className="text-text">{stop.session}</span> (discarded)</span>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="input-base min-w-[16rem] flex-1 !py-1 text-sm"
              placeholder="Note (optional): what the frames show"
              value={note}
              maxLength={500}
              onChange={(e) => setNote(e.target.value)}
            />
            <button type="button" className="btn !py-1 text-sm" disabled={busy} onClick={() => judge("fair")}>
              <CheckCircle2 size={14} /> Fair
            </button>
            <button type="button" className="btn !py-1 text-sm" disabled={busy} onClick={() => judge("not_fair")}>
              <XCircle size={14} /> Not fair
            </button>
            {verdict && (
              <button type="button" className="btn !py-1 text-sm" disabled={busy} onClick={() => judge(null)}>
                Clear
              </button>
            )}
          </div>
          {verdict && (
            <div className="text-xs text-text-muted">
              {VERDICT[verdict.verdict].label} · {verdict.by} · {relativeAge(Date.parse(verdict.at))}
              {verdict.note ? ` · “${verdict.note}”` : ""}
            </div>
          )}
          {err && <div className="text-sm text-red-300">{err}</div>}
        </div>
      )}
    </li>
  );
}
