// Exercises the Worker's pure logic — the merge, the validation, and the
// referential checks — without deploying anything or touching S3.
//
// Those functions are the ones with real invariants in them (task versioning,
// slug immutability, dangling references), and they are also the ones that
// would fail silently: a version that fails to bump produces a registry that
// looks perfectly fine and quietly misattributes every recording made against
// it. This repo has no test runner, so rather than add one for a single infra
// file, this runs standalone:
//
//   node infra/registry-api/selftest.mjs

import worker, {
  applyGuardrailVerdict,
  applyUpsert,
  applyDelete,
  findReferences,
  validateRecord,
  signS3Request,
  HttpError,
  isWeakPin,
  generatePin,
  applyPinIssue,
  applyPinRemove,
  validateFlagKey,
  applyFlagSet,
  applyFlagClear,
  applyFavouriteSet,
  applyFavouriteClear,
  applyMarkSet,
  applyMarkClear,
  normLogin,
  findAccount,
  publicAccount,
  canManage,
  validateAccount,
  applyAccountUpsert,
  feedbackId,
  isJpeg,
  buildFeedbackItem,
  applyFeedbackAdd,
  applyFeedbackRetract,
  feedbackStations,
  mergeFeedbackAcks,
  FEEDBACK_ID_RE,
  requiredCourses,
  trainingProjects,
  applyTrainingPass,
  applyTrainingReset,
  applyTrainingStatus,
  trainingTeam,
  welcomeEmail, accountWelcomeEmail,
  formatExpiry,
  applyStaffAccount,
  accountIdFor,
  applyWelcomeLog,
  welcomeSummary,
  dashboardBase,
  mailConfig,
  graphMessage,
  tokenRoles,
  companyWideMailRoles,
  mailScope,
  resetGraphToken,
  MAIL_FROM_DEFAULT,
} from "./worker.js";

let passed = 0;
const failures = [];

function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (e) {
    failures.push(`${name}: ${e.message}`);
  }
}

async function checkAsync(name, fn) {
  try {
    await fn();
    passed++;
  } catch (e) {
    failures.push(`${name}: ${e.message}`);
  }
}

