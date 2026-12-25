"use strict";
// An error a person may see: a stable code, plain words, and the HTTP status it means. packages/kernel reads the same fields.
const failure = (code, message, status = 400) => Object.assign(new Error(message), { code, status });
module.exports = { failure };
