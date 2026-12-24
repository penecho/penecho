"use strict";
require("../helpers/safety.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Readable } = require("node:stream");
const { execFileSync } = require("node:child_process");

const {
  MODEL_ID,
  PACK_DIR_NAME,
  DEFAULT_DIM,
  DEFAULT_VOCAB_SIZE,
  MAX_TOKENS,
  createTokenizer,
  parseOnnxHeader,
  streamSliceOnnxToFile,
  quantizeUnitFloat32ToInt8,
  cosineInt8,
  createSemanticEncoder,
} = require("../../packages/language/semantic-encoder.js");
const { buildSemanticPack } = require("../../tooling/build/build-semantic-pack.js");

// ---------------------------------------------------------------------------
// Protobuf encoder helpers to build realistic synthetic ONNX binaries
// ---------------------------------------------------------------------------

function encodeVarint(value) {
  let v = typeof value === "bigint" ? value : BigInt(value);
  if (v < 0n) v = BigInt.asUintN(64, v);
  const bytes = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v !== 0n) b |= 0x80;
    bytes.push(b);
  } while (v !== 0n);
  return Buffer.from(bytes);
}

function pbTag(fieldNumber, wireType) {
  return encodeVarint((BigInt(fieldNumber) << 3n) | BigInt(wireType));
}

function pbVarintField(fieldNumber, value) {
  return Buffer.concat([pbTag(fieldNumber, 0), encodeVarint(value)]);
}

function pbBytesField(fieldNumber, buf) {
  const payload = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  return Buffer.concat([pbTag(fieldNumber, 2), encodeVarint(payload.length), payload]);
}

function pbFloat32(value) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(value, 0);
  return b;
}

function buildSyntheticOnnx({
  vocabSize,
  fullDim,
  scale = 1.18451988697052,
  zeroPoint = 131,
  dataType = 2, // 2 = UINT8, 3 = INT8
  weightsBuf,
  packed = true,
  useRawScalars = false,
}) {
  const rawWeights = weightsBuf || Buffer.alloc(vocabSize * fullDim, zeroPoint & 0xff);
  assert.equal(rawWeights.length, vocabSize * fullDim);

  // Scale tensor: embedding.weight_scale (data_type = 1 FLOAT)
  const scaleFields = [
    pbVarintField(2, 1), // data_type = FLOAT
    pbBytesField(8, Buffer.from("embedding.weight_scale", "utf8")),
  ];
  if (useRawScalars) {
    scaleFields.push(pbBytesField(9, pbFloat32(scale)));
  } else if (packed) {
    scaleFields.push(pbBytesField(4, pbFloat32(scale)));
  } else {
    scaleFields.push(Buffer.concat([pbTag(4, 5), pbFloat32(scale)]));
  }
  const scaleTensor = Buffer.concat(scaleFields);

  // Zero point tensor: embedding.weight_zero_point
  const zpFields = [
    pbVarintField(2, dataType),
    pbBytesField(8, Buffer.from("embedding.weight_zero_point", "utf8")),
  ];
  if (useRawScalars) {
    const b = Buffer.alloc(1);
    if (dataType === 3) b.writeInt8(zeroPoint, 0);
    else b.writeUInt8(zeroPoint, 0);
    zpFields.push(pbBytesField(9, b));
  } else if (packed) {
    zpFields.push(pbBytesField(5, encodeVarint(zeroPoint)));
  } else {
    zpFields.push(pbVarintField(5, zeroPoint));
  }
  const zpTensor = Buffer.concat(zpFields);

  // Quantized weight tensor: embedding.weight_quantized
  const weightFields = [];
  if (packed) {
    weightFields.push(pbBytesField(1, Buffer.concat([encodeVarint(vocabSize), encodeVarint(fullDim)])));
  } else {
    weightFields.push(pbVarintField(1, vocabSize));
    weightFields.push(pbVarintField(1, fullDim));
  }
  weightFields.push(pbVarintField(2, dataType));
  weightFields.push(pbBytesField(8, Buffer.from("embedding.weight_quantized", "utf8")));
  weightFields.push(pbBytesField(9, rawWeights));
  const weightTensor = Buffer.concat(weightFields);

  // Fake GraphProto node + name + initializers (field 5)
  const fakeNode = pbBytesField(4, Buffer.from("EmbeddingBag", "utf8"));
  const graph = Buffer.concat([
    pbBytesField(1, fakeNode),
    pbBytesField(2, Buffer.from("static-embedding-graph", "utf8")),
    pbBytesField(5, scaleTensor),
    pbBytesField(5, zpTensor),
    pbBytesField(5, weightTensor),
  ]);

  // ModelProto: ir_version=8 (field 1), producer_name (field 2), graph (field 7)
  const model = Buffer.concat([
    pbVarintField(1, 8),
    pbBytesField(2, Buffer.from("penecho-test", "utf8")),
    pbBytesField(7, graph),
  ]);

  return { model, rawWeights };
}

