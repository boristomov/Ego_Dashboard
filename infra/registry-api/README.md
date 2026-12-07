# Registry write API

The admin panel's write path. Without it, `/admin` is the read-only view of a
build-time snapshot; with it, tasks, operators, 3D assets and environments can
be authored from the dashboard and picked up by the rigs.

```
admin browser ──authenticated PUT──► Worker ──conditional PUT──► S3
recording rig ─────────────────────────────────────GET────────► S3
```

## Why it is built this way

**A separate Worker from `ego-download`.** That one holds a key with
`s3:GetObject` and nothing else, and its README leans on exactly that when
explaining why an unauthenticated signing endpoint is acceptable. Adding a
write credential to it would quietly invalidate that argument.

**The store is one JSON object in S3, not DynamoDB.** `src/lib/registry.ts`
already models the registry as a single document — stations need all of it,
and one fetch cannot land a rig on a half-updated view where a task references
an asset it cannot see. Given that, DynamoDB would add a service and an
assembly step in order to store one value. S3 with **bucket versioning** turns
every edit into a recoverable revision for free, which is what you want the
first time somebody deletes a task.

**Concurrent edits compare-and-swap.** S3 supports `If-Match` on PUT, so a
write is read → merge → conditional put → retry on 412. Two admins editing
different records both land; two editing the same one produce a loser who
retries against fresh state instead of silently overwriting.

**Callers send one record, never the document.** The obvious API — `PUT
/registry` with the copy the client holds — makes every save a full overwrite
from a possibly stale client, so editing a task can revert an operator someone
else added. `If-Match` does not catch it, because the client dutifully sends
the ETag it read. Per-record endpoints mean a client can only change what it
is actually editing.

**The password KDF runs in the browser.** The Workers free plan allows 10 ms
of CPU per request; PBKDF2 at this app's 310k iterations costs about 300 ms.
Rather than weaken the KDF to fit, the browser derives the proof at full
strength and the Worker SHA-256s it once to check. The KDF is not weakened, it
is running where there is time. (Cloudflare Access, below, avoids passwords
altogether and is the better option.)

## Endpoints

| Method | Path | Auth | Purpose |
| --- | --- | --- | --- |
| `GET` | `/health` | none | What resolves — check this first |
| `GET` | `/auth/params` | none | Salt + iterations for deriving a proof |
| `POST` | `/auth` | none | `{user, proof}` → `{token}`, valid 12 h |
| `GET` | `/registry` | yes | The live document |
| `PUT` | `/registry/<kind>/<id>` | yes | Create or update one record |
| `DELETE` | `/registry/<kind>/<id>` | yes | Retire it (`?hard=1` to remove) |
| `GET` | `/staff/codes` | yes | Every person's 4-digit login code, and when it was issued |
| `POST` | `/staff/<id>/code` | yes | Issue a new code for one person (the old one stops working) |
| `POST` | `/staff/onboard` | Dev, Lead | `{person, account?, sendEmail?, email?}`: save a new person, issue their code, make their operator account with a setup link, email them; each part reported |
| `POST` | `/staff/<id>/welcome` | Dev, Lead | `{account?, sendEmail?, email?, newCode?}`: the same for someone already in Staff ("Give egodash access", "Resend welcome email") |
| `GET` | `/staff/access` | Dev, Lead | Per person: their egodash account (if any) and the last welcome email; whether email is set up |
| `POST` | `/feedback/images` | yes | A JPEG (≤ 600 KB) for a feedback item → `{imageId}` |
| `POST` | `/feedback` | yes | `{scope: person\|team, operatorId?, message, imageId?, takeId?, clip?}` → the item |
| `GET` | `/feedback?days=30` | yes | Items, newest first, with station acknowledgements merged in |
| `GET` | `/feedback/<id>/image` | yes | The item's image |
| `POST` | `/feedback/<id>/retract` | yes | Stop stations showing it (kept, marked retracted) |
| `GET` | `/training` | any role | Your own lesson passes, the courses you must do, and the active projects' rules (a client: its own projects) |
| `POST` | `/training/pass` | Dev, Lead, operator | `{courseId, lessonId, version, correct, total, attempts}`: record a passed lesson for yourself |
| `GET` | `/training/team` | Dev, Lead | Everyone in Staff with what they must do and what they passed |
| `POST` | `/training/reset` | Dev, Lead | `{key, courseId?}`: clear a person's passes in a course (or all) so they redo it |