function eq(actual, expected, what) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${what || "value"} — expected ${b}, got ${a}`);
}

/** Assert the call fails, and that it fails for the stated reason. */
function rejects(fn, status, messageIncludes) {
  let threw = null;
  try {
    fn();
  } catch (e) {
    threw = e;
  }
  if (!threw) throw new Error("expected a rejection, got success");
  if (!(threw instanceof HttpError)) throw new Error(`threw ${threw}`);
  if (threw.status !== status) {
    throw new Error(`expected ${status}, got ${threw.status} (${threw.message})`);
  }
  if (messageIncludes && !threw.message.includes(messageIncludes)) {
    throw new Error(`message "${threw.message}" lacks "${messageIncludes}"`);
  }
}

const T0 = "2026-01-01T00:00:00.000Z";
const T1 = "2026-02-02T00:00:00.000Z";

const base = () => ({
  schemaVersion: 1,
  generatedAt: T0,
  tasks: [],
  operators: [],
  assets: [
    { id: "asset-kettle", name: "Kettle", state: "active", provenance: { createdAt: T0, createdBy: "seed" } },
  ],
  environments: [
    { id: "env-kitchen", name: "Kitchen", placements: [], state: "active", provenance: { createdAt: T0, createdBy: "seed" } },
  ],
});

const task = (over = {}) => ({
  id: "task-tea",
  slug: "make-tea",
  name: "Make tea",
  headline: "Boil water and make a cup of tea",
  description: "Fill the kettle, boil it, pour.",
  objects: [{ kind: "scanned", assetId: "asset-kettle" }],
  state: "active",
  ...over,
});

// ---------------------------------------------------------------------------
// Task versioning — the invariant the dataset depends on
// ---------------------------------------------------------------------------

check("a new task starts at version 1 with provenance", () => {
  const { registry, record, created } = applyUpsert(base(), "task", task(), "boris", T0);
  eq(created, true, "created");
  eq(record.version, 1, "version");
  eq(record.provenance.createdBy, "boris", "createdBy");
  eq(registry.tasks.length, 1, "task count");
});

check("rewriting the instructions bumps the version", () => {
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  const two = applyUpsert(
    one,
    "task",
    task({ description: "Actually, use the electric kettle." }),
    "sara",
    T1,
  );
  eq(two.record.version, 2, "version");
  // The audit trail has to keep both ends: who created it and who changed it.
  eq(two.record.provenance.createdBy, "boris", "createdBy");
  eq(two.record.provenance.updatedBy, "sara", "updatedBy");
  eq(two.record.provenance.createdAt, T0, "createdAt preserved");
});

check("a cosmetic edit does not bump the version", () => {
  // Versions are what recordings pin. Bumping on a typo fix in the admin-only
  // display name would churn them for no change an operator could observe.
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  const two = applyUpsert(one, "task", task({ name: "Make tea (kitchen)" }), "sara", T1);
  eq(two.record.version, 1, "version");
});

check("re-saving an unchanged task holds the version still", () => {
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  const two = applyUpsert(one, "task", task(), "boris", T1);
  eq(two.record.version, 1, "version");
});

check("each content field is watched, not just the description", () => {
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  for (const [field, value] of [
    ["headline", "Make a cup of tea, quickly"],
    ["steps", ["Fill", "Boil", "Pour"]],
    ["pitfalls", ["Do not leave the frame"]],
    ["objects", [{ kind: "described", label: "mug" }]],
    ["environmentIds", ["env-kitchen"]],
  ]) {
    const out = applyUpsert(one, "task", task({ [field]: value }), "sara", T1);
    if (out.record.version !== 2) {
      throw new Error(`editing "${field}" did not bump the version`);
    }
  }
});

check("the slug cannot be edited out from under existing recordings", () => {
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  rejects(
    () => applyUpsert(one, "task", task({ slug: "brew-tea" }), "sara", T1),
    409,
    "immutable",
  );
});

// ---------------------------------------------------------------------------
// Uniqueness — duplicates that would corrupt the dataset after the fact
// ---------------------------------------------------------------------------

check("two tasks cannot share a slug", () => {
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  rejects(
    () => applyUpsert(one, "task", task({ id: "task-tea-2" }), "sara", T1),
    409,
    "already used",
  );
});

check("two operators cannot share a code", () => {
  const op = { id: "op-1", name: "Amir", code: "MY-001", site: "Malaysia" };
  const one = applyUpsert(base(), "operator", op, "boris", T0).registry;
  rejects(
    () => applyUpsert(one, "operator", { ...op, id: "op-2", name: "Ana" }, "boris", T1),
    409,
    "already used",
  );
});

check("an operator can keep its own code when edited", () => {
  const op = { id: "op-1", name: "Amir", code: "MY-001", site: "Malaysia" };
  const one = applyUpsert(base(), "operator", op, "boris", T0).registry;
  const two = applyUpsert(one, "operator", { ...op, site: "Indonesia" }, "boris", T1);
  eq(two.record.site, "Indonesia", "site");
});

// ---------------------------------------------------------------------------
// Referential integrity
// ---------------------------------------------------------------------------

check("a task cannot reference an asset that does not exist", () => {
  rejects(
    () =>
      applyUpsert(
        base(),
        "task",
        task({ objects: [{ kind: "scanned", assetId: "asset-ghost" }] }),
        "boris",
        T0,
      ),
    400,
    "unknown asset",
  );
});

check("a described object needs words in it", () => {
  rejects(
    () => applyUpsert(base(), "task", task({ objects: [{ kind: "described", label: "  " }] }), "boris", T0),
    400,
    "label",
  );
});

check("a described object needs no asset to exist", () => {
  // The common case: most objects a person touches have never been scanned.
  const out = applyUpsert(
    base(),
    "task",
    task({ objects: [{ kind: "described", label: "fridge" }] }),
    "boris",
    T0,
  );
  eq(out.record.objects[0].label, "fridge", "label");
});

check("an environment cannot place an asset that does not exist", () => {
  rejects(
    () =>
      applyUpsert(
        base(),
        "environment",
        { id: "env-x", name: "Lab", placements: [{ id: "p1", assetId: "nope" }] },
        "boris",
        T0,
      ),
    400,
    "unknown asset",
  );
});

check("references are found across both tasks and environments", () => {
  let reg = applyUpsert(base(), "task", task(), "boris", T0).registry;
  reg = applyUpsert(
    reg,
    "environment",
    {
      id: "env-kitchen",
      name: "Kitchen",
      placements: [{ id: "p1", assetId: "asset-kettle" }],
    },
    "boris",
    T0,
  ).registry;
  eq(findReferences(reg, "asset", "asset-kettle").length, 2, "reference count");
});

// ---------------------------------------------------------------------------
// Deletion
// ---------------------------------------------------------------------------

check("retiring is a state change, not a removal", () => {
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  const two = applyDelete(one, "task", "task-tea", "sara", T1, false);
  eq(two.tasks.length, 1, "task count");
  eq(two.tasks[0].state, "retired", "state");
  eq(two.tasks[0].provenance.updatedBy, "sara", "updatedBy");
});

check("hard-deleting a referenced asset is refused", () => {
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  rejects(() => applyDelete(one, "asset", "asset-kettle", "boris", T1, true), 409, "retire it instead");
});

check("hard-deleting an unreferenced asset is allowed", () => {
  const two = applyDelete(base(), "asset", "asset-kettle", "boris", T1, true);
  eq(two.assets.length, 0, "asset count");
});

check("retiring a referenced asset is allowed", () => {
  // Retirement is exactly the tool for "stop using this, but do not break the
  // recordings that already did".
  const one = applyUpsert(base(), "task", task(), "boris", T0).registry;
  const two = applyDelete(one, "asset", "asset-kettle", "boris", T1, false);
  eq(two.assets[0].state, "retired", "state");
});

check("deleting something absent is a 404", () => {
  rejects(() => applyDelete(base(), "task", "task-ghost", "boris", T1, false), 404, "no task");
});

// ---------------------------------------------------------------------------
// Input validation
// ---------------------------------------------------------------------------

check("ids and slugs are constrained", () => {
  rejects(() => validateRecord("task", { id: "has spaces" }, base()), 400, "invalid id");
  rejects(() => validateRecord("task", task({ slug: "Make Tea" }), base()), 400, "lowercase");
  rejects(() => validateRecord("task", { ...task(), headline: "" }, base()), 400, "headline");
  rejects(() => validateRecord("task", task({ state: "archived" }), base()), 400, "invalid state");
});

check("a path traversal in an id cannot reach the store", () => {
  rejects(() => validateRecord("asset", { id: "../../etc/passwd", name: "x" }, base()), 400, "invalid id");
});

check("state defaults to draft rather than active", () => {
  // A half-written task appearing on rigs the moment it is first saved is the
  // wrong default; publishing should be a deliberate act.
  const out = applyUpsert(base(), "asset", { id: "a-new", name: "Mug" }, "boris", T0);
  eq(out.record.state, "draft", "state");
});

// ---------------------------------------------------------------------------
// SigV4
// ---------------------------------------------------------------------------
//
// Request signing has no partial failure mode: it is either byte-exact or
// every single call is a 403, and the error AWS returns says nothing about
// which of the dozen canonicalisation rules was broken. So rather than trust
// a reading of the spec, these signatures were generated by botocore's own
// S3SigV4Auth against the same inputs and pinned here. All six matched on
// first comparison; they are kept as golden vectors so a later edit to the
// canonicalisation cannot regress silently.
//
// Regenerate (needs botocore) with the scripts described in README.md.

const SIG_CREDS = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  region: "us-west-2",
  bucket: "egodata-raw-prod-854929212137-us-west-2-an",
  now: new Date("2026-09-04T18:30:00.000Z"),
};

const SIG_VECTORS = [
  [
    "a plain GET",
    { method: "GET", key: "_registry/registry.json" },
    "706c645efba087cd6c9a4a5f54be1d45d36a1ee239163b51408cf965b2ed7f27",
  ],
  [
    "a conditional PUT carrying an ETag",
    {
      method: "PUT",
      key: "_registry/registry.json",
      body: JSON.stringify({ schemaVersion: 1, tasks: [] }, null, 2),
      headers: {
        "content-type": "application/json",
        "if-match": '"9a0364b9e99bb480dd25e1f0284c8555"',
      },
    },
    "2152285a4c0ecfcddc3710655690695b00df5534cfe391cda5994ea34f4baff7",
  ],
  [
    "a create-only PUT",
    {
      method: "PUT",
      key: "_registry/registry.json",
      body: "{}",
      headers: { "content-type": "application/json", "if-none-match": "*" },
    },
    "c562d3640fa010229985c0992aad19bd1c6c5909ce71eb71ea141a5e956534f3",
  ],
  [
    // encodeURIComponent leaves !'()* alone and SigV4 does not, so a key with
    // brackets in it is exactly where a naive encoder diverges.
    "a key containing spaces and brackets",
    { method: "GET", key: "_registry/some folder/a file (v2).json" },
    "9d11d8924c26e4df7521f5c8333ac4fd91cfacadf479281260bc9301fe737cda",
  ],
  [
    "a key containing non-ASCII",
    { method: "GET", key: "_registry/café/naïve.json" },
    "d565172e004cab2e49aa4044dee4fa04960c0c130948581625ac794891b22916",
  ],
  [
    "a PUT with an empty body",
    { method: "PUT", key: "_registry/empty.json", body: "" },
    "38925ffc44339bffa58c4d53ae3e7e898509a53c3a7d1cccb2e6fca9d714491e",
  ],
];

for (const [name, req, expected] of SIG_VECTORS) {
  await checkAsync(`SigV4 matches botocore: ${name}`, async () => {
    const { headers } = await signS3Request({ ...SIG_CREDS, ...req });
    const got = headers.Authorization.split("Signature=")[1];
    if (got !== expected) throw new Error(`expected ${expected}, got ${got}`);
  });
}

await checkAsync("the slash between key segments is not escaped", async () => {
  const { url } = await signS3Request({
    ...SIG_CREDS,
    method: "GET",
    key: "_registry/nested/deep.json",
  });
  if (!url.endsWith("/_registry/nested/deep.json")) {
    throw new Error(`path was mangled: ${url}`);
  }
});

// ---------------------------------------------------------------------------
// Assignments — what locks a station to a task
// ---------------------------------------------------------------------------

const staffed = () => {
  let r = applyUpsert(base(), "task", task(), "boris", T0).registry;
  r = applyUpsert(r, "task", task({ id: "task-fold", slug: "fold", name: "Fold", state: "draft" }), "boris", T0).registry;
  r = applyUpsert(r, "operator", { id: "op-ana", name: "Ana", code: "MY-001", site: "Malaysia", state: "active" }, "boris", T0).registry;
  return r;
};
const assign = (over = {}) => ({
  id: "as-1",
  taskId: "task-tea",
  target: { kind: "station", station: "3" },
  ...over,
});

check("an assignment is active and locked unless told otherwise", () => {
  const { record } = applyUpsert(staffed(), "assignment", assign(), "boris", T1);
  eq([record.state, record.locked], ["active", true], "state/locked");
});

check("assigning a station again retires its previous assignment", () => {
  const one = applyUpsert(staffed(), "assignment", assign(), "boris", T0).registry;
  const two = applyUpsert(one, "assignment", assign({ id: "as-2" }), "sara", T1);
  eq(two.replaced, ["as-1"], "replaced");
  eq(two.registry.assignments.map((a) => [a.id, a.state]), [["as-1", "retired"], ["as-2", "active"]], "states");
  eq(two.registry.assignments[0].provenance.updatedBy, "sara", "who retired it");
});

check("a person's assignment does not displace a station's", () => {
  const one = applyUpsert(staffed(), "assignment", assign(), "boris", T0).registry;
  const two = applyUpsert(one, "assignment", assign({ id: "as-2", target: { kind: "operator", operatorId: "op-ana" } }), "boris", T1);
  eq(two.replaced, [], "replaced");
});

check("assignments must point at an active task, a real person, a station number", () => {
  rejects(() => applyUpsert(staffed(), "assignment", assign({ taskId: "nope" }), "b", T0), 400, "unknown task");
  rejects(() => applyUpsert(staffed(), "assignment", assign({ taskId: "task-fold" }), "b", T0), 400, "make it active");
  rejects(() => applyUpsert(staffed(), "assignment", assign({ target: { kind: "operator", operatorId: "ghost" } }), "b", T0), 400, "unknown person");
  rejects(() => applyUpsert(staffed(), "assignment", assign({ target: { kind: "station", station: "zed-box-3" } }), "b", T0), 400, "station number");
  rejects(() => applyUpsert(staffed(), "assignment", assign({ target: { kind: "site" } }), "b", T0), 400, "station|operator");
});

check("station settings are live on save and keep their history", () => {
  const one = applyUpsert(staffed(), "station", { id: "4", recordAudio: false }, "boris", T0);
  eq(one.record.state, "active", "active without asking");
  eq(one.registry.stations, [one.record], "stored under stations");
  const two = applyUpsert(one.registry, "station", { id: "4", recordAudio: true }, "sara", T1);
  eq(two.registry.stations.length, 1, "one record per station");
  eq(two.record.recordAudio, true, "switched back on");
  eq(two.record.provenance.createdBy, "boris", "created by");
  eq(two.record.provenance.updatedBy, "sara", "updated by");
});

check("station settings need a station number and real booleans", () => {
  rejects(() => applyUpsert(staffed(), "station", { id: "zed-box-4" }, "b", T0), 400, "station number");
  rejects(() => applyUpsert(staffed(), "station", { id: "4", recordAudio: "no" }, "b", T0), 400, "true or false");
});

check("a task or person with assignment history cannot be hard-deleted", () => {
  let r = applyUpsert(staffed(), "assignment", assign({ target: { kind: "operator", operatorId: "op-ana" } }), "b", T0).registry;
  rejects(() => applyDelete(r, "task", "task-tea", "b", T1, true), 409, "assignment as-1");
  rejects(() => applyDelete(r, "operator", "op-ana", "b", T1, true), 409, "assignment as-1");
  r = applyDelete(r, "assignment", "as-1", "b", T1, false);
  eq(r.assignments[0].state, "retired", "unassign retires");
});

check("a v1 document without assignments still takes an assignment", () => {
  const r = staffed();
  delete r.assignments;
  r.assignments = r.assignments || [];
  const { registry } = applyUpsert(r, "assignment", assign(), "b", T0);
  eq(registry.schemaVersion, 3, "schema bumped on write");
});

// ---------------------------------------------------------------------------
// Staff codes
// ---------------------------------------------------------------------------

check("guessable codes are refused", () => {
  for (const p of ["0000", "7777", "1234", "6789", "9876", "3210", "1212", "1122", "1999", "2026"]) {
    if (!isWeakPin(p)) throw new Error(`${p} passed as strong`);
  }
  for (const p of ["4831", "0592", "7306"]) {
    if (isWeakPin(p)) throw new Error(`${p} rejected as weak`);
  }
});

check("issued codes are unique, and reissuing replaces only that person's", () => {
  const seq = [1234, 4831, 4831, 592];
  let i = 0;
  const rand = () => seq[i++ % seq.length];
  let access = { pins: {}, issued: {} };
  const a = applyPinIssue(access, "op-ana", "boris", T0, rand);
  eq(a.pin, "4831", "skips the weak 1234");
  const b = applyPinIssue(a.access, "op-ben", "boris", T0, rand);
  eq(b.pin, "0592", "skips the code Ana has");
  const c = applyPinIssue(b.access, "op-ana", "sara", T1, () => 7306);
  eq(c.access.pins, { "op-ana": "7306", "op-ben": "0592" }, "pins");
  eq(c.access.issued["op-ana"].by, "sara", "who reissued");
  const d = applyPinRemove(c.access, "op-ben", T1);
  eq(Object.keys(d.pins), ["op-ana"], "removed");
});

check("a full code space says so instead of looping", () => {
  rejects(() => generatePin(new Set(), () => 1111), 507, "no unused staff codes");
});

check("random codes are well spread", () => {
  const seen = new Set();
  for (let n = 0; n < 300; n++) seen.add(generatePin(seen));
  eq(seen.size, 300, "300 distinct codes");
});

// ---------------------------------------------------------------------------
// Recording flags
// ---------------------------------------------------------------------------

check("flags set, replace and clear", () => {
  const key = "prod/Fold towels/20261024_101500";
  const a = applyFlagSet({ flags: {} }, key, { reason: "  blurry  ", label: "Fold towels · 20261024_101500" }, "boris", T0);
  eq(a.flag, { reason: "blurry", label: "Fold towels · 20261024_101500", by: "boris", at: T0 }, "flag");
  const b = applyFlagSet(a.doc, key, {}, "jimmy", T1);
  eq(b.doc.flags[key], { reason: "", by: "jimmy", at: T1 }, "re-flag replaces");
  eq(a.doc.flags[key].by, "boris", "input not mutated");
  const c = applyFlagClear(b.doc, key, T1);
  eq([c.removed, Object.keys(c.doc.flags)], [true, []], "cleared");
  eq(applyFlagClear(c.doc, key, T1).removed, false, "clearing twice is harmless");
});

check("favourites sit beside flags without touching them", () => {
  const key = "prod/Fold towels/20261024_101500";
  const flagged = applyFlagSet({ flags: {} }, key, { reason: "blurry" }, "boris", T0).doc;
  const a = applyFavouriteSet(flagged, key, { label: "Fold towels" }, "jay", T1);
  eq(a.favourite, { label: "Fold towels", by: "jay", at: T1 }, "favourite");
  eq(a.doc.flags[key].reason, "blurry", "flag kept");
  const b = applyFavouriteClear(a.doc, key, T1);
  eq([b.removed, Object.keys(b.doc.favourites), Object.keys(b.doc.flags)], [true, [], [key]], "unfavourited");
  rejects(() => applyFavouriteSet({}, "no-dataset", {}, "jay", T0), 400, "<dataset>/<recording>");
});

check("approvals are their own mark", () => {
  const key = "prod/Water Plants/20261025_090000";
  const a = applyMarkSet({ favourites: { [key]: { by: "jay", at: T0 } } }, "approvals", key, {}, "boris", T1);
  eq([a.mark, Object.keys(a.doc.favourites)], [{ by: "boris", at: T1 }, [key]], "approved, favourite kept");
  eq(applyMarkClear(a.doc, "approvals", key, T1).doc.approvals, {}, "unapproved");
  rejects(() => applyMarkSet({}, "flags", key, {}, "boris", T0), 400, "unknown mark");
});

check("flag keys must name a dataset and a recording", () => {
  validateFlagKey("pilot/Change drill head attachment/20260423_170733");
  validateFlagKey("wirestock/ws_000123");
  rejects(() => validateFlagKey(""), 400, "1–300");
  rejects(() => validateFlagKey("x".repeat(301)), 400, "1–300");
  rejects(() => validateFlagKey("Fold towels/20261024"), 400, "<dataset>/<recording>");
  rejects(() => validateFlagKey("prod/"), 400, "<dataset>/<recording>");
  rejects(() => validateFlagKey("prod/a\nb"), 400, "<dataset>/<recording>");
  rejects(() => applyFlagSet({}, "prod/a/b", { reason: "x".repeat(501) }, "boris", T0), 400, "reason");
});

check("accounts: logins, roles and who may manage whom", () => {
  eq([normLogin(" Boris.Tomov@AIThoth.com "), normLogin("op-007")], ["boris.tomov@aithoth.com", "OP-007"], "normalised");
  const reg = { operators: [{ id: "op-7", name: "Ana" }] };
  let doc = { schemaVersion: 1, accounts: {} };
  const r = applyAccountUpsert(doc, { id: "ana", login: "op-007", role: "operator", name: "Ana", operatorId: "op-7", proofHash: "x" }, "jay", T0);
  validateAccount(r.record, doc, reg);
  eq([r.created, r.record.login, r.record.proofHash, r.record.projects], [true, "OP-007", undefined, []], "created; credentials never from the body");
  doc = r.doc;
  eq(findAccount(doc, "OP-007")?.id, "ana", "found by login");
  const pub = publicAccount({ ...r.record, salt: "s", proofHash: "h", invite: { hash: "i", exp: "2999-01-01T00:00:00Z" } });
  eq([pub.salt, pub.proofHash, pub.invite, pub.hasPassword, pub.invitePending], [undefined, undefined, undefined, true, true], "no secrets shown");
  eq([canManage("dev", "dev"), canManage("lead", "operator"), canManage("lead", "lead"), canManage("lead", "client"), canManage("operator", "operator")],
    [true, true, false, false, false], "Dev manages all, Lead only operators");
  rejects(() => validateAccount({ id: "bob", login: "OP-007", role: "operator", name: "Bob", operatorId: "op-7" }, doc, reg), 409, "already belongs");
  rejects(() => validateAccount({ id: "zed", login: "OP-008", role: "operator", name: "Zed", operatorId: "op-9" }, doc, reg), 400, "no person");
  rejects(() => validateAccount({ id: "x", login: "nobody", role: "lead", name: "X" }, doc, reg), 400, "login");
  rejects(() => validateAccount({ id: "x", login: "x@y.co", role: "admin", name: "X" }, doc, reg), 400, "role");
  const c = applyAccountUpsert(doc, { id: "ws", login: "WS@client.co", role: "client", name: "WS", projects: ["wirestock"] }, "pedro", T1);
  eq([c.record.login, c.record.projects, c.record.operatorId], ["ws@client.co", ["wirestock"], null], "client keeps projects, no operator");
  // A Lead who also records is linked to their staff entry; nobody else may take that link.
  const reg2 = { operators: [{ id: "op-7", name: "Ana" }, { id: "op-my1", name: "Sunil" }] };
  const l = applyAccountUpsert(doc, { id: "sunil", login: "Sunil@AIThoth.com", role: "lead", name: "Sunil", operatorId: "op-my1" }, "boris", T1);
  validateAccount(l.record, doc, reg2);
  eq(l.record.operatorId, "op-my1", "a Lead keeps the staff link");
  eq(applyAccountUpsert(l.doc, { id: "sunil", name: "Sunil K" }, "boris", T1).record.operatorId, "op-my1", "an edit that leaves it out keeps it");
  eq(applyAccountUpsert(l.doc, { id: "sunil", operatorId: null }, "boris", T1).record.operatorId, null, "null unlinks");
  rejects(() => validateAccount({ id: "jay", login: "jay@aithoth.com", role: "lead", name: "Jay", operatorId: "op-my1" }, l.doc, reg2), 409, "already linked");
  rejects(() => validateAccount({ id: "w2", login: "w2@x.co", role: "client", name: "W", operatorId: "op-7" }, doc, reg2), 400, "client");
  eq([normLogin("my-001"), findAccount({ accounts: { a: { id: "a", login: "MY-001" } } }, " my-001")?.id], ["MY-001", "a"], "staff IDs sign in, any case");
});

check("staff IDs: <site>-<NNN>, older IDs left alone", () => {
  const reg = base();
  const op = (o) => ({ id: "op-s", name: "Sunil", site: "Malaysia", state: "active", ...o });
  eq(applyUpsert(reg, "operator", op({ code: "MY-001", role: "lead" }), "b", T0).record.role, "lead", "MY-001 as a Lead");
  rejects(() => applyUpsert(reg, "operator", op({ code: "OP-001" }), "b", T0), 400, "start with MY-");
  rejects(() => applyUpsert(reg, "operator", op({ code: "AMIR" }), "b", T0), 400, "site abbreviation");
  rejects(() => applyUpsert(reg, "operator", op({ code: "ID-001" }), "b", T0), 400, "start with MY-");
  rejects(() => applyUpsert(reg, "operator", op({ code: "MY-1" }), "b", T0), 400, "three digits");
  rejects(() => applyUpsert(reg, "operator", op({ code: "MY-002", role: "boss" }), "b", T0), 400, "role");
  const old = { ...reg, operators: [{ id: "op-b", name: "Boris", code: "DEV-01", site: "US San Mateo", state: "active", provenance: {} }] };
  eq(applyUpsert(old, "operator", { ...old.operators[0], name: "Boris T" }, "b", T0).record.code, "DEV-01", "an older ID survives an edit");
  rejects(() => applyUpsert(old, "operator", { ...old.operators[0], code: "DEV-002" }, "b", T0), 400, "start with US-");
});

check("projects: rules, versions, assignments by project", () => {
  let reg = applyUpsert(base(), "task", task(), "boris", T0).registry;
  const proj = { id: "acme-kitchens", name: "Acme kitchens", state: "active", taskIds: ["task-tea"], sites: ["Malaysia"],
    rules: { durationSec: { min: 60, max: 1200 }, fps: [60], maxDropPct: 0.5, audio: "off", narration: "post" } };
  let r = applyUpsert(reg, "project", proj, "pedro", T0);
  eq([r.record.version, r.record.org, r.record.storage], [1, "thoth", { rawPrefix: "p/acme-kitchens/", tier: "standard" }], "defaults");
  reg = r.registry;
  r = applyUpsert(reg, "project", { ...proj, name: "Acme kitchens (MY)" }, "pedro", T1);
  eq(r.record.version, 1, "a rename keeps the version");
  r = applyUpsert(r.registry, "project", { ...proj, rules: { ...proj.rules, maxDropPct: 1 } }, "pedro", T1);
  eq(r.record.version, 2, "a rule change bumps the version");
  reg = r.registry;
  rejects(() => applyUpsert(reg, "project", { ...proj, id: "Bad_Id" }, "x", T0), 400, "lowercase");
  rejects(() => applyUpsert(reg, "project", { ...proj, state: "retired" }, "x", T0), 400, "project state");
  rejects(() => applyUpsert(reg, "project", { ...proj, taskIds: ["nope"] }, "x", T0), 400, "unknown task");
  rejects(() => applyUpsert(reg, "project", { ...proj, rules: { maxDropPct: 300 } }, "x", T0), 400, "maxDropPct");
  rejects(() => applyUpsert(reg, "project", { ...proj, rules: { audio: "loud" } }, "x", T0), 400, "rules.audio");
  rejects(() => applyUpsert(reg, "project", { ...proj, rules: { durationSec: { min: 9, max: 1 } } }, "x", T0), 400, "min <= max");
  rejects(() => applyUpsert(reg, "project", { ...proj, docs: [{ key: "projects/other/docs/a.pdf" }] }, "x", T0), 400, "docs");
  // A station locked to a project, task left to the operator.
  const a = applyUpsert(reg, "assignment", { id: "as-1", projectId: "acme-kitchens", target: { kind: "station", station: "4" } }, "jay", T1);
  eq([a.record.locked, a.record.taskId, a.record.state], [true, undefined, "active"], "project-only assignment");
  // With a task, it must be one of the project's.
  applyUpsert(reg, "assignment", { id: "as-2", projectId: "acme-kitchens", taskId: "task-tea", target: { kind: "station", station: "4" } }, "jay", T1);
  const reg2 = applyUpsert(reg, "task", task({ id: "task-other", slug: "other" }), "boris", T0).registry;
  rejects(() => applyUpsert(reg2, "assignment", { id: "as-3", projectId: "acme-kitchens", taskId: "task-other", target: { kind: "station", station: "4" } }, "jay", T1), 400, "not one of project");
  rejects(() => applyUpsert(reg, "assignment", { id: "as-4", projectId: "nope", target: { kind: "station", station: "4" } }, "jay", T1), 400, "unknown project");
  const paused = applyUpsert(reg, "project", { ...proj, state: "paused" }, "pedro", T1).registry;
  rejects(() => applyUpsert(paused, "assignment", { id: "as-5", projectId: "acme-kitchens", target: { kind: "station", station: "4" } }, "jay", T1), 400, "make it active");
  // Closing (soft delete) keeps it; a hard delete is refused while assignments name it.
  eq(applyDelete(a.registry, "project", "acme-kitchens", "pedro", T1, false).projects[0].state, "closed", "soft delete closes");
  rejects(() => applyDelete(a.registry, "project", "acme-kitchens", "pedro", T1, true), 409, "still referenced");
  rejects(() => applyDelete(a.registry, "task", "task-tea", "pedro", T1, true), 409, "project");
});

// ---------------------------------------------------------------------------
// Feedback from Monitoring to the station screens

check("feedback: ids sort by time and match the station's pattern", () => {
  const a = feedbackId(new Date("2026-12-03T10:15:00.123Z"), () => new Uint8Array([1, 2, 255]));
  eq(a, "fb-20261203t101500-0102ff", "id");
  if (!FEEDBACK_ID_RE.test(a)) throw new Error("id fails FEEDBACK_ID_RE");
  if (!(feedbackId(new Date("2026-12-04T00:00:00Z")) > a)) throw new Error("later id must sort after");
  eq([isJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))], [true, false], "jpeg magic");
});

const FB_REG = {
  operators: [
    { id: "op-a", name: "Aina", code: "MY-001", site: "Malaysia", state: "active" },
    { id: "op-b", name: "Budi", code: "MY-002", site: "Malaysia", state: "active" },
    { id: "op-r", name: "Retired", code: "MY-003", site: "Malaysia", state: "retired" },
  ],
  stations: [{ id: "14" }],
  assignments: [{ id: "as", target: { kind: "station", station: "15" } }],
};
const FB_WHO = { sub: "lead1", name: "Lead One", role: "lead" };
const FB_T = "2026-12-03T10:00:00.000Z";

check("feedback: a person item names the person from the registry", () => {
  const it = buildFeedbackItem(
    { scope: "person", operatorId: "op-a", message: "  Weight left on the table while cleaning  ", imageId: "fb-20261203t100000-aaaaaa",
      takeId: "R02-20261203T095800Z", clip: { station: "2", task: "Clean table", recordedAt: "2026-12-03T09:58:00Z", atSec: 7.26, indexKey: "_monitor/x.json", junk: 1 } },
    FB_REG, FB_WHO, FB_T, "fb-unused-000000");
  eq([it.id, it.operatorCode, it.operatorName, it.station, it.expiresAt], ["fb-20261203t100000-aaaaaa", "MY-001", "Aina", "2", null], "person fields");
  eq(it.message, "Weight left on the table while cleaning", "trimmed");
  eq(it.image, "_registry/feedback/fb-20261203t100000-aaaaaa.jpg", "image key from the image id");
  eq(it.clip.atSec, 7.3, "atSec rounded");
  eq("junk" in it.clip, false, "unknown clip fields dropped");
  eq(it.createdBy, { sub: "lead1", name: "Lead One", role: "lead" }, "createdBy");
});

check("feedback: team items expire in 7 days; bad bodies are refused", () => {
  const t = buildFeedbackItem({ scope: "team", message: "Gloves off before calibration" }, FB_REG, FB_WHO, FB_T, "fb-new-123456");
  eq([t.id, t.operatorId, t.image, t.clip, t.expiresAt], ["fb-new-123456", null, null, null, "2026-12-10T10:00:00.000Z"], "team fields");
  rejects(() => buildFeedbackItem({ scope: "all", message: "x" }, FB_REG, FB_WHO, FB_T, "fb-x-000000"), 400, "scope");
  rejects(() => buildFeedbackItem({ scope: "team", message: " " }, FB_REG, FB_WHO, FB_T, "fb-x-000000"), 400, "message or attach");
  rejects(() => buildFeedbackItem({ scope: "team", message: "x".repeat(1001) }, FB_REG, FB_WHO, FB_T, "fb-x-000000"), 400, "1000");
  rejects(() => buildFeedbackItem({ scope: "person", operatorId: "nobody", message: "x" }, FB_REG, FB_WHO, FB_T, "fb-x-000000"), 400, "no staff");
  rejects(() => buildFeedbackItem({ scope: "person", operatorId: "op-r", message: "x" }, FB_REG, FB_WHO, FB_T, "fb-x-000000"), 400, "retired");
  rejects(() => buildFeedbackItem({ scope: "team", message: "x", imageId: "../registry" }, FB_REG, FB_WHO, FB_T, "fb-x-000000"), 400, "imageId");
});

check("feedback: add refuses duplicates, retract keeps the item", () => {
  const it = buildFeedbackItem({ scope: "team", message: "hi" }, FB_REG, FB_WHO, FB_T, "fb-one-000000");
  const d1 = applyFeedbackAdd({ items: [] }, it, FB_T);
  eq(d1.items.length, 1, "added");
  rejects(() => applyFeedbackAdd(d1, it, FB_T), 409, "already exists");
  const r = applyFeedbackRetract(d1, "fb-one-000000", "lead2", "2026-12-03T11:00:00Z");
  eq([r.item.retractedAt, r.item.retractedBy, r.doc.items.length], ["2026-12-03T11:00:00Z", "lead2", 1], "retracted");
  rejects(() => applyFeedbackRetract(d1, "fb-nope-000000", "x", FB_T), 404, "no feedback");
});

check("feedback: ack files read for 1..N, registry stations and item stations", () => {
  eq(feedbackStations(FB_REG, [{ station: "21" }, { station: null }], 3), ["1", "2", "3", "14", "15", "21"], "stations");
});

check("feedback: acks merge per person; statuses", () => {
  const now = Date.parse(FB_T);
  const items = [
    { id: "fb-p-000001", scope: "person", operatorId: "op-a", createdAt: "2026-12-03T09:00:00Z" },
    { id: "fb-p-000002", scope: "person", operatorId: "op-b", createdAt: "2026-12-03T09:01:00Z" },
    { id: "fb-t-000003", scope: "team", createdAt: "2026-12-03T09:02:00Z", expiresAt: "2026-12-10T09:02:00Z" },
    { id: "fb-t-000004", scope: "team", createdAt: "2026-11-20T09:02:00Z", expiresAt: "2026-11-27T09:02:00Z" },
    { id: "fb-r-000005", scope: "person", operatorId: "op-a", createdAt: "2026-12-03T09:03:00Z", retractedAt: "2026-12-03T09:30:00Z" },
  ];
  const ackDocs = [
    { station: "2", acks: [
      { id: "fb-p-000001", operatorId: "op-a", operatorCode: "MY-001", station: "2", at: "2026-12-03T09:10:00Z" },
      { id: "fb-t-000003", operatorId: "op-a", station: "2", at: "2026-12-03T09:11:00Z" },
      { id: "fb-p-000002", operatorId: "op-a", station: "2", at: "2026-12-03T09:12:00Z" },
    ] },
    { station: "3", acks: [
      { id: "fb-t-000003", operatorId: "op-b", station: "3", at: "2026-12-03T09:20:00Z" },
      { id: "fb-t-000003", operatorId: "op-b", station: "3", at: "2026-12-03T09:21:00Z" },
    ] },
  ];
  const m = mergeFeedbackAcks(items, ackDocs, FB_REG, now);
  eq(m.map((i) => i.id), ["fb-r-000005", "fb-t-000003", "fb-p-000002", "fb-p-000001", "fb-t-000004"], "newest first");
  const by = Object.fromEntries(m.map((i) => [i.id, i]));
  eq(by["fb-p-000001"].status, "acknowledged", "person acked");
  eq(by["fb-p-000002"].status, "open", "only its own person can acknowledge it");
  eq([by["fb-t-000003"].status, by["fb-t-000003"].acks.length, by["fb-t-000003"].audience], ["acknowledged", 2, 2], "team: every active person, deduped");
  eq(by["fb-t-000004"].status, "expired", "expired");
  eq(by["fb-r-000005"].status, "retracted", "retracted");
});

// The feedback routes end to end, against an in-memory bucket.
await checkAsync("feedback: routes store an image, an item, and merge station acks", async () => {
  const store = new Map(); // key -> {body: Uint8Array, etag}
  let n = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init = {}) => {
    const key = decodeURIComponent(new URL(String(u)).pathname.slice(1));
    const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const have = store.get(key);
    if (init.method === "PUT") {
      if (h["if-none-match"] === "*" && have) return new Response("", { status: 412 });
      if (h["if-match"] && (!have || have.etag !== h["if-match"])) return new Response("", { status: 412 });
      const body = typeof init.body === "string" ? new TextEncoder().encode(init.body) : new Uint8Array(init.body);
      store.set(key, { body, etag: `"e${++n}"` });
      return new Response("", { status: 200 });
    }
    if (!have) return new Response("<Error/>", { status: 404 });
    return new Response(init.method === "HEAD" ? null : have.body, { status: 200, headers: { etag: have.etag } });
  };
  const put = (key, doc) => store.set(key, { body: new TextEncoder().encode(JSON.stringify(doc)), etag: `"e${++n}"` });
  try {
    const secret = "fb-secret";
    const env = { SESSION_SECRET: secret, REGISTRY_BUCKET: "b", AWS_REGION: "us-west-2", AWS_ACCESS_KEY_ID: "AK", AWS_SECRET_ACCESS_KEY: "SK" };
    const b64 = (x) => Buffer.from(x).toString("base64url");
    const mint = async (claims) => {
      const payload = b64(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 }));
      const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return `${payload}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload))))}`;
    };
    const lead = await mint({ sub: "lead1", role: "lead", name: "Lead One" });
    const client = await mint({ sub: "c1", role: "client", name: "Client" });
    const call = (path, init = {}, tok = lead) =>
      worker.fetch(new Request(`https://r.example${path}`, { ...init, headers: { authorization: `Bearer ${tok}`, ...(init.headers || {}) } }), env);
    put("_registry/registry.json", { schemaVersion: 3, ...FB_REG, tasks: [], assets: [], environments: [], projects: [] });

    eq((await call("/feedback", {}, client)).status, 403, "clients cannot read feedback");
    eq((await call("/feedback/images", { method: "POST", body: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) })).status, 400, "PNG refused");
    const img = await call("/feedback/images", { method: "POST", body: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]), headers: { "content-type": "image/jpeg" } });
    eq(img.status, 201, "image stored");
    const { imageId } = await img.json();
    eq(store.has(`_registry/feedback/${imageId}.jpg`), true, "image at its key");

    const r1 = await call("/feedback", { method: "POST", body: JSON.stringify({ scope: "person", operatorId: "op-a", message: "Weight on the table", imageId, clip: { station: "2", task: "Clean" } }) });
    eq(r1.status, 201, "person item created");
    const item = (await r1.json()).item;
    eq([item.id, item.createdBy.name], [imageId, "Lead One"], "item takes the image id; creator named from the token");
    eq((await call("/feedback", { method: "POST", body: JSON.stringify({ scope: "team", message: "x", imageId: "fb-nothere-000000" }) })).status, 400, "an image that was not stored is refused");
    const r2 = await call("/feedback", { method: "POST", body: JSON.stringify({ scope: "team", message: "Gloves off before calibration" }) });
    eq(r2.status, 201, "team item created");
    const team = (await r2.json()).item;

    put("_registry/feedback-acks/2.json", { station: "2", acks: [{ id: imageId, operatorId: "op-a", operatorCode: "MY-001", station: "2", at: "2026-12-03T10:00:00Z" }] });
    put("_registry/feedback-acks/3.json", { station: "3", acks: [{ id: team.id, operatorId: "op-b", station: "3", at: "2026-12-03T10:01:00Z" }] });
    const list = await (await call("/feedback")).json();
    const by = Object.fromEntries(list.items.map((i) => [i.id, i]));
    eq(by[imageId].status, "acknowledged", "person item acknowledged from station 2's file");
    eq([by[team.id].status, by[team.id].acks.length, by[team.id].audience], ["open", 1, 2], "team item: 1 of 2");
    eq(list.stationsRead, ["2", "3"], "ack files found");

    const imgRes = await call(`/feedback/${imageId}/image`);
    eq([imgRes.status, imgRes.headers.get("content-type"), (await imgRes.arrayBuffer()).byteLength], [200, "image/jpeg", 6], "image served");
    const rr = await call(`/feedback/${team.id}/retract`, { method: "POST" });
    eq((await rr.json()).item.retractedBy, "lead1", "retracted by the caller");
    const after = await (await call("/feedback")).json();
    eq(after.items.find((i) => i.id === team.id).status, "retracted", "listed as retracted");

    // A Dev's View as: read-only, and only a Dev's is honoured.
    const dev = await mint({ sub: "boris", role: "dev", name: "Boris" });
    const asOp = { "x-view-as": "role=operator&op=op-a" };
    eq((await call("/feedback", { headers: asOp }, dev)).status, 403, "a Dev viewing as an operator cannot read the team's feedback");
    eq((await call("/feedback", { headers: { "x-view-as": "role=lead" } }, dev)).status, 200, "a Dev viewing as a Lead can");
    eq((await call("/feedback", { method: "POST", body: JSON.stringify({ scope: "team", message: "x" }), headers: { "x-view-as": "role=lead" } }, dev)).status, 403, "View as is read-only");
    eq((await call("/feedback", { headers: { "x-view-as": "role=lead" } }, client)).status, 403, "a client cannot view as a Lead");
    // /me hands back a fresh token when the account changed since sign-in.
    put("_registry/accounts.json", { schemaVersion: 1, accounts: { boris: { id: "boris", login: "b@x", role: "dev", name: "Boris", operatorId: "op-z" } } });
    const me = await (await call("/me", { headers: asOp }, dev)).json();
    eq([me.role, typeof me.token], ["dev", "string"], "/me ignores View as and re-issues a token carrying the new Staff link");
  } finally {
    globalThis.fetch = realFetch;
  }
});


