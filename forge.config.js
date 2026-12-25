"use strict";

const path = require("node:path");
const pkg = require("./package.json");
const desktopTools = require("./apps/desktop/packaging/package.json");
const legacyFlags = require("./modules/projects/legacy-flags.js");

const ROOT = __dirname;
const ICON = path.join(ROOT, "assets", "icons", "penecho");
const DESKTOP_TOOLS = path.join(ROOT, "apps/desktop/packaging");
const ELECTRON_VERSION = desktopTools.devDependencies.electron;
const DESKTOP_VERSION = pkg.config.desktopVersion;
const desktopModule = name => {
  try {
    return require.resolve(name, { paths:[DESKTOP_TOOLS] });
  } catch (error) {
    if (error && error.code === "MODULE_NOT_FOUND") {
      throw new Error(`Desktop build dependencies are missing. Run "npm run desktop:deps" before packaging. (${name})`);
    }
    throw error;
  }
};
const appleApiNotarization = process.env.APPLE_API_KEY_PATH && process.env.APPLE_API_KEY_ID && process.env.APPLE_API_ISSUER ? {
  appleApiKey:process.env.APPLE_API_KEY_PATH,
  appleApiKeyId:process.env.APPLE_API_KEY_ID,
  appleApiIssuer:process.env.APPLE_API_ISSUER,
} : null, appleIdNotarization = process.env.APPLE_ID && process.env.APPLE_APP_SPECIFIC_PASSWORD && process.env.APPLE_TEAM_ID ? {
  appleId:process.env.APPLE_ID,
  appleIdPassword:process.env.APPLE_APP_SPECIFIC_PASSWORD,
  teamId:process.env.APPLE_TEAM_ID,
} : null, appleNotarization = process.env.MAC_CODESIGN_IDENTITY && (appleApiNotarization || appleIdNotarization),
  hasWindowsCertificate = Boolean(process.env.WINDOWS_CERTIFICATE_FILE && process.env.WINDOWS_CERTIFICATE_PASSWORD),
  macEntitlements = path.join(DESKTOP_TOOLS, "entitlements.mac.plist");
const windowsSigning = hasWindowsCertificate ? {
  certificateFile:process.env.WINDOWS_CERTIFICATE_FILE,
  certificatePassword:process.env.WINDOWS_CERTIFICATE_PASSWORD,
  timestampServer:process.env.WINDOWS_TIMESTAMP_SERVER || "http://timestamp.digicert.com",
  hashes:["sha256"],
  description:"PenEcho",
  website:"https://github.com/penecho/penecho",
} : null;
const macSigning = process.env.MAC_CODESIGN_IDENTITY ? {
  identity:process.env.MAC_CODESIGN_IDENTITY,
  optionsForFile:() => ({
    hardenedRuntime:true,
    entitlements:macEntitlements,
  }),
} : {
  // Sign the complete bundle even when Developer ID credentials are unavailable.
  // Electron's linker signature only covers its main executable and Gatekeeper
  // rejects the resulting quarantined app as damaged.
  identity:"-",
  identityValidation:false,
  optionsForFile:() => ({
    hardenedRuntime:false,
    entitlements:macEntitlements,
  }),
  preAutoEntitlements:false,
  preEmbedProvisioningProfile:false,
};

