// ego-registry-api — the write path for the data operations registry.
//
// WHAT THIS IS
//
// The dashboard is a static site on GitHub Pages, so until now everything it
// showed was baked at build time and nothing on it could be edited. The
// registry (tasks, operators, 3D assets, environments) has to be *authored*,
// which needs somewhere server-side to accept a write. This is that place.
//
//   admin browser ──authenticated PUT──► Worker ──conditional PUT──► S3
//   recording rig ──────────────────────────────────GET────────────► S3
//
// Four design decisions below are load-bearing.
//
// **A separate Worker from ego-download, not an extension of it.** That one
// holds an IAM key with `s3:GetObject` and nothing else, and its README leans
// on exactly that when explaining why an unauthenticated signing endpoint is
// acceptable. Putting a write credential in the same Worker would quietly
// invalidate that argument. Two Workers, two keys, two blast radii.
//
// **The store is one JSON object in S3, not DynamoDB.** src/lib/registry.ts
// already models the registry as a single document, for good reasons stated
// there: stations need all of it, and one fetch cannot land a rig on a
// half-updated view. Given that, DynamoDB would add a service, a second
// signing shape, and an assembly step, to store one value. S3 with bucket
// versioning turns every edit into a recoverable revision for free, which is
// the thing you actually want the first time somebody deletes a task.
//
// **Concurrency is a compare-and-swap, not a lock.** S3 supports `If-Match`
// on PUT, returning 412 when the ETag moved. So a write is read → merge →
// conditional put → retry on 412. Two admins editing different tasks both
// land; two editing the same one produce a loser who retries against fresh
// state rather than silently overwriting.
//
// **Callers send one record, never the whole document.** The tempting API is
// PUT /registry with the document the client already has. That makes every
// save a full overwrite from a client whose copy may be minutes stale, so
// editing a task can revert an operator someone else added in the meantime --
// and `If-Match` will not catch it, because the client dutifully sends the
// ETag it read. Per-record endpoints mean a client can only ever change the
// record it is actually editing, and the merge happens here against a copy of
// the document that is guaranteed fresh.
//
// SETUP: see README.md.

// v2 adds `assignments`. Readers tolerate v1 documents (no assignments).
// `stations` (per-station settings, e.g. recordAudio) is optional within v2:
// a reader that predates it ignores it, and a missing entry means defaults.
// v3 adds `projects` (a project's rules, sites, tasks and storage) and lets an
// assignment name a project (projectId) with or without a task. Rigs that
// predate it skip an assignment whose task they cannot find.
const SCHEMA_VERSION = 3;
const REGISTRY_KEY_DEFAULT = "_registry/registry.json";
// Staff login codes. A separate object from the registry, because the
// registry is the kind of document that ends up baked into a public site, and
// these must never ride along. Rigs read both; only admins see this one.
const ACCESS_KEY_DEFAULT = "_registry/access.json";
// Recordings an admin has flagged as possibly bad. Its own object for the same
// reason: clients browse these recordings and must not see the flags.
const FLAGS_KEY_DEFAULT = "_registry/flags.json";
// Dashboard accounts (Dev, Lead, Client, Operator). Its own object, like the
// staff codes: password proofs never ride along with the registry document.
const ACCOUNTS_KEY_DEFAULT = "_registry/accounts.json";
export const ROLES = ["dev", "lead", "client", "operator"];
const INVITE_TTL_SECONDS = 72 * 3600;
const KDF_ITERATIONS = 310000;
const TOKEN_TTL_SECONDS = 12 * 3600;
const MAX_CAS_ATTEMPTS = 5;
const MAX_BODY_BYTES = 512 * 1024;

const KINDS = {
  task: "tasks",
  operator: "operators",
  asset: "assets",
  environment: "environments",
  assignment: "assignments",
  station: "stations",
  project: "projects",
};

export const PROJECT_STATES = ["draft", "active", "paused", "closed"];
const PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const STORAGE_TIERS = ["standard", "archive-30d", "archive-90d"];
const AUDIO_RULES = ["required", "optional", "off"];
const NARRATION_RULES = ["live", "post", "none"];
// Numeric rules and their sane ranges; anything left out is not checked.
const NUMERIC_RULES = {
  maxDropPct: [0, 100],
  maxGapMs: [0, 60000],
  imuMinPct: [0, 100],
  maxFastRotationPct: [0, 100],
  handsInFrameMinPct: [0, 100],
  maxHandSpeed: [0, 100],
  breakAfterMin: [1, 600],
  calibrationMaxAgeH: [1, 24 * 365],
};

/** Editing any of these means operators would be told something new, so the
 *  task version has to move. Cosmetic fields (name, tags, targets) do not.
 *
 *  Mirrored in src/lib/registry.ts so the editor can warn about the bump
 *  before the save. This copy is the one that decides; keep them in step. */
const TASK_CONTENT_FIELDS = [
  "headline",
  "description",
  "steps",
  "pitfalls",
  "objects",
  "environmentIds",
];

const encoder = new TextEncoder();

// ---------------------------------------------------------------------------
// Crypto helpers
// ---------------------------------------------------------------------------

function hex(bytes) {
  return [...new Uint8Array(bytes)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(data) {
  return hex(
    await crypto.subtle.digest(
      "SHA-256",
      typeof data === "string" ? encoder.encode(data) : data,
    ),
  );
}

async function hmac(key, str) {
  const k = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, encoder.encode(str)));
}

/**
 * Compare without leaking where the mismatch was.
 *
 * Length is compared first and non-constant-time, which is fine: these are
 * fixed-width hex digests, so length carries no secret.
 */
function timingSafeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function b64url(bytes) {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(str) {
  const pad = str.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// ---------------------------------------------------------------------------
// SigV4, header form
// ---------------------------------------------------------------------------

function uriEncode(str) {
  return encodeURIComponent(str).replace(
    /[!'()*]/g,
    (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
  );
}

/**
 * Sign one S3 request, returning the URL and headers to send.
 *
 * The sibling download Worker signs into the query string, because its output
 * is a URL for a browser to follow. This signs into an `Authorization` header
 * instead, which is what you need when the Worker is the one making the call
 * and the request carries a body and preconditions.
 *
 * Split out from the fetch, and taking `now`, so selftest.mjs can check the
 * output against a reference implementation. Signing is the one part here
 * with no partial failure mode -- it is either byte-exact or every request is
 * a 403 -- so being able to diff it offline is worth the extra parameter.
 */
export async function signS3Request({
  method,
  bucket,
  region,
  key,
  accessKeyId,
  secretAccessKey,
  body = "",
  headers = {},
  now = new Date(),
}) {
  const host = `${bucket}.s3.${region}.amazonaws.com`;
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
  const dateStamp = amzDate.slice(0, 8);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const payloadHash = await sha256Hex(body);

  const all = {
    host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
    ...headers,
  };
  const names = Object.keys(all)
    .map((n) => n.toLowerCase())
    .sort();
  const canonicalHeaders = names
    .map((n) => {
      const v = Object.entries(all).find(([k]) => k.toLowerCase() === n)[1];
      return `${n}:${String(v).trim()}\n`;
    })
    .join("");
  const signedHeaders = names.join(";");

  const canonicalRequest = [
    method,
    "/" + key.split("/").map(uriEncode).join("/"),
    "",
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  let signingKey = await hmac(encoder.encode("AWS4" + secretAccessKey), dateStamp);
  for (const part of [region, "s3", "aws4_request"]) {
    signingKey = await hmac(signingKey, part);
  }
  const signature = hex(await hmac(signingKey, stringToSign));

  return {
    url: `https://${host}/${key.split("/").map(uriEncode).join("/")}`,
    headers: {
      ...all,
      Authorization:
        `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  };
}

async function s3Fetch(opts) {
  const { url, headers } = await signS3Request(opts);
  return fetch(url, {
    method: opts.method,
    headers,
    body: opts.method === "GET" || opts.method === "HEAD" ? undefined : opts.body,
  });
}

function s3Config(env, key) {
  return {
    bucket: env.REGISTRY_BUCKET,
    region: env.REGISTRY_REGION || env.AWS_REGION,
    key: key || env.REGISTRY_KEY || REGISTRY_KEY_DEFAULT,
    accessKeyId: env.AWS_ACCESS_KEY_ID,
    secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
  };
}

const EMPTY_REGISTRY = {
  schemaVersion: SCHEMA_VERSION,
  generatedAt: "",
  tasks: [],
  operators: [],
  assets: [],
  environments: [],
  assignments: [],
  stations: [],
  projects: [],
};

const EMPTY_ACCESS = { schemaVersion: 1, generatedAt: "", pins: {}, issued: {} };

/**
 * Read the document and the ETag that a later write must match.
 *
 * A missing object is an empty registry with a null ETag, not an error: the
 * very first write has to have something to merge into, and `If-None-Match`
 * covers the create case.
 */
async function readRegistry(env) {
  const cfg = s3Config(env);
  const res = await s3Fetch({ method: "GET", ...cfg });
  if (res.status === 404) return { registry: { ...EMPTY_REGISTRY }, etag: null };
  if (!res.ok) {
    throw new HttpError(502, `registry read failed (S3 ${res.status})`);
  }
  const etag = res.headers.get("etag");
  let registry;
  try {
    registry = JSON.parse(await res.text());
  } catch {
    // Refusing here is deliberate. Merging into a document we could not parse
    // would replace corruption with a plausible-looking registry containing
    // one record, which is far harder to notice than a 502.
    throw new HttpError(500, "stored registry is not valid JSON; restore a prior S3 version");
  }
  if ((registry.schemaVersion || 0) > SCHEMA_VERSION) {
    throw new HttpError(
      409,
      `stored registry is schema v${registry.schemaVersion}, this Worker speaks v${SCHEMA_VERSION}`,
    );
  }
  registry.assignments = registry.assignments || [];
  registry.stations = registry.stations || [];
  registry.projects = registry.projects || [];
  return { registry, etag };
}

async function readAccess(env) {
  const cfg = s3Config(env, env.ACCESS_KEY || ACCESS_KEY_DEFAULT);
  const res = await s3Fetch({ method: "GET", ...cfg });
  if (res.status === 404) return { access: structuredClone(EMPTY_ACCESS), etag: null };
  if (!res.ok) throw new HttpError(502, `staff codes read failed (S3 ${res.status})`);
  try {
    const access = JSON.parse(await res.text());
    access.pins = access.pins || {};
    access.issued = access.issued || {};
    return { access, etag: res.headers.get("etag") };
  } catch {
    throw new HttpError(500, "stored staff codes are not valid JSON; restore a prior S3 version");
  }
}

async function writeRegistry(env, registry, etag, key) {
  const cfg = s3Config(env, key);
  const body = JSON.stringify(registry, null, 2);
  return s3Fetch({
    method: "PUT",
    ...cfg,
    body,
    headers: {
      "content-type": "application/json",
      // No ETag means "must not exist"; otherwise "must be unchanged".
      ...(etag ? { "if-match": etag } : { "if-none-match": "*" }),
    },
  });
}

// ---------------------------------------------------------------------------
// Validation and merge — pure, and exported so selftest.mjs can drive it
// ---------------------------------------------------------------------------

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{1,63}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

function requireString(rec, field, where) {
  const v = rec[field];
  if (typeof v !== "string" || !v.trim()) {
    throw new HttpError(400, `${where}: "${field}" is required`);
  }
  return v;
}

// Staff IDs: mirrors SITE_CODES in src/lib/registry.ts.
export const SITE_CODES = { Malaysia: "MY", Indonesia: "ID", "US San Mateo": "US", Beijing: "BEI", Philippines: "PH" };
export const STAFF_CODE_RE = /^([A-Z]{2,4})-(\d{3,})$/;
const STAFF_ROLES = ["operator", "lead"];

export function staffCodeProblem(code, site) {
  const m = STAFF_CODE_RE.exec(code);
  const want = SITE_CODES[site] || null;
  if (!m) return `staff ID must be the site abbreviation, a dash and three digits, e.g. ${want || "MY"}-001`;
  if (want && m[1] !== want) return `${site} staff IDs start with ${want}-`;
  return null;
}

/**
 * Reject a record that would make the registry self-inconsistent.
 *
 * This is the only place that can enforce these. The dashboard checks the same
 * things for the operator's benefit, but a check in a static bundle is a hint,
 * not a rule -- anyone can call this endpoint directly.
 */
export function validateRecord(kind, record, registry) {
  if (!record || typeof record !== "object") {
    throw new HttpError(400, "body must be a JSON object");
  }
  if (!ID_RE.test(String(record.id || ""))) {
    throw new HttpError(400, `invalid id "${record.id}"`);
  }
  const others = (registry[KINDS[kind]] || []).filter((r) => r.id !== record.id);

  if (kind === "task") {
    const slug = requireString(record, "slug", "task");
    if (!SLUG_RE.test(slug)) {
      throw new HttpError(400, `task slug "${slug}" must be lowercase [a-z0-9_-]`);
    }
    // Slugs are stamped into recordings and S3 prefixes, so a duplicate makes
    // two different tasks indistinguishable in the dataset forever.
    if (others.some((t) => t.slug === slug)) {
      throw new HttpError(409, `task slug "${slug}" is already used`);
    }
    requireString(record, "headline", "task");
    requireString(record, "name", "task");
    for (const ref of record.objects || []) {
      if (ref.kind === "scanned" && !registry.assets.some((a) => a.id === ref.assetId)) {
        throw new HttpError(400, `task references unknown asset "${ref.assetId}"`);
      }
      if (ref.kind === "described" && !String(ref.label || "").trim()) {
        throw new HttpError(400, "described object needs a label");
      }
      if (ref.kind !== "scanned" && ref.kind !== "described") {
        throw new HttpError(400, `object ref kind must be scanned|described`);
      }
    }
    for (const envId of record.environmentIds || []) {
      if (!registry.environments.some((e) => e.id === envId)) {
        throw new HttpError(400, `task references unknown environment "${envId}"`);
      }
    }
  }

  if (kind === "operator") {
    requireString(record, "name", "operator");
    const code = requireString(record, "code", "operator");
    // Codes end up in recording metadata; a duplicate makes two people's work
    // indistinguishable after the fact.
    if (others.some((o) => o.code === code)) {
      throw new HttpError(409, `operator code "${code}" is already used`);
    }
    const site = requireString(record, "site", "operator");
    // New and changed IDs are <site abbreviation>-<NNN> (MY-001). IDs made
    // before the rule (DEV-01, …) stay valid while they are left as they are.
    const before = (registry.operators || []).find((o) => o.id === record.id);
    if (!before || before.code !== code) {
      const problem = staffCodeProblem(code, site);
      if (problem) throw new HttpError(400, problem);
    }
    if (record.role != null && !STAFF_ROLES.includes(record.role)) {
      throw new HttpError(400, `role must be one of ${STAFF_ROLES.join(", ")}`);
    }
  }

  if (kind === "asset") {
    requireString(record, "name", "asset");
  }

  if (kind === "environment") {
    requireString(record, "name", "environment");
    for (const p of record.placements || []) {
      if (!registry.assets.some((a) => a.id === p.assetId)) {
        throw new HttpError(400, `placement references unknown asset "${p.assetId}"`);
      }
    }
  }

  if (kind === "project") validateProject(record, registry);

  if (kind === "assignment") {
    const live = (record.state || "active") === "active";
    let project = null;
    if (record.projectId != null) {
      project = (registry.projects || []).find((p) => p.id === record.projectId);
      if (!project) throw new HttpError(400, `assignment references unknown project "${record.projectId}"`);
      if (live && project.state !== "active") {
        throw new HttpError(400, `project "${project.name}" is ${project.state}; make it active before assigning it`);
      }
    }
    if (record.taskId != null || !project) {
      const task = registry.tasks.find((t) => t.id === record.taskId);
      if (!task) throw new HttpError(400, `assignment references unknown task "${record.taskId}"`);
      // A rig ignores assignments to tasks that are not active, so accepting
      // one would look like it worked and lock nothing.
      if (live && task.state !== "active") {
        throw new HttpError(400, `task "${task.name}" is ${task.state}; make it active before assigning it`);
      }
      if (project && (project.taskIds || []).length && !project.taskIds.includes(task.id)) {
        throw new HttpError(400, `task "${task.name}" is not one of project "${project.name}"'s tasks`);
      }
    }
    const t = record.target || {};
    if (t.kind === "station") {
      if (!/^\d{1,4}$/.test(String(t.station || ""))) {
        throw new HttpError(400, `station must be a station number, got "${t.station}"`);
      }
    } else if (t.kind === "operator") {
      const op = registry.operators.find((o) => o.id === t.operatorId);
      if (!op) throw new HttpError(400, `assignment references unknown person "${t.operatorId}"`);
      if (op.state === "retired") throw new HttpError(400, `${op.name} is retired`);
    } else {
      throw new HttpError(400, "assignment target kind must be station|operator");
    }
    if (record.locked !== undefined && typeof record.locked !== "boolean") {
      throw new HttpError(400, "locked must be true or false");
    }
  }

  // Settings a rig applies to itself; the id is the station number. Anything
  // left out keeps the rig's default, so only booleans that were set travel.
  if (kind === "station") {
    if (!/^\d{1,4}$/.test(String(record.id))) {
      throw new HttpError(400, `station id must be a station number, got "${record.id}"`);
    }
    if (record.recordAudio !== undefined && typeof record.recordAudio !== "boolean") {
      throw new HttpError(400, "recordAudio must be true or false");
    }
  }

  if (kind !== "project" && record.state && !["draft", "active", "retired"].includes(record.state)) {
    throw new HttpError(400, `invalid state "${record.state}"`);
  }
}

/** A project: what it collects, where, under which rules, and how it is stored. */
export function validateProject(record, registry) {
  if (!PROJECT_ID_RE.test(String(record.id))) {
    throw new HttpError(400, `project id "${record.id}" must be lowercase letters, digits and dashes (max 41)`);
  }
  requireString(record, "name", "project");
  if (record.state && !PROJECT_STATES.includes(record.state)) {
    throw new HttpError(400, `project state must be one of ${PROJECT_STATES.join(", ")}`);
  }
  for (const f of ["sites", "taskIds"]) {
    if (record[f] != null && (!Array.isArray(record[f]) || record[f].some((x) => typeof x !== "string"))) {
      throw new HttpError(400, `${f} must be a list of strings`);
    }
  }
  for (const id of record.taskIds || []) {
    if (!registry.tasks.some((t) => t.id === id)) throw new HttpError(400, `project references unknown task "${id}"`);
  }
  const r = record.rules || {};
  if (typeof r !== "object" || Array.isArray(r)) throw new HttpError(400, "rules must be an object");
  for (const [k, [lo, hi]] of Object.entries(NUMERIC_RULES)) {
    if (r[k] == null) continue;
    if (typeof r[k] !== "number" || r[k] < lo || r[k] > hi) throw new HttpError(400, `rules.${k} must be a number from ${lo} to ${hi}`);
  }
  for (const k of ["durationSec", "brightness"]) {
    if (r[k] == null) continue;
    const { min, max } = r[k];
    if ((min != null && typeof min !== "number") || (max != null && typeof max !== "number") || (min != null && max != null && min > max)) {
      throw new HttpError(400, `rules.${k} needs numbers with min <= max`);
    }
  }
  if (r.fps != null && (!Array.isArray(r.fps) || r.fps.some((x) => typeof x !== "number"))) {
    throw new HttpError(400, "rules.fps must be a list of frame rates");
  }
  if (r.audio != null && !AUDIO_RULES.includes(r.audio)) throw new HttpError(400, `rules.audio must be ${AUDIO_RULES.join("|")}`);
  if (r.narration != null && !NARRATION_RULES.includes(r.narration)) {
    throw new HttpError(400, `rules.narration must be ${NARRATION_RULES.join("|")}`);
  }
  const tier = record.storage?.tier;
  if (tier != null && !STORAGE_TIERS.includes(tier)) throw new HttpError(400, `storage.tier must be ${STORAGE_TIERS.join("|")}`);
  for (const d of record.docs || []) {
    if (!d || typeof d.key !== "string" || !d.key.startsWith(`projects/${record.id}/docs/`)) {
      throw new HttpError(400, "a project document must live under projects/<id>/docs/");
    }
  }
}

function sameTarget(a, b) {
  const x = a?.target || {};
  const y = b?.target || {};
  if (x.kind !== y.kind) return false;
  return x.kind === "station"
    ? String(x.station) === String(y.station)
    : x.operatorId === y.operatorId;
}

function contentChanged(before, after) {
  return TASK_CONTENT_FIELDS.some(
    (f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null),
  );
}

/**
 * Merge one record into the document.
 *
 * Task versions are bumped here rather than trusted from the client, because
 * the invariant they protect -- that a recording can always say what its
 * operator was actually told -- is broken silently and permanently by a client
 * that forgets. The server is the only place that sees both the before and the
 * after, so it is the only place that can tell whether the bump is owed.
 */
export function applyUpsert(registry, kind, record, actor, nowIso) {
  validateRecord(kind, record, registry);

  const list = registry[KINDS[kind]] || [];
  const idx = list.findIndex((r) => r.id === record.id);
  const before = idx >= 0 ? list[idx] : null;

  const provenance = before?.provenance
    ? { ...before.provenance, updatedAt: nowIso, updatedBy: actor }
    : { createdAt: nowIso, createdBy: actor };

  // Assignments and station settings are live the moment they are made: saved
  // as a draft, they would look applied on the dashboard and not be.
  const defaultState = kind === "assignment" || kind === "station" ? "active" : "draft";
  let merged = {
    ...record,
    state: record.state || before?.state || defaultState,
    provenance,
  };
  if (kind === "assignment") merged.locked = record.locked !== false;
  if (kind === "project") {
    merged.org = merged.org || before?.org || "thoth";
    merged.storage = { rawPrefix: `p/${merged.id}/`, tier: "standard", ...(before?.storage || {}), ...(record.storage || {}) };
    merged.storage.rawPrefix = `p/${merged.id}/`;
    // Takes stamp the version they were recorded under, so a rule change is
    // never applied backwards to them.
    const content = (x) => JSON.stringify([x.rules ?? null, x.taskIds ?? null, x.sites ?? null]);
    merged.version = !before ? 1 : content(before) !== content(merged) ? (before.version || 1) + 1 : before.version || 1;
  }

  if (kind === "task") {
    if (!before) {
      merged.version = 1;
    } else if (contentChanged(before, merged)) {
      merged.version = (before.version || 1) + 1;
    } else {
      merged.version = before.version || 1;
    }
    // A slug is the join key between a recording and the task it followed.
    // Letting an edit change it orphans every recording already made.
    if (before && before.slug !== merged.slug) {
      throw new HttpError(
        409,
        `task slug is immutable ("${before.slug}" → "${merged.slug}"); ` +
          "retire this task and create a new one instead",
      );
    }
  }

  const next = { ...registry, [KINDS[kind]]: [...list] };
  if (idx >= 0) next[KINDS[kind]][idx] = merged;
  else next[KINDS[kind]].push(merged);

  // One live assignment per station and per person. Assigning again is
  // reassigning: the previous one is retired, which keeps it as history of
  // what the station was doing when, rather than deleting it.
  const replaced = [];
  if (kind === "assignment" && merged.state === "active") {
    next.assignments = next.assignments.map((a) => {
      if (a.id === merged.id || a.state === "retired" || !sameTarget(a, merged)) return a;
      replaced.push(a.id);
      return {
        ...a,
        state: "retired",
        provenance: { ...a.provenance, updatedAt: nowIso, updatedBy: actor },
      };
    });
  }

  next.schemaVersion = SCHEMA_VERSION;
  next.generatedAt = nowIso;
  return { registry: next, record: merged, created: !before, replaced };
}

/**
 * What would break if this record went away.
 *
 * Retiring is always allowed -- that is what retirement is for -- but a hard
 * delete of something still referenced would leave dangling ids in records
 * nobody is looking at, and in recordings that are already on disk.
 */
export function findReferences(registry, kind, id) {
  const refs = [];
  if (kind === "asset") {
    for (const t of registry.tasks) {
      if ((t.objects || []).some((o) => o.kind === "scanned" && o.assetId === id)) {
        refs.push(`task "${t.name}"`);
      }
    }
    for (const e of registry.environments) {
      if ((e.placements || []).some((p) => p.assetId === id)) {
        refs.push(`environment "${e.name}"`);
      }
    }
  }
  if (kind === "environment") {
    for (const t of registry.tasks) {
      if ((t.environmentIds || []).includes(id)) refs.push(`task "${t.name}"`);
    }
  }
  // Retired assignments count too: they are the record of which task a
  // station or person was on, and deleting their target orphans that.
  if (kind === "task") {
    for (const p of registry.projects || []) {
      if ((p.taskIds || []).includes(id)) refs.push(`project "${p.name}"`);
    }
  }
  for (const a of registry.assignments || []) {
    if (kind === "task" && a.taskId === id) refs.push(`assignment ${a.id}`);
    if (kind === "project" && a.projectId === id) refs.push(`assignment ${a.id}`);
    if (kind === "operator" && a.target?.kind === "operator" && a.target.operatorId === id) {
      refs.push(`assignment ${a.id}`);
    }
  }
  return refs;
}

export function applyDelete(registry, kind, id, actor, nowIso, hard) {
  const list = registry[KINDS[kind]] || [];
  const idx = list.findIndex((r) => r.id === id);
  if (idx < 0) throw new HttpError(404, `no ${kind} with id "${id}"`);

  if (hard) {
    const refs = findReferences(registry, kind, id);
    if (refs.length) {
      throw new HttpError(
        409,
        `still referenced by ${refs.slice(0, 5).join(", ")}` +
          (refs.length > 5 ? ` and ${refs.length - 5} more` : "") +
          "; retire it instead of deleting",
      );
    }
  }

  const next = { ...registry, [KINDS[kind]]: [...list] };
  if (hard) {
    next[KINDS[kind]].splice(idx, 1);
  } else {
    next[KINDS[kind]][idx] = {
      ...list[idx],
      state: kind === "project" ? "closed" : "retired",
      provenance: { ...list[idx].provenance, updatedAt: nowIso, updatedBy: actor },
    };
  }
  next.schemaVersion = SCHEMA_VERSION;
  next.generatedAt = nowIso;
  return next;
}

// ---------------------------------------------------------------------------
// Staff login codes
// ---------------------------------------------------------------------------
//
// A 4-digit code is what someone types on a touchscreen at the start of a
// shift, so it has to be short; that makes it a convenience lock, not a
// secret. The rig rate-limits guesses (see shift.py in the recorder). Here the
// job is just to hand out codes that are unique, random, and not the ones
// people guess first.

const PIN_SPACE = 10000;

/** Codes that are tried first by anyone guessing: repeats, runs, and pairs. */
export function isWeakPin(pin) {
  if (!/^\d{4}$/.test(pin)) return true;
  const d = [...pin].map(Number);
  if (d.every((x) => x === d[0])) return true; // 0000, 7777
  const steps = [d[1] - d[0], d[2] - d[1], d[3] - d[2]];
  if (steps.every((s) => s === 1) || steps.every((s) => s === -1)) return true; // 1234, 9876
  if (d[0] === d[2] && d[1] === d[3]) return true; // 1212, 4545
  if (d[0] === d[1] && d[2] === d[3]) return true; // 1122, 9900
  if (/^(19|20)\d\d$/.test(pin)) return true; // years
  return false;
}

function randomIndex() {
  // Rejection sampling, so every code is equally likely: 2^32 is not a
  // multiple of 10,000, and a plain modulo slightly favours the low ones.
  const limit = Math.floor(0x100000000 / PIN_SPACE) * PIN_SPACE;
  const buf = new Uint32Array(1);
  for (;;) {
    crypto.getRandomValues(buf);
    if (buf[0] < limit) return buf[0] % PIN_SPACE;
  }
}

export function generatePin(used, rand = randomIndex) {
  for (let i = 0; i < 500; i++) {
    const pin = String(rand()).padStart(4, "0");
    if (!used.has(pin) && !isWeakPin(pin)) return pin;
  }
  throw new HttpError(507, "no unused staff codes left; retire people who have left");
}

/** Give one person a new code, retiring their old one. Pure, for the tests. */
export function applyPinIssue(access, operatorId, actor, nowIso, rand) {
  const pins = { ...(access.pins || {}) };
  const used = new Set(Object.entries(pins).filter(([id]) => id !== operatorId).map(([, p]) => p));
  const pin = generatePin(used, rand);
  pins[operatorId] = pin;
  return {
    access: {
      ...access,
      schemaVersion: 1,
      generatedAt: nowIso,
      pins,
      issued: { ...(access.issued || {}), [operatorId]: { at: nowIso, by: actor } },
    },
    pin,
  };
}

export function applyPinRemove(access, operatorId, nowIso) {
  const pins = { ...(access.pins || {}) };
  const issued = { ...(access.issued || {}) };
  delete pins[operatorId];
  delete issued[operatorId];
  return { ...access, generatedAt: nowIso, pins, issued };
}

/** Read-modify-write on the codes object, with the registry's CAS loop. */
async function casAccess(env, mutate) {
  const key = env.ACCESS_KEY || ACCESS_KEY_DEFAULT;
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { access, etag } = await readAccess(env);
    const { next, result } = mutate(access);
    const put = await writeRegistry(env, next, etag, key);
    if (put.ok) return result;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) {
      throw new HttpError(502, `store rejected staff codes write (S3 ${put.status})`);
    }
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `staff codes too contended (last S3 ${lastStatus})`);
}

function issuePin(env, operatorId, actor) {
  return casAccess(env, (access) => {
    const { access: next, pin } = applyPinIssue(access, operatorId, actor, new Date().toISOString());
    return { next, result: pin };
  });
}

// ---------------------------------------------------------------------------
// Recording flags
// ---------------------------------------------------------------------------
//
// `flags` maps a recording key to `{reason, label?, by, at}`. The key names the
// take, `<collection>/<task>/<session>` (e.g. `prod/Fold towels/20261024_101500`),
// so a flag follows the recording into every dataset that shows it. Keys from
// sets without a raw take fall back to `<dataset>/<id>`.

const MAX_FLAG_KEY = 300;
const MAX_FLAG_REASON = 500;
const MAX_FLAG_LABEL = 200;

export function validateFlagKey(key) {
  if (typeof key !== "string" || !key || key.length > MAX_FLAG_KEY) {
    throw new HttpError(400, `flag key must be 1–${MAX_FLAG_KEY} characters`);
  }
  if (/[\u0000-\u001f\u007f]/.test(key) || !/^[a-z0-9_-]+\/\S/.test(key)) {
    throw new HttpError(400, "flag key must look like <dataset>/<recording>");
  }
}

/** Flag (or re-flag, replacing the reason) one recording. Pure, for the tests. */
export function applyFlagSet(doc, key, body, actor, nowIso) {
  validateFlagKey(key);
  const reason = typeof body?.reason === "string" ? body.reason.trim() : "";
  const label = typeof body?.label === "string" ? body.label.trim() : "";
  if (reason.length > MAX_FLAG_REASON) throw new HttpError(400, `reason is over ${MAX_FLAG_REASON} characters`);
  if (label.length > MAX_FLAG_LABEL) throw new HttpError(400, `label is over ${MAX_FLAG_LABEL} characters`);
  const flag = { reason, ...(label ? { label } : {}), by: actor, at: nowIso };
  return {
    doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, flags: { ...(doc.flags || {}), [key]: flag } },
    flag,
  };
}

export function applyFlagClear(doc, key, nowIso) {
  validateFlagKey(key);
  const flags = { ...(doc.flags || {}) };
  const removed = key in flags;
  delete flags[key];
  return { doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, flags }, removed };
}

/** Marks with no note, keyed like flags in the same document: `<field>[key] = {label?, by, at}`. */
export const MARK_FIELDS = ["favourites", "approvals"];

export function applyMarkSet(doc, field, key, body, actor, nowIso) {
  if (!MARK_FIELDS.includes(field)) throw new HttpError(400, `unknown mark "${field}"`);
  validateFlagKey(key);
  const label = typeof body?.label === "string" ? body.label.trim() : "";
  if (label.length > MAX_FLAG_LABEL) throw new HttpError(400, `label is over ${MAX_FLAG_LABEL} characters`);
  const mark = { ...(label ? { label } : {}), by: actor, at: nowIso };
  return {
    doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, [field]: { ...(doc[field] || {}), [key]: mark } },
    mark,
  };
}

export function applyMarkClear(doc, field, key, nowIso) {
  if (!MARK_FIELDS.includes(field)) throw new HttpError(400, `unknown mark "${field}"`);
  validateFlagKey(key);
  const marks = { ...(doc[field] || {}) };
  const removed = key in marks;
  delete marks[key];
  return { doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, [field]: marks }, removed };
}

export function applyFavouriteSet(doc, key, body, actor, nowIso) {
  const r = applyMarkSet(doc, "favourites", key, body, actor, nowIso);
  return { doc: r.doc, favourite: r.mark };
}

export function applyFavouriteClear(doc, key, nowIso) {
  return applyMarkClear(doc, "favourites", key, nowIso);
}

async function readFlags(env) {
  const cfg = s3Config(env, env.FLAGS_KEY || FLAGS_KEY_DEFAULT);
  const res = await s3Fetch({ method: "GET", ...cfg });
  if (res.status === 404) {
    return { doc: { schemaVersion: 1, generatedAt: null, flags: {}, favourites: {}, approvals: {} }, etag: null };
  }
  if (!res.ok) throw new HttpError(502, `flags read failed (S3 ${res.status})`);
  try {
    const doc = JSON.parse(await res.text());
    doc.flags = doc.flags || {};
    for (const field of MARK_FIELDS) doc[field] = doc[field] || {};
    return { doc, etag: res.headers.get("etag") };
  } catch {
    throw new HttpError(500, "stored flags are not valid JSON; restore a prior S3 version");
  }
}

async function casFlags(env, mutate) {
  const key = env.FLAGS_KEY || FLAGS_KEY_DEFAULT;
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { doc, etag } = await readFlags(env);
    const { next, result } = mutate(doc);
    const put = await writeRegistry(env, next, etag, key);
    if (put.ok) return result;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) {
      throw new HttpError(502, `store rejected flags write (S3 ${put.status})`);
    }
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `flags too contended (last S3 ${lastStatus})`);
}

