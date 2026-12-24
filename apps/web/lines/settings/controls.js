// The rows and switches the Settings pages are made of.
// Settings for all of PenEcho: one window over the page, opened from the gear in the rail, project settings, or the Canvas ⋯ menu.
// Its tabs, in four groups. Project agents: Local providers (#setup: the CLIs installed here) then Preset agents (#agents, with their
// model prices at #agents/prices). Canvas: API providers (#providers: PenEcho Cloud and your API keys) then Canvas AI (#agents/canvas),
// and View (#settings/canvas). Integrations: MCP (#agents/apps) and Plugins (#settings/plugins). App: General (#settings/general) and Archived projects (#archived).
const SET = {
  tab:'canvas',
  agentsTab:'agents',
  form:null,
  key:null,
  keys:null,
  keysAsked:false,
  keysError:'',
  mcp:null,
  mcpAsked:false,
  mcpError:'',
  mcpBusy:false,
  suggest:null,
  suggestAsked:false,
  suggestBusy:false,
  usage:null,
  usageAsked:false,
  usageBusy:false,
  usageOpen:false,
  wfTab:'options',
  wfAddingRole:false,
  wfRoleDraft:'',
  genRules:{ relevantDocs:true, suggestTemplates:true },
  genRulesLoaded:false,
  genRulesPromise:null,
  genRulesBusy:false,
  cloudAccountVersion:0,
  canvasAiSaved:'',
  shortcutRecording:'',
  shortcutStatus:null,
  saving:false,
  redraw:false,
  pinAll:false,
  // Presets pinned on this visit, which say when their rating starts.
  pinned:new Set(),
};
const SETTINGS_RETURN_KEY = 'penecho-settings-return';
// The page's own redraws go ahead even while a box has the focus, and the box you were in has it again after. Others wait (main.js).
function settingsRender() {
  if (SET.drawing) return;
  const active = document.activeElement;
  const was = active?.closest?.('.sys-form')
    ? { form:active.closest('.sys-form').dataset.form, name:active.name }
    : active?.id ? { id:active.id } : null;
  SET.redraw = SET.drawing = true;
  try { render(); } finally { SET.redraw = SET.drawing = false; }
  if (was?.name) $(`.sys-form[data-form="${was.form}"] [name="${was.name}"]`)?.focus({ preventScroll:true });
  else if (was?.id) document.getElementById(was.id)?.focus({ preventScroll:true });
}
