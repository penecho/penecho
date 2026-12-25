// Pure add / remove / rename for the three semantic diagram kinds.
// Every function copies its input, runs the kind's own validator on the result,
// and throws DiagramEditError(code) instead of returning a broken diagram.
import workflowSchema from '../workflow/schema.js';
import sequenceSchema from '../sequence/schema.js';
import architectureSchema from '../architecture/schema.js';

export const THEME_IDS = Object.freeze([...architectureSchema.THEMES]);
export const ENTITY_LIMITS = Object.freeze({workflow:60, architecture:60, sequence:16});
const LINK_LIMITS = {workflow:120, architecture:120, sequence:120};
const VALIDATORS = {
  workflow:value => workflowSchema.validateWorkflow(value),
  sequence:value => sequenceSchema.validateSequence(value),
  architecture:value => architectureSchema.validateArchitecture(value),
};
const PREFIX = {workflow:'step', sequence:'participant', architecture:'component'};

export class DiagramEditError extends Error {
  constructor(code, detail = '') { super(detail ? `${code}: ${detail}` : code); this.name = 'DiagramEditError'; this.code = code; this.detail = detail; }
}
const refuse = (code, detail) => { throw new DiagramEditError(code, detail); };
const copy = value => JSON.parse(JSON.stringify(value));
function kindOf(kind) { if (!VALIDATORS[kind]) refuse('invalid', `unknown diagram kind ${kind}`); return kind; }
export function entitiesOf(kind, data) { return kindOf(kind) === 'sequence' ? data.participants : data.nodes; }
const linksOf = (kind, data) => kind === 'sequence' ? data.messages : data.edges;

function checked(kind, data) {
  if (entitiesOf(kind, data).length > ENTITY_LIMITS[kind]) refuse('tooMany', String(ENTITY_LIMITS[kind]));
  if (linksOf(kind, data).length > LINK_LIMITS[kind]) refuse('tooManyLinks', String(LINK_LIMITS[kind]));
  try { VALIDATORS[kind](data); } catch (error) {
    const detail = String(error?.message || error);
    refuse(/exceeds 60000 characters/.test(detail) ? 'tooLarge' : /needs at least two (outgoing|incoming) edges/.test(detail) ? 'branches' : 'invalid', detail);
  }
  return data;
}

function takenIds(data) {
  const ids = new Set();
  for (const list of [data.nodes, data.participants, data.groups, data.edges, data.messages]) for (const item of list || []) if (item?.id) ids.add(item.id);
  return ids;
}
function nextId(prefix, taken) { let n = 1; while (taken.has(`${prefix}-${n}`)) n++; const id = `${prefix}-${n}`; taken.add(id); return id; }
function uniqueLabel(label, used) {
  const base = cleanLabel(label);
  if (!used.has(base)) return base;
  let n = 2; while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}
function cleanLabel(label) {
  const text = String(label ?? '').trim();
  if (!text) refuse('emptyName');
  if (text.length > 100) refuse('nameTooLong');
  return text;
}
function find(kind, data, id) {
  const item = entitiesOf(kind, data).find(entity => entity.id === id);
  if (!item) refuse('unknownEntity', String(id));
  return item;
}
const pick = (source, keys) => Object.fromEntries(keys.filter(key => source?.[key] !== undefined).map(key => [key, source[key]]));

