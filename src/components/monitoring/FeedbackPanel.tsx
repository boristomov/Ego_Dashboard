import { useCallback, useEffect, useState } from "react";
import { Ban, CheckCircle2, ChevronDown, ChevronRight, Clock, ImageIcon, Loader2, MessageSquare, MessageSquarePlus, RefreshCw, User, Users } from "lucide-react";
import { feedbackImageUrl, listFeedback, retractFeedback, type FeedbackItem } from "../../lib/registryApi";
import { relativeAge } from "../../lib/stations";

// Feedback sent to the station screens, and who has acknowledged it.

const STATUS: Record<FeedbackItem["status"], { label: string; cls: string; Icon: typeof Clock }> = {
  open: { label: "Waiting", cls: "border-warn/50 bg-warn/15 text-amber-200", Icon: Clock },
  acknowledged: { label: "Acknowledged", cls: "border-ok/40 bg-ok/15 text-emerald-200", Icon: CheckCircle2 },
  expired: { label: "Expired", cls: "border-white/15 bg-black/30 text-text-muted", Icon: Clock },
  retracted: { label: "Retracted", cls: "border-white/15 bg-black/30 text-text-muted", Icon: Ban },
};

export function FeedbackPanel({ version, onTeamNote }: { version: number; onTeamNote: () => void }) {
  const [open, setOpen] = useState(true);
  const [items, setItems] = useState<FeedbackItem[] | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await listFeedback(30);
      setItems(r.items);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const id = window.setInterval(() => document.visibilityState === "visible" && load(), 60_000);
    return () => window.clearInterval(id);
  }, [load, version]);

  const waiting = items?.filter((i) => i.status === "open").length ?? 0;

  return (
    <div className="panel flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
        <button type="button" className="flex items-center gap-2 text-base font-semibold" onClick={() => setOpen((o) => !o)}>
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          <MessageSquare size={16} className="text-accent-hover" /> Feedback to stations
          {items && (
            <span className="text-sm font-normal text-text-muted">
              · {waiting} waiting · last 30 days
            </span>
          )}
        </button>
        <div className="flex items-center gap-2">
          <button type="button" className="btn !py-1 text-sm" onClick={load} disabled={loading} aria-label="Refresh feedback">
            {loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}
          </button>
          <button type="button" className="btn !py-1 text-sm" onClick={onTeamNote}>
            <Users size={14} /> Team note
          </button>
        </div>
      </div>
      {open && (
        <div className="border-t border-border">
          {error && <div className="px-4 py-3 text-sm text-red-300">Could not load feedback: {error}</div>}
          {items && items.length === 0 && (
            <div className="flex items-center gap-2 px-4 py-4 text-sm text-text-muted">
              <MessageSquarePlus size={15} /> No feedback yet. Use “Feedback” on a preview to send a note to whoever recorded it.
            </div>
          )}
          {items && items.length > 0 && (
            <ul className="max-h-[28rem] divide-y divide-border overflow-y-auto">
              {items.map((i) => (
                <FeedbackRow key={i.id} item={i} onChanged={load} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function FeedbackRow({ item, onChanged }: { item: FeedbackItem; onChanged: () => void }) {
  const [img, setImg] = useState<string | null>(null);
  const [imgOpen, setImgOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const st = STATUS[item.status] || STATUS.open;

  useEffect(() => () => {
    if (img) URL.revokeObjectURL(img);
  }, [img]);

  const showImage = async () => {
    setImgOpen((o) => !o);
    if (img || !item.image) return;
    try {
      setImg(await feedbackImageUrl(item.id));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const retract = async () => {
    if (!window.confirm("Retract this feedback? Stations stop showing it; it stays listed as retracted.")) return;
    setBusy(true);
    try {
      await retractFeedback(item.id);
      onChanged();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const who =
    item.scope === "team" ? (
      <span className="inline-flex items-center gap-1">
        <Users size={13} /> Team · {item.acks.filter((a) => a.operatorId).length}
        {item.audience ? ` of ${item.audience}` : ""} acknowledged
      </span>
    ) : (
      <span className="inline-flex items-center gap-1">
        <User size={13} /> {item.operatorName || item.operatorId} {item.operatorCode ? `(${item.operatorCode})` : ""}
      </span>
    );

  return (
    <li className="flex flex-col gap-1.5 px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold ${st.cls}`}>
          <st.Icon size={12} /> {st.label}
        </span>
        <span className="font-medium">{who}</span>
        <span className="text-text-muted">
          from {item.createdBy?.name || item.createdBy?.sub} · {relativeAge(Date.parse(item.createdAt))}
        </span>
        {item.clip && (
          <span className="text-text-muted">
            · Station {item.clip.station ?? "?"}
            {item.clip.task ? ` · ${item.clip.task}` : ""}
            {item.clip.recordedAt ? ` · recorded ${new Date(item.clip.recordedAt).toLocaleString()}` : ""}
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {item.image && (
            <button type="button" className="btn !px-2 !py-0.5 text-xs" onClick={showImage}>
              <ImageIcon size={13} /> {imgOpen ? "Hide" : "Picture"}
            </button>
          )}
          {item.status === "open" && (
            <button type="button" className="btn !px-2 !py-0.5 text-xs" onClick={retract} disabled={busy}>
              <Ban size={13} /> Retract
            </button>
          )}
        </div>
      </div>
      {item.message && <div className="whitespace-pre-wrap text-text">{item.message}</div>}
      {imgOpen && (
        <div className="max-w-md">
          {img ? <img src={img} alt="Feedback" className="w-full rounded-md border border-border" /> : <Loader2 size={16} className="animate-spin text-text-dim" />}
        </div>
      )}
      {item.acks.length > 0 && (
        <div className="text-xs text-text-muted">
          {item.acks
            .map(
              (a) =>
                `${a.operatorName || a.operatorCode || (a.operatorId ? a.operatorId : "Station (nobody logged in)")}${a.station ? ` on station ${a.station}` : ""}${a.at ? `, ${new Date(a.at).toLocaleString()}` : ""}`,
            )
            .join(" · ")}
        </div>
      )}
      {item.scope === "team" && item.expiresAt && item.status === "open" && (
        <div className="text-xs text-text-muted">Shows until {new Date(item.expiresAt).toLocaleDateString()}</div>
      )}
      {err && <div className="text-xs text-red-300">{err}</div>}
    </li>
  );
}
