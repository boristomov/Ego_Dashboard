// ego-projects — client project deliveries for the dashboard's Data Browser.
//
// WHAT IT SERVES
//
// A project is a folder under projects/<id>/ in the processed bucket: one
// folder per recording with the files packaged for that client, and an
// index.json describing them (written by scripts/wirestock_publish.py in
// EgocentricRecordingPipeline). This Worker lets the people allowed to see a
// project read its index and open its files, and nobody else.
//
//   GET  /auth/params              salt + iterations for the client's proof
//   POST /auth {user, proof}       client sign-in -> token naming its projects
//   GET  /projects                 the projects the caller may open
//   GET  /projects/<id>            the project's index.json, plus a file grant; clients see
//                                  only projects/<id>/delivery.json's clips, without checks
//   GET  /file?p=<id>&k=<key>&g=<grant>[&dl=1]
//                                  302 to a presigned URL for that one file
//   POST /projects/<id>/delete {item}
//   POST /projects/<id>/relabel {item, task} | {items: [...], site}   (admins; site: one or many at once)
//                                  admins: delete one recording from the raw
//                                  bucket and the project (see deleteRecording)
//
// WHO
//
// Admins: the registry Worker's session token (same SESSION_SECRET), every
// project. Clients: an account in PROJECT_CLIENTS, only the projects listed
// for it. Client tokens are signed with CLIENT_TOKEN_SECRET, never with
// SESSION_SECRET, so a client token is worthless to the registry and the
// monitoring Workers (both accept any SESSION_SECRET token as an admin).
//
// The password check follows infra/registry-api: the browser derives
// PBKDF2(password, CLIENT_PROOF_SALT, 310k) and sends that; the Worker hashes
// it once with SHA-256 and compares to PROJECT_CLIENTS (free-plan CPU budget).
//
// FILES
//
// Videos and images are fetched by <video>/<img>/window.open, which cannot send
// an Authorization header, so /projects/<id> hands out a grant: an HMAC over
// the project id and an expiry. /file accepts a key only inside that project's
// folder and answers with a presigned S3 URL; the Worker never proxies bytes.
//
// SETUP: see README.md. Secrets / vars:
//   AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY  read-only key (iam-policy.json)
//   AWS_REGION            us-west-2
//   PROJECTS_BUCKET       egodata-processed-prod-854929212137-us-west-2-an
//   SESSION_SECRET        identical to ego-registry's (admins)
//   CLIENT_TOKEN_SECRET   random, this Worker's own (client tokens and grants)
//   CLIENT_PROOF_SALT     random hex (public; the browser needs it)
//   PROJECT_CLIENTS       {"<email>": {"proof": "<sha256 hex>", "name": "...", "projects": ["wirestock"]}}
//   PROJECTS              optional, {"wirestock": "Wirestock", ...}; default below
//   PROJECT_ACCESS        optional, {"wirestock-my": "wirestock"}: a project open to
//                         every client of another; default below
//   ALLOWED_ORIGIN        https://egodash.aithoth.com
//   RAW_BUCKET            egodata-raw-prod-854929212137-us-west-2-an; without
//                         it the Worker only reads
//   DELETE_AWS_ACCESS_KEY_ID, DELETE_AWS_SECRET_ACCESS_KEY
//                         optional separate key for deletes; otherwise the
//                         main key needs iam-delete-policy.json too

const ALG = "AWS4-HMAC-SHA256";
const TOKEN_TTL_S = 12 * 3600;
const GRANT_TTL_S = 6 * 3600;
// Long enough to watch or download a large file over a slow link.
const FILE_URL_TTL_S = 6 * 3600;
const MAX_INDEX_BYTES = 8 << 20;
const DEFAULT_PROJECTS = { wirestock: "Wirestock", "wirestock-my": "Wirestock MY", samples: "Sample data" };
// Wirestock MY (the Malaysia collection, from 26 Nov 2026) is open to exactly the
// clients who may open Wirestock, so PROJECT_CLIENTS needs no edit for it.
const DEFAULT_ACCESS = { "wirestock-my": "wirestock" };
const ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const KEY_RE = /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+){0,4}$/;

const encoder = new TextEncoder();

function uriEncode(str) {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function hex(bytes) {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(data) {
  return hex(await crypto.subtle.digest("SHA-256", typeof data === "string" ? encoder.encode(data) : data));
}

async function hmac(key, str) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, encoder.encode(str)));
}

async function signingKey(secret, dateStamp, region) {
  let k = await hmac(encoder.encode("AWS4" + secret), dateStamp);
  for (const part of [region, "s3", "aws4_request"]) k = await hmac(k, part);
  return k;
}

function canonicalQuery(query) {
  return Object.keys(query)
    .sort()
    .map((k) => `${uriEncode(k)}=${uriEncode(query[k])}`)
    .join("&");
}

/** SigV4 GET, header-signed or presigned. Same signer as infra/monitoring, tested the same way. */
export async function signGet(opts) {
  return signS3({ ...opts, method: "GET" });
}

/**
 * SigV4 for one S3 request. `body` (a string) is hashed into the signature;
 * `headers` are extra headers to sign and send (lower-case names).
 * presignSeconds makes a query-signed URL instead (GET only).
 */
