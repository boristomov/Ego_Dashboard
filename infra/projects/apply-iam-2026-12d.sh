#!/usr/bin/env bash
# Paste into AWS CloudShell (account 854929212137) as an admin.
# Replaces apply-iam-2026-12b.sh, which was not in effect on 23 Dec 2026: the
# data browser showed station takes at 0 s and without a thumbnail.
# Lets the ego-projects Worker read the small files of takes in the stations'
# <Task>/<session>/ layout (metadata.json, take.json, thumb.jpg, the 15 s preview
# and its sidecar) and the stations' take reports (_monitor/*). Not the videos,
# IMU or audio. Read-only; no new list, write or delete rights. Re-running is harmless.
set -euo pipefail
U=ego-projects-reader
B=arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an
aws iam put-user-policy --user-name "$U" --policy-name ego-projects-read-take-previews --policy-document "{\"Version\": \"2012-10-17\", \"Statement\": [{\"Sid\": \"ReadTakeMetadataAndPreviews\", \"Effect\": \"Allow\", \"Action\": \"s3:GetObject\", \"Resource\": [\"$B/*/metadata.json\", \"$B/*/take.json\", \"$B/*/thumb.jpg\", \"$B/*/monitor_clip.webm\", \"$B/*/monitor_clip.json\", \"$B/_monitor/*\"]}]}"
aws iam get-user-policy --user-name "$U" --policy-name ego-projects-read-take-previews --query PolicyDocument
echo "done"