`<kind>` is `task`, `operator`, `asset`, `environment`, `assignment` or
`station`. A station record (id = the rig number) holds per-rig settings the
operators cannot change, currently `recordAudio`; a rig with no record records
audio.

### Staff login codes

Creating a person (`PUT /registry/operator/<new id>`) also issues their code
and returns it once as `pin` in the response, so whoever added them can hand
it over on the spot. Codes live in `_registry/access.json`, **not** in the
registry document — the dashboard bakes the registry into its public site,
and codes must never ride along. Codes are unique across staff and skip the
guessable ones (`0000`, `1234`, `1111`, years). A hard delete removes the
code; retiring a person keeps it on file, but the rigs refuse anyone whose
state is not `active`.

### Staff onboarding and welcome emails

Adding someone is one step (Data operations › Staff › Add staff member,
Devs and Leads): `POST /staff/onboard` saves the person, issues their staff
code, makes their **operator** account (login = staff ID, linked by
`operatorId`) with a one-time setup link (72 h), and emails them all of it in
English and Chinese, with links to egodash and Training and what to do first.
The email never holds a password: the person chooses one from the link.
`POST /staff/<id>/welcome` does the same for someone already in Staff; it
keeps their code unless `newCode` is set, and always makes a fresh link (the
previous one stops working; a password they already set keeps working until
they use the new link).

Each part reports its own outcome (`person`, `code`, `account`, `setupLink`,
`email`), and nothing that landed is rolled back. If the code or the account
fails, the email is held back rather than sent half-complete. The response
also carries the message text, so the dashboard can offer it to copy when it
was not emailed. Emailing needs an address (400 before anything is saved);
one typed for an existing person is saved on their Staff record.

`_registry/welcome.json` logs who emailed whom and when, and whether Microsoft took
it (`{sent: [{operatorId, staffId, to, by, at, kind, parts, ok, messageId|error}]}`,
last 5000). Never the code or the link. Created on first use like
`training.json`. The account a Lead may touch is still only an operator one
(`canManage`): a staff member whose account is a Lead's or Dev's gets their
link from a Dev.

