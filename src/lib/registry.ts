// The production registry: tasks, operators, scanned objects, and the 3D
// assets and environments they are reconstructed into.
//
// This is the authoring side of the pipeline. Everything here is written by an
// admin on this dashboard and read by two very different consumers:
//
//   - Recording stations, which pull the task list and its object references
//     so an operator can pick them on the rig without typing free text into a
//     dataset that later has to be queried.
//   - Postprocessing and simulation, which resolve a recording's objects and
//     environment into actual USD assets and Gaussian splats.
//
// Two decisions below are load-bearing and worth stating up front, because
// they are cheap now and very expensive to retrofit.
//
// **Tasks are versioned.** An operator records against the instructions that
// existed at that moment. If an admin later rewrites a task description, every
// past recording would silently start claiming it followed instructions that
// did not exist when it was made. Recordings pin `taskVersion`, so the
// dataset can always answer "what was this person actually told to do".
//
// **Objects are a union, not a nullable reference.** Most objects in a scene
// have never been scanned, and pretending otherwise gets you a table full of
// rows whose only real content is a name. An object reference is therefore
// either a link to a scanned asset or a plain label, and both are first-class.
// A label can be promoted to a scan later without touching the recordings that
// used it.

// ---------------------------------------------------------------------------
// Shared
// ---------------------------------------------------------------------------

/** Where a station is collecting. Mirrors COLLECTION_SITES in the recorder. */
export const COLLECTION_SITES = [
  "Malaysia",
  "Indonesia",
  "US San Mateo",
  "Beijing",
  "Philippines",
] as const;

export type CollectionSite = (typeof COLLECTION_SITES)[number];

/** Bump together with the writer; readers tolerate older payloads.
 *  v2 added `assignments`. */
export const REGISTRY_SCHEMA_VERSION = 3;

/**
 * Audit trail. Every registry record carries one, because the first question
 * asked about a bad task description is always who wrote it and when.
 */
export type Provenance = {
  createdAt: string;
  createdBy: string;
  updatedAt?: string;
  updatedBy?: string;
};

/** An `s3://bucket/key` pointer. Files live in S3; the registry stores paths. */
export type S3Uri = string;

export type LifecycleState = "draft" | "active" | "retired";

// ---------------------------------------------------------------------------
// Objects of interaction
// ---------------------------------------------------------------------------

/**
 * A thing a person touches during a task.
 *
 * The scanned variant points at a reconstructed asset. The described variant
 * is just words, and is the common case: an operator opening a fridge
 * interacts with a fridge whether or not anyone has photogrammetried it.
 *
 * Keeping these in one union means a query for "recordings involving a kettle"
 * finds both, and promoting a kettle from described to scanned is a change to
 * one registry row rather than a migration across every recording.
 */
export type ObjectRef =
  | { kind: "scanned"; assetId: string; note?: string }
  | { kind: "described"; label: string; note?: string };

export function objectRefLabel(
  ref: ObjectRef,
  assets: Map<string, Asset3D> | Asset3D[],
): string {
  if (ref.kind === "described") return ref.label;
  const map = Array.isArray(assets)
    ? new Map(assets.map((a) => [a.id, a]))
    : assets;
  // A dangling id is a real state -- an asset can be retired while recordings
  // still reference it -- and it should read as a broken link rather than as
  // an object with no name.
  return map.get(ref.assetId)?.name ?? `Unknown asset (${ref.assetId})`;
}

export function isObjectRefResolvable(
  ref: ObjectRef,
  assets: Map<string, Asset3D>,
): boolean {
  return ref.kind === "described" || assets.has(ref.assetId);
}

// ---------------------------------------------------------------------------
// 3D assets
// ---------------------------------------------------------------------------

/**
 * How an asset can be manipulated, which is what decides whether a simulator
 * can use it for anything beyond set dressing.
 *
 * These map onto USD/PhysX concepts rather than onto visual categories, since
 * "has a hinge" is what a policy needs to know and "is a cupboard" is not.
 */
export const ASSET_MECHANISMS = [
  "rigid",
  "articulated-hinge",
  "articulated-slide",
  "deformable",
  "fluid-container",
  "cloth",
] as const;

export type AssetMechanism = (typeof ASSET_MECHANISMS)[number];

