#!/usr/bin/env bash
set -euo pipefail

# Build a Developer-ID-signed macOS .app + .dmg for direct distribution (GitHub Releases / website).
# Optional notarization: pass NOTARY_PROFILE="<keychain-profile>" to run xcrun notarytool submit --wait.

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
export APPLE_SIGNING_IDENTITY="${APPLE_SIGNING_IDENTITY:-Developer ID Application: Ryder Wishart (GW63HDZ4G9)}"

echo "Building signed ScriptureWorks macOS app & DMG with identity:"
echo "  $APPLE_SIGNING_IDENTITY"

cd "$ROOT_DIR/apps/desktop"
npm run build

APP_PATH="$ROOT_DIR/target/release/bundle/macos/ScriptureWorks.app"
DMG_PATH="$(ls -t "$ROOT_DIR"/target/release/bundle/dmg/ScriptureWorks_*.dmg | head -n 1)"

echo "Verifying code signature..."
codesign --verify --deep --strict --verbose=2 "$APP_PATH"

if [[ -n "${NOTARY_PROFILE:-}" ]]; then
  echo "Submitting DMG for Apple notarization using profile '$NOTARY_PROFILE'..."
  xcrun notarytool submit "$DMG_PATH" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG_PATH"
  xcrun stapler validate "$DMG_PATH"
fi

echo "Done!"
echo "  App: $APP_PATH"
echo "  DMG: $DMG_PATH"
