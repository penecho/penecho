"use strict";
const { randomUUID } = require("node:crypto");

// Both embedded browser drivers call this immediately before sending agent input.
// Nothing is installed on the page or on the person's own input events.
function draftRefusal() {
  return Object.assign(new Error("Drafting mode reserves posting for the person. Call hand_over so they can review and post the draft."), { code:"DRAFT_HAND_OVER_REQUIRED", status:403 });
}

function refusesDraftAction(action, params) {
  if ((action === "fill" || action === "type") && params.submit) return true;
  return ["eval", "devtools", "open_external", "open_incognito", "auth_handoff"].includes(action);
}

function isSubmitTarget({ submit, editor, enterMaySubmit, text, name }, key = "") {
  if (submit) return true;
  if (editor) return enterMaySubmit && /(?:^|\+)(?:enter|return|numpadenter)$/i.test(key);
  const submitting = /\b(?:post|publish|send|submit|reply|tweet|share)\b|发布|发送|提交|回复/i;
  return submitting.test(name) || submitting.test(text);
}

// These functions execute in the target document. Use the actual hit/focus target,
// including the enclosing control when the pointer lands on an icon or label.
function elementAt(x, y) {
  let el = document.elementFromPoint(x, y);
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    el = inner;
  }
  return el;
}

function focusedElement() {
  let el = document.activeElement;
  while (el) {
    if (el.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    else if (el.localName === "iframe" || el.localName === "frame") el = el.contentDocument?.activeElement;
    else break;
  }
  return el;
}

function targetControl() {
  const first = this.nodeType === 1 ? this : this.parentElement;
  let labelled;
  for (let el = first; el; el = el.parentElement || el.getRootNode().host) {
    if (!labelled && el.matches("[aria-label], [aria-labelledby], [tabindex], [onclick]")) labelled = el;
    if (el.localName === "label" && el.control) return el.control;
    if (el.matches('input, textarea, button, select, a[href], [contenteditable]:not([contenteditable="false"]), [role="button"], [role="link"], [role="textbox"], [role="menuitem"]')) return el;
  }
  return labelled || first;
}

function targetDetails() {
  const tag = this.localName;
  if (tag === "iframe" || tag === "frame") return null;
  const type = this.type;
  const submit = (tag === "input" && (type === "submit" || type === "image"))
    || (tag === "button" && type === "submit" && (this.hasAttribute("type") || Boolean(this.form)));
  const singleLine = tag === "input" && !["button", "checkbox", "radio", "submit", "reset", "image", "file", "range", "color", "hidden"].includes(type);
  const editable = this.isContentEditable && !this.matches('button, a[href], [role="button"], [role="link"], [role="menuitem"]');
  const editor = singleLine || editable || tag === "textarea";
  // An editor's draft text may itself contain words like "post".
  let text = "";
  if (!editor && tag !== "body" && tag !== "html") {
    text = tag === "input" ? this.value : this.innerText || this.textContent || "";
  }
  return { submit, enterMaySubmit:singleLine || editable, editor, text };
}

async function checkDraftInput(send, point = null, key = "") {
  // Each check uses its own group so concurrent calls cannot release each other's handles.
  const objectGroup = `draft-${randomUUID()}`;
  try {
    let object;
    if (point) {
      const x = Math.round(point.x), y = Math.round(point.y);
      try {
        const hit = await send("DOM.getNodeForLocation", { x, y });
        ({ object } = await send("DOM.resolveNode", { backendNodeId:hit.backendNodeId, objectGroup }));
      } catch {
        // A tab that is not on screen (a scheduled run nobody watches) has no painted frame for the browser's hit test; the page's own layout still has one.
        ({ result:object } = await send("Runtime.evaluate", { expression:`(${elementAt})(${x}, ${y})`, objectGroup }));
      }
    } else {
      ({ result:object } = await send("Runtime.evaluate", { expression:`(${focusedElement})()`, objectGroup }));
    }
    if (!object?.objectId) throw draftRefusal();
    if (!point) {
      // document.activeElement conceals focus inside a closed author shadow root.
      const { node } = await send("DOM.describeNode", { objectId:object.objectId });
      if (node.shadowRoots?.some(root => root.shadowRootType === "closed")) throw draftRefusal();
    }
    const { result:control } = await send("Runtime.callFunctionOn", { objectId:object.objectId, functionDeclaration:String(targetControl), objectGroup });
    if (!control?.objectId) throw draftRefusal();
    const { result } = await send("Runtime.callFunctionOn", { objectId:control.objectId, functionDeclaration:String(targetDetails), returnByValue:true });
    if (!result?.value) throw draftRefusal();
    const details = result.value;
    if (!details.editor && !details.submit) {
      const { nodes } = await send("Accessibility.getPartialAXTree", { objectId:control.objectId, fetchRelatives:false });
      if (!nodes?.length) throw draftRefusal();
      details.name = nodes[0].name?.value || "";
    }
    if (isSubmitTarget(details, key)) throw draftRefusal();
  } catch {
    // Missing target, disconnected frame, or debugger failure: no input was authorized.
    throw draftRefusal();
  } finally {
    await send("Runtime.releaseObjectGroup", { objectGroup }).catch(() => {});
  }
}

module.exports = { checkDraftInput, draftRefusal, isSubmitTarget, refusesDraftAction };
