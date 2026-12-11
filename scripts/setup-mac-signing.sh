#!/usr/bin/env bash
set -euo pipefail

CER="${1:?usage: scripts/setup-mac-signing.sh path/to/developerID_application.cer}"
DIR="$HOME/.untk-signing"
KEY="$DIR/developer-id.key"
P12="$DIR/developer-id.p12"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="$ROOT/.env"

[ -f "$KEY" ] || { echo "Missing $KEY" >&2; exit 1; }

openssl x509 -inform DER -in "$CER" -out "$DIR/developer-id.pem" 2>/dev/null ||
	cp "$CER" "$DIR/developer-id.pem"

SUBJECT="$(openssl x509 -in "$DIR/developer-id.pem" -noout -subject -nameopt multiline)"
echo "$SUBJECT" | grep -q "Developer ID Application" ||
	{ echo "Not a Developer ID Application certificate" >&2; exit 1; }
TEAM_ID="$(echo "$SUBJECT" | sed -n 's/^ *organizationalUnitName *= *//p' | head -1)"

P12_PASSWORD="$(openssl rand -hex 24)"
openssl pkcs12 -export -legacy -inkey "$KEY" -in "$DIR/developer-id.pem" \
	-name "Developer ID Application" -out "$P12" -passout "pass:$P12_PASSWORD"
chmod 600 "$P12"

APPLE_ID="${APPLE_ID:-}"
APPLE_APP_SPECIFIC_PASSWORD="${APPLE_APP_SPECIFIC_PASSWORD:-}"
[ -n "$APPLE_ID" ] || read -rp "Apple ID email: " APPLE_ID
[ -n "$APPLE_APP_SPECIFIC_PASSWORD" ] || read -rsp "App-specific password: " APPLE_APP_SPECIFIC_PASSWORD
echo

umask 077
cat >"$ENV_FILE" <<ENV
CSC_LINK=$(base64 -i "$P12" | tr -d '\n')
CSC_KEY_PASSWORD=$P12_PASSWORD
APPLE_ID=$APPLE_ID
APPLE_APP_SPECIFIC_PASSWORD=$APPLE_APP_SPECIFIC_PASSWORD
APPLE_TEAM_ID=$TEAM_ID
ENV

gh secret set -f "$ENV_FILE" -R scalipsum/untk-desktop
echo "Team $TEAM_ID: wrote $ENV_FILE and set GitHub secrets"
