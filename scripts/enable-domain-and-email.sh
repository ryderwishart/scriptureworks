#!/usr/bin/env bash
set -euo pipefail

# Attach scriptureworks.app custom domain + enable Cloudflare Email Routing
# forwarding all *@scriptureworks.app addresses to ryderwishart+scriptureworks@gmail.com.
#
# Usage:
#   CLOUDFLARE_ACCOUNT_ID=ca209bbdc691c381c717447e4cb2c93c ./scripts/enable-domain-and-email.sh
#   (or set CLOUDFLARE_ACCOUNT_ID to whichever Cloudflare account owns the scriptureworks.app zone)

DOMAIN="${DOMAIN:-scriptureworks.app}"
DEST_EMAIL="${DEST_EMAIL:-ryderwishart+scriptureworks@gmail.com}"
ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-ca209bbdc691c381c717447e4cb2c93c}"

export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT_ID"

echo "1) Ensuring destination address $DEST_EMAIL exists..."
npx -y wrangler email routing addresses list | grep -q "$DEST_EMAIL" || \
  npx -y wrangler email routing addresses create "$DEST_EMAIL"

echo "2) Enabling Cloudflare Email Routing + MX/SPF DNS records on $DOMAIN..."
npx -y wrangler email routing enable "$DOMAIN"

echo "3) Creating catch-all forwarding rule (*@$DOMAIN -> $DEST_EMAIL)..."
npx -y wrangler email routing rules update "$DOMAIN" --catch-all \
  --action forward --to "$DEST_EMAIL" --enabled 2>/dev/null || \
  npx -y wrangler email routing rules create "$DOMAIN" \
    --name "Forward all scriptureworks.app email" \
    --match-type all \
    --action forward \
    --to "$DEST_EMAIL" \
    --enabled

echo "4) Deploying Worker with custom domains $DOMAIN and www.$DOMAIN..."
cd "$(dirname "$0")/../apps/site"
npx -y wrangler deploy \
  --route "$DOMAIN/*" \
  --route "www.$DOMAIN/*"

echo "Done! Verify email routing DNS with: CLOUDFLARE_ACCOUNT_ID=$ACCOUNT_ID npx wrangler email routing dns get $DOMAIN"
