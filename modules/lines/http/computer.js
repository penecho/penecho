"use strict";
// This computer: choosing folders, examples, and the Cloud account.
const { NEXT } = require("./next.js");
const { addExample, examplesOfferOf, acceptExamplesOffer, dismissExamplesOffer } = require("../../projects/examples.js");
const { failure, clip, MY_CANVASES_ID, QUICK_LINES_ID } = require("../../projects/store.js");
const { annotateUsage } = require("../../usage/usage-stats.js");
const { MAX_UPLOAD, readRaw } = require("./limits.js");

function addComputer(door) {
  // This computer: choosing folders, examples, and the Cloud account.
  async function computerRoutes(req, res, url, parts, method) {
    if (parts[0] === "pick-folder" && method === "POST") {
      // The system's dialog can only open on the screen of the computer running PenEcho. From another machine, the page shows that computer's folders instead.
      if (!door.isThisComputer(req)) return door.send(res, 200, { unavailable:true });
      const body = await door.readJson(req, 4096);
      // A form with Choose… was opened: on a Mac the dialog is made ready now, so the click shows it at once (pick-folder.js).
      if (body.warm === true) return door.send(res, 200, { ok:true, warm:door.picker.warm() });
      return door.send(res, 200, await door.picker.pick({ prompt:clip(body.prompt, 120) || "Choose a folder" }));
    }
    if (parts[0] === "folders" && method === "GET") {
      if (!door.folders) return door.send(res, 200, { roots:[] });
      if (!parts[1]) return door.send(res, 200, { roots:await door.folders.roots() });
      return door.send(res, 200, await door.folders.browse(parts[1], url.searchParams.get("path") || "", { approved:url.searchParams.get("approved") === "1" }));
    }
    // Offer to add the current set of example projects on an existing installation (accept or dismiss).
    if (parts[0] === "examples" && parts[1] === "offer" && !parts[2] && method === "POST") {
      if (!door.examples) throw failure("EXAMPLES_DISABLED", "Example projects are not enabled here.", 404);
      const body = await door.readJson(req, 4096);
      const action = typeof body?.action === "string" ? body.action.trim() : "";
      if (action === "accept") {
        if (!examplesOfferOf(door.store)) throw failure("OFFER_NOT_PENDING", "This example offer is no longer available.", 409);
        const made = acceptExamplesOffer(door.store, { ...door.exOpts, onRetire:existing => door.service.stopAll(existing) });
        for (const project of made) door.service.sync(project);
        return door.send(res, 200, { ok:true, action:"accept", projects:made.map(project => door.service.summaryOf(project)), examplesOffer:null });
      }
      if (action === "dismiss") {
        if (!examplesOfferOf(door.store)) return door.send(res, 200, { ok:true, action:"dismiss", projects:[], examplesOffer:null });
        dismissExamplesOffer(door.store);
        return door.send(res, 200, { ok:true, action:"dismiss", projects:[], examplesOffer:null });
      }
      throw failure("BAD_REQUEST", "Choose accept or dismiss.", 400);
    }
    // An example project, made again if it was removed. A new computer already has all three.
    if (parts[0] === "examples" && !parts[1] && method === "POST") {
      const body = await door.readJson(req, 4096), kind = String(body?.kind || "");
      const project = addExample(door.store, kind, { ...door.exOpts, onRetire:existing => door.service.stopAll(existing) });
      door.service.sync(project);
      return door.send(res, 200, { project:door.service.summaryOf(project) });
    }
    // Signing in to PenEcho Cloud answers with the link to open, on whichever device asked; the account then lives on this computer.
    if (parts[0] === "cloud" && parts[1] === "sign-in" && method === "POST") {
      if (!door.cloudShare?.signIn) throw failure("NO_CLOUD", "PenEcho Cloud is not available here.", 503);
      return door.send(res, 200, await door.cloudShare.signIn(req));
    }
    if (parts[0] === "cloud" && parts[1] === "account" && method === "GET") return door.send(res, 200, door.cloudShare ? await door.cloudShare.accountSummary() : { signedIn:false, unavailable:true });
    // This computer as penecho.ai knows it, and the switch "Run Asks sent from penecho.ai" (R4). It is turned on or off on this computer only.
    if (parts[0] === "computer" && parts.length === 1 && (method === "GET" || method === "POST")) {
      if (!door.computer) throw failure("NO_CLOUD", "PenEcho Cloud is not available here.", 503);
      if (method === "GET") return door.send(res, 200, door.computer.view());
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Change this on the computer running PenEcho.", 403);
      return door.send(res, 200, door.computer.set(await door.readJson(req, 4096)));
    }
    // The account's projects in Cloud, and a project used through Cloud before (or instead of) keeping a copy here.
    if (parts[0] === "cloud" && parts[1] === "projects" && parts.length === 2 && method === "GET") return door.send(res, 200, await door.requireCloud().cloudProjects());
    if (parts[0] === "cloud" && parts[1] === "projects" && parts[3] === "copy" && parts.length === 4 && method === "POST") {
      const body = await door.readJson(req, 4096).catch(() => ({}));
      await door.reach([typeof body?.folder === "string" && body.folder ? body.folder : door.store.docsBase]);
      const made = await door.requireCloud().copyToComputer(parts[2], { folder:typeof body?.folder === "string" ? body.folder : "", docsBase:door.store.docsBase, takeover:Boolean(body?.takeover) });
      door.service.sync(made.project);
      if (made.existed === false) annotateUsage(res, "project-new");
      return door.send(res, 200, { project:door.service.summaryOf(made.project), existed:made.existed });
    }
    if (parts[0] === "cloud" && parts[1] === "p" && parts[2]) {
      const rest = url.pathname.slice("/api/lines/".length).split("/").slice(3).join("/");
      await door.requireCloud().passThrough(req, res, parts[2], rest, url.search, () => readRaw(req, MAX_UPLOAD));
      return;
    }
    if (parts[0] === "cloud" && parts[1] === "sign-out" && method === "POST") {
      if (!door.isThisComputer(req)) throw failure("LOCAL_ONLY", "Sign out on the computer running PenEcho.", 403);
      return door.send(res, 200, await door.requireCloud().signOut());
    }
    // My Canvases, the project for Canvases that belong to no other, made the first time it is asked for.
    if (parts[0] === MY_CANVASES_ID && parts.length === 1 && method === "POST") { if (!door.store.myCanvases({ create:false })) await door.reach([door.store.docsBase]); const project = door.store.myCanvases(); door.store.syncGenerated(project, "Project"); return door.send(res, 200, { project:door.service.summaryOf(project) }); }
    // Quick Lines, the container in PenEcho's own state folder for standalone Lines started without a project, made lazily on first use.
    if (parts[0] === QUICK_LINES_ID && parts.length === 1 && method === "POST") { const project = door.store.quickLines(); door.store.syncGenerated(project, "Project"); return door.send(res, 200, { project:door.service.summaryOf(project) }); }
    return NEXT;
  }
  Object.assign(door, { computerRoutes });
}

module.exports = { addComputer };
