"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const ROOT = path.resolve(__dirname, "../..");
const MOBILE_ROOT = __dirname;
const APP_PACKAGE = require(path.join(ROOT, "package.json"));
const CAPACITOR_BIN = path.join(MOBILE_ROOT, "node_modules", ".bin", process.platform === "win32" ? "cap.cmd" : "cap");
const RELEASE_DIR = path.join(ROOT, "release", "mobile");
const ICON_SOURCE = path.join(ROOT, "assets", "icons", "penecho-1024.png");
const NATIVE_IOS = path.join(MOBILE_ROOT, "native", "ios");
const IOS_DIR = path.join(MOBILE_ROOT, "ios");
const IOS_PROJECT = path.join(IOS_DIR, "App", "App.xcodeproj");
const APP_ID = "ai.penecho.mobile";
const DEFAULT_TEAM = "JZFCCTGWL5";

function fail(message) {
  console.error(`Mobile packaging error: ${message}`);
  process.exitCode = 1;
}

function run(command, args, cwd, env = {}) {
  const result = spawnSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    stdio: "inherit",
    shell: process.platform === "win32" && command.endsWith(".cmd"),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path.basename(command)} exited with status ${result.status}`);
}

function cap(...args) {
  if (!fs.existsSync(CAPACITOR_BIN)) throw new Error(`Mobile dependencies are missing. Run "npm run mobile:deps" first.`);
  run(CAPACITOR_BIN, args, MOBILE_ROOT);
}

function ensureDir(directory) {
  fs.mkdirSync(directory, { recursive:true });
}

function buildNumber(version) {
  const [major = 0, minor = 0, patch = 0] = String(version).split(".").map(value => Number.parseInt(value, 10) || 0);
  return major * 10000 + minor * 100 + patch;
}

async function writePng(source, target, width, height = width) {
  let sharp;
  try { sharp = require("sharp"); }
  catch { throw new Error("The root sharp dependency is required to generate mobile icons."); }
  ensureDir(path.dirname(target));
  await sharp(source).resize(width, height, { fit:"contain", background:{ r:255, g:255, b:255, alpha:0 } }).png().toFile(target);
}

// The icon source is an opaque white square: round its corners where it sits on the dark splash.
async function roundedIcon(sharp, size) {
  const radius = Math.round(size * 0.225);
  const mask = Buffer.from(`<svg width="${size}" height="${size}" xmlns="http://www.w3.org/2000/svg"><rect width="${size}" height="${size}" rx="${radius}" fill="#fff"/></svg>`);
  return sharp(ICON_SOURCE).resize(size, size, { fit:"contain" }).composite([{ input:mask, blend:"dest-in" }]).png().toBuffer();
}

// Adaptive launchers show only the centre of the foreground layer and may mask it to a circle:
// inset the icon so the pen and both ripples stay inside the safe zone.
async function writeAdaptiveForeground(target, size) {
  const sharp = require("sharp");
  ensureDir(path.dirname(target));
  const icon = await sharp(ICON_SOURCE).resize(Math.round(size * 0.7), Math.round(size * 0.7), { fit:"contain" }).png().toBuffer();
  await sharp({ create:{ width:size, height:size, channels:4, background:{ r:255, g:255, b:255, alpha:1 } } })
    .composite([{ input:icon, gravity:"center" }]).png().toFile(target);
}

async function writeSplash(target) {
  const sharp = require("sharp");
  const metadata = await sharp(target).metadata();
  const width = metadata.width || 2732;
  const height = metadata.height || 2732;
  const logoSize = Math.max(96, Math.round(Math.min(width, height) * 0.28));
  const logo = await roundedIcon(sharp, logoSize);
  const temporary = `${target}.penecho.png`;
  await sharp({
    create:{ width, height, channels:4, background:{ r:16, g:24, b:39, alpha:1 } },
  }).composite([{ input:logo, gravity:"center" }]).png().toFile(temporary);
  fs.renameSync(temporary, target);
}

function filesBelow(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes:true }).flatMap(entry => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? filesBelow(target) : [target];
  });
}

async function generateAndroidIcons() {
  const sizes = { mdpi:48, hdpi:72, xhdpi:96, xxhdpi:144, xxxhdpi:192 };
  for (const [density, size] of Object.entries(sizes)) {
    const directory = path.join(MOBILE_ROOT, "android", "app", "src", "main", "res", `mipmap-${density}`);
    await writePng(ICON_SOURCE, path.join(directory, "ic_launcher.png"), size);
    await writePng(ICON_SOURCE, path.join(directory, "ic_launcher_round.png"), size);
    await writeAdaptiveForeground(path.join(directory, "ic_launcher_foreground.png"), size);
  }
  const adaptiveDirectory = path.join(MOBILE_ROOT, "android", "app", "src", "main", "res", "mipmap-anydpi-v26");
  const adaptiveXml = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">',
    '  <background android:drawable="@color/ic_launcher_background" />',
    '  <foreground android:drawable="@mipmap/ic_launcher_foreground" />',
    '</adaptive-icon>',
    "",
  ].join("\n");
  ensureDir(adaptiveDirectory);
  for (const name of ["ic_launcher.xml", "ic_launcher_round.xml"]) {
    fs.writeFileSync(path.join(adaptiveDirectory, name), adaptiveXml);
  }
  const resources = path.join(MOBILE_ROOT, "android", "app", "src", "main", "res");
  for (const splash of filesBelow(resources).filter(file => path.basename(file) === "splash.png")) {
    await writeSplash(splash);
  }
}

async function configureAndroidNetwork() {
  const { Builder, parseStringPromise } = require("xml2js");
  const manifestPath = path.join(MOBILE_ROOT, "android", "app", "src", "main", "AndroidManifest.xml");
  const manifest = await parseStringPromise(fs.readFileSync(manifestPath, "utf8"));
  manifest.manifest.application[0].$["android:usesCleartextTraffic"] = "true";
  fs.writeFileSync(manifestPath, new Builder().buildObject(manifest));
}

async function generateIosIcons() {
  const sharp = require("sharp");
  const iconSet = path.join(IOS_DIR, "App", "App", "Assets.xcassets", "AppIcon.appiconset");
  const contentsPath = path.join(iconSet, "Contents.json");
  if (!fs.existsSync(contentsPath)) throw new Error(`Capacitor did not create ${contentsPath}`);
  const contents = JSON.parse(fs.readFileSync(contentsPath, "utf8"));
  for (const image of contents.images || []) {
    if (!image.filename || !image.size) continue;
    const width = Number.parseFloat(image.size.split("x")[0]);
    const scale = Number.parseInt(String(image.scale || "1x"), 10);
    if (Number.isFinite(width) && Number.isFinite(scale)) {
      // The App Store refuses an icon with an alpha channel: flatten onto white.
      const size = Math.round(width * scale);
      await sharp(ICON_SOURCE).resize(size, size, { fit:"contain", background:{ r:255, g:255, b:255, alpha:1 } })
        .flatten({ background:"#ffffff" }).png().toFile(path.join(iconSet, image.filename));
    }
  }
  const splashSet = path.join(IOS_DIR, "App", "App", "Assets.xcassets", "Splash.imageset");
  for (const splash of filesBelow(splashSet).filter(file => path.extname(file).toLowerCase() === ".png")) {
    await writeSplash(splash);
  }
}

// Info.plist for the iPad app: iPad only, every orientation, Split View and Stage Manager (no UIRequiresFullScreen),
// the folder in the Files app, iCloud Drive › PenEcho, the ai.penecho.mobile:// URL scheme and the usage texts.
function configureIosInfo() {
  const plist = require("plist");
  const plistPath = path.join(IOS_DIR, "App", "App", "Info.plist");
  const info = plist.parse(fs.readFileSync(plistPath, "utf8"));
  const orientations = [
    "UIInterfaceOrientationPortrait",
    "UIInterfaceOrientationPortraitUpsideDown",
    "UIInterfaceOrientationLandscapeLeft",
    "UIInterfaceOrientationLandscapeRight",
  ];
  info.CFBundleDisplayName = "PenEcho";
  info.UIRequiredDeviceCapabilities = ["arm64"];
  info.UISupportedInterfaceOrientations = orientations;
  info["UISupportedInterfaceOrientations~ipad"] = orientations;
  delete info.UIRequiresFullScreen;
  // The window is made in code (SceneDelegate), so the storyboard entries are dropped.
  delete info.UIMainStoryboardFile;
  if (info.UIApplicationSceneManifest) {
    info.UIApplicationSceneManifest.UIApplicationSupportsMultipleScenes = false;
    for (const scene of info.UIApplicationSceneManifest.UISceneConfigurations?.UIWindowSceneSessionRoleApplication || []) {
      delete scene.UISceneStoryboardFile;
    }
  }
  // Files: the app's Documents folder shows as On My iPad › PenEcho and opens documents in place.
  info.UIFileSharingEnabled = true;
  info.LSSupportsOpeningDocumentsInPlace = true;
  // iCloud Drive › PenEcho.
  info.NSUbiquitousContainers = {
    "iCloud.ai.penecho.mobile": {
      NSUbiquitousContainerIsDocumentScopePublic: true,
      NSUbiquitousContainerName: "PenEcho",
      NSUbiquitousContainerSupportedFolderLevels: "Any",
    },
  };
  info.CFBundleURLTypes = [{
    CFBundleURLName: APP_ID,
    CFBundleURLSchemes: [APP_ID],
  }];
  // Documents PenEcho offers to open ("Open in PenEcho"); never the default app for them.
  info.CFBundleDocumentTypes = [{
    CFBundleTypeName: "Document",
    CFBundleTypeRole: "Viewer",
    LSHandlerRank: "Alternate",
    LSItemContentTypes: [
      "com.adobe.pdf", "public.plain-text", "net.daringfireball.markdown", "public.json", "public.html",
      "public.comma-separated-values-text", "org.openxmlformats.presentationml.presentation",
      "org.openxmlformats.wordprocessingml.document", "org.openxmlformats.spreadsheetml.sheet",
    ],
  }, {
    CFBundleTypeName: "Image",
    CFBundleTypeRole: "Viewer",
    LSHandlerRank: "Alternate",
    LSItemContentTypes: ["public.png", "public.jpeg", "public.heic", "public.heif", "org.webmproject.webp", "public.svg-image"],
  }];
  // iOS ends the app the moment these are used without a text (a file input offers Take Photo; Save Image adds to Photos).
  info.NSCameraUsageDescription = "PenEcho uses the camera when you choose to take a photo to put on a Canvas.";
  info.NSPhotoLibraryUsageDescription = "PenEcho opens the photos you choose so you can put them on a Canvas.";
  info.NSPhotoLibraryAddUsageDescription = "PenEcho saves the pictures you choose to save to your photo library.";
  info.ITSAppUsesNonExemptEncryption = false;
  // HTTPS only: no App Transport Security exceptions and no local-network access (the old typed-address shell used both).
  delete info.NSAppTransportSecurity;
  delete info.NSLocalNetworkUsageDescription;
  delete info.UIBackgroundModes;
  fs.writeFileSync(plistPath, plist.build(info));
}

// ---- web/ ---------------------------------------------------------------------------------------------------------
// web/ is what Capacitor packages. Once the iPad shell exists (app/index.html), web/ is rebuilt from it on every
// build: app/ copied as is, then the Canvas step. The Canvas step lives in canvas-runtime/assemble.js
// (`module.exports = ({ webDir, repoRoot }) => …`); it adds web/canvas/ and the runtime.
// Until app/ exists web/ is left alone (the older connect-to-a-server shell).
async function assembleWeb() {
  const webDir = path.join(MOBILE_ROOT, "web");
  const appDir = path.join(MOBILE_ROOT, "app");
  if (fs.existsSync(path.join(appDir, "index.html"))) {
    fs.rmSync(webDir, { recursive:true, force:true });
    fs.cpSync(appDir, webDir, { recursive:true });
    const canvasStep = path.join(MOBILE_ROOT, "canvas-runtime", "assemble.js");
    await require(canvasStep)({ webDir, repoRoot:ROOT });
    // A simulator build may point at a Cloud on this Mac; anything else keeps penecho.ai.
    const devCloud = String(process.env.PENECHO_IPAD_CLOUD || "");
    if (/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(devCloud)) {
      const configFile = path.join(webDir, "shared", "config.js");
      fs.writeFileSync(configFile, fs.readFileSync(configFile, "utf8").replace("export const DEV_CLOUD = '';", `export const DEV_CLOUD = '${devCloud}';`));
      console.log(`iPad shell talks to ${devCloud} (simulator build)`);
    }
  }
  ensureDir(webDir);
  fs.copyFileSync(ICON_SOURCE, path.join(webDir, "penecho-mark.png"));
}

async function ensurePlatform(platform) {
  await assembleWeb();
  const directory = path.join(MOBILE_ROOT, platform);
  if (!fs.existsSync(directory)) cap("add", platform);
  cap("sync", platform);
  return directory;
}

function copyArtifact(source, extension, suffix) {
  if (!fs.existsSync(source)) throw new Error(`Expected build artifact was not found: ${source}`);
  ensureDir(RELEASE_DIR);
  const target = path.join(RELEASE_DIR, `PenEcho-${APP_PACKAGE.version}-${suffix}.${extension}`);
  fs.copyFileSync(source, target);
  console.log(target);
}

// The iPad app has its own version line (App Store Connect app 6803557719 starts at 1.0.0), set in apps/mobile/package.json.
const IOS_VERSION = String(process.env.IOS_MARKETING_VERSION || require(path.join(MOBILE_ROOT, "package.json")).appVersion || APP_PACKAGE.version);

function iosBuildNumber() {
  const explicit = Number.parseInt(process.env.IOS_BUILD_NUMBER || process.env.GITHUB_RUN_NUMBER || "", 10);
  return Number.isSafeInteger(explicit) && explicit > 0 ? explicit : buildNumber(IOS_VERSION);
}

// The legacy Android shell connects to a server typed by the person: it needs the cleartext/navigation settings that the
// iPad configuration (capacitor.config.json) no longer has. They are added for the Android build only, then removed.
async function withAndroidConfig(work) {
  const configPath = path.join(MOBILE_ROOT, "capacitor.config.json");
  const original = fs.readFileSync(configPath, "utf8");
  const config = JSON.parse(original);
  config.server = { ...config.server, allowNavigation:["*"], cleartext:true };
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
  try { return await work(); }
  finally { fs.writeFileSync(configPath, original); }
}

async function buildAndroid() {
  await withAndroidConfig(async () => {
    const androidRoot = path.join(MOBILE_ROOT, "android");
    // A project made by an older Capacitor (7) cannot be synced by Capacitor 8: it is generated, so make it again.
    const settings = path.join(androidRoot, "variables.gradle");
    if (fs.existsSync(settings) && !/compileSdkVersion\s*=\s*3[6-9]|compileSdkVersion\s*=\s*[4-9]\d/.test(fs.readFileSync(settings, "utf8"))) {
      fs.rmSync(androidRoot, { recursive:true, force:true });
    }
    await ensurePlatform("android");
    await generateAndroidIcons();
    await configureAndroidNetwork();
    cap("sync", "android");
    const gradle = process.platform === "win32" ? "gradlew.bat" : "./gradlew";
    const signed = Boolean(process.env.ANDROID_SIGNING_STORE_FILE);
    const task = signed ? "assembleRelease" : "assembleDebug";
    const args = [
      `app:${task}`,
      "--no-daemon",
      `-Pandroid.injected.version.name=${APP_PACKAGE.version}`,
      `-Pandroid.injected.version.code=${buildNumber(APP_PACKAGE.version)}`,
    ];
    if (signed) {
      args.push(
        `-Pandroid.injected.signing.store.file=${process.env.ANDROID_SIGNING_STORE_FILE}`,
        `-Pandroid.injected.signing.store.password=${process.env.ANDROID_SIGNING_STORE_PASSWORD || ""}`,
        `-Pandroid.injected.signing.key.alias=${process.env.ANDROID_SIGNING_KEY_ALIAS || ""}`,
        `-Pandroid.injected.signing.key.password=${process.env.ANDROID_SIGNING_KEY_PASSWORD || ""}`,
      );
    }
    run(gradle, args, androidRoot);
    copyArtifact(
      path.join(androidRoot, "app", "build", "outputs", "apk", signed ? "release" : "debug", `app-${signed ? "release" : "debug"}.apk`),
      "apk",
      signed ? "android" : "android-debug",
    );
  });
}

// ---- iOS ----------------------------------------------------------------------------------------------------------

// How the archive is signed:
//   manual   APPLE_TEAM_ID + IOS_PROVISIONING_PROFILE_SPECIFIER (+ IOS_SIGNING_IDENTITY, default "Apple Distribution")
//            + IOS_SHARE_PROVISIONING_PROFILE_SPECIFIER for the Share extension (the same profile cannot serve both);
//   auto     Xcode's automatic signing with -allowProvisioningUpdates: the Apple ID signed in to Xcode, or an App Store
//            Connect API key (ASC_KEY_PATH, ASC_KEY_ID, ASC_ISSUER_ID). Used when IOS_SIGNING=auto, an API key is found, or
//            this Mac holds an "Apple Distribution" identity;
//   unsigned an archive with no signature (CI without secrets), packed as an unsigned IPA.
// IOS_SIGNING=manual|auto|unsigned forces one.
function iosSigning() {
  const teamId = String(process.env.APPLE_TEAM_ID || "").trim();
  const profile = String(process.env.IOS_PROVISIONING_PROFILE_SPECIFIER || "").trim();
  const shareProfile = String(process.env.IOS_SHARE_PROVISIONING_PROFILE_SPECIFIER || "").trim();
  const identity = String(process.env.IOS_SIGNING_IDENTITY || "Apple Distribution").trim();
  // An App Store Connect API key: ASC_KEY_PATH + ASC_KEY_ID + ASC_ISSUER_ID, or the names the release workflow uses
  // (APPLE_API_KEY_ID + APPLE_API_ISSUER, key file ~/.appstoreconnect/private_keys/AuthKey_<id>.p8).
  const keyId = process.env.ASC_KEY_ID || process.env.APPLE_API_KEY_ID || "";
  const keyPath = process.env.ASC_KEY_PATH || (keyId ? path.join(require("node:os").homedir(), ".appstoreconnect", "private_keys", `AuthKey_${keyId}.p8`) : "");
  const issuer = process.env.ASC_ISSUER_ID || process.env.APPLE_API_ISSUER || "";
  const apiKey = keyPath && fs.existsSync(keyPath) ? { path:keyPath, id:keyId, issuer } : null;
  if (apiKey && (!apiKey.id || !apiKey.issuer)) throw new Error("An App Store Connect API key needs its key id and issuer id (ASC_KEY_ID and ASC_ISSUER_ID).");
  const manualRequested = Boolean(profile || shareProfile || process.env.IOS_SIGNING_IDENTITY);
  let mode = String(process.env.IOS_SIGNING || "").trim().toLowerCase();
  if (!mode) {
    if (manualRequested) mode = "manual";
    else if (apiKey || hasDistributionIdentity()) mode = "auto";
    else mode = "unsigned";
  }
  if (!["manual", "auto", "unsigned"].includes(mode)) throw new Error("IOS_SIGNING must be manual, auto or unsigned.");
  if (mode === "manual" && (!teamId || !profile || !shareProfile || !identity)) {
    throw new Error("Manual iOS signing needs APPLE_TEAM_ID, IOS_PROVISIONING_PROFILE_SPECIFIER (the app), IOS_SHARE_PROVISIONING_PROFILE_SPECIFIER (the Share extension) and IOS_SIGNING_IDENTITY.");
  }
  return { mode, teamId: teamId || DEFAULT_TEAM, profile, shareProfile, identity, apiKey };
}

function hasDistributionIdentity() {
  const result = spawnSync("security", ["find-identity", "-v", "-p", "codesigning"], { encoding:"utf8" });
  return result.status === 0 && /Apple Distribution/.test(result.stdout || "");
}

// `xcodeproj` (the Ruby gem CocoaPods uses) edits the Xcode project. CocoaPods keeps its gems in its own GEM_HOME.
function xcodeprojGemHome() {
  const probe = home => spawnSync(rubyBin(), ["-e", 'require "xcodeproj"'], { env:{ ...process.env, GEM_HOME:home }, stdio:"ignore" }).status === 0;
  if (process.env.XCODEPROJ_GEM_HOME) return process.env.XCODEPROJ_GEM_HOME;
  const candidates = [process.env.GEM_HOME || ""];
  const pod = spawnSync("which", ["pod"], { encoding:"utf8" }).stdout.trim();
  if (pod) {
    const wrapper = fs.readFileSync(fs.realpathSync(pod), "utf8");
    const match = wrapper.match(/GEM_HOME="([^"]+)"/);
    if (match) candidates.push(match[1]);
    candidates.push(path.resolve(path.dirname(fs.realpathSync(pod)), ".."));
  }
  for (const home of candidates) if (home && probe(home)) return home;
  throw new Error('The Ruby gem "xcodeproj" is needed to configure the Xcode project. Install CocoaPods (brew install cocoapods) or set XCODEPROJ_GEM_HOME.');
}

function rubyBin() {
  for (const candidate of ["/opt/homebrew/opt/ruby/bin/ruby", "/usr/local/opt/ruby/bin/ruby", "ruby"]) {
    if (candidate === "ruby" || fs.existsSync(candidate)) return candidate;
  }
  return "ruby";
}

function copyNativeSources() {
  const app = path.join(IOS_DIR, "App", "App");
  for (const name of ["AppDelegate.swift", "SceneDelegate.swift", "PenEchoViewController.swift", "App.entitlements", "PrivacyInfo.xcprivacy"]) {
    fs.copyFileSync(path.join(NATIVE_IOS, "App", name), path.join(app, name));
  }
  const share = path.join(IOS_DIR, "App", "ShareExtension");
  ensureDir(share);
  for (const name of fs.readdirSync(path.join(NATIVE_IOS, "ShareExtension"))) {
    fs.copyFileSync(path.join(NATIVE_IOS, "ShareExtension", name), path.join(share, name));
  }
}

// Creates ios/ if needed and makes it the PenEcho iPad project. Safe to run again.
async function prepareIos(signing) {
  await assembleWeb();
  // A project from Capacitor 7 (CocoaPods, no CapApp-SPM) cannot be synced by Capacitor 8: it is generated, so make it again.
  if (fs.existsSync(IOS_DIR) && !fs.existsSync(path.join(IOS_DIR, "App", "CapApp-SPM"))) fs.rmSync(IOS_DIR, { recursive:true, force:true });
  if (!fs.existsSync(IOS_DIR)) cap("add", "ios");
  copyNativeSources();
  const options = {
    projectPath:IOS_PROJECT,
    team:signing.teamId,
    version:IOS_VERSION,
    build:String(iosBuildNumber()),
    signing:signing.mode,
    identity:signing.identity,
    appProfile:signing.profile,
    shareProfile:signing.shareProfile,
  };
  run(rubyBin(), [path.join(NATIVE_IOS, "configure-project.rb"), JSON.stringify(options)], MOBILE_ROOT, { GEM_HOME:xcodeprojGemHome() });
  await generateIosIcons();
  configureIosInfo();
  cap("sync", "ios");
  // Capacitor 8 generates CapApp-SPM with .iOS(.v17); lower to .v16 so iPadOS 16+ devices are supported.
  const spmPath = path.join(IOS_DIR, "App", "CapApp-SPM", "Package.swift");
  if (fs.existsSync(spmPath)) {
    const spm = fs.readFileSync(spmPath, "utf8");
    const patched = spm.replace(/\.iOS\(\.v1[78]\)/g, ".iOS(.v16)");
    if (patched !== spm) fs.writeFileSync(spmPath, patched);
  }
}

function xcodebuildArgs(signing) {
  const args = process.env.IOS_BUILD_VERBOSE ? [] : ["-quiet"];
  if (signing.mode === "auto") {
    args.push("-allowProvisioningUpdates");
    if (signing.apiKey) {
      args.push("-authenticationKeyPath", signing.apiKey.path, "-authenticationKeyID", signing.apiKey.id, "-authenticationKeyIssuerID", signing.apiKey.issuer);
    }
  }
  return args;
}

async function buildIos() {
  const signing = iosSigning();
  await prepareIos(signing);
  const archiveRoot = path.join(RELEASE_DIR, "ios", "PenEcho.xcarchive");
  fs.rmSync(archiveRoot, { recursive:true, force:true });
  const archiveArgs = [
    "archive",
    "-project", IOS_PROJECT,
    "-scheme", "App",
    "-configuration", "Release",
    "-sdk", "iphoneos",
    "-destination", "generic/platform=iOS",
    "-archivePath", archiveRoot,
    `MARKETING_VERSION=${IOS_VERSION}`,
    `CURRENT_PROJECT_VERSION=${iosBuildNumber()}`,
    ...xcodebuildArgs(signing),
  ];
  if (signing.mode === "unsigned") {
    archiveArgs.push("CODE_SIGNING_ALLOWED=NO", "CODE_SIGNING_REQUIRED=NO", "CODE_SIGN_IDENTITY=");
  }
  run("xcodebuild", archiveArgs, MOBILE_ROOT);

  if (signing.mode !== "unsigned") {
    const exportRoot = path.join(RELEASE_DIR, "ios", "export");
    const exportOptionsPath = path.join(RELEASE_DIR, "ios", "ExportOptions.plist");
    fs.rmSync(exportRoot, { recursive:true, force:true });
    ensureDir(exportRoot);
    const exportMethod = String(process.env.IOS_EXPORT_METHOD || "app-store-connect").trim();
    const exportOptions = {
      method:exportMethod,
      // IOS_UPLOAD=1 sends the build to App Store Connect (TestFlight) instead of writing an .ipa.
      destination:process.env.IOS_UPLOAD === "1" ? "upload" : "export",
      teamID:signing.teamId,
      manageAppVersionAndBuildNumber:false,
      stripSwiftSymbols:true,
      uploadSymbols:exportMethod === "app-store-connect",
    };
    if (signing.mode === "manual") {
      Object.assign(exportOptions, {
        signingStyle:"manual",
        signingCertificate:signing.identity,
        provisioningProfiles:{ [APP_ID]:signing.profile, [`${APP_ID}.share`]:signing.shareProfile },
      });
    } else {
      exportOptions.signingStyle = "automatic";
    }
    fs.writeFileSync(exportOptionsPath, require("plist").build(exportOptions));
    run("xcodebuild", [
      "-exportArchive",
      "-archivePath", archiveRoot,
      "-exportPath", exportRoot,
      "-exportOptionsPlist", exportOptionsPath,
      ...xcodebuildArgs(signing),
    ], MOBILE_ROOT);
    if (process.env.IOS_UPLOAD === "1") return console.log(`Uploaded ${IOS_VERSION} (${iosBuildNumber()}) to App Store Connect; it appears in TestFlight after Apple processes it.`);
    const exported = filesBelow(exportRoot).find(file => path.extname(file).toLowerCase() === ".ipa");
    if (!exported) throw new Error("Xcode export succeeded without producing an IPA.");
    copyArtifact(exported, "ipa", "ios");
    return;
  }

  const appPath = path.join(archiveRoot, "Products", "Applications", "PenEcho.app");
  const payloadRoot = path.join(RELEASE_DIR, "ios", "Payload");
  fs.rmSync(payloadRoot, { recursive:true, force:true });
  ensureDir(payloadRoot);
  fs.cpSync(appPath, path.join(payloadRoot, "PenEcho.app"), { recursive:true });
  const ipa = path.join(RELEASE_DIR, `PenEcho-${APP_PACKAGE.version}-ios-unsigned.ipa`);
  fs.rmSync(ipa, { force:true });
  run("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", "Payload", ipa], path.join(RELEASE_DIR, "ios"));
  console.log(ipa);
}

// ---- iPad simulator -----------------------------------------------------------------------------------------------

function simctl(...args) {
  const result = spawnSync("xcrun", ["simctl", ...args], { encoding:"utf8" });
  return result;
}

// The simulator to use: IOS_SIM_UDID, or the available device named IOS_SIM_DEVICE (default "iPad Pro 13-inch (M5)").
function findSimulator() {
  const list = JSON.parse(simctl("list", "devices", "available", "-j").stdout || "{}").devices || {};
  const devices = Object.values(list).flat();
  const udid = String(process.env.IOS_SIM_UDID || "").trim();
  if (udid) {
    const match = devices.find(device => device.udid === udid);
    if (!match) throw new Error(`No available simulator has the id ${udid}.`);
    return match;
  }
  const name = String(process.env.IOS_SIM_DEVICE || "iPad Pro 13-inch (M5)").trim();
  const match = devices.find(device => device.name === name);
  if (!match) throw new Error(`No available simulator is named "${name}". Run "xcrun simctl list devices available".`);
  return match;
}

// Builds the Debug app for the iPad simulator, installs it and launches it. `--test-page` also puts the native test
// page into the app and opens it (debug builds only; the page is never part of web/ or of a release build).
async function buildSimulator(options) {
  const signing = { mode:"unsigned", teamId:DEFAULT_TEAM, profile:"", shareProfile:"", identity:"", apiKey:null };
  await prepareIos(signing);
  if (options.testPage) {
    const publicDir = path.join(IOS_DIR, "App", "App", "public");
    fs.copyFileSync(path.join(NATIVE_IOS, "test", "native-test.html"), path.join(publicDir, "native-test.html"));
  }
  const device = findSimulator();
  const derivedData = path.join(IOS_DIR, "build");
  run("xcodebuild", [
    "build",
    ...xcodebuildArgs(signing),
    "-project", IOS_PROJECT,
    "-scheme", "App",
    "-configuration", "Debug",
    "-sdk", "iphonesimulator",
    "-destination", `id=${device.udid}`,
    "-derivedDataPath", derivedData,
    `MARKETING_VERSION=${IOS_VERSION}`,
    `CURRENT_PROJECT_VERSION=${iosBuildNumber()}`,
    // Ad hoc signature that carries the entitlements (App Group, iCloud, Sign in with Apple, push) into the simulator.
    "CODE_SIGNING_ALLOWED=YES", "CODE_SIGN_IDENTITY=-", "CODE_SIGN_STYLE=Manual", "DEVELOPMENT_TEAM=", "PROVISIONING_PROFILE_SPECIFIER=",
  ], MOBILE_ROOT);
  const appPath = path.join(derivedData, "Build", "Products", "Debug-iphonesimulator", "PenEcho.app");
  if (!fs.existsSync(appPath)) throw new Error(`Simulator build did not produce ${appPath}`);
  if (device.state !== "Booted") {
    const boot = simctl("boot", device.udid);
    if (boot.status !== 0 && !/current state: Booted/.test(boot.stderr || "")) throw new Error(`Could not boot ${device.name}: ${boot.stderr}`);
    simctl("bootstatus", device.udid, "-b");
  }
  spawnSync("open", ["-g", "-a", "Simulator", "--args", "-CurrentDeviceUDID", device.udid]);
  const install = simctl("install", device.udid, appPath);
  if (install.status !== 0) throw new Error(`Could not install the app: ${install.stderr}`);
  const launchArgs = ["launch", "--terminate-running-process", device.udid, APP_ID];
  if (options.testPage) launchArgs.push("-PenEchoStartPath", "native-test.html");
  const launched = simctl(...launchArgs);
  if (launched.status !== 0) throw new Error(`Could not launch the app: ${launched.stderr}`);
  console.log(`${device.name} (${device.udid}): ${launched.stdout.trim()}`);
  console.log(appPath);
}

const target = process.argv[2];
if (require.main === module) Promise.resolve().then(async () => {
  if (target === "web") {
    await assembleWeb();
    return console.log(path.join(MOBILE_ROOT, "web"));
  }
  if (target === "android") return buildAndroid();
  if (target === "ios") return buildIos();
  if (target === "sim") return buildSimulator({ testPage:process.argv.includes("--test-page") });
  return fail(`usage: node ${path.relative(ROOT, __filename)} <web|android|ios|sim> [--test-page]`);
}).catch(error => {
  console.error(error.stack || error.message);
  process.exitCode = 1;
});