function makeSyntheticTokenizerJson() {
  const vocab = {
    "[PAD]": 0,
    "[UNK]": 100,
    "[CLS]": 101,
    "[SEP]": 102,
    "[MASK]": 103,
    security: 10,
    securite: 11,
    auth: 12,
    oauth: 13,
    token: 14,
    "##ization": 15,
    "##s": 16,
    安: 17,
    全: 18,
    检: 19,
    查: 20,
    cooking: 21,
    recipe: 22,
    uber: 23,
    electricite: 24,
    ",": 25,
    "/": 26,
    "!": 27,
    v2: 28,
    a: 29,
  };
  return {
    version: "1.0",
    added_tokens: [
      { id: 0, content: "[PAD]", special: true },
      { id: 100, content: "[UNK]", special: true },
      { id: 101, content: "[CLS]", special: true },
      { id: 102, content: "[SEP]", special: true },
      { id: 103, content: "[MASK]", special: true },
    ],
    normalizer: {
      type: "BertNormalizer",
      clean_text: true,
      handle_chinese_chars: true,
      strip_accents: null,
      lowercase: true,
    },
    pre_tokenizer: { type: "BertPreTokenizer" },
    model: {
      type: "WordPiece",
      unk_token: "[UNK]",
      continuing_subword_prefix: "##",
      max_input_chars_per_word: 20,
      vocab,
    },
  };
}

function makeSemanticMatrix(vocabSize, dim, zeroPoint = 128) {
  const buf = Buffer.alloc(vocabSize * dim, zeroPoint);
  const setRow = (id, vec) => {
    for (let j = 0; j < dim; j++) {
      const val = vec[j] || 0;
      buf[id * dim + j] = Math.max(0, Math.min(255, Math.round(zeroPoint + val)));
    }
  };
  // Put security/auth/安全 in the same direction (dim 0..3 positive)
  const secDir = new Array(dim).fill(0);
  secDir[0] = 60; secDir[1] = 40; secDir[2] = 20;
  for (const id of [10, 11, 12, 13, 14, 17, 18, 19, 20]) setRow(id, secDir);

  // Put cooking/recipe in an orthogonal direction (dim 4..5 positive)
  const cookDir = new Array(dim).fill(0);
  cookDir[4] = 60; cookDir[5] = 40;
  for (const id of [21, 22]) setRow(id, cookDir);

  // Put generic token 'a' along dim 6
  const otherDir = new Array(dim).fill(0);
  otherDir[6] = 50;
  setRow(29, otherDir);

  return buf;
}

function chunkedAsyncIterable(buf, chunkSize) {
  return (async function* () {
    for (let i = 0; i < buf.length; i += chunkSize) {
      yield buf.subarray(i, Math.min(buf.length, i + chunkSize));
    }
  })();
}

function chunkedWebReadableStream(buf, chunkSize) {
  let pos = 0;
  return new ReadableStream({
    pull(controller) {
      if (pos >= buf.length) {
        controller.close();
        return;
      }
      const next = buf.subarray(pos, Math.min(buf.length, pos + chunkSize));
      pos += next.length;
      controller.enqueue(new Uint8Array(next));
    },
  });
}

function makeTempDir(t, prefix = "sem-enc-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test("exports expected constants and functions", () => {
  assert.equal(MODEL_ID, "static-similarity-mrl-multilingual-v1");
  assert.equal(PACK_DIR_NAME, "static-mrl-multilingual-v1");
  assert.equal(DEFAULT_DIM, 256);
  assert.equal(DEFAULT_VOCAB_SIZE, 105879);
  assert.equal(MAX_TOKENS, 64);
  assert.equal(typeof createTokenizer, "function");
  assert.equal(typeof parseOnnxHeader, "function");
  assert.equal(typeof streamSliceOnnxToFile, "function");
  assert.equal(typeof quantizeUnitFloat32ToInt8, "function");
  assert.equal(typeof cosineInt8, "function");
  assert.equal(typeof createSemanticEncoder, "function");
});