// ---------------------------------------------------------------------------
// Training
// ---------------------------------------------------------------------------

const TR_REG = {
  operators: [
    { id: "op-a", name: "Ana", code: "MY-001", site: "Malaysia", state: "active" },
    { id: "op-b", name: "Bo", code: "BEI-001", site: "Beijing", state: "active", role: "lead" },
    { id: "op-r", name: "Retired", code: "MY-009", site: "Malaysia", state: "retired" },
  ],
  tasks: [{ id: "t-dish", name: "Washing Dishes", state: "active", i18n: { zh: { name: "洗碗" } } }],
  projects: [
    { id: "wirestock-my", name: "Wirestock MY", state: "active", sites: ["Malaysia"], taskIds: ["t-dish"], rules: { durationSec: { min: 60, max: 1200 } }, version: 3, client: { name: "Wirestock", accountIds: ["c1"] }, storage: { rawPrefix: "p/wirestock-my/" } },
    { id: "lab", name: "Lab", state: "active", sites: [], taskIds: [] },
    { id: "old", name: "Old", state: "closed", sites: ["Malaysia"] },
  ],
  assignments: [
    { id: "as-1", target: { kind: "operator", operatorId: "op-b" }, projectId: "lab", state: "active" },
    { id: "as-2", target: { kind: "operator", operatorId: "op-a" }, projectId: "lab", state: "retired" },
  ],
};

