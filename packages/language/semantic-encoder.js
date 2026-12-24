"use strict";
// Pure-JS local semantic encoder for sentence-transformers/static-similarity-mrl-multilingual-v1
// (256-dim UINT8 Matryoshka slice, ~27 MB on disk, zero native AI runtime, < 10 MB RAM, < 1 ms/query).

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const MODEL_ID = "static-similarity-mrl-multilingual-v1";
const PACK_DIR_NAME = "static-mrl-multilingual-v1";
const DEFAULT_DIM = 256;
const DEFAULT_VOCAB_SIZE = 105879;
const MAX_TOKENS = 64;

const HF_TOKENIZER_URL =
  "https://huggingface.co/sentence-transformers/static-similarity-mrl-multilingual-v1/resolve/main/0_StaticEmbedding/tokenizer.json";
const HF_ONNX_URL =
  "https://huggingface.co/sentence-transformers/static-similarity-mrl-multilingual-v1/resolve/main/onnx/model_uint8.onnx";

const MANIFEST_FILE = "manifest.json";
const TOKENIZER_FILE = "tokenizer.json";
const WEIGHTS_FILE = "embeddings-256-u8.bin";
const LRU_MAX_ENTRIES = 64;
const MAX_ONNX_HEADER_BYTES = 4 * 1024 * 1024; // 4 MB safety cap (real header is ~4 KB)

const COMBINING_MARK_RE = /\p{Mn}+/gu;
const UNICODE_PUNCT_RE = /\p{P}/u;
const UNICODE_CONTROL_RE = /[\p{Cc}\p{Cf}]/u;
const UNICODE_SPACE_RE = /[\s\p{Z}]/u;
const SPECIAL_NAMES_EXCLUDED = ["[PAD]", "[CLS]", "[SEP]", "[MASK]"];

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isChineseChar(cp) {
  return (
    (cp >= 0x4e00 && cp <= 0x9fff) ||
    (cp >= 0x3400 && cp <= 0x4dbf) ||
    (cp >= 0x20000 && cp <= 0x2a6df) ||
    (cp >= 0x2a700 && cp <= 0x2b73f) ||
    (cp >= 0x2b740 && cp <= 0x2b81f) ||
    (cp >= 0x2b820 && cp <= 0x2ceaf) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0x2f800 && cp <= 0x2fa1f)
  );
}

function isBertPunctuation(cp, ch) {
  if (
    (cp >= 33 && cp <= 47) ||
    (cp >= 58 && cp <= 64) ||
    (cp >= 91 && cp <= 96) ||
    (cp >= 123 && cp <= 126)
  ) {
    return true;
  }
  return UNICODE_PUNCT_RE.test(ch);
}

function resolveBertNormalizerConfig(normalizer) {
  let cfg = normalizer;
  if (cfg && cfg.type === "Sequence" && Array.isArray(cfg.normalizers)) {
    cfg = cfg.normalizers.find(n => n && n.type === "BertNormalizer") || cfg.normalizers[0] || {};
  }
  cfg = cfg && typeof cfg === "object" ? cfg : {};
  const cleanText = cfg.clean_text !== false;
  const handleChineseChars = cfg.handle_chinese_chars !== false;
  const lowercase = cfg.lowercase !== false;
  const stripAccents =
    cfg.strip_accents === null || cfg.strip_accents === undefined
      ? lowercase
      : Boolean(cfg.strip_accents);
  return { cleanText, handleChineseChars, lowercase, stripAccents };
}

/**
 * Pure-JS Hugging Face BertNormalizer + BertPreTokenizer + WordPiece tokenizer.
 * Retains only the vocab table and small config so parsed outer JSON can be GC'd.
 */