test("createTokenizer handles BertNormalizer, CJK splitting, punctuation, WordPiece, and special tokens", () => {
  const tokJson = makeSyntheticTokenizerJson();
  const tok = createTokenizer(tokJson);

  // Lowercase + accent stripping (strip_accents: null follows lowercase: true)
  assert.deepEqual(tok.encodeIds("Sécurité Électricité Über"), [11, 24, 23]);

  // CJK isolation + punctuation splitting + WordPiece ## subwords + control char cleaning
  assert.deepEqual(
    tok.encodeIds("Auth/OAuth,\t\n\0\uFFFDtokenization 安全检查 v2!"),
    [12, 26, 13, 25, 14, 15, 17, 18, 19, 20, 28, 27]
  );

  // Special tokens excluded; [UNK] skipped when other tokens exist
  assert.deepEqual(
    tok.encodeIds("[CLS] security unknownword [SEP] [PAD] [MASK] auth"),
    [10, 12]
  );

  // Word exceeding max_input_chars_per_word (20) becomes [UNK] and is skipped when known tokens exist
  assert.deepEqual(tok.encodeIds("aaaaaaaaaaaaaaaaaaaaaaaaa security"), [10]);

  // Empty / whitespace / only special / only unknown returns []
  assert.deepEqual(tok.encodeIds(""), []);
  assert.deepEqual(tok.encodeIds("   \t\n\0\uFFFD "), []);
  assert.deepEqual(tok.encodeIds("[PAD] [CLS] [SEP] [MASK]"), []);
  assert.deepEqual(tok.encodeIds("totallyunknownword"), []);

  // maxTokens truncation
  const longText = Array(100).fill("security").join(" ");
  assert.equal(tok.encodeIds(longText).length, 64);
  assert.equal(tok.encodeIds(longText, { maxTokens: 5 }).length, 5);

  // Explicit strip_accents: false preserves accents (so 'sécurité' misses 'securite')
  const noStrip = createTokenizer({
    ...tokJson,
    normalizer: { ...tokJson.normalizer, strip_accents: false },
  });
  assert.deepEqual(noStrip.encodeIds("Sécurité"), []);
});

test("parseOnnxHeader parses packed/unpacked UINT8 & INT8 headers and reports incomplete buffers cleanly", () => {
  const vocabSize = 12;
  const fullDim = 16;
  const { model } = buildSyntheticOnnx({
    vocabSize,
    fullDim,
    scale: 1.18451988697052,
    zeroPoint: 131,
    dataType: 2,
    packed: true,
  });

  const full = parseOnnxHeader(model);
  assert.equal(full.complete, true);
  assert.ok(Math.abs(full.scale - 1.18451988697052) < 1e-6);
  assert.equal(full.zeroPoint, 131);
  assert.equal(full.vocabSize, vocabSize);
  assert.equal(full.fullDim, fullDim);
  assert.equal(full.dataType, 2);
  assert.equal(full.rawLength, vocabSize * fullDim);
  assert.equal(full.rawOffset + full.rawLength, model.length);

  // Every prefix strictly shorter than rawOffset must return { complete: false }
  for (let cut = 0; cut < full.rawOffset; cut++) {
    const partial = parseOnnxHeader(model.subarray(0, cut));
    assert.equal(partial.complete, false, `expected incomplete at byte ${cut}/${full.rawOffset}`);
  }
  // Exact header prefix (0 bytes of raw_data yet) must succeed!
  const exactHeader = parseOnnxHeader(model.subarray(0, full.rawOffset));
  assert.equal(exactHeader.complete, true);
  assert.equal(exactHeader.rawOffset, full.rawOffset);

  // INT8 with negative zeroPoint + unpacked fields
  const { model: int8Model } = buildSyntheticOnnx({
    vocabSize: 8,
    fullDim: 32,
    scale: 0.75,
    zeroPoint: -13,
    dataType: 3,
    packed: false,
  });
  const parsedInt8 = parseOnnxHeader(int8Model);
  assert.equal(parsedInt8.complete, true);
  assert.equal(parsedInt8.dataType, 3);
  assert.equal(parsedInt8.zeroPoint, -13);
  assert.ok(Math.abs(parsedInt8.scale - 0.75) < 1e-6);
  assert.equal(parsedInt8.vocabSize, 8);
  assert.equal(parsedInt8.fullDim, 32);

  // raw_data encoded scalars
  const { model: rawScalarModel } = buildSyntheticOnnx({
    vocabSize: 4,
    fullDim: 8,
    scale: 0.5,
    zeroPoint: 120,
    dataType: 2,
    useRawScalars: true,
  });
  const parsedRawScalars = parseOnnxHeader(rawScalarModel);
  assert.equal(parsedRawScalars.complete, true);
  assert.ok(Math.abs(parsedRawScalars.scale - 0.5) < 1e-6);
  assert.equal(parsedRawScalars.zeroPoint, 120);
});

