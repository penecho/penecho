"use strict";
// Notes & Cards, kept here and in step with Cloud.
const path = require("path");
const { NoteLibrary } = require("../../modules/canvas/note-library.js");
const { CLOUD_STATE_DIRECTORY, STATE_DIRECTORY } = require("../../packages/platform/places.js");
const { app } = require("./app.js");
const { log } = require("./log.js");

const noteLibrary = new NoteLibrary(path.join(STATE_DIRECTORY || CLOUD_STATE_DIRECTORY, "notes-and-cards"), () => app.cloudConnector);
const syncNotes = () => noteLibrary.syncCloud().catch(error => log({ type:"notes-cloud-sync-failed", code:String(error.code || error.status || "sync_failed") }));

module.exports = { noteLibrary, syncNotes };