function createTokenizer(tokenizerJson) {
  const parsed = typeof tokenizerJson === "string" ? JSON.parse(tokenizerJson) : tokenizerJson;
  if (!parsed || typeof parsed !== "object") {
    throw new Error("Invalid tokenizer JSON");
  }
  const model = parsed.model && typeof parsed.model === "object" ? parsed.model : parsed;
  const rawVocab = model.vocab;
  if (!rawVocab || (typeof rawVocab !== "object" && !(rawVocab instanceof Map))) {
    throw new Error("Tokenizer JSON is missing model.vocab");
  }

  const isMap = rawVocab instanceof Map;
  const lookup = token => {
    if (isMap) return rawVocab.get(token);
    return Object.prototype.hasOwnProperty.call(rawVocab, token) ? rawVocab[token] : undefined;
  };

  const { cleanText, handleChineseChars, lowercase, stripAccents } =
    resolveBertNormalizerConfig(parsed.normalizer);

  const unkToken = typeof model.unk_token === "string" ? model.unk_token : "[UNK]";
  const continuingPrefix =
    typeof model.continuing_subword_prefix === "string"
      ? model.continuing_subword_prefix
      : "##";
  const maxInputCharsPerWord =
    Number.isInteger(model.max_input_chars_per_word) && model.max_input_chars_per_word > 0
      ? model.max_input_chars_per_word
      : 100;

  const unkId = lookup(unkToken);
  const excludedIds = new Set();
  const specialTokenMap = new Map();

  for (const name of SPECIAL_NAMES_EXCLUDED) {
    const id = lookup(name);
    if (typeof id === "number") {
      excludedIds.add(id);
      specialTokenMap.set(name, id);
    }
  }
  if (typeof unkId === "number") {
    specialTokenMap.set(unkToken, unkId);
  }
  if (Array.isArray(parsed.added_tokens)) {
    for (const entry of parsed.added_tokens) {
      if (!entry || !entry.special || typeof entry.content !== "string") continue;
      const id = typeof entry.id === "number" ? entry.id : lookup(entry.content);
      if (typeof id === "number") {
        specialTokenMap.set(entry.content, id);
        if (entry.content !== unkToken) excludedIds.add(id);
      }
    }
  }

  const specialKeys = Array.from(specialTokenMap.keys()).sort((a, b) => b.length - a.length);
  const specialSplitRe = specialKeys.length
    ? new RegExp(`(${specialKeys.map(escapeRegex).join("|")})`, "g")
    : null;

  function normalizeSegment(segment) {
    let out = "";
    for (const ch of segment) {
      const cp = ch.codePointAt(0);
      if (cleanText) {
        if (cp === 0 || cp === 0xfffd) continue;
        if (cp === 9 || cp === 10 || cp === 13 || cp === 32 || UNICODE_SPACE_RE.test(ch)) {
          out += " ";
          continue;
        }
        if (UNICODE_CONTROL_RE.test(ch)) continue;
      }
      if (handleChineseChars && isChineseChar(cp)) {
        out += " " + ch + " ";
      } else {
        out += ch;
      }
    }
    if (lowercase) out = out.toLowerCase();
    if (stripAccents) out = out.normalize("NFD").replace(COMBINING_MARK_RE, "");
    return out;
  }

  function preTokenize(text) {
    const words = [];
    let current = "";
    for (const ch of text) {
      const cp = ch.codePointAt(0);
      if (cp === 32 || cp === 9 || cp === 10 || cp === 13 || UNICODE_SPACE_RE.test(ch)) {
        if (current) {
          words.push(current);
          current = "";
        }
        continue;
      }
      if (isBertPunctuation(cp, ch)) {
        if (current) {
          words.push(current);
          current = "";
        }
        words.push(ch);
        continue;
      }
      current += ch;
    }
    if (current) words.push(current);
    return words;
  }

  function wordPieceWord(word, outIds) {
    const direct = lookup(word);
    if (direct !== undefined) {
      outIds.push(direct);
      return;
    }
    const chars = Array.from(word);
    if (chars.length === 0) return;
    if (chars.length > maxInputCharsPerWord) {
      if (unkId !== undefined) outIds.push(unkId);
      return;
    }

    const subIds = [];
    let start = 0;
    let isBad = false;
    while (start < chars.length) {
      let end = chars.length;
      let curId;
      while (start < end) {
        let piece = chars.slice(start, end).join("");
        if (start > 0) piece = continuingPrefix + piece;
        const found = lookup(piece);
        if (found !== undefined) {
          curId = found;
          break;
        }
        end--;
      }
      if (curId === undefined) {
        isBad = true;
        break;
      }
      subIds.push(curId);
      start = end;
    }

    if (isBad) {
      if (unkId !== undefined) outIds.push(unkId);
    } else {
      for (let i = 0; i < subIds.length; i++) outIds.push(subIds[i]);
    }
  }

  function encodeIds(text, { maxTokens = MAX_TOKENS, keepUnk = false } = {}) {
    if (typeof text !== "string" || !text || maxTokens <= 0) return [];

    const segments = specialSplitRe ? text.split(specialSplitRe) : [text];
    const known = [];
    let sawUnk = false;

    for (let s = 0; s < segments.length && known.length < maxTokens; s++) {
      const seg = segments[s];
      if (!seg) continue;

      if (specialTokenMap.has(seg)) {
        const sid = specialTokenMap.get(seg);
        if (sid === unkId) {
          sawUnk = true;
        }
        // Always exclude [PAD], [CLS], [SEP], [MASK] and other special tokens.
        continue;
      }

      const norm = normalizeSegment(seg);
      const words = preTokenize(norm);
      for (let w = 0; w < words.length && known.length < maxTokens; w++) {
        const pieceIds = [];
        wordPieceWord(words[w], pieceIds);
        for (let i = 0; i < pieceIds.length && known.length < maxTokens; i++) {
          const id = pieceIds[i];
          if (excludedIds.has(id)) continue;
          if (unkId !== undefined && id === unkId) {
            sawUnk = true;
            continue;
          }
          known.push(id);
        }
      }
    }

    if (known.length > 0) return known;
    if (keepUnk && sawUnk && unkId !== undefined) return [unkId];
    return [];
  }

  return { encodeIds };
}

// ---------------------------------------------------------------------------
// Minimal pure-JS ONNX protobuf header parser
// ---------------------------------------------------------------------------

function toBuffer(input) {
  if (Buffer.isBuffer(input)) return input;
  if (ArrayBuffer.isView(input)) {
    return Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  }
  if (input instanceof ArrayBuffer) return Buffer.from(input);
  return Buffer.alloc(0);
}

function readVarint(buf, offset, end) {
  let result = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < end) {
    const byte = buf[pos++];
    result |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) {
      return { value: Number(result), bigint: result, next: pos };
    }
    shift += 7n;
    if (shift > 63n) {
      throw new Error("Malformed protobuf varint (> 64 bits)");
    }
  }
  return null;
}

function skipWireField(buf, offset, end, wireType) {
  if (wireType === 0) {
    const v = readVarint(buf, offset, end);
    return v ? v.next : null;
  }
  if (wireType === 1) {
    return offset + 8 <= end ? offset + 8 : null;
  }
  if (wireType === 2) {
    const len = readVarint(buf, offset, end);
    if (!len) return null;
    const next = len.next + len.value;
    return next <= end ? next : null;
  }
  if (wireType === 5) {
    return offset + 4 <= end ? offset + 4 : null;
  }
  throw new Error(`Unsupported protobuf wire type: ${wireType}`);
}

