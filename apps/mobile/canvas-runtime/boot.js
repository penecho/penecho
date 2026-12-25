import { bearer, cloudBase, signInWithWeb } from "../shared/cloud.js";
import { canvasPath, digest, readTarget, shellURL } from "./context.js";
import { localCanvases } from "./local.js";
import { canvasAPI } from "./api.js";
import { installTransport } from "./transport.js";
import { mountIPadCanvasUI } from "./side-panel.js";

const search = new URLSearchParams(location.search);
const back = shellURL(search);
const assetFetch = window.fetch.bind(window);

function bootError(error) {
  const banner = document.createElement("div");
  banner.className = "project-lines-error";
  banner.setAttribute("role", "alert");
  const message = document.createElement("span");
  message.textContent = `Canvas could not open. ${error.message}`;
  const link = Object.assign(document.createElement("a"), { href:back, textContent:"Back to PenEcho" });
  banner.append(message, link);
  document.body.append(banner);
}

async function loadScript(placeholder) {
  const script = document.createElement("script");
  for (const { name, value } of placeholder.attributes) {
    if (!["type", "data-src", "defer"].includes(name)) script.setAttribute(name, value);
  }
  script.src = placeholder.dataset.src;
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = () => reject(new Error(`Could not load ${placeholder.dataset.src}.`));
    placeholder.replaceWith(script);
  });
}

async function ensureCrypto() {
  // WKWebView can leave secure-context APIs unavailable on a custom scheme.
  // Keep random IDs backed by getRandomValues, and use the bundled SHA-256
  // implementation for the editor's hashes in that case.
  if (!crypto.randomUUID) {
    crypto.randomUUID = () => {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      bytes[6] = bytes[6] & 15 | 64;
      bytes[8] = bytes[8] & 63 | 128;
      const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    };
  }
  if (!crypto.subtle) {
    const script = document.createElement("script");
    script.src = new URL("sha256.min.js", import.meta.url);
    await new Promise((resolve, reject) => {
      script.onload = resolve;
      script.onerror = () => reject(new Error("Could not load Canvas checksum support."));
      document.head.append(script);
    });
    const sha256 = window.sha256;
    delete window.sha256;
    Object.defineProperty(crypto, "subtle", { value:{
      async digest(algorithm, data) {
        if ((algorithm?.name || algorithm).toUpperCase() !== "SHA-256") throw new DOMException("Digest unavailable.", "NotSupportedError");
        const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
        return sha256(bytes).buffer;
      },
    } });
  }
}

async function requestSignIn() {
  // The app's own sign-in sheet (Apple, or email/Google/GitHub), then back to this Canvas.
  if (window.Capacitor?.isNativePlatform?.() || document.querySelector('meta[name="penecho-ipad"]')) { location.href = `../index.html#/signin?back=${encodeURIComponent(location.href)}`; return; }
  try { await signInWithWeb(); location.reload(); }
  catch { location.assign("/index.html#/settings"); }
}