test("streamSliceOnnxToFile slices UINT8 & INT8 across Node Readable, Web ReadableStream, and AsyncIterable with tiny chunks", async t => {
  const dir = makeTempDir(t);
  const vocabSize = 20;
  const fullDim = 40;
  const dim = 12;

  const weights = Buffer.alloc(vocabSize * fullDim);
  for (let r = 0; r < vocabSize; r++) {
    for (let c = 0; c < fullDim; c++) {
      weights[r * fullDim + c] = (r * 13 + c * 7) & 0xff;
    }
  }
  const { model } = buildSyntheticOnnx({
    vocabSize,
    fullDim,
    scale: 1.25,
    zeroPoint: 131,
    dataType: 2,
    weightsBuf: weights,
  });

  const expectedOut = Buffer.alloc(vocabSize * dim);
  for (let r = 0; r < vocabSize; r++) {
    weights.copy(expectedOut, r * dim, r * fullDim, r * fullDim + dim);
  }
  const expectedSha = crypto.createHash("sha256").update(expectedOut).digest("hex");

  // 1. AsyncIterable with 7-byte chunks
  const out1 = path.join(dir, "sliced-async.bin");
  let progressCalls = 0;
  const res1 = await streamSliceOnnxToFile({
    stream: chunkedAsyncIterable(model, 7),
    outPath: out1,
    dim,
    onProgress: () => { progressCalls++; },
  });
  assert.equal(res1.vocabSize, vocabSize);
  assert.equal(res1.fullDim, fullDim);
  assert.equal(res1.dim, dim);
  assert.equal(res1.zeroPoint, 131);
  assert.equal(res1.bytes, vocabSize * dim);
  assert.equal(res1.sha256, expectedSha);
  assert.ok(progressCalls > 0);
  assert.deepEqual(fs.readFileSync(out1), expectedOut);

  // 2. Web ReadableStream with 13-byte chunks
  const out2 = path.join(dir, "sliced-web.bin");
  const res2 = await streamSliceOnnxToFile({
    stream: chunkedWebReadableStream(model, 13),
    outPath: out2,
    dim,
  });
  assert.equal(res2.sha256, expectedSha);
  assert.deepEqual(fs.readFileSync(out2), expectedOut);

  // 3. Node Readable with INT8 (data_type=3) shifts bytes & zeroPoint by +128
  const int8Weights = Buffer.alloc(vocabSize * fullDim);
  for (let r = 0; r < vocabSize; r++) {
    for (let c = 0; c < fullDim; c++) {
      const signedVal = ((r * 17 + c * 5) % 256) - 128; // -128..127
      int8Weights.writeInt8(signedVal, r * fullDim + c);
    }
  }
  const { model: int8Model } = buildSyntheticOnnx({
    vocabSize,
    fullDim,
    scale: 0.8,
    zeroPoint: -10,
    dataType: 3,
    weightsBuf: int8Weights,
  });
  const out3 = path.join(dir, "sliced-int8.bin");
  const res3 = await streamSliceOnnxToFile({
    stream: Readable.from(chunkedAsyncIterable(int8Model, 11)),
    outPath: out3,
    dim,
  });
  assert.equal(res3.zeroPoint, 118); // -10 + 128
  const out3Buf = fs.readFileSync(out3);
  for (let r = 0; r < vocabSize; r++) {
    for (let c = 0; c < dim; c++) {
      const origSigned = int8Weights.readInt8(r * fullDim + c);
      const origDequant = (origSigned - -10) * 0.8;
      const u8Val = out3Buf[r * dim + c];
      const u8Dequant = (u8Val - res3.zeroPoint) * res3.scale;
      assert.ok(Math.abs(origDequant - u8Dequant) < 1e-5);
    }
  }

  // 4. AbortSignal cancels and cleans up partial file
  const ac = new AbortController();
  const outAbort = path.join(dir, "sliced-abort.bin");
  let seenChunks = 0;
  const abortStream = (async function* () {
    for (let i = 0; i < model.length; i += 64) {
      if (++seenChunks === 3) ac.abort();
      yield model.subarray(i, Math.min(model.length, i + 64));
    }
  })();
  await assert.rejects(
    streamSliceOnnxToFile({ stream: abortStream, outPath: outAbort, dim, signal: ac.signal }),
    err => err && err.name === "AbortError"
  );
  assert.equal(fs.existsSync(outAbort), false);

  // 5. Truncated stream rejects and cleans up partial file
  const outTrunc = path.join(dir, "sliced-trunc.bin");
  await assert.rejects(
    streamSliceOnnxToFile({
      stream: chunkedAsyncIterable(model.subarray(0, model.length - 10), 64),
      outPath: outTrunc,
      dim,
    }),
    /Truncated ONNX/
  );
  assert.equal(fs.existsSync(outTrunc), false);
});

test("quantizeUnitFloat32ToInt8 and cosineInt8 compute accurate bounded cosine similarity", () => {
  const v1 = new Float32Array([3, 4, 0, 0, 0, 0, 0, 0]); // non-unit -> [0.6, 0.8, 0...]
  const vOpp = new Float32Array([-3, -4, 0, 0, 0, 0, 0, 0]);
  const vOrth = new Float32Array([0, 0, 5, 12, 0, 0, 0, 0]);

  const q1 = quantizeUnitFloat32ToInt8(v1);
  assert.ok(Buffer.isBuffer(q1.blob));
  assert.equal(q1.blob.length, 8);
  assert.equal(q1.scale, 1 / 127);

  const unitV1 = new Float32Array([0.6, 0.8, 0, 0, 0, 0, 0, 0]);
  const selfCos = cosineInt8(unitV1, q1.blob, q1.scale);
  assert.ok(selfCos > 0.999 && selfCos <= 1.0, `unexpected selfCos: ${selfCos}`);

  const oppCos = cosineInt8(vOpp, q1.blob, q1.scale);
  assert.ok(oppCos < -0.999 && oppCos >= -1.0, `unexpected oppCos: ${oppCos}`);

  const orthCos = cosineInt8(vOrth, q1.blob, q1.scale);
  assert.ok(Math.abs(orthCos) < 1e-6, `unexpected orthCos: ${orthCos}`);

  // Zero vector edge case
  const qZero = quantizeUnitFloat32ToInt8(new Float32Array(8));
  assert.equal(cosineInt8(unitV1, qZero.blob, qZero.scale), 0);
  assert.equal(cosineInt8(new Float32Array(8), q1.blob, q1.scale), 0);
});