function parseTensorProto(buf, start, tensorEnd) {
  const limit = Math.min(buf.length, tensorEnd);
  let pos = start;
  const dims = [];
  let dataType = 0;
  const floatData = [];
  const int32Data = [];
  const int64Data = [];
  let name = "";
  let rawOffset = -1;
  let rawLength = -1;
  let incomplete = false;
  let reachedStreamingRaw = false;

  while (pos < limit) {
    const tag = readVarint(buf, pos, limit);
    if (!tag) {
      incomplete = true;
      break;
    }
    pos = tag.next;
    const field = Number(tag.bigint >> 3n);
    const wire = Number(tag.bigint & 7n);

    if (field === 1) {
      // dims: repeated int64 (packed or unpacked)
      if (wire === 0) {
        const v = readVarint(buf, pos, limit);
        if (!v) { incomplete = true; break; }
        dims.push(Number(BigInt.asIntN(64, v.bigint)));
        pos = v.next;
      } else if (wire === 2) {
        const len = readVarint(buf, pos, limit);
        if (!len || len.next + len.value > limit) { incomplete = true; break; }
        let p = len.next;
        const pEnd = len.next + len.value;
        while (p < pEnd) {
          const v = readVarint(buf, p, pEnd);
          if (!v) { incomplete = true; break; }
          dims.push(Number(BigInt.asIntN(64, v.bigint)));
          p = v.next;
        }
        if (incomplete) break;
        pos = pEnd;
      } else {
        const next = skipWireField(buf, pos, limit, wire);
        if (next === null) { incomplete = true; break; }
        pos = next;
      }
    } else if (field === 2 && wire === 0) {
      // data_type: int32
      const v = readVarint(buf, pos, limit);
      if (!v) { incomplete = true; break; }
      dataType = Number(BigInt.asIntN(32, v.bigint));
      pos = v.next;
    } else if (field === 4) {
      // float_data: repeated float (packed or unpacked)
      if (wire === 5) {
        if (pos + 4 > limit) { incomplete = true; break; }
        floatData.push(buf.readFloatLE(pos));
        pos += 4;
      } else if (wire === 2) {
        const len = readVarint(buf, pos, limit);
        if (!len || len.next + len.value > limit) { incomplete = true; break; }
        const pEnd = len.next + len.value;
        for (let p = len.next; p + 4 <= pEnd; p += 4) {
          floatData.push(buf.readFloatLE(p));
        }
        pos = pEnd;
      } else {
        const next = skipWireField(buf, pos, limit, wire);
        if (next === null) { incomplete = true; break; }
        pos = next;
      }
    } else if (field === 5) {
      // int32_data: repeated int32 (packed or unpacked)
      if (wire === 0) {
        const v = readVarint(buf, pos, limit);
        if (!v) { incomplete = true; break; }
        int32Data.push(Number(BigInt.asIntN(32, v.bigint)));
        pos = v.next;
      } else if (wire === 2) {
        const len = readVarint(buf, pos, limit);
        if (!len || len.next + len.value > limit) { incomplete = true; break; }
        let p = len.next;
        const pEnd = len.next + len.value;
        while (p < pEnd) {
          const v = readVarint(buf, p, pEnd);
          if (!v) { incomplete = true; break; }
          int32Data.push(Number(BigInt.asIntN(32, v.bigint)));
          p = v.next;
        }
        if (incomplete) break;
        pos = pEnd;
      } else {
        const next = skipWireField(buf, pos, limit, wire);
        if (next === null) { incomplete = true; break; }
        pos = next;
      }
    } else if (field === 7) {
      // int64_data: repeated int64 (packed or unpacked)
      if (wire === 0) {
        const v = readVarint(buf, pos, limit);
        if (!v) { incomplete = true; break; }
        int64Data.push(Number(BigInt.asIntN(64, v.bigint)));
        pos = v.next;
      } else if (wire === 2) {
        const len = readVarint(buf, pos, limit);
        if (!len || len.next + len.value > limit) { incomplete = true; break; }
        let p = len.next;
        const pEnd = len.next + len.value;
        while (p < pEnd) {
          const v = readVarint(buf, p, pEnd);
          if (!v) { incomplete = true; break; }
          int64Data.push(Number(BigInt.asIntN(64, v.bigint)));
          p = v.next;
        }
        if (incomplete) break;
        pos = pEnd;
      } else {
        const next = skipWireField(buf, pos, limit, wire);
        if (next === null) { incomplete = true; break; }
        pos = next;
      }
    } else if (field === 8 && wire === 2) {
      // name: string
      const len = readVarint(buf, pos, limit);
      if (!len || len.next + len.value > limit) { incomplete = true; break; }
      name = buf.toString("utf8", len.next, len.next + len.value);
      pos = len.next + len.value;
    } else if (field === 9 && wire === 2) {
      // raw_data: bytes
      const len = readVarint(buf, pos, limit);
      if (!len) { incomplete = true; break; }
      rawOffset = len.next;
      rawLength = len.value;
      if (rawOffset + rawLength <= limit) {
        pos = rawOffset + rawLength;
      } else {
        // Large quantized weight tensor streaming past current buffer
        reachedStreamingRaw = true;
        break;
      }
    } else {
      const next = skipWireField(buf, pos, limit, wire);
      if (next === null) { incomplete = true; break; }
      pos = next;
    }
  }

  const fullyInside = !incomplete && !reachedStreamingRaw && tensorEnd <= buf.length;
  return {
    dims,
    dataType,
    floatData,
    int32Data,
    int64Data,
    name,
    rawOffset,
    rawLength,
    incomplete,
    reachedStreamingRaw,
    fullyInside,
  };
}

function extractScalarFloat(buf, tensor) {
  if (tensor.floatData.length > 0) return tensor.floatData[0];
  if (
    tensor.rawOffset >= 0 &&
    tensor.rawLength >= 4 &&
    tensor.rawOffset + 4 <= buf.length &&
    tensor.dataType === 1
  ) {
    return buf.readFloatLE(tensor.rawOffset);
  }
  return null;
}

function extractScalarInt(buf, tensor) {
  if (tensor.int32Data.length > 0) return tensor.int32Data[0];
  if (tensor.int64Data.length > 0) return tensor.int64Data[0];
  if (tensor.rawOffset >= 0 && tensor.rawLength >= 1 && tensor.rawOffset + tensor.rawLength <= buf.length) {
    if (tensor.dataType === 2) return buf.readUInt8(tensor.rawOffset);
    if (tensor.dataType === 3) return buf.readInt8(tensor.rawOffset);
    if (tensor.dataType === 6 && tensor.rawLength >= 4) return buf.readInt32LE(tensor.rawOffset);
  }
  return null;
}

/**
 * Pure-JS ONNX header parser for quantized StaticEmbedding models.
 * Returns { complete: false } when more header bytes are needed before raw_data starts.
 */
