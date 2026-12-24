"use strict";
// Lines under an Ask that say what it is about: a Work, a Canvas.

// An Ask can refer to something earlier on its line. Each one is a quote on a line of its own under the words, so it reads the same in any Markdown viewer.
const REFERS = /^>\s*Refers to \[([^\]]+)\]\(([^)]+)\)(?::\s*(.*))?$/;
const isReferLine = line => REFERS.test(line);
const refersIn = text => String(text || "").split("\n").map(line => line.match(REFERS)).filter(Boolean).map(m => ({ label:m[1], href:m[2], words:m[3] || "" }));
// An Ask sent beside an open Canvas says which Canvas, on a line of its own, so a later run, a retry and a follow-up still know it:
//   > On the Canvas [Login flow](../files/login-flow/canvas.penecho.json)
const ON_CANVAS = /^>\s*On the Canvas \[([^\]]*)\]\(([^)]+)\)\s*$/;
const isCanvasLine = line => ON_CANVAS.test(line);

module.exports = { isReferLine, refersIn, ON_CANVAS, isCanvasLine };
