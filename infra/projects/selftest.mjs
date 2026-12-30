// node infra/projects/selftest.mjs
//
// Offline checks of who may open what: admin and client tokens, grants, the
// key guard, the sign-in route, and the SigV4 presigner against AWS's
// published example. With AWS credentials and PROJECTS_BUCKET in the
// environment it also reads a real project index through the router
// (read-only), and with PROBE_PROJECT=<id> picks that project.
import crypto from "node:crypto";
import worker, { caller, cardEntry, compactIntegrity, legacyEntry, legacyKey, legacyPlan, legacyTaskFolder, mergeLegacy, cardMedia, earlyMeta, legacyChanged, metaSource, takeTurns, unseenReports, cardFact, monthsBetween, clientProjects, deleteTargets, stationFolders, withoutDeleted, docName, fileKey, mergeCards, mint, playDays, playKey, playTodo, projectsFromRegistry, prunePlayState, rawKey, relabelEntry, siteRelabelEntry, COLLECTION_SITES, signGet, signS3, verify, viewIndex } from "./worker.js";

let failed = 0;
const check = (ok, name) => {
  console.log(`${ok ? "  PASS" : "  FAIL"}  ${name}`);
  if (!ok) failed++;
};

const SESSION_SECRET = "registry-secret";
const CLIENT_TOKEN_SECRET = "client-secret";
const salt = "00112233445566778899aabbccddeeff";
const proofFor = (password) => crypto.pbkdf2Sync(password, Buffer.from(salt, "hex"), 1000, 32, "sha256").toString("hex");
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const env = {
  SESSION_SECRET,
  CLIENT_TOKEN_SECRET,
  CLIENT_PROOF_SALT: salt,
  CLIENT_KDF_ITERATIONS: "1000",
  PROJECT_CLIENTS: JSON.stringify({
    "buyer@client.example": { proof: sha(proofFor("correct horse")), name: "Buyer", projects: ["wirestock", "nope"] },
  }),
};
const now = () => Math.floor(Date.now() / 1000);
const req = (path, init = {}, token) =>
  worker.fetch(new Request(`https://p.example${path}`, {
    ...init, headers: { ...(init.headers || {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
  }), env);

// ---- tokens ----
{
  const t = await mint({ sub: "a", exp: now() + 60 }, "k");
  check((await verify(t, "k"))?.sub === "a", "verifies its own token");
  check((await verify(t, "other")) === null, "rejects another secret");
  check((await verify(await mint({ sub: "a", exp: 1 }, "k"), "k")) === null, "rejects an expired token");
  check((await verify(t.replace(/.$/, (c) => (c === "A" ? "B" : "A")), "k")) === null, "rejects a tampered signature");
}

// ---- who ----
{
  const asReq = (t) => new Request("https://p.example/projects", { headers: { authorization: `Bearer ${t}` } });
  const admin = await mint({ sub: "boris", exp: now() + 60 }, SESSION_SECRET);
  const a = await caller(asReq(admin), env);
  check(a?.admin && a.projects.includes("wirestock") && a.projects.includes("samples"), "a registry token is an admin with every project");
  const client = await mint({ sub: "buyer@client.example", kind: "project-client", exp: now() + 60 }, CLIENT_TOKEN_SECRET);
  const c = await caller(asReq(client), env);
  check(c && !c.admin && c.projects.join() === "wirestock,wirestock-my", "a client sees only its own, known projects, and Wirestock MY with Wirestock");
  check(a.projects.includes("wirestock-my"), "an admin opens Wirestock MY");
  const all = ["wirestock", "wirestock-my", "samples"], access = { "wirestock-my": "wirestock" };
  check(clientProjects(["samples"], all, access).join() === "samples", "no Wirestock, no Wirestock MY");
  check(clientProjects(["wirestock-my"], all, access).join() === "wirestock-my", "Wirestock MY alone does not open Wirestock");
  check(clientProjects(["wirestock", "wirestock-my"], all, access).join() === "wirestock,wirestock-my", "listed twice, still once");
  const ghost = await mint({ sub: "gone@client.example", kind: "project-client", exp: now() + 60 }, CLIENT_TOKEN_SECRET);
  check((await caller(asReq(ghost), env)) === null, "a removed client is locked out at once");
  const forged = await mint({ sub: "buyer@client.example", kind: "project-client", exp: now() + 60 }, SESSION_SECRET);
  check((await caller(asReq(forged), env))?.admin !== true, "a client-kind token is never an admin");
  const grant = await mint({ kind: "grant", p: "wirestock", sub: "x", exp: now() + 60 }, CLIENT_TOKEN_SECRET);
  check((await caller(asReq(grant), env)) === null, "a file grant is not a sign-in");
  {
    // A Dev's "View as": narrows, never widens, and only for a Dev.
    const viewReq = (tok, v) => new Request("https://x/projects", { headers: { authorization: `Bearer ${tok}`, "x-view-as": v } });
    const dev = await mint({ sub: "boris", role: "dev", exp: now() + 60 }, SESSION_SECRET);
    const lead = await mint({ sub: "jay", role: "lead", exp: now() + 60 }, SESSION_SECRET);
    const op = await mint({ sub: "my-001", role: "operator", op: "op-1", exp: now() + 60 }, SESSION_SECRET);
    const asClient = await caller(viewReq(dev, "role=client&projects=wirestock"), env);
    check(asClient && !asClient.admin && asClient.projects.join() === "wirestock,wirestock-my" && asClient.viewAs, "a Dev viewing as a Wirestock client sees only Wirestock's projects");
    const asOp = await caller(viewReq(dev, "role=operator&op=op-7"), env);
    check(asOp && !asOp.admin && !asOp.projects.length && asOp.operator === "op-7", "a Dev viewing as an operator gets that person's view");
    check((await caller(viewReq(dev, "role=public"), env)) === null, "a Dev viewing as a visitor is signed out to the Workers");
    check((await caller(viewReq(dev, "role=dev"), env))?.viewAs !== true, "View as Dev is just the Dev");
    check((await caller(viewReq(lead, "role=client&projects=samples"), env))?.admin === true, "only a Dev's View as is honoured");
    check((await caller(viewReq(op, "role=lead"), env))?.admin !== true, "an operator cannot view as a Lead");
  }
  // Roles (registry tokens since accounts): Dev/Lead see everything, a client
  // account its own signed projects, an operator nothing.
  const lead = await caller(asReq(await mint({ sub: "jay", role: "lead", exp: now() + 60 }, SESSION_SECRET)), env);
  check(lead?.admin && lead.projects.includes("wirestock"), "a Lead is an admin of every project");
  const dev = await caller(asReq(await mint({ sub: "pedro", role: "dev", exp: now() + 60 }, SESSION_SECRET)), env);
  check(dev?.admin, "a Dev is an admin of every project");
  const recLead = await caller(asReq(await mint({ sub: "sunil", role: "lead", op: "op-my1", exp: now() + 60 }, SESSION_SECRET)), env);
  check(recLead?.admin && recLead.operator === "op-my1" && lead.operator === null, "a Lead who records carries their staff link; one who does not, none");
  const acct = await caller(asReq(await mint({ sub: "wirestock", role: "client", projects: ["wirestock"], exp: now() + 60 }, SESSION_SECRET)), env);
  check(acct && !acct.admin && acct.projects.join() === "wirestock,wirestock-my", "a client account sees its own projects, Wirestock MY with Wirestock");
  const op = await caller(asReq(await mint({ sub: "op-001", role: "operator", exp: now() + 60 }, SESSION_SECRET)), env);
  check(op && !op.admin && op.projects.length === 0, "an operator account opens no project (only its own stats)");
  const sgrant = await mint({ kind: "grant", p: "wirestock", sub: "x", exp: now() + 60 }, SESSION_SECRET);
  check((await caller(asReq(sgrant), env)) === null, "a grant is never a sign-in, whatever secret signed it");
  const same = { ...env, CLIENT_TOKEN_SECRET: SESSION_SECRET };
  check((await caller(asReq(await mint({ sub: "buyer@client.example", kind: "project-client", exp: now() + 60 }, SESSION_SECRET)), same))?.admin !== true,
    "with the two secrets equal, client tokens are refused");
}

// ---- keys ----
{
  check(fileKey("wirestock", "clips/TAI-R02-20261022T082606Z/TAI-R02-20261022T082606Z.mp4") ===
    "projects/wirestock/clips/TAI-R02-20261022T082606Z/TAI-R02-20261022T082606Z.mp4", "a clip file inside the project");
  check(fileKey("wirestock", "projects/wirestock/index.json") === "projects/wirestock/index.json", "accepts the full key too");
  check(fileKey("wirestock", "../samples/index.json") === null, "no climbing out with ..");
  check(fileKey("wirestock", "clips/../../samples/x") === null, "no .. anywhere");
  check(fileKey("wirestock", "/etc/passwd") === null, "no absolute keys");
  check(fileKey("wirestock", "projects/samples/x.json") === "projects/wirestock/projects/samples/x.json",
    "another project's key stays inside this project's folder");
  check(fileKey("../x", "a") === null, "project id is checked");
}

// ---- deleting a take straight from a station (card or legacy upload) ----
{
  const card = { clip_id: "R02-20261210T033759Z", session: "R02-20261210T033759Z", source: "card", prefix: "raw:2026-12-10/R02-20261210T033759Z", raw_prefix: null };
  const t = deleteTargets("wirestock-my", card);
  check(t?.raw === "p/wirestock-my/2026-12-10/R02-20261210T033759Z" && t.prefix === "projects/wirestock-my/play/2026-12-10/R02-20261210T033759Z" && !t.piece,
    "a card take: its raw folder and its playable copy");
  check(deleteTargets("wirestock-my", { ...card, prefix: "raw:2026-12-10" }) === null, "never a whole day");
  check(deleteTargets("wirestock-my", { ...card, prefix: "raw:2026-12-10/R02-20261210T000000Z" }) === null, "the folder must be this take");
  check(deleteTargets("wirestock-my", { ...card, prefix: "raw:2026-12-10/R02-20261210T033759Z/left.mp4" }) === null, "never a single file path");
  check(deleteTargets("wirestock-my", { ...card, prefix: "raw:../R02-20261210T033759Z" }) === null, "no climbing out");
  check(deleteTargets("wirestock-my", { ...card, session: "R02-20261210T000000Z" }) === null, "entry and folder must agree");
  check(deleteTargets("wirestock-my", { ...card, source: undefined }) === null, "a card prefix without the card source is refused");
  const legacy = { clip_id: "R00-20261206T040315Z", session: "20261206_040315", source: "raw", prefix: "legacy:Washing Dishes/20261206_040315",
    raw_prefix: "Washing Dishes/20261206_040315" };
  const l = deleteTargets("wirestock-my", legacy);
  check(l?.raw === "Washing Dishes/20261206_040315" && l.prefix === null, "a legacy take: its raw folder only");
  check(deleteTargets("wirestock-my", { ...legacy, raw_prefix: "Washing Dishes/20261206_000000" }) === null, "legacy: prefix and raw folder must agree");
  check(deleteTargets("wirestock-my", { ...legacy, prefix: "legacy:_deleted/20261206_040315", raw_prefix: "_deleted/20261206_040315" }) === null, "legacy: never a system folder");
  check(deleteTargets("wirestock-my", { ...legacy, prefix: "legacy:Washing Dishes", raw_prefix: "Washing Dishes" }) === null, "legacy: never a whole task");
  check(stationFolders("wirestock-my", { clip_id: "TAI-R02-20261201T080947Z", prefix: "projects/wirestock-my/clips/TAI-R02-20261201T080947Z" }) === null,
    "a packaged clip is not a station take");
  const adm = viewIndex({ project: "wirestock-my", clips: [card, legacy] }, null, true, "wirestock-my");
  check(adm.clips[0].raw_prefix === "p/wirestock-my/2026-12-10/R02-20261210T033759Z" && adm.clips[1].raw_prefix === legacy.raw_prefix,
    "admins see a card take's raw folder (Delete is enabled on it)");
  check(!("raw_prefix" in viewIndex({ project: "wirestock-my", clips: [card] }, [card.clip_id], false).clips[0]), "clients never see it");
  check(legacyKey("legacy:Washing Dishes/20261206_040315/left.mp4") === "Washing Dishes/20261206_040315/left.mp4", "a legacy take's full video can be opened");
  check(legacyKey("legacy:Washing Dishes/20261206_040315/frames.csv") === null, "other legacy files stay closed");
  check(withoutDeleted(["Washing Dishes/20261206_040315", "Washing Dishes/20261206_050000"], ["_deleted/Washing Dishes/20261206_040315.json", "_deleted/p/wirestock-my/x.json"]).join() === "Washing Dishes/20261206_050000",
    "a deleted take a station uploads later stays out of the project");
}

// ---- what a delete may touch ----
{
  const clip = { clip_id: "TAI-R02-20261022T082606Z", session: "20261022_082558", raw_prefix: "Prepare a salad/20261022_082558",
    prefix: "projects/wirestock/clips/TAI-R02-20261022T082606Z" };
  const t = deleteTargets("wirestock", clip);
  check(t?.raw === "Prepare a salad/20261022_082558" && t.prefix === clip.prefix, "a clip's raw take and delivery folder");
  const sample = { session: "20261021_070334", raw_prefix: "Prepare a salad/20261021_070334", prefix: "projects/samples/20261021_070334" };
  check(deleteTargets("samples", sample)?.prefix === "projects/samples/20261021_070334", "a sample's folder");
  check(deleteTargets("wirestock", { ...clip, raw_prefix: undefined }) === null, "no raw prefix recorded, no delete");
  check(deleteTargets("wirestock", { ...clip, raw_prefix: "_registry/20261022_082558" }) === null, "never a system folder");
  check(deleteTargets("wirestock", { ...clip, raw_prefix: "Prepare a salad" }) === null, "never a whole task");
  check(deleteTargets("wirestock", { ...clip, raw_prefix: "Prepare a salad/20261022_000000" }) === null, "raw folder must be this session");
  check(deleteTargets("wirestock", { ...clip, raw_prefix: "a/b/20261022_082558" }) === null, "raw folder is task/session, nothing deeper");
  check(deleteTargets("wirestock", { ...clip, prefix: "projects/wirestock" }) === null, "never the project itself");

  const index = { project: "wirestock", clips: [
    { ...clip, checks: [{ id: "x", ok: false }], checks_passed: false, task_as_recorded: "old", sync: { p99: 1 } },
    { clip_id: "TAI-B", session: "20261022_090000", checks: [], checks_passed: true } ] };
  const client = viewIndex(index, ["TAI-R02-20261022T082606Z"], false);
  check(client.clips.length === 1 && client.clips[0].clip_id === clip.clip_id, "a client sees only the delivery");
  check(["checks", "checks_passed", "sync", "raw_prefix", "task_as_recorded"].every((k) => !(k in client.clips[0])),
    "a client sees no checks, sync figures or internal fields");
  check(viewIndex(index, null, false).clips.length === 2, "without a delivery list a client sees every entry");
  const adm = viewIndex(index, ["TAI-B"], true);
  check(adm.clips.length === 2 && adm.clips[1].in_delivery && !adm.clips[0].in_delivery && adm.clips[0].checks,
    "an admin sees everything, marked in or out of the delivery");
  check(deleteTargets("wirestock", { ...clip, prefix: "projects/wirestock/clips" }) === null, "never every clip at once");
  check(deleteTargets("wirestock", { ...clip, prefix: "projects/wirestock/clips/TAI-R02-20261022T000000Z" }) === null,
    "the project folder must be this clip's");
  check(deleteTargets("wirestock", { ...clip, prefix: "projects/wirestock/index.json" }) === null, "never the index");
  check(deleteTargets("wirestock", { ...clip, prefix: "projects/wirestock/clips/../../samples" }) === null, "no .. in the project folder");
  check(deleteTargets("wirestock", { ...clip, session: "x" }) === null, "session id is checked");
}

// ---- registry projects and documents ----
{
  const p = projectsFromRegistry([
    { id: "acme", name: "Acme", state: "active" },
    { id: "draft-one", name: "Draft", state: "draft" },
    { id: "Bad_Id", name: "Bad", state: "active" },
    { id: "old", name: "Old", state: "closed" },
  ]);
  check(Object.keys(p).join() === "acme,old", "registry projects: drafts and bad ids left out, closed kept");
  check(docName("Contract v2.pdf") === "Contract_v2.pdf", "spaces become underscores");
  check(docName("../x") === null && docName(".hidden") === null && docName("a/b") === null, "no paths, no dot files");
  check(docName("x".repeat(121)) === null, "name length capped");
}

// ---- station take cards ----
{
  const card = {
    v: 1, takeId: "R04-20261203T101500Z", project: "zz-test", projectVersion: 2, station: "4",
    task: { id: "t1", name: "Make tea" }, operator: { id: "op-7", code: "OP-007", name: "Ana" }, site: "Malaysia",
    startedAt: "2026-12-03T10:15:00Z", durationSec: 75.2, video: { resolution: "1920x1080", fps: 60, format: "stereo_mp4" },
    checks: [{ id: "clip_duration", status: "pass", value: 75.2, limit: "60-1200 s" }, { id: "dropped_frames_left", status: "fail", value: 1.2 },
      { id: "hand_speed", status: "warn", value: 1.4 }, { id: "narration_audio_present", status: "na" }],
    verdict: "fail", brightness: { mean: 120 }, hands: { inFramePct: 93 }, files: [], upload: "pending",
    rawPrefix: "p/zz-test/2026-12-03/R04-20261203T101500Z/", builtAt: "2026-12-03T10:16:20Z",
  };
  const e = cardEntry("zz-test", card, "etag1", "2026-12-03T10:16:21Z");
  check(e.clip_id === card.takeId && e.prefix === "raw:2026-12-03/R04-20261203T101500Z" && e.thumb.endsWith("/thumb.jpg") && e.preview === null,
    "a pending card: raw prefix, thumbnail, no preview yet");
  check(e.checks.map((c) => `${c.status}:${c.ok}`).join() === "pass:true,fail:false,warn:null,na:null", "check statuses map to ok true/false/null");
  check(e.checks_passed === false && e.upload === "pending" && e.qa.operator === "Ana" && e.source === "card", "verdict, upload, operator");
  const done = cardEntry("zz-test", { ...card, verdict: "ok", upload: "complete", files: [{ name: "left.mp4", size: 9 }, { name: "monitor_clip.webm", size: 3 }] }, "etag2");
  check(done.preview.endsWith("monitor_clip.webm") && done.files[0].label === "Left eye video" && done.checks_passed, "a complete card plays its preview");
  const waiting = cardEntry("zz-test", card, "etag1", "t", new Set(["take.json", "monitor_clip.webm"]));
  check(waiting.thumb === null && waiting.preview.endsWith("/monitor_clip.webm"), "no link to a thumbnail that has not arrived; the preview stands in");
  const arrived = cardMedia(waiting, new Set(["take.json", "monitor_clip.webm", "thumb.jpg"]));
  check(arrived.thumb.endsWith("/thumb.jpg") && cardMedia(arrived, new Set(["take.json", "monitor_clip.webm", "thumb.jpg"])) === null, "it appears once it is there");
  check(cardEntry("zz-test", { ...card, rawPrefix: "p/other/x/" }) === null, "a card from another project's folder is ignored");
  const gap = (ms, missing, capture) => ({ t: 70.1, ms, missing, capture, writer: missing - capture });
  const eyeI = { writtenFrames: 36789, expectedFrames: 37010, missingFrames: 221, missingPct: 0.597, missingCapture: 221, missingWriter: 0,
    gapCount: 8, maxGapMs: 1283.3, histogram: [{ label: "<=50", maxMs: 50, gaps: 2, frames: 2 }, { label: ">1000", maxMs: null, gaps: 2, frames: 140 }],
    topGaps: [gap(1283.3, 76, 76), gap(1083.3, 64, 64), gap(866.7, 51, 51), gap(416.7, 24, 24), gap(50, 2, 2), gap(33.3, 1, 1), gap(33.3, 1, 1)] };
  const withI = cardEntry("zz-test", { ...card, integrity: { v: 1, fps: 60, spanSec: 616.8, expectedFrames: 37010, missingFrames: 221, missingPct: 0.597,
    maxGapMs: 1283.3, eyes: { left: eyeI, right: eyeI } } }, "etag3");
  check(withI.integrity.maxGapMs === 1283.3 && withI.integrity.eyes.left.missingCapture === 221 && withI.integrity.eyes.right.topGaps.length === 5,
    "a card's video integrity reaches the entry, longest gaps trimmed to five");
  check(e.integrity === null && compactIntegrity({ eyes: null }) === null && withI.card_schema >= 2, "no integrity block: null; entries carry the card schema");
  const merged = mergeCards({ clips: [{ ...e, relabel: { task_name: "Pour tea" } }] }, [done]);
  check(merged.clips.length === 1 && merged.clips[0].upload === "complete" && merged.clips[0].task_name === "Pour tea", "a newer card replaces the old one, keeping a relabel");
  const packaged = mergeCards({ clips: [{ clip_id: card.takeId, source: "wirestock" }] }, [done]);
  check(packaged.clips[0].source === "wirestock", "a packaged clip is never replaced by its card");
  check(rawKey("zz-test", "raw:2026-12-03/R04-x/thumb.jpg") === "p/zz-test/2026-12-03/R04-x/thumb.jpg", "raw key inside the project");
  check(rawKey("zz-test", "raw:../other/x") === null && rawKey("zz-test", "raw:/etc") === null, "raw keys cannot climb out");
  const v = viewIndex({ clips: [e, { clip_id: "pub", source: "wirestock" }] }, null, false);
  check(v.clips.length === 1 && v.clips[0].clip_id === "pub", "without a delivery list a client never sees station takes");
  check(!("hands" in viewIndex({ clips: [done] }, [done.clip_id], false).clips[0]), "card internals hidden from clients");
}

// ---- performance ledger ----
{
  check(monthsBetween("2026-11-20", "2027-01-05").join() === "2026-11,2026-12,2027-01", "months across a year end");
  check(monthsBetween("2026-12-01", "2026-12-31").join() === "2026-12", "one month");
  const f = cardFact({ takeId: "R04-X", startedAt: "2026-12-03T10:00:00Z", station: 4, operator: { id: "op-7", name: "Ana" },
    checks: [{ id: "a", status: "fail" }, { id: "b", status: "warn" }, { id: "c", status: "pass" }], verdict: "fail", calibration: { ageH: 3 } }, "e1");
  check(f.station === "4" && f.failed.join() === "a" && f.warned.join() === "b" && f.calibrationAgeH === 3 && f.etag === "e1", "a card as a ledger fact");
  check(cardFact({ takeId: "x" }) === null, "no start, no fact");
}

// ---- routes ----
{
  check((await req("/projects")).status === 401, "projects need sign-in");
  const params = await (await req("/auth/params")).json();
  check(params.salt === salt && params.iterations === 1000, "auth params are public");
  const bad = await req("/auth", { method: "POST", body: JSON.stringify({ user: "buyer@client.example", proof: proofFor("wrong") }) });
  check(bad.status === 401, "wrong password refused");
  const unknown = await req("/auth", { method: "POST", body: JSON.stringify({ user: "who@x.example", proof: proofFor("correct horse") }) });
  check(unknown.status === 401, "unknown account refused the same way");
  const ok = await req("/auth", { method: "POST", body: JSON.stringify({ user: " Buyer@Client.example ", proof: proofFor("correct horse") }) });
  const body = await ok.json();
  check(ok.status === 200 && body.projects.join() === "wirestock,wirestock-my", "client signs in and is told its projects (Wirestock MY with Wirestock)");
  const list = await (await req("/projects", {}, body.token)).json();
  check(list.projects.map((p) => p.id).join() === "wirestock,wirestock-my", "lists only the client's projects");
  check((await req("/projects/samples", {}, body.token)).status === 403, "a client cannot open another project");
  const cfg = { ...env, AWS_ACCESS_KEY_ID: "AKIDEXAMPLE", AWS_SECRET_ACCESS_KEY: "secret", AWS_REGION: "us-west-2", PROJECTS_BUCKET: "bucket" };
  const fileReq = (q) => worker.fetch(new Request(`https://p.example/file?${q}`), cfg);
  const g = await mint({ kind: "grant", p: "wirestock", sub: "buyer@client.example", exp: now() + 60 }, CLIENT_TOKEN_SECRET);
  check((await fileReq(`p=wirestock&k=index.json&g=bogus`)).status === 403, "no grant, no file");
  check((await fileReq(`p=samples&k=index.json&g=${g}`)).status === 403, "a grant opens only its own project");
  check((await fileReq(`p=wirestock&k=..%2Fsamples%2Findex.json&g=${g}`)).status === 400, "a grant cannot climb out");
  const r = await fileReq(`p=wirestock&k=clips%2FC%2FC.mp4&g=${g}&dl=1`);
  const loc = r.headers.get("location") || "";
  check(r.status === 302 && loc.startsWith("https://bucket.s3.us-west-2.amazonaws.com/projects/wirestock/clips/C/C.mp4?")
    && loc.includes("response-content-disposition=attachment"), "a good grant redirects to a presigned download");
  const sameEnv = { ...env, CLIENT_TOKEN_SECRET: SESSION_SECRET };
  const refused = await worker.fetch(new Request("https://p.example/auth", { method: "POST",
    body: JSON.stringify({ user: "buyer@client.example", proof: proofFor("correct horse") }) }), sameEnv);
  check(refused.status === 500, "client sign-in refuses to run with SESSION_SECRET as its secret");

  const delReq = (token, e = cfg) => worker.fetch(new Request("https://p.example/projects/wirestock/delete", {
    method: "POST", body: JSON.stringify({ item: "X" }), headers: { authorization: `Bearer ${token}` } }), e);
  check((await delReq(body.token)).status === 403, "a client cannot delete");
  const adminTok = await mint({ sub: "boris", exp: now() + 60 }, SESSION_SECRET);
  check((await delReq(adminTok)).status === 500, "without the delete key the Worker refuses to delete");
  const h = await (await req("/health")).json();
  check(h.deletes === false, "health says deleting is off");
}

// ---- signer: AWS's published header-signed examples (GET with Range, PUT with a body) ----
{
  const base = { bucket: "examplebucket", region: "us-east-1", host: "examplebucket.s3.amazonaws.com",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", now: new Date("2013-05-24T00:00:00Z") };
  const get = await signS3({ ...base, key: "test.txt", body: "", headers: { range: "bytes=0-9" } });
  check(get.headers.Authorization.endsWith("Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"),
    "GET Object matches the AWS documentation vector");
  const put = await signS3({ ...base, method: "PUT", key: "test$file.text", body: "Welcome to Amazon S3.",
    headers: { date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-storage-class": "REDUCED_REDUNDANCY" } });
  check(put.headers.Authorization.endsWith("Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd"),
    "PUT Object matches the AWS documentation vector");
}

// ---- signer: AWS's published presigned-URL example ----
{
  const { url } = await signGet({
    bucket: "examplebucket", region: "us-east-1", host: "examplebucket.s3.amazonaws.com", key: "test.txt",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    presignSeconds: 86400, now: new Date("2013-05-24T00:00:00Z"),
  });
  check(url.endsWith("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"),
    "presigned URL matches the AWS documentation vector");
}

// ---- live, read-only ----
if (process.env.AWS_ACCESS_KEY_ID && process.env.PROJECTS_BUCKET) {
  const live = {
    ...env,
    AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
    AWS_REGION: process.env.AWS_REGION || "us-west-2",
    PROJECTS_BUCKET: process.env.PROJECTS_BUCKET,
  };
  const project = process.env.PROBE_PROJECT || "wirestock";
  const admin = await mint({ sub: "selftest", exp: now() + 60 }, SESSION_SECRET);
  const res = await worker.fetch(new Request(`https://p.example/projects/${project}`, { headers: { authorization: `Bearer ${admin}` } }), live);
  const doc = await res.json();
  const n = (doc.index?.clips || doc.index?.sessions || []).length;
  check(res.status === 200, `live read of projects/${project}/index.json (${res.status}${doc.error ? ": " + doc.error : ""}; ${n} entries)`);
  const first = (doc.index?.clips || doc.index?.sessions || [])[0];
  if (first?.thumb) {
    const r = await worker.fetch(new Request(`https://p.example/file?p=${project}&k=${encodeURIComponent(first.thumb)}&g=${doc.grant}`), live);
    const s3 = await fetch(r.headers.get("location"), { headers: { range: "bytes=0-15" } });
    check(s3.status === 200 || s3.status === 206, `live presigned thumbnail (${s3.status})`);
  }
} else {
  console.log("  skip  live checks (no AWS credentials / PROJECTS_BUCKET)");
}

// ---- live delete, on a throwaway take (LIVE_DELETE=1) ----
// Builds TEST/20200101_000000/ in RAW_BUCKET and projects/selftest/ in
// PROJECTS_BUCKET, deletes it through the route with the DELETE_* key (or the
// main key), checks both are gone, the tombstone is there and the index kept
// the other entry, then removes the tombstone and the test index.
if (process.env.LIVE_DELETE === "1" && process.env.RAW_BUCKET) {
  const region = process.env.AWS_REGION || "us-west-2";
  const setup = { region, accessKeyId: process.env.AWS_ACCESS_KEY_ID, secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY };
  const s3 = async (bucket, method, key, body, query = {}) => {
    const { url, headers } = await signS3({ ...setup, bucket, method, key, body, query });
    return fetch(url, { method, headers, body });
  };
  const RAW = process.env.RAW_BUCKET, PROC = process.env.PROJECTS_BUCKET;
  const take = "TEST/20200101_000000";
  const folder = "projects/selftest/clips/TAI-SELFTEST";
  for (const f of ["a.txt", "with space & amp.txt", "sub/b.txt"]) await s3(RAW, "PUT", `${take}/${f}`, "x");
  for (const f of ["x.mp4", "x.json"]) await s3(PROC, "PUT", `${folder}/${f}`, "x");
  const index = { schema: "egodash-project/1", project: "selftest", clips: [
    { clip_id: "TAI-SELFTEST", session: "20200101_000000", raw_prefix: take, prefix: folder },
    { clip_id: "TAI-KEEP", session: "20200101_000001", raw_prefix: "TEST/20200101_000001", prefix: "projects/selftest/clips/TAI-KEEP" }] };
  await s3(PROC, "PUT", "projects/selftest/index.json", JSON.stringify(index));

  const live = { ...env, PROJECTS: JSON.stringify({ selftest: "Selftest" }), RAW_BUCKET: RAW, PROJECTS_BUCKET: PROC, AWS_REGION: region,
    AWS_ACCESS_KEY_ID: setup.accessKeyId, AWS_SECRET_ACCESS_KEY: setup.secretAccessKey,
    DELETE_AWS_ACCESS_KEY_ID: process.env.DELETE_AWS_ACCESS_KEY_ID || setup.accessKeyId,
    DELETE_AWS_SECRET_ACCESS_KEY: process.env.DELETE_AWS_SECRET_ACCESS_KEY || setup.secretAccessKey };
  const admin = await mint({ sub: "selftest", exp: now() + 60 }, SESSION_SECRET);
  const res = await worker.fetch(new Request("https://p.example/projects/selftest/delete", {
    method: "POST", body: JSON.stringify({ item: "TAI-SELFTEST" }), headers: { authorization: `Bearer ${admin}` } }), live);
  const out = await res.json();
  check(res.status === 200 && out.raw_objects === 3 && out.project_objects === 2,
    `live delete answered (${res.status} ${JSON.stringify(out)})`);
  const left = async (bucket, prefix) => ((await (await s3(bucket, "GET", "", undefined, { "list-type": "2", prefix })).text()).match(/<Key>/g) || []).length;
  check((await left(RAW, `${take}/`)) === 0, "the raw take is gone");
  check((await left(PROC, `${folder}/`)) === 0, "the delivery folder is gone");
  const tomb = await s3(RAW, "GET", `_deleted/${take}.json`);
  const tj = tomb.ok ? await tomb.json() : {};
  check(tj.session === "20200101_000000" && tj.by === "selftest" && tj.raw_objects === 3, "the tombstone records who and what");
  const idx = await (await s3(PROC, "GET", "projects/selftest/index.json")).json();
  check(idx.clips.length === 1 && idx.clips[0].clip_id === "TAI-KEEP", "the index lost only that entry");
  await s3(RAW, "DELETE", `_deleted/${take}.json`);
  await s3(PROC, "DELETE", "projects/selftest/index.json");
}

// ---- relabel ----
{
  const e = { clip_id: "TAI-A", session: "s", task_name: "Cleaning weeds with a shovel", task_category: "repairs_diy", environment: "outdoors" };
  const salad = { name: "Prepare a salad", category: "home_daily", activity: "food_preparation", environment: "home_kitchen" };
  const once = relabelEntry(e, salad, "boris", "t1");
  check(once.task_name === "Prepare a salad" && once.task_category === "home_daily" && once.environment === "home_kitchen"
    && once.task_activity === "food_preparation", "a relabel switches the task and its taxonomy fields");
  check(once.relabel.from === "Cleaning weeds with a shovel" && once.relabel.by === "boris", "the relabel note says from what and by whom");
  const twice = relabelEntry(once, { name: "Make bed", category: "home_daily" }, "jay", "t2");
  check(twice.relabel.from === "Cleaning weeds with a shovel" && twice.environment === null,
    "a second relabel keeps the original label and clears what the new task does not set");
  const client = viewIndex({ clips: [once] }, null, false);
  check(!("relabel" in client.clips[0]) && client.clips[0].task_name === "Prepare a salad", "a client sees the new task, not the note");
}

// ---- site relabel ----
{
  const e = {
    clip_id: "R02-20261205T010000Z", task_name: "Wash dishes", qa: { site: "Beijing", operator: "Ana" }, source: "card", verdict: "fail", checks_passed: false,
    checks: [{ id: "duration", ok: true, status: "pass" }, { id: "site_location", ok: false, status: "fail", value: "Beijing", limit: "Malaysia" }],
  };
  const my = siteRelabelEntry(e, "Malaysia", ["Malaysia"], "boris", "t1");
  check(my.qa.site === "Malaysia" && my.qa.operator === "Ana" && my.site_relabel.from === "Beijing" && my.site_relabel.by === "boris", "a site relabel changes the site and notes from what, by whom");
  check(my.checks[1].status === "pass" && my.checks[1].ok === true && my.checks[1].value === "Malaysia" && my.verdict === "ok" && my.checks_passed, "the site check passes and a take failed only on its site is accepted");
  const other = siteRelabelEntry({ ...e, checks: [{ id: "duration", ok: false, status: "fail" }, e.checks[1]] }, "Malaysia", ["Malaysia"], "boris", "t1");
  check(other.verdict === "fail" && !other.checks_passed, "a take with another failure stays failed");
  const back = siteRelabelEntry(my, "Beijing", ["Malaysia"], "jay", "t2");
  check(back.site_relabel.from === "Beijing" && back.checks[1].status === "fail" && back.verdict === "fail", "relabelling again keeps the original and can fail the check");
  const legacy = siteRelabelEntry({ clip_id: "x", qa: { site: "Beijing" } }, "Malaysia", [], "boris", "t1");
  check(legacy.qa.site === "Malaysia" && !("checks" in legacy), "an entry without checks just gets the site");
  const fresh = cardEntry("zz", { takeId: "R02-20261205T010000Z", rawPrefix: "p/zz/2026-12-05/R02-20261205T010000Z/", site: "Beijing", verdict: "fail",
    checks: [{ id: "site_location", status: "fail", value: "Beijing", limit: "Malaysia" }], operator: { name: "Ana" } }, "etag9");
  const kept = mergeCards({ clips: [{ ...my, card_etag: "old" }] }, [fresh]);
  check(kept.clips[0].qa.site === "Malaysia" && kept.clips[0].checks[0].status === "pass" && kept.clips[0].site_relabel.from === "Beijing" && kept.clips[0].card_etag === "etag9",
    "a newer card keeps the site correction");
  const pub = viewIndex({ clips: [{ clip_id: "pub", source: "wirestock", qa: { site: "Malaysia" }, site_relabel: { site: "Malaysia", from: "Beijing" } }] }, null, false);
  check(pub.clips.length === 1 && !("site_relabel" in pub.clips[0]) && !("qa" in pub.clips[0]), "a client never sees the site correction note");
  check(COLLECTION_SITES.includes("Malaysia") && COLLECTION_SITES.length === 5, "the collection sites");
}

{
  // Uploads in the stations' current layout (<Task>/<session>/), found by listing.
  check(legacyTaskFolder("Washing Dishes/") && legacyTaskFolder("Wiping down a car's interior/"), "task folders, spaces and apostrophes too");
  check(!legacyTaskFolder("_registry/") && !legacyTaskFolder("p/") && !legacyTaskFolder("TEST/") && !legacyTaskFolder("a/b/"),
    "never system folders, p/, TEST or nested paths");
  check(legacyKey("legacy:Washing Dishes/20261205_034804/monitor_clip.webm") === "Washing Dishes/20261205_034804/monitor_clip.webm",
    "a take's preview clip is a legacy key");
  check(legacyKey("legacy:Washing Dishes/20261205_034804/left.mp4") === "Washing Dishes/20261205_034804/left.mp4", "and its full video (team grants only)");
  check(legacyKey("legacy:Washing Dishes/20261205_034804/imu.csv") === null, "but not its other files");
  check(legacyKey("legacy:_registry/20261205_034804/metadata.json") === null && legacyKey("legacy:../x/20261205_034804/thumb.jpg") === null
    && legacyKey("legacy:Washing Dishes/notasession/thumb.jpg") === null, "nor system folders, climbing or non-sessions");

  const tasks = ["A/", "B/", "C/", "D/", "Washing Dishes/"];
  const nowMs = Date.parse("2026-12-05T06:00:00Z");
  const clips = [{ raw_prefix: "Washing Dishes/20261203_093220", start_time_utc: "2026-12-03T09:32:20Z" },
    { raw_prefix: "A/20261001_100000", start_time_utc: "2026-10-01T10:00:00Z" }];
  const p1 = legacyPlan(tasks, clips, 0, 3, nowMs);
  const p2 = legacyPlan(tasks, clips, p1.cursor, 3, nowMs);
  check(p1.list[0] === "Washing Dishes/" && p2.list[0] === "Washing Dishes/", "a folder with a recent take is listed every scan");
  check(p1.list.slice(1).join() === "A/,B/" && p2.list.slice(1).join() === "C/,D/", "the rest take turns");

  const objs = (names) => names.map((n) => ({ key: `Washing Dishes/20261205_034804/${n}`, size: 10 }));
  const meta = { duration_seconds: 542.19, capture_format: "stereo_mp4", quality_status: "OK", max_frame_gap_ms: 49.7,
    recording_settings: { resolution: "1920x1080" }, fps: { nominal: 60 },
    stereo: { left_written: 32529, left_dropped: 0, right_written: 32529, right_dropped: 0 },
    recording_details: { station: "4", operator_id: "op-1952683a", operator_code: "DEV-01", site: "Beijing" } };
  const rules = { durationSec: { min: 60, max: 1200 }, resolution: "HD1080", fps: [60], maxDropPct: 0.5, maxGapMs: 500, narration: "post" };
  const done = legacyEntry("wirestock-my", "Washing Dishes/20261205_034804",
    objs(["left.mp4", "right.mp4", "metadata.json", "monitor_clip.webm"]), meta, rules, "t");
  const byId = Object.fromEntries(done.checks.map((c) => [c.id, c]));
  check(done.clip_id === "R04-20261205T034804Z" && done.station === "4" && done.start_time_utc === "2026-12-05T03:48:04Z"
    && done.upload === "complete" && done.source === "raw", "a finished take becomes an entry with its station and start");
  check(["upload_complete", "clip_duration", "resolution", "frame_rate", "dropped_frames_left", "longest_gap_left", "recorder_report"]
    .every((id) => byId[id].ok === true) && byId.exposure_brightness.ok === null && done.checks_passed === true,
    "metadata checks pass; brightness waits for the QA script");
  check(done.preview === "legacy:Washing Dishes/20261205_034804/monitor_clip.webm" && done.thumb === null, "preview from the raw folder");
  const up = legacyEntry("wirestock-my", "Washing Dishes/20261205_034804", objs(["metadata.json", "left.mp4"]), meta, rules, "t");
  check(up.upload === "pending" && up.checks.find((c) => c.id === "upload_complete").ok === null, "a half-uploaded take is uploading, not failed");
  const bare = legacyEntry("wirestock-my", "Washing Dishes/20261205_034804", objs(["left.mp4"]), null, rules, "t");
  check(bare && bare.checks_passed === null && bare.task_name === "Washing Dishes", "no metadata yet: shown, nothing judged");
  const bad = legacyEntry("wirestock-my", "Washing Dishes/20261205_034804", objs(["left.mp4", "right.mp4", "metadata.json"]),
    { ...meta, quality_status: "DEGRADED – 166 frames lost", duration_seconds: 20 }, rules, "t");
  check(bad.checks_passed === false && bad.checks.find((c) => c.id === "recorder_report").ok === false, "a degraded short take fails");

  // Before the videos are up: the card or the preview's facts give the length.
  check(metaSource(objs(["take.json", "monitor_clip.json"])).join() === "take.json,true" && metaSource(objs(["monitor_clip.json"])).join() === "monitor_clip.json,true"
    && metaSource(objs(["metadata.json", "take.json"])).join() === "metadata.json,false" && metaSource(objs(["left.mp4"]))[0] === null, "the best description that has arrived");
  const early = legacyEntry("wirestock-my", "Washing Dishes/20261205_034804", objs(["take.json", "monitor_clip.webm"]),
    earlyMeta("take.json", { durationSec: 609.283, station: "2", site: "Malaysia", operator: { id: "op-1", name: "Ana" }, video: { resolution: "1920x1080", fps: 60, format: "stereo_mp4" } }), rules, "t", true);
  check(early.duration_s === 609.283 && early.clip_id === "R02-20261205T034804Z" && early.station === "2" && early.upload === "pending"
    && early.checks_passed === null && early.verdict === null && early.checks.length === 1, "an uploading take counts its length, and is not judged yet");
  check(earlyMeta("monitor_clip.json", { sourceFrames: 36557, sourceFps: 60, durationSec: 15 }).duration_seconds === 609.28, "the preview's source length, not its own 15 s");
  check(earlyMeta("monitor_clip.json", {}) === null && earlyMeta("take.json", null) === null, "no facts, no guess");
  check(legacyChanged(bare, { ...bare, duration_s: 609 }) && !legacyChanged(bare, { ...bare }), "a length that arrives is a change");
  check([0, 7, 14].flatMap((c) => takeTurns([...Array(20).keys()], c, 7).items).length === 21 && new Set([0, 7, 14].flatMap((c) => takeTurns([...Array(20).keys()], c, 7).items)).size === 20,
    "every waiting take gets its turn");
  const reps = ["_monitor/2026-12-22/054332_2_20261222_053318.json", "_monitor/2026-12-22/052426_2_20261222_051811.json", "_monitor/2026-12-22/052500_3_20261222_051811.json", "_monitor/2026-12-22/x.json"];
  const unseen = unseenReports(reps, [{ source: "card", session: "R02-20261222T051819Z", station: "2", start_time_utc: "2026-12-22T05:18:19Z" }]);
  check(unseen.join() === [reps[0], reps[2]].join() && unseenReports(reps, [{ session: "20261222_053318" }]).length === 2,
    "reports of takes the index lacks: a project take is matched by station and time");
  const rm = earlyMeta("report", { station: "3", site: "Malaysia", quality: { durationSec: 606.71, fpsNominal: 60 } });
  check(rm.duration_seconds === 606.71 && rm.recording_details.station === "3", "a report gives the length and the station");
  const many = [..."ABCDEFGHIJKL"].map((x) => `${x}/`);
  const hotAll = many.slice(0, 10).map((t) => ({ raw_prefix: `${t}20261204_010101`, start_time_utc: "2026-12-04T01:01:01Z" }));
  const reached = new Set([...Array(12).keys()].flatMap((c) => legacyPlan(many, hotAll, c, 8, nowMs).list));
  check(reached.size === 12 && legacyPlan(many, hotAll, 3, 8, nowMs).list.length === 8, "no folder is out of reach when more than 8 are recent");

  const feed = { clip_id: "TAI-R04-x", raw_prefix: "Washing Dishes/20261205_034804", start_time_utc: "2026-12-05T03:48:05Z", checks: [] };
  const kept = mergeLegacy({ clips: [feed] }, [done]);
  check(kept.clips.length === 1 && kept.clips[0].clip_id === "TAI-R04-x", "an entry from project_feed.py is never replaced");
  const grown = mergeLegacy(mergeLegacy({ clips: [] }, [up]), [done]);
  check(grown.clips.length === 1 && grown.clips[0].upload === "complete", "an uploading entry is refreshed when it finishes");
  const seen = viewIndex({ clips: [done, { clip_id: "P", source: undefined }] }, null, false);
  check(seen.clips.length === 1 && seen.clips[0].clip_id === "P", "a client never sees a raw-bucket entry without a delivery list");

  const cfg = { ...env, AWS_ACCESS_KEY_ID: "AKIDEXAMPLE", AWS_SECRET_ACCESS_KEY: "secret", AWS_REGION: "us-west-2",
    PROJECTS_BUCKET: "bucket", RAW_BUCKET: "raw" };
  const k = encodeURIComponent("legacy:Washing Dishes/20261205_034804/monitor_clip.webm");
  const team = await mint({ kind: "grant", p: "wirestock-my", sub: "jay", exp: now() + 60, adm: true }, CLIENT_TOKEN_SECRET);
  const cli = await mint({ kind: "grant", p: "wirestock-my", sub: "buyer@client.example", exp: now() + 60 }, CLIENT_TOKEN_SECRET);
  const tr = await worker.fetch(new Request(`https://p.example/file?p=wirestock-my&k=${k}&g=${team}`), cfg);
  check(tr.status === 302 && (tr.headers.get("location") || "").startsWith("https://raw.s3.us-west-2.amazonaws.com/Washing%20Dishes/20261205_034804/monitor_clip.webm?"),
    "a team grant opens a take's preview in the raw bucket");
  const cr = await worker.fetch(new Request(`https://p.example/file?p=wirestock-my&k=${k}&g=${cli}`), cfg);
  check(cr.status === 403, "a client grant cannot open raw-bucket files");
}

// ---- playable copies of station takes' left-eye video ----
{
  check(playKey("wirestock-my", "raw:2026-12-08/R02-20261208T083057Z/left.mp4") === "projects/wirestock-my/play/2026-12-08/R02-20261208T083057Z/left.mp4",
    "a station take's left.mp4 has a playable-copy key");
  check(playKey("wirestock-my", "raw:2026-12-08/R02-20261208T083057Z/right.mp4") === null
    && playKey("wirestock-my", "raw:2026-12-08/../x/left.mp4") === null && playKey("Bad Id", "raw:2026-12-08/R02-x1/left.mp4") === null,
    "only the left eye, inside the project, gets one");
  const nowMs = Date.parse("2026-12-08T12:00:00Z");
  const dates = ["2026-10-01", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06", "2026-12-08", "junk"];
  const r1 = playDays(dates, "", nowMs);
  check(r1.days.join() === "2026-12-08,2026-12-06,2026-12-05,2026-12-04" && r1.cursor === "2026-12-04", "today, yesterday's folder, then the next older days");
  const r2 = playDays(dates, r1.cursor, nowMs);
  check(r2.days.join() === "2026-12-08,2026-12-06,2026-12-03,2026-12-02", "the next run carries on further back");
  const r3 = playDays(dates, r2.cursor, nowMs);
  check(r3.days.join() === "2026-12-08,2026-12-06,2026-12-01,2026-12-05" && !r3.days.includes("2026-10-01"),
    "and wraps round, never past the 28-day window");
  const objs = [
    { key: "p/wirestock-my/2026-12-08/R02-20261208T083057Z/left.mp4", size: 5, storageClass: "STANDARD" },
    { key: "p/wirestock-my/2026-12-08/R02-20261208T083057Z/right.mp4", size: 5, storageClass: "STANDARD" },
    { key: "p/wirestock-my/2026-12-08/R02-20261208T082714Z/left.mp4", size: 4, storageClass: "STANDARD" },
    { key: "p/wirestock-my/2026-12-08/R02-20261208T090402Z/take.json", size: 1, storageClass: "STANDARD" },
    { key: "p/wirestock-my/2026-12-08/R02-20261208T070000Z/left.mp4", size: 3, storageClass: "DEEP_ARCHIVE" },
  ];
  const todo = playTodo("wirestock-my", objs, { "2026-12-08/R02-20261208T082714Z": { bytes: 4 } });
  check(todo.length === 1 && todo[0].rel === "2026-12-08/R02-20261208T083057Z/left.mp4", "copies only uploaded left videos not copied yet, never from archive");
  const pruned = prunePlayState({ copied: { "2026-10-01/a": {}, "2026-12-01/b": {} }, failed: { "2026-10-02/c": {} } }, nowMs);
  check(Object.keys(pruned.copied).join() === "2026-12-01/b" && !Object.keys(pruned.failed).length, "state forgets takes past the window");

  // /file: the copy when it exists, else the raw file labelled as video.
  const cfg = { ...env, AWS_ACCESS_KEY_ID: "AKIDEXAMPLE", AWS_SECRET_ACCESS_KEY: "secret", AWS_REGION: "us-west-2",
    PROJECTS_BUCKET: "bucket", RAW_BUCKET: "raw" };
  const grant = await mint({ kind: "grant", p: "wirestock-my", sub: "buyer@client.example", exp: now() + 60 }, CLIENT_TOKEN_SECRET);
  const k = encodeURIComponent("raw:2026-12-08/R02-20261208T083057Z/left.mp4");
  const realFetch = globalThis.fetch;
  const heads = [];
  try {
    globalThis.fetch = async (u, init) => { heads.push([init?.method, String(u)]); return new Response(null, { status: copyExists ? 200 : 404 }); };
    var copyExists = true;
    const a1 = await worker.fetch(new Request(`https://p.example/file?p=wirestock-my&k=${k}&g=${grant}`), cfg);
    const l1 = a1.headers.get("location") || "";
    check(a1.status === 302 && l1.startsWith("https://bucket.s3.us-west-2.amazonaws.com/projects/wirestock-my/play/2026-12-08/R02-20261208T083057Z/left.mp4?")
      && heads[0]?.[0] === "HEAD", "a take with a playable copy plays the copy");
    copyExists = false;
    const a2 = await worker.fetch(new Request(`https://p.example/file?p=wirestock-my&k=${k}&g=${grant}`), cfg);
    const l2 = a2.headers.get("location") || "";
    check(a2.status === 302 && l2.startsWith("https://raw.s3.us-west-2.amazonaws.com/p/wirestock-my/2026-12-08/R02-20261208T083057Z/left.mp4?")
      && l2.includes("response-content-type=video%2Fmp4"), "without one it plays the raw file, labelled video/mp4");
    const a3 = await worker.fetch(new Request(`https://p.example/file?p=wirestock-my&k=${encodeURIComponent("raw:2026-12-08/R02-20261208T083057Z/thumb.jpg")}&g=${grant}`), cfg);
    check(a3.status === 302 && heads.length === 2 && !(a3.headers.get("location") || "").includes("response-content-type"), "other files go straight to the raw bucket");
  } finally {
    globalThis.fetch = realFetch;
  }
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall project checks passed");
process.exit(failed ? 1 : 0);