function parseOnnxHeader(inputBuf) {
  const buf = toBuffer(inputBuf);
  if (buf.length === 0) return { complete: false };

  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos, buf.length);
    if (!tag) return { complete: false };
    pos = tag.next;
    const field = Number(tag.bigint >> 3n);
    const wire = Number(tag.bigint & 7n);

    if (field === 7 && wire === 2) {
      // ModelProto.graph (GraphProto)
      const len = readVarint(buf, pos, buf.length);
      if (!len) return { complete: false };
      const graphStart = len.next;
      const graphEnd = graphStart + len.value;
      const graphLimit = Math.min(buf.length, graphEnd);

      let gPos = graphStart;
      let scale = null;
      let zeroPoint = null;
      let weight = null;

      while (gPos < graphLimit) {
        const gTag = readVarint(buf, gPos, graphLimit);
        if (!gTag) return { complete: false };
        gPos = gTag.next;
        const gField = Number(gTag.bigint >> 3n);
        const gWire = Number(gTag.bigint & 7n);

        if (gField === 5 && gWire === 2) {
          // GraphProto.initializer (TensorProto)
          const tLen = readVarint(buf, gPos, graphLimit);
          if (!tLen) return { complete: false };
          const tStart = tLen.next;
          const tEnd = tStart + tLen.value;
          const tensor = parseTensorProto(buf, tStart, tEnd);

          if (tensor.incomplete) return { complete: false };

          const nameLower = (tensor.name || "").toLowerCase();
          if (
            tensor.fullyInside &&
            (nameLower === "embedding.weight_scale" || /(?:^|\.|_)scale$/.test(nameLower))
          ) {
            const val = extractScalarFloat(buf, tensor);
            if (val !== null && Number.isFinite(val)) scale = val;
          } else if (
            tensor.fullyInside &&
            (nameLower === "embedding.weight_zero_point" || /(?:^|\.|_)zero_point$/.test(nameLower))
          ) {
            const val = extractScalarInt(buf, tensor);
            if (val !== null && Number.isFinite(val)) zeroPoint = val;
          } else if (
            tensor.dims.length === 2 &&
            (tensor.dataType === 2 || tensor.dataType === 3) &&
            tensor.rawOffset >= 0 &&
            tensor.rawLength > 0 &&
            (nameLower === "embedding.weight_quantized" ||
              /(?:^|\.|_)quantized$/.test(nameLower) ||
              tensor.rawLength === tensor.dims[0] * tensor.dims[1])
          ) {
            weight = {
              vocabSize: tensor.dims[0],
              fullDim: tensor.dims[1],
              dataType: tensor.dataType,
              rawOffset: tensor.rawOffset,
              rawLength: tensor.rawLength,
            };
          }

          if (scale !== null && zeroPoint !== null && weight !== null) {
            return {
              complete: true,
              scale,
              zeroPoint,
              vocabSize: weight.vocabSize,
              fullDim: weight.fullDim,
              dataType: weight.dataType,
              rawOffset: weight.rawOffset,
              rawLength: weight.rawLength,
            };
          }

          if (tensor.reachedStreamingRaw || tEnd > buf.length) {
            return { complete: false };
          }
          gPos = tEnd;
        } else {
          const next = skipWireField(buf, gPos, graphLimit, gWire);
          if (next === null) return { complete: false };
          gPos = next;
        }
      }

      if (graphEnd > buf.length) return { complete: false };
      pos = graphEnd;
    } else {
      const next = skipWireField(buf, pos, buf.length, wire);
      if (next === null) return { complete: false };
      pos = next;
    }
  }

  return { complete: false };
}

// ---------------------------------------------------------------------------
// Streaming ONNX row slicer (never buffers 108 MB in RAM)
// ---------------------------------------------------------------------------

function makeAbortError() {
  const err = new Error("Operation aborted");
  err.name = "AbortError";
  return err;
}

async function* iterateStreamChunks(stream, signal) {
  if (!stream) throw new Error("Missing input stream");
  if (typeof stream.getReader === "function") {
    const reader = stream.getReader();
    const onAbort = () => {
      try { reader.cancel().catch(() => {}); } catch {}
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        throw makeAbortError();
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      while (true) {
        if (signal && signal.aborted) throw makeAbortError();
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength > 0) yield toBuffer(value);
      }
    } finally {
      if (signal) signal.removeEventListener("abort", onAbort);
      try { reader.releaseLock(); } catch {}
    }
    return;
  }

  if (typeof stream[Symbol.asyncIterator] === "function") {
    const onAbort = () => {
      if (typeof stream.destroy === "function") {
        try { stream.destroy(); } catch {}
      }
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        throw makeAbortError();
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    try {
      for await (const chunk of stream) {
        if (signal && signal.aborted) throw makeAbortError();
        if (chunk && chunk.length > 0) yield toBuffer(chunk);
      }
    } finally {
      if (signal) signal.removeEventListener("abort", onAbort);
    }
    return;
  }

  if (typeof stream[Symbol.iterator] === "function") {
    for (const chunk of stream) {
      if (signal && signal.aborted) throw makeAbortError();
      if (chunk && chunk.length > 0) yield toBuffer(chunk);
    }
    return;
  }

  throw new Error("Unsupported stream type for streamSliceOnnxToFile");
}

