// node infra/monitoring/selftest.mjs
//
// Offline checks of the window maths, the station spread, token verification
// and the SigV4 signer against a known AWS test vector. With AWS credentials
// and MONITOR_BUCKET in the environment it also makes two real, read-only
// requests: a listing of _monitor/ and a presigned GET.
import crypto from "node:crypto";
import worker, { audioKeyFor, guardrailListings, isClipKey, isGuardrailFramesKey, pickSpread, signGet, verifyToken, windowListings } from "./worker.js";

let failed = 0;
const check = (ok, name) => {
  console.log(`${ok ? "  PASS" : "  FAIL"}  ${name}`);
  if (!ok) failed++;
};

// ---- window ----
{
  const now = new Date("2026-10-13T10:20:00Z");
  const l = windowListings(new Date(now - 15 * 60e3), now);
  check(l.length === 1 && l[0].prefix === "_monitor/2026-10-13/", "15 min inside one UTC day lists one prefix");
  check(l[0].startAfter === "_monitor/2026-10-13/100459", "starts just before the window's first second");
  const mid = new Date("2026-10-14T00:05:00Z");
  const l2 = windowListings(new Date(mid - 15 * 60e3), mid);
  check(l2.length === 2 && l2[1].prefix === "_monitor/2026-10-14/" && !l2[1].startAfter, "window across midnight lists both days");
  // A key recorded at exactly the window start must sort after startAfter.
  check("_monitor/2026-10-13/100500_3_s.json" > l[0].startAfter, "a take at the window start is included");
}

// ---- guardrail stops ----
{
  const now = new Date("2026-12-10T09:00:00Z");
  const l = guardrailListings(7, now);
  check(l.length === 7 && l[0] === "_monitor/guardrail/2026-12-10/" && l[6] === "_monitor/guardrail/2026-12-04/", "last 7 UTC days, newest first");
  check(guardrailListings(99, now).length === 7 && guardrailListings(0, now).length === 7, "at most a week (the _monitor/ expiry)");
  check(!windowListings(new Date(now - 15 * 60e3), now).some((x) => x.prefix.startsWith("_monitor/guardrail/")), "the clip grid never lists guardrail files");
  check(isGuardrailFramesKey("_monitor/guardrail/2026-12-10/R02-20261210T074400Z.frames.json"), "a frames key is accepted");
  check(!isGuardrailFramesKey("_monitor/guardrail/2026-12-10/R02-20261210T074400Z.json"), "a summary is not a frames file");
  check(!isGuardrailFramesKey("_registry/access.json") && !isGuardrailFramesKey("_monitor/guardrail/2026-12-10/../x.frames.json"), "nothing else, no traversal");
}

// ---- spread ----
{
  const keys = [
    "_monitor/d/100001_3_a.json", "_monitor/d/100002_3_b.json", "_monitor/d/100003_3_c.json",
    "_monitor/d/100004_3_d.json", "_monitor/d/095000_1_e.json", "_monitor/d/090000_2_f.json",
  ];
  const got = pickSpread(keys, 3);
  const stations = got.map((k) => k.split("/").pop().split("_")[1]).sort().join("");
  check(stations === "123", "one busy station does not crowd out the others");
  check(got.includes("_monitor/d/100004_3_d.json"), "each station contributes its newest take first");
  check(pickSpread(keys, 50).length === keys.length, "everything shown when it fits");
}

// ---- token ----
{
  const secret = "s3cret";
  const mint = (claims) => {
    const payload = Buffer.from(JSON.stringify(claims)).toString("base64url");
    const sig = crypto.createHmac("sha256", secret).update(payload).digest("base64url");
    return `${payload}.${sig}`;
  };
  const t = mint({ sub: "boris", exp: Math.floor(Date.now() / 1000) + 60 });
  check((await verifyToken(t, secret)) === "boris", "accepts a registry session token");
  check((await verifyToken(t, "other")) === null, "rejects a token signed with another secret");
  check((await verifyToken(mint({ sub: "boris", exp: 1 }), secret)) === null, "rejects an expired token");
  check((await verifyToken(t.replace(/.$/, (c) => (c === "A" ? "B" : "A")), secret)) === null, "rejects a tampered signature");
}

