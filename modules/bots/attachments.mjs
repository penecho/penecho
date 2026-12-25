import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { isUtf8 } from "node:buffer";
import { admitEncodedImages } from "@deepseek-ai/dsh-attachment";
import { mountRuntimePlugin } from "../../packages/agent-core/loop.mjs";

const imageTypes = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"],
]);
const docExts = new Set([".pdf", ".docx", ".xlsx", ".pptx"]);
const DEFAULT_MAX_FILE_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_TEXT_CHARS = 64000;
const FILE_ID_RE = /^[0-9a-f-]{36}(?:\.[a-z0-9]{1,10})?$/i;

function attachmentError(code, message, status = 400) {
  return Object.assign(new Error(message), { code, status });
}

function safeDisplayName(raw, fallback = "attachment") {
  const cleaned = basename(String(raw || fallback)).replace(/[\r\n\0]/g, "").trim();
  return cleaned || fallback;
}

function stripDataUrlPrefix(raw) {
  const text = String(raw || "").trim();
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,(.+)$/i.exec(text);
  if (match) return { mimeType: match[1].toLowerCase(), data: match[2].trim() };
  return { mimeType: "", data: text };
}

export async function mountImages(ctx, directory) {
  const { PenEchoAttachmentStore, PENECHO_ATTACHMENT_NORMALIZATION } = await import("../../packages/agent-core/image-attachments.mjs");
  await mountRuntimePlugin(ctx, "attachment-local", PenEchoAttachmentStore, { dshHome: directory, ...PENECHO_ATTACHMENT_NORMALIZATION });
}

export async function saveFile(directory, file) {
  const safeName = safeDisplayName(file?.name, "file");
  const filePath = join(directory, randomUUID() + "-" + safeName);
  await writeFile(filePath, file.data, { encoding: "base64", flag: "wx", mode: 0o600 });
  return filePath;
}

async function readDocumentText(tempDir, name, ext, dataB64) {
  const filePath = await saveFile(tempDir, { name, data: dataB64 });
  const readers = await import("../canvas-agent/document-readers.mjs");
  const result = ext === ".pdf" ? await readers.readPdfDocument(filePath, undefined, 1, 2000, false, null, name)
    : ext === ".docx" ? await readers.readWordDocument(filePath, 1, 2000, name)
    : ext === ".xlsx" ? await readers.readSpreadsheetDocument(filePath, undefined, 1, 2000, name)
    : await readers.readPptxDocument(filePath, 1, 2000, name);
  return String(result?.text || "");
}

export async function attachmentContent(ctx, directory, files) {
  const content = [];
  let remaining = DEFAULT_MAX_TEXT_CHARS;
  for (const file of files) {
    const ext = extname(file.name).toLowerCase();
    const mediaType = imageTypes.get(ext);
    if (mediaType) {
      const [attachment] = await admitEncodedImages(ctx.attachments, [{ ...file, mediaType }]);
      content.push({ type: "image", attachment });
      continue;
    }
    let text;
    if (docExts.has(ext)) {
      text = await readDocumentText(directory, file.name, ext, file.data);
    } else {
      const bytes = Buffer.from(file.data, "base64");
      if (!isUtf8(bytes) || bytes.includes(0)) throw Error("Cannot read " + file.name + " with this model. Try a CLI agent.");
      text = bytes.toString();
    }
    const excerpt = text.slice(0, remaining);
    remaining -= excerpt.length;
    content.push({ type: "text", text: "\nAttached file " + JSON.stringify(file.name) + ":\n" + excerpt + (excerpt.length < text.length ? "\n[truncated]" : "") });
  }
  return content;
}

async function loadAuthorizedStoreFile(entry, { store, botId, owner, requestId, allowedRequestIds }) {
  const fileId = typeof entry === "string" ? entry : String(entry?.id || "").trim();
  if (!FILE_ID_RE.test(fileId)) {
    throw attachmentError("BOT_ATTACHMENT_INVALID", "Invalid attachment reference.", 400);
  }
  if (!store || !botId) {
    throw attachmentError("BOT_ATTACHMENT_MISSING", "Attachment store is unavailable for this Bot request.", 404);
  }

  let meta = null;
  if (typeof store.getAttachment === "function") {
    meta = store.getAttachment(botId, fileId);
    if (!meta) throw attachmentError("BOT_ATTACHMENT_MISSING", `Attached file "${safeDisplayName(entry?.name || fileId)}" is unavailable.`, 404);
    if (meta.owner && owner !== undefined && String(owner || "") !== meta.owner) {
      throw attachmentError("BOT_OWNER_MISMATCH", "Attached file does not belong to this owner.", 403);
    }
    if (meta.requestId) {
      const allowed = allowedRequestIds instanceof Set
        ? allowedRequestIds.has(meta.requestId)
        : (!requestId || String(requestId) === meta.requestId);
      if (!allowed) {
        throw attachmentError("BOT_SCOPE", "Attached file belongs to a different request.", 403);
      }
    }
  } else if (typeof store.resolveAttachment === "function") {
    const fileRequestId = typeof entry === "object" && typeof entry?.requestId === "string" && allowedRequestIds instanceof Set && allowedRequestIds.has(entry.requestId)
      ? entry.requestId
      : requestId;
    meta = store.resolveAttachment(botId, fileId, {
      ...(owner !== undefined ? { owner } : {}),
      ...(fileRequestId ? { requestId: fileRequestId } : {}),
    });
    if (!meta) throw attachmentError("BOT_ATTACHMENT_MISSING", `Attached file "${safeDisplayName(entry?.name || fileId)}" is unavailable.`, 404);
  }

  let buffer = null;
  let mime = meta?.mime || "";
  if (typeof store.readAttachment === "function") {
    const read = store.readAttachment(botId, fileId);
    if (!read?.buffer) throw attachmentError("BOT_ATTACHMENT_MISSING", `Attached file "${safeDisplayName(meta?.name || entry?.name || fileId)}" could not be read.`, 404);
    buffer = read.buffer;
    mime ||= read.mime || "";
  } else if (meta?.path) {
    try {
      buffer = await readFile(meta.path);
    } catch {
      throw attachmentError("BOT_ATTACHMENT_MISSING", `Attached file "${safeDisplayName(meta?.name || fileId)}" is missing.`, 404);
    }
  } else {
    throw attachmentError("BOT_ATTACHMENT_MISSING", "Attachment bytes could not be loaded.", 404);
  }

  return {
    id: fileId,
    name: safeDisplayName(meta?.name || entry?.name || fileId),
    mimeType: mime,
    data: buffer.toString("base64"),
    bytes: buffer.length,
  };
}

