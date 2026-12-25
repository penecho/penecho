"use strict";
require("../helpers/safety.js");

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const ROOT = path.resolve(__dirname, "../..");

function json(file) {
  return JSON.parse(require("../helpers/source.js").source(file));
}

test("Android dependencies stay isolated from the root install", () => {
  const rootPackage = json("package.json");
  const rootLock = json("package-lock.json");
  const mobilePackage = json("apps/mobile/package.json");
  const mobileLock = json("apps/mobile/package-lock.json");
  for (const dependency of ["@capacitor/android", "@capacitor/cli", "@capacitor/core"]) {
    assert.equal(rootPackage.dependencies[dependency], undefined, dependency);
    assert.equal(rootPackage.devDependencies[dependency], undefined, dependency);
    assert.equal(rootLock.packages[`node_modules/${dependency}`], undefined, dependency);
    assert.equal(mobilePackage.dependencies[dependency], "^8.5.3", dependency);   // Capacitor 8, as MeetCue
    assert.ok(mobileLock.packages[`node_modules/${dependency}`], dependency);
  }
  assert.equal(rootPackage.scripts["mobile:deps"], "npm ci --prefix apps/mobile");
  assert.equal(rootPackage.scripts["mobile:apk"], "node apps/mobile/build-mobile.js android");
});

