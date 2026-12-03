#!/usr/bin/env bash
set -euo pipefail

# Build, sandbox-sign, package (.pkg), and optionally upload ScriptureWorks to the Mac App Store.
#
# Prerequisites (one-time in Apple Developer Portal / Xcode):
#   1. Create App ID: com.ryderwishart.scriptureworks
#   2. Create app record in App Store Connect (macOS, Bundle ID: com.ryderwishart.scriptureworks)
#   3. Install "Apple Distribution" (or "3rd Party Mac Developer Application") +
#      "3rd Party Mac Developer Installer" certificates in Keychain
#   4. Download Mac App Store provisioning profile for com.ryderwishart.scriptureworks
#
# Usage:
#   APP_CERT="Apple Distribution: Ryder Wishart (GW63HDZ4G9)" \
#   INSTALLER_CERT="3rd Party Mac Developer Installer: Ryder Wishart (GW63HDZ4G9)" \
#   PROVISION_PROFILE="$HOME/Downloads/ScriptureWorks_AppStore.provisionprofile" \
#   ./scripts/build-macos-appstore.sh
#
# Optional auto-upload to App Store Connect:
#   Add ASC_API_KEY="<KEY_ID>" ASC_API_ISSUER="<ISSUER_UUID>"

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_CERT="${APP_CERT:-Apple Distribution: Ryder Wishart (GW63HDZ4G9)}"
INSTALLER_CERT="${INSTALLER_CERT:-3rd Party Mac Developer Installer: Ryder Wishart (GW63HDZ4G9)}"
PROVISION_PROFILE="${PROVISION_PROFILE:-}"
ENTITLEMENTS="$ROOT_DIR/apps/desktop/src-tauri/Entitlements.appstore.plist"

if [[ -z "$PROVISION_PROFILE" || ! -f "$PROVISION_PROFILE" ]]; then
  echo "ERROR: Set PROVISION_PROFILE=/path/to/ScriptureWorks.provisionprofile (Mac App Store profile for com.ryderwishart.scriptureworks)" >&2
  exit 1
fi

echo "1) Building universal / native Release .app bundle..."
cd "$ROOT_DIR/apps/desktop"
unset APPLE_SIGNING_IDENTITY
npx tauri build --bundles app

APP_PATH="$ROOT_DIR/target/release/bundle/macos/ScriptureWorks.app"
PKG_PATH="$ROOT_DIR/target/release/bundle/ScriptureWorks-MacAppStore.pkg"

echo "2) Embedding Mac App Store provisioning profile..."
cp "$PROVISION_PROFILE" "$APP_PATH/Contents/embedded.provisionprofile"

echo "3) Signing .app with Mac App Store Sandbox entitlements..."
codesign --force --deep --options runtime --timestamp \
  --entitlements "$ENTITLEMENTS" \
  --sign "$APP_CERT" \
  "$APP_PATH"

codesign --verify --deep --strict --verbose=2 "$APP_PATH"

echo "4) Building signed Mac App Store installer package (.pkg)..."
productbuild \
  --component "$APP_PATH" /Applications \
  --sign "$INSTALLER_CERT" \
  "$PKG_PATH"

echo "Built Mac App Store package: $PKG_PATH"

if [[ -n "${ASC_API_KEY:-}" && -n "${ASC_API_ISSUER:-}" ]]; then
  echo "5) Uploading to App Store Connect via xcrun altool..."
  xcrun altool --upload-package "$PKG_PATH" \
    --type macos \
    --apiKey "$ASC_API_KEY" \
    --apiIssuer "$ASC_API_ISSUER"
  echo "Upload complete! Check TestFlight / App Store Connect to submit for review."
else
  echo "Next: Upload $PKG_PATH using Apple Transporter.app or re-run with ASC_API_KEY and ASC_API_ISSUER."
fi