export function addEntity(kind, input, {afterId = null, label, branchLabel = n => `Option ${n}`, messageLabel = 'New message'} = {}) {
  kindOf(kind);
  const data = copy(input), entities = entitiesOf(kind, data);
  if (entities.length >= ENTITY_LIMITS[kind]) refuse('tooMany', String(ENTITY_LIMITS[kind]));
  const anchor = afterId === null || afterId === undefined ? null : find(kind, data, afterId);
  const taken = takenIds(data), id = nextId(PREFIX[kind], taken);
  const name = uniqueLabel(label, new Set(entities.map(entity => entity.label)));
  if (kind === 'sequence') {
    const participant = {id, label:name, ...pick(anchor, ['domain'])};
    if (anchor) {
      entities.splice(entities.indexOf(anchor) + 1, 0, participant);
      data.messages.push({id:nextId('message', taken), from:anchor.id, to:id, label:String(messageLabel)});
    } else entities.push(participant);
    return {data:checked(kind, data), id};
  }
  const node = {id, label:name, ...(kind === 'workflow' ? {type:'process'} : {}), ...pick(anchor, ['domain', 'group'])};
  const edges = data.edges;
  if (kind === 'architecture') {
    entities.push(node);
    if (anchor) edges.push({from:anchor.id, to:id});
    return {data:checked(kind, data), id};
  }
  // Workflow: keep the flow's shape around the new step.
  if (!anchor) { entities.push(node); return {data:checked(kind, data), id}; }
  if (anchor.type === 'end') {
    entities.splice(entities.indexOf(anchor), 0, node);
    for (const edge of edges) if (edge.to === anchor.id) edge.to = id;
    edges.push({from:id, to:anchor.id});
    return {data:checked(kind, data), id};
  }
  entities.splice(entities.indexOf(anchor) + 1, 0, node);
  const outgoing = edges.filter(edge => edge.from === anchor.id);
  if (anchor.type === 'decision') {
    const used = new Set(outgoing.map(edge => String(edge.label || '').trim()));
    let n = 1; while (used.has(String(branchLabel(n)).trim())) n++;
    edges.push({from:anchor.id, to:id, label:String(branchLabel(n))});
  } else if (anchor.type === 'fork' || outgoing.length !== 1) {
    edges.push({from:anchor.id, to:id});
  } else {
    // Split X→Y into X→N (new) and N→Y (keeps the old edge's id, label and kind).
    const old = outgoing[0];
    edges.splice(edges.indexOf(old), 0, {from:anchor.id, to:id});
    old.from = id;
  }
  return {data:checked(kind, data), id};
}

function pruneGroups(data) {
  if (!Array.isArray(data.groups)) return;
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of [...data.groups]) {
      if (data.nodes.some(node => node.group === group.id) || data.groups.some(child => child.parent === group.id)) continue;
      data.groups.splice(data.groups.indexOf(group), 1); changed = true;
    }
  }
}

function healWorkflow(data, id) {
  const incoming = data.edges.filter(edge => edge.to === id && edge.from !== id);
  const outgoing = data.edges.filter(edge => edge.from === id && edge.to !== id);
  data.edges = data.edges.filter(edge => edge.from !== id && edge.to !== id);
  if (outgoing.length !== 1) return;
  const next = outgoing[0];
  for (const edge of incoming) {
    if (edge.from === next.to || data.edges.some(other => other.from === edge.from && other.to === next.to)) continue;
    const loop = edge.kind === 'loop' || next.kind === 'loop';
    const label = edge.label ?? next.label;
    const joined = {...pick(edge, ['id']), from:edge.from, to:next.to, ...(label !== undefined ? {label} : {}), ...(loop ? {kind:'loop'} : pick(edge, ['kind']))};
    data.edges.push(joined);
  }
}

function shrinkRange(range, order, kept) {
  const start = order.get(range.from), end = order.get(range.to);
  const inside = kept.filter(index => index >= start && index <= end);
  if (!inside.length) return null;
  return {start:inside[0], end:inside.at(-1), inside};
}

