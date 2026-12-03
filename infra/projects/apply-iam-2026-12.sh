#!/usr/bin/env bash
# Paste into AWS CloudShell (account 854929212137) as an admin.
# Lets the ego-projects Worker read the registry and new takes (p/*), and write
# project documents (projects/*/docs/*) and summaries (projects/_ops/*).
# No new delete rights. Re-running is harmless.
set -euo pipefail
U=ego-projects-reader
aws iam put-user-policy --user-name "$U" --policy-name ego-projects-delete --policy-document '{"Version": "2012-10-17", "Statement": [{"Sid": "ListToFindATakesFiles", "Effect": "Allow", "Action": "s3:ListBucket", "Resource": ["arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an", "arn:aws:s3:::egodata-processed-prod-854929212137-us-west-2-an"]}, {"Sid": "DeleteTakesAndDeliveries", "Effect": "Allow", "Action": "s3:DeleteObject", "Resource": ["arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an/*", "arn:aws:s3:::egodata-processed-prod-854929212137-us-west-2-an/projects/*"]}, {"Sid": "WriteTombstonesAndProjectIndexes", "Effect": "Allow", "Action": "s3:PutObject", "Resource": ["arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an/_deleted/*", "arn:aws:s3:::egodata-processed-prod-854929212137-us-west-2-an/projects/*/index.json", "arn:aws:s3:::egodata-processed-prod-854929212137-us-west-2-an/projects/*/docs/*", "arn:aws:s3:::egodata-processed-prod-854929212137-us-west-2-an/projects/_ops/*"]}, {"Sid": "NeverTouchSystemFolders", "Effect": "Deny", "Action": "s3:DeleteObject", "Resource": ["arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an/_*"]}]}'
aws iam put-user-policy --user-name "$U" --policy-name ego-projects-read-registry-and-takes --policy-document '{"Version": "2012-10-17", "Statement": [{"Sid": "ReadProjectListAndProjectTakes", "Effect": "Allow", "Action": "s3:GetObject", "Resource": ["arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an/_registry/registry.json", "arn:aws:s3:::egodata-raw-prod-854929212137-us-west-2-an/p/*"]}]}'
aws iam list-user-policies --user-name "$U"
echo "done"