/**
 * Simulation-relevant properties carried alongside the file.
 *
 * All optional. A scan starts life as geometry and acquires physics later, and
 * a schema that demands mass up front just gets filled with zeroes.
 */
export type AssetUsdProperties = {
  mechanisms?: AssetMechanism[];
  /** Kilograms. */
  massKg?: number;
  /** Metres, in the asset's own rest pose: [x, y, z]. */
  dimensionsM?: [number, number, number];
  /** Named joints/prims a policy can drive, e.g. "door_hinge", "lid". */
  articulations?: string[];
  /** Whether the asset carries collision geometry, not just a render mesh. */
  hasCollision?: boolean;
  /** Whether physical materials (friction, restitution) are authored. */
  hasPhysicsMaterial?: boolean;
  /** Anything not worth a column yet. */
  extra?: Record<string, string | number | boolean>;
};

export type Asset3D = {
  id: string;
  name: string;
  description?: string;
  /** Free-form grouping for the browser: "kitchen", "tools", "furniture". */
  category?: string;
  tags?: string[];
  /** The USD/USDZ. Null while an asset is registered but not yet uploaded. */
  usdUri?: S3Uri | null;
  /** Source scan, kept so an asset can be re-reconstructed from raw capture. */
  sourceScanUri?: S3Uri | null;
  thumbnailUri?: S3Uri | null;
  usd?: AssetUsdProperties;
  state: LifecycleState;
  provenance: Provenance;
};

/** An asset is only usable in simulation once it has a file and collision. */
export function assetReadiness(a: Asset3D): {
  ready: boolean;
  missing: string[];
} {
  const missing: string[] = [];
  if (!a.usdUri) missing.push("USD file");
  if (!a.usd?.mechanisms?.length) missing.push("mechanism");
  if (!a.usd?.hasCollision) missing.push("collision geometry");
  return { ready: missing.length === 0, missing };
}

// ---------------------------------------------------------------------------
// 3D environments
// ---------------------------------------------------------------------------

/**
 * A placement of an asset inside an environment.
 *
 * The transform is stored, the asset is not: an environment holding fifteen
 * chairs is fifteen small rows pointing at one asset, and editing that chair
 * updates all fifteen. Copying the asset in would make the environment a
 * snapshot that silently rots as the asset improves.
 *
 * `replacesRegion` is the interesting field. An environment is a Gaussian
 * splat of a real room with some of its contents swapped for simulatable
 * assets, so a placement usually corresponds to something already present in
 * the splat that must be masked out. Recording which region it replaces is
 * what lets the fuse be regenerated instead of hand-composed each time.
 */
export type AssetPlacement = {
  id: string;
  assetId: string;
  /** Metres, environment origin. */
  position: [number, number, number];
  /** Quaternion [x, y, z, w]; identity when the asset's rest pose is correct. */
  rotation: [number, number, number, number];
  /** Uniform, or per-axis when a scan needs squashing to fit. */
  scale: number | [number, number, number];
  /** Axis-aligned box in the splat this placement masks out, if any. */
  replacesRegion?: {
    min: [number, number, number];
    max: [number, number, number];
  } | null;
  label?: string;
};

export type Environment3D = {
  id: string;
  name: string;
  description?: string;
  site?: CollectionSite | string;
  /** The Gaussian splat capture of the real space. */
  splatUri?: S3Uri | null;
  /** Splat format, since these are not interchangeable downstream. */
  splatFormat?: "ply" | "splat" | "ksplat" | "spz" | "other";
  thumbnailUri?: S3Uri | null;
  /** Assets composed into the splat. See AssetPlacement. */
  placements: AssetPlacement[];
  state: LifecycleState;
  provenance: Provenance;
};

/** Distinct assets an environment depends on, for a "what breaks if I retire
 * this asset" check before letting an admin retire one. */
export function environmentAssetIds(env: Environment3D): string[] {
  return [...new Set(env.placements.map((p) => p.assetId))];
}

