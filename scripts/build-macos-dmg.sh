#!/usr/bin/env bash
set -euo pipefail

# Build a Developer-ID-signed (and optionally notarized) macOS .app + styled .dmg for direct distribution.
#
# Supported notarization auth modes (pick any one):
#   1. NOTARY_PROFILE="<keychain-profile>"
#   2. APPLE_API_KEY="<KEY_ID>" APPLE_API_ISSUER="<ISSUER_UUID>" APPLE_API_KEY_PATH="/path/to/AuthKey.p8"
#   3. APPLE_ID="<email>" APPLE_PASSWORD="<app-specific-password>" APPLE_TEAM_ID="<TEAM_ID>"

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:-Developer ID Application: Ryder Wishart (GW63HDZ4G9)}"

ENTITLEMENTS="$ROOT_DIR/apps/desktop/src-tauri/Entitlements.plist"
BACKGROUND_TIFF="$ROOT_DIR/apps/desktop/src-tauri/dmg/background.tiff"
VOLUME_ICON="$ROOT_DIR/apps/desktop/src-tauri/icons/icon.icns"

notary_auth_args=()
if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  notary_auth_args=(--keychain-profile "$NOTARY_PROFILE")
elif [[ -n "${APPLE_API_KEY:-}" && -n "${APPLE_API_ISSUER:-}" && -n "${APPLE_API_KEY_PATH:-}" ]]; then
  notary_auth_args=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER")
elif [[ -n "${APPLE_ID:-}" && -n "${APPLE_PASSWORD:-}" && -n "${APPLE_TEAM_ID:-}" ]]; then
  notary_auth_args=(--apple-id "$APPLE_ID" --password "$APPLE_PASSWORD" --team-id "$APPLE_TEAM_ID")
fi

submit_notary() {
  local artifact="$1"
  echo "Submitting $(basename "$artifact") to Apple notary service..."
  xcrun notarytool submit "$artifact" "${notary_auth_args[@]}" --wait
}

run_dmg_packager() {
  if command -v uv >/dev/null 2>&1; then
    uv run --with ds-store --with mac-alias python3 "$ROOT_DIR/scripts/package-macos-dmg.py" "$@"
  else
    python3 "$ROOT_DIR/scripts/package-macos-dmg.py" "$@"
  fi
}

echo "Building signed ScriptureWorks macOS app & DMG with identity:"
echo "  $APPLE_SIGNING_IDENTITY"

if [[ ! -f "$BACKGROUND_TIFF" ]]; then
  echo "Generating Retina DMG background artwork..."
  python3 "$ROOT_DIR/scripts/generate-dmg-background.py"
fi

cd "$ROOT_DIR/apps/desktop"
if [[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]]; then
  npx tauri build --bundles app
else
  npx tauri build --bundles app --config '{"bundle":{"createUpdaterArtifacts":false}}'
fi

VERSION="$(node -e 'console.log(JSON.parse(require("fs").readFileSync("src-tauri/tauri.conf.json","utf8")).version)')"
ARCH="$(uname -m)"
if [[ "$ARCH" == "arm64" ]]; then
  DMG_ARCH="aarch64"
else
  DMG_ARCH="x64"
fi

APP_PATH="$ROOT_DIR/target/release/bundle/macos/ScriptureWorks.app"
DMG_PATH="$ROOT_DIR/target/release/bundle/dmg/ScriptureWorks_${VERSION}_${DMG_ARCH}.dmg"

echo "Verifying .app code signature..."
if ! codesign --verify --deep --strict --verbose=2 "$APP_PATH"; then
  echo "Cleaning extended attributes and re-signing .app..."
  xattr -cr "$APP_PATH"
  codesign --force --deep --options runtime --timestamp \
    --entitlements "$ENTITLEMENTS" \
    --sign "$APPLE_SIGNING_IDENTITY" \
    "$APP_PATH"
  codesign --verify --deep --strict --verbose=2 "$APP_PATH"
fi

if [[ ${#notary_auth_args[@]} -gt 0 ]]; then
  APP_ZIP="$(mktemp -t scriptureworks-app).zip"
  trap 'rm -f "$APP_ZIP"' EXIT
  ditto -c -k --keepParent "$APP_PATH" "$APP_ZIP"
  submit_notary "$APP_ZIP"
  xcrun stapler staple "$APP_PATH"
  xcrun stapler validate "$APP_PATH"
  rm -f "$APP_ZIP"
  trap - EXIT
fi

echo "Packaging styled Retina DMG..."
run_dmg_packager \
  --app "$APP_PATH" \
  --output "$DMG_PATH" \
  --volname "ScriptureWorks" \
  --background "$BACKGROUND_TIFF" \
  --volicon "$VOLUME_ICON" \
  --sign "$APPLE_SIGNING_IDENTITY"

if [[ ${#notary_auth_args[@]} -gt 0 ]]; then
  submit_notary "$DMG_PATH"
  xcrun stapler staple "$DMG_PATH"
  xcrun stapler validate "$DMG_PATH"
  spctl -a -t open --context context:primary-signature -vvv "$DMG_PATH"
else
  echo ""
  echo "NOTE: Built DMG is Developer-ID-signed but NOT notarized."
  echo "      Gatekeeper will still reject downloaded unnotarized DMGs on other Macs."
  echo "      To store credentials once (using your App Store Connect API key or Apple ID):"
  echo "        xcrun notarytool store-credentials scriptureworks-notary \\"
  echo "          --key \"$HOME/.appstoreconnect/private_keys/AuthKey_56S6ZMUQD8.p8\" \\"
  echo "          --key-id \"56S6ZMUQD8\" \\"
  echo "          --issuer \"<YOUR_ASC_ISSUER_UUID>\""
  echo "      Then re-run:"
  echo "        NOTARY_PROFILE=scriptureworks-notary ./scripts/build-macos-dmg.sh"
fi

echo ""
echo "Done!"
echo "  App: $APP_PATH"
echo "  DMG: $DMG_PATH"