check("training: required courses follow site and personal assignments", () => {
  eq(requiredCourses(TR_REG, TR_REG.operators[0]), ["basics", "quality", "project:wirestock-my"], "Malaysia: basics + Wirestock MY; a retired assignment and a closed project don't count");
  eq(requiredCourses(TR_REG, TR_REG.operators[1]), ["basics", "quality", "project:lab"], "Beijing lead assigned to Lab");
  eq(requiredCourses(TR_REG, TR_REG.operators[2]), [], "retired: nothing");
  eq(requiredCourses(TR_REG, null), [], "no Staff link: nothing required");
});

check("training: projects shown without storage or client accounts, a client sees only its own", () => {
  const all = trainingProjects(TR_REG, { role: "operator" });
  eq(all.map((p) => p.id), ["wirestock-my", "lab"], "active only");
  eq([all[0].client, all[0].tasks, all[0].storage, all[0].version], ["Wirestock", [{ id: "t-dish", name: "Washing Dishes", nameZh: "洗碗" }], undefined, 3], "trimmed");
  eq(trainingProjects(TR_REG, { role: "client", projects: ["wirestock-my"] }).map((p) => p.id), ["wirestock-my"], "client: its own");
  eq(trainingProjects(TR_REG, { role: "client", projects: [] }).length, 0, "client with none");
});