// ---------------------------------------------------------------------------
// Guardrail verdicts: was a hands-left stop fair?
// ---------------------------------------------------------------------------
//
// The recorder stops a take when its guardrail proves a hand went out of the
// frame (EgoRec app/hand_guardrail.py) and files the evidence under
// _monitor/guardrail/<date>/<takeId>.json, which the monitoring Worker lists.
// A Dev or Lead looks at the frames and says whether the stop was fair; the
// answers live here, keyed by the evidence file, to measure the guardrail.
//   _registry/guardrail_verdicts.json  {schemaVersion, generatedAt, verdicts: {<key>: {verdict, note, by, at}}}

const GUARDRAIL_VERDICTS_KEY_DEFAULT = "_registry/guardrail_verdicts.json";
export const GUARDRAIL_VERDICTS = ["fair", "not_fair"];
const MAX_GUARDRAIL_NOTE = 500;

export function validateGuardrailKey(key) {
  if (typeof key !== "string" || key.length > 300 ||
      !/^_monitor\/guardrail\/\d{4}-\d{2}-\d{2}\/[A-Za-z0-9_.-]+\.json$/.test(key) ||
      key.endsWith(".frames.json") || key.includes("..")) {
    throw new HttpError(400, "not a guardrail stop");
  }
}

/** Set (verdict "fair" | "not_fair") or clear (verdict null) one stop's verdict. Pure. */
export function applyGuardrailVerdict(doc, body, actor, nowIso) {
  const key = body?.key;
  validateGuardrailKey(key);
  const verdicts = { ...(doc.verdicts || {}) };
  if (body?.verdict === null || body?.verdict === undefined || body?.verdict === "") {
    delete verdicts[key];
    return { doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, verdicts }, verdict: null };
  }
  if (!GUARDRAIL_VERDICTS.includes(body.verdict)) throw new HttpError(400, `verdict must be one of ${GUARDRAIL_VERDICTS.join(", ")}`);
  const note = typeof body.note === "string" ? body.note.trim() : "";
  if (note.length > MAX_GUARDRAIL_NOTE) throw new HttpError(400, `note is over ${MAX_GUARDRAIL_NOTE} characters`);
  const verdict = { verdict: body.verdict, ...(note ? { note } : {}), by: actor, at: nowIso };
  verdicts[key] = verdict;
  return { doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, verdicts }, verdict };
}

async function readGuardrailVerdicts(env) {
  const cfg = s3Config(env, env.GUARDRAIL_VERDICTS_KEY || GUARDRAIL_VERDICTS_KEY_DEFAULT);
  const res = await s3Fetch({ method: "GET", ...cfg });
  if (res.status === 404) return { doc: { schemaVersion: 1, generatedAt: null, verdicts: {} }, etag: null };
  if (!res.ok) throw new HttpError(502, `guardrail verdicts read failed (S3 ${res.status})`);
  try {
    const doc = JSON.parse(await res.text());
    doc.verdicts = doc.verdicts || {};
    return { doc, etag: res.headers.get("etag") };
  } catch {
    throw new HttpError(500, "stored guardrail verdicts are not valid JSON; restore a prior S3 version");
  }
}

async function casGuardrailVerdicts(env, mutate) {
  const key = env.GUARDRAIL_VERDICTS_KEY || GUARDRAIL_VERDICTS_KEY_DEFAULT;
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { doc, etag } = await readGuardrailVerdicts(env);
    const { next, result } = mutate(doc);
    const put = await writeRegistry(env, next, etag, key);
    if (put.ok) return result;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) throw new HttpError(502, `store rejected guardrail verdicts write (S3 ${put.status})`);
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `guardrail verdicts too contended (last S3 ${lastStatus})`);
}

// ---------------------------------------------------------------------------
// Feedback from Monitoring to the station screens
// ---------------------------------------------------------------------------
//
// A Lead watching a take's preview sends a note, optionally with an annotated
// frame, to the person who recorded it (scope "person") or to everyone
// (scope "team"). Stations poll _registry/feedback.json (they read the
// registry the same way) and show unacknowledged items between takes.
//
//   _registry/feedback.json              {schemaVersion, generatedAt, items:[...]}, CAS-written here
//   _registry/feedback/<id>.jpg          an item's image (POST /feedback/images first)
//   _registry/feedback-acks/<station>.json  acks made on that station; each
//                                        station writes only its own file
//
// Acks are per person: a team item is done for someone once they tap "Got it"
// on any station. With nobody logged in, a station acknowledges for itself
// (operatorId null). Person items never expire; team items do after 7 days.
// This key has no ListBucket, so the ack files read are the stations the
// registry names, the ones on the items, and 1..FEEDBACK_MAX_STATION.

const FEEDBACK_KEY_DEFAULT = "_registry/feedback.json";
export const FEEDBACK_IMAGE_PREFIX = "_registry/feedback/";
export const FEEDBACK_ACKS_PREFIX = "_registry/feedback-acks/";
export const FEEDBACK_TEAM_TTL_DAYS = 7;
export const FEEDBACK_ID_RE = /^fb-[0-9a-z-]{3,60}$/;
const FEEDBACK_MAX_ITEMS = 2000;
const FEEDBACK_MAX_MESSAGE = 1000;
export const FEEDBACK_MAX_IMAGE_BYTES = 600 * 1024;
const FEEDBACK_DEFAULT_MAX_STATION = 12;
const FEEDBACK_MAX_STATIONS = 30;

/** fb-<UTC yyyymmddThhmmss>-<6 hex>, lower case: sorts by creation. */
export function feedbackId(now = new Date(), rand = () => crypto.getRandomValues(new Uint8Array(3))) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}Z$/g, "").toLowerCase();
  return `fb-${stamp}-${hex(rand())}`;
}

export function isJpeg(bytes) {
  const b = new Uint8Array(bytes);
  return b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
}

const cleanStr = (v, max = 200) => (v == null ? null : String(v).slice(0, max) || null);

/**
 * The stored item for a POST /feedback body. Throws HttpError on anything a
 * station could not show. `imageId`, when given, is the id the image was
 * stored under and becomes the item's id. Pure, for the self-test.
 */
export function buildFeedbackItem(body, registry, who, nowIso, newId) {
  if (!body || typeof body !== "object") throw new HttpError(400, "body must be a JSON object");
  const scope = body.scope;
  if (scope !== "person" && scope !== "team") throw new HttpError(400, 'scope must be "person" or "team"');
  const message = String(body.message || "").trim();
  if (!message && !body.imageId) throw new HttpError(400, "write a message or attach an image");
  if (message.length > FEEDBACK_MAX_MESSAGE) throw new HttpError(400, `message is over ${FEEDBACK_MAX_MESSAGE} characters`);
  let id = newId;
  if (body.imageId != null) {
    if (!FEEDBACK_ID_RE.test(String(body.imageId))) throw new HttpError(400, "invalid imageId");
    id = String(body.imageId);
  }
  let person = null;
  if (scope === "person") {
    const opId = String(body.operatorId || "");
    person = (registry.operators || []).find((o) => o.id === opId);
    if (!person) throw new HttpError(400, `no staff member with id "${opId}"`);
    if (person.state === "retired") throw new HttpError(400, `${person.name} is retired`);
  }
  const c = body.clip && typeof body.clip === "object" ? body.clip : {};
  const atSec = Number(c.atSec);
  const clip = {
    indexKey: cleanStr(c.indexKey, 300),
    station: cleanStr(c.station, 8),
    task: cleanStr(c.task, 200),
    recordedAt: cleanStr(c.recordedAt, 40),
    atSec: Number.isFinite(atSec) && atSec >= 0 ? Math.round(atSec * 10) / 10 : null,
    operator: cleanStr(c.operator, 120),
  };
  const hasClip = Object.values(clip).some((v) => v != null);
  const expires =
    scope === "team" ? new Date(Date.parse(nowIso) + FEEDBACK_TEAM_TTL_DAYS * 86400_000).toISOString() : null;
  return {
    id,
    scope,
    operatorId: person ? person.id : null,
    operatorCode: person ? person.code || null : null,
    operatorName: person ? person.name || null : null,
    station: clip.station,
    takeId: cleanStr(body.takeId, 80),
    clip: hasClip ? clip : null,
    message,
    image: body.imageId != null ? `${FEEDBACK_IMAGE_PREFIX}${id}.jpg` : null,
    createdBy: { sub: who.sub, name: who.name || who.sub, role: who.role },
    createdAt: nowIso,
    expiresAt: expires,
  };
}

export function applyFeedbackAdd(doc, item, nowIso) {
  const items = doc.items || [];
  if (items.some((i) => i.id === item.id)) throw new HttpError(409, `feedback ${item.id} already exists`);
  // Bounded: the oldest finished items go first (retracted, expired, then oldest).
  let next = [...items, item];
  if (next.length > FEEDBACK_MAX_ITEMS) {
    const now = Date.parse(nowIso);
    const done = (i) => i.retractedAt || (i.expiresAt && Date.parse(i.expiresAt) < now);
    const drop = new Set(
      [...next.filter(done), ...next.filter((i) => !done(i))].slice(0, next.length - FEEDBACK_MAX_ITEMS).map((i) => i.id),
    );
    next = next.filter((i) => !drop.has(i.id));
  }
  return { ...doc, schemaVersion: 1, generatedAt: nowIso, items: next };
}

export function applyFeedbackRetract(doc, id, actor, nowIso) {
  const items = doc.items || [];
  const it = items.find((i) => i.id === id);
  if (!it) throw new HttpError(404, `no feedback ${id}`);
  if (it.retractedAt) return { doc, item: it };
  const item = { ...it, retractedAt: nowIso, retractedBy: actor };
  return { doc: { ...doc, generatedAt: nowIso, items: items.map((i) => (i.id === id ? item : i)) }, item };
}

/** The station ack files to read. Pure, for the self-test. */
export function feedbackStations(registry, items, maxStation = FEEDBACK_DEFAULT_MAX_STATION) {
  const set = new Set();
  for (let n = 1; n <= maxStation; n++) set.add(String(n));
  for (const s of registry?.stations || []) set.add(String(s.id));
  for (const a of registry?.assignments || []) if (a?.target?.kind === "station") set.add(String(a.target.station));
  for (const i of items || []) if (i.station) set.add(String(i.station));
  return [...set].filter((s) => /^\d{1,4}$/.test(s)).sort((a, b) => Number(a) - Number(b)).slice(0, FEEDBACK_MAX_STATIONS);
}

/**
 * Items newest first, each with its acks and a status: "open", "acknowledged"
 * (person item acked, or every active staff member acked a team item),
 * "expired" or "retracted". Pure, for the self-test.
 */
export function mergeFeedbackAcks(items, ackDocs, registry, nowMs) {
  const byItem = new Map();
  for (const d of ackDocs || []) {
    for (const a of d?.acks || []) {
      if (!a || !a.id) continue;
      if (!byItem.has(a.id)) byItem.set(a.id, []);
      const list = byItem.get(a.id);
      const who = a.operatorId || `station:${a.station}`;
      if (!list.some((x) => (x.operatorId || `station:${x.station}`) === who)) {
        list.push({
          operatorId: a.operatorId || null,
          operatorCode: a.operatorCode || null,
          operatorName: a.operatorName || null,
          station: a.station != null ? String(a.station) : null,
          at: a.at || null,
        });
      }
    }
  }
  const staff = (registry?.operators || []).filter((o) => o.state !== "retired");
  return [...(items || [])]
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map((i) => {
      const acks = (byItem.get(i.id) || []).sort((a, b) => String(a.at).localeCompare(String(b.at)));
      let status = "open";
      if (i.retractedAt) status = "retracted";
      else if (i.scope === "person" && acks.some((a) => a.operatorId === i.operatorId)) status = "acknowledged";
      else if (i.scope === "team" && staff.length && staff.every((o) => acks.some((a) => a.operatorId === o.id))) {
        status = "acknowledged";
      } else if (i.expiresAt && Date.parse(i.expiresAt) < nowMs) status = "expired";
      const out = { ...i, acks, status };
      if (i.scope === "team") out.audience = staff.length;
      return out;
    });
}

async function readFeedback(env) {
  const cfg = s3Config(env, env.FEEDBACK_KEY || FEEDBACK_KEY_DEFAULT);
  const res = await s3Fetch({ method: "GET", ...cfg });
  if (res.status === 404) return { doc: { schemaVersion: 1, generatedAt: null, items: [] }, etag: null };
  if (!res.ok) throw new HttpError(502, `feedback read failed (S3 ${res.status})`);
  try {
    const doc = JSON.parse(await res.text());
    doc.items = Array.isArray(doc.items) ? doc.items : [];
    return { doc, etag: res.headers.get("etag") };
  } catch {
    throw new HttpError(500, "stored feedback is not valid JSON; restore a prior S3 version");
  }
}

async function casFeedback(env, mutate) {
  const key = env.FEEDBACK_KEY || FEEDBACK_KEY_DEFAULT;
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { doc, etag } = await readFeedback(env);
    const { next, result } = mutate(doc);
    const put = await writeRegistry(env, next, etag, key);
    if (put.ok) return result;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) {
      throw new HttpError(502, `store rejected feedback write (S3 ${put.status})`);
    }
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `feedback too contended (last S3 ${lastStatus})`);
}

async function readAckDocs(env, stations) {
  const docs = await Promise.all(
    stations.map(async (s) => {
      const res = await s3Fetch({ method: "GET", ...s3Config(env, `${FEEDBACK_ACKS_PREFIX}${s}.json`) });
      if (res.status === 404) return null;
      if (!res.ok) return { station: s, acks: [], error: `S3 ${res.status}` };
      try {
        return JSON.parse(await res.text());
      } catch {
        return { station: s, acks: [], error: "not JSON" };
      }
    }),
  );
  return docs.filter(Boolean);
}

// ---------------------------------------------------------------------------
// Training: who has worked through which lesson
// ---------------------------------------------------------------------------
//
// The lessons themselves live in the dashboard bundle (src/lib/training); this
// stores only what each person has passed, and works out which courses each
// person must do. One document, CAS-written like the flags:
//
//   _registry/training.json  {schemaVersion, generatedAt, people: {<key>: {
//     key, operatorId, accountId, name, role, updatedAt,
//     lessons: {"<courseId>/<lessonId>": {at, version, correct, total, attempts}},
//     courses: {"<courseId>": "done" | "review" | "started" | "todo"}, coursesAt,
//     resets: [{courseId, by, at}]}}}
//
// `courses` is what the person's own dashboard worked out from the lessons
// (see applyTrainingStatus); stations read it to lock out unfinished people.
//
// A person is keyed by their Staff id (an operator account, or a Lead or Dev
// linked to Staff), else by their account ("acct:<id>"). Everyone records only
// their own passes; Leads and Devs read everyone's and can ask for a retake.
// `version` is the lesson's content version as the bundle computed it: a pass
// on an older version shows as "review again", never as done.
//
// Required: the core courses, "basics" (Recording basics) and "quality" (Data
// quality), for every active person in Staff, and "project:<id>" for each
// active project the person has a personal assignment to or whose sites
// include the person's site.

const TRAINING_KEY_DEFAULT = "_registry/training.json";
export const TRAINING_CORE_COURSES = ["basics", "quality"];
export const TRAINING_COURSE_RE = /^(basics|quality|project:[a-z0-9][a-z0-9-]{0,40})$/;
export const TRAINING_LESSON_RE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const TRAINING_MAX_PEOPLE = 5000;
const TRAINING_MAX_LESSONS = 400;
// Roles whose passes are kept (a client can read the course, not be tracked).
export const TRAINING_TRACKED_ROLES = ["dev", "lead", "operator"];

export function trainingKey(who) {
  return who.op ? String(who.op) : `acct:${who.sub}`;
}

/** The courses a person in Staff must complete. */
export function requiredCourses(registry, operator) {
  if (!operator || operator.state !== "active") return [];
  const out = [...TRAINING_CORE_COURSES];
  const mine = (registry.assignments || []).filter(
    (a) => a.state === "active" && a.target?.kind === "operator" && a.target.operatorId === operator.id,
  );
  for (const p of registry.projects || []) {
    if (p.state !== "active") continue;
    const atSite = Array.isArray(p.sites) && p.sites.includes(operator.site);
    const assigned = mine.some((a) => a.projectId === p.id || (a.taskId && (p.taskIds || []).includes(a.taskId)));
    if (atSite || assigned) out.push(`project:${p.id}`);
  }
  return out;
}

/** What a project's training needs, and nothing else (no storage, docs or client accounts). */
export function trainingProject(p, registry) {
  const tasks = new Map((registry.tasks || []).map((t) => [t.id, t]));
  return {
    id: p.id,
    name: p.name,
    client: p.client?.name || null,
    description: p.description || null,
    state: p.state,
    sites: p.sites || [],
    rules: p.rules || {},
    version: p.version || 1,
    tasks: (p.taskIds || [])
      .map((id) => tasks.get(id))
      .filter((t) => t && t.state !== "retired")
      .map((t) => ({ id: t.id, name: t.name, nameZh: t.i18n?.zh?.name || null })),
  };
}

