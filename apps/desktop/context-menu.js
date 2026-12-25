"use strict";

// Right-click menu for PenEcho's own pages and the side browser's pages: the usual text, link and picture entries.
// Pages that draw their own menu (the Canvas, the sidebar) cancel the DOM contextmenu event, and Electron then sends no event here.

const WEB_LINK = /^(https?:|mailto:)/i;
const WEB_PAGE = /^https?:\/\/\S+$/i;
const SEARCH_URL = "https://www.google.com/search?q=";

// A plain list so it can be checked without Electron: { label, click } items and { type:"separator" }.
function contextMenuItems(params = {}, actions = {}) {
  const {
    openExternal = () => {}, copyText = () => {}, edit = () => {}, copyImageAt = null, replaceMisspelling = null,
    openInNewTab = null, navigation = null, inspect = null,
  } = actions;
  const flags = params.editFlags || {};
  const selection = String(params.selectionText || "").trim();
  const link = String(params.linkURL || "");
  const image = params.mediaType === "image" ? String(params.srcURL || "") : "";
  const groups = [];

  const suggestions = params.isEditable && params.misspelledWord && typeof replaceMisspelling === "function"
    ? (params.dictionarySuggestions || []).slice(0, 5)
    : [];
  if (suggestions.length) groups.push(suggestions.map(word => ({ label:word, click:() => replaceMisspelling(word) })));

  if (link && WEB_LINK.test(link)) {
    groups.push([
      ...(typeof openInNewTab === "function" && /^https?:/i.test(link) ? [{ label:"Open Link in New Tab", click:() => openInNewTab(link) }] : []),
      { label:"Open Link in Default Browser", click:() => openExternal(link) },
      { label:link.startsWith("mailto:") ? "Copy Email Address" : "Copy Link Address", click:() => copyText(link.replace(/^mailto:/i, "")) },
    ]);
  }

  if (image) {
    groups.push([
      ...(typeof copyImageAt === "function" ? [{ label:"Copy Image", click:() => copyImageAt(params.x, params.y) }] : []),
      ...(/^https?:/i.test(image) ? [
        { label:"Open Image in Default Browser", click:() => openExternal(image) },
        { label:"Copy Image Address", click:() => copyText(image) },
      ] : []),
    ]);
  }

  if (params.isEditable) {
    groups.push([
      { label:"Undo", enabled:flags.canUndo !== false, click:() => edit("undo") },
      { label:"Redo", enabled:flags.canRedo !== false, click:() => edit("redo") },
    ]);
    groups.push([
      { label:"Cut", enabled:flags.canCut !== false && Boolean(selection), click:() => edit("cut") },
      { label:"Copy", enabled:flags.canCopy !== false && Boolean(selection), click:() => edit("copy") },
      { label:"Paste", enabled:flags.canPaste !== false, click:() => edit("paste") },
      { label:"Select All", enabled:flags.canSelectAll !== false, click:() => edit("selectAll") },
    ]);
  } else if (selection) {
    const web = WEB_PAGE.test(selection) ? selection : "";
    groups.push([
      { label:"Copy", click:() => edit("copy") },
      ...(web ? [{ label:"Open Address in Default Browser", click:() => openExternal(web) }] : []),
      { label:"Search with Google", click:() => openExternal(`${SEARCH_URL}${encodeURIComponent(selection)}`) },
    ]);
  }

  if (navigation && !params.isEditable && !selection && !link && !image) {
    groups.push([
      { label:"Back", enabled:navigation.canGoBack(), click:() => navigation.goBack() },
      { label:"Forward", enabled:navigation.canGoForward(), click:() => navigation.goForward() },
      { label:"Reload", click:() => navigation.reload() },
    ]);
    if (/^https?:/i.test(params.pageURL || "")) {
      groups.push([
        { label:"Open Page in Default Browser", click:() => openExternal(params.pageURL) },
        { label:"Copy Page Address", click:() => copyText(params.pageURL) },
      ]);
    }
  }

  if (typeof inspect === "function" && groups.length) groups.push([{ label:"Inspect Element", click:() => inspect(params.x, params.y) }]);

  return groups.filter(group => group.length).flatMap((group, i) => (i ? [{ type:"separator" }, ...group] : group));
}

// Shows the menu on every right-click in webContents. getWindow gives the window the menu belongs to.
function attachContextMenu(webContents, { electron, getWindow = () => null, openInNewTab = null, navigation = false, inspect = false } = {}) {
  if (!webContents?.on || !electron?.Menu) return;
  const { Menu, clipboard, shell } = electron;
  webContents.on("context-menu", (_event, params) => {
    if (webContents.isDestroyed?.()) return;
    const items = contextMenuItems(params, {
      openExternal:url => { if (WEB_LINK.test(url)) void shell.openExternal(url).catch(() => {}); },
      copyText:text => clipboard.writeText(text),
      edit:command => webContents[command]?.(),
      copyImageAt:(x, y) => webContents.copyImageAt?.(x, y),
      replaceMisspelling:word => webContents.replaceMisspelling?.(word),
      openInNewTab,
      navigation:navigation ? {
        canGoBack:() => Boolean(webContents.navigationHistory?.canGoBack?.() ?? webContents.canGoBack?.()),
        canGoForward:() => Boolean(webContents.navigationHistory?.canGoForward?.() ?? webContents.canGoForward?.()),
        goBack:() => (webContents.navigationHistory?.goBack ? webContents.navigationHistory.goBack() : webContents.goBack?.()),
        goForward:() => (webContents.navigationHistory?.goForward ? webContents.navigationHistory.goForward() : webContents.goForward?.()),
        reload:() => webContents.reload?.(),
      } : null,
      inspect:inspect ? (x, y) => webContents.inspectElement?.(x, y) : null,
    });
    if (!items.length) return;
    const window = getWindow();
    Menu.buildFromTemplate(items).popup(window && !window.isDestroyed?.() ? { window } : {});
  });
}

module.exports = { contextMenuItems, attachContextMenu };
