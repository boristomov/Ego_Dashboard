import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Eraser, ImagePlus, Loader2, Pencil, Send, Trash2, Undo2, Upload, User, Users, X } from "lucide-react";
import { fetchClipBlobUrl, type MonitorClip } from "../../lib/monitorApi";
import { createFeedback, fetchRegistry, type FeedbackScope } from "../../lib/registryApi";
import type { Operator } from "../../lib/registry";

// Feedback from a Monitoring clip to the station screens.
//
// Pick the moment from a strip of frames across the 15 s snippet (or upload a
// picture), draw on it, write a note, and send it to the person who recorded
// the take, or to everyone. The station shows it between takes until it is
// acknowledged. With no clip (the "Team note" button) it is a team note with
// an optional uploaded picture.

const STRIP = 5;
const MAX_SIDE = 1280;
const MAX_BYTES = 560 * 1024;
const COLORS = ["#ef4444", "#facc15", "#22d3ee", "#ffffff"];

type Frame = { t: number; url: string };
type Tool = "pen" | "eraser";

export function FeedbackDialog({
  clip,
  onClose,
  onSent,
}: {
  clip: MonitorClip | null;
  onClose: () => void;
  onSent: () => void;
}) {
  const [frames, setFrames] = useState<Frame[]>([]);
  const [framesState, setFramesState] = useState<"idle" | "loading" | "error">(clip ? "loading" : "idle");
  const [framesError, setFramesError] = useState("");
  const [picked, setPicked] = useState<{ src: string; t: number | null } | null>(null);
  const [staff, setStaff] = useState<Operator[] | null>(null);
  const [staffError, setStaffError] = useState("");
  const [scope, setScope] = useState<FeedbackScope>(clip ? "person" : "team");
  const [operatorId, setOperatorId] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const annot = useRef<AnnotatorHandle>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !sending && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, sending]);

  // Staff, to name (or correct) who recorded the take.
  useEffect(() => {
    let live = true;
    fetchRegistry()
      .then((r) => {
        if (!live) return;
        const people = (r.operators || []).filter((o) => o.state !== "retired").sort((a, b) => a.name.localeCompare(b.name));
        setStaff(people);
        if (clip) {
          const byId = people.find((o) => o.id === clip.operatorId);
          const name = (clip.operator || "").trim().toLowerCase();
          const byName = name ? people.find((o) => o.name.toLowerCase() === name || o.code.toLowerCase() === name) : undefined;
          setOperatorId((byId || byName)?.id || "");
        }
      })
      .catch((e) => live && setStaffError(e instanceof Error ? e.message : String(e)));
    return () => {
      live = false;
    };
  }, [clip]);

  // The frame strip, from the clip's bytes (a canvas cannot read the presigned URL).
  useEffect(() => {
    if (!clip) return;
    let live = true;
    let blobUrl = "";
    (async () => {
      try {
        blobUrl = await fetchClipBlobUrl(clip.clipKey);
        const got = await sampleFrames(blobUrl, STRIP, clip.clip.durationSec ?? 15);
        if (!live) return;
        setFrames(got);
        setFramesState("idle");
      } catch (e) {
        if (!live) return;
        setFramesState("error");
        setFramesError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      live = false;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [clip]);

  const onUpload = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("That file is not an image");
      return;
    }
    setError("");
    setPicked({ src: URL.createObjectURL(file), t: null });
  };

  const person = useMemo(() => staff?.find((o) => o.id === operatorId) || null, [staff, operatorId]);
  const canSend = !sending && (message.trim() || picked) && (scope === "team" || !!operatorId);

  const send = async () => {
    if (!canSend) return;
    setSending(true);
    setError("");
    try {
      const image = picked && annot.current ? await annot.current.toJpeg() : null;
      const start = clip?.clip.startSec;
      const atSec = picked?.t != null ? (start != null ? start + picked.t : picked.t) : null;
      await createFeedback(
        {
          scope,
          operatorId: scope === "person" ? operatorId : null,
          message: message.trim(),
          takeId: clip?.takeId || null,
          clip: clip
            ? { indexKey: clip.indexKey, station: clip.station, task: clip.task, recordedAt: clip.recordedAt, atSec, operator: clip.operator }
            : undefined,
        },
        image,
      );
      onSent();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSending(false);
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Add feedback"
      className="fixed inset-0 z-[210] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
      onClick={() => !sending && onClose()}
    >
      <div
        className="relative flex max-h-full w-full max-w-4xl flex-col overflow-y-auto rounded-xl border border-border bg-panel shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-3">
          <div className="min-w-0">
            <div className="text-lg font-bold">{clip ? "Feedback on this take" : "Team note"}</div>
            {clip && (
              <div className="truncate text-sm text-text-muted">
                Station {clip.station ?? "?"} · {clip.task || "Untitled task"} · {clip.operator || "Unknown operator"} ·{" "}
                {new Date(clip.recordedAt).toLocaleString()}
              </div>
            )}
          </div>
          <button type="button" className="btn !px-2" onClick={onClose} disabled={sending} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="flex flex-col gap-4 p-5">
          {/* 1. The picture */}
          <section className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                {clip ? "Pick the moment (optional)" : "Picture (optional)"}
              </div>
              <label className="btn cursor-pointer !py-1 text-sm">
                <Upload size={14} /> Upload
                <input type="file" accept="image/*" className="hidden" onChange={(e) => onUpload(e.target.files?.[0])} />
              </label>
            </div>
            {clip && (
              <div className="grid grid-cols-5 gap-2">
                {framesState === "loading" &&
                  Array.from({ length: STRIP }, (_, i) => (
                    <div key={i} className="grid aspect-video place-items-center rounded-md bg-black/40 text-text-dim">
                      <Loader2 size={16} className="animate-spin" />
                    </div>
                  ))}
                {frames.map((f) => (
                  <button
                    key={f.t}
                    type="button"
                    onClick={() => setPicked({ src: f.url, t: f.t })}
                    className={`relative overflow-hidden rounded-md border-2 ${picked?.src === f.url ? "border-accent" : "border-transparent hover:border-border"}`}
                    title={`${f.t.toFixed(1)} s into the preview`}
                  >
                    <img src={f.url} alt="" className="block aspect-video w-full bg-black object-contain" />
                    <span className="absolute bottom-0.5 right-1 rounded bg-black/70 px-1 text-[0.7rem] text-white">{f.t.toFixed(1)}s</span>
                  </button>
                ))}
              </div>
            )}
            {framesState === "error" && (
              <div className="text-sm text-amber-300">Could not load frames from the preview ({framesError}). You can still upload a picture.</div>
            )}
            {picked ? (
              <Annotator ref={annot} src={picked.src} onClear={() => setPicked(null)} />
            ) : (
              <div className="flex items-center gap-2 rounded-lg border border-dashed border-border px-4 py-3 text-sm text-text-muted">
                <ImagePlus size={16} /> {clip ? "Click a frame above to draw on it, or upload a picture." : "Upload a picture to draw on it."}
              </div>
            )}
          </section>

          {/* 2. Who */}
          <section className="flex flex-col gap-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-text-muted">Send to</div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setScope("person")}
                className={`btn ${scope === "person" ? "!border-accent/50 !bg-accent/15 !text-accent-hover" : ""}`}
              >
                <User size={15} /> One person
              </button>
              <button
                type="button"
                onClick={() => setScope("team")}
                className={`btn ${scope === "team" ? "!border-accent/50 !bg-accent/15 !text-accent-hover" : ""}`}
              >
                <Users size={15} /> Whole team
              </button>
              {scope === "person" && (
                <select
                  value={operatorId}
                  onChange={(e) => setOperatorId(e.target.value)}
                  className="min-w-[14rem] rounded-md border border-border bg-panel-hover px-2 py-1.5 text-sm"
                  aria-label="Person"
                >
                  <option value="">{staff ? "Pick the person…" : "Loading staff…"}</option>
                  {(staff || []).map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name} ({o.code})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="text-sm text-text-muted">
              {scope === "person"
                ? person
                  ? `Shows only for ${person.name}, on whichever station they are logged in to, between takes, until they tap “Got it”.`
                  : clip
                    ? "Could not tell who recorded this take from the preview; pick them."
                    : "Pick the person."
                : "Shows on every station between takes; each person acknowledges it once. Team notes stop showing after 7 days."}
            </div>
            {staffError && <div className="text-sm text-red-300">Could not load staff: {staffError}</div>}
          </section>

          {/* 3. What */}
          <section className="flex flex-col gap-2">
            <div className="text-xs font-semibold uppercase tracking-wider text-text-muted">Message</div>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={1000}
              rows={3}
              placeholder={clip ? "e.g. A weight was left on the table while cleaning. Clear the table before you start." : "e.g. Take gloves off before calibrating."}
              className="w-full rounded-md border border-border bg-panel-hover px-3 py-2 text-sm"
            />
          </section>

          {error && <div className="rounded-lg border border-err/40 bg-err/10 px-3 py-2 text-sm text-red-200">{error}</div>}

          <div className="flex items-center justify-end gap-2">
            <button type="button" className="btn" onClick={onClose} disabled={sending}>
              Cancel
            </button>
            <button type="button" className="btn btn-accent" onClick={send} disabled={!canSend}>
              {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
              Send to {scope === "team" ? "the team" : person?.name || "person"}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Frames evenly across the clip, as small JPEG data URLs (the preview is 480 px wide). */
async function sampleFrames(src: string, n: number, fallbackDuration: number): Promise<Frame[]> {
  const v = document.createElement("video");
  v.muted = true;
  v.playsInline = true;
  v.preload = "auto";
  v.src = src;
  await new Promise<void>((resolve, reject) => {
    v.onloadeddata = () => resolve();
    v.onerror = () => reject(new Error("the preview could not be decoded"));
  });
  const dur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : fallbackDuration;
  const c = document.createElement("canvas");
  c.width = v.videoWidth || 480;
  c.height = v.videoHeight || 270;
  const ctx = c.getContext("2d")!;
  const out: Frame[] = [];
  for (let i = 0; i < n; i++) {
    const t = Math.min(dur - 0.05, ((i + 0.5) / n) * dur);
    await new Promise<void>((resolve) => {
      const done = () => {
        v.removeEventListener("seeked", done);
        resolve();
      };
      v.addEventListener("seeked", done);
      v.currentTime = t;
      window.setTimeout(done, 3000);
    });
    ctx.drawImage(v, 0, 0, c.width, c.height);
    out.push({ t: Math.round(t * 10) / 10, url: c.toDataURL("image/jpeg", 0.9) });
  }
  v.removeAttribute("src");
  v.load();
  return out;
}

// ---------------- Drawing on the picture ----------------

type AnnotatorHandle = { toJpeg: () => Promise<Blob> };

const Annotator = forwardRef<AnnotatorHandle, { src: string; onClear: () => void }>(function Annotator({ src, onClear }, ref) {
  const base = useRef<HTMLCanvasElement>(null);
  const ink = useRef<HTMLCanvasElement>(null);
  const [tool, setTool] = useState<Tool>("pen");
  const [color, setColor] = useState(COLORS[0]);
  const [ready, setReady] = useState(false);
  const history = useRef<ImageData[]>([]);
  const [undoable, setUndoable] = useState(0);
  const drawing = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    setReady(false);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.max(1, Math.round(img.naturalWidth * scale));
      const h = Math.max(1, Math.round(img.naturalHeight * scale));
      for (const c of [base.current, ink.current]) {
        if (!c) return;
        c.width = w;
        c.height = h;
      }
      base.current!.getContext("2d")!.drawImage(img, 0, 0, w, h);
      history.current = [];
      setUndoable(0);
      setReady(true);
    };
    img.src = src;
  }, [src]);

  useImperativeHandle(ref, () => ({
    toJpeg: async () => {
      const b = base.current!;
      const out = document.createElement("canvas");
      out.width = b.width;
      out.height = b.height;
      const ctx = out.getContext("2d")!;
      ctx.drawImage(b, 0, 0);
      ctx.drawImage(ink.current!, 0, 0);
      return encodeUnder(out, MAX_BYTES);
    },
  }));

  const lineWidth = () => {
    const c = ink.current!;
    const k = Math.max(c.width, c.height) / 480;
    return tool === "pen" ? 4 * k : 22 * k;
  };

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = ink.current!;
    const r = c.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * c.width, y: ((e.clientY - r.top) / r.height) * c.height };
  };

  const stroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const ctx = ink.current!.getContext("2d")!;
    ctx.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!ready) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const c = ink.current!;
    history.current = [...history.current.slice(-19), c.getContext("2d")!.getImageData(0, 0, c.width, c.height)];
    setUndoable(history.current.length);
    const p = point(e);
    drawing.current = p;
    stroke(p, { x: p.x + 0.01, y: p.y + 0.01 });
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const p = point(e);
    stroke(drawing.current, p);
    drawing.current = p;
  };
  const onUp = () => {
    drawing.current = null;
  };

  const undo = useCallback(() => {
    const prev = history.current.pop();
    if (prev) ink.current!.getContext("2d")!.putImageData(prev, 0, 0);
    setUndoable(history.current.length);
  }, []);

  const wipe = () => {
    const c = ink.current!;
    history.current = [...history.current.slice(-19), c.getContext("2d")!.getImageData(0, 0, c.width, c.height)];
    setUndoable(history.current.length);
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
  };

  const toolBtn = (active: boolean) => `btn !px-2 !py-1 ${active ? "!border-accent/50 !bg-accent/15 !text-accent-hover" : ""}`;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" className={toolBtn(tool === "pen")} onClick={() => setTool("pen")} title="Pen" aria-pressed={tool === "pen"}>
          <Pencil size={15} /> Pen
        </button>
        <button type="button" className={toolBtn(tool === "eraser")} onClick={() => setTool("eraser")} title="Eraser" aria-pressed={tool === "eraser"}>
          <Eraser size={15} /> Eraser
        </button>
        <span className="mx-1 h-5 w-px bg-border" />
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-label={`Colour ${c}`}
            onClick={() => {
              setColor(c);
              setTool("pen");
            }}
            className={`h-6 w-6 rounded-full border-2 ${color === c && tool === "pen" ? "border-white" : "border-transparent"}`}
            style={{ background: c }}
          />
        ))}
        <span className="mx-1 h-5 w-px bg-border" />
        <button type="button" className="btn !px-2 !py-1" onClick={undo} disabled={!undoable} title="Undo">
          <Undo2 size={15} />
        </button>
        <button type="button" className="btn !px-2 !py-1" onClick={wipe} title="Clear the drawing">
          Clear drawing
        </button>
        <button type="button" className="btn ml-auto !px-2 !py-1" onClick={onClear} title="Remove the picture">
          <Trash2 size={15} /> Remove picture
        </button>
      </div>
      <div className="relative mx-auto w-full max-w-3xl overflow-hidden rounded-lg border border-border bg-black">
        <canvas ref={base} className="block h-auto w-full" />
        <canvas
          ref={ink}
          className="absolute inset-0 h-full w-full touch-none"
          style={{ cursor: tool === "eraser" ? "cell" : "crosshair" }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        />
        {!ready && (
          <div className="absolute inset-0 grid place-items-center text-text-dim">
            <Loader2 className="animate-spin" />
          </div>
        )}
      </div>
    </div>
  );
});

/** JPEG under maxBytes: lower the quality, then the size. */
async function encodeUnder(canvas: HTMLCanvasElement, maxBytes: number): Promise<Blob> {
  let c = canvas;
  for (let shrink = 0; shrink < 4; shrink++) {
    for (const q of [0.88, 0.75, 0.6]) {
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= maxBytes) return blob;
    }
    const next = document.createElement("canvas");
    next.width = Math.max(1, Math.round(c.width * 0.75));
    next.height = Math.max(1, Math.round(c.height * 0.75));
    next.getContext("2d")!.drawImage(c, 0, 0, next.width, next.height);
    c = next;
  }
  throw new Error("the picture is too large even after shrinking it");
}
