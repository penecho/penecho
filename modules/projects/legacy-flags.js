"use strict";

// Retired automatic helper matching, playbook auto-fill, and New-box Line joining.
// Flipping any flag back to true restores the old server-side behaviour; UI for them is removed.
//
// personalAgent is different: the Personal agent is paused for a later release, not retired. Its code stays in the folder, but with
// this false the server never loads personal.js (no profile, no rules, no answering, no learning, no "Your taste" check, no
// <your-preferences> block; /personal says available:false), the Lines bundles are built without apps/web/lines/personal.js and
// personal.css, and nothing of it ships in the npm package or desktop app. Saved data (personal.json, `personal: off` in a Line's
// front matter, answers already recorded on Lines) is never touched. To bring it back, set this to true, remove the three
// "!…personal…" lines from "files" in package.json (test/lines/personal-agent-off.test.js checks they agree), run `npm run build:lines`,
// and its tests run again by themselves. The built-in "Always yours" fence lives in always-yours.js and works either way.
module.exports = { helperMatching:false, playbookAutoFill:false, lineJoining:false, personalAgent:false };