export function environmentsUsingAsset(
  assetId: string,
  envs: Environment3D[],
): Environment3D[] {
  return envs.filter((e) => e.placements.some((p) => p.assetId === assetId));
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

/**
 * What the operator is asked to do.
 *
 * `headline` is what the rig shows in large type; `description` is the detail
 * behind the dropdown. That split exists because the operator reads the
 * headline while wearing the camera and the description while preparing, and
 * collapsing them into one field makes both worse.
 */
export type TaskDefinition = {
  id: string;
  /** Stable key stamped into recordings and S3 prefixes. Never re-used. */
  slug: string;
  /** Incremented on every content edit. Recordings pin the value in force. */
  version: number;
  name: string;
  headline: string;
  description: string;
  /** Shown as a checklist on the rig before the take. */
  steps?: string[];
  /** Things that make a take unusable, in the operator's words. */
  pitfalls?: string[];
  objects: ObjectRef[];
  /** Environments this task is expected to be performed in. */
  environmentIds?: string[];
  /** Sites where this task is being collected. Empty means anywhere. */
  sites?: (CollectionSite | string)[];
  /** Categories ("Culinary work", "Car care"): how the station's task picker and
   *  Data operations group the list. Cosmetic: editing them bumps no version. */
  tags?: string[];
  /** Guidance, not enforcement: the rig warns rather than blocks. */
  targetDurationSec?: { min?: number; max?: number };
  /** How many good takes are wanted, for yield tracking. */
  targetTakes?: number;
  /** The operator-facing text in other languages. Rigs fall back to English
   *  field by field. `name` stays the English one everywhere it is a key:
   *  recording folders and S3 prefixes are named after it. */
  i18n?: { zh?: TaskTranslation };
  state: LifecycleState;
  provenance: Provenance;
};

export type TaskTranslation = {
  name?: string;
  headline?: string;
  description?: string;
  steps?: string[];
  pitfalls?: string[];
};

/**
 * Fields whose edit means operators are being told something new.
 *
 * Must stay in sync with TASK_CONTENT_FIELDS in infra/registry-api/worker.js,
 * which is the one that actually decides. This copy exists so the editor can
 * warn "saving this publishes v3" *before* the save, rather than leaving the
 * admin to discover the bump afterwards; the server remains authoritative.
 *
 * Cosmetic fields are deliberately absent. Recordings pin the version, so
 * bumping on a typo fix in the admin-only display name would churn them for a
 * change no operator could observe.
 */
export const TASK_CONTENT_FIELDS = [
  "headline",
  "description",
  "steps",
  "pitfalls",
  "objects",
  "environmentIds",
] as const;

export function taskContentChanged(
  before: Partial<TaskDefinition>,
  after: Partial<TaskDefinition>,
): boolean {
  return TASK_CONTENT_FIELDS.some(
    (f) => JSON.stringify(before[f] ?? null) !== JSON.stringify(after[f] ?? null),
  );
}

/** What the version will be after saving `after` over `before`. */
export function nextTaskVersion(
  before: TaskDefinition | null,
  after: Partial<TaskDefinition>,
): number {
  if (!before) return 1;
  return taskContentChanged(before, after)
    ? (before.version || 1) + 1
    : before.version || 1;
}

/** Only active tasks with somewhere to happen should reach a rig. */
export function tasksForStation(
  tasks: TaskDefinition[],
  site?: string | null,
): TaskDefinition[] {
  return tasks.filter((t) => {
    if (t.state !== "active") return false;
    if (!site || !t.sites?.length) return true;
    return t.sites.includes(site);
  });
}

/**
 * Whether a task can be handed to an operator.
 *
 * Deliberately strict about objects: a task whose object list points at a
 * retired or deleted asset will produce recordings that cannot be resolved,
 * and catching that here costs one warning instead of a re-shoot.
 */
export function taskReadiness(
  task: TaskDefinition,
  assets: Map<string, Asset3D>,
): { ready: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!task.headline.trim()) problems.push("no headline for the rig to show");
  if (!task.description.trim()) problems.push("no description");
  const dangling = task.objects.filter((o) => !isObjectRefResolvable(o, assets));
  if (dangling.length) {
    problems.push(
      `${dangling.length} object reference${dangling.length > 1 ? "s" : ""} ` +
        "point at an asset that no longer exists",
    );
  }
  return { ready: problems.length === 0, problems };
}

// ---------------------------------------------------------------------------
// Operators
// ---------------------------------------------------------------------------

/** What a person on the staff list does. A Lead also records, and shows up in
 *  Performance like everyone else; the role is for display and filtering. */
