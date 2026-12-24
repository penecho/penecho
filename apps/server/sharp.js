"use strict";
// Opening Tasks does not require native image codecs. Explicit WebP
// configuration checks still fail immediately when the encoder is absent.
let sharp;
function imageEncoder() {
  if (sharp === undefined) {
    try { sharp = require("sharp"); } catch { sharp = null; }
  }
  return sharp;
}
const encoderStatus = () => sharp === undefined ? null : Boolean(sharp);
module.exports = { imageEncoder, encoderStatus };