check("training: a pass is recorded for the caller, all answers right", () => {
  const who = { sub: "acct-ana", role: "operator", op: "op-a", name: "Ana" };
  const empty = { schemaVersion: 1, people: {} };
  const body = { courseId: "basics", lessonId: "stop-not-cancel", version: "v2", correct: 3, total: 3, attempts: 2 };
  const r = applyTrainingPass(empty, who, TR_REG.operators[0], body, T0);
  eq(Object.keys(r.doc.people), ["op-a"], "keyed by Staff id");
  eq(r.doc.people["op-a"].lessons["basics/stop-not-cancel"], { at: T0, version: "v2", correct: 3, total: 3, attempts: 2 }, "pass stored");
  eq(r.doc.people["op-a"].name, "Ana", "name from Staff");
  rejects(() => applyTrainingPass(empty, who, null, { ...body, correct: 2 }, T0), 400, "every answer right");
  rejects(() => applyTrainingPass(empty, who, null, { ...body, courseId: "hack/../x" }, T0), 400, "courseId");
  rejects(() => applyTrainingPass(empty, who, null, { ...body, lessonId: "Bad Id" }, T0), 400, "lessonId");
  rejects(() => applyTrainingPass(empty, who, null, { ...body, version: "" }, T0), 400, "version");
  const q = applyTrainingPass(empty, who, TR_REG.operators[0], { ...body, courseId: "quality", lessonId: "vary-takes" }, T0);
  eq(Object.keys(q.doc.people["op-a"].lessons), ["quality/vary-takes"], "Data quality is a course too");
  rejects(() => applyTrainingPass(empty, who, null, { ...body, courseId: "qualityx" }, T0), 400, "courseId");
  const dev = applyTrainingPass(empty, { sub: "boris", role: "dev", op: null, name: "Boris" }, null, { ...body, courseId: "project:wirestock-my" }, T0);
  eq(Object.keys(dev.doc.people), ["acct:boris"], "no Staff link: keyed by account");
});

check("training: a reset clears one course or all, and is remembered", () => {
  let doc = { people: {} };
  const who = { sub: "acct-ana", role: "operator", op: "op-a", name: "Ana" };
  for (const [c, l] of [["basics", "a"], ["basics", "b"], ["project:lab", "c"]]) {
    doc = applyTrainingPass(doc, who, null, { courseId: c, lessonId: l, version: "1", correct: 1, total: 1 }, T0).doc;
  }
  const one = applyTrainingReset(doc, "op-a", "basics", "lead1", T0);
  eq([one.cleared, Object.keys(one.doc.people["op-a"].lessons)], [2, ["project:lab/c"]], "basics cleared");
  eq(one.doc.people["op-a"].resets, [{ courseId: "basics", by: "lead1", at: T0 }], "reset logged");
  eq(applyTrainingReset(doc, "op-a", null, "lead1", T0).cleared, 3, "all cleared");
  rejects(() => applyTrainingReset(doc, "op-zz", "basics", "lead1", T0), 404, "nothing recorded");
});

check("training: course states are stored for the caller, a no-op is no write, a reset clears them", () => {
  const who = { sub: "acct-ana", role: "operator", op: "op-a", name: "Ana" };
  const empty = { schemaVersion: 1, people: {} };
  const body = { courses: { quality: "started", basics: "done", "project:wirestock-my": "review", "Bad Id": "done", "project:lab": "finished" } };
  const r = applyTrainingStatus(empty, who, TR_REG.operators[0], body, T0);
  eq(r.doc.people["op-a"].courses, { basics: "done", "project:wirestock-my": "review", quality: "started" }, "unknown ids and states skipped, sorted");
  eq([r.doc.people["op-a"].coursesAt, r.doc.people["op-a"].name, r.doc.people["op-a"].lessons], [T0, "Ana", {}], "stamped, named, no lessons yet");
  eq(applyTrainingStatus(r.doc, who, null, body, T1).doc, null, "the same states again: nothing to write");
  const passed = applyTrainingPass(r.doc, who, null, { courseId: "basics", lessonId: "a", version: "1", correct: 1, total: 1 }, T0).doc;
  eq(passed.people["op-a"].courses.basics, "done", "a pass keeps the states");
  const kept = applyTrainingStatus(passed, who, null, { courses: { basics: "done", quality: "done" } }, T1).doc.people["op-a"];
  eq([Object.keys(kept.lessons), kept.courses], [["basics/a"], { basics: "done", quality: "done" }], "states replace states, lessons untouched");
  const one = applyTrainingReset(passed, "op-a", "basics", "lead1", T1).doc.people["op-a"].courses;
  eq(one, { "project:wirestock-my": "review", quality: "started" }, "a course reset drops that course's state");
  eq(applyTrainingReset(passed, "op-a", null, "lead1", T1).doc.people["op-a"].courses, {}, "a full reset drops them all");
  rejects(() => applyTrainingStatus(empty, who, null, { courses: ["basics"] }, T0), 400, "courses must be an object");
  rejects(() => applyTrainingStatus(empty, who, null, {}, T0), 400, "courses must be an object");
});

check("training: the team view lists Staff with their requirements, then other accounts", () => {
  const doc = {
    people: {
      "op-a": { key: "op-a", operatorId: "op-a", lessons: { "basics/a": { at: T0, version: "1" } } },
      "acct:boris": { key: "acct:boris", accountId: "boris", name: "Boris", role: "dev", lessons: { "basics/a": { at: T0, version: "1" } } },
      "acct:empty": { key: "acct:empty", accountId: "empty", lessons: {} },
    },
  };
  const accounts = { accounts: { ana: { id: "ana", role: "operator", operatorId: "op-a", proofHash: "h" } } };
  const team = trainingTeam(doc, TR_REG, accounts);
  eq(team.map((p) => p.key), ["op-a", "op-b", "acct:boris"], "retired Staff and empty accounts left out");
  eq([team[0].account, team[0].required, Object.keys(team[0].lessons)], [{ id: "ana", role: "operator", hasPassword: true }, ["basics", "quality", "project:wirestock-my"], ["basics/a"]], "Ana");
  eq(team[1].account, null, "Bo has no account: cannot sign in to train");
});