test("createSemanticEncoder lifecycle: pre-sliced pack download, SHA-256 verification, encode, LRU, enable/disable, remove", async t => {
  const stateDir = makeTempDir(t);
  const vocabSize = 110;
  const dim = 16;
  const zeroPoint = 128;
  const scale = 0.5;
  const tokJson = makeSyntheticTokenizerJson();
  const tokBytes = Buffer.from(JSON.stringify(tokJson), "utf8");
  const weightsBytes = makeSemanticMatrix(vocabSize, dim, zeroPoint);
  const sha256 = crypto.createHash("sha256").update(weightsBytes).digest("hex");
  const manifestObj = {
    id: MODEL_ID,
    version: 1,
    dim,
    vocabSize,
    quantization: "uint8",
    scale,
    zeroPoint,
    sha256,
    bytes: weightsBytes.length,
    createdAt: new Date().toISOString(),
  };

  let fetchCalls = 0;
  const mockFetch = async url => {
    fetchCalls++;
    if (url.endsWith("/manifest.json")) {
      return new Response(JSON.stringify(manifestObj), { status: 200 });
    }
    if (url.endsWith("/tokenizer.json")) {
      return new Response(tokBytes, { status: 200 });
    }
    if (url.endsWith("/embeddings-256-u8.bin")) {
      return new Response(chunkedWebReadableStream(weightsBytes, 128), {
        status: 200,
        headers: { "content-length": String(weightsBytes.length) },
      });
    }
    return new Response("not found", { status: 404 });
  };

  const stateLog = [];
  const enc = createSemanticEncoder({
    stateDir,
    env: { PENECHO_SEMANTIC_PACK_URL: "https://pack.example.test/v1/" },
    fetchImpl: mockFetch,
    onStateChange: s => stateLog.push(s.state),
  });
  t.after(() => enc.close());

  // Initial state: not_installed
  assert.equal(enc.status().state, "not_installed");
  assert.equal(enc.status().available, false);
  assert.equal(enc.status().modelId, MODEL_ID);
  assert.equal(enc.isReady(), false);
  assert.equal(enc.getModelId(), "");
  assert.equal(enc.encode("security"), null);

  // Deduplicated concurrent download calls
  const [st1, st2] = await Promise.all([enc.download(), enc.download()]);
  assert.equal(fetchCalls, 3);
  assert.equal(st1.state, "ready");
  assert.equal(st2.state, "ready");
  assert.equal(st1.available, true);
  assert.equal(enc.isReady(), true);
  assert.equal(enc.getModelId(), MODEL_ID);
  assert.ok(stateLog.includes("downloading"));
  assert.equal(stateLog[stateLog.length - 1], "ready");

  // No .tmp files left behind
  const packDir = path.join(stateDir, "models", PACK_DIR_NAME);
  const files = fs.readdirSync(packDir);
  assert.equal(files.some(f => f.endsWith(".tmp")), false);

  // Encoding accuracy & multilingual similarity
  const vSecEn = enc.encode("security oauth");
  const vSecZh = enc.encode("安全检查");
  const vCook = enc.encode("cooking recipe");
  assert.ok(vSecEn instanceof Float32Array && vSecEn.length === dim);
  assert.ok(vSecZh instanceof Float32Array && vSecZh.length === dim);
  assert.ok(vCook instanceof Float32Array && vCook.length === dim);

  // Verify L2 norm ≈ 1.0
  let normSq = 0;
  for (let i = 0; i < dim; i++) normSq += vSecEn[i] * vSecEn[i];
  assert.ok(Math.abs(Math.sqrt(normSq) - 1) < 1e-5);

  const qSecZh = quantizeUnitFloat32ToInt8(vSecZh);
  const qCook = quantizeUnitFloat32ToInt8(vCook);
  const simSame = cosineInt8(vSecEn, qSecZh.blob, qSecZh.scale);
  const simDiff = cosineInt8(vSecEn, qCook.blob, qCook.scale);
  assert.ok(simSame > 0.99, `expected high cross-lingual similarity, got ${simSame}`);
  assert.ok(Math.abs(simDiff) < 0.05, `expected low unrelated similarity, got ${simDiff}`);

  // encodeBatch & empty/unknown input
  const batch = enc.encodeBatch(["security", "", "[CLS] [SEP]", "cooking"]);
  assert.equal(batch.length, 4);
  assert.ok(batch[0] instanceof Float32Array);
  assert.equal(batch[1], null);
  assert.equal(batch[2], null);
  assert.ok(batch[3] instanceof Float32Array);

  // LRU cache returns cached instance on hit & evicts cleanly past 64 entries
  const firstRef = enc.encode("security");
  const secondRef = enc.encode("security");
  assert.equal(firstRef, secondRef);
  for (let i = 0; i < 70; i++) {
    enc.encode(`security ${"a ".repeat((i % 8) + 1)}${"!".repeat((i % 5) + 1)}${i}`);
  }
  const afterEvict = enc.encode("security");
  assert.notEqual(afterEvict, firstRef);
  assert.deepEqual(Array.from(afterEvict), Array.from(firstRef));

  // setEnabled toggles availability without removing pack
  const disabledStatus = enc.setEnabled(false);
  assert.equal(disabledStatus.state, "ready");
  assert.equal(disabledStatus.enabled, false);
  assert.equal(disabledStatus.available, false);
  assert.equal(enc.isReady(), false);
  assert.equal(enc.getModelId(), "");
  assert.equal(enc.encode("security"), null);

  const reenabled = enc.setEnabled(true);
  assert.equal(reenabled.available, true);
  assert.ok(enc.encode("security") instanceof Float32Array);

  // remove deletes pack dir cleanly
  const removed = enc.remove();
  assert.equal(removed.state, "not_installed");
  assert.equal(removed.available, false);
  assert.equal(fs.existsSync(packDir), false);

  // close is idempotent
  enc.close();
  enc.close();
});

