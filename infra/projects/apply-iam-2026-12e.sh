#!/usr/bin/env bash
# Paste into AWS CloudShell (account 854929212137) as an admin.
# Replaces apply-iam-2026-12b.sh, which is not in effect: the user's inline
# policies share a 2,048-character limit and that one no longer fits, so this
# is a managed policy of its own instead.
# Lets the ego-projects Worker read, for takes in the stations' <Task>/<session>/
# layout, the small files (lengths, pictures, 15 s previews), the left and right
# videos, and the stations' take reports (_monitor/*). Read-only; no new list,
# write or delete rights. Re-running is harmless.
(
set -euo pipefail
U=ego-projects-reader
N=ego-projects-read-takes
A=$(aws sts get-caller-identity --query Account --output text)
[ "$A" = 854929212137 ] || { echo "STOP: this is account $A, not 854929212137. Nothing was changed."; exit 1; }
ARN=arn:aws:iam::$A:policy/$N
B=arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an
DOC="{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"ReadTakePreviewsAndVideos\",\"Effect\":\"Allow\",\"Action\":\"s3:GetObject\",\"Resource\":[\"$B/*/metadata.json\",\"$B/*/take.json\",\"$B/*/thumb.jpg\",\"$B/*/monitor_clip.webm\",\"$B/*/monitor_clip.json\",\"$B/*/left.mp4\",\"$B/*/right.mp4\",\"$B/_monitor/*\"]}]}"
if aws iam get-policy --policy-arn "$ARN" >/dev/null 2>&1; then
  # A managed policy keeps five versions: drop the oldest spare one when full.
  OLD=$(aws iam list-policy-versions --policy-arn "$ARN" --query 'Versions[?!IsDefaultVersion].VersionId' --output text)
  set -- $OLD
  if [ $# -ge 4 ]; then
    for V in "$@"; do LAST=$V; done
    aws iam delete-policy-version --policy-arn "$ARN" --version-id "$LAST"
  fi
  aws iam create-policy-version --policy-arn "$ARN" --policy-document "$DOC" --set-as-default >/dev/null
else
  aws iam create-policy --policy-name "$N" --policy-document "$DOC" >/dev/null
fi
aws iam attach-user-policy --user-name "$U" --policy-arn "$ARN"
aws iam list-attached-user-policies --user-name "$U" --query 'AttachedPolicies[].PolicyName' --output text
echo "DONE: the data browser can now read the older recordings."
)
