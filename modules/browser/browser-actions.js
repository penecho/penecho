"use strict";
// What the embedded browser can be asked to do, and who may ask for it.
const WORKSPACE_ACTIONS = [
  "open", "navigate", "back", "forward", "reload",
  "snapshot", "screenshot",
  "click", "dblclick", "hover", "fill", "type", "press", "select", "scroll", "upload",
  "eval", "console", "network", "handle_dialog",
  "auth_handoff", "complete_auth_handoff", "cancel_auth_handoff", "recover_auth",
  "tabs", "new_tab", "switch_tab", "close_tab", "close_tabs",
  "devtools", "pause", "resume", "wait", "wait_for_user", "complete_user_wait", "hand_over", "dismiss_hand_over",
  "transfer", "sleep_window", "sleep_others", "sleep_inactive",
  "close_window", "windows", "open_external", "open_incognito", "clear_profile",
  "recent", "forget_recent", "clear_recent",
];

const AGENT_MUTATING = new Set([
  "navigate", "back", "forward", "reload",
  "click", "dblclick", "hover", "fill", "type", "press", "select", "scroll", "upload",
  "eval", "handle_dialog", "auth_handoff", "complete_auth_handoff", "cancel_auth_handoff", "recover_auth",
  "new_tab", "switch_tab", "close_tab", "close_tabs",
]);

const UI_ONLY_ACTIONS = new Set([
  "dismiss_hand_over",
  "clear_profile", "complete_user_wait", "pause", "resume",
  "transfer", "sleep_window", "sleep_others", "sleep_inactive",
  // The person's recent pages are theirs: agents do not read or change them.
  "recent", "forget_recent", "clear_recent",
]);

// Browser chrome actions from PenEcho's own UI that run at once instead of queueing behind an agent or stuck load.
const UI_IMMEDIATE_ACTIONS = new Set(["new_tab", "switch_tab", "close_tab", "close_tabs", "reload", "back", "forward", "navigate", "devtools", "recover_auth", "handle_dialog", "dismiss_hand_over"]);

module.exports = { WORKSPACE_ACTIONS, AGENT_MUTATING, UI_ONLY_ACTIONS, UI_IMMEDIATE_ACTIONS };