test("createSemanticEncoder detects SHA-256 mismatch, supports HF streaming fallback, and handles cancel()", async t => {
  const stateDir = makeTempDir(t);
  const vocabSize = 110;
  const fullDim = 512;
  const tokBytes = Buffer.from(JSON.stringify(makeSyntheticTokenizerJson()), "utf8");
  const fullWeights = makeSemanticMatrix(vocabSize, fullDim, 131);
  const { model: onnxBuf } = buildSyntheticOnnx({
    vocabSize,
    fullDim,
    scale: 1.18451988697052,
    zeroPoint: 131,
    dataType: 2,
    weightsBuf: fullWeights,
  });

  // 1. Pre-sliced pack with wrong SHA-256 -> state: 'error'
  const badFetch = async url => {
    if (url.endsWith("/manifest.json")) {
      return new Response(
        JSON.stringify({
          id: MODEL_ID,
          version: 1,
          dim: 16,
          vocabSize,
          quantization: "uint8",
          scale: 1,
          zeroPoint: 128,
          sha256: "0".repeat(64),
          bytes: vocabSize * 16,
        }),
        { status: 200 }
      );
    }
    if (url.endsWith("/tokenizer.json")) return new Response(tokBytes, { status: 200 });
    return new Response(Buffer.alloc(vocabSize * 16, 128), { status: 200 });
  };
  const encBad = createSemanticEncoder({ stateDir, fetchImpl: badFetch });
  t.after(() => encBad.close());
  const errStatus = await encBad.download({ packUrl: "https://bad.example.test" });
  assert.equal(errStatus.state, "error");
  assert.match(errStatus.error, /SHA-256/i);
  assert.equal(encBad.isReady(), false);

  // 2. Direct HF streaming fallback slices fullDim=512 -> DEFAULT_DIM=256
  const hfFetch = async url => {
    if (url.includes("tokenizer.json")) return new Response(tokBytes, { status: 200 });
    if (url.includes("model_uint8.onnx")) {
      return new Response(chunkedWebReadableStream(onnxBuf, 512), {
        status: 200,
        headers: { "content-length": String(onnxBuf.length) },
      });
    }
    return new Response("not found", { status: 404 });
  };
  const encHf = createSemanticEncoder({ stateDir, env: {}, fetchImpl: hfFetch });
  t.after(() => encHf.close());
  const readySt = await encHf.download({
    tokenizerUrl: "https://hf.test/tokenizer.json",
    onnxUrl: "https://hf.test/model_uint8.onnx",
  });
  assert.equal(readySt.state, "ready");
  assert.equal(readySt.dim, DEFAULT_DIM);
  assert.equal(readySt.bytes, vocabSize * DEFAULT_DIM);
  const vec = encHf.encode("security");
  assert.ok(vec instanceof Float32Array && vec.length === DEFAULT_DIM);
  encHf.remove();

  // 3. cancel() aborts in-flight download and cleans .tmp files
  let releaseWait;
  const slowFetch = async (url, { signal }) => {
    if (url.includes("tokenizer.json")) return new Response(tokBytes, { status: 200 });
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(onnxBuf.subarray(0, 64)));
          signal.addEventListener("abort", () => {
            try { controller.error(Object.assign(new Error("Aborted"), { name: "AbortError" })); } catch {}
            if (releaseWait) releaseWait();
          });
        },
      }),
      { status: 200, headers: { "content-length": String(onnxBuf.length) } }
    );
  };
  const encCancel = createSemanticEncoder({ stateDir, env: {}, fetchImpl: slowFetch });
  t.after(() => encCancel.close());
  const dlPromise = encCancel.download({
    tokenizerUrl: "https://hf.test/tokenizer.json",
    onnxUrl: "https://hf.test/model_uint8.onnx",
  });
  await new Promise(resolve => setTimeout(resolve, 25));
  const afterCancel = encCancel.cancel();
  assert.equal(afterCancel.state, "not_installed");
  const dlResult = await dlPromise;
  assert.equal(dlResult.state, "not_installed");
  const packDir = path.join(stateDir, "models", PACK_DIR_NAME);
  if (fs.existsSync(packDir)) {
    assert.equal(fs.readdirSync(packDir).some(f => f.endsWith(".tmp")), false);
  }
});