test("the iPad app bundles its pages and talks only to penecho.ai", () => {
  const config = json("apps/mobile/capacitor.config.json");
  const html = require("../helpers/source.js").source("apps/mobile/app/index.html");
  const cloud = require("../helpers/source.js").source("apps/mobile/app/shared/cloud.js");
  const appConfig = require("../helpers/source.js").source("apps/mobile/app/shared/config.js");
  assert.equal(config.appId, "ai.penecho.mobile");
  assert.equal(config.webDir, "web");
  assert.equal(config.server?.url, undefined, "pages are bundled, never loaded from a typed address");
  assert.deepEqual(config.server.allowNavigation, ["penecho.ai", "*.penecho.ai"]);
  assert.match(html, /Content-Security-Policy/);
  assert.match(html, /connect-src[^;]*https:\/\/penecho\.ai/);
  // The app on a device signs in to penecho.ai only; a loopback Cloud is for simulator builds.
  assert.match(cloud, /if \(isNative\) return \/\^http:\\\/\\\/\(127\\\.0\\\.0\\\.1\|localhost\)/);
  assert.match(appConfig, /export const DEV_CLOUD = '';/);
  assert.match(appConfig, /REVENUECAT_IOS_KEY = 'appl_/, "only RevenueCat's public SDK key ships");
  assert.doesNotMatch(`${html}\n${cloud}\n${appConfig}`, /sk_live|sk_test|PRIVATE KEY|\.p8/);
});

test("mobile builder creates branded, optionally signed APK targets", () => {
  const builder = require("../helpers/source.js").source("apps/mobile/build-mobile.js");
  const ignore = fs.readFileSync(path.join(ROOT, ".gitignore"), "utf8");
  assert.match(builder, /"assembleRelease" : "assembleDebug"/);
  assert.match(builder, /android\.injected\.version\.name/);
  assert.match(builder, /android:usesCleartextTraffic/);
  assert.match(builder, /ANDROID_SIGNING_STORE_FILE/);
  assert.match(builder, /penecho-1024\.png/);
  assert.match(builder, /android-debug/);
  assert.match(ignore, /apps\/mobile\/android\//);
  assert.match(ignore, /^apps\/mobile\/web\/$/m);   // the bundle is generated from app/ and canvas-runtime/
});

test("iOS builder exports a signed IPA with an independent CI build number", () => {
  const rootPackage = json("package.json");
  const builder = require("../helpers/source.js").source("apps/mobile/build-mobile.js");
  assert.equal(rootPackage.scripts["mobile:ipa"], "node apps/mobile/build-mobile.js ios");
  assert.match(builder, /IOS_BUILD_NUMBER/);
  assert.match(builder, /APP_STORE_CONNECT|app-store-connect/);
  assert.match(builder, /IOS_PROVISIONING_PROFILE_SPECIFIER/);
  assert.match(builder, /PROVISIONING_PROFILE_SPECIFIER/);
  assert.match(builder, /-exportArchive/);
  assert.match(builder, /ITSAppUsesNonExemptEncryption = false/);
  assert.match(builder, /PenEcho-\$\{APP_PACKAGE\.version\}-\$\{suffix\}/);
  assert.doesNotMatch(builder, /penecho_cloud|public\/canvas/);
});

test("iOS release workflow signs tag artifacts and keeps TestFlight upload explicit", () => {
  const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/ios-release.yml"), "utf8");
  assert.match(workflow, /push:[\s\S]*?tags:/);
  assert.match(workflow, /environment: ios-signing/);
  assert.match(workflow, /IOS_DISTRIBUTION_CERTIFICATE_P12_BASE64/);
  assert.match(workflow, /IOS_PROVISIONING_PROFILE_BASE64/);
  assert.match(workflow, /IOS_SHARE_PROVISIONING_PROFILE_BASE64/);
  assert.match(workflow, /IOS_SHARE_PROVISIONING_PROFILE_SPECIFIER/);
  assert.match(workflow, /\/usr\/bin\/base64 -D/);
  assert.doesNotMatch(workflow, /base64 --decode/);
  assert.match(workflow, /npm run mobile:ipa/);
  assert.match(workflow, /release\/mobile\/PenEcho-\*-ios\.ipa/);
  assert.match(workflow, /UPLOAD_TESTFLIGHT: \$\{\{ inputs\.upload_testflight == true \}\}/);
  assert.match(workflow, /xcrun altool --upload-app/);
});

test("the shared Canvas already exposes the Apple Pencil input contract without a mobile fork", () => {
  const persistence = require("../helpers/source.js").source("apps/web/canvas/app/persistence.js");
  const bindings = require("../helpers/source.js").source("apps/web/canvas/app/ui-bootstrap.js");
  assert.match(persistence, /e\.pointerType !== "pen"[\s\S]*?e\.pressure/);
  assert.match(persistence, /state\.pen \* \(0\.72 \+ e\.pressure \* 0\.7\)/);
  assert.match(bindings, /if \(e\.pointerType === "touch"\)[\s\S]*?state\.panGesture/);
  assert.match(bindings, /const cssSize = erasing \? state\.eraser : pressureWidth\(e\)/);
  assert.doesNotMatch(bindings, /drawingPointerSamples/);
  assert.match(bindings, /getCoalescedEvents\(\)[\s\S]*?drawingClientPoint\(d, input\)[\s\S]*?addCanvasDrawingPoint\(d, p, cssSize\)[\s\S]*?commitLiveInkDrawingProgress\(d\)/);
  assert.match(bindings, /function addCanvasDrawingPoint\(d, p, cssSize\)[\s\S]*?appendLiveInkSample\(d, p, size\)/);
});

test("release workflow builds and publishes the Android APK", () => {
  const workflow = fs.readFileSync(path.join(ROOT, ".github/workflows/desktop-release.yml"), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.match(workflow, /push:[\s\S]*?tags:/);
  assert.match(workflow, /^  android:$/m);
  assert.doesNotMatch(workflow, /android-actions\/setup-android/);
  assert.doesNotMatch(workflow, /\bsdkmanager\b/);
  assert.match(workflow, /npm ci --prefix apps\/mobile/);
  assert.match(workflow, /npm run mobile:apk/);
  assert.match(workflow, /release\/mobile\/\*\.apk/);
  assert.match(workflow, /needs: \[mac, windows, android\]/);
});

test("mobile canvas assembly adapts the current generated public/build/app.js without drift", () => {
  const { adaptEditor } = require("../../apps/mobile/canvas-runtime/assemble.js");
  const appJs = require("../../tooling/build/web.cjs").readable("app.js");
  const adapted = adaptEditor(appJs);
  assert.match(adapted, /window\.PenEchoIPadCanvasBridge = Object\.freeze/);
  assert.match(adapted, /window\.PenEchoIPadCanvas \? toolbarRect\.right - viewRect\.left \+ 10/);
});