/** Projects a caller may read the training for: a client only its own. */
export function trainingProjects(registry, who) {
  return (registry.projects || [])
    .filter((p) => p.state === "active")
    .filter((p) => who.role !== "client" || (who.projects || []).includes(p.id))
    .map((p) => trainingProject(p, registry));
}

/** Record one passed lesson for the caller. Pure, for the tests. */
export function applyTrainingPass(doc, who, operator, body, nowIso) {
  const courseId = String(body?.courseId || "");
  const lessonId = String(body?.lessonId || "");
  if (!TRAINING_COURSE_RE.test(courseId)) throw new HttpError(400, "courseId must be basics, quality or project:<id>");
  if (!TRAINING_LESSON_RE.test(lessonId)) throw new HttpError(400, "lessonId: lower-case letters, digits and dashes");
  const version = String(body?.version ?? "").slice(0, 40);
  if (!version) throw new HttpError(400, "version is required");
  const int = (v, max) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
  const total = int(body?.total, 100);
  const correct = Math.min(total, int(body?.correct, 100));
  if (!total || correct < total) throw new HttpError(400, "a lesson is passed with every answer right");
  const key = trainingKey(who);
  const people = { ...(doc.people || {}) };
  if (!people[key] && Object.keys(people).length >= TRAINING_MAX_PEOPLE) throw new HttpError(507, "training store is full");
  const prev = people[key] || { key, lessons: {} };
  const lessons = { ...(prev.lessons || {}) };
  const id = `${courseId}/${lessonId}`;
  if (!lessons[id] && Object.keys(lessons).length >= TRAINING_MAX_LESSONS) throw new HttpError(507, "too many lessons recorded");
  const pass = { at: nowIso, version, correct, total, attempts: Math.max(1, int(body?.attempts, 1000)) };
  lessons[id] = pass;
  people[key] = {
    ...prev,
    key,
    operatorId: who.op || null,
    accountId: who.sub,
    name: operator?.name || who.name || who.sub,
    role: who.role,
    updatedAt: nowIso,
    lessons,
  };
  return { doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, people }, pass, person: people[key] };
}

/** A Lead asks for a retake: the person's passes in that course (or all) are cleared. */
export function applyTrainingReset(doc, key, courseId, actor, nowIso) {
  if (courseId != null && !TRAINING_COURSE_RE.test(String(courseId))) throw new HttpError(400, "courseId must be basics, quality or project:<id>");
  const person = doc.people?.[key];
  if (!person) throw new HttpError(404, "nothing recorded for that person");
  const lessons = Object.fromEntries(
    Object.entries(person.lessons || {}).filter(([id]) => courseId != null && !id.startsWith(`${courseId}/`)),
  );
  const cleared = Object.keys(person.lessons || {}).length - Object.keys(lessons).length;
  const resets = [...(person.resets || []), { courseId: courseId ?? null, by: actor, at: nowIso }].slice(-50);
  // The finished-course list goes with the passes, so a station locks at once
  // instead of waiting for the person to open the dashboard.
  const courses = Object.fromEntries(Object.entries(person.courses || {}).filter(([id]) => courseId != null && id !== courseId));
  const people = { ...doc.people, [key]: { ...person, lessons, courses, resets, updatedAt: nowIso } };
  return { doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, people }, cleared };
}

// Which courses a person has finished, as their own dashboard worked it out:
// the lessons and their versions live in the bundle, so only it can tell a
// finished course from one with a lesson to review. Stations read
// people[<Staff id>].courses and keep someone whose required courses are not
// all "done" from recording (EgoRec backend/app/training_gate.py).
export const TRAINING_COURSE_STATES = ["done", "review", "started", "todo"];
const TRAINING_MAX_COURSES = 60;

/** Store the caller's course states. Pure, for the tests; `doc` is null when nothing changed. */
export function applyTrainingStatus(doc, who, operator, body, nowIso) {
  const raw = body?.courses;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "courses must be an object of courseId: state");
  // An id or state this Worker does not know is skipped, not refused: one odd
  // project must not stop everyone else's progress reaching the stations.
  const courses = Object.fromEntries(
    Object.entries(raw)
      .filter(([id, state]) => TRAINING_COURSE_RE.test(id) && TRAINING_COURSE_STATES.includes(state))
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, TRAINING_MAX_COURSES),
  );
  const key = trainingKey(who);
  const prev = doc.people?.[key];
  if (prev && JSON.stringify(prev.courses || {}) === JSON.stringify(courses)) return { doc: null, person: prev };
  const people = { ...(doc.people || {}) };
  if (!prev && Object.keys(people).length >= TRAINING_MAX_PEOPLE) throw new HttpError(507, "training store is full");
  people[key] = {
    key,
    lessons: {},
    ...prev,
    operatorId: who.op || null,
    accountId: who.sub,
    name: operator?.name || prev?.name || who.name || who.sub,
    role: who.role,
    updatedAt: nowIso,
    courses,
    coursesAt: nowIso,
  };
  return { doc: { ...doc, schemaVersion: 1, generatedAt: nowIso, people }, person: people[key] };
}

/**
 * Everyone a Lead should see: each person in Staff who is not retired (with
 * whether they can sign in to do the course), then accounts with passes that
 * are not linked to Staff.
 */
export function trainingTeam(doc, registry, accountsDoc) {
  const people = doc.people || {};
  const accounts = Object.values(accountsDoc?.accounts || {});
  const out = (registry.operators || [])
    .filter((o) => o.state !== "retired")
    .map((o) => {
      const acct = accounts.find((a) => a.operatorId === o.id && !a.disabled);
      const rec = people[o.id];
      return {
        key: o.id,
        operatorId: o.id,
        name: o.name,
        code: o.code || null,
        site: o.site || null,
        staffRole: o.role || "operator",
        state: o.state,
        account: acct ? { id: acct.id, role: acct.role, hasPassword: !!acct.proofHash } : null,
        required: requiredCourses(registry, o),
        lessons: rec?.lessons || {},
        resets: rec?.resets || [],
        updatedAt: rec?.updatedAt || null,
      };
    });
  for (const rec of Object.values(people)) {
    if (rec.operatorId && out.some((p) => p.operatorId === rec.operatorId)) continue;
    if (!rec.operatorId && !Object.keys(rec.lessons || {}).length) continue;
    out.push({
      key: rec.key,
      operatorId: rec.operatorId || null,
      name: rec.name || rec.accountId || rec.key,
      code: null,
      site: null,
      staffRole: null,
      state: rec.operatorId ? "retired" : null,
      account: { id: rec.accountId || null, role: rec.role || null, hasPassword: true },
      required: [],
      lessons: rec.lessons || {},
      resets: rec.resets || [],
      updatedAt: rec.updatedAt || null,
    });
  }
  return out;
}

async function readTraining(env) {
  const key = env.TRAINING_KEY || TRAINING_KEY_DEFAULT;
  const cfg = s3Config(env, key);
  const res = await s3Fetch({ method: "GET", ...cfg });
  const empty = () => ({ schemaVersion: 1, generatedAt: null, people: {} });
  if (res.status === 404) return { doc: empty(), etag: null };
  if (res.status === 403) {
    // This key has no ListBucket, so a document not created yet reads as 403
    // (see README, "create the documents empty"). Create it, create-only: a
    // 412 means it exists and the 403 was real, and nothing is overwritten.
    await res.arrayBuffer().catch(() => null);
    const put = await writeRegistry(env, empty(), null, key);
    if (put.ok) return { doc: empty(), etag: put.headers.get("etag") };
    throw new HttpError(502, `training read failed (S3 403; create answered ${put.status})`);
  }
  if (!res.ok) throw new HttpError(502, `training read failed (S3 ${res.status})`);
  try {
    const doc = JSON.parse(await res.text());
    doc.people = doc.people || {};
    return { doc, etag: res.headers.get("etag") };
  } catch {
    throw new HttpError(500, "stored training progress is not valid JSON; restore a prior S3 version");
  }
}

async function casTraining(env, mutate) {
  const key = env.TRAINING_KEY || TRAINING_KEY_DEFAULT;
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { doc, etag } = await readTraining(env);
    const { next, result } = mutate(doc);
    if (next === null) return result; // nothing changed: no write
    const put = await writeRegistry(env, next, etag, key);
    if (put.ok) return result;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) throw new HttpError(502, `store rejected training write (S3 ${put.status})`);
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `training too contended (last S3 ${lastStatus})`);
}

// ---------------------------------------------------------------------------
// Staff onboarding and welcome emails
// ---------------------------------------------------------------------------
//
// Adding someone used to be two steps in two tabs (Staff, then Accounts), and
// a code and a link to hand over by hand. POST /staff/onboard does all of it:
// the person, their staff code, their operator account (login = staff ID), a
// one-time setup link, and a welcome email with all of it. POST /staff/<id>/welcome does the same for someone already in
// Staff ("Give egodash access", "Resend welcome email").
//
// Each part reports its own outcome and nothing that landed is rolled back: a
// person saved but not emailed stays saved, and the dashboard offers "Send
// welcome email" again. The staff code and the setup link go back once to
// whoever made them and into the email, never into a log. _registry/welcome.json
// records who emailed whom, when, and whether it went.
//
// Email goes through Microsoft Graph as one Microsoft 365 mailbox (MAIL_FROM),
// with an app-only token (client credentials). The app is scoped in Exchange
// Online (RBAC for Applications) to that one mailbox, so its secret can send
// as nobody else in the company; README "Staff onboarding" has the admin steps.
// If the app also holds Mail.Send in Entra (a company-wide grant that the
// Exchange scope adds to rather than limits), its tokens say so: /health and
// the Staff tab (for Devs) show `email.scope: "company-wide"` as a warning.

const WELCOME_KEY_DEFAULT = "_registry/welcome.json";
export const MAIL_FROM_DEFAULT = "egodash@aithoth.com";
const DASHBOARD_URL_DEFAULT = "https://egodash.aithoth.com/";
const WELCOME_MAX_LOG = 5000;
const GRAPH_TOKEN_MARGIN_MS = 5 * 60 * 1000;
// A failed sign-in is remembered this long, so /health cannot hammer Microsoft.
const GRAPH_FAIL_CACHE_MS = 60 * 1000;
export const EMAIL_RE = /^[^\s@<>",;:()]+@[^\s@<>",;:()]+\.[^\s@<>",;:()]+$/;
// Where a site's people read the setup link's expiry.
const SITE_TIME = {
  Malaysia: ["Asia/Kuala_Lumpur", "Malaysia time"],
  Indonesia: ["Asia/Jakarta", "Jakarta time"],
  "US San Mateo": ["America/Los_Angeles", "California time"],
  Beijing: ["Asia/Shanghai", "Beijing time"],
  Philippines: ["Asia/Manila", "Manila time"],
};

/**
 * What the welcome email needs from the environment: `configured` says whether
 * it can send. Never the secret itself. GRAPH_SECRET_EXPIRES (a date, set
 * when the secret is pasted) is shown to Leads on the Staff tab before it lapses.
 */
export function mailConfig(env, now = Date.now()) {
  const from = String(env.MAIL_FROM || MAIL_FROM_DEFAULT).trim();
  const expires = env.GRAPH_SECRET_EXPIRES && !Number.isNaN(Date.parse(env.GRAPH_SECRET_EXPIRES)) ? new Date(env.GRAPH_SECRET_EXPIRES).toISOString().slice(0, 10) : null;
  return {
    provider: "microsoft-graph",
    configured: !!(env.GRAPH_TENANT_ID && env.GRAPH_CLIENT_ID && env.GRAPH_CLIENT_SECRET && EMAIL_RE.test(from)),
    from,
    secretExpires: expires,
    secretExpiresInDays: expires ? Math.floor((Date.parse(expires) - now) / 86400000) : null,
  };
}

/** The dashboard the email links to: never taken from the request, so a caller cannot point it elsewhere. */
export function dashboardBase(env) {
  const origin = String(env.ALLOWED_ORIGIN || "");
  const base = env.DASHBOARD_URL || (/^https:\/\/[^\s,*]+$/.test(origin) ? origin : DASHBOARD_URL_DEFAULT);
  return base.endsWith("/") ? base : `${base}/`;
}

export function setupUrl(base, login, code) {
  return `${base}#/setup?login=${encodeURIComponent(login)}&code=${encodeURIComponent(code)}`;
}

// One token per isolate, reused until 5 minutes before it expires (they last ~1 h).
let graphToken = null;
let graphFail = null;
export function resetGraphToken() {
  graphToken = null;
  graphFail = null;
}

async function graphAccessToken(env) {
  const key = `${env.GRAPH_TENANT_ID}|${env.GRAPH_CLIENT_ID}|${env.GRAPH_CLIENT_SECRET}`;
  if (graphToken && graphToken.key === key && graphToken.exp > Date.now()) return graphToken.value;
  if (graphFail && graphFail.key === key && graphFail.until > Date.now()) throw new HttpError(502, graphFail.error);
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(env.GRAPH_TENANT_ID)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GRAPH_CLIENT_ID,
      client_secret: env.GRAPH_CLIENT_SECRET,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }).toString(),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    // AADSTS7000222 = the secret expired; AADSTS7000215 = a wrong secret.
    const why = String(body.error_description || body.error || `HTTP ${res.status}`).split(/\r?\n/)[0].slice(0, 240);
    graphFail = { key, until: Date.now() + GRAPH_FAIL_CACHE_MS, error: `Microsoft sign-in for email failed (${res.status}): ${why}` };
    throw new HttpError(502, graphFail.error);
  }
  graphToken = { key, value: body.access_token, exp: Date.now() + Number(body.expires_in || 3600) * 1000 - GRAPH_TOKEN_MARGIN_MS };
  return graphToken.value;
}

/**
 * Application permissions granted in Entra, from the token's `roles` claim
 * (null when the token is not a readable JWT). A grant made only through
 * Exchange RBAC for Applications is not in the token. Pure, for the tests.
 */
export function tokenRoles(token) {
  try {
    const roles = JSON.parse(new TextDecoder().decode(b64urlDecode(String(token).split(".")[1]))).roles;
    return Array.isArray(roles) ? roles : [];
  } catch {
    return null;
  }
}

/** Entra grants that let the app read or send as any mailbox in the company. */
export function companyWideMailRoles(roles) {
  return (roles || []).filter((r) => /^(Mail\.(Send|ReadWrite|Read)(\.Shared)?|full_access_as_app)$/i.test(r));
}

/** "company-wide" (an Entra mail grant), "exchange-only" (none: Exchange RBAC decides), or "unknown". */
export function mailScope(roles) {
  if (roles == null) return "unknown";
  return companyWideMailRoles(roles).length ? "company-wide" : "exchange-only";
}

/**
 * mailConfig plus what a token says: `scope`, and for signed-in callers
 * (`detail`) the grants or the sign-in error. Never the secret or the token.
 */
async function emailStatus(env, detail) {
  const m = mailConfig(env);
  if (!m.configured) return { ...m, scope: "not configured" };
  try {
    const roles = tokenRoles(await graphAccessToken(env));
    const scope = mailScope(roles);
    return { ...m, scope, ...(detail && scope === "company-wide" ? { companyWideRoles: companyWideMailRoles(roles) } : {}) };
  } catch (e) {
    return { ...m, scope: "sign-in failed", ...(detail ? { error: e instanceof HttpError ? e.message : String(e) } : {}) };
  }
}

/** The Graph sendMail body. Pure, for the tests. */
export function graphMessage(msg) {
  return {
    message: {
      subject: msg.subject,
      body: { contentType: "HTML", content: msg.html },
      toRecipients: [{ emailAddress: { address: msg.to } }],
      ...(msg.replyTo ? { replyTo: [{ emailAddress: { address: msg.replyTo } }] } : {}),
    },
    saveToSentItems: true,
  };
}

async function sendEmail(env, msg) {
  const m = mailConfig(env);
  if (!m.configured) {
    throw new HttpError(503, "email is not set up yet (ego-registry needs GRAPH_TENANT_ID, GRAPH_CLIENT_ID and GRAPH_CLIENT_SECRET)");
  }
  const send = async () => {
    const token = await graphAccessToken(env);
    return fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(m.from).replace("%40", "@")}/sendMail`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(graphMessage(msg)),
    });
  };
  let res = await send();
  if (res.status === 401) {
    // A token revoked or cut short: one retry with a fresh one.
    await res.arrayBuffer().catch(() => null);
    resetGraphToken();
    res = await send();
  }
  if (res.status === 202 || res.ok) {
    await res.arrayBuffer().catch(() => null);
    return { messageId: res.headers.get("request-id") || null };
  }
  const err = await res.json().catch(() => ({}));
  const why = String(err?.error?.message || err?.error?.code || `HTTP ${res.status}`).slice(0, 240);
  const hint =
    res.status === 403
      ? ` (the app is not allowed to send as ${m.from}: check its Exchange scope)`
      : res.status === 404
        ? ` (no mailbox ${m.from})`
        : "";
  throw new HttpError(502, `Microsoft Graph did not send it (${res.status}): ${why}${hint}`);
}

/** The setup link's expiry in the person's own time zone. */
export function formatExpiry(iso, site) {
  const [tz, label] = SITE_TIME[site] || ["UTC", "UTC"];
  const d = new Date(iso);
  try {
    const f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    return `${f.format(d)} (${label})`;
  } catch {
    return `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;
  }
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Steps for someone with an egodash account; `otherLogin` when it is not their staff ID. */
function welcomeSteps(setup, otherLogin) {
  if (!setup) {
    return [
      ["Find your station", "At the start of your shift, type your staff code on the station's back screen keypad."],
      ["Learn the basics", "Your Lead will show you how to record and set up your egodash access."],
    ];
  }
  return [
    ["Set your password", "Open the setup link above. Pick at least 10 characters; nobody else will ever see it."],
    ["Sign in to egodash", otherLogin ? `Use your username, ${otherLogin}, and your new password.` : "Use your staff ID and your new password."],
    ["Do your Training", "Start with Recording basics. Each lesson ends with a short check."],
    ["Start your first shift", "Type your staff code on the station's back screen keypad."],
  ];
}