export type StaffRole = "operator" | "lead";
export const STAFF_ROLES: StaffRole[] = ["operator", "lead"];

export type Operator = {
  id: string;
  name: string;
  /** Stamped into recordings. Stable across name changes. `<site>-<NNN>`, e.g. MY-001. */
  code: string;
  /** Missing means operator. */
  role?: StaffRole;
  email?: string;
  site: CollectionSite | string;
  /** Station ids this operator normally works on. Not enforced. */
  stationIds?: string[];
  startedAt?: string;
  state: LifecycleState;
  provenance: Provenance;
};

/**
 * Staff IDs are `<site abbreviation>-<3 digits>`: MY-001 for the first person
 * in Malaysia. Mirrors SITE_CODES in infra/registry-api/worker.js, which
 * enforces it for new and changed IDs (older IDs such as DEV-01 stay valid).
 */
export const SITE_CODES: Record<string, string> = {
  Malaysia: "MY",
  Indonesia: "ID",
  "US San Mateo": "US",
  Beijing: "BEI",
  Philippines: "PH",
};
export const STAFF_CODE_RE = /^([A-Z]{2,4})-(\d{3,})$/;

export function siteCode(site: string): string | null {
  return SITE_CODES[site] ?? null;
}

/** Why a staff ID is not acceptable for this site, or null when it is. */
export function staffCodeProblem(code: string, site: string): string | null {
  const m = STAFF_CODE_RE.exec(code);
  const want = siteCode(site);
  if (!m) return `Use the site abbreviation, a dash and three digits, e.g. ${want || "MY"}-001.`;
  if (want && m[1] !== want) return `${site} staff IDs start with ${want}-.`;
  return null;
}

/** Next free staff ID for a site: MY-001, MY-002, … Editable; this is only the default. */
export function nextOperatorCode(operators: Operator[], site: string): string {
  const prefix = siteCode(site) || "XX";
  const used = new Set(operators.map((o) => o.code));
  let n = 1;
  for (const o of operators) {
    const m = STAFF_CODE_RE.exec(o.code);
    if (m && m[1] === prefix) n = Math.max(n, Number(m[2]) + 1);
  }
  const fmt = (k: number) => `${prefix}-${String(k).padStart(3, "0")}`;
  while (used.has(fmt(n))) n++;
  return fmt(n);
}

// ---------------------------------------------------------------------------
// Assignments
// ---------------------------------------------------------------------------

export type AssignmentTarget =
  | { kind: "station"; station: string }
  | { kind: "operator"; operatorId: string };

/**
 * A task handed to a station or a person.
 *
 * Locked (the default) means the station records that task and nothing else
 * until it is unassigned. When a station and the person logged in to it both
 * have one, the station's wins: it reflects how the station is physically set
 * up. Unassigning retires rather than deletes, so the list doubles as the
 * history of who was on what.
 *
 * Mirrors resolve_assignment() in the recorder's app/shift.py.
 */
export type Assignment = {
  id: string;
  /** Optional when the assignment names a project: the operator picks one of its tasks. */
  taskId?: string;
  /** The project the station or person records for (registry v3). */
  projectId?: string;
  target: AssignmentTarget;
  locked: boolean;
  note?: string;
  state: LifecycleState;
  provenance: Provenance;
};

/**
 * Settings a station applies to itself, keyed by station number. A station
 * with no entry, or a field left unset, keeps the rig's default -- so audio
 * records unless someone turns it off here. Rigs also have their own switch;
 * whichever was changed last applies (the rig compares this record's
 * provenance.updatedAt, so a save here after the rig's change wins).
 *
 * Read by the recorder's app/take_audio.py (station_audio_setting, AudioSwitch).
 */
export type StationSettings = {
  id: string;
  recordAudio?: boolean;
  state: LifecycleState;
  provenance: Provenance;
};

export function stationSettings(reg: Registry, station: string | null | undefined): StationSettings | null {
  if (!station) return null;
  return (reg.stations || []).find((s) => s.id === station && s.state !== "retired") || null;
}

/** Whether the station records audio: on unless explicitly turned off. */
export function recordsAudio(reg: Registry, station: string | null | undefined): boolean {
  return stationSettings(reg, station)?.recordAudio !== false;
}