async function renderPDF(file, maxPages, addImage) {
  const pdfRoot = new URL("../canvas/pdfjs/", import.meta.url);
  const [pdfjs, worker] = await Promise.all([import(new URL("pdf.mjs", pdfRoot)), import(new URL("pdf.worker.mjs", pdfRoot))]);
  // Run PDF.js's worker code in-process on the Capacitor custom scheme.
  // Custom-scheme Worker support differs between WKWebView versions.
  window.pdfjsWorker = worker;
  const task = pdfjs.getDocument({
    data:await file.arrayBuffer(), isEvalSupported:false,
    standardFontDataUrl:new URL("standard_fonts/", pdfRoot).href,
    cMapUrl:new URL("cmaps/", pdfRoot).href, cMapPacked:true,
    useWasm:false,
  });
  const pdf = await task.promise;
  try {
    if (pdf.numPages > maxPages) throw new Error(`This PDF has ${pdf.numPages} pages. There is room for ${maxPages} more images on this Canvas.`);
    await addImage(null);
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const natural = page.getViewport({ scale:1 });
      const viewport = page.getViewport({ scale:Math.min(2, 1600 / Math.max(natural.width, natural.height)) });
      const sheet = document.createElement("canvas");
      sheet.width = Math.ceil(viewport.width);
      sheet.height = Math.ceil(viewport.height);
      await page.render({ canvas:sheet, viewport }).promise;
      const image = await new Promise(resolve => sheet.toBlob(resolve, "image/png"));
      if (!image) throw new Error("This PDF page could not be rendered.");
      await addImage(new File([image], file.name.replace(/\.pdf$/i, "") + ` – ${number}.png`, { type:"image/png" }));
      sheet.width = sheet.height = 0;
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
}

async function boot() {
  const target = readTarget(search);
  await ensureCrypto();
  const local = target.kind === "local" ? localCanvases(target) : null;
  if (target.create) {
    await local.create(target.path);
    const canonical = new URL(location.href);
    canonical.searchParams.delete("new");
    canonical.searchParams.set("path", target.path);
    history.replaceState(history.state, "", canonical);
  }
  const token = await bearer();
  // A cached Cloud document belongs to the credential that opened it. On
  // sign-out or token replacement, it cannot be reopened from a different page.
  const account = target.kind === "local" ? "" : token ? await digest(`${cloudBase}\n${token}`) : "signed-out";
  if (!local && !token) throw new Error("Sign in to open this Cloud Canvas.");
  window.PENECHO_CONFIG = {
    runtime:"ipad", desktopApp:false, canvasAgent:false,
    canvasAgentAutoOpen:false, canvasAgentSearchConfigured:false, smartSuggestions:false,
    guestCanvas:!token, cloudOrigin:cloudBase, aiProvider:"api", aiRequestTimeoutMs:120000, autoAiDelayMs:2000,
  };
  const route = canvasAPI(target, local, assetFetch, account);
  installTransport(route);
  window.PenEchoIPadCanvas = Object.freeze({
    target:{ project:target.project, source:target.path, doc:"", title:"", summary:"", back:back.slice("/index.html#".length),
      seed:"", draft:false, originLine:target.line || "", originLabel:"", fresh:false },
    back,
    account,
    kind:target.kind,
    line:target.line || "",
    signIn:requestSignIn,
    // Give the existing bridge its normal project model, without the desktop rail.
    async newCanvas(made) {
      const next = new URL(location.href);
      if (target.kind === "library") next.searchParams.set("cloud", made.source);
      else next.searchParams.set("path", canvasPath(made.source));
      return next.href;
    },
    async importPDF(file, maxPages, addImage) {
      await renderPDF(file, maxPages, image => image ? addImage(image) : local?.putPDF(file));
    },
  });
  const href = link => {
    link.href = back;
    link.removeAttribute("target");
  };
  document.querySelectorAll("#companionBrandLink, [data-project-lines-link], [data-project-lines-side-all], #moreOpenProjectsLink").forEach(href);
  document.querySelector("#companionBrandLink")?.addEventListener("click", event => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !window.PenEchoCanvasNavGo) return;
    event.preventDefault();
    window.PenEchoCanvasNavGo(-1);
  });
  for (const link of document.querySelectorAll("#settingsCanvasAiSignIn, #settingsCloudSetupLink, #guestSignInBtn")) {
    href(link);
    link.addEventListener("click", event => {
      event.preventDefault();
      event.stopImmediatePropagation();
      void requestSignIn();
    }, true);
  }
  window.addEventListener("online", () => window.dispatchEvent(new Event("penecho:cloud-account-changed")));
  for (const placeholder of document.querySelectorAll("script[data-src]")) {
    await loadScript(placeholder);
  }
  window.PenEchoCanvasNav?.sync({ canGoBack:true });
  // Reuse the Canvas viewer's scoped message channel. It accepts requests
  // only from the outer host iframe and keeps auth out of the Widget.
  window.PenEchoViewerFetch?.install({
    itemId:"ipad",
    fetch:(path, init) => fetch("/api/widget-fetch" + new URL(path, location.href).search, init),
  });
  mountIPadCanvasUI(target, local);
}

// The Canvas is a full drawing surface: the iPad status bar would sit over its top bar, so it is hidden here (the shell shows it again).
window.Capacitor?.Plugins?.StatusBar?.hide?.().catch?.(() => {});
boot().catch(bootError);