/**
 * The welcome email, text and HTML. Pure, for the tests. `pin` or `setup` may
 * be missing (that part failed, or there is no account); a password never
 * appears, because nobody but the person ever has one.
 *
 * Table layout and inline styles, because that is what Outlook and Gmail render.
 */
export function welcomeEmail({ name, staffId, pin, setup, site, dashboardUrl, replyTo, preview = false }) {
  const exp = setup ? formatExpiry(setup.exp, site) : null;
  const trainingUrl = `${dashboardUrl}#/training`;
  const otherLogin = setup && setup.login && normLogin(setup.login) !== normLogin(staffId) ? setup.login : null;
  const steps = welcomeSteps(setup, otherLogin);
  const subject = (preview ? "[Preview] " : "") + (setup ? "Welcome to AIThoth: your egodash login and staff code" : "Welcome to AIThoth: your staff ID and staff code");
  const help = replyTo ? "Questions? Reply to this email or ask your Lead." : "Questions? Ask your Lead.";

  const text = [
    ...(preview ? ["PREVIEW: sample details. Nobody was registered and the link only opens egodash.", ""] : []),
    `Hello ${name},`,
    "",
    "Welcome to the AIThoth data collection team. Here is everything you need for your first shift.",
    "",
    `Staff ID:   ${staffId}${otherLogin ? "" : setup ? "   (also your egodash username)" : ""}`,
    ...(otherLogin ? [`egodash username:   ${otherLogin}`] : []),
    pin ? `Staff code: ${pin}   (unlocks the station's back screen; not your egodash password)` : "Staff code: your Lead will give it to you",
    "",
    ...(setup ? [`Set your egodash password. One-time link, valid until ${exp}:`, setup.url, ""] : []),
    "Your first steps:",
    ...steps.map(([t, d], i) => `  ${i + 1}. ${t}. ${d}`),
    "",
    ...(setup ? [`egodash:  ${dashboardUrl}`, `Training: ${trainingUrl}`, ""] : []),
    "Keep your staff code to yourself and never write it on the station: every take you record carries your name.",
    "",
    help,
    ...(setup ? ["Link expired? Ask your Lead to send this email again."] : []),
    "",
    "egodash · AIThoth",
  ].join("\n");

  const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";
  const INK = "#0b1020";
  const MUTED = "#5b6178";
  const ACCENT = "#7c5cff";
  const label = `font:700 11px/1 ${FONT};letter-spacing:.14em;text-transform:uppercase;color:#8a8fa8;margin:0 0 10px 0`;
  const tileNote = `font:400 12px/1.45 ${FONT};color:${MUTED};margin:10px 0 0 0`;
  const digits = pin
    ? [...String(pin)]
        .map(
          (c) =>
            `<td style="padding:0 6px 0 0"><div style="width:36px;height:44px;line-height:44px;text-align:center;border-radius:9px;background:#f1eeff;border:1px solid #ddd5ff;font:700 22px/44px ${MONO};color:#3a2a8c">${esc(c)}</div></td>`,
        )
        .join("")
    : "";
  const tile = (inner) =>
    `<td class="tile" valign="top" width="50%" style="padding:6px"><div style="border:1px solid #e6e8f0;border-radius:14px;padding:16px 18px;background:#fbfbfe;min-height:124px">${inner}</div></td>`;
  const idTile = tile(
    `<p style="${label}">Staff ID</p><p style="font:800 24px/1.1 ${MONO};color:${INK};margin:0;letter-spacing:.04em">${esc(staffId)}</p>` +
      `<p style="${tileNote}">${otherLogin ? `egodash username: <b>${esc(otherLogin)}</b>` : setup ? "Also your egodash username" : "On every take you record"}</p>`,
  );
  const codeTile = tile(
    `<p style="${label}">Staff code</p>` +
      (pin
        ? `<table role="presentation" cellpadding="0" cellspacing="0"><tr>${digits}</tr></table><p style="${tileNote}">Unlocks the station's back screen. Not your egodash password.</p>`
        : `<p style="${tileNote}">Your Lead will give you your 4-digit code.</p>`),
  );
  const button = setup
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0 8px 0"><tr><td bgcolor="${ACCENT}" style="border-radius:10px;background:${ACCENT};background-image:linear-gradient(135deg,#8b6dff,#5b3df5)">` +
      `<a href="${esc(setup.url)}" style="display:inline-block;padding:14px 26px;font:700 15px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:10px">Set my password &rarr;</a></td></tr></table>` +
      `<p style="font:400 12px/1.5 ${FONT};color:${MUTED};margin:0">One-time link, valid until ${esc(exp)}.</p>`
    : "";
  const stepRows = steps
    .map(
      ([t, d], i) =>
        `<tr><td valign="top" width="34" style="padding:0 0 14px 0"><div style="width:24px;height:24px;line-height:24px;border-radius:12px;background:${INK};color:#ffffff;text-align:center;font:700 12px/24px ${FONT}">${i + 1}</div></td>` +
        `<td valign="top" style="padding:2px 0 14px 0;font:400 14px/1.5 ${FONT};color:${MUTED}"><b style="color:${INK}">${esc(t)}.</b> ${esc(d)}</td></tr>`,
    )
    .join("");
  const pill = (href, text) =>
    `<a href="${esc(href)}" style="display:inline-block;margin:0 8px 8px 0;padding:10px 16px;border:1px solid #d9dcea;border-radius:999px;font:600 13px/1 ${FONT};color:${INK};text-decoration:none">${text}</a>`;

  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title>
<style>@media (max-width:520px){.tile{display:block!important;width:100%!important}.tile div{min-height:0!important}.pad{padding-left:20px!important;padding-right:20px!important}}</style></head>
<body style="margin:0;padding:0;background:#eceef5">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eceef5">Your staff ID${pin ? ", staff code" : ""}${setup ? " and a link to set your egodash password" : ""}.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eceef5" style="background:#eceef5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
${preview ? `<tr><td style="padding:0 0 10px 0;font:600 12px/1.4 ${FONT};color:#5b6178;text-align:center">Preview with sample details. Nobody was registered, and the button only opens egodash.</td></tr>` : ""}
<tr><td class="pad" bgcolor="${INK}" style="background:${INK};background-image:linear-gradient(135deg,#0b1020 0%,#1a1650 58%,#3a1f86 100%);border-radius:18px 18px 0 0;padding:30px 34px 34px 34px">
<p style="font:800 12px/1 ${FONT};letter-spacing:.34em;color:#b3a6ff;margin:0">EGODASH</p>
<p style="font:800 28px/1.2 ${FONT};color:#ffffff;margin:22px 0 0 0">Welcome aboard, ${esc(name)}.</p>
<p style="font:400 15px/1.55 ${FONT};color:#c8cae0;margin:10px 0 0 0">You're joining the AIThoth data collection team. Here is everything you need for your first shift.</p>
</td></tr>
<tr><td class="pad" bgcolor="#ffffff" style="background:#ffffff;padding:26px 28px 8px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${idTile}${codeTile}</tr></table>
</td></tr>
${
  setup
    ? `<tr><td class="pad" bgcolor="#ffffff" style="background:#ffffff;padding:18px 34px 6px 34px">
<p style="font:800 18px/1.3 ${FONT};color:${INK};margin:0">Set your egodash password</p>
<p style="font:400 14px/1.55 ${FONT};color:${MUTED};margin:6px 0 0 0">egodash is where you see how your takes did and do your Training.</p>
${button}
</td></tr>`
    : ""
}
<tr><td class="pad" bgcolor="#ffffff" style="background:#ffffff;padding:24px 34px 6px 34px">
<div style="border-top:1px solid #eceef5;padding-top:22px"><p style="font:800 18px/1.3 ${FONT};color:${INK};margin:0 0 16px 0">Your first steps</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${stepRows}</table></div>
${setup ? `<div style="padding:4px 0 6px 0">${pill(dashboardUrl, "Open egodash &rarr;")}${pill(trainingUrl, "Start Training &rarr;")}</div>` : ""}
</td></tr>
<tr><td class="pad" bgcolor="#ffffff" style="background:#ffffff;padding:14px 34px 30px 34px">
<div style="border-radius:12px;background:#fff7e6;border:1px solid #ffe2a8;padding:12px 16px;font:400 13px/1.5 ${FONT};color:#6b4a00">Keep your staff code to yourself and never write it on the station: every take you record carries your name.</div>
</td></tr>
<tr><td class="pad" bgcolor="#f6f7fb" style="background:#f6f7fb;border-radius:0 0 18px 18px;padding:18px 34px 22px 34px;font:400 12px/1.6 ${FONT};color:#7a7f95">
${esc(help)}${setup ? "<br>Link expired? Ask your Lead to send this email again." : ""}<br><span style="color:#a3a7bb">egodash &middot; AIThoth</span>
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  return { subject, text, html };
}

// What each role can do, for the account welcome email.
const ROLE_ACCESS = {
  dev: ["Dev", "Everything in egodash: stations, monitoring, the data browser, data operations, client connections and every account."],
  lead: ["Lead", "Stations, monitoring, the data browser, data operations and your team's performance. You can add operators."],
  client: ["Client", "Your projects in the data browser, and Training."],
  operator: ["Operator", "Your own performance and Training."],
};

/**
 * The welcome email for an account made in Data operations > Accounts (a Dev,
 * Lead or Client who signs in with their email address): their login and a
 * one-time link to choose their password. A password never appears: nobody but
 * the person ever has one. Pure, for the tests. Same look as welcomeEmail().
 */
export function accountWelcomeEmail({ name, login, role, setup, dashboardUrl, replyTo, projects = [], preview = false }) {
  const [roleLabel, access] = ROLE_ACCESS[role] || ROLE_ACCESS.operator;
  const exp = formatExpiry(setup.exp, null);
  const subject = (preview ? "[Preview] " : "") + `Your egodash login (${roleLabel} access)`;
  const help = replyTo ? "Questions? Reply to this email." : "Questions? Ask whoever added you.";
  const projectLine = role === "client" && projects.length ? `Projects: ${projects.join(", ")}` : null;
  const steps = [
    ["Set your password", "Open the one-time link in this email and choose at least 10 characters. Nobody else will ever see it."],
    ["Sign in to egodash", `Use your email address, ${login}, and your new password.`],
    role === "client"
      ? ["Open the data browser", "Your projects' recordings, with their quality checks, are there."]
      : ["Have a look around", "Recording stations and Monitoring show the fleet live; Training has the operator course."],
  ];

  const text = [
    ...(preview ? ["PREVIEW: sample details. No account was made and the link only opens egodash.", ""] : []),
    `Hello ${name},`,
    "",
    `You have an egodash account with ${roleLabel} access. ${access}`,
    "",
    `Login:   ${login}`,
    `Access:  ${roleLabel}`,
    ...(projectLine ? [projectLine] : []),
    "",
    `Set your password. One-time link, valid until ${exp}:`,
    setup.url,
    "",
    "Your first steps:",
    ...steps.map(([t, d], i) => `  ${i + 1}. ${t}. ${d}`),
    "",
    `egodash: ${dashboardUrl}`,
    "",
    help,
    "Link expired? Ask for a new one: an admin can send this email again from Data operations > Accounts.",
    "",
    "egodash · AIThoth",
  ].join("\n");

  const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const MONO = "'SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace";
  const INK = "#0b1020";
  const MUTED = "#5b6178";
  const ACCENT = "#7c5cff";
  const label = `font:700 11px/1 ${FONT};letter-spacing:.14em;text-transform:uppercase;color:#8a8fa8;margin:0 0 10px 0`;
  const tileNote = `font:400 12px/1.45 ${FONT};color:${MUTED};margin:10px 0 0 0`;
  const tile = (inner) =>
    `<td class="tile" valign="top" width="50%" style="padding:6px"><div style="border:1px solid #e6e8f0;border-radius:14px;padding:16px 18px;background:#fbfbfe;min-height:96px">${inner}</div></td>`;
  const loginTile = tile(`<p style="${label}">Your login</p><p style="font:700 16px/1.3 ${MONO};color:${INK};margin:0;word-break:break-all">${esc(login)}</p><p style="${tileNote}">Your email address</p>`);
  const roleTile = tile(
    `<p style="${label}">Access</p><p style="font:800 22px/1.1 ${FONT};color:${INK};margin:0">${esc(roleLabel)}</p>` +
      `<p style="${tileNote}">${esc(projectLine || access)}</p>`,
  );
  const stepRows = steps
    .map(
      ([t, d], i) =>
        `<tr><td valign="top" width="34" style="padding:0 0 14px 0"><div style="width:24px;height:24px;line-height:24px;border-radius:12px;background:${INK};color:#ffffff;text-align:center;font:700 12px/24px ${FONT}">${i + 1}</div></td>` +
        `<td valign="top" style="padding:2px 0 14px 0;font:400 14px/1.5 ${FONT};color:${MUTED}"><b style="color:${INK}">${esc(t)}.</b> ${esc(d)}</td></tr>`,
    )
    .join("");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title>
<style>@media (max-width:520px){.tile{display:block!important;width:100%!important}.tile div{min-height:0!important}.pad{padding-left:20px!important;padding-right:20px!important}}</style></head>
<body style="margin:0;padding:0;background:#eceef5">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#eceef5">Your egodash login and a link to set your password.</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#eceef5" style="background:#eceef5"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px">
${preview ? `<tr><td style="padding:0 0 10px 0;font:600 12px/1.4 ${FONT};color:#5b6178;text-align:center">Preview with sample details. No account was made, and the button only opens egodash.</td></tr>` : ""}
<tr><td class="pad" bgcolor="${INK}" style="background:${INK};background-image:linear-gradient(135deg,#0b1020 0%,#1a1650 58%,#3a1f86 100%);border-radius:18px 18px 0 0;padding:30px 34px 34px 34px">
<p style="font:800 12px/1 ${FONT};letter-spacing:.34em;color:#b3a6ff;margin:0">EGODASH</p>
<p style="font:800 28px/1.2 ${FONT};color:#ffffff;margin:22px 0 0 0">Welcome to egodash, ${esc(name)}.</p>
<p style="font:400 15px/1.55 ${FONT};color:#c8cae0;margin:10px 0 0 0">You have an account with ${esc(roleLabel)} access. Set your password to sign in.</p>
</td></tr>
<tr><td class="pad" bgcolor="#ffffff" style="background:#ffffff;padding:26px 28px 8px 28px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>${loginTile}${roleTile}</tr></table>
</td></tr>
<tr><td class="pad" bgcolor="#ffffff" style="background:#ffffff;padding:18px 34px 6px 34px">
<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 8px 0"><tr><td bgcolor="${ACCENT}" style="border-radius:10px;background:${ACCENT};background-image:linear-gradient(135deg,#8b6dff,#5b3df5)">
<a href="${esc(setup.url)}" style="display:inline-block;padding:14px 26px;font:700 15px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:10px">Set my password &rarr;</a></td></tr></table>
<p style="font:400 12px/1.5 ${FONT};color:${MUTED};margin:0">One-time link, valid until ${esc(exp)}.</p>
</td></tr>
<tr><td class="pad" bgcolor="#ffffff" style="background:#ffffff;padding:24px 34px 22px 34px">
<div style="border-top:1px solid #eceef5;padding-top:22px"><p style="font:800 18px/1.3 ${FONT};color:${INK};margin:0 0 16px 0">Your first steps</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${stepRows}</table></div>
<a href="${esc(dashboardUrl)}" style="display:inline-block;margin:4px 0 0 0;padding:10px 16px;border:1px solid #d9dcea;border-radius:999px;font:600 13px/1 ${FONT};color:${INK};text-decoration:none">Open egodash &rarr;</a>
</td></tr>
<tr><td class="pad" bgcolor="#f6f7fb" style="background:#f6f7fb;border-radius:0 0 18px 18px;padding:18px 34px 22px 34px;font:400 12px/1.6 ${FONT};color:#7a7f95">
${esc(help)}<br>Link expired? Ask for a new one.<br><span style="color:#a3a7bb">egodash &middot; AIThoth</span>
</td></tr>
</table>
</td></tr></table>
</body></html>`;
  return { subject, text, html };
}

/** A welcome-log entry: who emailed whom and when. Never the code or the link. */
export function applyWelcomeLog(doc, entry) {
  const sent = [...(doc.sent || []), entry];
  return { ...doc, schemaVersion: 1, generatedAt: entry.at, sent: sent.slice(-WELCOME_MAX_LOG) };
}

/** The latest entry and the number of emails that went, per person. */
export function welcomeSummary(doc) {
  const out = {};
  for (const e of doc.sent || []) {
    if (!e.operatorId) continue;               // an account email (Accounts tab), not a staff welcome
    const s = (out[e.operatorId] ||= { last: null, sent: 0 });
    s.last = e;
    if (e.ok) s.sent++;
  }
  return out;
}

export function accountIdFor(doc, staffId) {
  const base =
    String(staffId || "")
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56) || "staff";
  let id = base;
  for (let i = 2; doc.accounts[id]; i++) id = `${base}-${i}`;
  return id;
}

/**
 * The operator account for this person, made or reused, with a fresh invite.
 * Reuses the account linked to them, or an unlinked operator account with
 * their staff ID as login. Pure (the invite hash and salt come in), for the tests.
 */
export function applyStaffAccount(doc, op, whoRole, actor, nowIso, invite, registry) {
  let a = Object.values(doc.accounts || {}).find((x) => x.operatorId === op.id) || null;
  if (!a) {
    const byLogin = findAccount(doc, op.code);
    if (byLogin) {
      if (byLogin.operatorId || byLogin.role !== "operator") {
        throw new HttpError(409, `the login ${op.code} already belongs to account ${byLogin.id}`);
      }
      a = byLogin;
    }
  }
  if (a && !canManage(whoRole, a.role)) {
    throw new HttpError(403, `${op.name}'s account (${a.id}) is a ${a.role} account: a Dev sends its link from Accounts`);
  }
  if (a?.disabled) throw new HttpError(409, `${op.name}'s account (${a.id}) is disabled: enable it in Accounts first`);

  let next = doc;
  let created = false;
  let rec;
  if (a) {
    rec = { ...a, operatorId: op.id };
  } else {
    const r = applyAccountUpsert(
      doc,
      { id: accountIdFor(doc, op.code), role: "operator", login: op.code, name: op.name, operatorId: op.id },
      actor,
      nowIso,
    );
    validateAccount(r.record, doc, registry);
    rec = r.record;
    next = r.doc;
    created = true;
  }
  rec = { ...rec, invite };
  next = { ...next, accounts: { ...next.accounts, [rec.id]: rec } };
  return { doc: next, account: rec, created, hadPassword: !!a?.proofHash };
}

async function readWelcome(env) {
  const key = env.WELCOME_KEY || WELCOME_KEY_DEFAULT;
  const res = await s3Fetch({ method: "GET", ...s3Config(env, key) });
  const empty = () => ({ schemaVersion: 1, generatedAt: null, sent: [] });
  if (res.status === 404) return { doc: empty(), etag: null };
  if (res.status === 403) {
    // Not created yet reads as 403 without ListBucket: create it, create-only
    // (see readTraining).
    await res.arrayBuffer().catch(() => null);
    const put = await writeRegistry(env, empty(), null, key);
    if (put.ok) return { doc: empty(), etag: put.headers.get("etag") };
    throw new HttpError(502, `welcome log read failed (S3 403; create answered ${put.status})`);
  }
  if (!res.ok) throw new HttpError(502, `welcome log read failed (S3 ${res.status})`);
  try {
    const doc = JSON.parse(await res.text());
    doc.sent = doc.sent || [];
    return { doc, etag: res.headers.get("etag") };
  } catch {
    throw new HttpError(500, "stored welcome log is not valid JSON; restore a prior S3 version");
  }
}

async function casWelcome(env, mutate) {
  const key = env.WELCOME_KEY || WELCOME_KEY_DEFAULT;
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { doc, etag } = await readWelcome(env);
    const put = await writeRegistry(env, mutate(doc), etag, key);
    if (put.ok) return;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) throw new HttpError(502, `store rejected welcome log write (S3 ${put.status})`);
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `welcome log too contended (last S3 ${lastStatus})`);
}