async function streamSliceOnnxToFile({ stream, outPath, dim = DEFAULT_DIM, onProgress, signal }) {
  if (!outPath || typeof outPath !== "string") {
    throw new Error("outPath is required");
  }
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new Error(`Invalid target dim: ${dim}`);
  }
  if (signal && signal.aborted) throw makeAbortError();

  let headerChunks = [];
  let headerBytes = 0;
  let header = null;
  let fd = null;

  let totalRawBytes = 0;
  let rawBytesSeen = 0;
  let rowOffset = 0;
  let isInt8 = false;
  let fullDim = 0;
  let vocabSize = 0;
  let effectiveZeroPoint = 0;

  let outBuf = null;
  let outPos = 0;
  let totalBytesWritten = 0;
  const hash = crypto.createHash("sha256");

  function flushOutBuf() {
    if (outPos <= 0) return;
    const slice = outBuf.subarray(0, outPos);
    fs.writeSync(fd, slice, 0, outPos);
    hash.update(slice);
    totalBytesWritten += outPos;
    outPos = 0;
  }

  function processRawChunk(chunk) {
    if (rawBytesSeen >= totalRawBytes || chunk.length === 0) return;
    const chunkEnd = Math.min(chunk.length, totalRawBytes - rawBytesSeen);
    let pos = 0;
    while (pos < chunkEnd) {
      const avail = chunkEnd - pos;
      if (rowOffset < dim) {
        const take = Math.min(avail, dim - rowOffset);
        let remaining = take;
        while (remaining > 0) {
          const space = outBuf.length - outPos;
          if (space === 0) flushOutBuf();
          const step = Math.min(remaining, outBuf.length - outPos);
          if (isInt8) {
            for (let i = 0; i < step; i++) {
              outBuf[outPos + i] = chunk[pos + i] ^ 0x80;
            }
          } else {
            chunk.copy(outBuf, outPos, pos, pos + step);
          }
          outPos += step;
          pos += step;
          remaining -= step;
        }
        rowOffset += take;
        rawBytesSeen += take;
        if (rowOffset === fullDim) rowOffset = 0;
      } else {
        const skip = Math.min(avail, fullDim - rowOffset);
        pos += skip;
        rowOffset += skip;
        rawBytesSeen += skip;
        if (rowOffset === fullDim) rowOffset = 0;
      }
    }
  }

  try {
    for await (const chunk of iterateStreamChunks(stream, signal)) {
      if (signal && signal.aborted) throw makeAbortError();

      if (!header) {
        headerChunks.push(chunk);
        headerBytes += chunk.length;
        if (headerBytes > MAX_ONNX_HEADER_BYTES) {
          throw new Error("ONNX header exceeded safety limit without finding quantized weights");
        }
        const combined = headerChunks.length === 1 ? headerChunks[0] : Buffer.concat(headerChunks, headerBytes);
        const parsed = parseOnnxHeader(combined);
        if (!parsed.complete) {
          headerChunks = [combined];
          continue;
        }

        if (parsed.dataType !== 2 && parsed.dataType !== 3) {
          throw new Error(`Unsupported ONNX quantized weight dataType: ${parsed.dataType}`);
        }
        if (parsed.vocabSize <= 0 || parsed.fullDim <= 0) {
          throw new Error(`Invalid ONNX weight dimensions: [${parsed.vocabSize}, ${parsed.fullDim}]`);
        }
        if (dim > parsed.fullDim) {
          throw new Error(`Requested dim (${dim}) exceeds ONNX fullDim (${parsed.fullDim})`);
        }
        const expectedRaw = parsed.vocabSize * parsed.fullDim;
        if (parsed.rawLength < expectedRaw) {
          throw new Error(`ONNX raw_data too short: ${parsed.rawLength} < ${expectedRaw}`);
        }

        header = parsed;
        vocabSize = parsed.vocabSize;
        fullDim = parsed.fullDim;
        totalRawBytes = expectedRaw;
        isInt8 = parsed.dataType === 3;
        effectiveZeroPoint = isInt8 ? parsed.zeroPoint + 128 : parsed.zeroPoint;

        fs.mkdirSync(path.dirname(outPath), { recursive: true });
        fd = fs.openSync(outPath, "w");
        outBuf = Buffer.allocUnsafe(Math.min(65536, Math.max(dim * 64, 4096)));

        if (combined.length > parsed.rawOffset) {
          processRawChunk(combined.subarray(parsed.rawOffset));
        }
        // Release header buffer immediately.
        headerChunks = null;

        if (typeof onProgress === "function") {
          onProgress({
            received: rawBytesSeen,
            total: totalRawBytes,
            written: totalBytesWritten + outPos,
            expectedWritten: vocabSize * dim,
          });
        }
      } else {
        processRawChunk(chunk);
        if (typeof onProgress === "function") {
          onProgress({
            received: rawBytesSeen,
            total: totalRawBytes,
            written: totalBytesWritten + outPos,
            expectedWritten: vocabSize * dim,
          });
        }
      }
    }

    if (signal && signal.aborted) throw makeAbortError();
    if (!header) {
      throw new Error("Incomplete ONNX stream: quantized weight header not found");
    }

    flushOutBuf();
    fs.closeSync(fd);
    fd = null;

    const expectedOutBytes = vocabSize * dim;
    if (rawBytesSeen < totalRawBytes || totalBytesWritten !== expectedOutBytes) {
      throw new Error(
        `Truncated ONNX weight stream: read ${rawBytesSeen}/${totalRawBytes} raw bytes (${totalBytesWritten}/${expectedOutBytes} sliced)`
      );
    }

    return {
      vocabSize,
      fullDim,
      dim,
      scale: header.scale,
      zeroPoint: effectiveZeroPoint,
      bytes: totalBytesWritten,
      sha256: hash.digest("hex"),
    };
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
      fd = null;
    }
    try { fs.unlinkSync(outPath); } catch {}
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Vector quantization & cosine similarity (for SQLite helpers.vec BLOBs)
// ---------------------------------------------------------------------------

function quantizeUnitFloat32ToInt8(vec) {
  const len = vec ? vec.length : 0;
  const blob = Buffer.alloc(len);
  const scale = 1 / 127;
  if (len === 0) return { blob, scale };

  let normSq = 0;
  for (let i = 0; i < len; i++) {
    const v = vec[i];
    normSq += v * v;
  }
  if (normSq <= 0 || !Number.isFinite(normSq)) {
    return { blob, scale };
  }

  const invNorm = 1 / Math.sqrt(normSq);
  for (let i = 0; i < len; i++) {
    const q = Math.max(-127, Math.min(127, Math.round(vec[i] * invNorm * 127)));
    blob[i] = q & 0xff;
  }
  return { blob, scale };
}

function cosineInt8(queryFloat32, blobBuffer, scale = 1 / 127) {
  if (!queryFloat32 || !blobBuffer || !scale || !Number.isFinite(scale)) return 0;
  const len = Math.min(queryFloat32.length, blobBuffer.length);
  if (len === 0) return 0;

  let dot = 0;
  let qNormSq = 0;
  for (let i = 0; i < len; i++) {
    const q = queryFloat32[i];
    const raw = blobBuffer[i];
    const b = raw >= 128 ? raw - 256 : raw;
    dot += q * b;
    qNormSq += q * q;
  }
  if (qNormSq <= 0 || !Number.isFinite(qNormSq)) return 0;
  const invQNorm = Math.abs(qNormSq - 1) < 1e-5 ? 1 : 1 / Math.sqrt(qNormSq);
  const cos = dot * scale * invQNorm;
  if (cos > 1) return 1;
  if (cos < -1) return -1;
  return cos;
}