Email goes through **Microsoft Graph**, sent as one Microsoft 365 mailbox
(`MAIL_FROM`, default `egodash@aithoth.com`) with an app-only token (client
credentials), cached until 5 minutes before it expires. It lands in that
mailbox's Sent Items. Recommended: the app can send as **that mailbox only**,
scoped by Exchange Online RBAC for Applications, with no Mail.Send in Entra.
An Entra grant is company-wide, and the Exchange scope adds to it rather than
limiting it. The Worker reads the token's `roles` and reports what it found as
`email.scope` on `/health` and on the Staff tab: `company-wide` (an Entra mail
grant; Devs see a warning, sending still works), `exchange-only` (none),
`sign-in failed` (Leads and Devs see Microsoft's reason), or `not configured`.
A failed sign-in is retried at most once a minute.

Admin steps (Microsoft 365 admin, once):

1. Entra admin center › App registrations › New registration: name
   `egodash mail`, single tenant, no redirect URI. Note the **Application
   (client) ID** and **Directory (tenant) ID**. Under API permissions add
   **nothing** for mail. If Microsoft Graph `Mail.Send` (Application) is
   already there: its `…` menu › Revoke admin consent, then Remove permission.
2. Certificates & secrets › New client secret, 24 months. Paste its **Value**
   straight into Cloudflare (below), never into email or a chat, and note the
   expiry date. A secret that was shown anywhere else: delete it here and make
   a new one.
3. Enterprise applications › `egodash mail`: note its **Object ID** (not the
   app registration's). Then in Exchange Online PowerShell:

   ```powershell
   Connect-ExchangeOnline
   New-ServicePrincipal -AppId <client ID> -ObjectId <enterprise app Object ID> -DisplayName "egodash mail"
   New-ManagementScope -Name "egodash mail - egodash only" -RecipientRestrictionFilter "PrimarySmtpAddress -eq 'egodash@aithoth.com'"
   New-ManagementRoleAssignment -App <client ID> -Role "Application Mail.Send" -CustomResourceScope "egodash mail - egodash only"
   Test-ServicePrincipalAuthorization -Identity <client ID> -Resource egodash@aithoth.com   # InScope: True
   Test-ServicePrincipalAuthorization -Identity <client ID> -Resource <any other mailbox>   # InScope: False
   ```

   Role assignments can take up to two hours to apply. (An Application Access
   Policy, `New-ApplicationAccessPolicy -AccessRight RestrictAccess`, is the
   older way; it keeps the Entra grant, so `email.scope` stays `company-wide`.)

Then on ego-registry:

| Name | Kind | Value |
| --- | --- | --- |
| `GRAPH_TENANT_ID` | secret | Directory (tenant) ID |
| `GRAPH_CLIENT_ID` | secret | Application (client) ID |
| `GRAPH_CLIENT_SECRET` | secret | the client secret's Value |
| `GRAPH_SECRET_EXPIRES` | var | the secret's expiry date, e.g. `2028-12-06`: the Staff tab warns Leads 30 days before |
| `MAIL_FROM` | var | optional, default `egodash@aithoth.com` |
| `DASHBOARD_URL` | var | optional, the link in the email; default `ALLOWED_ORIGIN`, else `https://egodash.aithoth.com/` |

Without the three secrets everything but the email still happens, and
`/health` says `email.configured: false` (it never shows a secret). Errors
name the cause: `AADSTS7000222` (the secret expired) or `AADSTS7000215` (a
wrong secret) from sign-in, 403 when the app is not scoped to `MAIL_FROM`.
Replies go to the Lead or Dev who sent it when their sign-in is an email
address. Renewing: a new client secret on the app registration, paste it over
`GRAPH_CLIENT_SECRET`, update `GRAPH_SECRET_EXPIRES`.

### Recording flags

Admins flag recordings that may not be good from the Data Browser
(`GET /flags`, `PUT /flags/<key>` with `{"reason","label"}`, `DELETE
/flags/<key>`). They live in `_registry/flags.json`, apart from the registry
for the same reason as the codes: project clients browse these recordings and
must not see the flags. Client sign-ins use a different token secret, so the
routes are closed to them. The key names the take,
`<collection>/<task>/<session>`, so a flag on a Wirestock clip shows on the same
take everywhere it appears. Favourites and approvals (the green thumbs-up an
admin gives after reviewing a take) use the same keys and document
(`PUT`/`DELETE /favourites/<key>` and `/approvals/<key>`, no reason);
`GET /flags` returns all three.

### Feedback to the station screens

Leads and Devs send a note from a Monitoring preview to the person who
recorded the take (`scope: "person"`, shown only to them, on whichever
station they log in to, until they acknowledge it; never expires) or to
everyone (`scope: "team"`, each person acknowledges once, expires after 7
days). The dashboard draws on a frame and posts the JPEG first
(`/feedback/images`), then the item naming its `imageId`.

| Object | Written by |
| --- | --- |
| `_registry/feedback.json` | this Worker (compare-and-swap, like flags) |
| `_registry/feedback/<id>.jpg` | this Worker |
| `_registry/feedback-acks/<station>.json` | that station's recorder only (`backend/app/feedback.py`, through its outbox) |

Rigs poll `feedback.json` once a minute and show what is waiting between
takes only (the recorder's `/api/feedback` answers `hold` during a take).
`GET /feedback` reads the ack files of stations 1–`FEEDBACK_MAX_STATION`
(default 12) plus any station the registry or an item names, because this
key has no `ListBucket`. No IAM change: everything is under `_registry/`.

### Training progress

The Training page (dashboard `/training`) holds the lessons; this Worker keeps
only who passed which lesson, in `_registry/training.json` (compare-and-swap,
like flags), keyed by the person's Staff id (or `acct:<account>` for someone
not in Staff). A pass stores the lesson's content version, so when a lesson or
a project's rules change the dashboard shows "review" instead of done.

Required courses are worked out here: the core courses `basics` (Recording
basics) and `quality` (Data quality) for every active person in Staff, plus
`project:<id>` for each active project whose sites include the person's site or
that the person has a personal assignment to.

There is nothing to seed: a first read that gets 403 (a missing key, without
`ListBucket`) creates the document with `If-None-Match: *`; if that create is
refused with 412 the document exists and the 403 is reported as an error.

### Assignments

An assignment binds an existing task to a target, either a station
(`{"kind":"station","station":"3"}`) or a person
(`{"kind":"operator","operatorId":"op-…"}`), optionally `locked`. Saving one
retires any other active assignment to the same target and reports it as
`replaced`, so there is only ever one per target and the history is kept.
The rig resolves its task station first, then person: a station's setup (the
objects on the table) outranks what the person was assigned elsewhere. A
locked assignment hides task selection on the operator screen.

### What the server enforces

The dashboard checks these too, but a check in a static bundle is a hint —
anyone can call the endpoint directly.

- **Task versions bump on content edits, and only content edits.** Recordings
  pin `taskVersion` so the dataset can always say what an operator was told.
  Editing the headline, description, steps, pitfalls, objects or environments
  increments it; renaming the task for the admin list does not.
- **Task slugs are immutable.** They are the join key between a recording and
  its task. Changing one orphans every recording already made, so it is
  refused with a pointer to retire-and-recreate instead.
- **Slugs and operator codes are unique.** Both end up in recording metadata,
  where a duplicate makes two things indistinguishable after the fact.
- **References must resolve.** A task cannot cite an asset that does not
  exist, and an environment cannot place one.
- **Hard deletes are refused while something still points at the record.**
  Retiring is always allowed; that is what it is for.
- **New records default to `draft`,** so a half-written task does not reach a
  rig the moment it is first saved.

## Setup

### 1. Turn on bucket versioning

This is the undo button for the whole registry. Do it before the first write.

```bash
aws s3api put-bucket-versioning \
  --bucket egodata-raw-prod-854929212137-us-west-2-an \
  --versioning-configuration Status=Enabled
```

### 2. An IAM user scoped to the registry prefix

`iam-policy.json` grants `s3:GetObject` + `s3:PutObject` on `_registry/*` and
nothing else — this key lives in a Worker that accepts writes, so its blast
radius should not include the recordings. (`GetObject` is required *in
addition* to `PutObject` for `If-Match` to work.)

```bash
aws iam create-user --user-name ego-registry-writer
aws iam put-user-policy --user-name ego-registry-writer \
  --policy-name write-registry --policy-document file://iam-policy.json
aws iam create-access-key --user-name ego-registry-writer
```

Then create the documents empty. Without `s3:ListBucket`, S3 answers a read
of a missing key with 403 rather than 404, so the Worker cannot tell "not
created yet" from "not allowed" and refuses to start from nothing. Granting
`ListBucket` would let this key enumerate every recording, so seed instead:

```bash
B=egodata-raw-prod-854929212137-us-west-2-an
echo '{"schemaVersion":2,"generatedAt":"","tasks":[],"operators":[],"assets":[],"environments":[],"assignments":[]}' > /tmp/registry.json
echo '{"schemaVersion":1,"generatedAt":"","pins":{},"issued":{}}' > /tmp/access.json
aws s3api put-object --bucket $B --key _registry/registry.json --body /tmp/registry.json \
  --content-type application/json --if-none-match '*'
aws s3api put-object --bucket $B --key _registry/access.json --body /tmp/access.json \
  --content-type application/json --if-none-match '*'
echo '{"schemaVersion":1,"generatedAt":null,"flags":{}}' > /tmp/flags.json
aws s3api put-object --bucket $B --key _registry/flags.json --body /tmp/flags.json \
  --content-type application/json --if-none-match '*'
```

`--if-none-match '*'` makes this a no-op against a registry that already exists.

### 3. Deploy the Worker

Cloudflare dashboard → **Workers & Pages** → **Create** → name it
`ego-registry`, **Edit code**, paste `worker.js`, deploy. Then under
**Settings → Variables and secrets**:

| Name | Kind | Value |
| --- | --- | --- |
| `AWS_ACCESS_KEY_ID` | secret | from step 2 |
| `AWS_SECRET_ACCESS_KEY` | secret | from step 2 |
| `REGISTRY_BUCKET` | var | `egodata-raw-prod-854929212137-us-west-2-an` |
| `REGISTRY_REGION` | var | `us-west-2` |
| `SESSION_SECRET` | secret | `openssl rand -hex 32` |
| `ALLOWED_ORIGIN` | var | `https://egodash.aithoth.com` |

`REGISTRY_KEY` defaults to `_registry/registry.json`.

### 4. Pick an authentication method

**Cloudflare Access — recommended.** Real SSO, no password anywhere, a
per-person identity for the audit trail, and about a millisecond of CPU. Free
for up to 50 users. In **Zero Trust → Access → Applications**, add a
self-hosted app for the Worker's hostname, allow the admin emails, then set:

| Name | Kind | Value |
| --- | --- | --- |
| `CF_ACCESS_TEAM_DOMAIN` | var | `<team>.cloudflareaccess.com` |
| `CF_ACCESS_AUD` | var | the application's Audience tag |

**Shared passwords — fallback.** Generate one entry per admin. The stored
value is a SHA-256 of the PBKDF2 proof the browser will send, so what is in
Cloudflare cannot be replayed as a login.

```bash
SALT=$(openssl rand -hex 16); echo "ADMIN_PROOF_SALT = $SALT"
node -e '
  const c = require("crypto");
  const [pw, salt] = process.argv.slice(1);
  const proof = c.pbkdf2Sync(pw, Buffer.from(salt, "hex"), 310000, 32, "sha256").toString("hex");
  console.log(c.createHash("sha256").update(proof).digest("hex"));
' "THE-PASSWORD" "$SALT"
```

| Name | Kind | Value |
| --- | --- | --- |
| `ADMIN_PROOF_SALT` | var | the `$SALT` above |
| `ADMIN_USERS` | secret | `{"boris":"<hash>","sara":"<hash>"}` |
| `ADMIN_USERS_EXTRA` | secret | optional, same shape: more admins without re-entering `ADMIN_USERS` |
| `ADMIN_USER_<NAME>` | secret | optional, one per person: the bare hash, e.g. `ADMIN_USER_PEDRO` signs in as `pedro`. Adds an admin without knowing what the JSON secrets hold |

Use real names as keys — they become `provenance.updatedBy`, and an audit
trail that says "admin" for everyone answers none of the questions it exists
for. All entries must share one `ADMIN_PROOF_SALT`.

### 5. Point the dashboard at it

Repo → Settings → Secrets and variables → Actions → **Variables**:

```
VITE_REGISTRY_ENDPOINT = https://ego-registry.<account>.workers.dev
```

Unset, the admin panel stays read-only against the build-time snapshot, so
deploying the frontend before the Worker cannot break anything.

### 6. Let the rigs read it

Stations read `s3://<bucket>/_registry/registry.json` and
`_registry/access.json` directly with the credentials they already use for
`_fleet/` heartbeats — no Worker dependency and no auth on the read path, so
an outage here cannot stop a rig recording. Each polls once a minute with
`If-None-Match` and keeps the last good copy on disk (mode 600), so a station
that boots without signal still knows its staff and assignments. Add
`s3:GetObject` on `_registry/*` to the station role.

### 7. Share the session secret with Monitoring

`infra/monitoring` accepts the tokens this Worker issues, so the Monitoring
page needs no second sign-in. Give `ego-monitor` the same `SESSION_SECRET`.

## Verifying

```bash
W=https://ego-registry.<account>.workers.dev

curl -s "$W/health" | jq        # every flag should be true
TOKEN=$(curl -s -X POST "$W/auth" -H 'content-type: application/json' \
  -d '{"user":"boris","proof":"<derived client-side>"}' | jq -r .token)
curl -s "$W/registry" -H "Authorization: Bearer $TOKEN" | jq .schemaVersion
```

`/health` reports which pieces resolve, so a missing variable shows up there
rather than as a 500 on somebody's first save.

## Tests

```bash
node infra/registry-api/selftest.mjs      # 69 checks, no deploy, no AWS
```

Covers the merge and validation rules above, plus the SigV4 signing. Signing
has no partial failure mode — it is either byte-exact or every request is a
403, and AWS's error says nothing about which rule was broken — so those
expectations were generated by **botocore's own `S3SigV4Auth`** against
identical inputs and pinned as golden vectors. All six matched on the first
comparison, including keys with spaces, brackets and non-ASCII.

To regenerate them after changing the canonicalisation, sign the same requests
with botocore (pinning the clock via `mock.patch.object(botocore.auth.datetime,
"datetime", ...)`, since the signature is time-dependent) and compare the
`Authorization` headers.

The self-test was itself checked by mutation: treating `name` as a content
field, dropping the slug-immutability guard, and skipping the reference check
on hard delete each produce exactly one failure.

## Not done yet

- **Rate limiting on `/auth`.** Brute force is bounded by the client-side KDF
  making each attempt cost ~300 ms of the attacker's own CPU, which is weak
  protection. Cloudflare Access removes the concern entirely.
- **Operator emails are in the document the rigs read.** Fine while the rigs
  are ours; worth splitting a public projection if that changes.
- **Staff codes are readable by every station key.** A 4-digit code unlocks a
  rig for a shift, not data, and the rig's keypad is rate-limited. If codes
  ever gate anything more, hash them in `access.json` instead.

## Accounts and roles (Dec 2026)

Dashboard sign-in moved here from the bundle. Accounts live in
`s3://<REGISTRY_BUCKET>/_registry/accounts.json` (same IAM scope as the
registry, `_registry/*`): `{schemaVersion:1, accounts:{<id>:{id, login, role,
name, company, operatorId, projects, salt, iterations, proofHash, invite,
disabled, provenance}}}`.

- Roles: `dev` (everything), `lead` (everything but Client connections; may
  invite operators), `client` (their `projects` in the data browser),
  `operator` (their own dashboard; login is their `OP-###` code).
- `GET /auth/params?login=` returns the account's salt (a stable decoy for an
  unknown login); `&setup=1` returns a pending invite's salt.
- `POST /auth {login, proof}` → token `{sub, role, name, op?, projects?, exp}`.
  A name in the old `ADMIN_USER_*`/`ADMIN_USERS` secrets with no account still
  signs in, as a Lead.
- `GET /me`, `GET /accounts` (Dev: all; Lead: operators), `PUT /accounts/<id>`,
  `POST /accounts/<id>/invite` (one-time code, 72 h, returned once, stored as a
  hash), `POST /auth/setup {login, code, proof}`.
- Every other route needs Dev or Lead. The projects and monitoring Workers read
  the role from the same token (shared `SESSION_SECRET`).