const failed = (e) => ({ ok: false, error: e instanceof HttpError ? e.message : String(e?.message || e) });

/**
 * Code, account + setup link, email: each part after the person is saved, each
 * reported on its own. `opts`: {account, sendEmail, to, newCode, kind}.
 */
async function welcomePerson(env, who, op, registry, opts) {
  const actor = who.sub;
  const out = { code: null, account: { skipped: true }, setupLink: { skipped: true }, email: { skipped: true }, message: null };

  // The staff code: kept if they have one, unless a new one was asked for.
  try {
    const { access } = await readAccess(env);
    const have = access.pins[op.id];
    if (have && !opts.newCode) out.code = { ok: true, pin: have, issued: false };
    else out.code = { ok: true, pin: await issuePin(env, op.id, actor), issued: true, replaced: !!have };
  } catch (e) {
    out.code = failed(e);
  }

  // The account and its setup link, in one write.
  let accountsDoc = null;
  let setup = null;
  if (opts.account) {
    const code = randomHex(32);
    const now = new Date();
    const exp = new Date(now.getTime() + INVITE_TTL_SECONDS * 1000).toISOString();
    const invite = { hash: await sha256Hex(code), salt: randomHex(16), exp, by: actor, at: now.toISOString() };
    try {
      const r = await casAccounts(env, async (doc) => {
        accountsDoc = doc;
        const x = applyStaffAccount(doc, op, who.role, actor, now.toISOString(), invite, registry);
        return { next: x.doc, result: x };
      });
      out.account = { ok: true, id: r.account.id, login: r.account.login, created: r.created, hadPassword: r.hadPassword };
      setup = { url: setupUrl(dashboardBase(env), r.account.login, code), exp, login: r.account.login };
      out.setupLink = { ok: true, url: setup.url, exp };
    } catch (e) {
      out.account = failed(e);
      out.setupLink = { ok: false, error: "no account, so no setup link" };
    }
  }

  const pin = out.code.ok ? out.code.pin : null;
  // The email goes out complete or not at all: half the details now and the
  // rest in a second email is the confusing version.
  const held = !pin ? "the staff code could not be issued" : opts.account && !setup ? "the egodash account could not be set up" : null;
  if (opts.sendEmail && held) {
    out.email = { ok: false, held: true, to: opts.to, error: `not sent, because ${held}: fix that, then send it again` };
  }
  if (!pin && !setup) return out;

  // Replies go to whoever sent it, when their sign-in is an email address.
  if (!accountsDoc) accountsDoc = (await readAccounts(env).catch(() => ({ doc: { accounts: {} } }))).doc;
  const senderLogin = accountsDoc.accounts?.[actor]?.login || (EMAIL_RE.test(actor) ? actor : "");
  const replyTo = EMAIL_RE.test(senderLogin) ? senderLogin : null;
  const message = welcomeEmail({
    name: op.name,
    staffId: op.code,
    pin,
    setup,
    site: op.site,
    dashboardUrl: dashboardBase(env),
    replyTo,
  });
  out.message = { subject: message.subject, text: message.text };

  if (opts.sendEmail && !held) {
    const at = new Date().toISOString();
    const parts = [pin && "code", setup && "setupLink"].filter(Boolean);
    try {
      const sent = await sendEmail(env, { to: opts.to, replyTo, ...message });
      out.email = { ok: true, to: opts.to, messageId: sent.messageId, at };
    } catch (e) {
      out.email = { ...failed(e), to: opts.to, at };
    }
    try {
      const entry = {
        operatorId: op.id,
        staffId: op.code,
        to: opts.to,
        by: actor,
        at,
        kind: opts.kind || (out.account.created ? "access" : "resend"),
        parts,
        ok: !!out.email.ok,
        ...(out.email.ok ? { messageId: out.email.messageId } : { error: out.email.error }),
      };
      await casWelcome(env, (doc) => applyWelcomeLog(doc, entry));
    } catch (e) {
      out.email.logError = failed(e).error;
    }
  }
  return out;
}

/**
 * Email an account its login and setup link (Accounts tab: "Email them their
 * login"). Reports its own outcome; the setup link stays valid either way, and
 * the welcome log records who emailed whom (never the link).
 */
async function emailAccountWelcome(env, { id, name, role, projects, login, code, exp, actor, senderLogin }) {
  const at = new Date().toISOString();
  if (!EMAIL_RE.test(login)) {
    return { ok: false, to: null, at, error: "this account signs in with a staff ID, not an email address: use Staff > Give egodash access" };
  }
  const replyTo = EMAIL_RE.test(senderLogin) ? senderLogin : EMAIL_RE.test(actor) ? actor : null;
  const dashboardUrl = dashboardBase(env);
  const message = accountWelcomeEmail({ name, login, role, projects, dashboardUrl, replyTo, setup: { url: setupUrl(dashboardUrl, login, code), exp, login } });
  let out;
  try {
    const sent = await sendEmail(env, { to: login, replyTo, ...message });
    out = { ok: true, to: login, messageId: sent.messageId, at };
  } catch (e) {
    out = { ...failed(e), to: login, at };
  }
  try {
    const entry = { accountId: id, role, to: login, by: actor, at, kind: "account", parts: ["setupLink"], ok: !!out.ok,
      ...(out.ok ? { messageId: out.messageId } : { error: out.error }) };
    await casWelcome(env, (doc) => applyWelcomeLog(doc, entry));
  } catch (e) {
    out.logError = failed(e).error;
  }
  return out;
}

/** The body's email choices, checked before anything is written. */
function welcomeOptions(body, storedEmail, kind) {
  const account = body.account !== false;
  const sendEmail = body.sendEmail !== false;
  const to = String(body.email ?? storedEmail ?? "").trim();
  if (sendEmail && !EMAIL_RE.test(to)) {
    throw new HttpError(400, "an email address is needed to email their details (or untick \"Email their details\")");
  }
  if (!sendEmail && to && !EMAIL_RE.test(to)) throw new HttpError(400, `"${to}" is not an email address`);
  return { account, sendEmail, to: to || null, newCode: body.newCode === true, kind };
}

/** Save one operator record with the registry's compare-and-swap. */
async function upsertOperator(env, record, actor, mustCreate = false) {
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { registry, etag } = await readRegistry(env);
    const same = registry.operators.find((o) => o.id === record.id);
    if (mustCreate && same) throw new HttpError(409, `${same.name} (${same.code}) is already in Staff: use "Resend welcome email" there`);
    const result = applyUpsert(registry, "operator", record, actor, new Date().toISOString());
    const put = await writeRegistry(env, result.registry, etag);
    if (put.ok) return result;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) throw new HttpError(502, `store rejected write (S3 ${put.status})`);
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `registry too contended, gave up after ${MAX_CAS_ATTEMPTS} attempts (last S3 ${lastStatus})`);
}

// ---------------------------------------------------------------------------
// Authentication
// ---------------------------------------------------------------------------
//
// Two ways in, and the good one is first.
//
// **Cloudflare Access (recommended).** Access authenticates the person at the
// edge with real SSO and hands the Worker a signed JWT to verify. That gives a
// per-person identity for the audit trail, no password anywhere in the bundle,
// and roughly a millisecond of CPU.
//
// **A shared password (fallback), with the slow hashing done in the browser.**
// The obvious version of this does not fit: the Workers free plan allows 10 ms
// of CPU per request, and PBKDF2 at the 310k iterations used elsewhere in this
// app costs about 300 ms. Rather than weaken the KDF to fit the budget, the
// client derives the proof -- 310k iterations, where 300 ms is nothing -- and
// sends that, and the Worker only has to SHA-256 it once to check. The stored
// secret is a hash of a hash, so it is still useless to anyone who reads it,
// and the KDF is at full strength. It is just running where there is time.
//
// The proof uses its own salt, distinct from the adminVault salt, so the value
// sent here can never be the key that decrypts that vault.

async function verifyAccessJwt(request, env) {
  const team = env.CF_ACCESS_TEAM_DOMAIN;
  const aud = env.CF_ACCESS_AUD;
  if (!team || !aud) return null;

  const jwt = request.headers.get("cf-access-jwt-assertion");
  if (!jwt) return null;

  const [h, p, s] = jwt.split(".");
  if (!h || !p || !s) return null;

  const certsUrl = `https://${team}/cdn-cgi/access/certs`;
  const cache = caches.default;
  let certRes = await cache.match(certsUrl);
  if (!certRes) {
    certRes = await fetch(certsUrl);
    if (!certRes.ok) return null;
    certRes = new Response(certRes.body, certRes);
    certRes.headers.set("cache-control", "max-age=3600");
    await cache.put(certsUrl, certRes.clone());
  }
  const { keys } = await certRes.json();

  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h)));
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;

  const key = await crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    b64urlDecode(s),
    encoder.encode(`${h}.${p}`),
  );
  if (!ok) return null;

  const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(p)));
  const audOk = Array.isArray(claims.aud) ? claims.aud.includes(aud) : claims.aud === aud;
  if (!audOk) return null;
  if (claims.exp && claims.exp * 1000 < Date.now()) return null;

  return claims.email || claims.sub || "access-user";
}

/**
 * A session token: `{sub, role, name?, op?, projects?, exp}`, HMAC-signed with
 * SESSION_SECRET. The role rides in the token so every Worker that shares the
 * secret (projects, monitoring) can enforce it without a lookup.
 */
async function mintToken(subject, env, claims = {}) {
  const payload = b64url(
    encoder.encode(
      JSON.stringify({
        sub: subject,
        ...claims,
        exp: Math.floor(Date.now() / 1000) + TOKEN_TTL_SECONDS,
      }),
    ),
  );
  const sig = b64url(await hmac(encoder.encode(env.SESSION_SECRET), payload));
  return `${payload}.${sig}`;
}

async function verifyToken(token, env) {
  if (!token || !env.SESSION_SECRET) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = b64url(await hmac(encoder.encode(env.SESSION_SECRET), payload));
  if (!timingSafeEqual(sig, expected)) return null;
  try {
    const claims = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
    if (!claims.exp || claims.exp * 1000 < Date.now()) return null;
    if (!claims.sub || claims.kind === "project-client") return null;
    // Tokens minted before roles existed were all admins: they get Lead
    // rights until they expire (12 h), never Dev.
    return {
      sub: claims.sub,
      role: ROLES.includes(claims.role) ? claims.role : "lead",
      op: claims.op || null,
      name: claims.name || null,
      projects: Array.isArray(claims.projects) ? claims.projects : [],
    };
  } catch {
    return null;
  }
}

/** `{"boris":"<sha256 of the client-derived proof>", ...}` — names, so the
 *  audit trail says who, not just "admin". */
function adminUsers(env) {
  const parse = (v) => {
    try {
      return JSON.parse(v || "{}");
    } catch {
      return {};
    }
  };
  // ADMIN_USERS_EXTRA adds admins without re-entering the existing ones, and so
  // does a secret per person, ADMIN_USER_<NAME> = "<hash>" (name lower-cased):
  // Cloudflare can't show a secret's value, so adding to a JSON secret means
  // knowing everyone already in it.
  const single = {};
  for (const [k, v] of Object.entries(env)) {
    const m = /^ADMIN_USER_([A-Z0-9_]+)$/.exec(k);
    if (m && typeof v === "string" && /^[0-9a-f]{64}$/.test(v.trim())) single[m[1].toLowerCase()] = v.trim();
  }
  return { ...single, ...parse(env.ADMIN_USERS_EXTRA), ...parse(env.ADMIN_USERS) };
}

async function whoami(request, env) {
  const viaAccess = await verifyAccessJwt(request, env);
  if (viaAccess) {
    // A Cloudflare Access user is on the team; their account says how far.
    const { doc } = await readAccounts(env).catch(() => ({ doc: { accounts: {} } }));
    const acct = findAccount(doc, viaAccess);
    return { sub: acct?.id || viaAccess, role: acct && !acct.disabled ? acct.role : "lead", op: acct?.operatorId || null, name: acct?.name || null };
  }
  const auth = request.headers.get("authorization") || "";
  const m = /^Bearer\s+(.+)$/i.exec(auth);
  return m ? verifyToken(m[1], env) : null;
}

// ---------------------------------------------------------------------------
// Accounts — pure parts exported for selftest.mjs
// ---------------------------------------------------------------------------
//
// accounts.json: {schemaVersion:1, accounts:{<id>:{id, login, role, name,
// company?, operatorId?, projects?, salt, iterations, proofHash, invite?,
// disabled?, provenance}}}. `proofHash` is sha256(PBKDF2(password, salt)):
// the browser runs the KDF, the Worker one SHA-256 (see the note above).

const EMPTY_ACCOUNTS = { schemaVersion: 1, accounts: {} };
// An email, or a staff ID (MY-001; older OP-012 / DEV-01 style too).
const LOGIN_RE = /^([^\s@]+@[^\s@]+\.[^\s@]+|[A-Z]{2,4}-\d{2,})$/i;
const ACCOUNT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function normLogin(login) {
  const v = String(login || "").trim();
  return v.includes("@") ? v.toLowerCase() : v.toUpperCase();
}

export function findAccount(doc, login) {
  const l = normLogin(login);
  return Object.values(doc.accounts || {}).find((a) => normLogin(a.login) === l) || null;
}