// ---------------------------------------------------------------------------
// Local semantic encoder lifecycle, disk-offset lookup, and atomic downloader
// ---------------------------------------------------------------------------

function validateManifest(manifest) {
  if (!manifest || typeof manifest !== "object") {
    return "Invalid manifest JSON";
  }
  if (typeof manifest.id !== "string" || !manifest.id) {
    return "Manifest missing id";
  }
  if (manifest.version !== 1) {
    return `Unsupported manifest version: ${manifest.version}`;
  }
  if (!Number.isInteger(manifest.dim) || manifest.dim <= 0 || manifest.dim > 4096) {
    return `Invalid manifest dim: ${manifest.dim}`;
  }
  if (!Number.isInteger(manifest.vocabSize) || manifest.vocabSize <= 0) {
    return `Invalid manifest vocabSize: ${manifest.vocabSize}`;
  }
  if (manifest.quantization !== "uint8") {
    return `Unsupported quantization: ${manifest.quantization}`;
  }
  if (typeof manifest.scale !== "number" || !Number.isFinite(manifest.scale) || manifest.scale <= 0) {
    return `Invalid manifest scale: ${manifest.scale}`;
  }
  if (typeof manifest.zeroPoint !== "number" || !Number.isFinite(manifest.zeroPoint)) {
    return `Invalid manifest zeroPoint: ${manifest.zeroPoint}`;
  }
  const expectedBytes = manifest.vocabSize * manifest.dim;
  if (manifest.bytes !== undefined && manifest.bytes !== expectedBytes) {
    return `Manifest bytes (${manifest.bytes}) mismatch vocabSize*dim (${expectedBytes})`;
  }
  return "";
}

async function responseToStream(res) {
  if (res && res.body) return res.body;
  if (res && typeof res.arrayBuffer === "function") {
    const ab = await res.arrayBuffer();
    return (async function* () {
      yield Buffer.from(ab);
    })();
  }
  if (res && typeof res.text === "function") {
    const txt = await res.text();
    return (async function* () {
      yield Buffer.from(txt, "utf8");
    })();
  }
  throw new Error("HTTP response has no readable body");
}

async function writeResponseToFile({ res, outPath, signal, computeSha256 = false, onProgress }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const contentLength = Number(res.headers && typeof res.headers.get === "function"
    ? res.headers.get("content-length")
    : 0) || 0;
  const stream = await responseToStream(res);
  const hash = computeSha256 ? crypto.createHash("sha256") : null;
  let fd = fs.openSync(outPath, "w");
  let bytes = 0;
  try {
    for await (const chunk of iterateStreamChunks(stream, signal)) {
      if (signal && signal.aborted) throw makeAbortError();
      fs.writeSync(fd, chunk, 0, chunk.length);
      if (hash) hash.update(chunk);
      bytes += chunk.length;
      if (typeof onProgress === "function") onProgress(bytes, contentLength);
    }
    fs.closeSync(fd);
    fd = null;
    return { bytes, sha256: hash ? hash.digest("hex") : "" };
  } catch (err) {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
      fd = null;
    }
    try { fs.unlinkSync(outPath); } catch {}
    throw err;
  }
}

