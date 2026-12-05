#!/usr/bin/env bash
# Paste into AWS CloudShell (account 854929212137) as an admin.
# Lets the ego-projects Worker read the small files of takes in the stations'
# current layout (<Task>/<session>/): metadata.json, the 15 s preview clip and
# its sidecar, and thumb.jpg. Not the videos, IMU or audio. Read-only; no new
# list, write or delete rights. Re-running is harmless.
set -euo pipefail
U=ego-projects-reader
B=arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an
aws iam put-user-policy --user-name "$U" --policy-name ego-projects-read-take-previews --policy-document "{\"Version\": \"2012-10-17\", \"Statement\": [{\"Sid\": \"ReadTakeMetadataAndPreviews\", \"Effect\": \"Allow\", \"Action\": \"s3:GetObject\", \"Resource\": [\"$B/*/metadata.json\", \"$B/*/monitor_clip.webm\", \"$B/*/monitor_clip.json\", \"$B/*/thumb.jpg\"]}]}"
aws iam get-user-policy --user-name "$U" --policy-name ego-projects-read-take-previews --query PolicyDocument
echo "done"