/** What a caller may see of an account: never the salt, proof or invite hash. */
export function publicAccount(a) {
  return {
    id: a.id,
    login: a.login,
    role: a.role,
    name: a.name,
    company: a.company || null,
    operatorId: a.operatorId || null,
    projects: a.projects || [],
    disabled: !!a.disabled,
    hasPassword: !!a.proofHash,
    invitePending: !!(a.invite && Date.parse(a.invite.exp) > Date.now()),
    inviteExp: a.invite?.exp || null,
    provenance: a.provenance || null,
  };
}

/** Dev manages every account; a Lead only operators. */
export function canManage(actorRole, targetRole) {
  if (actorRole === "dev") return true;
  return actorRole === "lead" && targetRole === "operator";
}

export function validateAccount(rec, doc, registry) {
  if (!ACCOUNT_ID_RE.test(rec.id || "")) throw new HttpError(400, "account id: lower-case letters, digits, . _ -");
  if (!ROLES.includes(rec.role)) throw new HttpError(400, `role must be one of ${ROLES.join(", ")}`);
  if (!LOGIN_RE.test(String(rec.login || "").trim())) throw new HttpError(400, "login must be an email address or a staff ID such as MY-001");
  requireString(rec, "name", "account");
  const clash = findAccount(doc, rec.login);
  if (clash && clash.id !== rec.id) throw new HttpError(409, `login ${rec.login} already belongs to ${clash.id}`);
  if (rec.role === "operator" && !rec.operatorId) throw new HttpError(400, "an operator account needs operatorId");
  // Operators, and Leads or Devs who also record, are linked to their person
  // in Staff: that is whose takes "My performance" shows.
  if (rec.operatorId) {
    if (rec.role === "client") throw new HttpError(400, "a client account cannot be linked to a staff member");
    if (registry && !registry.operators.some((o) => o.id === rec.operatorId)) {
      throw new HttpError(400, `no person with id "${rec.operatorId}" in the registry`);
    }
    const other = Object.values(doc.accounts || {}).find((a) => a.id !== rec.id && a.operatorId === rec.operatorId);
    if (other) throw new HttpError(409, `that staff member is already linked to account ${other.id}`);
  }
  if (rec.projects != null && (!Array.isArray(rec.projects) || rec.projects.some((p) => typeof p !== "string"))) {
    throw new HttpError(400, "projects must be a list of project ids");
  }
}

/** Merge an edit into the stored account; credentials are never taken from the body. */
export function applyAccountUpsert(doc, body, actor, nowIso) {
  const prev = doc.accounts[body.id];
  const rec = {
    ...(prev || {}),
    id: body.id,
    login: normLogin(body.login ?? prev?.login),
    role: body.role ?? prev?.role,
    name: String(body.name ?? prev?.name ?? "").trim(),
    company: body.company ?? prev?.company ?? null,
    operatorId: (body.role ?? prev?.role) === "client" ? null : body.operatorId !== undefined ? body.operatorId || null : prev?.operatorId ?? null,
    projects: (body.role ?? prev?.role) === "client" ? body.projects ?? prev?.projects ?? [] : [],
    disabled: body.disabled != null ? !!body.disabled : !!prev?.disabled,
    provenance: {
      createdAt: prev?.provenance?.createdAt || nowIso,
      createdBy: prev?.provenance?.createdBy || actor,
      updatedAt: nowIso,
      updatedBy: actor,
    },
  };
  return { doc: { ...doc, accounts: { ...doc.accounts, [rec.id]: rec } }, record: rec, created: !prev };
}

function randomHex(bytes) {
  const b = new Uint8Array(bytes);
  crypto.getRandomValues(b);
  return hex(b);
}

async function readAccounts(env) {
  const cfg = s3Config(env, env.ACCOUNTS_KEY || ACCOUNTS_KEY_DEFAULT);
  const res = await s3Fetch({ method: "GET", ...cfg });
  if (res.status === 404) return { doc: structuredClone(EMPTY_ACCOUNTS), etag: null };
  if (!res.ok) throw new HttpError(502, `accounts read failed (S3 ${res.status})`);
  try {
    const doc = JSON.parse(await res.text());
    doc.accounts = doc.accounts || {};
    return { doc, etag: res.headers.get("etag") };
  } catch {
    throw new HttpError(500, "stored accounts are not valid JSON; restore a prior S3 version");
  }
}

async function casAccounts(env, mutate) {
  const key = env.ACCOUNTS_KEY || ACCOUNTS_KEY_DEFAULT;
  let lastStatus = 0;
  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { doc, etag } = await readAccounts(env);
    const { next, result } = await mutate(doc);
    const put = await writeRegistry(env, next, etag, key);
    if (put.ok) return result;
    lastStatus = put.status;
    if (put.status !== 412 && put.status !== 409) throw new HttpError(502, `store rejected accounts write (S3 ${put.status})`);
    await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
  }
  throw new HttpError(503, `accounts too contended (last S3 ${lastStatus})`);
}

/** A salt for a login with no account: stable, so probing cannot tell them apart. */
async function decoySalt(env, login) {
  return hex(await hmac(encoder.encode(env.SESSION_SECRET || "decoy"), `salt:${normLogin(login)}`)).slice(0, 32);
}

function tokenClaims(a) {
  return {
    role: a.role,
    name: a.name,
    ...(a.operatorId ? { op: a.operatorId } : {}),
    ...(a.role === "client" ? { projects: a.projects || [] } : {}),
  };
}

/**
 * A Dev's "View as" (header X-View-As: `role=lead&op=op-1&projects=a,b`): the
 * dashboard shows what that role sees, and so do the Workers. Only ever honoured
 * for a Dev's token, so it can only narrow rights, never widen them, and the
 * view is read-only.
 */
export function parseViewAs(value) {
  if (!value) return null;
  const q = new URLSearchParams(String(value));
  const role = q.get("role");
  if (!["lead", "client", "operator", "public"].includes(role)) return null;
  const op = (q.get("op") || "").trim() || null;
  const projects = (q.get("projects") || "").split(",").map((x) => x.trim()).filter(Boolean);
  return { role, op, projects };
}

function requireRole(who, roles) {
  if (!who || !roles.includes(who.role)) throw new HttpError(403, "your account cannot do this");
}

// ---------------------------------------------------------------------------
// Router
// ---------------------------------------------------------------------------