test("createSemanticEncoder handles corrupt/truncated pack files gracefully", t => {
  const stateDir = makeTempDir(t);
  const packDir = path.join(stateDir, "models", PACK_DIR_NAME);
  fs.mkdirSync(packDir, { recursive: true });

  // Corrupt manifest JSON
  fs.writeFileSync(path.join(packDir, "manifest.json"), "{bad json");
  fs.writeFileSync(path.join(packDir, "tokenizer.json"), "{}");
  fs.writeFileSync(path.join(packDir, "embeddings-256-u8.bin"), Buffer.alloc(16));
  const enc1 = createSemanticEncoder({ stateDir });
  t.after(() => enc1.close());
  assert.equal(enc1.status().state, "error");
  assert.equal(enc1.encode("security"), null);

  // Truncated weights file
  fs.writeFileSync(
    path.join(packDir, "manifest.json"),
    JSON.stringify({
      id: MODEL_ID,
      version: 1,
      dim: 16,
      vocabSize: 100,
      quantization: "uint8",
      scale: 1,
      zeroPoint: 128,
      bytes: 1600,
    })
  );
  fs.writeFileSync(path.join(packDir, "tokenizer.json"), JSON.stringify(makeSyntheticTokenizerJson()));
  fs.writeFileSync(path.join(packDir, "embeddings-256-u8.bin"), Buffer.alloc(100)); // should be 1600
  const enc2 = createSemanticEncoder({ stateDir });
  t.after(() => enc2.close());
  assert.equal(enc2.status().state, "error");
  assert.match(enc2.status().error, /mismatch/i);

  // Corrupt tokenizer JSON triggers graceful error on lazy encode()
  fs.writeFileSync(path.join(packDir, "embeddings-256-u8.bin"), Buffer.alloc(1600));
  fs.writeFileSync(path.join(packDir, "tokenizer.json"), "{not-valid-json");
  const enc3 = createSemanticEncoder({ stateDir });
  t.after(() => enc3.close());
  assert.equal(enc3.encode("security"), null);
  assert.equal(enc3.status().state, "error");
});

test("tooling/build/build-semantic-pack.js CLI builds a checksummed pack loadable by createSemanticEncoder", async t => {
  const tmpDir = makeTempDir(t);
  const vocabSize = 110;
  const fullDim = 64;
  const dim = 32;
  const tokPath = path.join(tmpDir, "src-tokenizer.json");
  const onnxPath = path.join(tmpDir, "src-model.onnx");
  const stateDir = path.join(tmpDir, "state");
  const packOut = path.join(stateDir, "models", PACK_DIR_NAME);

  fs.writeFileSync(tokPath, JSON.stringify(makeSyntheticTokenizerJson()), "utf8");
  const { model } = buildSyntheticOnnx({
    vocabSize,
    fullDim,
    scale: 1.18451988697052,
    zeroPoint: 131,
    dataType: 2,
    weightsBuf: makeSemanticMatrix(vocabSize, fullDim, 131),
  });
  fs.writeFileSync(onnxPath, model);

  const scriptPath = path.resolve(__dirname, "../../tooling/build/build-semantic-pack.js");
  const stdout = execFileSync(
    process.execPath,
    [scriptPath, "--onnx", onnxPath, "--tokenizer", tokPath, "--out", packOut, "--dim", String(dim)],
    { encoding: "utf8" }
  );
  const manifest = JSON.parse(stdout);
  assert.equal(manifest.id, MODEL_ID);
  assert.equal(manifest.version, 1);
  assert.equal(manifest.dim, dim);
  assert.equal(manifest.vocabSize, vocabSize);
  assert.equal(manifest.quantization, "uint8");
  assert.equal(manifest.bytes, vocabSize * dim);

  const actualSha = crypto
    .createHash("sha256")
    .update(fs.readFileSync(path.join(packOut, "embeddings-256-u8.bin")))
    .digest("hex");
  assert.equal(manifest.sha256, actualSha);

  // Directly loadable by createSemanticEncoder
  const enc = createSemanticEncoder({ stateDir });
  t.after(() => enc.close());
  assert.equal(enc.isReady(), true);
  assert.equal(enc.status().dim, dim);
  const v = enc.encode("security oauth");
  assert.ok(v instanceof Float32Array && v.length === dim);

  // Also test URL mode programmatically via buildSemanticPack
  const urlOut = path.join(tmpDir, "url-pack");
  const built = await buildSemanticPack({
    outDir: urlOut,
    onnx: "https://hf.test/model_uint8.onnx",
    tokenizer: "https://hf.test/tokenizer.json",
    dim: 16,
    fetchImpl: async url => {
      if (url.includes("tokenizer")) return new Response(fs.readFileSync(tokPath), { status: 200 });
      return new Response(chunkedWebReadableStream(model, 256), { status: 200 });
    },
  });
  assert.equal(built.manifest.dim, 16);
  assert.equal(built.manifest.bytes, vocabSize * 16);
});

