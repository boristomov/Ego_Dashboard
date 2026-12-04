#!/usr/bin/env python3
"""Build the per-take ledger that the Performance pages read.

    python scripts/take_ledger.py --keys ~/Documents/Secrets/EgoDash_accessKeys.csv [--dry-run]

One compact record per take, grouped by month, at
s3://egodata-processed-prod-.../projects/_ops/takes/<YYYY-MM>.json:

    {"v": 1, "month": "2026-12", "updatedAt": ..., "takes": {<id>: fact}}

Sources:
  * take.json cards (stations since the projects upgrade): src "card", id = takeId.
  * metadata.json of takes recorded before cards existed: src "meta",
    id = "<task>/<session>" (the raw prefix).
The ego-projects Worker keeps the ledger current from new cards (GET /stats);
this script is the backfill, and is safe to re-run (it merges, newest wins).
"""
from __future__ import annotations

import argparse
import csv
import datetime as dt
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import boto3

RAW = "egodata-raw-prod-854929212137-us-west-2-an"
PROCESSED = "egodata-processed-prod-854929212137-us-west-2-an"
PREFIX = "projects/_ops/takes/"


def client(keys: Path):
    row = next(csv.DictReader(open(keys, encoding="utf-8-sig")))
    kid = next(v for k, v in row.items() if "Access key ID" in k)
    sec = next(v for k, v in row.items() if "Secret" in k)
    return boto3.client("s3", aws_access_key_id=kid, aws_secret_access_key=sec, region_name="us-west-2")


def iso(t: dt.datetime) -> str:
    return t.astimezone(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_time(s: str | None) -> dt.datetime | None:
    if not s:
        return None
    try:
        t = dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
        return t if t.tzinfo else t.replace(tzinfo=dt.timezone.utc)
    except ValueError:
        return None


def meta_fact(key: str, m: dict) -> dict | None:
    """A take recorded before cards: what metadata.json says."""
    prefix = key[: -len("/metadata.json")]
    d = m.get("recording_details") or {}
    dur = float(m.get("duration_seconds") or 0)
    end = parse_time(m.get("timestamp"))
    start = parse_time(m.get("started_at")) or (end - dt.timedelta(seconds=dur) if end else None)
    if not start:
        return None
    st = m.get("stereo") or {}
    written = (st.get("left_written") or 0) + (st.get("right_written") or 0)
    dropped = (st.get("left_dropped") or 0) + (st.get("right_dropped") or 0)
    quality = str(m.get("quality_status") or "")
    ok = quality.upper().startswith("OK")
    audio = m.get("audio") or {}
    cal = m.get("exposure_calibration") or {}
    cal_at = parse_time(cal.get("calibrated_at") or cal.get("carried_at"))
    return {
        "id": prefix,
        "src": "meta",
        "station": str(d.get("station")) if d.get("station") not in (None, "") else None,
        "operatorId": d.get("operator_id") or None,
        "operatorCode": d.get("operator_code") or None,
        "operatorName": (d.get("operator_name") or "").strip() or None,
        "site": d.get("site") or None,
        "project": d.get("project_id") or None,
        "task": m.get("task_name") or prefix.split("/")[0],
        "startedAt": iso(start),
        "durationSec": round(dur, 1),
        "verdict": "ok" if ok else "fail",
        "failed": [] if ok else ["recorder_report"],
        "warned": [],
        "dropPct": round(100 * dropped / written, 3) if written else None,
        "maxGapMs": m.get("max_frame_gap_ms"),
        "audio": {"enabled": audio.get("enabled"), "recorded": audio.get("recorded")},
        "calibrationAgeH": round((start - cal_at).total_seconds() / 3600, 2) if cal_at else None,
        "hands": m.get("hands") or None,
    }


def card_fact(c: dict, etag: str) -> dict | None:
    if not c.get("takeId") or not c.get("startedAt"):
        return None
    checks = c.get("checks") or []
    op = c.get("operator") or {}
    cal = c.get("calibration") or {}
    return {
        "id": c["takeId"],
        "src": "card",
        "etag": etag,
        "station": str(c.get("station")) if c.get("station") is not None else None,
        "operatorId": op.get("id"),
        "operatorCode": op.get("code"),
        "operatorName": op.get("name"),
        "site": c.get("site"),
        "project": c.get("project"),
        "projectVersion": c.get("projectVersion"),
        "task": (c.get("task") or {}).get("name"),
        "startedAt": c["startedAt"],
        "durationSec": c.get("durationSec"),
        "verdict": c.get("verdict"),
        "failed": [k["id"] for k in checks if k.get("status") == "fail"],
        "warned": [k["id"] for k in checks if k.get("status") == "warn"],
        "audio": {k: (c.get("audio") or {}).get(k) for k in ("enabled", "required", "recorded", "ok")},
        "calibrationAgeH": cal.get("ageH"),
        "exposureVerdict": cal.get("exposureVerdict"),
        "hands": c.get("hands"),
        "upload": c.get("upload"),
    }


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--keys", type=Path, required=True)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    s3 = client(a.keys)

    metas, cards = [], []
    for page in s3.get_paginator("list_objects_v2").paginate(Bucket=RAW):
        for o in page.get("Contents", []):
            k = o["Key"]
            if k.startswith("_"):
                continue
            if k.endswith("/take.json"):
                cards.append((k, o["ETag"].strip('"')))
            elif k.endswith("/metadata.json"):
                metas.append(k)
    card_dirs = {k[: -len("take.json")] for k, _ in cards}
    # A take with a card is counted from its card.
    metas = [k for k in metas if k[: -len("metadata.json")] not in card_dirs]
    print(f"{len(metas)} takes from metadata.json, {len(cards)} from take cards", file=sys.stderr)

    def get(k):
        try:
            return json.loads(s3.get_object(Bucket=RAW, Key=k)["Body"].read())
        except Exception as e:  # noqa: BLE001 - a broken file is skipped, not fatal
            print(f"skip {k}: {e}", file=sys.stderr)
            return None

    facts = []
    with ThreadPoolExecutor(16) as ex:
        for k, m in zip(metas, ex.map(get, metas)):
            f = m and meta_fact(k, m)
            if f:
                facts.append(f)
        for (k, etag), c in zip(cards, ex.map(get, [k for k, _ in cards])):
            f = c and card_fact(c, etag)
            if f:
                facts.append(f)

    months: dict[str, dict] = {}
    for f in facts:
        months.setdefault(f["startedAt"][:7], {})[f["id"]] = f
    now = iso(dt.datetime.now(dt.timezone.utc))
    for month, takes in sorted(months.items()):
        key = f"{PREFIX}{month}.json"
        etag = None
        try:
            o = s3.get_object(Bucket=PROCESSED, Key=key)
            etag = o["ETag"]
            have = json.loads(o["Body"].read()).get("takes") or {}
        except s3.exceptions.NoSuchKey:
            have = {}
        merged = {**have, **takes}
        doc = {"v": 1, "month": month, "updatedAt": now, "takes": merged}
        print(f"{month}: {len(takes)} takes ({len(merged)} after merge)", file=sys.stderr)
        if a.dry_run:
            continue
        kw = {"IfMatch": etag} if etag else {"IfNoneMatch": "*"}
        s3.put_object(Bucket=PROCESSED, Key=key, Body=json.dumps(doc, separators=(",", ":")).encode(),
                      ContentType="application/json", CacheControl="no-cache", **kw)
    return 0


if __name__ == "__main__":
    sys.exit(main())