function json(body, status, cors, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...cors,
      ...extra,
      "content-type": "application/json",
      "cache-control": "no-store",
    },
  });
}

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*",
      "Access-Control-Allow-Methods": "GET,PUT,DELETE,POST,OPTIONS",
      "Access-Control-Allow-Headers": "content-type,authorization,x-view-as",
      "Access-Control-Max-Age": "86400",
    };
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    try {
      // Report what resolves, so a missing variable shows up here rather than
      // as a 500 on somebody's first save.
      if (path === "/health") {
        const cfg = s3Config(env);
          return json(
            {
              ok: true,
              schemaVersion: SCHEMA_VERSION,
              store: cfg.bucket ? `s3://${cfg.bucket}/${cfg.key}` : null,
              staffCodes: cfg.bucket ? `s3://${cfg.bucket}/${env.ACCESS_KEY || ACCESS_KEY_DEFAULT}` : null,
              flags: cfg.bucket ? `s3://${cfg.bucket}/${env.FLAGS_KEY || FLAGS_KEY_DEFAULT}` : null,
              feedback: cfg.bucket ? `s3://${cfg.bucket}/${env.FEEDBACK_KEY || FEEDBACK_KEY_DEFAULT}` : null,
              training: cfg.bucket ? `s3://${cfg.bucket}/${env.TRAINING_KEY || TRAINING_KEY_DEFAULT}` : null,
              welcomeLog: cfg.bucket ? `s3://${cfg.bucket}/${env.WELCOME_KEY || WELCOME_KEY_DEFAULT}` : null,
              email: { ...(await emailStatus(env, false)), dashboard: dashboardBase(env) },
            signable: !!(cfg.accessKeyId && cfg.secretAccessKey && cfg.region),
            auth: {
              cloudflareAccess: !!(env.CF_ACCESS_TEAM_DOMAIN && env.CF_ACCESS_AUD),
              password: Object.keys(adminUsers(env)).length > 0,
              sessionSecret: !!env.SESSION_SECRET,
            },
          },
          200,
          cors,
        );
      }

      // Public: the client needs these to derive its proof. They are not
      // secret -- a salt never is -- and withholding them would only stop the
      // legitimate client from logging in.
      if (path === "/auth/params" && request.method === "GET") {
        const login = url.searchParams.get("login");
        const iterations = Number(env.ADMIN_KDF_ITERATIONS || KDF_ITERATIONS);
        if (!login) return json({ salt: env.ADMIN_PROOF_SALT || "", iterations }, 200, cors);
        const { doc } = await readAccounts(env);
        const a = findAccount(doc, login);
        const setup = url.searchParams.get("setup") === "1";
        const salt = setup ? a?.invite?.salt : a?.salt;
        return json(
          { salt: salt || (await decoySalt(env, login)), iterations: (setup ? null : a?.iterations) || iterations },
          200,
          cors,
        );
      }

      if (path === "/auth" && request.method === "POST") {
        if (!env.SESSION_SECRET) {
          return json({ error: "SESSION_SECRET not configured" }, 500, cors);
        }
        const body = await request.json().catch(() => ({}));
        const login = String(body.login || body.user || "");
        const proofHash = await sha256Hex(String(body.proof || ""));
        const { doc } = await readAccounts(env);
        const a = findAccount(doc, login);
        if (a && !a.disabled && a.proofHash && timingSafeEqual(proofHash, a.proofHash)) {
          return json(
            { token: await mintToken(a.id, env, tokenClaims(a)), user: a.id, account: publicAccount(a) },
            200,
            cors,
          );
        }
        // The registry's original admin passwords (ADMIN_USER_* secrets), for a
        // name with no account: Lead rights, so nobody is locked out mid-move.
        const stored = !a && adminUsers(env)[login.toLowerCase()];
        if (stored && timingSafeEqual(proofHash, stored)) {
          return json({ token: await mintToken(login.toLowerCase(), env, { role: "lead" }), user: login }, 200, cors);
        }
        return json({ error: "invalid credentials" }, 401, cors);
      }

      // One-time invite: the person sets their own password; nobody else ever knows it.
      if (path === "/auth/setup" && request.method === "POST") {
        const { login, code, proof } = await request.json().catch(() => ({}));
        if (!login || !code || !/^[0-9a-f]{64}$/.test(String(proof || ""))) {
          return json({ error: "login, code and proof are required" }, 400, cors);
        }
        const codeHash = await sha256Hex(String(code));
        const proofHash = await sha256Hex(String(proof));
        const account = await casAccounts(env, async (doc) => {
          const a = findAccount(doc, login);
          const inv = a?.invite;
          if (!a || a.disabled || !inv || Date.parse(inv.exp) < Date.now() || !timingSafeEqual(codeHash, inv.hash)) {
            throw new HttpError(401, "this setup link is not valid any more; ask for a new one");
          }
          const next = structuredClone(doc);
          const rec = next.accounts[a.id];
          rec.salt = inv.salt;
          // The same count /auth/params?setup=1 gave the browser.
          rec.iterations = Number(env.ADMIN_KDF_ITERATIONS || KDF_ITERATIONS);
          rec.proofHash = proofHash;
          delete rec.invite;
          rec.provenance = { ...(rec.provenance || {}), passwordSetAt: new Date().toISOString() };
          return { next, result: rec };
        });
        return json(
          { token: await mintToken(account.id, env, tokenClaims(account)), user: account.id, account: publicAccount(account) },
          200,
          cors,
        );
      }

      let who = await whoami(request, env);
      if (!who) return json({ error: "unauthorized" }, 401, cors);
      const view = who.role === "dev" && path !== "/me" ? parseViewAs(request.headers.get("x-view-as")) : null;
      if (view) {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return json({ error: "View as is read-only: switch back to Dev to change anything" }, 403, cors);
        }
        who = { ...who, role: view.role, op: view.op, projects: view.projects, viewAs: true };
      }
      // Provenance records name the account, as they always have.
      const actor = who.sub;

      const cfg = s3Config(env);
      if (!cfg.bucket || !cfg.accessKeyId || !cfg.secretAccessKey || !cfg.region) {
        return json({ error: "registry store not configured" }, 500, cors);
      }

      // Who am I: any signed-in account. A disabled or deleted account is signed out.
      if (path === "/me" && request.method === "GET") {
        const { doc } = await readAccounts(env);
        const a = doc.accounts[who.sub];
        if (a?.disabled) return json({ error: "account disabled" }, 401, cors);
        // A role or Staff link changed since sign-in: hand back a token that
        // carries it, so the change shows without signing out and in.
        const stale = a && (a.role !== who.role || (a.operatorId || null) !== (who.op || null));
        const fresh = stale ? { token: await mintToken(a.id, env, tokenClaims(a)) } : {};
        return json({ ...(a ? publicAccount(a) : { id: who.sub, login: who.sub, role: who.role, name: who.sub }), ...fresh }, 200, cors);
      }

      // Training (see "Training" above): every signed-in role reads its own
      // progress and the projects' rules; staff record their own passes.
      if (path === "/training" && request.method === "GET") {
        const [{ registry }, { doc }] = await Promise.all([readRegistry(env), readTraining(env)]);
        const operator = who.op ? registry.operators.find((o) => o.id === who.op) || null : null;
        const rec = doc.people[trainingKey(who)] || null;
        return json(
          {
            person: {
              key: trainingKey(who),
              name: operator?.name || who.name || who.sub,
              operatorId: who.op || null,
              site: operator?.site || null,
              tracked: TRAINING_TRACKED_ROLES.includes(who.role),
              lessons: rec?.lessons || {},
              resets: rec?.resets || [],
            },
            required: requiredCourses(registry, operator),
            projects: trainingProjects(registry, who),
          },
          200,
          cors,
        );
      }
      if (path === "/training/pass" && request.method === "POST") {
        requireRole(who, TRAINING_TRACKED_ROLES);
        const body = await request.json().catch(() => null);
        if (!body) return json({ error: "body is not valid JSON" }, 400, cors);
        const { registry } = await readRegistry(env);
        const operator = who.op ? registry.operators.find((o) => o.id === who.op) || null : null;
        const result = await casTraining(env, (doc) => {
          const r = applyTrainingPass(doc, who, operator, body, new Date().toISOString());
          return { next: r.doc, result: r };
        });
        return json({ ok: true, pass: result.pass, lessons: result.person.lessons }, 200, cors);
      }
      if (path === "/training/status" && request.method === "POST") {
        requireRole(who, TRAINING_TRACKED_ROLES);
        const body = await request.json().catch(() => null);
        if (!body) return json({ error: "body is not valid JSON" }, 400, cors);
        const { registry } = await readRegistry(env);
        const operator = who.op ? registry.operators.find((o) => o.id === who.op) || null : null;
        const result = await casTraining(env, (doc) => {
          const r = applyTrainingStatus(doc, who, operator, body, new Date().toISOString());
          return { next: r.doc, result: r };
        });
        return json({ ok: true, changed: result.doc !== null, courses: result.person.courses || {} }, 200, cors);
      }
      if (path === "/training/team" && request.method === "GET") {
        requireRole(who, ["dev", "lead"]);
        const [{ registry }, { doc }, { doc: accountsDoc }] = await Promise.all([readRegistry(env), readTraining(env), readAccounts(env)]);
        return json({ people: trainingTeam(doc, registry, accountsDoc), projects: trainingProjects(registry, who) }, 200, cors);
      }
      if (path === "/training/reset" && request.method === "POST") {
        requireRole(who, ["dev", "lead"]);
        const body = await request.json().catch(() => null);
        if (!body || typeof body.key !== "string") return json({ error: "key is required" }, 400, cors);
        const cleared = await casTraining(env, (doc) => {
          const r = applyTrainingReset(doc, body.key, body.courseId ?? null, actor, new Date().toISOString());
          return { next: r.doc, result: r.cleared };
        });
        return json({ ok: true, key: body.key, courseId: body.courseId ?? null, cleared }, 200, cors);
      }

      if (path === "/accounts" && request.method === "GET") {
        requireRole(who, ["dev", "lead"]);
        const { doc } = await readAccounts(env);
        const list = Object.values(doc.accounts)
          .filter((a) => who.role === "dev" || a.role === "operator")
          .map(publicAccount)
          .sort((x, y) => x.role.localeCompare(y.role) || x.name.localeCompare(y.name));
        return json({ accounts: list }, 200, cors);
      }
      const am = /^\/accounts\/([^/]+)(\/invite)?$/.exec(path);
      if (am && (request.method === "PUT" || (am[2] && request.method === "POST"))) {
        requireRole(who, ["dev", "lead"]);
        const id = decodeURIComponent(am[1]);
        if (am[2]) {
          // {"sendEmail": true}: also email the person their login and the setup link.
          const opts = await request.json().catch(() => null);
          const wantEmail = !!(opts && opts.sendEmail === true);
          const code = randomHex(32);
          const result = await casAccounts(env, async (doc) => {
            const a = doc.accounts[id];
            if (!a) throw new HttpError(404, `no account "${id}"`);
            if (!canManage(who.role, a.role)) throw new HttpError(403, "your account cannot invite this person");
            const next = structuredClone(doc);
            const exp = new Date(Date.now() + INVITE_TTL_SECONDS * 1000).toISOString();
            next.accounts[id].invite = { hash: await sha256Hex(code), salt: randomHex(16), exp, by: actor, at: new Date().toISOString() };
            return { next, result: { login: a.login, exp, name: a.name, role: a.role, projects: a.projects || [], senderLogin: doc.accounts[actor]?.login || "" } };
          });
          const { name, role, projects, senderLogin, ...pub } = result;
          let email;
          if (wantEmail) email = await emailAccountWelcome(env, { id, name, role, projects, login: pub.login, code, exp: pub.exp, actor, senderLogin });
          // The code is returned once and stored only as a hash; the email holds the link, never a log.
          return json({ ok: true, ...pub, code, ...(email ? { email } : {}) }, 200, cors);
        }
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) return json({ error: "body too large" }, 413, cors);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return json({ error: "body is not valid JSON" }, 400, cors);
        }
        body.id = id;
        const { registry } = await readRegistry(env);
        const result = await casAccounts(env, async (doc) => {
          const prev = doc.accounts[id];
          if (prev && !canManage(who.role, prev.role)) throw new HttpError(403, "your account cannot change this person");
          if (!canManage(who.role, body.role ?? prev?.role)) throw new HttpError(403, "your account cannot give that role");
          if (id === who.sub && (body.disabled || (body.role && body.role !== prev?.role))) {
            throw new HttpError(409, "you cannot disable your own account or change your own role");
          }
          const r = applyAccountUpsert(doc, body, actor, new Date().toISOString());
          validateAccount(r.record, doc, registry);
          return { next: r.doc, result: r };
        });
        return json({ ok: true, record: publicAccount(result.record), created: result.created }, result.created ? 201 : 200, cors);
      }

      // Everything below is the team's: Devs and Leads.
      requireRole(who, ["dev", "lead"]);

      if (path === "/registry" && request.method === "GET") {
        const { registry, etag } = await readRegistry(env);
        return json(registry, 200, cors, { etag: etag || "" });
      }

      // Staff codes: admins only, never in the registry document.
      if (path === "/staff/codes" && request.method === "GET") {
        const { access } = await readAccess(env);
        return json({ pins: access.pins, issued: access.issued }, 200, cors);
      }
      const pm = /^\/staff\/([^/]+)\/code$/.exec(path);
      if (pm && request.method === "POST") {
        const operatorId = decodeURIComponent(pm[1]);
        const { registry } = await readRegistry(env);
        const op = registry.operators.find((o) => o.id === operatorId);
        if (!op) return json({ error: `no person with id "${operatorId}"` }, 404, cors);
        if (op.state === "retired") return json({ error: `${op.name} is retired` }, 409, cors);
        const pin = await issuePin(env, operatorId, actor);
        return json({ ok: true, operatorId, pin }, 200, cors);
      }

      // Onboarding and welcome emails (see "Staff onboarding" above).
      if (path === "/staff/access" && request.method === "GET") {
        const [{ registry }, { doc: accountsDoc }, { doc: welcomeDoc }] = await Promise.all([
          readRegistry(env),
          readAccounts(env),
          readWelcome(env),
        ]);
        const byOp = new Map(Object.values(accountsDoc.accounts).filter((a) => a.operatorId).map((a) => [a.operatorId, a]));
        const summary = welcomeSummary(welcomeDoc);
        const people = {};
        for (const o of registry.operators) {
          const a = byOp.get(o.id);
          people[o.id] = {
            account: a
              ? {
                  id: a.id,
                  login: a.login,
                  role: a.role,
                  disabled: !!a.disabled,
                  hasPassword: !!a.proofHash,
                  invitePending: !!(a.invite && Date.parse(a.invite.exp) > Date.now()),
                  inviteExp: a.invite?.exp || null,
                }
              : null,
            welcome: summary[o.id]?.last || null,
            emailsSent: summary[o.id]?.sent || 0,
          };
        }
        return json({ people, email: await emailStatus(env, true) }, 200, cors);
      }
      // The welcome email with sample details, to see what people receive. Registers nobody, logs nothing.
      if (path === "/staff/welcome/preview" && request.method === "POST") {
        const body = await request.json().catch(() => ({}));
        const to = String(body?.email || "").trim();
        if (!EMAIL_RE.test(to)) return json({ error: "an email address is needed" }, 400, cors);
        const { doc } = await readAccounts(env).catch(() => ({ doc: { accounts: {} } }));
        const senderLogin = doc.accounts?.[actor]?.login || "";
        const replyTo = EMAIL_RE.test(senderLogin) ? senderLogin : null;
        const base = dashboardBase(env);
        const msg = welcomeEmail({
          name: "Alex Sample",
          staffId: "MY-000",
          pin: "4821",
          setup: { url: base, exp: new Date(Date.now() + INVITE_TTL_SECONDS * 1000).toISOString(), login: "MY-000" },
          site: "Malaysia",
          dashboardUrl: base,
          replyTo,
          preview: true,
        });
        await sendEmail(env, { to, replyTo, ...msg });
        return json({ ok: true, to, subject: msg.subject }, 200, cors);
      }
      const wm = path === "/staff/onboard" ? null : /^\/staff\/([^/]+)\/welcome$/.exec(path);
      if ((path === "/staff/onboard" || wm) && request.method === "POST") {
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) return json({ error: "body too large" }, 413, cors);
        let body;
        try {
          body = JSON.parse(raw || "{}");
        } catch {
          return json({ error: "body is not valid JSON" }, 400, cors);
        }
        if (!body || typeof body !== "object") return json({ error: "body must be a JSON object" }, 400, cors);

        if (!wm) {
          // A new person: saved first; if that fails nothing else is tried.
          const person = body.person;
          if (!person || typeof person !== "object") return json({ error: "person is required" }, 400, cors);
          const opts = welcomeOptions(body, person.email, "onboard");
          const record = { ...person, email: opts.to || undefined, state: person.state || "active" };
          const saved = await upsertOperator(env, record, actor, true);
          const parts = await welcomePerson(env, who, saved.record, saved.registry, opts);
          return json(
            { ok: true, operatorId: saved.record.id, staffId: saved.record.code, name: saved.record.name, record: saved.record, person: { ok: true, created: true }, ...parts },
            201,
            cors,
          );
        }

        // Someone already in Staff: give them egodash access, or send it again.
        let { registry } = await readRegistry(env);
        let op = registry.operators.find((o) => o.id === decodeURIComponent(wm[1]));
        if (!op) return json({ error: `no person with id "${decodeURIComponent(wm[1])}"` }, 404, cors);
        if (op.state === "retired") return json({ error: `${op.name} is retired` }, 409, cors);
        const opts = welcomeOptions(body, op.email, null);
        let person = { ok: true, updated: false };
        if (opts.to && opts.to !== (op.email || "")) {
          // Their Staff record keeps the address they were emailed at.
          try {
            const saved = await upsertOperator(env, { ...op, email: opts.to }, actor);
            op = saved.record;
            registry = saved.registry;
            person = { ok: true, updated: true };
          } catch (e) {
            person = failed(e);
          }
        }
        const parts = await welcomePerson(env, who, op, registry, opts);
        return json({ ok: true, operatorId: op.id, staffId: op.code, name: op.name, person, ...parts }, 200, cors);
      }

      // Guardrail verdicts (see "Guardrail verdicts" above).
      if (path === "/guardrail/verdicts" && request.method === "GET") {
        const { doc } = await readGuardrailVerdicts(env);
        return json({ verdicts: doc.verdicts }, 200, cors);
      }
      if (path === "/guardrail/verdict" && request.method === "POST") {
        const raw = await request.text();
        if (raw.length > 8192) return json({ error: "body too large" }, 413, cors);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return json({ error: "body is not valid JSON" }, 400, cors);
        }
        const verdict = await casGuardrailVerdicts(env, (doc) => {
          const r = applyGuardrailVerdict(doc, body, actor, new Date().toISOString());
          return { next: r.doc, result: r.verdict };
        });
        return json({ ok: true, key: body.key, verdict }, 200, cors);
      }

      // Recording flags, favourites and approvals: admins only, never in the registry document.
      if (path === "/flags" && request.method === "GET") {
        const { doc } = await readFlags(env);
        return json({ flags: doc.flags, favourites: doc.favourites, approvals: doc.approvals }, 200, cors);
      }
      const fm = /^\/(flags|favourites|approvals)\/(.+)$/.exec(path);
      if (fm && (request.method === "PUT" || request.method === "DELETE")) {
        const field = fm[1] === "flags" ? null : fm[1];
        let key;
        try {
          key = decodeURIComponent(fm[2]);
        } catch {
          return json({ error: "flag key is not valid URL encoding" }, 400, cors);
        }
        if (request.method === "DELETE") {
          const removed = await casFlags(env, (doc) => {
            const now = new Date().toISOString();
            const r = field ? applyMarkClear(doc, field, key, now) : applyFlagClear(doc, key, now);
            return { next: r.doc, result: r.removed };
          });
          return json({ ok: true, key, removed }, 200, cors);
        }
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) return json({ error: "body too large" }, 413, cors);
        let body = {};
        if (raw.trim()) {
          try {
            body = JSON.parse(raw);
          } catch {
            return json({ error: "body is not valid JSON" }, 400, cors);
          }
        }
        if (field) {
          const mark = await casFlags(env, (doc) => {
            const r = applyMarkSet(doc, field, key, body, actor, new Date().toISOString());
            return { next: r.doc, result: r.mark };
          });
          // `favourite` for dashboards built before `mark`.
          return json({ ok: true, key, mark, ...(field === "favourites" ? { favourite: mark } : {}) }, 200, cors);
        }
        const flag = await casFlags(env, (doc) => {
          const r = applyFlagSet(doc, key, body, actor, new Date().toISOString());
          return { next: r.doc, result: r.flag };
        });
        return json({ ok: true, key, flag }, 200, cors);
      }

      // Feedback for the station screens (see "Feedback from Monitoring" above).
      if (path === "/feedback/images" && request.method === "POST") {
        const bytes = await request.arrayBuffer();
        if (bytes.byteLength > FEEDBACK_MAX_IMAGE_BYTES) {
          return json({ error: `image is over ${FEEDBACK_MAX_IMAGE_BYTES >> 10} KB` }, 413, cors);
        }
        if (!isJpeg(bytes)) return json({ error: "image must be a JPEG" }, 400, cors);
        const imageId = feedbackId();
        const put = await s3Fetch({
          method: "PUT",
          ...s3Config(env, `${FEEDBACK_IMAGE_PREFIX}${imageId}.jpg`),
          body: bytes,
          headers: { "content-type": "image/jpeg", "if-none-match": "*" },
        });
        if (!put.ok) return json({ error: `store rejected the image (S3 ${put.status})` }, 502, cors);
        return json({ ok: true, imageId }, 201, cors);
      }
      if (path === "/feedback" && request.method === "POST") {
        const raw = await request.text();
        if (raw.length > MAX_BODY_BYTES) return json({ error: "body too large" }, 413, cors);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          return json({ error: "body is not valid JSON" }, 400, cors);
        }
        const { registry } = await readRegistry(env);
        const nowIso = new Date().toISOString();
        const item = buildFeedbackItem(body, registry, who, nowIso, feedbackId());
        if (item.image) {
          // A plain GET, not HEAD: HEAD from the deployed Worker failed for
          // images that were stored (2026-12-05), while GET is what every other
          // read here uses. The image is small (FEEDBACK_MAX_IMAGE_BYTES).
          const got = await s3Fetch({ method: "GET", ...s3Config(env, item.image) });
          if (got.status === 404) return json({ error: "the image was not stored; upload it again" }, 400, cors);
          if (!got.ok) return json({ error: `could not check the image (S3 ${got.status})` }, 502, cors);
          await got.arrayBuffer();
        }
        await casFeedback(env, (doc) => ({ next: applyFeedbackAdd(doc, item, nowIso), result: null }));
        return json({ ok: true, item }, 201, cors);
      }
      if (path === "/feedback" && request.method === "GET") {
        const [{ doc }, { registry }] = await Promise.all([readFeedback(env), readRegistry(env)]);
        const days = Math.min(365, Math.max(1, Number(url.searchParams.get("days")) || 30));
        const since = Date.now() - days * 86400_000;
        const items = doc.items.filter((i) => Date.parse(i.createdAt) >= since);
        const max = Number(env.FEEDBACK_MAX_STATION) || undefined;
        const ackDocs = await readAckDocs(env, feedbackStations(registry, doc.items, max));
        return json(
          {
            items: mergeFeedbackAcks(items, ackDocs, registry, Date.now()),
            stationsRead: ackDocs.map((d) => String(d.station)),
            teamTtlDays: FEEDBACK_TEAM_TTL_DAYS,
          },
          200,
          cors,
        );
      }
      const fbm = /^\/feedback\/(fb-[0-9a-z-]{3,60})\/(image|retract)$/.exec(path);
      if (fbm && fbm[2] === "image" && request.method === "GET") {
        const res = await s3Fetch({ method: "GET", ...s3Config(env, `${FEEDBACK_IMAGE_PREFIX}${fbm[1]}.jpg`) });
        if (res.status === 404) return json({ error: "no image" }, 404, cors);
        if (!res.ok) return json({ error: `image read failed (S3 ${res.status})` }, 502, cors);
        return new Response(res.body, {
          status: 200,
          headers: { ...cors, "content-type": "image/jpeg", "cache-control": "private, max-age=3600" },
        });
      }
      if (fbm && fbm[2] === "retract" && request.method === "POST") {
        const item = await casFeedback(env, (doc) => {
          const r = applyFeedbackRetract(doc, fbm[1], actor, new Date().toISOString());
          return { next: r.doc, result: r.item };
        });
        return json({ ok: true, item }, 200, cors);
      }

      const m = /^\/registry\/(task|operator|asset|environment|assignment|station|project)\/(.+)$/.exec(path);
      if (m && (request.method === "PUT" || request.method === "DELETE")) {
        const [, kind, id] = m;

        let record = null;
        if (request.method === "PUT") {
          const raw = await request.text();
          if (raw.length > MAX_BODY_BYTES) {
            return json({ error: "record too large" }, 413, cors);
          }
          try {
            record = JSON.parse(raw);
          } catch {
            return json({ error: "body is not valid JSON" }, 400, cors);
          }
          record.id = decodeURIComponent(id);
        }
        const hard = url.searchParams.get("hard") === "1";

        // Compare-and-swap. A 412 means somebody else committed between our
        // read and our write, so the merge is redone against their result
        // rather than over the top of it. Bounded, because a caller stuck in
        // a livelock deserves an error rather than an infinite spin.
        let lastStatus = 0;
        for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
          const { registry, etag } = await readRegistry(env);
          const nowIso = new Date().toISOString();

          let next, result;
          if (request.method === "PUT") {
            result = applyUpsert(registry, kind, record, actor, nowIso);
            next = result.registry;
          } else {
            next = applyDelete(registry, kind, decodeURIComponent(id), actor, nowIso, hard);
          }

          const put = await writeRegistry(env, next, etag);
          if (put.ok) {
            const extra = {};
            // A new person gets their login code with the save, so whoever
            // added them can hand it over straight away. A failure here
            // leaves the person saved and codeless, which the staff table
            // shows with a "Generate code" button, rather than failing a
            // save that did land.
            if (kind === "operator" && request.method === "PUT" && result.created) {
              try {
                extra.pin = await issuePin(env, result.record.id, actor);
              } catch (e) {
                extra.pinError = e instanceof HttpError ? e.message : String(e);
              }
            }
            if (kind === "operator" && request.method === "DELETE" && hard) {
              try {
                await casAccess(env, (access) => ({
                  next: applyPinRemove(access, decodeURIComponent(id), nowIso),
                  result: null,
                }));
              } catch (e) {
                extra.pinError = e instanceof HttpError ? e.message : String(e);
              }
            }
            return json(
              request.method === "PUT"
                ? { ok: true, record: result.record, created: result.created, replaced: result.replaced, ...extra }
                : { ok: true, deleted: decodeURIComponent(id), hard, ...extra },
              request.method === "PUT" && result.created ? 201 : 200,
              cors,
            );
          }
          lastStatus = put.status;
          if (put.status !== 412 && put.status !== 409) {
            return json({ error: `store rejected write (S3 ${put.status})` }, 502, cors);
          }
          // Backing off a little keeps two racing writers from resynchronising
          // on the same retry beat and colliding again.
          await new Promise((r) => setTimeout(r, 40 * (attempt + 1) + Math.random() * 40));
        }
        return json(
          { error: `registry too contended, gave up after ${MAX_CAS_ATTEMPTS} attempts (last S3 ${lastStatus})` },
          503,
          cors,
        );
      }

      return json({ error: "not found" }, 404, cors);
    } catch (err) {
      if (err instanceof HttpError) {
        return json({ error: err.message }, err.status, cors);
      }
      return json({ error: `unhandled: ${err}` }, 500, cors);
    }
  },
};
