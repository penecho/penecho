#!/bin/sh
# Taps system UI on the simulator. usage: run.sh '<steps json>'  (see Taps/Taps.swift for the step kinds)
#   IOS_SIM_UDID=<udid>   simulator (default: the booted one)
#   TAP_APP=<bundle id>   the app to drive (default ai.penecho.mobile; Files is com.apple.DocumentsApp)
# Labels follow the simulator's language: pass alternatives with "|" ("允许|Allow").
set -e
HERE="$(cd "$(dirname "$0")" && pwd)"
UDID="${IOS_SIM_UDID:-booted}"
if [ ! -d "$HERE/Taps.xcodeproj" ]; then
  GEM_HOME="${XCODEPROJ_GEM_HOME:-$(grep -o 'GEM_HOME="[^"]*"' "$(command -v pod)" | cut -d'"' -f2)}" /opt/homebrew/opt/ruby/bin/ruby "$HERE/make.rb"
fi
[ "$UDID" = booted ] && UDID="$(xcrun simctl list devices booted -j | python3 -c 'import json,sys;print([d["udid"] for v in json.load(sys.stdin)["devices"].values() for d in v if d["state"]=="Booted"][0])')"
TEST_RUNNER_TAP_STEPS="$1" TEST_RUNNER_TAP_APP="${TAP_APP:-ai.penecho.mobile}" \
  xcodebuild test -quiet -project "$HERE/Taps.xcodeproj" -scheme Taps -destination "id=$UDID" \
  -derivedDataPath "${TMPDIR:-/tmp}/penecho-uitap-dd" -only-testing:Taps/Taps/testSteps 2>&1 | grep -E "error:|\*\* TEST" || true