// ---------------------------------------------------------------------------
// Projects (registry v3)
// ---------------------------------------------------------------------------

export type ProjectState = "draft" | "active" | "paused" | "closed";

/**
 * A project's contract: the rules every take is checked against. Every field
 * is optional; a rule left out is not checked. Takes record the project
 * version they were made under, so changing a rule never re-judges old takes.
 */
export type ProjectRules = {
  durationSec?: { min?: number; max?: number };
  resolution?: string;
  fps?: number[];
  maxDropPct?: number;
  maxGapMs?: number;
  brightness?: { min?: number; max?: number };
  imuMinPct?: number;
  maxFastRotationPct?: number;
  audio?: "required" | "optional" | "off";
  narration?: "live" | "post" | "none";
  handsInFrameMinPct?: number;
  maxHandSpeed?: number;
  breakAfterMin?: number;
  calibrationMaxAgeH?: number;
};

export type ProjectDocRef = { key: string; name: string; kind: "contract" | "sop" | "checklist" | "taxonomy" | "other"; uploadedAt?: string; by?: string };

export type Project = {
  id: string;
  org?: string;
  name: string;
  client?: { name?: string; accountIds?: string[] };
  description?: string;
  state: ProjectState;
  sites?: string[];
  /** Empty: any active task. */
  taskIds?: string[];
  rules?: ProjectRules;
  storage?: { rawPrefix?: string; tier?: "standard" | "archive-30d" | "archive-90d" };
  docs?: ProjectDocRef[];
  targetHours?: number;
  version?: number;
  provenance?: Provenance;
};

/** The rules of the Wirestock clip product, as a starting point for new projects. */
export const WIRESTOCK_RULES: ProjectRules = {
  durationSec: { min: 60, max: 1200 },
  resolution: "HD1080",
  fps: [30, 60],
  maxDropPct: 0.5,
  maxGapMs: 500,
  brightness: { min: 40, max: 225 },
  imuMinPct: 90,
  maxFastRotationPct: 15,
  audio: "optional",
  narration: "post",
  breakAfterMin: 15,
};

/** A project's rules in plain words, for the contract banner. */
export function describeRules(r: ProjectRules | undefined): string[] {
  if (!r) return [];
  const out: string[] = [];
  const d = r.durationSec;
  if (d?.min != null || d?.max != null) {
    const f = (s: number) => (s >= 60 ? `${Math.round(s / 6) / 10} min` : `${s} s`);
    out.push(d.min != null && d.max != null ? `${f(d.min)}–${f(d.max)} long` : d.min != null ? `at least ${f(d.min)}` : `at most ${f(d.max!)}`);
  }
  if (r.resolution || r.fps?.length) out.push([r.resolution === "HD1080" ? "1080p" : r.resolution, r.fps?.length ? `${r.fps.join("/")} fps` : ""].filter(Boolean).join(" "));
  if (r.maxDropPct != null) out.push(`≤ ${r.maxDropPct}% dropped frames`);
  if (r.maxGapMs != null) out.push(`no freeze over ${r.maxGapMs / 1000} s`);
  if (r.brightness) out.push(`brightness ${r.brightness.min ?? 0}–${r.brightness.max ?? 255}`);
  if (r.imuMinPct != null) out.push(`IMU ≥ ${r.imuMinPct}%`);
  if (r.maxFastRotationPct != null) out.push(`≤ ${r.maxFastRotationPct}% fast head motion`);
  if (r.handsInFrameMinPct != null) out.push(`hands in frame ≥ ${r.handsInFrameMinPct}%`);
  if (r.audio === "required") out.push("audio required");
  if (r.audio === "off") out.push("no audio");
  if (r.narration === "post") out.push("narration added in post");
  if (r.narration === "live") out.push("live narration");
  return out;
}

export function activeProjects(reg: Registry): Project[] {
  return (reg.projects || []).filter((p) => p.state === "active");
}

export function projectById(reg: Registry, id: string | null | undefined): Project | null {
  return id ? (reg.projects || []).find((p) => p.id === id) || null : null;
}

export function activeAssignments(reg: Registry): Assignment[] {
  return (reg.assignments || []).filter((a) => a.state === "active");
}