test("realistic 27.1 MB synthetic pack (105879 x 256) encodes in < 1 ms/query with < 10 MB heap overhead", t => {
  const stateDir = makeTempDir(t, "sem-bench-");
  const packDir = path.join(stateDir, "models", PACK_DIR_NAME);
  fs.mkdirSync(packDir, { recursive: true });

  const vocabSize = DEFAULT_VOCAB_SIZE;
  const dim = DEFAULT_DIM;
  const totalBytes = vocabSize * dim; // 27,105,024 bytes (~27.1 MB)

  // Write a real 27.1 MB weights file in small chunks so test setup stays low-memory too.
  const weightsPath = path.join(packDir, "embeddings-256-u8.bin");
  const chunkRows = 1024;
  const chunk = Buffer.alloc(chunkRows * dim, 131);
  for (let i = 0; i < chunk.length; i++) chunk[i] = (120 + (i % 25)) & 0xff;
  const wfd = fs.openSync(weightsPath, "w");
  let written = 0;
  while (written < totalBytes) {
    const len = Math.min(chunk.length, totalBytes - written);
    fs.writeSync(wfd, chunk, 0, len);
    written += len;
  }
  fs.closeSync(wfd);

  // Build realistic 105,879-entry tokenizer covering low + high row offsets
  const tokJson = makeSyntheticTokenizerJson();
  const baseVocab = tokJson.model.vocab;
  for (let i = 104; i < vocabSize; i++) {
    baseVocab[`kw${i}`] = i;
  }
  fs.writeFileSync(path.join(packDir, "tokenizer.json"), JSON.stringify(tokJson));
  fs.writeFileSync(
    path.join(packDir, "manifest.json"),
    JSON.stringify({
      id: MODEL_ID,
      version: 1,
      dim,
      vocabSize,
      quantization: "uint8",
      scale: 1.18451988697052,
      zeroPoint: 131,
      sha256: "a".repeat(64),
      bytes: totalBytes,
      createdAt: new Date().toISOString(),
    })
  );

  const enc = createSemanticEncoder({ stateDir });
  t.after(() => enc.close());
  assert.equal(enc.isReady(), true);

  // Warm up lazy open once and measure steady-state lookup heap & latency
  assert.ok(enc.encode("security oauth kw500 kw105800") instanceof Float32Array);
  const heapAfterLoad = process.memoryUsage().heapUsed;

  // Measure 150 distinct uncached queries reading across the full 27.1 MB file
  const queries = [];
  for (let i = 0; i < 150; i++) {
    const a = 500 + i * 500;
    const b = 1000 + ((i * 733) % (vocabSize - 1000));
    const c = 2000 + ((i * 997) % (vocabSize - 2000));
    queries.push(`security kw${a} kw${b} kw${c} kw${vocabSize - 1 - i}`);
  }
  const t0 = performance.now();
  for (const q of queries) {
    const v = enc.encode(q);
    assert.ok(v instanceof Float32Array && v.length === dim);
  }
  const elapsedMs = performance.now() - t0;
  const avgMs = elapsedMs / queries.length;
  const lookupHeapDeltaMb = (process.memoryUsage().heapUsed - heapAfterLoad) / (1024 * 1024);

  t.diagnostic(`27.1 MB pack + 105,879 vocab benchmark: avg=${avgMs.toFixed(3)} ms/query (${queries.length} uncached queries), lookupHeapDelta=${lookupHeapDeltaMb.toFixed(2)} MB`);
  assert.ok(avgMs < 1.0, `Expected < 1 ms/query, got ${avgMs.toFixed(3)} ms`);
  assert.ok(lookupHeapDeltaMb < 10.0, `Expected < 10 MB lookup heap delta, got ${lookupHeapDeltaMb.toFixed(2)} MB`);
});