// Keeps only the messages at `kept` (indices into data.messages, in order) and shrinks
// activations and fragments onto what is left; a range with no message left goes.
function keepMessages(data, kept, dropActivation = () => false) {
  const old = data.messages, order = new Map(old.flatMap((message, index) => message.id === undefined ? [] : [[message.id, index]]));
  if (!kept.length) refuse('noMessages');
  const taken = takenIds(data), needIds = new Set();
  const activations = [];
  for (const activation of data.activations || []) {
    if (dropActivation(activation)) continue;
    const range = shrinkRange(activation, order, kept); if (!range) continue;
    needIds.add(range.start); needIds.add(range.end);
    activations.push({...activation, from:range.start, to:range.end});
  }
  const fragments = [];
  for (const fragment of data.fragments || []) {
    const range = shrinkRange(fragment, order, kept); if (!range) continue;
    // A branch owns [its from, the next branch's from), the last one up to fragment.to. It moves
    // to its first kept message, goes if none is kept, and joins the first section if that
    // section is now empty (a branch must start after the fragment does).
    const branches = [], list = fragment.branches || [];
    list.forEach((branch, i) => {
      const start = order.get(branch.from), end = i + 1 < list.length ? order.get(list[i + 1].from) - 1 : order.get(fragment.to);
      const at = range.inside.find(index => index >= start && index <= end);
      if (at === undefined || at <= range.start) return;
      branches.push({...branch, from:at}); needIds.add(at);
    });
    needIds.add(range.start); needIds.add(range.end);
    fragments.push({...fragment, from:range.start, to:range.end, ...(fragment.branches ? {branches} : {})});
  }
  for (const index of needIds) if (old[index].id === undefined) old[index].id = nextId('message', taken);
  const idAt = index => old[index].id;
  if (data.activations) data.activations = activations.map(a => ({...a, from:idAt(a.from), to:idAt(a.to)}));
  if (data.fragments) data.fragments = fragments.map(f => ({...f, from:idAt(f.from), to:idAt(f.to), ...(f.branches ? {branches:f.branches.map(b => ({...b, from:idAt(b.from)}))} : {})}));
  data.messages = kept.map(index => old[index]);
}

function removeParticipant(data, id) {
  const kept = data.messages.flatMap((message, index) => message.from === id || message.to === id ? [] : [index]);
  keepMessages(data, kept, activation => activation.participant === id);
  data.participants = data.participants.filter(participant => participant.id !== id);
}

// --- Arrangement: direction, moved boxes, and whether resizing arranges again ---
function setArrange(data, change) {
  const arrange = {...(data.arrange || {})};
  change(arrange);
  if (arrange.moved && !Object.keys(arrange.moved).length) delete arrange.moved;
  if (Object.keys(arrange).length) data.arrange = arrange; else delete data.arrange;
  return data;
}
const notSequence = kind => { if (kindOf(kind) === 'sequence') refuse('invalid', 'a sequence always reads across'); };

// offset is [dx, dy] from the box's automatic place; [0, 0] puts it back.
export function moveEntity(kind, input, id, offset) {
  notSequence(kind);
  const data = copy(input); find(kind, data, id);
  const [dx, dy] = [0, 1].map(i => Math.max(-20000, Math.min(20000, Math.round(Number(offset?.[i]) || 0))));
  setArrange(data, arrange => {
    const moved = {...(arrange.moved || {})};
    if (dx || dy) moved[id] = [dx, dy]; else delete moved[id];
    arrange.moved = moved;
  });
  return {data:checked(kind, data)};
}
// direction: 'RIGHT' (across), 'DOWN', or null for automatic. Moved boxes go back to automatic places.
export function setDirection(kind, input, direction) {
  notSequence(kind);
  if (![null, 'RIGHT', 'DOWN'].includes(direction)) refuse('invalid', `unknown direction ${direction}`);
  const data = copy(input);
  if (direction) data.direction = direction; else delete data.direction;
  setArrange(data, arrange => { delete arrange.moved; });
  return {data:checked(kind, data)};
}
export function resetArrangement(kind, input) {
  kindOf(kind);
  const data = copy(input);
  setArrange(data, arrange => { delete arrange.moved; });
  return {data:checked(kind, data)};
}
// A width keeps the arrangement when the box is resized; null arranges again on every resize.
export function setArrangeWidth(kind, input, width) {
  kindOf(kind);
  const data = copy(input);
  setArrange(data, arrange => { if (width) arrange.width = Math.max(16, Math.min(8192, Math.round(width))); else delete arrange.width; });
  return {data:checked(kind, data)};
}
export function moveParticipant(input, id, toIndex) {
  const data = copy(input), participant = find('sequence', data, id);
  const list = data.participants, index = Math.max(0, Math.min(list.length - 1, Math.round(Number(toIndex) || 0)));
  list.splice(list.indexOf(participant), 1); list.splice(index, 0, participant);
  return {data:checked('sequence', data)};
}

