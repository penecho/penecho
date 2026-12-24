"use strict";
// Shared helpers for PenEcho's interactive embedded browser:
// - Compact accessibility-tree snapshot formatting (Codex/Claude style [ref=eN])
// - In-page DOM accessibility fallback when CDP debugger is detached (e.g. user opened DevTools)
// - URL/search normalization for the embedded address bar
// - Cross-platform Chrome / Edge / Brave / Chromium discovery & native 无痕 (Incognito/InPrivate) launch
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const INTERACTIVE_ROLES = new Set([
  "button", "link", "textbox", "searchbox", "combobox", "listbox", "option",
  "checkbox", "radio", "switch", "tab", "menuitem", "menuitemcheckbox", "menuitemradio",
  "slider", "spinbutton", "treeitem", "gridcell", "row",
]);
const LANDMARK_ROLES = new Set([
  "heading", "navigation", "main", "banner", "contentinfo", "complementary",
  "form", "region", "dialog", "alertdialog", "alert", "status", "table", "list", "img",
]);
const SKIP_ROLES = new Set([
  "none", "presentation", "generic", "GenericContainer", "InlineTextBox", "LineBreak", "LayoutTable", "LayoutTableRow", "LayoutTableCell",
]);

function clip(value, max = 240) {
  const clean = String(value ?? "").replace(/\s+/g, " ").trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

function propValue(node, name) {
  const list = Array.isArray(node?.properties) ? node.properties : [];
  const found = list.find(p => p?.name === name);
  return found?.value?.value;
}

function formatAccessibilitySnapshot(rawNodes, {
  url = "",
  title = "",
  maxChars = 16000,
  maxRefs = 250,
} = {}) {
  const nodes = Array.isArray(rawNodes) ? rawNodes : [];
  const byId = new Map();
  for (const n of nodes) {
    if (n && n.nodeId !== undefined) byId.set(String(n.nodeId), n);
  }
  const refMap = {};
  const lines = [];
  if (url || title) lines.push(`[page] ${title ? `${clip(title, 160)} — ` : ""}${clip(url, 500)}`);
  let refSeq = 0;
  let totalChars = lines.join("\n").length;
  let truncated = false;

  function appendLine(line) {
    if (totalChars + line.length + 1 > maxChars) {
      truncated = true;
      return false;
    }
    lines.push(line);
    totalChars += line.length + 1;
    return true;
  }

  function visit(nodeId, depth) {
    if (truncated || depth > 24) return;
    const node = byId.get(String(nodeId));
    if (!node) return;
    const role = String(node.role?.value || "");
    const name = clip(node.name?.value || "", 160);
    const val = node.value?.value !== undefined ? clip(node.value.value, 120) : "";
    const ignored = Boolean(node.ignored);
    const interactive = !ignored && INTERACTIVE_ROLES.has(role);
    const landmark = !ignored && LANDMARK_ROLES.has(role);
    const isText = !ignored && role === "StaticText" && Boolean(name);
    const emit = interactive || (landmark && (name || role === "dialog" || role === "alertdialog" || role === "alert" || role === "form")) || isText;

    let nextDepth = depth;
    if (emit) {
      const attrs = [];
      let ref = "";
      if (interactive && node.backendDOMNodeId && refSeq < maxRefs) {
        ref = `e${++refSeq}`;
        refMap[ref] = { backendDOMNodeId:Number(node.backendDOMNodeId), role, name };
        attrs.push(`ref=${ref}`);
      }
      if (val && val !== name) attrs.push(`value=${JSON.stringify(val)}`);
      const checked = propValue(node, "checked");
      if (checked === true || checked === "true" || checked === "mixed") attrs.push(`checked=${checked}`);
      const selected = propValue(node, "selected");
      if (selected === true) attrs.push("selected");
      const expanded = propValue(node, "expanded");
      if (typeof expanded === "boolean") attrs.push(expanded ? "expanded" : "collapsed");
      const disabled = propValue(node, "disabled");
      if (disabled === true) attrs.push("disabled");
      const focused = propValue(node, "focused");
      if (focused === true) attrs.push("focused");
      const level = propValue(node, "level");
      if (role === "heading" && Number.isFinite(Number(level))) attrs.push(`level=${level}`);

      const indent = "  ".repeat(Math.min(depth, 8));
      const label = isText
        ? `${indent}- text: ${JSON.stringify(name)}`
        : `${indent}- ${role}${name ? ` ${JSON.stringify(name)}` : ""}${attrs.length ? ` [${attrs.join(" ")}]` : ""}`;
      if (!appendLine(label)) return;
      if (!isText) nextDepth = depth + 1;
    } else if (!SKIP_ROLES.has(role) && role !== "RootWebArea" && !ignored) {
      nextDepth = depth;
    }

    const children = Array.isArray(node.childIds) ? node.childIds : [];
    for (const childId of children) {
      if (truncated) break;
      visit(childId, nextDepth);
    }
  }

  const root = nodes.find(n => n && (n.role?.value === "RootWebArea" || !n.parentId)) || nodes[0];
  if (root) visit(root.nodeId, 0);
  if (truncated) lines.push("… (snapshot truncated; pass a larger maxChars or inspect a narrower area)");
  return { snapshot:lines.join("\n"), refs:refMap, refCount:refSeq, truncated };
}

// In-page DOM fallback snapshotter (produces the same [ref=eN] format when CDP debugger is unavailable).
function domSnapshotScript({ maxChars = 16000, maxRefs = 250 } = {}) {
  return `(() => {
    const MAX_CHARS = ${Math.max(1000, Math.min(65536, Number(maxChars) || 16000))};
    const MAX_REFS = ${Math.max(20, Math.min(500, Number(maxRefs) || 250))};
    const prev = document.querySelectorAll('[data-penecho-ref]');
    for (const el of prev) el.removeAttribute('data-penecho-ref');
    const INTERACTIVE = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[role="searchbox"],[role="combobox"],[role="checkbox"],[role="radio"],[role="switch"],[role="tab"],[role="menuitem"],[contenteditable="true"],[contenteditable=""]';
    const HEADINGS = 'h1,h2,h3,h4,h5,h6,[role="heading"],[role="dialog"],[role="alertdialog"],[role="alert"]';
    const visible = el => {
      if (!el || el.nodeType !== 1) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const clip = (v, n = 160) => { const s = String(v || '').replace(/\\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
    const roleOf = el => {
      const explicit = el.getAttribute('role');
      if (explicit) return explicit;
      const tag = el.tagName.toLowerCase();
      if (tag === 'a') return 'link';
      if (tag === 'button') return 'button';
      if (tag === 'textarea') return 'textbox';
      if (tag === 'select') return 'combobox';
      if (/^h[1-6]$/.test(tag)) return 'heading';
      if (tag === 'input') {
        const t = (el.type || 'text').toLowerCase();
        if (['button', 'submit', 'reset'].includes(t)) return 'button';
        if (t === 'checkbox') return 'checkbox';
        if (t === 'radio') return 'radio';
        if (t === 'search') return 'searchbox';
        return 'textbox';
      }
      if (el.isContentEditable) return 'textbox';
      return tag;
    };
    const labelOf = el => {
      const aria = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt');
      if (aria) return clip(aria);
      if (el.id) {
        const lab = document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
        if (lab) return clip(lab.innerText);
      }
      return clip(el.innerText || el.textContent || el.value || '');
    };
    const lines = ['[page] ' + (document.title ? clip(document.title, 160) + ' — ' : '') + clip(location.href, 500)];
    let chars = lines[0].length, seq = 0, truncated = false;
    const refs = {};
    const seen = new Set();
    const nodes = document.querySelectorAll(INTERACTIVE + ',' + HEADINGS);
    for (const el of nodes) {
      if (seen.has(el) || !visible(el)) continue;
      seen.add(el);
      const isInteractive = el.matches(INTERACTIVE);
      const role = roleOf(el);
      const name = labelOf(el);
      const attrs = [];
      if (isInteractive && seq < MAX_REFS) {
        const ref = 'e' + (++seq);
        el.setAttribute('data-penecho-ref', ref);
        refs[ref] = { role, name };
        attrs.push('ref=' + ref);
      }
      if ('value' in el && el.tagName !== 'BUTTON' && el.type !== 'password' && el.value) {
        const v = clip(el.value, 100);
        if (v && v !== name) attrs.push('value=' + JSON.stringify(v));
      }
      if (el.checked === true) attrs.push('checked=true');
      if (el.disabled === true) attrs.push('disabled');
      if (document.activeElement === el) attrs.push('focused');
      const line = '- ' + role + (name ? ' ' + JSON.stringify(name) : '') + (attrs.length ? ' [' + attrs.join(' ') + ']' : '');
      if (chars + line.length + 1 > MAX_CHARS) { truncated = true; break; }
      lines.push(line);
      chars += line.length + 1;
    }
    const bodyText = clip(document.body?.innerText || '', Math.max(0, Math.min(3000, MAX_CHARS - chars - 40)));
    if (bodyText && lines.length < 40) lines.push('', '[text] ' + bodyText);
    if (truncated) lines.push('… (snapshot truncated)');
    return { url:String(location.href || ''), title:String(document.title || ''), snapshot:lines.join('\\n'), refs, refCount:seq, truncated };
  })()`;
}

// Turns address-bar input ("example.com", "localhost:3000", "https://...", or a search query) into a URL.
function normalizeNavUrl(raw) {
  const value = String(raw || "").trim();
  if (!value) return "about:blank";
  if (/^(?:https?|file|about|data):/i.test(value)) {
    try { return new URL(value).href; } catch { /* Fall through. */ }
  }
  if (/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|(?:\d{1,3}\.){3}\d{1,3})(?::\d+)?(?:[/?#].*)?$/i.test(value)) {
    try { return new URL(`http://${value}`).href; } catch { /* Fall through. */ }
  }
  if (!/\s/.test(value) && /^[a-z0-9.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i.test(value)) {
    try { return new URL(`https://${value}`).href; } catch { /* Fall through. */ }
  }
  return `https://www.google.com/search?q=${encodeURIComponent(value)}`;
}

function isRegularFile(file) {
  try { return Boolean(file) && fs.statSync(file).isFile(); } catch { return false; }
}

function detectInstalledBrowsers(env = process.env, platform = process.platform, existsFn = isRegularFile) {
  const home = env.HOME || env.USERPROFILE || os.homedir();
  const mac = name => [
    `/Applications/${name}.app/Contents/MacOS/${name}`,
    home ? path.join(home, `Applications/${name}.app/Contents/MacOS/${name}`) : "",
  ].filter(Boolean);
  const win = (...parts) => [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA]
    .filter(Boolean)
    .map(root => path.join(root, ...parts));
  const linux = names => names.flatMap(name => [`/usr/bin/${name}`, `/usr/local/bin/${name}`, `/snap/bin/${name}`]);

  const specs = [
    {
      id:"chrome",
      name:"Google Chrome",
      incognitoFlag:"--incognito",
      candidates:[
        env.CHROME_PATH,
        ...(platform === "darwin" ? mac("Google Chrome") : []),
        ...(platform === "win32" ? win("Google", "Chrome", "Application", "chrome.exe") : []),
        ...(platform === "linux" ? linux(["google-chrome", "google-chrome-stable"]) : []),
      ],
    },
    {
      id:"edge",
      name:"Microsoft Edge",
      incognitoFlag:"--inprivate",
      candidates:[
        env.EDGE_PATH,
        ...(platform === "darwin" ? mac("Microsoft Edge") : []),
        ...(platform === "win32" ? win("Microsoft", "Edge", "Application", "msedge.exe") : []),
        ...(platform === "linux" ? linux(["microsoft-edge", "microsoft-edge-stable"]) : []),
      ],
    },
    {
      id:"brave",
      name:"Brave",
      incognitoFlag:"--incognito",
      candidates:[
        ...(platform === "darwin" ? mac("Brave Browser") : []),
        ...(platform === "win32" ? win("BraveSoftware", "Brave-Browser", "Application", "brave.exe") : []),
        ...(platform === "linux" ? linux(["brave-browser"]) : []),
      ],
    },
    {
      id:"chromium",
      name:"Chromium",
      incognitoFlag:"--incognito",
      candidates:[
        ...(platform === "darwin" ? mac("Chromium") : []),
        ...(platform === "linux" ? linux(["chromium", "chromium-browser"]) : []),
      ],
    },
  ];

  const found = [];
  for (const spec of specs) {
    const executable = spec.candidates.find(candidate => candidate && existsFn(candidate)) || "";
    if (executable) found.push({ id:spec.id, name:spec.name, incognitoFlag:spec.incognitoFlag, path:executable });
  }
  return found;
}

// Opens a real Google Chrome or Microsoft Edge window (normal signed-in profile or 无痕/Incognito).
function launchExternalBrowser({
  browser = "auto",
  url = "",
  incognito = false,
  env = process.env,
  platform = process.platform,
  existsFn = isRegularFile,
  spawnFn = spawn,
} = {}) {
  const installed = detectInstalledBrowsers(env, platform, existsFn);
  const wanted = String(browser || "auto").toLowerCase();
  let chosen = null;
  if (wanted === "auto" || wanted === "system" || !wanted) {
    chosen = installed.find(b => b.id === "chrome") || installed.find(b => b.id === "edge") || installed[0] || null;
  } else {
    chosen = installed.find(b => b.id === wanted) || null;
  }
  if (!chosen) {
    const label = wanted === "chrome" ? "Google Chrome" : wanted === "edge" ? "Microsoft Edge" : "Chrome or Edge";
    const err = new Error(`${label} is not installed on this computer.`);
    err.code = "BROWSER_NOT_INSTALLED";
    err.status = 404;
    throw err;
  }
  const safeUrl = url && /^(?:https?|about):/i.test(String(url).trim()) ? String(url).trim() : "";
  const args = [
    ...(platform === "win32" ? ["--do-not-de-elevate"] : []),
    ...(incognito ? [chosen.incognitoFlag, "--new-window"] : []),
    ...(safeUrl ? [safeUrl] : []),
  ];
  // Chrome/Edge are GUI apps; detached + unref lets the user keep and close the window freely.
  const child = spawnFn(chosen.path, args, {
    detached:true,
    stdio:"ignore",
    windowsHide:false,
  });
  child.on?.("error", () => {});
  child.unref?.();
  return {
    ok:true,
    browser:chosen.id,
    name:chosen.name,
    incognito:Boolean(incognito),
    url:safeUrl || "about:blank",
    args,
  };
}

// Opens a real Google Chrome (--incognito) or Microsoft Edge (--inprivate) 无痕 window.
function launchExternalIncognito(options = {}) {
  return launchExternalBrowser({ ...options, incognito:true });
}

module.exports = {
  formatAccessibilitySnapshot,
  domSnapshotScript,
  normalizeNavUrl,
  detectInstalledBrowsers,
  launchExternalBrowser,
  launchExternalIncognito,
};
