"use strict";
// How large what a Canvas sends and gets back may be, and how its parts are named.

const MODEL_FINAL_JSON_TARGET_TOKENS = 6144;
const MODEL_REASONING_BUDGET_FRACTION = "one half";
const SHARED_CANVAS_REVISION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const CANVAS_SIZE = 20000;
const MAX_SELECTION_PATH_POINTS = 4096;
const MAX_PLUGIN_DOCUMENT_BYTES = 100000;
const MAX_PLUGIN_STYLES_BYTES = 32000;
const MAX_WIDGET_HTML_LENGTH = 200000;
const MAX_WIDGET_COPY_TEXT_LENGTH = 16000;
const MAX_DIAGRAM_SOURCE_BYTES = 100 * 1024;
const DIAGRAM_SOURCE_DOCUMENT_OVERHEAD = 12000;
const MIN_WIDGET_WIDTH = 300;
const DEFAULT_WIDGET_WIDTH = 2400;
const MODEL_MAX_WIDGET_WIDTH = 5000;
const MAX_WIDGET_WIDTH = 10000;
const MIN_WIDGET_HEIGHT = 200;
const DEFAULT_WIDGET_HEIGHT = 1400;
const MODEL_MAX_WIDGET_HEIGHT = 5000;
const MAX_WIDGET_HEIGHT = 10000;
const MAX_WIDGET_AREA = 40000000;
const MAX_ENABLED_PLUGINS = 12;
const MAX_PLUGIN_CONNECT_ORIGINS = 8;
const CANVAS_SNAPSHOT_ID_PATTERN = /^\d{10,16}-[a-zA-Z0-9-]{8,64}$/;
const CANVAS_PROJECT_ID_PATTERN = /^project-[a-zA-Z0-9-]{8,64}$/;
// Formats offered for new Professional Diagrams; see legacyDiagramSourceFormat.
const DIAGRAM_SOURCE_FORMAT_ALIASES = new Map([
  ["bpmn", "bpmn-xml"],
  ["bpmn-xml", "bpmn-xml"],
  ["bpmn2", "bpmn-xml"],
  ["bpmn-2.0-xml", "bpmn-xml"],
  ["vega-lite", "vega-lite"],
  ["vegalite", "vega-lite"],
  ["vega-lite-json", "vega-lite"],
  ["geojson", "geojson"],
  ["geo-json", "geojson"],
  ["smiles", "smiles"],
]);
const UI_EFFORT_MAX_LENGTH = 128;
function normalizeUiEffort(value) {
  if(typeof value!=="string")return null;
  const effort=value.trim().toLowerCase();
  return effort&&effort.length<=UI_EFFORT_MAX_LENGTH&&!/[\r\n\0]/.test(effort)?effort:null;
}
function normalizedDiagramSourceFormat(value) {
  return DIAGRAM_SOURCE_FORMAT_ALIASES.get(String(value || "").trim().toLowerCase()) || "";
}
// Saved Mermaid, Graphviz and Cytoscape widgets keep their renderer and can be
// refined, but new diagrams cannot choose them.
function legacyDiagramSourceFormat(value) {
  const format = String(value || "").trim().toLowerCase();
  return format === "mermaid" || format === "dot" || format === "cytoscape-json" ? format : "";
}

module.exports = { MODEL_FINAL_JSON_TARGET_TOKENS, MODEL_REASONING_BUDGET_FRACTION, CANVAS_SIZE, MAX_SELECTION_PATH_POINTS, MAX_PLUGIN_DOCUMENT_BYTES, MAX_PLUGIN_STYLES_BYTES, MAX_WIDGET_HTML_LENGTH, MAX_WIDGET_COPY_TEXT_LENGTH, MAX_DIAGRAM_SOURCE_BYTES, DIAGRAM_SOURCE_DOCUMENT_OVERHEAD, MIN_WIDGET_WIDTH, DEFAULT_WIDGET_WIDTH, MODEL_MAX_WIDGET_WIDTH, MAX_WIDGET_WIDTH, MIN_WIDGET_HEIGHT, DEFAULT_WIDGET_HEIGHT, MODEL_MAX_WIDGET_HEIGHT, MAX_WIDGET_HEIGHT, SHARED_CANVAS_REVISION_PATTERN, CANVAS_SNAPSHOT_ID_PATTERN, CANVAS_PROJECT_ID_PATTERN, MAX_WIDGET_AREA, MAX_ENABLED_PLUGINS, MAX_PLUGIN_CONNECT_ORIGINS, normalizeUiEffort, normalizedDiagramSourceFormat, legacyDiagramSourceFormat };