export function removeEntity(kind, input, id) {
  kindOf(kind);
  const data = copy(input);
  find(kind, data, id);
  if (data.arrange?.moved?.[id]) setArrange(data, arrange => { const moved = {...arrange.moved}; delete moved[id]; arrange.moved = moved; });
  if (entitiesOf(kind, data).length <= 1) refuse('lastEntity');
  if (kind === 'sequence') { removeParticipant(data, id); return {data:checked(kind, data)}; }
  data.nodes = data.nodes.filter(node => node.id !== id);
  if (kind === 'architecture') {
    data.edges = data.edges.filter(edge => edge.from !== id && edge.to !== id);
    pruneGroups(data);
    return {data:checked(kind, data)};
  }
  const plain = copy(data);
  plain.edges = plain.edges.filter(edge => edge.from !== id && edge.to !== id);
  pruneGroups(plain);
  healWorkflow(data, id);
  pruneGroups(data);
  try { return {data:checked(kind, data)}; }
  catch (error) {
    // Joining the neighbours can itself break a rule; the plain removal may still be valid.
    if (JSON.stringify(plain.edges) === JSON.stringify(data.edges)) throw error;
    try { return {data:checked(kind, plain)}; } catch { throw error; }
  }
}

export function renameEntity(kind, input, id, label) {
  kindOf(kind);
  const data = copy(input), entity = find(kind, data, id);
  entity.label = cleanLabel(label);
  return {data:checked(kind, data)};
}

// --- Lines, box text and theme ---
// A "link" is data.edges[index], or data.messages[index] in a sequence.
function linkAt(kind, data, index) {
  const links = linksOf(kindOf(kind), data);
  if (!Number.isInteger(index) || index < 0 || index >= links.length) refuse('unknownLink', String(index));
  return links[index];
}
const nodeOf = (data, id) => data.nodes.find(node => node.id === id);
const trimmed = (value, max) => { const text = String(value ?? '').trim(); if (text.length > max) refuse('nameTooLong'); return text; };
const freeLabel = (used, make) => { let n = 1; while (used.has(String(make(n)).trim())) n++; return String(make(n)); };

export function setTheme(kind, input, theme) {
  kindOf(kind);
  if (theme !== null && !THEME_IDS.includes(theme)) refuse('invalid', `unknown theme ${theme}`);
  const data = copy(input);
  if (theme === null || theme === THEME_IDS[0]) delete data.theme; else data.theme = theme;
  return {data:checked(kind, data)};
}

export function setLinkLabel(kind, input, index, label) {
  const data = copy(input), link = linkAt(kind, data, index);
  const text = trimmed(label, 120);
  const decision = kind === 'workflow' && nodeOf(data, link.from)?.type === 'decision';
  if (!text) {
    if (kind === 'sequence' || decision || (kind === 'workflow' && link.kind === 'loop')) refuse('labelNeeded');
    delete link.label;
  } else {
    if (decision && data.edges.some(edge => edge !== link && edge.from === link.from && String(edge.label ?? '').trim() === text)) refuse('labelTaken', text);
    link.label = text;
  }
  return {data:checked(kind, data)};
}

// Is there a way from `from` to `to` along lines that are not loops?
function reaches(edges, from, to) {
  const seen = new Set([from]), queue = [from];
  while (queue.length) {
    const id = queue.shift(); if (id === to) return true;
    for (const edge of edges) if (edge.from === id && edge.kind !== 'loop' && !seen.has(edge.to)) { seen.add(edge.to); queue.push(edge.to); }
  }
  return false;
}