// ---- audio snippet ----
{
  const clipKey = "Wash/20261022_012021/monitor_clip.webm";
  check(audioKeyFor({ clipKey, audioKey: "Wash/20261022_012021/monitor_audio.wav" }) === "Wash/20261022_012021/monitor_audio.wav",
    "signs the snippet beside the entry's clip");
  check(audioKeyFor({ clipKey, audioKey: null }) === null, "no snippet, no audio URL");
  check(audioKeyFor({ clipKey, audioKey: "Other/20261022_000000/monitor_audio.wav" }) === null, "never another take's audio");
  check(audioKeyFor({ clipKey, audioKey: "Wash/20261022_012021/audio.flac" }) === null, "never the take's full audio");
  check(audioKeyFor({ clipKey: "x/recording.svo2", audioKey: "x/recording.svo2" }) === null, "never anything but a snippet");
}

// ---- router ----
{
  const res = await worker.fetch(new Request("https://m.example/clips"), { SESSION_SECRET: "x" });
  check(res.status === 401, "clips require sign-in");
  const h = await (await worker.fetch(new Request("https://m.example/health"), {})).json();
  check(h.ok === false, "health reports an unconfigured Worker");
}

// ---- clip bytes (feedback frame picker) ----
{
  check(isClipKey("p/zz-test/2026-12-03/R04-20261203T101500Z/monitor_clip.webm"), "a project take's clip is a clip key");
  check(isClipKey("Wash/20261022_012021/monitor_clip.webm"), "a legacy take's clip is a clip key");
  for (const bad of ["Wash/20261022_012021/recording.svo2", "../monitor_clip.webm", "/a/monitor_clip.webm",
    "a//monitor_clip.webm", "a/./monitor_clip.webm", "a/monitor_clip.webm.json", "", null]) {
    check(!isClipKey(bad), `not a clip key: ${JSON.stringify(bad)}`);
  }
  const secret = "s3cret";
  const payload = Buffer.from(JSON.stringify({ sub: "boris", role: "lead", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url");
  const tok = `${payload}.${crypto.createHmac("sha256", secret).update(payload).digest("base64url")}`;
  const env = { SESSION_SECRET: secret, AWS_ACCESS_KEY_ID: "AK", AWS_SECRET_ACCESS_KEY: "SK", AWS_REGION: "us-west-2", MONITOR_BUCKET: "b" };
  const r1 = await worker.fetch(new Request("https://m.example/clipbytes?key=a/monitor_clip.webm"), env);
  check(r1.status === 401, "clip bytes require sign-in");
  const r2 = await worker.fetch(new Request("https://m.example/clipbytes?key=a/recording.svo2", { headers: { authorization: `Bearer ${tok}` } }), env);
  check(r2.status === 400, "clip bytes refuse anything but a clip");
  const realFetch = globalThis.fetch;
  let asked = null;
  globalThis.fetch = async (u) => {
    asked = String(u);
    return new Response(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), { status: 200, headers: { "content-length": "4" } });
  };
  try {
    const r3 = await worker.fetch(new Request("https://m.example/clipbytes?key=p/x/2026-12-03/R04-1/monitor_clip.webm", { headers: { authorization: `Bearer ${tok}` } }), env);
    const bytes = new Uint8Array(await r3.arrayBuffer());
    check(r3.status === 200 && r3.headers.get("content-type") === "video/webm" && bytes.length === 4, "clip bytes stream through");
    check(r3.headers.get("access-control-allow-origin") === "*", "clip bytes carry CORS");
    check(asked === "https://b.s3.us-west-2.amazonaws.com/p/x/2026-12-03/R04-1/monitor_clip.webm", "reads exactly that clip");
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ---- guardrail routes ----
{
  const secret = "s3cret";
  const payload = Buffer.from(JSON.stringify({ sub: "boris", role: "lead", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url");
  const tok = `${payload}.${crypto.createHmac("sha256", secret).update(payload).digest("base64url")}`;
  const env = { SESSION_SECRET: secret, AWS_ACCESS_KEY_ID: "AK", AWS_SECRET_ACCESS_KEY: "SK", AWS_REGION: "us-west-2", MONITOR_BUCKET: "b" };
  const auth = { headers: { authorization: `Bearer ${tok}` } };
  check((await worker.fetch(new Request("https://m.example/guardrail"), env)).status === 401, "guardrail stops require sign-in");
  check((await worker.fetch(new Request("https://m.example/guardrail/frames?key=_registry/access.json", auth), env)).status === 400,
    "guardrail frames refuse anything but a frames file");
  const today = new Date().toISOString().slice(0, 10);
  const realFetch = globalThis.fetch;
  const asked = [];
  globalThis.fetch = async (u) => {
    const url = String(u);
    asked.push(url);
    if (url.includes("list-type=2")) {
      const body = url.includes(encodeURIComponent(`_monitor/guardrail/${today}/`))
        ? `<ListBucketResult><Contents><Key>_monitor/guardrail/${today}/R02-A.json</Key><Size>900</Size></Contents>` +
          `<Contents><Key>_monitor/guardrail/${today}/R02-A.frames.json</Key><Size>9000</Size></Contents>` +
          `<IsTruncated>false</IsTruncated></ListBucketResult>`
        : "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>";
      return new Response(body, { status: 200 });
    }
    if (url.endsWith("R02-A.json")) {
      return new Response(JSON.stringify({ v: 1, at: 1, takeId: "R02-A", reason: "A hand left the frame (right edge, 79% out)",
        framesKey: `_monitor/guardrail/${today}/R02-A.frames.json` }), { status: 200 });
    }
    if (url.endsWith("R02-A.frames.json")) return new Response(JSON.stringify({ v: 1, frames: { trigger: "AAAA" } }), { status: 200 });
    return new Response("", { status: 404 });
  };
  try {
    const r = await worker.fetch(new Request("https://m.example/guardrail?days=2", auth), env);
    const doc = await r.json();
    check(r.status === 200 && doc.stops.length === 1 && doc.stops[0].takeId === "R02-A", "lists the stops (summaries only)");
    check(doc.stops[0].framesKey.endsWith("R02-A.frames.json") && !asked.some((u) => u.endsWith("R02-A.frames.json")),
      "the list does not read the frames");
    const f = await worker.fetch(new Request(`https://m.example/guardrail/frames?key=_monitor/guardrail/${today}/R02-A.frames.json`, auth), env);
    check(f.status === 200 && (await f.json()).frames.trigger === "AAAA" && f.headers.get("access-control-allow-origin") === "*",
      "serves one stop's frames, with CORS");
  } finally {
    globalThis.fetch = realFetch;
  }
}

// ---- signer: AWS's published presigned-URL example ----
// https://docs.aws.amazon.com/AmazonS3/latest/API/sigv4-query-string-auth.html
{
  const { url } = await signGet({
    bucket: "examplebucket",
    region: "us-east-1",
    host: "examplebucket.s3.amazonaws.com",
    key: "test.txt",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
    presignSeconds: 86400,
    now: new Date("2013-05-24T00:00:00Z"),
  });
  check(
    url.endsWith("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"),
    "presigned URL matches the AWS documentation vector",
  );
}

// ---- live, read-only ----
if (process.env.AWS_ACCESS_KEY_ID && process.env.MONITOR_BUCKET) {
  const env = {
    AWS_ACCESS_KEY_ID: process.env.AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY: process.env.AWS_SECRET_ACCESS_KEY,
    AWS_REGION: process.env.AWS_REGION || "us-west-2",
    MONITOR_BUCKET: process.env.MONITOR_BUCKET,
    SESSION_SECRET: "live-test",
  };
  const payload = Buffer.from(JSON.stringify({ sub: "selftest", exp: Math.floor(Date.now() / 1000) + 60 })).toString("base64url");
  const token = `${payload}.${crypto.createHmac("sha256", "live-test").update(payload).digest("base64url")}`;
  const res = await worker.fetch(
    new Request("https://m.example/clips?minutes=1440&limit=5", { headers: { authorization: `Bearer ${token}` } }),
    env,
  );
  const doc = await res.json();
  check(res.status === 200, `live listing of _monitor/ (${res.status}${doc.error ? ": " + doc.error : ""}; ${doc.totalInWindow ?? "?"} in the last day)`);
  if (process.env.PRESIGN_PROBE_KEY) {
    const { url } = await signGet({
      bucket: env.MONITOR_BUCKET, region: env.AWS_REGION, key: process.env.PRESIGN_PROBE_KEY,
      accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, presignSeconds: 60,
    });
    const r = await fetch(url, { method: "GET", headers: { range: "bytes=0-15" } });
    check(r.status === 200 || r.status === 206, `live presigned GET (${r.status})`);
  }
} else {
  console.log("  skip  live checks (no AWS credentials / MONITOR_BUCKET)");
}

console.log(failed ? `\n${failed} check(s) failed` : "\nall monitoring checks passed");
process.exit(failed ? 1 : 0);
