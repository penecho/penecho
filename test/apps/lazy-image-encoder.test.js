"use strict";
require("../helpers/safety.js");
const { test } = require("node:test");
const assert = require("node:assert/strict");

test("the server loads the image codec on first use and keeps lossless WebP output", async () => {
  const { imageEncoder, encoderStatus } = require("../../apps/server/sharp.js");
  const { prepareOutboundAtlas } = require("../../apps/server/model-call.js");
  assert.equal(encoderStatus(),null);
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const result = await prepareOutboundAtlas(png);
  if (result.encoding.configuredFormat === "png") {
    assert.equal(result.preferredImage,png);
    assert.equal(encoderStatus(),null);
    return;
  }
  assert.equal(encoderStatus(),true);
  assert.equal(result.preferred.mimeType,"image/webp");
  assert.equal(result.encoding.lossless,true);
  const bytes = buffer => imageEncoder()(buffer).ensureAlpha().raw().toBuffer();
  assert.deepEqual(await bytes(result.preferred.buffer),await bytes(result.source.buffer));
});