export async function normalizeBotAttachments(
  files,
  {
    store = null,
    botId = "",
    owner = undefined,
    requestId = "",
    allowedRequestIds = null,
    maxBytes = DEFAULT_MAX_FILE_BYTES,
    maxTextChars = DEFAULT_MAX_TEXT_CHARS,
  } = {},
) {
  const list = Array.isArray(files) ? files : [];
  if (!list.length) {
    return { items: [], images: [], textBlocks: [], hasImages: false };
  }

  const items = [];
  const images = [];
  const textBlocks = [];
  let remaining = Math.max(1024, Number(maxTextChars) || DEFAULT_MAX_TEXT_CHARS);
  let docTempDir = "";

  try {
    for (const raw of list) {
      if (!raw || (typeof raw !== "object" && typeof raw !== "string")) {
        throw attachmentError("BOT_ATTACHMENT_INVALID", "Attachment entry is invalid.", 400);
      }

      let id = "";
      let name = "";
      let declaredMime = "";
      let dataB64 = "";
      let inlineText = typeof raw === "object" && typeof raw.text === "string" ? raw.text : null;

      if (typeof raw === "string" || (raw.id && raw.data === undefined && inlineText === null)) {
        const loaded = await loadAuthorizedStoreFile(raw, { store, botId, owner, requestId, allowedRequestIds });
        id = loaded.id;
        name = loaded.name;
        declaredMime = loaded.mimeType;
        dataB64 = loaded.data;
      } else {
        id = typeof raw.id === "string" ? raw.id : "";
        name = safeDisplayName(raw.name, id || "attachment");
        declaredMime = String(raw.mimeType || raw.mediaType || raw.mime || "").trim().toLowerCase();
        if (typeof raw.data === "string") {
          const stripped = stripDataUrlPrefix(raw.data);
          dataB64 = stripped.data;
          if (!declaredMime && stripped.mimeType) declaredMime = stripped.mimeType;
        }
      }

      const ext = extname(name).toLowerCase();
      const inferredImageMime = imageTypes.get(ext) || "";
      const mimeType = declaredMime.startsWith("image/") ? declaredMime : inferredImageMime;

      if (mimeType) {
        if (!dataB64) {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Image attachment "${name}" has no encoded image data.`, 400);
        }
        const byteCount = Buffer.byteLength(dataB64, "base64");
        if (byteCount === 0) {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Image attachment "${name}" is empty.`, 400);
        }
        if (byteCount > maxBytes) {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Image attachment "${name}" exceeds the size limit.`, 400);
        }
        const imageItem = {
          ...(id ? { id } : {}),
          kind: "image",
          name,
          mimeType,
          data: dataB64,
          bytes: byteCount,
        };
        items.push(imageItem);
        images.push(imageItem);
        continue;
      }

      let text = "";
      let byteCount = 0;
      if (inlineText !== null) {
        text = inlineText;
        byteCount = Buffer.byteLength(text, "utf8");
      } else if (docExts.has(ext)) {
        if (!dataB64) {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Document attachment "${name}" has no data.`, 400);
        }
        byteCount = Buffer.byteLength(dataB64, "base64");
        if (byteCount > maxBytes) {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Document attachment "${name}" exceeds the size limit.`, 400);
        }
        if (!docTempDir) {
          docTempDir = await mkdtemp(join(tmpdir(), "penecho-bot-doc-"));
        }
        try {
          text = await readDocumentText(docTempDir, name, ext, dataB64);
        } catch {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Document attachment "${name}" could not be read.`, 400);
        }
      } else if (dataB64) {
        const bytes = Buffer.from(dataB64, "base64");
        byteCount = bytes.length;
        if (byteCount > maxBytes) {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Attachment "${name}" exceeds the size limit.`, 400);
        }
        if (!isUtf8(bytes) || bytes.includes(0)) {
          throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Attachment "${name}" is a binary file and cannot be sent directly to this agent.`, 400);
        }
        text = bytes.toString("utf8");
      } else {
        throw attachmentError("BOT_ATTACHMENT_UNSUPPORTED", `Attachment "${name}" has no readable content.`, 400);
      }

      const excerpt = text.slice(0, remaining);
      const truncated = excerpt.length < text.length;
      remaining -= excerpt.length;
      const rendered = `Attached file ${JSON.stringify(name)}:\n${excerpt}${truncated ? "\n[truncated]" : ""}`;
      const textItem = {
        ...(id ? { id } : {}),
        kind: "text",
        name,
        mimeType: declaredMime || "text/plain",
        text: excerpt,
        truncated,
        bytes: byteCount,
      };
      items.push(textItem);
      textBlocks.push(rendered);
    }
  } finally {
    if (docTempDir) {
      await rm(docTempDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  return {
    items,
    images,
    textBlocks,
    hasImages: images.length > 0,
  };
}