export async function signS3({
  method = "GET", bucket, region, key = "", query = {}, headers: extra = {}, body,
  accessKeyId, secretAccessKey, presignSeconds = 0, now = new Date(),
  host = `${bucket}.s3.${region}.amazonaws.com`,
}) {
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const path = "/" + key.split("/").map(uriEncode).join("/");
  const payloadHash = body === undefined ? "UNSIGNED-PAYLOAD" : await sha256Hex(body);
  let q = { ...query };
  let signedHeaders;
  let canonicalHeaders;
  let sent = {};
  if (presignSeconds) {
    q = {
      ...q,
      "X-Amz-Algorithm": ALG,
      "X-Amz-Credential": `${accessKeyId}/${scope}`,
      "X-Amz-Date": amzDate,
      "X-Amz-Expires": String(presignSeconds),
      "X-Amz-SignedHeaders": "host",
    };
    signedHeaders = "host";
    canonicalHeaders = `host:${host}\n`;
  } else {
    sent = { ...extra, "x-amz-content-sha256": payloadHash, "x-amz-date": amzDate };
    const names = ["host", ...Object.keys(sent)].sort();
    const value = (n) => (n === "host" ? host : String(sent[n]).trim());
    signedHeaders = names.join(";");
    canonicalHeaders = names.map((n) => `${n}:${value(n)}\n`).join("");
  }
  const cq = canonicalQuery(q);
  const canonicalRequest = [method, path, cq, canonicalHeaders, signedHeaders, payloadHash].join("\n");
  const stringToSign = [ALG, amzDate, scope, await sha256Hex(canonicalRequest)].join("\n");
  const signature = hex(await hmac(await signingKey(secretAccessKey, dateStamp, region), stringToSign));
  if (presignSeconds) return { url: `https://${host}${path}?${cq}&X-Amz-Signature=${signature}` };
  return {
    url: `https://${host}${path}${cq ? "?" + cq : ""}`,
    headers: {
      ...sent,
      Authorization: `${ALG} Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

function creds(env) {
  return {
    bucket: env.PROJECTS_BUCKET,
    region: env.AWS_REGION,
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
  };
}

/**
 * The key granted iam-delete-policy.json: a separate DELETE_* key if set,
 * otherwise the main key with that policy attached as well.
 */
function deleteCreds(env, bucket) {
  const own = env.DELETE_AWS_ACCESS_KEY_ID && env.DELETE_AWS_SECRET_ACCESS_KEY;
  return {
    bucket,
    region: env.AWS_REGION,
    accessKeyId: own ? env.DELETE_AWS_ACCESS_KEY_ID : env.AWS_ACCESS_KEY_ID,
    secretAccessKey: own ? env.DELETE_AWS_SECRET_ACCESS_KEY : env.AWS_SECRET_ACCESS_KEY,
  };
}

// ---------------------------------------------------------------------------
// Tokens and grants
// ---------------------------------------------------------------------------

function b64urlDecode(str) {
  const p = str.replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(p + "=".repeat((4 - (p.length % 4)) % 4)), (c) => c.charCodeAt(0));
}

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function mint(claims, secret) {
  const payload = b64url(encoder.encode(JSON.stringify(claims)));
  return `${payload}.${b64url(await hmac(encoder.encode(secret), payload))}`;
}

/** The claims of a token signed with `secret`, or null (bad signature, expired, malformed). */
export async function verify(token, secret, nowMs = Date.now()) {
  if (!token || !secret) return null;
  const [payload, sig] = String(token).split(".");
  if (!payload || !sig) return null;
  if (!timingSafeEqual(sig, b64url(await hmac(encoder.encode(secret), payload)))) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
    if (!claims || !claims.exp || claims.exp * 1000 < nowMs) return null;
    return claims;
  } catch {
    return null;
  }
}

// Projects are created in Data operations and live in the registry
// (`projects[]` in _registry/registry.json, read with the read key). The list
// is cached for a minute; until a read succeeds, or if the registry cannot be
// read, the built-in list (or PROJECTS) stands in, so nothing goes dark.
const REGISTRY_TTL_MS = 60 * 1000;
let registryCache = { at: 0, projects: null };

export function projectsFromRegistry(list) {
  const out = {};
  for (const p of list || []) {
    if (p && ID_RE.test(p.id || "") && p.state !== "draft") out[p.id] = p;
  }
  return out;
}

async function refreshProjects(env, nowMs = Date.now()) {
  if (!env.RAW_BUCKET || nowMs - registryCache.at < REGISTRY_TTL_MS) return;
  registryCache.at = nowMs;
  try {
    const res = await s3Fetch({ ...creds(env), bucket: env.RAW_BUCKET }, { key: env.REGISTRY_KEY || "_registry/registry.json" });
    const doc = JSON.parse(await res.text());
    registryCache.projects = projectsFromRegistry(doc.projects);
    registryCache.operators = (doc.operators || []).map((o) => ({ id: o.id, name: o.name, code: o.code, site: o.site, state: o.state, stationIds: o.stationIds || [] }));
  } catch {
    /* keep the last good list */
  }
}

/** The registry record of a project, when there is one. */
function projectRecord(id) {
  return registryCache.projects?.[id] || null;
}

function projects(env) {
  let base;
  try {
    base = env.PROJECTS ? JSON.parse(env.PROJECTS) : DEFAULT_PROJECTS;
  } catch {
    base = DEFAULT_PROJECTS;
  }
  const fromRegistry = Object.fromEntries(Object.entries(registryCache.projects || {}).map(([id, p]) => [id, p.name]));
  return { ...base, ...fromRegistry };
}

function sameAccess(env) {
  try {
    return env.PROJECT_ACCESS ? JSON.parse(env.PROJECT_ACCESS) : DEFAULT_ACCESS;
  } catch {
    return DEFAULT_ACCESS;
  }
}

/** A client's projects: the ones it lists, plus any project open to the clients of one of those. Pure, for the self-test. */
export function clientProjects(listed, all, access) {
  const own = (listed || []).filter((p) => all.includes(p));
  const extra = all.filter((p) => !own.includes(p) && access[p] && own.includes(access[p]));
  return [...own, ...extra];
}

function clients(env) {
  try {
    return JSON.parse(env.PROJECT_CLIENTS || "{}");
  } catch {
    return {};
  }
}

/** Mirrors parseViewAs() in infra/registry-api/worker.js: a Dev's read-only "View as". */
export function parseViewAs(value) {
  if (!value) return null;
  const q = new URLSearchParams(String(value));
  const role = q.get("role");
  if (!["lead", "client", "operator", "public"].includes(role)) return null;
  const op = (q.get("op") || "").trim() || null;
  const projects = (q.get("projects") || "").split(",").map((x) => x.trim()).filter(Boolean);
  return { role, op, projects };
}

/**
 * Who is calling: { who, admin, projects } or null. A registry token makes an
 * admin; a client token only ever names its own projects, re-checked against
 * PROJECT_CLIENTS so removing a client or a project takes effect at once.
 */
export async function caller(request, env, nowMs = Date.now()) {
  const m = /^Bearer\s+(.+)$/i.exec(request.headers.get("authorization") || "");
  if (!m) return null;
  const all = Object.keys(projects(env));
  const t = await verify(m[1], env.SESSION_SECRET, nowMs);
  if (t?.sub && !t.kind) {
    // Registry tokens carry the account's role. Devs and Leads see every
    // project; a client account its own (signed into the token); an operator
    // none. Tokens minted before roles existed were all admins.
    // A Lead or Dev who also records is linked to their person in Staff (t.op).
    // A Dev may look through another role's eyes ("View as"): only ever narrower.
    const view = t.role === "dev" ? parseViewAs(request.headers.get("x-view-as")) : null;
    if (view) {
      if (view.role === "public") return null;
      if (view.role === "lead") return { who: t.sub, admin: true, projects: all, operator: view.op, viewAs: true };
      if (view.role === "client") return { who: t.sub, admin: false, projects: clientProjects(view.projects, all, sameAccess(env)), viewAs: true };
      return { who: t.sub, admin: false, projects: [], operator: view.op, viewAs: true };
    }
    if (!t.role || t.role === "dev" || t.role === "lead") return { who: t.sub, admin: true, projects: all, operator: t.op || null };
    if (t.role === "client") return { who: t.sub, admin: false, projects: clientProjects(t.projects, all, sameAccess(env)) };
    // An operator opens no project; only their own performance (/stats/me).
    if (t.role === "operator") return { who: t.sub, admin: false, projects: [], operator: t.op || null };
    return null;
  }
  if (env.CLIENT_TOKEN_SECRET === env.SESSION_SECRET) return null;
  const c = await verify(m[1], env.CLIENT_TOKEN_SECRET, nowMs);
  if (c?.kind !== "project-client") return null;
  const account = clients(env)[c.sub];
  if (!account) return null;
  return { who: c.sub, admin: false, projects: clientProjects(account.projects, all, sameAccess(env)) };
}

/**
 * A raw-bucket key the grant for `project` may open: `raw:<rel>` names
 * p/<project>/<rel> (a take recorded for the project). Pure, for the self-test.
 */
export function rawKey(project, rel) {
  if (!ID_RE.test(project || "")) return null;
  const k = String(rel || "").replace(/^raw:/, "");
  if (!KEY_RE.test(k) || k.split("/").some((p) => p === "." || p === "..")) return null;
  return `p/${project}/${k}`;
}

/** A key the grant for `project` may open: inside projects/<project>/, no tricks. Pure, for the self-test. */
export function fileKey(project, rel) {
  if (!ID_RE.test(project || "")) return null;
  let k = String(rel || "");
  const base = `projects/${project}/`;
  if (k.startsWith(base)) k = k.slice(base.length);
  if (!KEY_RE.test(k) || k.split("/").some((p) => p === "." || p === "..")) return null;
  return base + k;
}

// ---------------------------------------------------------------------------
// Take cards from the stations (take.json): new takes in minutes
// ---------------------------------------------------------------------------
//
// A station writes <rawPrefix>take.json within seconds of a take stopping
// (upload "pending") and rewrites it when the upload completes. Opening a
// project lists the cards of its last CARD_DAYS days under p/<id>/<date>/,
// turns new or changed ones into index entries, shows them at once, and
// writes them into index.json in the background (If-Match, so a publisher
// writing at the same moment wins and the next visit retries).

const CARD_DAYS = 7;
const CARD_FETCH_MAX = 10;      // card reads per page load: the free plan allows 50 subrequests in all
const FILE_LABEL = {
  "left.mp4": "Left eye video",
  "right.mp4": "Right eye video",
  "recording.svo2": "Stereo recording (SVO2)",
  "audio.flac": "Audio",
  "imu.csv": "IMU",
  "frames.csv": "Frame timestamps",
  "calibration.json": "Camera calibration",
  "metadata.json": "Take metadata",
  "monitor_clip.webm": "Preview clip",
  "thumb.jpg": "Thumbnail",
};

// Bumped when cardEntry reads a new card field: entries built by an older
// Worker are read again (CARD_FETCH_MAX per page load) even if the card itself
// has not changed. 2: integrity.
const CARD_SCHEMA = 2;
const INTEGRITY_TOP_GAPS = 5;

/**
 * What a take's delivered video holds (the recorder's video_integrity block, from
 * frames.csv): frames missing per eye, split into never captured vs captured but
 * not written, the gap-length histogram and the longest gaps. Trimmed for the
 * index. Pure, for the self-test.
 */
export function compactIntegrity(v) {
  if (!v || typeof v !== "object" || !v.eyes) return null;
  const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : null);
  const eye = (e) => e && {
    writtenFrames: num(e.writtenFrames), expectedFrames: num(e.expectedFrames),
    missingFrames: num(e.missingFrames), missingPct: num(e.missingPct),
    missingCapture: num(e.missingCapture), missingWriter: num(e.missingWriter),
    gapCount: num(e.gapCount), maxGapMs: num(e.maxGapMs),
    histogram: (Array.isArray(e.histogram) ? e.histogram : []).map((h) => ({
      label: String(h.label), maxMs: h.maxMs ?? null, gaps: num(h.gaps) || 0, frames: num(h.frames) || 0,
      capture: num(h.capture) || 0, writer: num(h.writer) || 0 })),
    topGaps: (Array.isArray(e.topGaps) ? e.topGaps : []).slice(0, INTEGRITY_TOP_GAPS).map((g) => ({
      t: num(g.t), ms: num(g.ms), missing: num(g.missing), capture: num(g.capture), writer: num(g.writer) })),
  };
  return {
    v: num(v.v), fps: num(v.fps), spanSec: num(v.spanSec), expectedFrames: num(v.expectedFrames),
    missingFrames: num(v.missingFrames), missingPct: num(v.missingPct), maxGapMs: num(v.maxGapMs),
    eyes: { left: eye(v.eyes.left) || null, right: eye(v.eyes.right) || null },
  };
}

/** A station's take card as an index entry (the ProjectClip shape). Pure, for the self-test. */
export function cardEntry(project, card, etag, modified, present = null) {
  const base = `p/${project}/`;
  const rel = String(card.rawPrefix || "").startsWith(base) ? card.rawPrefix.slice(base.length).replace(/\/+$/, "") : null;
  if (!rel || !card.takeId) return null;
  const files = (card.files || []).filter((f) => f && f.name);
  // `present`: the file names in the take's folder right now. A card is written at
  // Stop, before its files arrive, so its own list says nothing about them yet.
  const has = (n) => files.some((f) => f.name === n) || !!present?.has(n);
  const status = (c) => c.status || (c.ok === true ? "pass" : c.ok === false ? "fail" : "na");
  return {
    clip_id: card.takeId,
    session: card.takeId,
    station: card.station != null ? String(card.station) : null,
    task_name: card.task?.name || "Unknown task",
    duration_s: Number(card.durationSec) || 0,
    start_time_utc: card.startedAt || null,
    resolution: card.video?.resolution || "",
    fps: card.video?.fps ?? null,
    capture_format: card.video?.format || null,
    checks: (card.checks || []).map((c) => {
      const st = status(c);
      return { id: c.id, ok: st === "pass" ? true : st === "fail" ? false : null, status: st, value: c.value, limit: c.limit ?? undefined, note: c.note };
    }),
    checks_passed: card.verdict ? card.verdict !== "fail" : null,
    verdict: card.verdict || null,
    upload: card.upload || "pending",
    prefix: `raw:${rel}`,
    raw_prefix: null,
    thumb: !present || has("thumb.jpg") ? `raw:${rel}/thumb.jpg` : null,
    preview: has("monitor_clip.webm") ? `raw:${rel}/monitor_clip.webm` : null,
    files: files.map((f) => ({ name: f.name, label: FILE_LABEL[f.name] || f.name, bytes: Number(f.size) || 0 })),
    qa: {
      site: card.site || null,
      operator: card.operator?.name || null,
      stopped_by: card.stoppedBy?.source ? card.stoppedBy : null,
      brightness: card.brightness?.mean ?? null,
      checked_at: card.builtAt || null,
    },
    operator_id: card.operator?.id || null,
    hands: card.hands || null,
    calibration: card.calibration || null,
    integrity: compactIntegrity(card.integrity),
    project_version: card.projectVersion ?? null,
    source: "card",
    card_schema: CARD_SCHEMA,
    card_etag: etag || null,
    card_modified: modified || null,
  };
}

/** Merge card entries into an index (by clip_id), keeping a relabel made in the browser. Pure, for the self-test. */
export function mergeCards(index, entries) {
  const list = [...(index.clips || [])];
  const at = new Map(list.map((e, i) => [e.clip_id, i]));
  for (const e of entries) {
    const i = at.get(e.clip_id);
    if (i == null) {
      at.set(e.clip_id, list.length);
      list.push(e);
    } else if (list[i].source === "card" || !list[i].source) {
      // A packaged clip of the same take (published later) wins; a card only
      // updates a card.
      if (list[i].source === "card") list[i] = keepCorrections(list[i], e);
    }
  }
  list.sort((a, b) => String(b.start_time_utc || "").localeCompare(String(a.start_time_utc || "")));
  return { ...index, clips: list };
}

/** The take.json keys of a project's last few days, with their ETags. */
async function recentCards(env, project) {
  const c = { ...creds(env), bucket: env.RAW_BUCKET };
  const days = await listObjects(c, `p/${project}/`, "/", 2);
  const dates = days.prefixes.map((p) => p.slice(`p/${project}/`.length, -1)).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)).sort().slice(-CARD_DAYS);
  const lists = await Promise.all(dates.map((d) => listObjects(c, `p/${project}/${d}/`, null, 3)));
  const all = lists.flatMap((l) => l.objects);
  const names = new Map();
  for (const o of all) {
    const [take, file] = o.key.split("/").slice(-2);
    if (!names.has(take)) names.set(take, new Set());
    names.get(take).add(file);
  }
  return all
    .filter((o) => o.key.endsWith("/take.json"))
    .map((o) => ({ ...o, present: names.get(o.key.split("/").slice(-2, -1)[0]) }))
    .sort((a, b) => b.modified.localeCompare(a.modified));
}

/** A stored card entry whose thumbnail or preview has arrived (or was never there), corrected; null if right. Pure. */
export function cardMedia(entry, present) {
  if (!entry || !present || !String(entry.prefix || "").startsWith("raw:")) return null;
  const thumb = present.has("thumb.jpg") ? `${entry.prefix}/thumb.jpg` : null;
  const preview = present.has("monitor_clip.webm") ? `${entry.prefix}/monitor_clip.webm` : null;
  return (entry.thumb ?? null) === thumb && (entry.preview ?? null) === preview ? null : { ...entry, thumb, preview };
}

/** New or changed cards as index entries (newest first, capped), or [] when the raw bucket is not readable. */
async function freshCardEntries(env, project, index) {
  if (!env.RAW_BUCKET) return [];
  let cards;
  try {
    cards = await recentCards(env, project);
  } catch {
    return [];
  }
  const known = new Map((index.clips || []).filter((e) => e.source === "card").map((e) => [e.clip_id, e]));
  // A take deleted in the browser whose station uploads it (again) afterwards:
  // its tombstone keeps it out. One listing, only when there is a new card.
  const isNew = (o) => !known.get(o.key.split("/").slice(-2, -1)[0]);
  if (cards.some(isNew)) {
    try {
      const gone = new Set((await listObjects({ ...creds(env), bucket: env.RAW_BUCKET }, `_deleted/p/${project}/`, null, 2)).objects.map((o) => o.key));
      cards = cards.filter((o) => !isNew(o) || !gone.has(`_deleted/${o.key.replace(/\/take\.json$/, "")}.json`));
    } catch {
      // unreadable: show the card rather than hide a take
    }
  }
  // Thumbnails and previews that arrived after the card: known from the listing, no reads needed.
  const media = cards
    .map((o) => ({ e: known.get(o.key.split("/").slice(-2, -1)[0]), o }))
    .filter(({ e, o }) => e && e.card_etag === o.etag)
    .map(({ e, o }) => cardMedia(e, o.present))
    .filter(Boolean);
  const todo = cards.filter((o) => {
    const e = known.get(o.key.split("/").slice(-2, -1)[0]);
    return !e || e.card_etag !== o.etag || (e.card_schema || 1) < CARD_SCHEMA;
  });
  // Changed cards first, then entries an older Worker built.
  todo.sort((a, b) => Number(!!known.get(a.key.split("/").slice(-2, -1)[0])) - Number(!!known.get(b.key.split("/").slice(-2, -1)[0])));
  const c = { ...creds(env), bucket: env.RAW_BUCKET };
  const out = await Promise.all(
    todo.slice(0, CARD_FETCH_MAX).map(async (o) => {
      try {
        const res = await s3Fetch(c, { key: o.key });
        return cardEntry(project, await res.json(), o.etag, o.modified, o.present);
      } catch {
        return null;
      }
    }),
  );
  const read = out.filter(Boolean);
  const ids = new Set(read.map((e) => e.clip_id));
  return [...media.filter((e) => !ids.has(e.clip_id)), ...read];
}

// ---------------------------------------------------------------------------
// Playable copies of station takes' left-eye video
// ---------------------------------------------------------------------------
//
// The data browser plays a station take's full left.mp4 from the raw bucket,
// but the raw bucket moves objects over 10 MB to Deep Archive 30 days after
// they are written, and nothing can stream from there. So each station take's
// left.mp4 is also copied (server-side CopyObject, no bytes through the
// Worker) to projects/<id>/play/<date>/<takeId>/left.mp4 in the processed
// bucket, which uses Intelligent-Tiering and never archives. /file serves that
// copy when it exists. A cron run checks today, yesterday and two older days in
// turn and copies at most PLAY_COPY_MAX files (about 15 subrequests in all), so
// the whole window is covered every few hours. Page loads never copy: they are
// close to the 50-subrequest limit already.

const PLAY_COPY_DAYS = 28;       // look back this far: well inside the 30-day archive
const PLAY_DAYS_PER_RUN = 4;     // today, yesterday and two older days in turn
const PLAY_COPY_MAX = 3;         // CopyObject calls per run
const PLAY_REL_RE = /^(\d{4}-\d\d-\d\d)\/([A-Za-z0-9][A-Za-z0-9_.-]{2,80})\/left\.mp4$/;

/** The processed-bucket key of a station take's playable copy, from its raw key relative to p/<id>/. Pure, for the self-test. */
export function playKey(project, rel) {
  if (!ID_RE.test(project || "")) return null;
  const r = String(rel || "").replace(/^raw:/, "");
  return PLAY_REL_RE.test(r) ? `projects/${project}/play/${r}` : null;
}

/** Which day folders this run lists: the newest two, then the next older ones after the cursor. Pure, for the self-test. */
export function playDays(dates, cursor, nowMs, perRun = PLAY_DAYS_PER_RUN, maxDays = PLAY_COPY_DAYS) {
  const oldest = new Date(nowMs - maxDays * 86_400_000).toISOString().slice(0, 10);
  const window = [...new Set(dates)].filter((d) => /^\d{4}-\d\d-\d\d$/.test(d) && d >= oldest).sort().reverse();
  const recent = window.slice(0, 2);
  const older = window.slice(2);
  const start = Math.max(0, older.findIndex((d) => d < (cursor || "9999")));
  const take = [];
  for (let i = 0; i < older.length && take.length < perRun - recent.length; i++) take.push(older[(start + i) % older.length]);
  const next = take.length ? take[take.length - 1] : "";
  return { days: [...recent, ...take], cursor: older.length && next === older[older.length - 1] ? "" : next };
}

/** Station takes in a day listing whose left.mp4 has no copy yet (oldest first). Pure, for the self-test. */
export function playTodo(project, objects, copied) {
  const base = `p/${project}/`;
  const out = [];
  for (const o of objects || []) {
    if (!o.key.startsWith(base)) continue;
    const rel = o.key.slice(base.length);
    if (!PLAY_REL_RE.test(rel) || copied[rel.replace(/\/left\.mp4$/, "")]) continue;
    if (o.storageClass && !/^(STANDARD|INTELLIGENT_TIERING|STANDARD_IA|ONEZONE_IA|GLACIER_IR)$/.test(o.storageClass)) continue;
    out.push({ rel, key: o.key, size: o.size });
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}

/** Drop state for takes older than the look-back window. Pure, for the self-test. */
export function prunePlayState(state, nowMs, maxDays = PLAY_COPY_DAYS + 5) {
  const oldest = new Date(nowMs - maxDays * 86_400_000).toISOString().slice(0, 10);
  const keep = (m) => Object.fromEntries(Object.entries(m || {}).filter(([k]) => k.slice(0, 10) >= oldest));
  return { ...state, copied: keep(state.copied), failed: keep(state.failed) };
}

/** Server-side copy of one raw left.mp4 into the processed bucket, as video/mp4 in Intelligent-Tiering. */
async function copyForPlay(env, project, t) {
  const c = creds(env);
  const res = await s3Fetch(c, {
    method: "PUT",
    key: playKey(project, t.rel),
    headers: {
      "x-amz-copy-source": `/${env.RAW_BUCKET}/${t.key.split("/").map(uriEncode).join("/")}`,
      "x-amz-metadata-directive": "REPLACE",
      "x-amz-tagging-directive": "REPLACE",
      "x-amz-storage-class": "INTELLIGENT_TIERING",
      "content-type": "video/mp4",
      "cache-control": "private, max-age=86400",
    },
  });
  // CopyObject can answer 200 and still fail in the body.
  const xml = await res.text();
  if (/<Error>/.test(xml)) throw new Error(`copy failed: ${(/<Code>([^<]*)<\/Code>/.exec(xml) || [])[1] || "unknown"}`);
}

/** One pass for one project: list a few day folders, copy what is missing, remember it. Returns what it did. */
async function playCopyProject(env, project, nowMs = Date.now(), budget = { copies: PLAY_COPY_MAX }) {
  const raw = { ...creds(env), bucket: env.RAW_BUCKET };
  const daysList = await listObjects(raw, `p/${project}/`, "/", 2);
  const dates = daysList.prefixes.map((p) => p.slice(`p/${project}/`.length, -1));
  if (!dates.length) return { project, copied: 0, days: [] };
  const key = `projects/${project}/play/state.json`;
  let state = { schema: "ego-play-copies/1", cursor: "", copied: {}, failed: {} };
  try {
    const { url: u, headers } = await signGet({ ...creds(env), key });
    const r = await fetch(u, { headers });
    if (r.ok) state = { ...state, ...(await r.json()) };
  } catch {
    /* start fresh */
  }
  const plan = playDays(dates, state.cursor, nowMs);
  let changed = plan.cursor !== state.cursor;
  state.cursor = plan.cursor;
  let copied = 0;
  for (const d of plan.days) {
    if (budget.copies <= 0) break;
    const { objects } = await listObjects(raw, `p/${project}/${d}/`, null, 2);
    for (const t of playTodo(project, objects, state.copied)) {
      if (budget.copies <= 0) break;
      budget.copies -= 1;
      const id = t.rel.replace(/\/left\.mp4$/, "");
      try {
        await copyForPlay(env, project, t);
        state.copied[id] = { bytes: t.size, at: new Date(nowMs).toISOString() };
        delete state.failed[id];
        copied += 1;
      } catch (err) {
        state.failed[id] = { error: String(err.message || err).slice(0, 160), at: new Date(nowMs).toISOString() };
      }
      changed = true;
    }
  }
  if (changed) {
    state = prunePlayState({ ...state, updated_at: new Date(nowMs).toISOString() }, nowMs);
    await putJson(creds(env), key, state, { "cache-control": "no-cache" });
  }
  return { project, copied, days: plan.days, failed: Object.keys(state.failed).length };
}

/** Every project with station takes: one pass each, sharing the copy budget. */
async function runPlayCopies(env, nowMs = Date.now()) {
  if (!env.RAW_BUCKET || !env.PROJECTS_BUCKET) return [];
  await refreshProjects(env, nowMs);
  const budget = { copies: PLAY_COPY_MAX };
  const out = [];
  for (const id of Object.keys(projects(env))) {
    if (!ID_RE.test(id)) continue;
    try {
      out.push(await playCopyProject(env, id, nowMs, budget));
    } catch (err) {
      out.push({ project: id, error: String(err.message || err).slice(0, 160) });
    }
  }
  return out;
}

/** /file for a station take's left.mp4: the playable copy when there is one. */
async function playableKey(env, project, rel) {
  const k = playKey(project, rel);
  if (!k) return null;
  try {
    const { url: u, headers } = await signS3({ ...creds(env), method: "HEAD", key: k, body: undefined });
    const r = await fetch(u, { method: "HEAD", headers });
    return r.ok ? k : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Takes in the stations' current layout (<Task>/<session>/): found by listing
// ---------------------------------------------------------------------------
//
// Until the stations write take cards (p/<project>/...), their uploads land as
// <Task name>/<YYYYMMDD_HHMMSS>/ with no project in the path, and only a manual
// scripts/project_feed.py run put them in the Data Browser. Opening a project
// that lists a start day here now finds them itself: it lists the task folders
// (a few per request, so one page load stays well inside the Worker's
// subrequest budget), reads each new take's metadata.json, and adds a
// preview-only entry with the checks the metadata can answer. Entries a
// project_feed.py run wrote are never touched; its fuller checks win.

const LEGACY_SINCE_DEFAULT = { "wirestock-my": "20261126" };
const LEGACY_LIST_MAX = 4;        // task folders listed per scan (a safety net: the take reports below find new takes)
const REPORT_READ_MAX = 5;        // take reports (_monitor/<day>/) read per scan
const LEGACY_NEW_MAX = 5;         // new takes read per scan (two requests each)
const LEGACY_READ_MAX = 7;        // new and still-uploading takes together: what new ones leave, rechecks use
const LEGACY_SCAN_EVERY_MS = 60_000;
const LEGACY_TASKS_TTL_MS = 10 * 60_000;
const LEGACY_HOT_DAYS = 14;
const LEGACY_NEEDED = ["left.mp4", "right.mp4", "metadata.json"];
const LEGACY_SESSION_RE = /^\d{8}_\d{6}$/;
// What /file may open from a legacy take folder, for team grants only.
// The full videos too, so the team can review the whole take, not only the snippet.
const LEGACY_FILES = new Set(["monitor_clip.webm", "monitor_clip.json", "thumb.jpg", "metadata.json", "left.mp4", "right.mp4"]);
const legacyState = { tasks: null, tasksAt: 0, scannedAt: {} };

function legacySince(env, id) {
  let map = LEGACY_SINCE_DEFAULT;
  try {
    if (env.LEGACY_SCAN) map = JSON.parse(env.LEGACY_SCAN);
  } catch {
    // keep the default
  }
  const v = map?.[id];
  return typeof v === "string" && /^\d{8}$/.test(v) ? v : null;
}

/** A task folder the scan may look in: not a system folder, not p/, not TEST. Pure, for the self-test. */
export function legacyTaskFolder(prefix) {
  const t = String(prefix || "");
  return !!t && t.endsWith("/") && t.indexOf("/") === t.length - 1 && !t.startsWith("_") && !t.startsWith(".") && t !== "p/" && t !== "TEST/";
}

/** `<Task>/<session>/<file>` that a team grant may open, or null. Pure, for the self-test. */
export function legacyKey(rel) {
  const k = String(rel || "").replace(/^legacy:/, "");
  const parts = k.split("/");
  if (parts.length !== 3) return null;
  const [task, session, file] = parts;
  if (!legacyTaskFolder(`${task}/`) || /[\u0000-\u001f]/.test(task) || task.includes("..")) return null;
  if (!LEGACY_SESSION_RE.test(session) || !LEGACY_FILES.has(file)) return null;
  return k;
}

/**
 * Which task folders this scan lists: the ones with a take in the last two
 * weeks every time, then the rest in turn. Pure, for the self-test.
 */
export function legacyPlan(tasks, clips, cursor, max, nowMs, hotDays = LEGACY_HOT_DAYS) {
  const cut = new Date(nowMs - hotDays * 86400000).toISOString();
  const hot = new Set();
  for (const e of clips || []) {
    const t = String(e.raw_prefix || "").split("/")[0];
    if (t && String(e.start_time_utc || "") >= cut) hot.add(`${t}/`);
  }
  // With more recent folders than fit, they take turns too, and two places stay for the rest.
  const first = takeTurns(tasks.filter((t) => hot.has(t)), cursor, hot.size > max ? Math.max(1, max - 2) : max).items;
  const rest = tasks.filter((t) => !hot.has(t));
  const n = Math.max(0, Math.min(rest.length, max - first.length));
  const start = rest.length ? cursor % rest.length : 0;
  const turn = Array.from({ length: n }, (_, i) => rest[(start + i) % rest.length]);
  return { list: [...first, ...turn], cursor: rest.length ? (start + n) % rest.length : 0 };
}

function sessionIso(session) {
  const m = /^(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)$/.exec(session);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

/**
 * What a take's early files say, in metadata.json's shape. The station sends
 * take.json (its card) and monitor_clip.json within minutes of Stop, but
 * metadata.json only after the videos, hours later on a slow uplink: without
 * this a take shows 0 s and counts for nothing until then. Pure, for the self-test.
 */
export function earlyMeta(name, doc) {
  if (!doc || typeof doc !== "object") return null;
  if (name === "take.json") {
    const dur = Number(doc.durationSec) || 0;
    if (!dur) return null;
    return {
      duration_seconds: dur,
      camera: null,
      recording_settings: { resolution: doc.video?.resolution || "" },
      fps: { nominal: doc.video?.fps ?? null },
      capture_format: doc.video?.format || undefined,
      recording_details: {
        station: doc.station ?? null, operator_id: doc.operator?.id || null,
        operator_code: doc.operator?.name || doc.operator?.code || null, site: doc.site || null,
      },
    };
  }
  if (name === "report") {
    const dur = Number(doc.quality?.durationSec) || 0;
    return dur ? {
      duration_seconds: dur,
      fps: { nominal: doc.quality?.fpsNominal ?? null },
      recording_details: { station: doc.station ?? null, operator_id: doc.operatorId || null, operator_code: doc.operator || null, site: doc.site || null },
    } : null;
  }
  if (name === "monitor_clip.json") {
    const frames = Number(doc.sourceFrames) || 0;
    const fps = Number(doc.sourceFps) || 0;
    return frames > 0 && fps > 0 ? { duration_seconds: Math.round((frames / fps) * 100) / 100, fps: { nominal: fps } } : null;
  }
  return null;
}

/**
 * Take reports (_monitor/<day>/<hhmmss>_<station>_<session>.json, sent within
 * minutes of every Stop) whose take the index does not have. A project take's
 * entry goes by its take id, so it is matched by station and start time. Pure.
 */
export function unseenReports(keys, clips) {
  const sessions = new Set((clips || []).map((e) => e.session));
  const starts = (clips || []).filter((e) => e.source === "card").map((e) => [String(e.station || ""), Date.parse(e.start_time_utc || "")]);
  return keys.filter((k) => {
    const m = /\/\d{6}_([^_/]+)_(\d{8}_\d{6})\.json$/.exec(k);
    if (!m || sessions.has(m[2])) return false;
    const at = Date.parse(sessionIso(m[2]));
    return !starts.some(([st, t]) => st === m[1] && Math.abs(t - at) < 90_000);
  });
}

/** The best description of a take among the files that have arrived: [file name, is it only an early one]. Pure. */
export function metaSource(objects) {
  const names = new Set((objects || []).map((o) => o.key.split("/").pop()));
  if (names.has("metadata.json")) return ["metadata.json", false];
  if (names.has("take.json")) return ["take.json", true];
  if (names.has("monitor_clip.json")) return ["monitor_clip.json", true];
  return [null, false];
}

/** Raw take folders whose tombstone (_deleted/<folder>.json) is not in the listing. Pure, for the self-test. */
export function withoutDeleted(folders, tombstones) {
  const gone = new Set(tombstones);
  return folders.filter((p) => !gone.has(`_deleted/${p}.json`));
}

/** Whether a re-read entry says anything its stored version does not. Pure, for the self-test. */
export function legacyChanged(prev, e) {
  return !prev || ["upload", "raw_files", "checks_passed", "duration_s", "thumb", "preview", "station"].some((k) => (prev[k] ?? null) !== (e[k] ?? null));
}

/** `max` items of a list from `cursor` on, wrapping round, so every item gets its turn. Pure, for the self-test. */
export function takeTurns(list, cursor, max) {
  const n = Math.min(list.length, max);
  const start = list.length ? cursor % list.length : 0;
  return { items: Array.from({ length: n }, (_, i) => list[(start + i) % list.length]), cursor: list.length ? (start + n) % list.length : 0 };
}

/**
 * A take found in the raw bucket as an index entry (the ProjectClip shape),
 * with the checks its metadata.json can answer. `meta` may be null while the
 * metadata is still uploading or unreadable. Pure, for the self-test.
 */
export function legacyEntry(project, rawPrefix, objects, meta, rules = {}, nowIso = new Date().toISOString(), early = false) {
  const [task, session] = String(rawPrefix).split("/");
  if (!task || !LEGACY_SESSION_RE.test(session || "")) return null;
  const names = new Set((objects || []).map((o) => o.key.split("/").pop()));
  const svo = names.has("recording.svo2");
  const complete = svo ? names.has("metadata.json") : LEGACY_NEEDED.every((n) => names.has(n));
  const m = meta || {};
  const rd = m.recording_details || {};
  const station = rd.station != null ? String(rd.station) : null;
  const digits = String(station || "").replace(/\D/g, "") || "0";
  const start = sessionIso(session);
  const res = String(m.recording_settings?.resolution || (m.camera?.width ? `${m.camera.width}x${m.camera.height}` : "") || "");
  const fps = Number(m.fps?.nominal ?? m.fps) || null;
  const dur = Number(m.duration_seconds) || 0;
  const st = m.stereo || {};
  const dropPct = (written, dropped) => {
    const w = Number(written), d = Number(dropped);
    return Number.isFinite(w) && Number.isFinite(d) && w + d > 0 ? Math.round((d / (w + d)) * 10000) / 100 : null;
  };
  const checks = [];
  const add = (id, ok, value, limit, note) =>
    checks.push({ id, ok, status: ok === true ? "pass" : ok === false ? "fail" : "na", value: value ?? null, limit: limit ?? undefined, ...(note ? { note } : {}) });
  add("upload_complete", complete ? true : null, names.size, svo ? "recording.svo2 + metadata.json" : "left.mp4, right.mp4, metadata.json",
    complete ? "" : "the station is still uploading");
  // An early description gives the length, station and operator; the checks wait for metadata.json.
  if (meta && !early) {
    const d = rules.durationSec || {};
    const dOk = d.min == null && d.max == null ? null : (d.min == null || dur >= d.min) && (d.max == null || dur <= d.max);
    add("clip_duration", dOk, Math.round(dur * 10) / 10, d.min != null || d.max != null ? `${d.min ?? 0}-${d.max ?? "∞"} s` : undefined);
    const wantRes = rules.resolution === "HD1080" ? "1920x1080" : rules.resolution === "HD720" ? "1280x720" : rules.resolution || null;
    add("resolution", wantRes && res ? res === wantRes : null, res || null, wantRes || undefined);
    const fpsList = Array.isArray(rules.fps) ? rules.fps.map(Number) : rules.fps != null ? [Number(rules.fps)] : [];
    add("frame_rate", fpsList.length && fps ? fpsList.includes(Math.round(fps)) : null, fps, fpsList.length ? fpsList.join(" or ") : undefined);
    const maxDrop = rules.maxDropPct != null ? Number(rules.maxDropPct) : null;
    const dl = dropPct(st.left_written, st.left_dropped);
    const dr = dropPct(st.right_written, st.right_dropped);
    add("dropped_frames_left", maxDrop != null && dl != null ? dl <= maxDrop : null, dl, maxDrop != null ? `<= ${maxDrop} %` : undefined);
    add("dropped_frames_right", maxDrop != null && dr != null ? dr <= maxDrop : null, dr, maxDrop != null ? `<= ${maxDrop} %` : undefined);
    const gap = m.max_frame_gap_ms != null ? Number(m.max_frame_gap_ms) : null;
    const maxGap = rules.maxGapMs != null ? Number(rules.maxGapMs) : null;
    add("longest_gap_left", maxGap != null && gap != null ? gap <= maxGap : null, gap != null ? Math.round(gap) / 1000 : null,
      maxGap != null ? `<= ${maxGap / 1000} s` : undefined, "station's measured longest gap");
    const q = String(m.quality_status || "");
    add("recorder_report", q ? /^ok\b/i.test(q) : null, q || null, "OK", q && !/^ok\b/i.test(q) ? q : "");
    add("operator_recorded", !!(rd.operator_id || rd.operator_name), rd.operator_code || rd.operator_name || null, "signed in");
    add("clock_set", !session.startsWith("1970"), session.slice(0, 8), "real date");
    add("exposure_brightness", null, null, undefined, "measured when the QA script runs");
  }
  const fail = checks.some((c) => c.ok === false);
  const preview = names.has("monitor_clip.webm") ? `legacy:${rawPrefix}/monitor_clip.webm` : null;
  return {
    clip_id: `R${digits.padStart(2, "0")}-${session.slice(0, 8)}T${session.slice(9)}Z`,
    session,
    station,
    task_name: task,
    task_as_recorded: task,
    duration_s: dur,
    start_time_utc: start,
    resolution: res,
    fps,
    capture_format: m.capture_format || (svo ? "svo2" : "stereo_mp4"),
    narration: rules.narration === "post" ? { style: "post_capture" } : undefined,
    checks,
    checks_passed: meta && !early ? !fail : null,
    verdict: meta && !early ? (fail ? "fail" : "ok") : null,
    upload: complete ? "complete" : "pending",
    prefix: `legacy:${rawPrefix}`,
    raw_prefix: rawPrefix,
    thumb: names.has("thumb.jpg") ? `legacy:${rawPrefix}/thumb.jpg` : null,
    preview,
    files: (objects || []).map((o) => {
      const n = o.key.split("/").pop();
      return { name: n, label: FILE_LABEL[n] || n, bytes: o.size || 0 };
    }),
    qa: { site: rd.site || rd.location || null, operator: rd.operator_code || rd.operator_name || null, brightness: null, checked_at: nowIso },
    operator_id: rd.operator_id || null,
    interim: true,
    unpackaged: true,
    source: "raw",
    raw_files: names.size,
  };
}

/** Add or refresh raw-bucket entries (by raw_prefix); entries from project_feed.py or packaging win. Pure, for the self-test. */
export function mergeLegacy(index, entries) {
  const list = [...(index.clips || [])];
  const at = new Map(list.map((e, i) => [e.raw_prefix || `#${i}`, i]));
  for (const e of entries) {
    const i = at.get(e.raw_prefix);
    if (i == null) {
      at.set(e.raw_prefix, list.length);
      list.push(e);
    } else if (list[i].source === "raw") {
      list[i] = keepCorrections(list[i], e);
    }
  }
  list.sort((a, b) => String(b.start_time_utc || "").localeCompare(String(a.start_time_utc || "")));
  return { ...index, clips: list };
}

/** New takes (and finished uploads) in the raw bucket's task folders, as entries. [] when not due or not readable. */
async function freshLegacyEntries(env, id, index, nowMs = Date.now()) {
  const since = legacySince(env, id);
  if (!since || !env.RAW_BUCKET) return [];
  if (nowMs - (legacyState.scannedAt[id] || 0) < LEGACY_SCAN_EVERY_MS) return [];
  legacyState.scannedAt[id] = nowMs;
  const c = { ...creds(env), bucket: env.RAW_BUCKET };
  try {
    if (!legacyState.tasks || nowMs - legacyState.tasksAt > LEGACY_TASKS_TTL_MS) {
      const top = await listObjects(c, "", "/", 2);
      legacyState.tasks = top.prefixes.filter(legacyTaskFolder).sort();
      legacyState.tasksAt = nowMs;
    }
    const clips = index.clips || [];
    // A random start, not a remembered one: this memory is gone whenever Cloudflare
    // restarts the Worker, and folders late in the alphabet were then never reached.
    const anywhere = () => Math.floor(Math.random() * 1e6);
    const plan = legacyPlan(legacyState.tasks, clips, anywhere(), LEGACY_LIST_MAX, nowMs);
    const known = new Map(clips.filter((e) => e.raw_prefix).map((e) => [e.raw_prefix, e]));
    const days = [0, 1].map((d) => new Date(nowMs - d * 86400000).toISOString().slice(0, 10));
    const [listed, reports] = await Promise.all([
      Promise.all(plan.list.map((t) => listObjects(c, t, "/", 1, `${t}${since}`).then((l) => l.prefixes).catch(() => []))),
      Promise.all(days.map((d) => listObjects(c, `_monitor/${d}/`, null, 1).then((l) => l.objects.map((o) => o.key)).catch(() => []))),
    ]);
    const report = new Map();
    await Promise.all(takeTurns(unseenReports(reports.flat(), clips), anywhere(), REPORT_READ_MAX).items.map(async (key) => {
      const res = await s3Fetch(c, { key }).catch(() => null);
      const doc = res?.ok ? await res.json().catch(() => null) : null;
      const rp = String(doc?.prefix || "").replace(/\/+$/, "");
      if (rp.split("/").length === 2 && legacyTaskFolder(`${rp.split("/")[0]}/`)) report.set(rp, doc);
    }));
    const found = [...new Set([...report.keys(), ...listed.flat()].map((p) => p.replace(/\/+$/, "")))]
      .filter((p) => LEGACY_SESSION_RE.test(p.split("/")[1] || "") && p.split("/")[1] >= since);
    let unknown = found.filter((p) => !known.has(p));
    if (unknown.length) {
      // Deleted in the browser while its station was still uploading: stays out.
      const gone = await listObjects(c, "_deleted/", null, 2).then((l) => l.objects.map((o) => o.key)).catch(() => []);
      unknown = withoutDeleted(unknown, gone);
    }
    const fresh = unknown.sort((a, b) => b.split("/")[1].localeCompare(a.split("/")[1])).slice(0, LEGACY_NEW_MAX);
    // Every take that is not final gets its turn, those still at 0 s before the
    // others: always re-reading the newest two left finished takes at 0 s for hours.
    const room = LEGACY_READ_MAX - fresh.length;
    const open = clips.filter((e) => e.source === "raw" && (e.upload === "pending" || e.checks_passed == null));
    const empty = takeTurns(open.filter((e) => !e.duration_s), anywhere(), room).items;
    const others = takeTurns(open.filter((e) => e.duration_s), anywhere(), room - empty.length).items;
    const recheck = [...empty, ...others].map((e) => e.raw_prefix);
    const rules = projectRecord(id)?.rules || {};
    const nowIso = new Date(nowMs).toISOString();
    const out = await Promise.all(
      [...fresh, ...recheck].map(async (rp) => {
        try {
          const { objects } = await listObjects(c, `${rp}/`, null, 1);
          if (!objects.length) return null;
          let meta = null;
          const [name, early] = metaSource(objects);
          if (name) {
            const res = await s3Fetch(c, { key: `${rp}/${name}` });
            if (res.ok) meta = await res.json().catch(() => null);
            if (early) meta = earlyMeta(name, meta);
          }
          const prev = known.get(rp);
          if (report.has(rp) && (early || !name) && !meta?.recording_details) meta = earlyMeta("report", report.get(rp)) || meta;
          // The preview alone does not name the station: keep what a report said earlier.
          if (early && meta && !meta.recording_details && prev?.station) {
            meta.recording_details = { station: prev.station, operator_id: prev.operator_id, operator_code: prev.qa?.operator, site: prev.qa?.site };
          }
          // A power cut leaves the recorder's own files without a length; the preview knows it.
          if (!(Number(meta?.duration_seconds) > 0) && name !== "monitor_clip.json" && objects.some((o) => o.key.endsWith("/monitor_clip.json"))) {
            const res = await s3Fetch(c, { key: `${rp}/monitor_clip.json` });
            const clip = res.ok ? earlyMeta("monitor_clip.json", await res.json().catch(() => null)) : null;
            if (clip) meta = { ...clip, ...(meta || {}), duration_seconds: clip.duration_seconds };
          }
          const e = legacyEntry(id, rp, objects, meta, rules, nowIso, early);
          // Nothing new about a take that was still uploading: leave it as it was.
          return e && legacyChanged(prev, e) ? e : null;
        } catch {
          return null;
        }
      }),
    );
    return out.filter(Boolean);
  } catch {
    return [];
  }
}

/**
 * The index with what the stations have sent since: cards first; the older
 * layout (`scan`) only when no card had to be read, so that one invocation stays
 * under 50 subrequests (~24 for cards, ~38 for the scan, never both).
 */
async function freshIndex(env, id, index, scan, nowMs = Date.now()) {
  const cards = await freshCardEntries(env, id, index);
  const known = new Map((index.clips || []).map((e) => [e.clip_id, e.card_etag]));
  const read = cards.some((e) => known.get(e.clip_id) !== e.card_etag);
  const found = scan && !read ? await freshLegacyEntries(env, id, index, nowMs) : [];
  if (!cards.length && !found.length) return { index, changed: 0 };
  let next = cards.length ? mergeCards(index, cards) : index;
  if (found.length) next = mergeLegacy(next, found);
  return { index: { ...next, updated_at: new Date(nowMs).toISOString() }, changed: cards.length + found.length };
}

/** Cron: bring the index of every project the stations feed up to date, so takes show up without anyone opening the page. */
export async function refreshIndexes(env, nowMs = Date.now(), ids = Object.keys(LEGACY_SINCE_DEFAULT)) {
  const out = {};
  if (!env.RAW_BUCKET || !deletesConfigured(env)) return out;
  await refreshProjects(env, nowMs).catch(() => null);
  for (const id of ids) {
    const { url, headers } = await signGet({ ...creds(env), key: `projects/${id}/index.json` });
    const res = await fetch(url, { headers });
    if (!res.ok) { out[id] = `index ${res.status}`; continue; }
    const etag = res.headers.get("etag");
    const up = await freshIndex(env, id, JSON.parse(await res.text()), true, nowMs);
    if (up.changed) {
      await putJson(deleteCreds(env, env.PROJECTS_BUCKET), `projects/${id}/index.json`, up.index, { "cache-control": "no-cache", ...(etag ? { "if-match": etag } : {}) });
    }
    out[id] = up.changed;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Performance: the per-take ledger (projects/_ops/takes/<YYYY-MM>.json)
// ---------------------------------------------------------------------------
//
// One compact fact per take, grouped by month (scripts/take_ledger.py did the
// backfill from metadata.json). Every /stats call also folds in the take cards
// of the last LEDGER_DAYS days of every project, so the ledger keeps itself
// current without a scheduler.

const LEDGER_DAYS = 3;
const LEDGER_FETCH_MAX = 20;
const STATS_MAX_DAYS = 92;
// "All time" starts at the first ledger month; months before this are takes
// from rigs whose clock was never set (1970-01), not real history.
const STATS_EPOCH_MONTH = "2024-01";

/** The ledger months that exist, oldest first (for "all time"). */
async function ledgerMonths(env) {
  try {
    const { objects } = await listObjects(deleteCreds(env, env.PROJECTS_BUCKET), "projects/_ops/takes/", null, 2);
    return objects
      .map((o) => /(\d{4}-\d\d)\.json$/.exec(o.key)?.[1])
      .filter((m) => m && m >= STATS_EPOCH_MONTH)
      .sort();
  } catch {
    return [];
  }
}

/** A take card as a ledger fact. Pure, for the self-test. */
export function cardFact(c, etag) {
  if (!c || !c.takeId || !c.startedAt) return null;
  const checks = c.checks || [];
  const op = c.operator || {};
  const cal = c.calibration || {};
  const a = c.audio || {};
  return {
    id: c.takeId,
    src: "card",
    etag: etag || null,
    station: c.station != null ? String(c.station) : null,
    operatorId: op.id || null,
    operatorCode: op.code || null,
    operatorName: op.name || null,
    site: c.site || null,
    project: c.project || null,
    projectVersion: c.projectVersion ?? null,
    task: c.task?.name || null,
    startedAt: c.startedAt,
    durationSec: c.durationSec ?? null,
    verdict: c.verdict || null,
    failed: checks.filter((k) => k.status === "fail").map((k) => k.id),
    warned: checks.filter((k) => k.status === "warn").map((k) => k.id),
    audio: { enabled: a.enabled ?? null, required: a.required ?? null, recorded: a.recorded ?? null, ok: a.ok ?? null },
    calibrationAgeH: cal.ageH ?? null,
    exposureVerdict: cal.exposureVerdict ?? null,
    hands: c.hands || null,
    upload: c.upload || null,
  };
}

/** The months a date range touches. Pure, for the self-test. */
export function monthsBetween(from, to) {
  const out = [];
  let [y, m] = from.slice(0, 7).split("-").map(Number);
  const [ty, tm] = to.slice(0, 7).split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return out;
}

async function readLedger(env, month) {
  const { url: u, headers } = await signGet({ ...creds(env), key: `projects/_ops/takes/${month}.json` });
  const res = await fetch(u, { headers });
  if (res.status === 404 || res.status === 403) return { doc: { v: 1, month, takes: {} }, etag: null };
  if (!res.ok) throw new Error(`could not read the take ledger (${res.status})`);
  return { doc: await res.json(), etag: res.headers.get("etag") };
}

/** New or changed take cards of the last few days, as ledger facts. */
async function freshCardFacts(env, ledger) {
  if (!env.RAW_BUCKET) return [];
  const known = new Map();
  for (const { doc } of Object.values(ledger)) for (const f of Object.values(doc.takes || {})) if (f.src === "card") known.set(f.id, f.etag);
  const ids = Object.keys(registryCache.projects || {}).filter((id) => registryCache.projects[id].state !== "closed");
  const c = { ...creds(env), bucket: env.RAW_BUCKET };
  const lists = await Promise.all(
    ids.map(async (id) => {
      try {
        const days = await listObjects(c, `p/${id}/`, "/", 1);
        const dates = days.prefixes.map((p) => p.slice(`p/${id}/`.length, -1)).filter((d) => /^\d{4}-\d\d-\d\d$/.test(d)).sort().slice(-LEDGER_DAYS);
        const l = await Promise.all(dates.map((d) => listObjects(c, `p/${id}/${d}/`, null, 2)));
        return l.flatMap((x) => x.objects).filter((o) => o.key.endsWith("/take.json"));
      } catch {
        return [];
      }
    }),
  );
  const todo = lists
    .flat()
    .filter((o) => known.get(o.key.split("/").slice(-2, -1)[0]) !== o.etag)
    .sort((a, b) => b.modified.localeCompare(a.modified))
    .slice(0, LEDGER_FETCH_MAX);
  const out = await Promise.all(
    todo.map(async (o) => {
      try {
        return cardFact(await (await s3Fetch(c, { key: o.key })).json(), o.etag);
      } catch {
        return null;
      }
    }),
  );
  return out.filter(Boolean);
}

/** Shift log-ins and log-outs in a month (_shifts/<YYYY-MM>/), or [] where the key may not read them. */
async function readShifts(env, month) {
  if (!env.RAW_BUCKET) return [];
  const c = { ...creds(env), bucket: env.RAW_BUCKET };
  try {
    const l = await listObjects(c, `_shifts/${month}/`, null, 2);
    const docs = await Promise.all(
      l.objects.slice(-200).map(async (o) => {
        try {
          return await (await s3Fetch(c, { key: o.key })).json();
        } catch {
          return null;
        }
      }),
    );
    return docs.filter(Boolean);
  } catch {
    return [];
  }
}

async function stats(env, ctx, who, from, to, onlyOperator) {
  const months = monthsBetween(from, to);
  const ledger = {};
  await Promise.all(months.map(async (m) => (ledger[m] = await readLedger(env, m))));
  // Fold in the newest cards (and write them back in the background).
  const fresh = await freshCardFacts(env, ledger);
  const touched = new Map();
  for (const f of fresh) {
    const m = f.startedAt.slice(0, 7);
    if (!ledger[m]) continue;
    ledger[m].doc.takes = { ...(ledger[m].doc.takes || {}), [f.id]: f };
    touched.set(m, true);
  }
  if (touched.size && deletesConfigured(env) && ctx?.waitUntil) {
    for (const m of touched.keys()) {
      const { doc, etag } = ledger[m];
      ctx.waitUntil(
        putJson(deleteCreds(env, env.PROJECTS_BUCKET), `projects/_ops/takes/${m}.json`, { ...doc, updatedAt: new Date().toISOString() }, {
          "cache-control": "no-cache",
          ...(etag ? { "if-match": etag } : { "if-none-match": "*" }),
        }).catch(() => null),
      );
    }
  }
  const end = `${to}T23:59:59.999Z`;
  let takes = Object.values(ledger)
    .flatMap(({ doc }) => Object.values(doc.takes || {}))
    .filter((f) => f.startedAt >= from && f.startedAt <= end);
  let operators = registryCache.operators || [];
  if (onlyOperator) {
    const me = operators.find((o) => o.id === onlyOperator);
    takes = takes.filter((f) => f.operatorId === onlyOperator || (!f.operatorId && me && f.operatorName === me.name));
    operators = me ? [me] : [];
  }
  const shifts = (await Promise.all(months.map((m) => readShifts(env, m))))
    .flat()
    .filter((e) => e.at >= from && e.at <= end && (!onlyOperator || e.operatorId === onlyOperator));
  takes.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
  return { from, to, generatedAt: new Date().toISOString(), takes, shifts, operators, projects: Object.values(registryCache.projects || {}).map((p) => ({ id: p.id, name: p.name, rules: p.rules || {} })) };
}

// ---------------------------------------------------------------------------
// Deleting a recording (admins)
// ---------------------------------------------------------------------------

const SESSION_RE = /^\d{8}_\d{6}$/;
const TAKE_ID_RE = /^R\d{2}-\d{8}T\d{6}Z$/;

/**
 * Where a take that came straight from a station lives, or null: its raw folder
 * (p/<project>/<date>/<takeId> for a take card, <task>/<session> for a legacy
 * upload) and, for a card, the folder of its playable copy. Nothing about the
 * entry may disagree with the folder it names. Pure, for the self-test.
 */
export function stationFolders(project, entry) {
  if (!ID_RE.test(project || "") || !entry) return null;
  const prefix = String(entry.prefix || "").replace(/\/+$/, "");
  if (entry.source === "card" && prefix.startsWith("raw:")) {
    const m = /^(\d{4}-\d\d-\d\d)\/([^/]+)$/.exec(prefix.slice(4));
    if (!m || !TAKE_ID_RE.test(m[2]) || m[2] !== entry.clip_id || m[2] !== entry.session) return null;
    return { raw: `p/${project}/${m[1]}/${m[2]}`, play: `projects/${project}/play/${m[1]}/${m[2]}`, session: m[2] };
  }
  if (entry.source === "raw" && prefix.startsWith("legacy:")) {
    const rel = prefix.slice("legacy:".length);
    const parts = rel.split("/");
    if (parts.length !== 2 || rel !== String(entry.raw_prefix || "").replace(/\/+$/, "")) return null;
    if (!legacyTaskFolder(`${parts[0]}/`) || parts[0].includes("..") || !SESSION_RE.test(parts[1]) || parts[1] !== entry.session) return null;
    return { raw: rel, play: null, session: parts[1] };
  }
  return null;
}

/**
 * The two folders deleting `entry` of project `project` removes, or null if
 * anything about them looks off. Pure, for the self-test. The raw folder is
 * `<task>/<session>` (never a `_`-prefixed system folder), the project folder
 * one level or two under projects/<project>/ and named after this very item.
 */
export function deleteTargets(project, entry) {
  if (!ID_RE.test(project || "") || !entry) return null;
  // A station take (not packaged yet): its raw folder, plus a card's playable copy.
  if (entry.source === "card" || entry.source === "raw") {
    const st = stationFolders(project, entry);
    return st ? { raw: st.raw, prefix: st.play, session: st.session, piece: false } : null;
  }
  const session = String(entry.session || "");
  const raw = String(entry.raw_prefix || "").replace(/\/+$/, "");
  const prefix = String(entry.prefix || "").replace(/\/+$/, "");
  if (!SESSION_RE.test(session)) return null;
  const parts = raw.split("/");
  if (parts.length !== 2 || parts[1] !== session || !parts[0] || parts[0].startsWith("_") || parts[0].startsWith(".")) return null;
  const key = fileKey(project, prefix);
  const depth = key ? key.split("/").length : 0;
  // A packaged clip's folder is named after the clip; a preview-only card's (_pending/<session>) after the take.
  const leaf = key ? key.split("/").pop() : "";
  if (!key || depth < 3 || depth > 4 || (leaf !== (entry.clip_id || session) && !(entry.unpackaged && leaf === parts[1]))) return null;
  // One piece of a take split into several clips: delete that clip only, never the raw take the others come from.
  const piece = !!(entry.segment && Number(entry.segment.count) > 1);
  return { raw, prefix: key, session, piece };
}

function xmlEscape(s) {
  return s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]);
}

function xmlUnescape(s) {
  return s.replace(/&(lt|gt|amp|apos|quot|#\d+|#x[0-9a-f]+);/gi, (_, e) => {
    const named = { lt: "<", gt: ">", amp: "&", apos: "'", quot: '"' }[e.toLowerCase()];
    if (named) return named;
    return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  });
}

async function s3Fetch(c, opts) {
  const { url, headers } = await signS3({ ...c, ...opts });
  const res = await fetch(url, { method: opts.method || "GET", headers, body: opts.body });
  if (!res.ok) throw new Error(`S3 ${opts.method || "GET"} ${c.bucket}/${opts.key || ""} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res;
}

/** Every current key under `prefix/`. */
async function listKeys(c, prefix) {
  const keys = [];
  let token = "";
  for (let page = 0; page < 20; page++) {
    const query = { "list-type": "2", prefix: `${prefix}/`, ...(token ? { "continuation-token": token } : {}) };
    const xml = await (await s3Fetch(c, { query })).text();
    for (const m of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) keys.push(xmlUnescape(m[1]));
    const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml);
    if (!/<IsTruncated>true<\/IsTruncated>/.test(xml) || !next) return keys;
    token = xmlUnescape(next[1]);
  }
  throw new Error(`too many objects under ${prefix}/`);
}

/** Safe document file name, or null. */
export function docName(name) {
  const n = String(name || "").trim().replace(/\s+/g, "_");
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(n) && !n.includes("..") ? n : null;
}

/** One listing page set under a prefix: objects (key, size, modified, class) and, with a delimiter, sub-folders. */
async function listObjects(c, prefix, delimiter, maxPages = 5, startAfter = "") {
  const objects = [];
  const prefixes = [];
  let token = "";
  for (let page = 0; page < maxPages; page++) {
    const query = {
      "list-type": "2", prefix, ...(delimiter ? { delimiter } : {}),
      ...(token ? { "continuation-token": token } : startAfter ? { "start-after": startAfter } : {}),
    };
    const xml = await (await s3Fetch(c, { query })).text();
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const b = m[1];
      const g = (t) => xmlUnescape((new RegExp(`<${t}>([^<]*)</${t}>`).exec(b) || [])[1] || "");
      objects.push({ key: g("Key"), size: Number(g("Size")) || 0, modified: g("LastModified"), etag: g("ETag").replace(/&quot;|"/g, ""), storageClass: g("StorageClass") || "STANDARD" });
    }
    for (const m of xml.matchAll(/<CommonPrefixes><Prefix>([^<]*)<\/Prefix><\/CommonPrefixes>/g)) prefixes.push(xmlUnescape(m[1]));
    const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml);
    if (!/<IsTruncated>true<\/IsTruncated>/.test(xml) || !next) return { objects, prefixes, complete: true };
    token = xmlUnescape(next[1]);
  }
  return { objects, prefixes, complete: false };
}

/** Bytes and object counts by storage class under a prefix (up to 20 000 objects). */
async function sizeUnder(c, prefix) {
  const { objects, complete } = await listObjects(c, prefix, null, 20);
  const byClass = {};
  for (const o of objects) {
    const k = o.storageClass;
    byClass[k] = byClass[k] || { bytes: 0, objects: 0 };
    byClass[k].bytes += o.size;
    byClass[k].objects += 1;
  }
  return { prefix, objects: objects.length, bytes: objects.reduce((a, o) => a + o.size, 0), byClass, complete };
}

/** DeleteObjects without version ids: on these versioned buckets that leaves delete markers (90 days to undo). */
async function deleteKeys(c, keys) {
  for (let i = 0; i < keys.length; i += 1000) {
    const body = `<Delete><Quiet>true</Quiet>${keys.slice(i, i + 1000)
      .map((k) => `<Object><Key>${xmlEscape(k)}</Key></Object>`).join("")}</Delete>`;
    const sum = btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(body)))));
    const res = await s3Fetch(c, {
      method: "POST", query: { delete: "" }, body,
      headers: { "content-type": "application/xml", "x-amz-checksum-sha256": sum, "x-amz-sdk-checksum-algorithm": "SHA256" },
    });
    const xml = await res.text();
    const err = /<Error>.*?<Key>([^<]*)<\/Key>.*?<Code>([^<]*)<\/Code>/s.exec(xml);
    if (err) throw new Error(`could not delete ${xmlUnescape(err[1])}: ${err[2]}`);
  }
}

async function putJson(c, key, value, extra = {}) {
  await s3Fetch(c, {
    method: "PUT", key, body: JSON.stringify(value, null, 1) + "\n",
    headers: { "content-type": "application/json", ...extra },
  });
}

async function readIndex(env, id) {
  const { url: u, headers } = await signGet({ ...creds(env), key: `projects/${id}/index.json` });
  const res = await fetch(u, { headers });
  if (res.status === 404 || res.status === 403) return { missing: true };
  if (!res.ok) throw new Error(`could not read the project index (${res.status})`);
  const text = await res.text();
  if (text.length > MAX_INDEX_BYTES) throw new Error("project index too large");
  return { index: JSON.parse(text) };
}

const entryId = (e) => e.clip_id || e.session;

/** Fields only admins see: our own acceptance checks and where the raw take lives. */
const INTERNAL_FIELDS = [
  "checks", "checks_passed", "sync", "quality_status", "interim", "capture_format", "raw_prefix", "task_as_recorded",
  "relabel", "site_relabel", "qa", "preview_dropped_pct",
  // From station take cards (cardEntry): the team's, never a client's.
  "upload", "verdict", "hands", "calibration", "operator_id", "card_etag", "card_modified", "project_version", "source",
  "integrity", "card_schema",
];

/** projects/<id>/tasks.json, {"tasks": [{name, category, activity, environment, topic}]}: what a recording may be relabelled to. */
async function readTasks(env, id) {
  const { url: u, headers } = await signGet({ ...creds(env), key: `projects/${id}/tasks.json` });
  const res = await fetch(u, { headers });
  if (res.status === 404 || res.status === 403) return [];
  if (!res.ok) throw new Error(`could not read the project task list (${res.status})`);
  const doc = JSON.parse(await res.text());
  return Array.isArray(doc.tasks) ? doc.tasks.filter((t) => t && typeof t.name === "string") : [];
}

/**
 * The index entry with its task switched. The label and its taxonomy fields change at once; `relabel`
 * tells the publisher to bring the clip's own files (sidecar, checksums, MCAP) in line, and it removes
 * the note when they are. Pure, for the self-test.
 */
export function relabelEntry(entry, task, who, at) {
  const next = { ...entry, task_name: task.name };
  for (const [k, tk] of [["task_category", "category"], ["task_activity", "activity"], ["environment", "environment"]]) {
    next[k] = task[tk] || null;
  }
  next.relabel = { task_name: task.name, from: entry.relabel?.from ?? entry.task_name, by: who, at };
  return next;
}

/** Where a station can be collecting. Mirrors COLLECTION_SITES (src/lib/registry.ts) and the recorder's. */
export const COLLECTION_SITES = ["Malaysia", "Indonesia", "US San Mateo", "Beijing", "Philippines"];

/**
 * The index entry with its site corrected (a station's site menu was wrong, e.g. rig 2 in
 * Malaysia said "Beijing" for weeks). The site shown, and the site_location check against the
 * project's sites, change at once; `site_relabel` records who changed it from what, and keeps the
 * correction when a newer card or raw listing refreshes the entry (mergeCards / mergeLegacy).
 * Pure, for the self-test.
 */
export function siteRelabelEntry(entry, site, projectSites, who, at) {
  const sites = (projectSites || []).map(String);
  const next = { ...entry, qa: { ...(entry.qa || {}), site } };
  next.site_relabel = { site, from: entry.site_relabel?.from ?? entry.qa?.site ?? null, sites, by: who, at };
  if (Array.isArray(entry.checks) && sites.length) {
    const ok = sites.includes(site);
    let found = false;
    next.checks = entry.checks.map((c) => {
      if (c.id !== "site_location") return c;
      found = true;
      return { ...c, ok, status: ok ? "pass" : "fail", value: site, limit: sites.join(" or ") };
    });
    if (found && entry.verdict) {
      const failing = next.checks.some((c) => c.status === "fail" || c.ok === false);
      const warning = next.checks.some((c) => c.status === "warn");
      // Only the site can have moved the verdict: other failures keep it failed.
      next.verdict = failing ? "fail" : entry.verdict === "fail" ? (warning ? "warn" : "ok") : entry.verdict;
      next.checks_passed = next.verdict !== "fail";
    }
  }
  return next;
}

/** A refreshed entry (newer card or raw listing) keeps the browser's task and site corrections. Pure. */
function keepCorrections(old, fresh) {
  let next = { ...fresh, relabel: old.relabel ?? null, task_name: old.relabel?.task_name || fresh.task_name };
  const sr = old.site_relabel;
  if (sr?.site) next = { ...siteRelabelEntry(next, sr.site, sr.sites, sr.by, sr.at), site_relabel: sr };
  return next;
}

async function relabelSites(env, project, items, site, who) {
  const allowed = new Set([...COLLECTION_SITES, ...((projectRecord(project)?.sites) || [])]);
  if (!allowed.has(site)) return { status: 400, body: { error: `"${site}" is not a site (${[...allowed].join(", ")})` } };
  const sites = projectRecord(project)?.sites || [];
  const { index, missing } = await readIndex(env, project);
  if (missing) return { status: 404, body: { error: "this project has nothing published yet" } };
  const field = index.clips ? "clips" : "sessions";
  const list = index[field] || [];
  const pos = new Map(list.map((e, i) => [entryId(e), i]));
  const unknown = items.filter((it) => !pos.has(it));
  if (unknown.length) return { status: 404, body: { error: `not in ${project}: ${unknown.slice(0, 5).join(", ")}${unknown.length > 5 ? ` and ${unknown.length - 5} more` : ""}` } };
  const at = new Date().toISOString();
  const entries = [];
  let changed = 0;
  for (const it of items) {
    const i = pos.get(it);
    if ((list[i].qa?.site ?? null) === site) { entries.push(list[i]); continue; }
    list[i] = siteRelabelEntry(list[i], site, sites, who, at);
    entries.push(list[i]);
    changed++;
  }
  if (changed) {
    index.updated_at = at;
    await putJson(deleteCreds(env, env.PROJECTS_BUCKET), `projects/${project}/index.json`, index, { "cache-control": "no-cache" });
  }
  return { status: 200, body: { entries, changed } };
}

async function relabelRecording(env, project, item, taskName, who) {
  const task = (await readTasks(env, project)).find((t) => t.name === taskName);
  if (!task) return { status: 400, body: { error: `"${taskName}" is not a task of ${project}` } };
  const { index, missing } = await readIndex(env, project);
  if (missing) return { status: 404, body: { error: "this project has nothing published yet" } };
  const field = index.clips ? "clips" : "sessions";
  const list = index[field] || [];
  const at = list.findIndex((e) => entryId(e) === item);
  if (at < 0) return { status: 404, body: { error: `${item} is not in ${project}` } };
  if (list[at].task_name === task.name) return { status: 200, body: { entry: list[at], unchanged: true } };
  list[at] = relabelEntry(list[at], task, who, new Date().toISOString());
  index.updated_at = new Date().toISOString();
  await putJson(deleteCreds(env, env.PROJECTS_BUCKET), `projects/${project}/index.json`, index, { "cache-control": "no-cache" });
  return { status: 200, body: { entry: list[at] } };
}

/** projects/<id>/delivery.json, {"clips": ["<clip id or session>", ...]}: what clients see. Null if absent. */
async function readDelivery(env, id) {
  const { url: u, headers } = await signGet({ ...creds(env), key: `projects/${id}/delivery.json` });
  const res = await fetch(u, { headers });
  if (res.status === 404 || res.status === 403) return null;
  if (!res.ok) throw new Error(`could not read the project delivery list (${res.status})`);
  const doc = JSON.parse(await res.text());
  return Array.isArray(doc.clips) ? doc.clips.map(String) : null;
}

/**
 * The index as a caller sees it. A client gets only the delivery's entries (all of them
 * without a delivery list) and none of the internal fields; an admin gets everything,
 * each entry marked in_delivery. Pure, for the self-test.
 */
export function viewIndex(index, delivery, admin, project = index.project) {
  const field = index.clips ? "clips" : index.sessions ? "sessions" : null;
  if (!field) return index;
  const chosen = delivery ? new Set(delivery) : null;
  const list = index[field] || [];
  if (admin) {
    return {
      ...index,
      [field]: list.map((e) => {
        const st = !e.raw_prefix && e.source === "card" ? stationFolders(project, e) : null;
        return { ...e, ...(st ? { raw_prefix: st.raw } : {}), in_delivery: chosen ? chosen.has(entryId(e)) : true };
      }),
    };
  }
  // Without a delivery list a client sees every published entry, but never a
  // take that arrived straight from a station: those need choosing first.
  const visible = chosen ? list.filter((e) => chosen.has(entryId(e))) : list.filter((e) => e.source !== "card" && e.source !== "raw");
  return {
    ...index,
    [field]: visible.map((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !INTERNAL_FIELDS.includes(k)))),
  };
}

function deletesConfigured(env) {
  return !!(env.RAW_BUCKET && deleteCreds(env).accessKeyId && deleteCreds(env).secretAccessKey);
}

/**
 * Delete one recording everywhere: a tombstone at raw _deleted/<raw folder>.json
 * goes first (the publisher skips it, stations drop an uploaded copy instead of
 * uploading it again, and a card a station rewrites later stays out of the
 * project), then every object of the take in the raw bucket and of its delivery
 * folder or playable copy in the project, then its index entry.
 */
async function deleteRecording(env, project, item, who) {
  const { index, missing } = await readIndex(env, project);
  if (missing) return { status: 404, body: { error: "this project has nothing published yet" } };
  const list = index.clips || index.sessions || [];
  const entry = list.find((e) => entryId(e) === item);
  if (!entry) return { status: 404, body: { error: `${item} is not in ${project}` } };
  const t = deleteTargets(project, entry);
  if (!t) return { status: 422, body: { error: `${item} has no safe raw/project folder recorded; republish it first` } };

  const raw = deleteCreds(env, env.RAW_BUCKET);
  const processed = deleteCreds(env, env.PROJECTS_BUCKET);
  const tombstone = t.piece ? `_deleted/${t.raw}/${entry.clip_id}.json` : `_deleted/${t.raw}.json`;
  const record = { schema: "egodash-deleted/1", session: t.session, raw_prefix: t.raw, project, item,
    project_prefix: t.prefix, task: entry.task_as_recorded || entry.task_name || null, by: who, at: new Date().toISOString() };
  await putJson(raw, tombstone, record);

  const rawKeys = t.piece ? [] : (await listKeys(raw, t.raw)).filter((k) => k.startsWith(`${t.raw}/`));
  const projectKeys = t.prefix ? (await listKeys(processed, t.prefix)).filter((k) => k.startsWith(`${t.prefix}/`)) : [];
  await deleteKeys(raw, rawKeys);
  await deleteKeys(processed, projectKeys);

  const fresh = (await readIndex(env, project)).index || index;
  const field = fresh.clips ? "clips" : "sessions";
  fresh[field] = (fresh[field] || []).filter((e) => entryId(e) !== item);
  fresh.updated_at = new Date().toISOString();
  await putJson(processed, `projects/${project}/index.json`, fresh, { "cache-control": "no-cache" });
  await putJson(raw, tombstone, { ...record, raw_objects: rawKeys.length, project_objects: projectKeys.length });
  return { status: 200, body: { deleted: item, session: t.session, raw_objects: rawKeys.length, project_objects: projectKeys.length } };
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

export default {
  // Cron Trigger (dashboard: Settings > Trigger events > Cron, e.g. every 10 minutes).
  async scheduled(controller, env, ctx) {
    // Turn and turn about, each with a run's 50 subrequests to itself.
    const at = controller?.scheduledTime || Date.now();
    const [what, job] = Math.floor(at / 600_000) % 2 ? ["play copies", runPlayCopies(env)] : ["index refresh", refreshIndexes(env, at)];
    ctx.waitUntil(job.then((r) => console.log(what, JSON.stringify(r))).catch((e) => console.log(`${what} failed`, e)));
  },

  async fetch(request, env, ctx) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
      "Access-Control-Allow-Methods": "GET,POST,PUT,OPTIONS",
      "Access-Control-Allow-Headers": "authorization,content-type,x-view-as",
      "Access-Control-Max-Age": "86400",
    };
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { ...cors, "content-type": "application/json", "cache-control": "no-store" },
      });
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const configured = !!(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY && env.AWS_REGION && env.PROJECTS_BUCKET);

    try {
      if (path === "/health") {
        return json({
          ok: configured && !!env.CLIENT_TOKEN_SECRET && env.CLIENT_TOKEN_SECRET !== env.SESSION_SECRET,
          bucket: env.PROJECTS_BUCKET || null,
          adminAuth: !!env.SESSION_SECRET,
          clientAuth: !!(env.CLIENT_TOKEN_SECRET && env.CLIENT_PROOF_SALT) && env.CLIENT_TOKEN_SECRET !== env.SESSION_SECRET,
          clients: Object.keys(clients(env)).length,
          projects: Object.keys(projects(env)),
          deletes: deletesConfigured(env),
        });
      }

      if (path === "/auth/params" && request.method === "GET") {
        return json({ salt: env.CLIENT_PROOF_SALT || "", iterations: Number(env.CLIENT_KDF_ITERATIONS || 310000) });
      }

      if (path === "/auth" && request.method === "POST") {
        // The same value as SESSION_SECRET would make every client token an admin token elsewhere.
        if (!env.CLIENT_TOKEN_SECRET || env.CLIENT_TOKEN_SECRET === env.SESSION_SECRET) {
          return json({ error: "client sign-in is not configured" }, 500);
        }
        const { user, proof } = await request.json().catch(() => ({}));
        const email = String(user || "").trim().toLowerCase();
        const account = clients(env)[email];
        // Always hash, so an unknown account answers like a wrong password.
        const got = await sha256Hex(String(proof || ""));
        if (!account || !timingSafeEqual(got, String(account.proof || ""))) return json({ error: "invalid credentials" }, 401);
        const exp = Math.floor(Date.now() / 1000) + TOKEN_TTL_S;
        const token = await mint({ sub: email, kind: "project-client", exp }, env.CLIENT_TOKEN_SECRET);
        const all = projects(env);
        return json({ token, user: email, name: account.name || email, exp,
          projects: clientProjects(account.projects, Object.keys(all), sameAccess(env)) });
      }

      if (path === "/file" && request.method === "GET") {
        if (!configured) return json({ error: "ego-projects is not configured" }, 500);
        const project = url.searchParams.get("p") || "";
        const grant = await verify(url.searchParams.get("g"), env.CLIENT_TOKEN_SECRET);
        if (!grant || grant.kind !== "grant" || grant.p !== project) return json({ error: "link expired; reload the page" }, 403);
        const k = url.searchParams.get("k") || "";
        const legacy = k.startsWith("legacy:");
        if (legacy && !grant.adm) return json({ error: "not your file" }, 403);
        const raw = legacy || k.startsWith("raw:");
        if (raw && !env.RAW_BUCKET) return json({ error: "raw files are not configured" }, 500);
        let key = legacy ? legacyKey(k) : raw ? rawKey(project, k) : fileKey(project, k);
        if (!key) return json({ error: "bad key" }, 400);
        // A station take's full video: its playable copy in the processed bucket when
        // there is one (the raw file is archived 30 days after recording).
        const copy = raw && !legacy ? await playableKey(env, project, k) : null;
        const fromRaw = raw && !copy;
        if (copy) key = copy;
        const query = {};
        if (url.searchParams.get("dl") === "1") {
          query["response-content-disposition"] = `attachment; filename="${key.split("/").pop()}"`;
        } else if (fromRaw && /\.mp4$/.test(key)) {
          // The stations upload as binary/octet-stream; some browsers will only play video/mp4.
          query["response-content-type"] = "video/mp4";
        }
        const { url: signed } = await signGet({ ...creds(env), ...(fromRaw ? { bucket: env.RAW_BUCKET } : {}), key, query, presignSeconds: FILE_URL_TTL_S });
        return new Response(null, { status: 302, headers: { ...cors, location: signed, "cache-control": "private, max-age=600" } });
      }

      await refreshProjects(env);
      const who = await caller(request, env);
      if (!who) return json({ error: "unauthorized" }, 401);
      if (who.viewAs && request.method !== "GET") return json({ error: "View as is read-only: switch back to Dev to change anything" }, 403);

      // Performance: the team sees everyone (optionally one person), an
      // operator only themselves.
      if ((path === "/stats" || path === "/stats/me") && request.method === "GET") {
        const today = new Date().toISOString().slice(0, 10);
        const to = /^\d{4}-\d\d-\d\d$/.test(url.searchParams.get("to") || "") ? url.searchParams.get("to") : today;
        const dflt = new Date(Date.parse(to) - 13 * 86400000).toISOString().slice(0, 10);
        let from = /^\d{4}-\d\d-\d\d$/.test(url.searchParams.get("from") || "") ? url.searchParams.get("from") : dflt;
        // range=all: from the first month of the ledger, trimmed below to the first take.
        const all = url.searchParams.get("range") === "all";
        if (all) from = `${(await ledgerMonths(env))[0] || to.slice(0, 7)}-01`;
        else if (from > to || Date.parse(to) - Date.parse(from) > STATS_MAX_DAYS * 86400000) return json({ error: `a range of at most ${STATS_MAX_DAYS} days` }, 400);
        let only = null;
        if (path === "/stats/me" || !who.admin) {
          if (!who.operator) return json({ error: "this account is not linked to a person in Staff" }, 403);
          only = who.operator;
        } else if (url.searchParams.get("op")) {
          only = url.searchParams.get("op");
        }
        if (!configured) return json({ error: "ego-projects is not configured" }, 500);
        const doc = await stats(env, ctx, who, from, to, only);
        if (all && doc.takes.length) doc.from = doc.takes[0].startedAt.slice(0, 10);
        return json(doc);
      }

      if (path === "/projects" && request.method === "GET") {
        const all = projects(env);
        return json({ user: who.who, admin: who.admin, projects: who.projects.map((id) => ({ id, title: all[id] })) });
      }

      const m = /^\/projects\/([a-z0-9-]+)$/.exec(path);
      if (m && request.method === "GET") {
        const id = m[1];
        if (!who.projects.includes(id)) return json({ error: "not your project" }, 403);
        if (!configured) return json({ error: "ego-projects is not configured" }, 500);
        const { url: u, headers } = await signGet({ ...creds(env), key: `projects/${id}/index.json` });
        const res = await fetch(u, { headers });
        if (!res.ok && res.status !== 404 && res.status !== 403) return json({ error: `could not read the project index (${res.status})` }, 502);
        const text = res.ok ? await res.text() : "";
        if (text.length > MAX_INDEX_BYTES) return json({ error: "project index too large" }, 502);
        const indexEtag = res.ok ? res.headers.get("etag") : null;
        let stored = text
          ? JSON.parse(text)
          : { schema: "ego-project-index/1", project: id, title: projects(env)[id] || id, updated_at: new Date().toISOString(), clips: [] };
        // Takes straight from the stations: shown now, written to the index in the background.
        const up = await freshIndex(env, id, stored, who.admin);
        if (up.changed) {
          stored = up.index;
          if (deletesConfigured(env) && ctx?.waitUntil) {
            ctx.waitUntil(
              putJson(deleteCreds(env, env.PROJECTS_BUCKET), `projects/${id}/index.json`, stored, {
                "cache-control": "no-cache",
                ...(indexEtag ? { "if-match": indexEtag } : { "if-none-match": "*" }),
              }).catch(() => null),
            );
          }
        }
        if (!(stored.clips || stored.sessions || []).length) return json({ error: "this project has nothing published yet" }, 404);
        const index = viewIndex(stored, await readDelivery(env, id), who.admin, id);
        const exp = Math.floor(Date.now() / 1000) + GRANT_TTL_S;
        const grant = await mint({ kind: "grant", p: id, sub: who.who, exp, ...(who.admin ? { adm: true } : {}) }, env.CLIENT_TOKEN_SECRET);
        const tasks = who.admin ? await readTasks(env, id) : undefined;
        // The project's contract (rules) is shown to whoever may open it; the
        // rest of the record only to the team.
        const rec = projectRecord(id);
        const meta = rec ? (who.admin ? rec : { id: rec.id, name: rec.name, rules: rec.rules || {} }) : null;
        return json({ project: id, index, grant, grantExp: exp, admin: who.admin, tasks, meta });
      }

      // Documents and artifacts (the team): what is in the project's folder.
      const files = /^\/projects\/([a-z0-9-]+)\/files$/.exec(path);
      if (files && request.method === "GET") {
        if (!who.admin) return json({ error: "the team only" }, 403);
        if (!who.projects.includes(files[1])) return json({ error: "unknown project" }, 404);
        const id = files[1];
        const c = deleteCreds(env, env.PROJECTS_BUCKET);
        const [top, docs] = await Promise.all([listObjects(c, `projects/${id}/`, "/"), listObjects(c, `projects/${id}/docs/`)]);
        const exp = Math.floor(Date.now() / 1000) + GRANT_TTL_S;
        const grant = await mint({ kind: "grant", p: id, sub: who.who, exp, ...(who.admin ? { adm: true } : {}) }, env.CLIENT_TOKEN_SECRET);
        return json({ project: id, grant, artifacts: top.objects, folders: top.prefixes, docs: docs.objects });
      }

      // Upload a document through the Worker (no bucket CORS needed): PUT the
      // file body to /projects/<id>/docs/<name>. Up to 25 MB.
      const up = /^\/projects\/([a-z0-9-]+)\/docs\/([^/]+)$/.exec(path);
      if (up && request.method === "PUT") {
        if (!who.admin) return json({ error: "the team only" }, 403);
        if (!who.projects.includes(up[1])) return json({ error: "unknown project" }, 404);
        const safe = docName(decodeURIComponent(up[2]));
        if (!safe) return json({ error: "a file name of letters, digits, dot, dash or underscore (max 120)" }, 400);
        const body = await request.arrayBuffer();
        if (body.byteLength > 25 << 20) return json({ error: "documents up to 25 MB" }, 413);
        const ct = request.headers.get("content-type") || "";
        const type = /^[\w.+-]+\/[\w.+-]+$/.test(ct) ? ct : "application/octet-stream";
        const key = `projects/${up[1]}/docs/${safe}`;
        await s3Fetch(deleteCreds(env, env.PROJECTS_BUCKET), {
          method: "PUT",
          key,
          body: new Uint8Array(body),
          headers: { "content-type": type, "x-amz-meta-uploaded-by": who.who.replace(/[^\w.@-]/g, "") },
        });
        return json({ ok: true, key, size: body.byteLength });
      }

      // Storage used, by folder and storage class (the team; capped listing).
      const st = /^\/projects\/([a-z0-9-]+)\/storage$/.exec(path);
      if (st && request.method === "GET") {
        if (!who.admin) return json({ error: "the team only" }, 403);
        if (!who.projects.includes(st[1])) return json({ error: "unknown project" }, 404);
        const id = st[1];
        const [proc, raw] = await Promise.all([
          sizeUnder(deleteCreds(env, env.PROJECTS_BUCKET), `projects/${id}/`),
          env.RAW_BUCKET ? sizeUnder(deleteCreds(env, env.RAW_BUCKET), `p/${id}/`) : null,
        ]);
        return json({ project: id, processed: proc, raw });
      }

      const del = /^\/projects\/([a-z0-9-]+)\/delete$/.exec(path);
      if (del && request.method === "POST") {
        if (!who.admin) return json({ error: "only admins can delete recordings" }, 403);
        if (!who.projects.includes(del[1])) return json({ error: "unknown project" }, 404);
        if (!configured || !deletesConfigured(env)) return json({ error: "deleting is not configured on ego-projects" }, 500);
        const { item } = await request.json().catch(() => ({}));
        if (!item || typeof item !== "string" || item.length > 80) return json({ error: "item required" }, 400);
        const r = await deleteRecording(env, del[1], item, who.who);
        return json(r.body, r.status);
      }

      const rel = /^\/projects\/([a-z0-9-]+)\/relabel$/.exec(path);
      if (rel && request.method === "POST") {
        if (!who.admin) return json({ error: "only admins can relabel recordings" }, 403);
        if (!who.projects.includes(rel[1])) return json({ error: "unknown project" }, 404);
        if (!configured || !deletesConfigured(env)) return json({ error: "editing is not configured on ego-projects" }, 500);
        const { item, items, task, site } = await request.json().catch(() => ({}));
        if (site !== undefined) {
          await refreshProjects(env);
          const list = Array.isArray(items) ? items : item ? [item] : [];
          if (!list.length || list.length > 2000 || list.some((x) => typeof x !== "string" || !x || x.length > 80)) {
            return json({ error: "items required (1 to 2000 take ids)" }, 400);
          }
          if (typeof site !== "string" || !site.trim() || site.length > 60) return json({ error: "site required" }, 400);
          const r = await relabelSites(env, rel[1], [...new Set(list)], site.trim(), who.who);
          return json(r.body, r.status);
        }
        if (!item || typeof item !== "string" || item.length > 80) return json({ error: "item required" }, 400);
        if (!task || typeof task !== "string" || task.length > 120) return json({ error: "task required" }, 400);
        const r = await relabelRecording(env, rel[1], item, task, who.who);
        return json(r.body, r.status);
      }

      return json({ error: "not found" }, 404);
    } catch (err) {
      return json({ error: err.message || String(err) }, 500);
    }
  },
};