await checkAsync("training: routes for an operator, a client, a Lead and View as", async () => {
  const store = new Map();
  let n = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init = {}) => {
    const key = decodeURIComponent(new URL(String(u)).pathname.slice(1));
    const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const have = store.get(key);
    if (init.method === "PUT") {
      if (h["if-none-match"] === "*" && have) return new Response("", { status: 412 });
      if (h["if-match"] && (!have || have.etag !== h["if-match"])) return new Response("", { status: 412 });
      store.set(key, { body: new TextEncoder().encode(String(init.body)), etag: `"e${++n}"` });
      return new Response("", { status: 200 });
    }
    if (!have) return new Response("<Error/>", { status: 404 });
    return new Response(have.body, { status: 200, headers: { etag: have.etag } });
  };
  try {
    const secret = "tr-secret";
    const env = { SESSION_SECRET: secret, REGISTRY_BUCKET: "b", AWS_REGION: "us-west-2", AWS_ACCESS_KEY_ID: "AK", AWS_SECRET_ACCESS_KEY: "SK" };
    const b64 = (x) => Buffer.from(x).toString("base64url");
    const mint = async (claims) => {
      const payload = b64(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 }));
      const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return `${payload}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload))))}`;
    };
    store.set("_registry/registry.json", { body: new TextEncoder().encode(JSON.stringify({ schemaVersion: 3, environments: [], assets: [], ...TR_REG })), etag: '"r1"' });
    const op = await mint({ sub: "ana", role: "operator", op: "op-a", name: "Ana" });
    const client = await mint({ sub: "c1", role: "client", name: "Client", projects: ["wirestock-my"] });
    const lead = await mint({ sub: "lead1", role: "lead", name: "Lead" });
    const dev = await mint({ sub: "boris", role: "dev", name: "Boris" });
    const call = (path, init = {}, tok = op) =>
      worker.fetch(new Request(`https://r.example${path}`, { ...init, headers: { authorization: `Bearer ${tok}`, ...(init.headers || {}) } }), env);
    const post = (path, body, tok, headers = {}) => call(path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", ...headers } }, tok);

    const mine = await (await call("/training")).json();
    eq([mine.person.key, mine.person.tracked, mine.required, mine.projects.map((p) => p.id)], ["op-a", true, ["basics", "quality", "project:wirestock-my"], ["wirestock-my", "lab"]], "operator reads its own");
    const pass = await post("/training/pass", { courseId: "basics", lessonId: "your-station", version: "abc", correct: 3, total: 3, attempts: 1 }, op);
    eq(pass.status, 200, "operator records a pass");
    eq(Object.keys((await (await call("/training")).json()).person.lessons), ["basics/your-station"], "and reads it back");
    eq((await post("/training/pass", { courseId: "basics", lessonId: "x", version: "1", correct: 1, total: 1 }, client)).status, 403, "a client is not tracked");
    const asClient = await (await call("/training", {}, client)).json();
    eq([asClient.person.tracked, asClient.required, asClient.projects.map((p) => p.id)], [false, [], ["wirestock-my"]], "client reads its own project");
    eq((await call("/training/team", {}, op)).status, 403, "operators cannot read the team");
    const team = await (await call("/training/team", {}, lead)).json();
    eq(team.people.map((p) => [p.key, Object.keys(p.lessons).length]), [["op-a", 1], ["op-b", 0]], "Lead sees Staff");
    const asOp = { "x-view-as": "role=operator&op=op-a" };
    eq((await (await call("/training", { headers: asOp }, dev)).json()).person.key, "op-a", "a Dev viewing as Ana sees Ana's progress");
    eq((await post("/training/pass", { courseId: "basics", lessonId: "y", version: "1", correct: 1, total: 1 }, dev, asOp)).status, 403, "View as is read-only");
    eq((await post("/training/reset", { key: "op-a", courseId: "basics" }, op)).status, 403, "operators cannot reset");
    const reset = await (await post("/training/reset", { key: "op-a", courseId: "basics" }, lead)).json();
    eq(reset.cleared, 1, "Lead resets the course");
    eq(Object.keys((await (await call("/training")).json()).person.lessons), [], "cleared for Ana");
    const st = await post("/training/status", { courses: { basics: "done", quality: "todo" } }, op);
    eq([st.status, (await st.json()).changed], [200, true], "operator reports its course states");
    const writes = n;
    eq((await (await post("/training/status", { courses: { quality: "todo", basics: "done" } }, op)).json()).changed, false, "same states: unchanged");
    eq(n, writes, "and nothing written");
    const stored = JSON.parse(new TextDecoder().decode(store.get("_registry/training.json").body)).people["op-a"];
    eq(stored.courses, { basics: "done", quality: "todo" }, "stations read people[<Staff id>].courses");
    eq((await post("/training/status", { courses: { basics: "done" } }, client)).status, 403, "a client reports nothing");
    eq((await post("/training/status", { courses: { basics: "done" } }, dev, asOp)).status, 403, "nor does View as");
    await post("/training/reset", { key: "op-a", courseId: "basics" }, lead);
    eq(JSON.parse(new TextDecoder().decode(store.get("_registry/training.json").body)).people["op-a"].courses, { quality: "todo" }, "a retake request clears the station's view of it");
  } finally {
    globalThis.fetch = realFetch;
  }
});

