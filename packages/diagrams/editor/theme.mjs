// Diagram themes shared by architecture, workflow, and sequence renderers.
// Slate holds the exact baseline palette; every theme keeps >= 4.5:1 text contrast.
// A theme with `cycle` colours each box that has no domain: by `byType` for its
// kind (a workflow's start, decision, end…), otherwise by its place in the cycle.
export const THEMES = Object.freeze({
  slate: Object.freeze({
    paper: 'white',
    line: '#65748a',
    text: '#526277',
    labelPaper: 'white',
    neutral: Object.freeze(['#5d6b80', '#f7f9fc']),
    frame: '#a1afbf'
  }),
  vivid: Object.freeze({
    paper: 'white',
    line: '#5b6577',
    text: '#475467',
    labelPaper: 'white',
    neutral: Object.freeze(['#475467', '#f8fafc']),
    frame: '#98a2b3',
    cycle: Object.freeze([
      Object.freeze(['#2563eb', '#eef4ff']),
      Object.freeze(['#047857', '#ecfdf5']),
      Object.freeze(['#6d28d9', '#f5f3ff']),
      Object.freeze(['#b45309', '#fffbeb']),
      Object.freeze(['#be123c', '#fff1f2']),
      Object.freeze(['#0e7490', '#ecfeff'])
    ]),
    byType: Object.freeze({start:1, process:0, decision:3, fork:2, join:2, end:4})
  }),
  ocean: Object.freeze({
    paper: 'white',
    line: '#2b4c7e',
    text: '#25406b',
    labelPaper: 'white',
    neutral: Object.freeze(['#1d4e89', '#edf4fb']),
    frame: '#7ea1c9'
  }),
  sand: Object.freeze({
    paper: 'white',
    line: '#7c6248',
    text: '#5c4530',
    labelPaper: 'white',
    neutral: Object.freeze(['#7a5430', '#f4eadc']),
    frame: '#b8a38c'
  })
});

export function themeId(data) {
  return data && Object.hasOwn(THEMES, data.theme) ? data.theme : 'slate';
}

export function themeOf(data) {
  return THEMES[themeId(data)];
}

// The colour of a box without a domain. `key` is the box's type or its place in the diagram.
export function themeTone(theme, key) {
  if (!theme.cycle || key === undefined || key === null) return theme.neutral;
  if (typeof key === 'number') return theme.cycle[Math.abs(key) % theme.cycle.length];
  if (Object.hasOwn(theme.byType || {}, key)) return theme.cycle[theme.byType[key]];
  let hash = 0;
  for (const char of String(key)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return theme.cycle[hash % theme.cycle.length];
}