function createSemanticEncoder({
  stateDir,
  env = process.env,
  fetchImpl = globalThis.fetch,
  enabled: initialEnabled = true,
  onStateChange = () => {},
} = {}) {
  const packDir = stateDir ? path.join(stateDir, "models", PACK_DIR_NAME) : "";
  const manifestPath = packDir ? path.join(packDir, MANIFEST_FILE) : "";
  const tokenizerPath = packDir ? path.join(packDir, TOKENIZER_FILE) : "";
  const weightsPath = packDir ? path.join(packDir, WEIGHTS_FILE) : "";

  let enabled = Boolean(initialEnabled);
  let state = "not_installed"; // 'not_installed' | 'downloading' | 'ready' | 'error'
  let errorMsg = "";
  let bytes = 0;
  let total = 0;
  let manifest = null;

  let tokenizer = null;
  let fd = null;
  let rowBuf = null;
  const cache = new Map();

  let abortController = null;
  let downloadPromise = null;
  let cancelled = false;
  let closed = false;

  function emitState() {
    try {
      onStateChange(status());
    } catch {
      // Never let listener errors break encoder state transitions.
    }
  }

  function closeHandle() {
    if (fd !== null) {
      try { fs.closeSync(fd); } catch {}
      fd = null;
    }
    rowBuf = null;
  }

  function clearRuntime() {
    closeHandle();
    tokenizer = null;
    cache.clear();
  }

  function cleanupTmpFiles() {
    if (!packDir) return;
    for (const name of [MANIFEST_FILE, TOKENIZER_FILE, WEIGHTS_FILE]) {
      try { fs.unlinkSync(path.join(packDir, `${name}.tmp`)); } catch {}
    }
  }

  function inspectPack() {
    clearRuntime();
    manifest = null;
    errorMsg = "";
    bytes = 0;
    total = 0;

    if (!packDir) {
      state = "not_installed";
      return;
    }

    const hasManifest = fs.existsSync(manifestPath);
    const hasTokenizer = fs.existsSync(tokenizerPath);
    const hasWeights = fs.existsSync(weightsPath);

    if (!hasManifest && !hasTokenizer && !hasWeights) {
      state = "not_installed";
      return;
    }

    if (!hasManifest || !hasTokenizer || !hasWeights) {
      state = "error";
      errorMsg = "Incomplete semantic pack on disk";
      return;
    }

    try {
      const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      const bad = validateManifest(parsed);
      if (bad) {
        state = "error";
        errorMsg = bad;
        return;
      }
      const expectedBytes = parsed.vocabSize * parsed.dim;
      const wStat = fs.statSync(weightsPath);
      if (wStat.size !== expectedBytes) {
        state = "error";
        errorMsg = `Semantic weights size mismatch: expected ${expectedBytes}, got ${wStat.size}`;
        return;
      }
      const tStat = fs.statSync(tokenizerPath);
      if (tStat.size <= 0) {
        state = "error";
        errorMsg = "Semantic tokenizer file is empty";
        return;
      }

      manifest = { ...parsed, bytes: expectedBytes };
      bytes = expectedBytes;
      total = expectedBytes;
      state = "ready";
    } catch (err) {
      state = "error";
      errorMsg = `Corrupt semantic pack: ${err && err.message ? err.message : String(err)}`;
    }
  }

  inspectPack();

  function status() {
    return {
      available: state === "ready" && enabled,
      state,
      enabled,
      bytes,
      total,
      dim: manifest ? manifest.dim : DEFAULT_DIM,
      modelId: manifest ? manifest.id : MODEL_ID,
      error: errorMsg,
    };
  }

  function isReady() {
    return state === "ready" && enabled;
  }

  function getModelId() {
    return isReady() ? (manifest ? manifest.id : MODEL_ID) : "";
  }

  function setEnabled(flag) {
    const next = Boolean(flag);
    if (next !== enabled) {
      enabled = next;
      if (!enabled) clearRuntime();
      emitState();
    }
    return status();
  }

  function ensureOpened() {
    if (tokenizer && fd !== null && rowBuf) return true;
    if (!manifest) return false;
    try {
      if (!tokenizer) {
        const raw = fs.readFileSync(tokenizerPath, "utf8");
        tokenizer = createTokenizer(raw);
      }
      if (fd === null) {
        fd = fs.openSync(weightsPath, "r");
      }
      if (!rowBuf || rowBuf.length !== manifest.dim) {
        rowBuf = Buffer.allocUnsafe(manifest.dim);
      }
      return true;
    } catch (err) {
      clearRuntime();
      manifest = null;
      state = "error";
      errorMsg = `Failed to load semantic pack: ${err && err.message ? err.message : String(err)}`;
      emitState();
      return false;
    }
  }

  function encode(text) {
    if (!isReady() || closed) return null;
    if (typeof text !== "string" || !text.trim()) return null;

    if (cache.has(text)) {
      const hit = cache.get(text);
      cache.delete(text);
      cache.set(text, hit);
      return hit;
    }

    if (!ensureOpened()) return null;

    const ids = tokenizer.encodeIds(text, { maxTokens: MAX_TOKENS });
    if (ids.length === 0) return null;

    const { dim, vocabSize, scale, zeroPoint } = manifest;
    const acc = new Float32Array(dim);
    let count = 0;

    try {
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i];
        if (id < 0 || id >= vocabSize) continue;
        const n = fs.readSync(fd, rowBuf, 0, dim, id * dim);
        if (n < dim) continue;
        for (let j = 0; j < dim; j++) {
          acc[j] += (rowBuf[j] - zeroPoint) * scale;
        }
        count++;
      }
    } catch (err) {
      clearRuntime();
      manifest = null;
      state = "error";
      errorMsg = `Semantic weights read failed: ${err && err.message ? err.message : String(err)}`;
      emitState();
      return null;
    }

    if (count === 0) return null;

    const invCount = 1 / count;
    let normSq = 0;
    for (let j = 0; j < dim; j++) {
      const v = acc[j] * invCount;
      acc[j] = v;
      normSq += v * v;
    }
    if (normSq <= 0 || !Number.isFinite(normSq)) return null;

    const invNorm = 1 / Math.sqrt(normSq);
    for (let j = 0; j < dim; j++) {
      acc[j] *= invNorm;
    }

    if (cache.size >= LRU_MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
    }
    cache.set(text, acc);
    return acc;
  }

  function encodeBatch(texts) {
    if (!Array.isArray(texts)) return [];
    const out = new Array(texts.length);
    for (let i = 0; i < texts.length; i++) {
      out[i] = encode(texts[i]);
    }
    return out;
  }

  async function download({ packUrl, tokenizerUrl, onnxUrl, dim = DEFAULT_DIM } = {}) {
    if (downloadPromise) return downloadPromise;
    if (closed) return status();
    if (!packDir) {
      state = "error";
      errorMsg = "Semantic encoder has no stateDir configured";
      emitState();
      return status();
    }
    if (typeof fetchImpl !== "function") {
      state = "error";
      errorMsg = "Fetch implementation unavailable";
      emitState();
      return status();
    }

    const explicitPack = typeof packUrl === "string" && packUrl.trim() ? packUrl.trim() : "";
    const explicitDirect =
      (typeof onnxUrl === "string" && onnxUrl.trim()) ||
      (typeof tokenizerUrl === "string" && tokenizerUrl.trim());
    const envPack =
      env && typeof env.PENECHO_SEMANTIC_PACK_URL === "string"
        ? env.PENECHO_SEMANTIC_PACK_URL.trim()
        : "";
    const resolvedPackUrl = (explicitPack || (!explicitDirect ? envPack : "")).replace(/\/+$/, "");

    cancelled = false;
    abortController = new AbortController();
    const { signal } = abortController;

    clearRuntime();
    state = "downloading";
    errorMsg = "";
    bytes = 0;
    total = 0;
    emitState();

    const manifestTmp = `${manifestPath}.tmp`;
    const tokenizerTmp = `${tokenizerPath}.tmp`;
    const weightsTmp = `${weightsPath}.tmp`;

    let lastNotifyAt = 0;
    function notifyProgress(nextBytes, nextTotal, force = false) {
      bytes = nextBytes;
      if (nextTotal > 0) total = nextTotal;
      const now = Date.now();
      if (force || now - lastNotifyAt >= 100) {
        lastNotifyAt = now;
        emitState();
      }
    }

    const run = (async () => {
      try {
        fs.mkdirSync(packDir, { recursive: true });
        cleanupTmpFiles();

        if (resolvedPackUrl) {
          // Mode A: Hosted pre-sliced pack (manifest.json + tokenizer.json + embeddings-256-u8.bin)
          const mRes = await fetchImpl(`${resolvedPackUrl}/${MANIFEST_FILE}`, { signal });
          if (!mRes || !mRes.ok) {
            throw new Error(`Failed to fetch manifest (${mRes ? mRes.status : "no response"})`);
          }
          const remoteManifest = JSON.parse(await mRes.text());
          const bad = validateManifest(remoteManifest);
          if (bad) throw new Error(bad);
          const expectedBytes = remoteManifest.vocabSize * remoteManifest.dim;
          notifyProgress(0, expectedBytes, true);

          const tRes = await fetchImpl(`${resolvedPackUrl}/${TOKENIZER_FILE}`, { signal });
          if (!tRes || !tRes.ok) {
            throw new Error(`Failed to fetch tokenizer (${tRes ? tRes.status : "no response"})`);
          }
          await writeResponseToFile({ res: tRes, outPath: tokenizerTmp, signal });
          // Validate tokenizer JSON before committing.
          createTokenizer(fs.readFileSync(tokenizerTmp, "utf8"));

          const wRes = await fetchImpl(`${resolvedPackUrl}/${WEIGHTS_FILE}`, { signal });
          if (!wRes || !wRes.ok) {
            throw new Error(`Failed to fetch weights (${wRes ? wRes.status : "no response"})`);
          }
          const written = await writeResponseToFile({
            res: wRes,
            outPath: weightsTmp,
            signal,
            computeSha256: true,
            onProgress: (b, t) => notifyProgress(b, t || expectedBytes),
          });
          if (written.bytes !== expectedBytes) {
            throw new Error(`Downloaded weights size mismatch: expected ${expectedBytes}, got ${written.bytes}`);
          }
          if (
            typeof remoteManifest.sha256 === "string" &&
            remoteManifest.sha256 &&
            written.sha256 !== remoteManifest.sha256.toLowerCase()
          ) {
            throw new Error("Downloaded weights SHA-256 checksum mismatch");
          }

          const finalManifest = {
            ...remoteManifest,
            bytes: expectedBytes,
            sha256: written.sha256,
          };
          fs.writeFileSync(manifestTmp, `${JSON.stringify(finalManifest, null, 2)}\n`, "utf8");
        } else {
          // Mode B: Direct Hugging Face streaming slice fallback
          const tokUrl =
            (typeof tokenizerUrl === "string" && tokenizerUrl.trim()) || HF_TOKENIZER_URL;
          const modelUrl =
            (typeof onnxUrl === "string" && onnxUrl.trim()) || HF_ONNX_URL;

          const tRes = await fetchImpl(tokUrl, { signal });
          if (!tRes || !tRes.ok) {
            throw new Error(`Failed to fetch tokenizer (${tRes ? tRes.status : "no response"})`);
          }
          await writeResponseToFile({ res: tRes, outPath: tokenizerTmp, signal });
          createTokenizer(fs.readFileSync(tokenizerTmp, "utf8"));

          const oRes = await fetchImpl(modelUrl, { signal });
          if (!oRes || !oRes.ok) {
            throw new Error(`Failed to fetch ONNX weights (${oRes ? oRes.status : "no response"})`);
          }
          const contentLength = Number(
            oRes.headers && typeof oRes.headers.get === "function"
              ? oRes.headers.get("content-length")
              : 0
          ) || 0;
          if (contentLength > 0) notifyProgress(0, contentLength, true);

          const stream = await responseToStream(oRes);
          const sliced = await streamSliceOnnxToFile({
            stream,
            outPath: weightsTmp,
            dim,
            signal,
            onProgress: p => notifyProgress(p.received, p.total || contentLength),
          });

          const finalManifest = {
            id: MODEL_ID,
            version: 1,
            dim: sliced.dim,
            vocabSize: sliced.vocabSize,
            quantization: "uint8",
            scale: sliced.scale,
            zeroPoint: sliced.zeroPoint,
            sha256: sliced.sha256,
            bytes: sliced.bytes,
            createdAt: new Date().toISOString(),
          };
          fs.writeFileSync(manifestTmp, `${JSON.stringify(finalManifest, null, 2)}\n`, "utf8");
        }

        if (signal.aborted || cancelled) throw makeAbortError();

        // Atomic commit: weights + tokenizer first, manifest last.
        fs.renameSync(tokenizerTmp, tokenizerPath);
        fs.renameSync(weightsTmp, weightsPath);
        fs.renameSync(manifestTmp, manifestPath);

        inspectPack();
        emitState();
        return status();
      } catch (err) {
        cleanupTmpFiles();
        if (cancelled || closed || (err && err.name === "AbortError") || signal.aborted) {
          inspectPack();
          emitState();
          return status();
        }
        clearRuntime();
        manifest = null;
        state = "error";
        errorMsg = err && err.message ? err.message : String(err);
        emitState();
        return status();
      } finally {
        abortController = null;
        downloadPromise = null;
      }
    })();

    downloadPromise = run;
    return run;
  }

  function cancel() {
    cancelled = true;
    if (abortController) {
      try { abortController.abort(); } catch {}
    }
    cleanupTmpFiles();
    if (state === "downloading") {
      inspectPack();
      emitState();
    }
    return status();
  }

  function remove() {
    cancelled = true;
    if (abortController) {
      try { abortController.abort(); } catch {}
    }
    clearRuntime();
    manifest = null;
    if (packDir) {
      try { fs.rmSync(packDir, { recursive: true, force: true }); } catch {}
    }
    state = "not_installed";
    bytes = 0;
    total = 0;
    errorMsg = "";
    emitState();
    return status();
  }

  function close() {
    if (closed) return;
    closed = true;
    cancelled = true;
    if (abortController) {
      try { abortController.abort(); } catch {}
      abortController = null;
    }
    if (state === "downloading") cleanupTmpFiles();
    clearRuntime();
  }

  return {
    status,
    isReady,
    getModelId,
    setEnabled,
    encode,
    encodeBatch,
    download,
    cancel,
    remove,
    close,
  };
}

module.exports = {
  MODEL_ID,
  PACK_DIR_NAME,
  DEFAULT_DIM,
  DEFAULT_VOCAB_SIZE,
  MAX_TOKENS,
  HF_TOKENIZER_URL,
  HF_ONNX_URL,
  createTokenizer,
  parseOnnxHeader,
  streamSliceOnnxToFile,
  quantizeUnitFloat32ToInt8,
  cosineInt8,
  createSemanticEncoder,
};