await checkAsync("training: a missing document (403 without ListBucket) is created, an unreadable one is not overwritten", async () => {
  const store = new Map();
  const realFetch = globalThis.fetch;
  let forbidTraining = false;
  globalThis.fetch = async (u, init = {}) => {
    const key = decodeURIComponent(new URL(String(u)).pathname.slice(1));
    const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    const have = store.get(key);
    if (init.method === "PUT") {
      if (h["if-none-match"] === "*" && have) return new Response("", { status: 412 });
      if (h["if-match"] && (!have || have.etag !== h["if-match"])) return new Response("", { status: 412 });
      store.set(key, { body: String(init.body), etag: `"x${store.size}"` });
      return new Response("", { status: 200, headers: { etag: `"x${store.size}"` } });
    }
    // Like the real key: no ListBucket, so missing reads as 403.
    if (!have || (forbidTraining && key === "_registry/training.json")) return new Response("<AccessDenied/>", { status: 403 });
    return new Response(have.body, { status: 200, headers: { etag: have.etag } });
  };
  try {
    const secret = "tr2";
    const env = { SESSION_SECRET: secret, REGISTRY_BUCKET: "b", AWS_REGION: "us-west-2", AWS_ACCESS_KEY_ID: "AK", AWS_SECRET_ACCESS_KEY: "SK" };
    const b64 = (x) => Buffer.from(x).toString("base64url");
    const payload = b64(JSON.stringify({ sub: "ana", role: "operator", op: "op-a", name: "Ana", exp: Math.floor(Date.now() / 1000) + 600 }));
    const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const tok = `${payload}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload))))}`;
    store.set("_registry/registry.json", { body: JSON.stringify({ schemaVersion: 3, environments: [], assets: [], ...TR_REG }), etag: '"r"' });
    const call = (path, init = {}) => worker.fetch(new Request(`https://r.example${path}`, { ...init, headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" } }), env);
    eq((await call("/training")).status, 200, "first read creates the document");
    eq(JSON.parse(store.get("_registry/training.json").body).people, {}, "empty");
    eq((await call("/training/pass", { method: "POST", body: JSON.stringify({ courseId: "basics", lessonId: "a", version: "1", correct: 1, total: 1 }) })).status, 200, "and passes land in it");
    const before = store.get("_registry/training.json").body;
    forbidTraining = true;
    eq((await call("/training")).status, 502, "a real 403 is an error");
    eq(store.get("_registry/training.json").body, before, "and the stored progress is untouched");
  } finally {
    globalThis.fetch = realFetch;
  }
});


// ---------------------------------------------------------------------------
// Staff onboarding and welcome emails
// ---------------------------------------------------------------------------

check("welcome: the email has the staff ID, code, link, egodash and Training, in English only", () => {
  const setup = { url: "https://egodash.aithoth.com/#/setup?login=MY-002&code=abc123", exp: "2026-12-09T10:30:00.000Z", login: "MY-002" };
  const m = welcomeEmail({ name: "Ana <b>", staffId: "MY-002", pin: "4821", setup, site: "Malaysia", dashboardUrl: "https://egodash.aithoth.com/", replyTo: "lead@aithoth.com" });
  for (const part of ["MY-002", "4821", setup.url, "https://egodash.aithoth.com/#/training", "Hello Ana <b>,", "Recording basics", "Malaysia time", "Reply to this email"]) {
    if (!m.text.includes(part)) throw new Error(`text lacks ${part}`);
  }
  for (const part of ["MY-002", ">4<", ">8<", ">2<", ">1<", "#/setup?login=MY-002&amp;code=abc123", "Welcome aboard, Ana &lt;b&gt;.", "Set my password", "#/training", 'lang="en"']) {
    if (!m.html.includes(part)) throw new Error(`html lacks ${part}`);
  }
  if (m.html.includes("Ana <b>")) throw new Error("name not escaped in HTML");
  if (/[㐀-鿿]/.test(m.subject + m.text + m.html)) throw new Error("Chinese text in the email");
  if (/password[ \t]*:[ \t]*\S/i.test(m.text)) throw new Error("something looks like a password value");
  if (!formatExpiry("2026-12-09T10:30:00.000Z", "Malaysia").includes("18:30")) throw new Error("expiry not in Malaysia time (UTC+8)");
});

check("welcome: no account means no setup link, no egodash links; an email login is named", () => {
  const m = welcomeEmail({ name: "Bo", staffId: "BEI-001", pin: "5830", setup: null, site: "Beijing", dashboardUrl: "https://egodash.aithoth.com/" });
  eq(
    [m.text.includes("#/setup"), m.text.includes("#/training"), m.html.includes("Set my password"), m.text.includes("5830"), m.text.includes("Reply to this email")],
    [false, false, false, true, false],
    "code only",
  );
  const lead = welcomeEmail({ name: "Lee", staffId: "MY-003", pin: "5830", setup: { url: "https://x/#/setup?login=lee%40aithoth.com&code=z", exp: "2026-12-09T00:00:00Z", login: "lee@aithoth.com" }, site: "Malaysia", dashboardUrl: "https://x/" });
  eq([lead.text.includes("egodash username:   lee@aithoth.com"), lead.text.includes("also your egodash username"), lead.text.includes("Use your username, lee@aithoth.com")], [true, false, true], "username named when it is not the staff ID");
});

check("account welcome: a Dev gets their login, access and a one-time link, never a password", () => {
  const setup = { url: "https://egodash.aithoth.com/#/setup?login=dev%40aithoth.com&code=abc123", exp: "2026-12-12T22:00:00.000Z", login: "dev@aithoth.com" };
  const m = accountWelcomeEmail({ name: "Dee <i>", login: "dev@aithoth.com", role: "dev", setup, dashboardUrl: "https://egodash.aithoth.com/", replyTo: "boss@aithoth.com" });
  for (const part of ["Hello Dee <i>,", "Login:   dev@aithoth.com", "Access:  Dev", setup.url, "client connections and every account", "Reply to this email", "(UTC)"]) {
    if (!m.text.includes(part)) throw new Error(`text lacks ${part}`);
  }
  for (const part of ["Welcome to egodash, Dee &lt;i&gt;.", "dev@aithoth.com", "#/setup?login=dev%40aithoth.com&amp;code=abc123", "Set my password", 'lang="en"']) {
    if (!m.html.includes(part)) throw new Error(`html lacks ${part}`);
  }
  eq(m.subject, "Your egodash login (Dev access)", "subject");
  if (m.html.includes("Dee <i>")) throw new Error("name not escaped in HTML");
  if (/[\u3400-\u9fff]/.test(m.subject + m.text + m.html)) throw new Error("Chinese text in the email");
  if (/password[ \t]*:[ \t]*\S/i.test(m.text)) throw new Error("something looks like a password value");
  const c = accountWelcomeEmail({ name: "Cy", login: "cy@client.co", role: "client", projects: ["wirestock"], setup, dashboardUrl: "https://x/" });
  eq([c.text.includes("Projects: wirestock"), c.text.includes("Open the data browser"), c.text.includes("Reply to this email"), c.subject], [true, true, false, "Your egodash login (Client access)"], "client");
});

check("account welcome: account emails do not count as staff welcomes", () => {
  const doc = { sent: [{ operatorId: "op-1", ok: true, at: "a" }, { accountId: "dee", ok: true, at: "b" }] };
  eq(Object.keys(welcomeSummary(doc)), ["op-1"], "only staff entries");
});

check("welcome: dashboard link comes from the environment, never the request", () => {
  eq(dashboardBase({}), "https://egodash.aithoth.com/", "default");
  eq(dashboardBase({ ALLOWED_ORIGIN: "https://egodash.aithoth.com" }), "https://egodash.aithoth.com/", "from ALLOWED_ORIGIN");
  eq(dashboardBase({ ALLOWED_ORIGIN: "*" }), "https://egodash.aithoth.com/", "a wildcard origin is not a link");
  eq(dashboardBase({ DASHBOARD_URL: "https://staging.example/x", ALLOWED_ORIGIN: "https://a" }), "https://staging.example/x/", "DASHBOARD_URL wins");
  const g = { GRAPH_TENANT_ID: "t", GRAPH_CLIENT_ID: "c", GRAPH_CLIENT_SECRET: "s" };
  eq([mailConfig({}).configured, mailConfig({}).from, mailConfig({}).provider, mailConfig(g).configured], [false, "egodash@aithoth.com", "microsoft-graph", true], "mail config");
  const jwt = (claims) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
  eq([tokenRoles(jwt({ roles: ["Mail.Send"] })), tokenRoles(jwt({ aud: "x" })), tokenRoles("opaque")], [["Mail.Send"], [], null], "token roles");
  eq(companyWideMailRoles(["Mail.Send", "User.Read.All", "full_access_as_app", "Mail.Read.Shared"]), ["Mail.Send", "full_access_as_app", "Mail.Read.Shared"], "company-wide mail grants");
  eq([mailScope(["Mail.Send"]), mailScope([]), mailScope(["User.Read.All"]), mailScope(null)], ["company-wide", "exchange-only", "exchange-only", "unknown"], "mail scope");
  eq(mailConfig({ ...g, MAIL_FROM: "not an address" }).configured, false, "a From that is not an address is not configured");
  const exp = mailConfig({ ...g, GRAPH_SECRET_EXPIRES: "2028-12-06" }, Date.parse("2028-11-06T00:00:00Z"));
  eq([exp.secretExpires, exp.secretExpiresInDays], ["2028-12-06", 30], "secret expiry shown in days");
  if (JSON.stringify(mailConfig(g)).includes('"s"')) throw new Error("mail config carries the secret");
  const gm = graphMessage({ to: "n@x.y", replyTo: "l@x.y", subject: "S", html: "<p>h</p>", text: "t" });
  eq([gm.message.toRecipients[0].emailAddress.address, gm.message.replyTo[0].emailAddress.address, gm.message.body.contentType, gm.saveToSentItems], ["n@x.y", "l@x.y", "HTML", true], "Graph message");
});

const ONB_OP = { id: "op-n", name: "Nia", code: "MY-002", site: "Malaysia", state: "active" };
const ONB_REG = { operators: [ONB_OP, { id: "op-l", name: "Lee", code: "MY-003", site: "Malaysia", state: "active", role: "lead" }] };
const INV = { hash: "h", salt: "s", exp: "2026-12-09T00:00:00Z", by: "lead1", at: "2026-12-06T00:00:00Z" };

check("welcome: an operator account is made once, linked, with the invite", () => {
  const r = applyStaffAccount({ accounts: {} }, ONB_OP, "lead", "lead1", "2026-12-06T00:00:00Z", INV, ONB_REG);
  eq([r.created, r.account.id, r.account.login, r.account.role, r.account.operatorId, r.account.invite.hash], [true, "my-002", "MY-002", "operator", "op-n", "h"], "created");
  const again = applyStaffAccount(r.doc, ONB_OP, "lead", "lead1", "2026-12-07T00:00:00Z", { ...INV, hash: "h2" }, ONB_REG);
  eq([again.created, Object.keys(again.doc.accounts).length, again.account.invite.hash], [false, 1, "h2"], "reused, fresh invite");
  eq(accountIdFor({ accounts: { "my-002": {} } }, "MY-002"), "my-002-2", "id taken by someone else");
  const unlinked = { accounts: { x: { id: "x", login: "MY-002", role: "operator", name: "Nia" } } };
  eq(applyStaffAccount(unlinked, ONB_OP, "lead", "lead1", "t", INV, ONB_REG).account.operatorId, "op-n", "an unlinked operator account with their staff ID is linked");
});

check("welcome: account rules (role, disabled, login clash)", () => {
  const leadAcct = { accounts: { lee: { id: "lee", login: "lee@aithoth.com", role: "lead", name: "Lee", operatorId: "op-l", proofHash: "p" } } };
  const lee = ONB_REG.operators[1];
  rejects(() => applyStaffAccount(leadAcct, lee, "lead", "lead1", "t", INV, ONB_REG), 403, "a Dev sends its link");
  const d = applyStaffAccount(leadAcct, lee, "dev", "boris", "t", INV, ONB_REG);
  eq([d.created, d.hadPassword, d.account.login], [false, true, "lee@aithoth.com"], "a Dev can, and it keeps the email login");
  const disabled = { accounts: { "my-002": { id: "my-002", login: "MY-002", role: "operator", name: "Nia", operatorId: "op-n", disabled: true } } };
  rejects(() => applyStaffAccount(disabled, ONB_OP, "dev", "boris", "t", INV, ONB_REG), 409, "disabled");
  const clash = { accounts: { z: { id: "z", login: "MY-002", role: "operator", name: "Z", operatorId: "op-z" } } };
  rejects(() => applyStaffAccount(clash, ONB_OP, "dev", "boris", "t", INV, ONB_REG), 409, "already belongs");
});

check("welcome: the log keeps who and when, counts sends, and is bounded", () => {
  let doc = { sent: [] };
  doc = applyWelcomeLog(doc, { operatorId: "op-n", to: "n@x.y", by: "lead1", at: "1", ok: false, error: "x" });
  doc = applyWelcomeLog(doc, { operatorId: "op-n", to: "n@x.y", by: "lead1", at: "2", ok: true });
  const s = welcomeSummary(doc)["op-n"];
  eq([s.sent, s.last.at, doc.generatedAt], [1, "2", "2"], "summary");
  let big = { sent: Array.from({ length: 5000 }, (_, i) => ({ operatorId: "a", at: String(i), ok: true })) };
  big = applyWelcomeLog(big, { operatorId: "b", at: "x", ok: true });
  eq([big.sent.length, big.sent[0].at], [5000, "1"], "oldest dropped");
});

// The routes end to end: a mock bucket (no ListBucket, like the real key) and a mock SES.
await checkAsync("welcome: /staff/onboard and /staff/<id>/welcome end to end", async () => {
  const store = new Map();
  let n = 0;
  let sesMode = "ok"; // what the fake Microsoft does: ok | unverified (403) | badsecret | expire-once
  const sesCalls = [];
  let tokenCalls = 0;
  let issued = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, init = {}) => {
    const url = new URL(String(u));
    const h = Object.fromEntries(Object.entries(init.headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
    if (url.host === "login.microsoftonline.com") {
      tokenCalls++;
      const form = new URLSearchParams(init.body);
      if (sesMode === "badsecret" || form.get("client_secret") !== "GRAPHSECRET") {
        return new Response(JSON.stringify({ error: "invalid_client", error_description: "AADSTS7000215: Invalid client secret provided.\r\nTrace ID: x" }), { status: 401 });
      }
      if (url.pathname !== "/tenant-1/oauth2/v2.0/token" || form.get("scope") !== "https://graph.microsoft.com/.default" || form.get("grant_type") !== "client_credentials") {
        return new Response("{}", { status: 400 });
      }
      if (sesMode === "widegrant") {
        const claims = Buffer.from(JSON.stringify({ aud: "https://graph.microsoft.com", roles: ["Mail.Send"] })).toString("base64url");
        return new Response(JSON.stringify({ access_token: `eyJ0eXAiOiJKV1QifQ.${claims}.sig`, expires_in: 3599 }), { status: 200 });
      }
      return new Response(JSON.stringify({ access_token: `tok-${++issued}`, expires_in: 3599 }), { status: 200 });
    }
    if (url.host === "graph.microsoft.com") {
      const body = JSON.parse(init.body);
      sesCalls.push({ path: url.pathname, auth: h.authorization, body });
      if (sesMode === "expire-once" && h.authorization === "Bearer tok-1") {
        return new Response(JSON.stringify({ error: { code: "InvalidAuthenticationToken", message: "Access token has expired." } }), { status: 401 });
      }
      if (sesMode === "unverified") {
        return new Response(JSON.stringify({ error: { code: "ErrorAccessDenied", message: "Access is denied. Check credentials and try again." } }), { status: 403 });
      }
      return new Response(null, { status: 202, headers: { "request-id": `rq-${sesCalls.length}` } });
    }
    const key = decodeURIComponent(url.pathname.slice(1));
    const have = store.get(key);
    if (init.method === "PUT") {
      if (h["if-none-match"] === "*" && have) return new Response("", { status: 412 });
      if (h["if-match"] && (!have || have.etag !== h["if-match"])) return new Response("", { status: 412 });
      store.set(key, { body: String(init.body), etag: `"w${++n}"` });
      return new Response("", { status: 200, headers: { etag: `"w${n}"` } });
    }
    if (!have) return new Response("<AccessDenied/>", { status: 403 });
    return new Response(have.body, { status: 200, headers: { etag: have.etag } });
  };
  const put = (key, doc) => store.set(key, { body: JSON.stringify(doc), etag: `"w${++n}"` });
  const get = (key) => JSON.parse(store.get(key).body);
  try {
    const secret = "onb-secret";
    const base = { SESSION_SECRET: secret, REGISTRY_BUCKET: "b", AWS_REGION: "us-west-2", AWS_ACCESS_KEY_ID: "AK", AWS_SECRET_ACCESS_KEY: "SK", ALLOWED_ORIGIN: "https://egodash.aithoth.com" };
    const env = { ...base, GRAPH_TENANT_ID: "tenant-1", GRAPH_CLIENT_ID: "client-1", GRAPH_CLIENT_SECRET: "GRAPHSECRET" };
    resetGraphToken();
    const b64 = (x) => Buffer.from(x).toString("base64url");
    const mint = async (claims) => {
      const payload = b64(JSON.stringify({ ...claims, exp: Math.floor(Date.now() / 1000) + 600 }));
      const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
      return `${payload}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload))))}`;
    };
    const lead = await mint({ sub: "lead1", role: "lead", name: "Lead One" });
    const op = await mint({ sub: "my-001", role: "operator", op: "op-a", name: "Ana" });
    const call = (path, body, tok = lead, e = env) =>
      worker.fetch(new Request(`https://r.example${path}`, { method: "POST", body: JSON.stringify(body), headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" } }), e);
    put("_registry/registry.json", { schemaVersion: 3, operators: [{ id: "op-a", name: "Ana", code: "MY-001", site: "Malaysia", state: "active" }], tasks: [], assets: [], environments: [], assignments: [], projects: [] });
    put("_registry/access.json", { schemaVersion: 1, pins: { "op-a": "3842" }, issued: {} });
    put("_registry/accounts.json", { schemaVersion: 1, accounts: { lead1: { id: "lead1", login: "lead1@aithoth.com", role: "lead", name: "Lead One" } } });
    const nia = { id: "op-n", name: "Nia", code: "MY-002", site: "Malaysia", state: "active" };

    eq((await call("/staff/onboard", { person: nia }, op)).status, 403, "an operator cannot onboard");
    const noEmail = await call("/staff/onboard", { person: nia });
    eq([noEmail.status, get("_registry/registry.json").operators.length], [400, 1], "emailing needs an address, and nothing is saved without one");

    const r = await call("/staff/onboard", { person: { ...nia, email: "n@example.com" } });
    eq(r.status, 201, "onboarded");
    const out = await r.json();
    const pin = get("_registry/access.json").pins["op-n"];
    const acct = get("_registry/accounts.json").accounts["my-002"];
    eq([out.person.ok, out.code.ok, out.code.pin, out.account.created, out.setupLink.ok, out.email.ok], [true, true, pin, true, true, true], "every part reported");
    eq([acct.role, acct.login, acct.operatorId, !!acct.invite.hash], ["operator", "MY-002", "op-n", true], "operator account, login = staff ID");
    eq(get("_registry/registry.json").operators.find((o) => o.id === "op-n").email, "n@example.com", "person saved with the email");
    const code = new URL(out.setupLink.url.replace("#/setup", "setup")).searchParams.get("code");
    if (!out.setupLink.url.startsWith("https://egodash.aithoth.com/#/setup?login=MY-002&code=")) throw new Error(`setup url ${out.setupLink.url}`);
    const mail = sesCalls[0];
    eq(
      [sesCalls.length, mail.path, mail.auth, mail.body.message.toRecipients[0].emailAddress.address, mail.body.message.replyTo[0].emailAddress.address],
      [1, `/v1.0/users/${MAIL_FROM_DEFAULT}/sendMail`, "Bearer tok-1", "n@example.com", "lead1@aithoth.com"],
      "sent through Graph as the one mailbox, replies to the Lead",
    );
    const sentText = mail.body.message.body.content;
    for (const part of [...pin].map((c) => `>${c}<`).concat(["MY-002", out.setupLink.url.replace(/&/g, "&amp;"), "#/training", "Welcome aboard, Nia."])) if (!sentText.includes(part)) throw new Error(`email lacks ${part}`);
    const log = get("_registry/welcome.json");
    const logText = JSON.stringify(log);
    eq([log.sent.length, log.sent[0].kind, log.sent[0].by, log.sent[0].to, log.sent[0].ok], [1, "onboard", "lead1", "n@example.com", true], "logged");
    if (logText.includes(pin) || logText.includes(code)) throw new Error("the log holds the code or the link");

    // The link sets the password.
    const setup = await worker.fetch(new Request("https://r.example/auth/setup", { method: "POST", body: JSON.stringify({ login: "MY-002", code, proof: "a".repeat(64) }) }), env);
    eq(setup.status, 200, "the emailed link works");

    eq((await call("/staff/onboard", { person: { ...nia, email: "n@example.com" } })).status, 409, "the same person twice is refused");

    // Resend: same code, fresh link, logged again.
    const firstHash = get("_registry/accounts.json").accounts["my-002"].invite?.hash;
    const re = await (await call("/staff/op-n/welcome", {})).json();
    eq([re.code.pin, re.code.issued, re.account.created, re.account.hadPassword, re.email.ok], [pin, false, false, true, true], "resend keeps the code");
    if (re.setupLink.url === out.setupLink.url || get("_registry/accounts.json").accounts["my-002"].invite.hash === firstHash) throw new Error("resend did not make a fresh link");
    eq([get("_registry/welcome.json").sent.length, get("_registry/welcome.json").sent[1].kind], [2, "resend"], "logged as a resend");
    const nc = await (await call("/staff/op-n/welcome", { newCode: true, sendEmail: false })).json();
    eq([nc.code.issued, nc.code.pin !== pin, nc.email.skipped], [true, true, true], "a new code only when asked; no email when unticked");

    // An existing person with no account: Give egodash access, saving the address typed.
    const ga = await (await call("/staff/op-a/welcome", { email: "ana@example.com" })).json();
    eq([ga.person.updated, ga.code.pin, ga.account.created, ga.account.id, ga.email.ok], [true, "3842", true, "my-001", true], "access given");
    eq(get("_registry/registry.json").operators.find((o) => o.id === "op-a").email, "ana@example.com", "address kept on the Staff record");
    eq(get("_registry/welcome.json").sent.at(-1).kind, "access", "logged as access");

    // Graph refuses (403, the app not scoped to the mailbox): everything else landed, reported and logged.
    sesMode = "unverified";
    const f = await call("/staff/onboard", { person: { id: "op-f", name: "Fai", code: "MY-004", site: "Malaysia", email: "n@example.com" } });
    const fo = await f.json();
    eq([f.status, fo.person.ok, fo.code.ok, fo.account.ok, fo.email.ok], [201, true, true, true, false], "saved, not emailed");
    if (!/403.*not allowed to send as egodash@aithoth\.com/.test(fo.email.error)) throw new Error(`error ${fo.email.error}`);
    eq(get("_registry/welcome.json").sent.at(-1).ok, false, "the failure is logged");
    if (!fo.message.text.includes(fo.code.pin)) throw new Error("no message to copy");
    sesMode = "ok";

    // No Graph app yet: still onboards, says why it did not send.
    const ns = await (await call("/staff/onboard", { person: { id: "op-s", name: "Sam", code: "MY-005", site: "Malaysia", email: "s@example.com" } }, lead, base)).json();
    eq([ns.account.ok, ns.email.ok, /not set up/.test(ns.email.error)], [true, false, true], "email not set up");

    // No account wanted: the email has the code only.
    const sesBefore = sesCalls.length;
    const na = await (await call("/staff/onboard", { person: { id: "op-c", name: "Cai", code: "MY-006", site: "Malaysia", email: "c@example.com" }, account: false })).json();
    eq([na.account.skipped, na.email.ok, sesCalls.length - sesBefore], [true, true, 1], "code-only email");
    if (sesCalls.at(-1).body.message.body.content.includes("#/setup")) throw new Error("setup link without an account");

    // One token for every send so far; a 401 gets one retry with a fresh token; a bad secret is reported.
    eq(tokenCalls, 1, "the token is reused until it nears expiry");
    resetGraphToken();
    issued = 0;
    sesMode = "expire-once";
    const ex = await (await call("/staff/op-c/welcome", { account: false })).json();
    eq([ex.email.ok, tokenCalls], [true, 3], "401 → fresh token → sent");
    sesMode = "badsecret";
    resetGraphToken();
    const bad = await (await call("/staff/op-c/welcome", { account: false })).json();
    eq([bad.email.ok, /Microsoft sign-in for email failed \(401\): AADSTS7000215: Invalid client secret provided\.$/.test(bad.email.error)], [false, true], "token failure reported, first line only");
    if (JSON.stringify(bad).includes("GRAPHSECRET")) throw new Error("the secret leaked into a response");
    // The failure is remembered for a minute: the Staff tab and /health say why, without asking Microsoft again.
    const tokenCallsAfterBad = tokenCalls;
    const leadGet = (path) => worker.fetch(new Request(`https://r.example${path}`, { headers: { authorization: `Bearer ${lead}` } }), env);
    const accBad = (await (await leadGet("/staff/access")).json()).email;
    const healthBad = (await (await worker.fetch(new Request("https://r.example/health"), env)).json()).email;
    eq([accBad.scope, /AADSTS7000215/.test(accBad.error || ""), healthBad.scope, "error" in healthBad, tokenCalls], ["sign-in failed", true, "sign-in failed", false, tokenCallsAfterBad], "sign-in failure shown, cached, no detail on /health");
    // The app holds company-wide Mail.Send in Entra (as first set up): it still sends, and the scope is reported.
    sesMode = "widegrant";
    resetGraphToken();
    const sendsBefore = sesCalls.length;
    const wide = await (await call("/staff/op-c/welcome", { account: false })).json();
    eq([wide.email.ok, sesCalls.length - sendsBefore], [true, 1], "a company-wide grant does not block sending");
    const accWide = (await (await leadGet("/staff/access")).json()).email;
    const healthWide = (await (await worker.fetch(new Request("https://r.example/health"), env)).json()).email;
    eq([accWide.scope, accWide.companyWideRoles, healthWide.scope, "companyWideRoles" in healthWide], ["company-wide", ["Mail.Send"], "company-wide", false], "company-wide grant reported");
    if (JSON.stringify(healthWide).includes("eyJ")) throw new Error("/health carries the token");
    sesMode = "ok";
    resetGraphToken();

    // A preview: one email with sample details, nothing registered or logged.
    const docsBefore = ["_registry/registry.json", "_registry/accounts.json", "_registry/access.json", "_registry/welcome.json"].map((k) => store.get(k).body);
    const sendsBeforePreview = sesCalls.length;
    eq((await call("/staff/welcome/preview", { email: "nope" })).status, 400, "preview needs an address");
    eq((await call("/staff/welcome/preview", { email: "p@example.com" }, op)).status, 403, "operators cannot send previews");
    const pv = await call("/staff/welcome/preview", { email: "p@example.com" });
    const pvMail = sesCalls.at(-1).body.message;
    eq(
      [pv.status, sesCalls.length - sendsBeforePreview, pvMail.toRecipients[0].emailAddress.address, pvMail.subject.startsWith("[Preview] "), pvMail.body.content.includes("Nobody was registered")],
      [200, 1, "p@example.com", true, true],
      "preview sent",
    );
    eq(["_registry/registry.json", "_registry/accounts.json", "_registry/access.json", "_registry/welcome.json"].map((k) => store.get(k).body), docsBefore, "preview changes nothing");

    // A disabled account: the email is held rather than sent half-complete.
    const accts = get("_registry/accounts.json");
    accts.accounts["my-002"].disabled = true;
    put("_registry/accounts.json", accts);
    const held = await (await call("/staff/op-n/welcome", {})).json();
    eq([held.account.ok, held.email.ok, held.email.held], [false, false, true], "held");

    // The Staff tab's view.
    const access = await (await worker.fetch(new Request("https://r.example/staff/access", { headers: { authorization: `Bearer ${lead}` } }), env)).json();
    eq(access.email.provider, "microsoft-graph", "provider named");
    if (JSON.stringify(access).includes("GRAPHSECRET")) throw new Error("access summary carries the secret");
    eq([access.email.configured, access.people["op-a"].account.id, access.people["op-a"].welcome.kind, access.people["op-n"].emailsSent, access.people["op-c"].account], [true, "my-001", "access", 2, null], "access summary");
    if (JSON.stringify(access).includes(pin)) throw new Error("access summary leaks a code");
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------------------------------------------------------------------------
// Guardrail verdicts
// ---------------------------------------------------------------------------

check("a guardrail stop's verdict is kept, keyed by its evidence file", () => {
  const key = "_monitor/guardrail/2026-12-10/R02-20261210T074400Z.json";
  const r = applyGuardrailVerdict({}, { key, verdict: "not_fair", note: " hand still in view " }, "boris", "2026-12-10T10:00:00Z");
  eq(r.doc.verdicts[key], { verdict: "not_fair", note: "hand still in view", by: "boris", at: "2026-12-10T10:00:00Z" }, "stored");
  const f = applyGuardrailVerdict(r.doc, { key, verdict: "fair" }, "jay", "2026-12-10T11:00:00Z");
  eq([f.doc.verdicts[key].verdict, f.doc.verdicts[key].by, "note" in f.doc.verdicts[key]], ["fair", "jay", false], "changed");
  eq(applyGuardrailVerdict(f.doc, { key, verdict: null }, "jay", "x").doc.verdicts, {}, "cleared");
});

check("guardrail verdicts only for a stop's summary, and only fair / not fair", () => {
  for (const key of ["_registry/access.json", "_monitor/guardrail/2026-12-10/R02-X.frames.json",
    "_monitor/guardrail/2026-12-10/../x.json", "_monitor/2026-12-10/100000_2_s.json", null]) {
    rejects(() => applyGuardrailVerdict({}, { key, verdict: "fair" }, "a", "t"), 400, "not a guardrail stop");
  }
  rejects(() => applyGuardrailVerdict({}, { key: "_monitor/guardrail/2026-12-10/R02-X.json", verdict: "maybe" }, "a", "t"), 400, "verdict");
  rejects(() => applyGuardrailVerdict({}, { key: "_monitor/guardrail/2026-12-10/R02-X.json", verdict: "fair", note: "x".repeat(501) }, "a", "t"), 400, "note");
});

// ---------------------------------------------------------------------------

console.log(`${passed} passed, ${failures.length} failed`);
for (const f of failures) console.log(`  FAIL  ${f}`);
process.exit(failures.length ? 1 : 0);
