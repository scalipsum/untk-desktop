#!/bin/sh
set -eu

if [ "$(uname -s)" != "Darwin" ]; then
	echo "untk-transcriber is macOS only, skipping"
	exit 0
fi

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PKG="$ROOT/native/transcriber"
OUT="$PKG/dist"

case "${1:-universal}" in
	universal) ARCHS="--arch arm64 --arch x86_64" ;;
	arm64) ARCHS="--arch arm64" ;;
	x64) ARCHS="--arch x86_64" ;;
	*) echo "usage: $0 [universal|arm64|x64]" >&2; exit 1 ;;
esac

# shellcheck disable=SC2086
swift build --package-path "$PKG" -c release $ARCHS
# shellcheck disable=SC2086
BIN="$(swift build --package-path "$PKG" -c release $ARCHS --show-bin-path)/untk-transcriber"

mkdir -p "$OUT"
cp "$BIN" "$OUT/untk-transcriber"
codesign --force --sign - --options runtime \
	--identifier com.untklabs.desktop.transcriber \
	--entitlements "$PKG/Support/entitlements.plist" \
	"$OUT/untk-transcriber"

echo "built $OUT/untk-transcriber ($(lipo -archs "$OUT/untk-transcriber"))"
