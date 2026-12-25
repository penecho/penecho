"use strict";
// The folders the Canvas agent may work in, and what a page is told when one cannot be used.
const path = require("path");
const os = require("os");
const { CanvasAgentProjectStore } = require("../../modules/canvas-agent/project-store.js");
const { macosRemoteRoots, windowsDriveRoots } = require("../../modules/canvas-agent/host-roots.js");
const { CLOUD_STATE_DIRECTORY, STATE_DIRECTORY } = require("../../packages/platform/places.js");
const { log } = require("./log.js");

function canvasAgentAllowedRoots(value) {
  const source = String(value || "").trim();
  if (!source) return [];
  let parsed;
  try { parsed = JSON.parse(source); }
  catch { throw new Error("PENECHO_CANVAS_AGENT_ALLOWED_ROOTS must be a JSON array."); }
  if (!Array.isArray(parsed) || parsed.length > 32) throw new Error("PENECHO_CANVAS_AGENT_ALLOWED_ROOTS must contain at most 32 entries.");
  return parsed.map((entry) => {
    const selectedPath = typeof entry === "string" ? entry : entry?.path, name = typeof entry === "object" ? entry?.name : "";
    if (typeof selectedPath !== "string" || !selectedPath || selectedPath.length > 4096 || selectedPath.includes("\0") || !path.isAbsolute(selectedPath)) {
      throw new Error("Every PenEcho Agent allowed root must use an absolute local path.");
    }
    if (name !== undefined && (typeof name !== "string" || name.length > 120 || /[\0\r\n/\\]/.test(name))) {
      throw new Error("PenEcho Agent allowed root names must be short plain labels.");
    }
    return typeof entry === "string" ? selectedPath : { path:selectedPath, ...(name ? { name } : {}) };
  });
}
const CANVAS_AGENT_PUBLIC_PROJECT_ERROR_CODES = new Set([
  "project_changed", "project_file_content_invalid", "project_file_name_invalid", "project_file_too_large",
  "project_file_type_invalid", "project_file_unreadable", "project_invalid", "project_limit", "project_metadata_invalid",
  "project_not_found", "project_root_escape", "project_root_invalid", "project_root_kind_invalid", "project_root_not_found",
  "project_root_approval_required", "project_root_path_invalid", "project_root_unreadable", "project_unavailable", "project_upload_failed",
  "project_upload_identity_invalid", "project_upload_invalid", "project_upload_too_large",
]);
function canvasAgentResourceErrorExposesAbsolutePath(value) {
  return /(?:^|[\s("'`=])(?:\/[^\s"'`]+|[A-Za-z]:[\\/][^\s"'`]+|\\\\[^\\\s"'`]+\\[^\s"'`]*)/.test(String(value || ""));
}
function publicCanvasAgentResourceError(error) {
  if (error?.message === "Request too large") return { status:413, body:{ error:"The resource request is too large.", code:"project_request_too_large" } };
  if (error instanceof SyntaxError) return { status:400, body:{ error:"The resource request is invalid.", code:"project_invalid" } };
  const code = CANVAS_AGENT_PUBLIC_PROJECT_ERROR_CODES.has(error?.code) ? error.code : "project_error",
    known = code !== "project_error",
    status = known && Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status : 500,
    safeMessage = known && typeof error?.message === "string" && !canvasAgentResourceErrorExposesAbsolutePath(error.message)
      ? error.message
      : "Unable to access the PenEcho Agent resource.";
  return { status, body:{ error:safeMessage, code } };
}
const CANVAS_AGENT_CONFIGURED_ROOTS = canvasAgentAllowedRoots(process.env.PENECHO_CANVAS_AGENT_ALLOWED_ROOTS);
const CANVAS_AGENT_MACOS_REMOTE_ROOTS = macosRemoteRoots(os.homedir());
const CANVAS_AGENT_WINDOWS_DRIVE_ROOTS = windowsDriveRoots();
const CANVAS_AGENT_ALLOWED_ROOTS = [...CANVAS_AGENT_CONFIGURED_ROOTS, ...CANVAS_AGENT_MACOS_REMOTE_ROOTS, ...CANVAS_AGENT_WINDOWS_DRIVE_ROOTS];
const CANVAS_AGENT_HOST_ROOTS = [{ name:"Home", path:os.homedir(), guardPrivate:true }, ...CANVAS_AGENT_WINDOWS_DRIVE_ROOTS, ...CANVAS_AGENT_CONFIGURED_ROOTS];
const CANVAS_AGENT_PROJECT_STORE = new CanvasAgentProjectStore({
  stateDirectory:STATE_DIRECTORY || CLOUD_STATE_DIRECTORY,
  allowedRoots:CANVAS_AGENT_ALLOWED_ROOTS,
  hostRoots:CANVAS_AGENT_HOST_ROOTS,
  logger:log,
});

module.exports = { publicCanvasAgentResourceError, CANVAS_AGENT_PROJECT_STORE };