export function addLink(kind, input, fromId, toId, {branchLabel = n => `Option ${n}`, loopLabel = 'Again', messageLabel = 'New message'} = {}) {
  kindOf(kind);
  const data = copy(input), links = linksOf(kind, data);
  find(kind, data, fromId); find(kind, data, toId);
  if (kind === 'sequence') {
    links.push({id:nextId('message', takenIds(data)), from:fromId, to:toId, label:String(messageLabel)});
    return {data:checked(kind, data), index:links.length - 1};
  }
  if (fromId === toId) refuse('selfLink');
  if (links.some(edge => edge.from === fromId && edge.to === toId)) refuse('linkExists');
  if (kind === 'architecture') { links.push({from:fromId, to:toId}); return {data:checked(kind, data), index:links.length - 1}; }
  const source = nodeOf(data, fromId), target = nodeOf(data, toId);
  if (source.type === 'end') refuse('endNoOut');
  if (target.type === 'start') refuse('startNoIn');
  const outgoing = links.filter(edge => edge.from === fromId);
  if (['start', 'join'].includes(source.type) && outgoing.length) refuse('oneWayOut');
  const edge = {from:fromId, to:toId};
  if (reaches(links, toId, fromId)) { edge.kind = 'loop'; edge.label = String(loopLabel); }
  if (source.type === 'process' && outgoing.length) source.type = 'decision';
  if (source.type === 'decision') {
    const used = new Set(outgoing.map(other => String(other.label ?? '').trim()).filter(Boolean));
    for (const other of outgoing) if (!String(other.label ?? '').trim()) { other.label = freeLabel(used, branchLabel); used.add(other.label.trim()); }
    if (!edge.label || used.has(edge.label.trim())) edge.label = freeLabel(used, branchLabel);
  }
  links.push(edge);
  return {data:checked(kind, data), index:links.length - 1};
}

export function removeLink(kind, input, index) {
  const data = copy(input), link = linkAt(kind, data, index);
  if (kind === 'sequence') {
    if (data.messages.length <= 1) refuse('noMessages');
    keepMessages(data, data.messages.flatMap((_, i) => i === index ? [] : [i]));
    return {data:checked(kind, data)};
  }
  data.edges.splice(index, 1);
  if (kind === 'workflow') {
    const source = nodeOf(data, link.from), target = nodeOf(data, link.to);
    if (['decision', 'fork'].includes(source?.type) && data.edges.filter(edge => edge.from === source.id).length < 2) source.type = 'process';
    if (target?.type === 'join' && data.edges.filter(edge => edge.to === target.id).length < 2) target.type = 'process';
  }
  return {data:checked(kind, data)};
}

// subtitle: one line (empty removes it). description: one detail per line (none removes them).
export function setEntityText(kind, input, id, {subtitle, description} = {}) {
  kindOf(kind);
  const data = copy(input), entity = find(kind, data, id);
  if (subtitle !== undefined) {
    const text = trimmed(subtitle, 160);
    if (text) entity.subtitle = text; else delete entity.subtitle;
  }
  if (description !== undefined) {
    const lines = String(description ?? '').split(/\r\n|\r|\n/).map(line => line.trim()).filter(Boolean);
    if (lines.length > 12) refuse('tooManyLines', String(lines.length));
    if (lines.some(line => line.length > 1000)) refuse('nameTooLong');
    if (lines.length) entity.details = lines; else delete entity.details;
  }
  return {data:checked(kind, data)};
}

export function diagramSourceText(source) {
  return JSON.stringify(source).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
}

// Line endings are ignored: the HTML parser turns \r\n into \n in script.textContent,
// while widget.html keeps whatever the author wrote.
export function sourceHash(text) {
  let hash = 0x811c9dc5;
  const value = String(text).replace(/\r\n?/g, '\n');
  for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 0x01000193) >>> 0; }
  return hash.toString(16).padStart(8, '0');
}
