#!/usr/bin/env bash
# Asks for your keys (hidden) and sends the class code to Neon. Nothing is saved to a file.
set -e
npm install --no-package-lock
read -rsp "Paste Neon API key, then Enter: " NEON_API_KEY; echo
read -rsp "Paste Paystack secret key, then Enter: " PAYSTACK; echo
read -rp  "WhatsApp number for paid students: " HELP
case "$PAYSTACK" in sk_test_*|sk_live_*) ;; *) echo "That is not a Paystack secret key. Run again."; exit 1;; esac
export NEON_API_KEY
P="--project-id shiny-river-89633694 --branch production"
npx neon@latest functions deploy vossclass --src class-api.mjs --env PAYSTACK_SECRET_KEY="$PAYSTACK" --env HELP_WHATSAPP="$HELP" $P
npx neon@latest functions get vossclass $P
