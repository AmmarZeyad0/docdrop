#!/usr/bin/env bash
# Creates the S3 bucket (with CORS for the frontend) and the SQS queue on a local AWS emulator.
# Run it once after starting the emulator. Running it again is harmless.
#
#   ./scripts/local-aws-setup.sh
#
# Needs the AWS CLI. Never point this at a real AWS account: it is for the emulator only.
set -euo pipefail

ENDPOINT="${AWS_ENDPOINT_URL:-http://localhost:5000}"
REGION="${AWS_REGION:-eu-west-2}"
BUCKET="${S3_BUCKET:-docdrop-local}"
QUEUE_NAME="${SQS_QUEUE_NAME:-docdrop-jobs}"
FRONTEND_ORIGIN="${FRONTEND_ORIGIN:-http://localhost:5173}"

# The emulator accepts any credentials. These are not real keys.
export AWS_ACCESS_KEY_ID="${AWS_ACCESS_KEY_ID:-test}"
export AWS_SECRET_ACCESS_KEY="${AWS_SECRET_ACCESS_KEY:-test}"

case "$ENDPOINT" in
  http://localhost*|http://127.0.0.1*|http://host.docker.internal*|http://moto*) ;;
  *) echo "Refusing to run against $ENDPOINT: this script is only for a local emulator." >&2; exit 1 ;;
esac

aws_local() { aws --endpoint-url "$ENDPOINT" --region "$REGION" "$@"; }

echo "Emulator: $ENDPOINT ($REGION)"

if aws_local s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
  echo "Bucket $BUCKET already exists"
else
  aws_local s3api create-bucket --bucket "$BUCKET" \
    --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
  echo "Created bucket $BUCKET"
fi

# The browser uploads straight to S3 with a presigned URL, so the bucket must allow the page's origin.
aws_local s3api put-bucket-cors --bucket "$BUCKET" --cors-configuration "{
  \"CORSRules\": [{
    \"AllowedOrigins\": [\"$FRONTEND_ORIGIN\"],
    \"AllowedMethods\": [\"PUT\", \"GET\"],
    \"AllowedHeaders\": [\"*\"],
    \"MaxAgeSeconds\": 3000
  }]
}"
echo "Set CORS on $BUCKET for $FRONTEND_ORIGIN"

QUEUE_URL=$(aws_local sqs create-queue --queue-name "$QUEUE_NAME" --query QueueUrl --output text)
echo "Queue ready: $QUEUE_URL"
echo
echo "Put these in api/.env and worker/.env:"
echo "  S3_BUCKET=$BUCKET"
echo "  SQS_QUEUE_URL=$QUEUE_URL"
