#!/bin/bash
# Amazon SES for egodash's welcome emails (ego-registry, "Staff onboarding and
# welcome emails"). Paste into AWS CloudShell (us-west-2, account 854929212137):
#
#   bash ses-setup.sh you@aithoth.com            # the address that gets the first test email
#   REQUEST_PRODUCTION=1 bash ses-setup.sh       # also ask AWS to lift the SES sandbox
#
# Safe to re-run: it reuses the SES identity, the IAM user and its policy, and
# makes a key only when the user has none. The key goes to a file in your
# CloudShell home (mode 600), never to the screen.
#
# What it does:
#   1. the aithoth.com domain identity with Easy DKIM, and the 3 DNS records to add at GoDaddy;
#   2. while SES is in its sandbox (mail only to verified addresses): verifies the test address;
#   3. IAM user ego-registry-mailer, allowed ses:SendEmail only with From egodash@aithoth.com,
#      plus a policy simulation proving that;
#   4. with REQUEST_PRODUCTION=1, the request to leave the sandbox (AWS answers within ~24 h).
set -euo pipefail
export AWS_DEFAULT_REGION=us-west-2
ACCOUNT=854929212137
DOMAIN=aithoth.com
FROM=egodash@aithoth.com
USER=ego-registry-mailer
TEST_TO="${1:-}"

acct=$(aws sts get-caller-identity --query Account --output text)
[ "$acct" = "$ACCOUNT" ] || { echo "This is account $acct, not $ACCOUNT: stopping."; exit 1; }

echo "== 1. SES identity $DOMAIN"
if aws sesv2 get-email-identity --email-identity $DOMAIN >/dev/null 2>&1; then
  echo "exists already"
else
  aws sesv2 create-email-identity --email-identity $DOMAIN --dkim-signing-attributes NextSigningKeyLength=RSA_2048_BIT >/dev/null
  echo "created"
fi
aws sesv2 get-email-identity --email-identity $DOMAIN \
  --query '{VerifiedForSending:VerifiedForSendingStatus,DKIM:DkimAttributes.Status}' --output table
echo "DNS at GoDaddy for $DOMAIN: these 3 CNAME records (skip any that are there already)."
echo "SPF already includes amazonses.com; nothing else to change."
for t in $(aws sesv2 get-email-identity --email-identity $DOMAIN --query 'DkimAttributes.Tokens' --output text); do
  printf '  CNAME  %-52s ->  %s\n' "${t}._domainkey" "${t}.dkim.amazonses.com"
done

echo "== 2. Sandbox"
prod=$(aws sesv2 get-account --query ProductionAccessEnabled --output text)
echo "production access: $prod"
if [ "$prod" != "True" ]; then
  if [ -n "$TEST_TO" ]; then
    if aws sesv2 get-email-identity --email-identity "$TEST_TO" >/dev/null 2>&1; then
      echo "$TEST_TO: $(aws sesv2 get-email-identity --email-identity "$TEST_TO" --query VerifiedForSendingStatus --output text) (verified = True)"
    else
      aws sesv2 create-email-identity --email-identity "$TEST_TO" >/dev/null
      echo "AWS sent a verification email to $TEST_TO: open it and click the link."
    fi
  else
    echo "In the sandbox SES only delivers to verified addresses: re-run with the test address as the argument."
  fi
fi

echo "== 3. IAM user $USER"
aws iam get-user --user-name $USER >/dev/null 2>&1 || aws iam create-user --user-name $USER --tags Key=purpose,Value=egodash-welcome-email >/dev/null
# identity/* because in the sandbox SES also authorises against the recipient's
# identity; the From condition is what limits it.
aws iam put-user-policy --user-name $USER --policy-name send-welcome-email --policy-document "{
 \"Version\": \"2012-10-17\",
 \"Statement\": [{
   \"Sid\": \"SendFromEgodashOnly\", \"Effect\": \"Allow\", \"Action\": \"ses:SendEmail\",
   \"Resource\": \"arn:aws:ses:us-west-2:$ACCOUNT:identity/*\",
   \"Condition\": {\"StringEquals\": {\"ses:FromAddress\": \"$FROM\"}}
 }]}"
KEYFILE=~/ego-registry-mailer-key.json
if [ "$(aws iam list-access-keys --user-name $USER --query 'length(AccessKeyMetadata)' --output text)" = "0" ]; then
  aws iam create-access-key --user-name $USER --output json > $KEYFILE
  chmod 600 $KEYFILE
  echo "new key written to $KEYFILE"
elif [ -s $KEYFILE ]; then
  echo "key exists, in $KEYFILE"
else
  echo "the user has a key but $KEYFILE is gone: delete that key in IAM and re-run to make a new one"
fi
ARN=$(aws iam get-user --user-name $USER --query User.Arn --output text)
sim() {
  aws iam simulate-principal-policy --policy-source-arn "$ARN" --action-names "$1" \
    --resource-arns "arn:aws:ses:us-west-2:$ACCOUNT:identity/$DOMAIN" \
    --context-entries "ContextKeyName=ses:FromAddress,ContextKeyValues=$2,ContextKeyType=string" \
    --query 'EvaluationResults[0].EvalDecision' --output text
}
printf '%-46s %s\n' "send from $FROM (should be allowed)" "$(sim ses:SendEmail $FROM)"
printf '%-46s %s\n' "send from boss@$DOMAIN (should be denied)" "$(sim ses:SendEmail boss@$DOMAIN)"
printf '%-46s %s\n' "delete the identity (should be denied)" "$(sim ses:DeleteEmailIdentity $FROM)"

if [ "${REQUEST_PRODUCTION:-}" = "1" ] && [ "$prod" != "True" ]; then
  echo "== 4. Request production access"
  aws sesv2 put-account-details --production-access-enabled --mail-type TRANSACTIONAL \
    --website-url https://egodash.aithoth.com --contact-language EN \
    --use-case-description "Transactional only. egodash, our internal team dashboard, sends one welcome email to each new member of our own data-collection staff when a team lead adds them: their staff ID, their station code and a one-time link to set their own password, in English and Chinese. Recipients are our own staff, added one at a time by team leads; we expect under 50 emails a month. No marketing and no mailing lists. A bounce means a mistyped address, which the lead corrects on the staff record and sends again."
  echo "requested; AWS usually answers by email within 24 h"
fi

cat <<EOF

== Next, in Cloudflare: Workers & Pages > ego-registry > Settings > Variables and secrets
  SES_ACCESS_KEY_ID      (Secret)  the AccessKeyId in $KEYFILE
  SES_SECRET_ACCESS_KEY  (Secret)  the SecretAccessKey in $KEYFILE
To read them:  python3 -c "import json; k=json.load(open('$KEYFILE'))['AccessKey']; print(k['AccessKeyId']); print(k['SecretAccessKey'])"
Optional: MAIL_FROM (Text) to change the sender, default "egodash (AIThoth) <$FROM>".
Then delete $KEYFILE.
EOF
