#!/bin/sh
set -eu

if [ "$(uname)" != Darwin ]; then
  exec electron "$@"
fi

# macOS reads the Dock and menu name from the bundle before JavaScript runs.
app=dist/dev/Feder.app
if [ ! -d "$app" ]; then
  # Copying the bundle bypasses the Electron CLI, which normally installs the runtime.
  node_modules/.bin/install-electron
  mkdir -p dist/dev
  cp -cR node_modules/electron/dist/Electron.app "$app"
  plist="$app/Contents/Info.plist"
  plutil -replace CFBundleName -string Feder "$plist"
  plutil -replace CFBundleDisplayName -string Feder "$plist"
  plutil -replace CFBundleIdentifier -string com.askath.feder.dev "$plist"
  cp build/Feder.icns "$app/Contents/Resources/electron.icns"
  codesign --force --sign - "$app"
fi
node scripts/build-completion.cjs
exec "$app/Contents/MacOS/Electron" "$@"