module.exports = {
  packagerConfig: {
    name:"PenEcho",
    executableName:"PenEcho",
    appVersion:DESKTOP_VERSION,
    buildVersion:DESKTOP_VERSION,
    icon:ICON,
    // Unpack native binaries and files that external agents run or read directly.
    asar:{ unpack:"**/{node_modules/{sharp,@img,@vscode}/**/*,modules/browser/browser-call.js,modules/agents/orch-call.js,modules/bots/extension.js,packages/plugin-sdk/*,public/lines/{ppt/*-sheet.jpg,ui-templates/{*.html,media/*.webp}}}", unpackDir:"plugins" },
    prune:true,
    appBundleId:"app.penecho.desktop",
    appCategoryType:"public.app-category.productivity",
    appCopyright:`Copyright © ${new Date().getFullYear()} PenEcho contributors`,
    extendInfo:{
      CFBundleDisplayName:"PenEcho",
      CFBundleName:"PenEcho",
      NSHumanReadableCopyright:`Copyright © ${new Date().getFullYear()} PenEcho contributors`,
    },
    osxSign:macSigning,
    ...(appleNotarization ? {
      osxNotarize:appleNotarization,
    } : {}),
    ...(windowsSigning ? {
      windowsSign:windowsSigning,
    } : {}),
    ignore:[
      /^\/\./,
      // Hidden folders anywhere outside node_modules: a browser profile left in proto/ (History, Cookies) was taken into a local build (PE-692).
      /^\/(?!node_modules\/).*\/\./,
      // What libraries bring for the people who work on them: build caches, source maps, type descriptions, TypeScript sources.
      /^\/node_modules\/\.cache(?:\/|$)/,
      /^\/node_modules\/.+\.(?:map|tsx?|[cm]ts|flow)$/,
      // Everything at the top that the app never reads: tests, tools, prototypes, local working data and notes.
      /^\/(?!(?:apps|assets|docs|modules|node_modules|packages|plugins|public|skills|src)(?:\/|$)|(?:cli|server)\.js$|package\.json$|LICENSE|NOTICE|README\.md$|TRADEMARKS\.md$|COMMERCIAL-LICENSE\.md$)[^/]+/,
      // Of the brand files only the window icon; of the documents only what the app hands to agents.
      /^\/assets\/(?!icons(?:\/|$)).+/,
      /^\/assets\/icons\/(?!penecho\.png$).+/,
      /^\/docs\/(?!(?:mcp-setup\.md|mcp-agent-instructions\.md)$).+/,
      // The pages come built, in public/build. Two scripts that a Widget loads are served from their source.
      /^\/apps\/(?:mobile|desktop\/packaging|cli\/windows)(?:\/|$)/,
      /^\/apps\/web\/(?!widget-host(?:\/|$)).+/,
      /^\/apps\/web\/widget-host\/(?!(?:scene-runtime|visual-explainer-runtime)\.js$).+/,
      /^\/public\/build\/.+\.map$/,
      /^\/public\/plugins\/private(?:\/|$)/,
      // The Personal agent is paused (legacy-flags.js personalAgent:false): its files stay in the folder but are not packed into the app.
      ...(legacyFlags.personalAgent === true ? [] : [/^\/modules\/personal(?:\/|$)/]),
    ],
  },
  rebuildConfig:{ force:true },
  hooks:{
    // The app never builds its own pages: they are built once, without the maps, before anything is packed.
    generateAssets:async () => {
      const { status } = require("node:child_process").spawnSync(process.execPath, [path.join(ROOT, "tooling/build/web.cjs"), "--release"], { cwd:ROOT, stdio:"inherit", env:{ ...process.env, ELECTRON_RUN_AS_NODE:"1" }, windowsHide:true });
      if (status) throw new Error("The page files could not be built.");
    },
    readPackageJson:(_forgeConfig, packageJson) => ({
      ...packageJson,
      version:DESKTOP_VERSION,
      devDependencies:{ ...packageJson.devDependencies, electron:ELECTRON_VERSION },
    }),
  },
  makers:[
    {
      name:desktopModule("@electron-forge/maker-dmg"),
      platforms:["darwin"],
      config:{
        name:`PenEcho-${DESKTOP_VERSION}`,
        title:"PenEcho",
        icon:`${ICON}.icns`,
        overwrite:true,
      },
    },
    {
      name:desktopModule("@electron-forge/maker-zip"),
      platforms:["darwin"],
      config:{},
    },
    {
      name:desktopModule("@electron-forge/maker-squirrel"),
      platforms:["win32"],
      config:{
        name:"penecho",
        authors:"PenEcho contributors",
        description:pkg.description,
        exe:"PenEcho.exe",
        setupExe:`PenEcho-Setup-${DESKTOP_VERSION}-win-x64.exe`,
        setupIcon:`${ICON}.ico`,
        loadingGif:path.join(ROOT, "assets", "icons", "penecho-install.gif"),
        // Avoid invoking rcedit through Wine during cross-platform builds.
        // The installed app and Setup.exe still use the PenEcho icon.
        skipUpdateIcon:true,
        iconUrl:`https://github.com/penecho/penecho/releases/download/v${DESKTOP_VERSION}/penecho.ico`,
        noMsi:true,
        ...(windowsSigning ? { windowsSign:windowsSigning } : {}),
      },
    },
  ],
};