/** The active project a station or person is on, or was last on; null if none. */
export function lastProjectFor(reg: Registry, target: AssignmentTarget): string | null {
  const key = (t: AssignmentTarget) => (t.kind === "station" ? `station:${t.station}` : `operator:${t.operatorId}`);
  const live = new Set(activeProjects(reg).map((p) => p.id));
  const when = (a: Assignment) => a.provenance?.updatedAt || a.provenance?.createdAt || "";
  return (
    (reg.assignments || [])
      .filter((a) => key(a.target) === key(target) && a.projectId && live.has(a.projectId))
      .sort((a, b) => when(b).localeCompare(when(a)))[0]?.projectId ?? null
  );
}

export function assignmentFor(reg: Registry, target: AssignmentTarget): Assignment | null {
  return (
    activeAssignments(reg)
      .filter((a) =>
        a.target.kind === "station" && target.kind === "station"
          ? a.target.station === target.station
          : a.target.kind === "operator" && target.kind === "operator"
            ? a.target.operatorId === target.operatorId
            : false,
      )
      .sort((a, b) => stamp(b).localeCompare(stamp(a)))[0] || null
  );
}

function stamp(a: Assignment): string {
  return a.provenance?.updatedAt || a.provenance?.createdAt || "";
}

export function describeTarget(t: AssignmentTarget, operators: Operator[]): string {
  if (t.kind === "station") return `Station ${t.station}`;
  return operators.find((o) => o.id === t.operatorId)?.name || "Unknown person";
}

// ---------------------------------------------------------------------------
// Staff performance
// ---------------------------------------------------------------------------

/**
 * Per-operator throughput, derived and never stored.
 *
 * Everything here is recomputed from the session catalogue, so there is no
 * counter to drift out of sync with the recordings it claims to describe. The
 * cost is that it can only be as good as the catalogue, which is the right
 * trade: a wrong number here would be used to evaluate someone.
 */
export type OperatorStats = {
  operatorId: string;
  operatorName: string;
  site: string;
  takes: number;
  okTakes: number;
  /** Fraction of takes that passed quality. Null below a usable sample. */
  yield: number | null;
  recordedSec: number;
  /** Median seconds between consecutive takes, as a setup-time proxy. */
  medianGapSec: number | null;
  distinctTasks: number;
  firstTakeAt?: string;
  lastTakeAt?: string;
};

/** Below this a yield figure says more about luck than about the operator. */
export const MIN_TAKES_FOR_YIELD = 10;

export type TakeRecord = {
  operatorId?: string | null;
  operatorName?: string | null;
  site?: string | null;
  taskSlug?: string | null;
  startedAt?: string | null;
  durationSec?: number | null;
  qualityOk?: boolean;
};

export function summariseOperator(
  operator: Operator,
  takes: TakeRecord[],
): OperatorStats {
  const mine = takes.filter(
    (t) =>
      t.operatorId === operator.id ||
      (!!t.operatorName &&
        t.operatorName.toLowerCase() === operator.name.toLowerCase()),
  );
  const ok = mine.filter((t) => t.qualityOk).length;
  const times = mine
    .map((t) => (t.startedAt ? Date.parse(t.startedAt) : NaN))
    .filter((n) => !Number.isNaN(n))
    .sort((a, b) => a - b);

  return {
    operatorId: operator.id,
    operatorName: operator.name,
    site: operator.site,
    takes: mine.length,
    okTakes: ok,
    yield: mine.length >= MIN_TAKES_FOR_YIELD ? ok / mine.length : null,
    recordedSec: mine.reduce((sum, t) => sum + (t.durationSec || 0), 0),
    medianGapSec: medianGapSec(times),
    distinctTasks: new Set(mine.map((t) => t.taskSlug).filter(Boolean)).size,
    firstTakeAt: times.length ? new Date(times[0]).toISOString() : undefined,
    lastTakeAt: times.length
      ? new Date(times[times.length - 1]).toISOString()
      : undefined,
  };
}

/**
 * Median rather than mean, and long gaps dropped.
 *
 * The gap between takes is a proxy for how long setup takes, but the same
 * series also contains lunch, travel between rooms, and going home for the
 * night. A mean is dominated by those; a median with an hour ceiling
 * describes the working rhythm, which is the thing being asked about.
 */
const MAX_MEANINGFUL_GAP_SEC = 3600;

