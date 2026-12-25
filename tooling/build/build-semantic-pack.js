#!/usr/bin/env node
"use strict";
// Build a checksummed pre-sliced local semantic pack (manifest.json, tokenizer.json, embeddings-256-u8.bin)
// from either local files or Hugging Face URLs without buffering the 108 MB ONNX file in memory.

const fs = require("node:fs");
const path = require("node:path");
const {
  MODEL_ID,
  DEFAULT_DIM,
  HF_TOKENIZER_URL,
  HF_ONNX_URL,
  createTokenizer,
  streamSliceOnnxToFile,
} = require("../../packages/language/semantic-encoder.js");

const MANIFEST_FILE = "manifest.json";
const TOKENIZER_FILE = "tokenizer.json";
const WEIGHTS_FILE = "embeddings-256-u8.bin";

function isHttpUrl(value) {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim());
}

function usage() {
  return [
    "Usage: node tooling/build/build-semantic-pack.js --out <dir> [options]",
    "",
    "Options:",
    "  --out <dir>              Output directory for manifest.json, tokenizer.json, embeddings-256-u8.bin (required)",
    `  --onnx <path|url>        Source quantized ONNX file path or URL (default: ${HF_ONNX_URL})`,
    `  --tokenizer <path|url>   Source tokenizer.json path or URL (default: ${HF_TOKENIZER_URL})`,
    `  --dim <n>                Matryoshka embedding dimension to slice (default: ${DEFAULT_DIM})`,
    "  -h, --help               Show this help message",
  ].join("\n");
}

function parseArgs(argv) {
  const opts = {
    outDir: "",
    onnx: HF_ONNX_URL,
    tokenizer: HF_TOKENIZER_URL,
    dim: DEFAULT_DIM,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
      continue;
    }
    const eq = arg.indexOf("=");
    const flag = eq >= 0 ? arg.slice(0, eq) : arg;
    const inlineVal = eq >= 0 ? arg.slice(eq + 1) : null;
    const takeValue = () => {
      if (inlineVal !== null) return inlineVal;
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${flag}`);
      return argv[++i];
    };

    if (flag === "--out") {
      opts.outDir = takeValue();
    } else if (flag === "--onnx") {
      opts.onnx = takeValue();
    } else if (flag === "--tokenizer") {
      opts.tokenizer = takeValue();
    } else if (flag === "--dim") {
      const raw = takeValue();
      const parsed = Number(raw);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error(`Invalid --dim value: ${raw}`);
      }
      opts.dim = parsed;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  return opts;
}

async function fetchToFile(url, outPath, fetchImpl) {
  const res = await fetchImpl(url);
  if (!res || !res.ok) {
    throw new Error(`Failed to fetch ${url} (HTTP ${res ? res.status : "no response"})`);
  }
  const ab = await res.arrayBuffer();
  fs.writeFileSync(outPath, Buffer.from(ab));
}

async function buildSemanticPack({
  outDir,
  onnx = HF_ONNX_URL,
  tokenizer = HF_TOKENIZER_URL,
  dim = DEFAULT_DIM,
  fetchImpl = globalThis.fetch,
  onProgress,
} = {}) {
  if (!outDir || typeof outDir !== "string") {
    throw new Error("--out <dir> is required");
  }
  if (!Number.isInteger(dim) || dim <= 0) {
    throw new Error(`Invalid dim: ${dim}`);
  }

  const resolvedOut = path.resolve(outDir);
  fs.mkdirSync(resolvedOut, { recursive: true });

  const manifestPath = path.join(resolvedOut, MANIFEST_FILE);
  const tokenizerPath = path.join(resolvedOut, TOKENIZER_FILE);
  const weightsPath = path.join(resolvedOut, WEIGHTS_FILE);

  const manifestTmp = `${manifestPath}.tmp`;
  const tokenizerTmp = `${tokenizerPath}.tmp`;
  const weightsTmp = `${weightsPath}.tmp`;

  const cleanupTmp = () => {
    for (const p of [manifestTmp, tokenizerTmp, weightsTmp]) {
      try { fs.unlinkSync(p); } catch {}
    }
  };

  try {
    cleanupTmp();

    // 1. Copy or download tokenizer.json and validate it.
    if (isHttpUrl(tokenizer)) {
      if (typeof fetchImpl !== "function") throw new Error("Fetch implementation unavailable");
      await fetchToFile(tokenizer, tokenizerTmp, fetchImpl);
    } else {
      fs.copyFileSync(path.resolve(tokenizer), tokenizerTmp);
    }
    createTokenizer(fs.readFileSync(tokenizerTmp, "utf8"));

    // 2. Stream-slice quantized ONNX weights directly to embeddings-256-u8.bin.tmp.
    let onnxStream;
    if (isHttpUrl(onnx)) {
      if (typeof fetchImpl !== "function") throw new Error("Fetch implementation unavailable");
      const res = await fetchImpl(onnx);
      if (!res || !res.ok) {
        throw new Error(`Failed to fetch ${onnx} (HTTP ${res ? res.status : "no response"})`);
      }
      if (res.body) {
        onnxStream = res.body;
      } else {
        const ab = await res.arrayBuffer();
        onnxStream = (async function* () {
          yield Buffer.from(ab);
        })();
      }
    } else {
      onnxStream = fs.createReadStream(path.resolve(onnx));
    }

    const sliced = await streamSliceOnnxToFile({
      stream: onnxStream,
      outPath: weightsTmp,
      dim,
      onProgress,
    });

    // 3. Build and write manifest.json.tmp.
    const manifest = {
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
    fs.writeFileSync(manifestTmp, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

    // 4. Atomic commit.
    fs.renameSync(tokenizerTmp, tokenizerPath);
    fs.renameSync(weightsTmp, weightsPath);
    fs.renameSync(manifestTmp, manifestPath);

    return {
      outDir: resolvedOut,
      manifest,
      files: {
        manifest: manifestPath,
        tokenizer: tokenizerPath,
        weights: weightsPath,
      },
    };
  } catch (err) {
    cleanupTmp();
    throw err;
  }
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n\n${usage()}\n`);
    process.exit(1);
  }

  if (opts.help) {
    process.stdout.write(`${usage()}\n`);
    return;
  }
  if (!opts.outDir) {
    process.stderr.write(`Error: --out <dir> is required\n\n${usage()}\n`);
    process.exit(1);
  }

  let lastPct = -1;
  const result = await buildSemanticPack({
    outDir: opts.outDir,
    onnx: opts.onnx,
    tokenizer: opts.tokenizer,
    dim: opts.dim,
    onProgress: ({ received, total }) => {
      if (!total || !process.stderr.isTTY) return;
      const pct = Math.min(100, Math.floor((received / total) * 100));
      if (pct >= lastPct + 10) {
        lastPct = pct;
        process.stderr.write(`Slicing ONNX weights: ${pct}% (${received}/${total} bytes)\n`);
      }
    },
  });

  process.stdout.write(`${JSON.stringify(result.manifest, null, 2)}\n`);
}

if (require.main === module) {
  main().catch(err => {
    process.stderr.write(`Error: ${err && err.message ? err.message : String(err)}\n`);
    process.exit(1);
  });
}

module.exports = {
  buildSemanticPack,
  parseArgs,
};
