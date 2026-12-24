// The project folder a session may read, and the files chosen for a turn.
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { constants as fsConstants, lstatSync, realpathSync } from 'node:fs'
import { mkdir, open, realpath, rm, stat as statFile, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { FsError } from '@deepseek-ai/dsh-fs'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { boundedText } from '../../../packages/agent-core/text.mjs'
import { ACTIVE_PROJECT_ROOTS, CANVAS_AGENT_MAX_TURN_ATTACHMENTS, PROJECT_DOCUMENT_INPUT_LIMIT } from './limits.mjs'

const require = createRequire(import.meta.url)
const { validateProjectFileContent } = require('../project-store.js')

export class ProjectFileSystem extends LocalFileSystem {
  async resolve(input, options = {}) {
    const cwd = String(options?.cwd || '')
    if (!cwd) throw new FsError('Project file access requires a selected project folder.', 'FS_SANDBOX_DENIED')
    assertActiveProjectRoot(cwd)
    const boundary = await super.resolve('.', { cwd, signal:options.signal })
    const target = await super.resolve(String(input || '.'), { cwd, signal:options.signal })
    if (!super.contains(boundary, target)) throw new FsError('That path is outside the selected project folder.', 'FS_SANDBOX_DENIED')
    const scoped = relative(super.processPath(boundary), super.processPath(target))
    if (scoped.split(sep)[0]?.toLowerCase() === '.penecho') {
      throw new FsError('PenEcho project metadata is not exposed to project tools.', 'FS_SANDBOX_DENIED')
    }
    return { ...target, displayPath:scoped ? scoped.split(sep).join('/') : '.' }
  }
}
function filesystemIdentity(info) {
  return `${String(info.dev)}:${String(info.ino)}`
}
function assertRegularDirectory(path, expectedIdentity = '') {
  let info, canonical
  try { info = lstatSync(path); canonical = realpathSync(path) }
  catch { throw new FsError('The selected project folder is unavailable.', 'FS_SANDBOX_DENIED') }
  if (!info.isDirectory() || info.isSymbolicLink() || canonical !== resolve(path)
    || expectedIdentity && filesystemIdentity(info) !== expectedIdentity) {
    throw new FsError('The selected project folder changed identity.', 'FS_SANDBOX_DENIED')
  }
  return { canonical, identity:filesystemIdentity(info) }
}
export function acquireProjectRoot(projectRoot) {
  const verified = assertRegularDirectory(projectRoot), current = ACTIVE_PROJECT_ROOTS.get(verified.canonical)
  if (current && current.identity !== verified.identity) throw new Error('The selected project folder changed identity.')
  ACTIVE_PROJECT_ROOTS.set(verified.canonical, { identity:verified.identity, leases:(current?.leases || 0) + 1 })
  return { path:verified.canonical, identity:verified.identity }
}
export function releaseProjectRoot(lease) {
  if (!lease?.path) return
  const current = ACTIVE_PROJECT_ROOTS.get(lease.path)
  if (!current || current.identity !== lease.identity) return
  if (current.leases <= 1) ACTIVE_PROJECT_ROOTS.delete(lease.path)
  else ACTIVE_PROJECT_ROOTS.set(lease.path, { ...current, leases:current.leases - 1 })
}
export function assertActiveProjectRoot(projectRoot) {
  const root = resolve(projectRoot), expected = ACTIVE_PROJECT_ROOTS.get(root)
  if (!expected) return
  assertRegularDirectory(root, expected.identity)
}
export function projectPathInside(root, candidate) {
  const resolvedRoot = resolve(root), resolvedCandidate = resolve(candidate), rel = relative(resolvedRoot, resolvedCandidate)
  return !rel || !rel.startsWith('..') && !isAbsolute(rel)
}
export function publicSessionProject(project) {
  if (!project) return null
  const displayPath = boundedText(project.source === 'native' ? project.name : project.displayPath || project.name, 1_024)
  return {
    id:String(project.id),
    kind:project.kind === 'file' ? 'file' : 'folder',
    name:boundedText(project.name, 255),
    path:displayPath,
    displayPath,
    source:['native', 'server', 'upload'].includes(project.source) ? project.source : 'native',
    ...(project.kind === 'file' ? {
      reader:['text', 'image', 'document', 'database', 'binary'].includes(project.reader) ? project.reader : 'binary',
      mediaType:boundedText(project.mediaType || '', 255),
      ...(Number.isSafeInteger(project.bytes) ? { bytes:project.bytes } : {}),
    } : {}),
  }
}
export function projectSessionCapabilities(session) {
  if (!session.project) return null
  return {
    readOnly:true,
    bash:false,
  }
}
export async function createProjectRuntimeDirectory(stateDirectory, sessionId) {
  const runtimeRoot = join(stateDirectory, 'canvas-agent-runtime')
  await mkdir(runtimeRoot, { recursive:true, mode:0o700 })
  const rootInfo = lstatSync(runtimeRoot)
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('PenEcho Agent runtime storage is unsafe.')
  const canonicalRoot = await realpath(runtimeRoot), sessionDirectory = join(canonicalRoot, sessionId)
  await mkdir(sessionDirectory, { mode:0o700 })
  const canonicalSession = await realpath(sessionDirectory), sessionInfo = lstatSync(canonicalSession)
  if (!sessionInfo.isDirectory() || sessionInfo.isSymbolicLink() || dirname(canonicalSession) !== canonicalRoot || basename(canonicalSession) !== sessionId) {
    throw new Error('PenEcho Agent session runtime storage is unsafe.')
  }
  return canonicalSession
}
export async function removeProjectRuntimeDirectory(stateDirectory, session) {
  const target = String(session?.projectRuntimeDirectory || '')
  if (!target || !/^[0-9a-f-]{36}$/i.test(String(session?.id || ''))) return
  const runtimeRoot = join(stateDirectory, 'canvas-agent-runtime'), rootInfo = lstatSync(runtimeRoot, { throwIfNoEntry:false })
  if (!rootInfo) return
  if (!rootInfo.isDirectory() || rootInfo.isSymbolicLink()) throw new Error('PenEcho Agent runtime storage changed identity.')
  const canonicalRoot = await realpath(runtimeRoot), targetInfo = lstatSync(target, { throwIfNoEntry:false })
  if (!targetInfo) return
  if (!targetInfo.isDirectory() || targetInfo.isSymbolicLink()) throw new Error('PenEcho Agent session runtime storage changed identity.')
  const canonicalTarget = await realpath(target)
  if (canonicalTarget !== target || dirname(canonicalTarget) !== canonicalRoot || basename(canonicalTarget) !== session.id) {
    throw new Error('PenEcho Agent refused to clean an unexpected runtime path.')
  }
  await rm(canonicalTarget, { recursive:true, force:false })
}
function sameOpenFile(left, right) {
  return filesystemIdentity(left) === filesystemIdentity(right)
    && Number(left.size) === Number(right.size)
    && Number(left.mtimeMs) === Number(right.mtimeMs)
    && Number(left.ctimeMs) === Number(right.ctimeMs)
}
async function readStableRegularFile(localPath, byteLimit = PROJECT_DOCUMENT_INPUT_LIMIT) {
  let before
  try { before = lstatSync(localPath) } catch { throw new Error('The selected file is unavailable.') }
  if (!before.isFile() || before.isSymbolicLink()) throw new Error('The selected resource must remain a regular file.')
  if (!Number.isSafeInteger(before.size) || before.size < 0 || before.size > byteLimit) throw new Error('That file exceeds the 64 MB reader limit.')
  let handle
  try { handle = await open(localPath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0)) }
  catch { throw new Error('The selected file could not be opened safely.') }
  try {
    const opened = await handle.stat()
    if (!opened.isFile() || !sameOpenFile(before, opened)) throw new Error('The selected file changed identity while it was opened.')
    const bytes = Buffer.allocUnsafe(opened.size)
    let offset = 0
    while (offset < bytes.length) {
      const result = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!result.bytesRead) throw new Error('The selected file changed while it was read.')
      offset += result.bytesRead
    }
    const extra = Buffer.allocUnsafe(1), extraRead = await handle.read(extra, 0, 1, bytes.length)
    const afterHandle = await handle.stat(), afterPath = lstatSync(localPath)
    if (extraRead.bytesRead || !sameOpenFile(opened, afterHandle) || !sameOpenFile(opened, afterPath)
      || afterPath.isSymbolicLink() || await realpath(localPath) !== resolve(localPath)) {
      throw new Error('The selected file changed while it was read.')
    }
    return bytes
  } finally { await handle.close() }
}
export async function createSelectedFileSnapshot(project, runtimeDirectory, snapshotName = 'selected') {
  const bytes = await readStableRegularFile(project.path)
  if (project.reader !== 'binary') await validateProjectFileContent(project.name, bytes)
  const safeName = /^[a-z0-9-]{1,80}$/i.test(String(snapshotName || '')) ? String(snapshotName) : 'selected'
  const snapshot = join(runtimeDirectory, `${safeName}${extname(project.path).toLowerCase()}`)
  await writeFile(snapshot, bytes, { flag:'wx', mode:0o600 })
  const canonical = await realpath(snapshot), info = lstatSync(canonical)
  if (canonical !== snapshot || !info.isFile() || info.isSymbolicLink()) throw new Error('The selected file snapshot is unsafe.')
  return canonical
}
export function normalizeCanvasAgentTurnFileIds(value, imageCount = 0) {
  if (!Array.isArray(value)) throw new Error('PenEcho Agent file attachments must be an array.')
  const normalized=[]
  for (const item of value) {
    const id=String(item || '')
    if (!id || id.length > 128 || /[\r\n\0]/.test(id)) throw new Error('PenEcho Agent file attachment id is invalid.')
    if (!normalized.includes(id)) normalized.push(id)
  }
  const images=Number(imageCount)
  if (!Number.isSafeInteger(images) || images < 0 || normalized.length + images > CANVAS_AGENT_MAX_TURN_ATTACHMENTS) {
    throw new Error('PenEcho Agent accepts at most five files and images per message.')
  }
  return normalized
}
export async function prepareCanvasAgentTurnFiles(session, resolveProject, value, imageCount = 0) {
  const ids=normalizeCanvasAgentTurnFileIds(value, imageCount), prepared=[]
  if (typeof resolveProject !== 'function') throw new Error('PenEcho Agent file attachment resolver is unavailable.')
  try {
    for (const id of ids) {
      const project=await resolveProject(id)
      if (!project || project.kind !== 'file' || String(project.id || '') !== id) throw new Error('A PenEcho Agent file attachment is unavailable.')
      const snapshotPath=await createSelectedFileSnapshot(project, session.projectRuntimeDirectory, `attached-${randomUUID()}`)
      prepared.push({ id, project, snapshotPath })
    }
    return prepared
  } catch (error) {
    await Promise.allSettled(prepared.map(file=>unlink(file.snapshotPath)))
    throw error
  }
}
export async function discardCanvasAgentTurnFiles(files) {
  const paths=(Array.isArray(files) ? files : []).map(file=>String(file?.snapshotPath || '')).filter(Boolean)
  await Promise.allSettled(paths.map(snapshotPath=>unlink(snapshotPath)))
}
export async function clearCanvasAgentTurnFiles(session) {
  const current=Array.isArray(session?.turnFiles) ? session.turnFiles : []
  if (session) session.turnFiles=[]
  await discardCanvasAgentTurnFiles(current)
}
async function exactSelectedFilePath(session, input) {
  if (session.project?.kind !== 'file') throw new Error('A single-file resource is not selected.')
  const requested = String(input || '').trim()
  if (!requested) throw new Error('file_path must name the selected file.')
  if (requested !== session.project.name && requested !== `./${session.project.name}`) {
    throw new Error('Only the selected file name is accepted. Its parent folder and sibling files are not exposed.')
  }
  const snapshot = String(session.projectSnapshotPath || '')
  if (!snapshot || dirname(snapshot) !== session.projectRuntimeDirectory) throw new Error('The selected file snapshot is unavailable.')
  const info = lstatSync(snapshot, { throwIfNoEntry:false })
  if (!info?.isFile() || info.isSymbolicLink()) throw new Error('The selected file snapshot is unavailable.')
  return snapshot
}
async function projectResourceFilePath(session, agentCtx, input, signal) {
  if (session.project?.kind === 'file') return exactSelectedFilePath(session, input)
  const target = await agentCtx.fs.resolve(String(input || ''), { cwd:session.project.path, signal })
  const localPath = agentCtx.fs.processPath(target)
  if (!projectPathInside(session.project.path, localPath)) throw new Error('That file is outside the selected project.')
  const info = await statFile(localPath)
  if (!info.isFile()) throw new Error('A regular file is required.')
  if (info.size > PROJECT_DOCUMENT_INPUT_LIMIT) throw new Error('That file exceeds the 64 MB reader limit.')
  return localPath
}
export async function snapshotProjectReaderFile(session, agentCtx, input, signal) {
  const localPath = await projectResourceFilePath(session, agentCtx, input, signal)
  if (session.project.kind === 'file') return { path:localPath, name:session.project.name, cleanup:async () => {} }
  const bytes = await readStableRegularFile(localPath)
  await validateProjectFileContent(basename(localPath), bytes)
  const snapshot = join(session.projectRuntimeDirectory, `reader-${randomUUID()}${extname(localPath).toLowerCase()}`)
  await writeFile(snapshot, bytes, { flag:'wx', mode:0o600 })
  return { path:snapshot, name:basename(localPath), cleanup:async () => unlink(snapshot).catch(error => { if (error?.code !== 'ENOENT') throw error }) }
}
