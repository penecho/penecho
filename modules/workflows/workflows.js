"use strict";
const path = require("node:path");



const { ALLOWED_LICENSES, BUILT_IN_ROLES, BUILT_IN_ROLE_NAMES, BUNDLE_FILE_MAX_BYTES, BUNDLE_MAX_BYTES, BUNDLE_MAX_FILES, BUNDLE_PATH_RE, DEFAULT_RULES, LIMITS, MARKET_NOTICE } = require("./store/rules.js");
const { REVIEW_RULES_TEXT, SLASH_WORKFLOWS, formatVerdictFront, markerOf, parseAskWorkflow, parseSlashWorkflow, parseVerdictFront, reviewVerdictOf, slashEmptyHint, startsOnlyByMarker } = require("./store/markers.js");
const { parse, parseHelperFile, serializeHelperFile, serializeWorkflow } = require("./store/read.js");
const { choosePrompt, eligibleForChooser, parseChooseReply } = require("./store/choosing.js");
const { activeFileContent, activeWorkflowPath, listSays, reviewSays, selectForAgent, stepSays } = require("./store/says.js");
const { validateBundle } = require("./store/bundle.js");
const { SHARED_DIR, SHIPPED_DIR, bundledChallengerFiles, loadSharedHelpers } = require("./store/files.js");
const { addNoticing } = require("./store/noticing.js");
const { addSettings } = require("./store/settings.js");
const { addLibrary } = require("./store/library.js");
const { addRoles } = require("./store/roles.js");
const { addEditing } = require("./store/editing.js");
const { addSharing } = require("./store/sharing.js");
const { addInProject } = require("./store/in-project.js");

function createWorkflows({ directory = "", skills = null, challengers = null, playbooks = null, shippedDir = SHIPPED_DIR } = {}) {
  const flows = { directory, skills, challengers, shippedDir };
  addNoticing(flows); addSettings(flows); addLibrary(flows); addRoles(flows); addEditing(flows); addSharing(flows); addInProject(flows);
  const { loadConfig, get, views, snapshot, detail, getRules, setRules, getRawRoles, getRoles, setRoles, setRoleOrderer, setRoleFallbacker, setOrder, roleNames, create, save, patch, remove, restore, exportBundle, install, resolveStepHelpers, resolveHelper, syncActiveForProject, setUpdates, getUpdates, loadAll } = flows;

  const configFile = directory ? path.join(directory, "workflows.json") : "";
  flows.configFile = configFile;
  const mineDir = directory ? path.join(directory, "workflows", "mine") : "";
  flows.mineDir = mineDir;
  const marketDir = directory ? path.join(directory, "workflows", "market") : "";
  flows.marketDir = marketDir;
  const userSkillsDir = directory ? path.join(directory, "skills") : "";
  flows.userSkillsDir = userSkillsDir;
  const userSoDir = directory ? path.join(directory, "second-opinions") : "";
  flows.userSoDir = userSoDir;
  const sharedDir = path.join(shippedDir, "_shared");
  flows.sharedDir = sharedDir;

  flows.config = null;
  flows.version = 1;
  flows.updatesMap = new Map();
  const entryCache = new Map();
  flows.entryCache = entryCache;
  flows.allCache = null;

  // Trigger initial load/migration on startup when directory is provided.
  if (directory) loadConfig();

  return {
    get,
    views,
    snapshot,
    detail,
    getRules,
    setRules,
    getRawRoles,
    getRoles,
    setRoles,
    setRoleOrderer,
    setRoleFallbacker,
    setOrder,
    roleNames,
    create,
    save,
    patch,
    remove,
    restore,
    exportBundle,
    install,
    validateBundle,
    resolveStepHelpers,
    resolveHelper,
    syncActiveForProject,
    setUpdates,
    getUpdates,
    listAll:loadAll,
    version:() => flows.version,
  };
}

module.exports = {
  bundledChallengerFiles,
  createWorkflows,
  parse,
  serializeWorkflow,
  parseHelperFile,
  serializeHelperFile,
  parseSlashWorkflow,
  parseAskWorkflow,
  SLASH_WORKFLOWS,
  slashEmptyHint,
  markerOf,
  reviewVerdictOf,
  formatVerdictFront,
  parseVerdictFront,
  listSays,
  eligibleForChooser,
  choosePrompt,
  parseChooseReply,
  selectForAgent,
  activeWorkflowPath,
  activeFileContent,
  startsOnlyByMarker,
  stepSays,
  reviewSays,
  validateBundle,
  loadSharedHelpers,
  BUILT_IN_ROLES,
  BUILT_IN_ROLE_NAMES,
  DEFAULT_RULES,
  LIMITS,
  ALLOWED_LICENSES,
  BUNDLE_PATH_RE,
  BUNDLE_MAX_BYTES,
  BUNDLE_MAX_FILES,
  BUNDLE_FILE_MAX_BYTES,
  SHIPPED_DIR,
  SHARED_DIR,
  MARKET_NOTICE,
  REVIEW_RULES_TEXT,
};
