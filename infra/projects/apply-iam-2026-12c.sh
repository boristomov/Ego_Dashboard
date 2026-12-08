#!/usr/bin/env bash
# Paste into AWS CloudShell (account 854929212137) as an admin.
# Lets the ego-projects Worker keep playable copies of station takes' left-eye
# video in the processed bucket (projects/<id>/play/*), copied server-side from
# raw p/* (which it can already read). Adds one PutObject grant; nothing else.
# Re-running is harmless.
set -euo pipefail
U=ego-projects-reader
aws iam put-user-policy --user-name "$U" --policy-name ego-projects-play-copies --policy-document '{"Version": "2012-10-17", "Statement": [{"Sid": "WritePlayableCopiesOfStationTakes", "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::egodata-processed-prod-854929212137-us-west-2-an/projects/*/play/*"}]}'
aws iam list-user-policies --user-name "$U"
echo "done"