function medianGapSec(sortedTimes: number[]): number | null {
  if (sortedTimes.length < 2) return null;
  const gaps: number[] = [];
  for (let i = 1; i < sortedTimes.length; i++) {
    const g = (sortedTimes[i] - sortedTimes[i - 1]) / 1000;
    if (g > 0 && g <= MAX_MEANINGFUL_GAP_SEC) gaps.push(g);
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  return gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
}

// ---------------------------------------------------------------------------
// The registry document
// ---------------------------------------------------------------------------

/**
 * One JSON document holding the whole registry.
 *
 * A single document is right at this size: the whole thing is a few hundred
 * kilobytes, stations need all of it anyway, and one fetch cannot land a rig
 * on a half-updated view where a task references an asset it cannot see. It
 * stops being right somewhere in the thousands of assets, at which point the
 * assets split out and tasks keep pointing at them by id -- which the id
 * indirection above already allows for.
 */
export type Registry = {
  schemaVersion: number;
  generatedAt: string;
  tasks: TaskDefinition[];
  operators: Operator[];
  assets: Asset3D[];
  environments: Environment3D[];
  /** Absent in v1 documents. */
  assignments?: Assignment[];
  /** Absent until the first station setting is saved. */
  stations?: StationSettings[];
  /** Registry v3. */
  projects?: Project[];
  /** Set when the registry could not be read; the UI says so rather than
   * rendering an empty registry as though everything had been deleted. */
  error?: string | null;
  /**
   * Where this copy came from.
   *
   * "live" is read through the write API and is current. "snapshot" is the
   * copy baked at deploy time, which is what everyone sees when the write API
   * is not configured or nobody is signed in -- and which can be hours old.
   * Worth distinguishing on screen: an admin who has just saved something and
   * is looking at a snapshot needs to know why it is not there yet.
   */
  source?: "live" | "snapshot";
};

export const EMPTY_REGISTRY: Registry = {
  schemaVersion: REGISTRY_SCHEMA_VERSION,
  generatedAt: "",
  tasks: [],
  operators: [],
  assets: [],
  environments: [],
  assignments: [],
  stations: [],
  projects: [],
};

export function indexAssets(assets: Asset3D[]): Map<string, Asset3D> {
  return new Map(assets.map((a) => [a.id, a]));
}

/** Cross-record problems worth surfacing before anyone records against them. */
export function registryWarnings(reg: Registry): string[] {
  const out: string[] = [];
  const assets = indexAssets(reg.assets);

  for (const t of reg.tasks) {
    if (t.state !== "active") continue;
    const { ready, problems } = taskReadiness(t, assets);
    if (!ready) out.push(`Task "${t.name}": ${problems.join("; ")}`);
  }
  for (const env of reg.environments) {
    const missing = environmentAssetIds(env).filter((id) => !assets.has(id));
    if (missing.length) {
      out.push(
        `Environment "${env.name}" places ${missing.length} asset(s) that no longer exist`,
      );
    }
    if (env.state === "active" && !env.splatUri) {
      out.push(`Environment "${env.name}" is active but has no splat uploaded`);
    }
  }
  const tasks = new Map(reg.tasks.map((t) => [t.id, t]));
  for (const a of activeAssignments(reg)) {
    if (a.projectId) {
      const p = projectById(reg, a.projectId);
      if (!p || p.state !== "active") {
        out.push(`${describeTarget(a.target, reg.operators)} is on project "${p?.name ?? a.projectId}", which is not active, so the station ignores it`);
        continue;
      }
      if (!a.taskId) continue;
    }
    const t = a.taskId ? tasks.get(a.taskId) : undefined;
    if (!t || t.state !== "active") {
      out.push(
        `${describeTarget(a.target, reg.operators)} is assigned "${t?.name ?? a.taskId}", ` +
          "which is not active, so the station ignores it",
      );
    }
  }
  const codes = new Map<string, number>();
  for (const op of reg.operators) {
    codes.set(op.code, (codes.get(op.code) || 0) + 1);
  }
  for (const [code, n] of codes) {
    // Codes end up in recording metadata, so a duplicate makes two people's
    // work indistinguishable after the fact.
    if (n > 1) out.push(`Operator code "${code}" is used by ${n} people`);
  }
  return out;
}
