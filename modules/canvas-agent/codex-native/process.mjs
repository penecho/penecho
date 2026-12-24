// The Codex app server, a program of its own that is talked to line by line.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CODEX_DISABLED_FEATURES, CODEX_STRICT_CONFIG, DEFAULT_REQUEST_TIMEOUT_MS, INTERRUPT_REQUEST_TIMEOUT_MS, MAX_PROTOCOL_BYTES, MAX_STDERR_BYTES } from './limits.mjs'
import { codexFailureStderr, codexProtocolLineTooLargeError, configured, safeError } from './messages.mjs'

const require = createRequire(import.meta.url)
const { prepareCodexEnv, prepareIsolatedRuntime, resolveCodexLaunch } = require('../../../packages/providers/codex-cli.js')

export function raceAbortableExecution(execution, signal, fallbackMessage) {
  if (!signal) return Promise.resolve(execution)
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', abort)
      if (error) reject(error)
      else resolve(value)
    }
    const abort = () => {
      const reason = signal.reason instanceof Error ? signal.reason : new Error(fallbackMessage)
      finish(reason)
    }
    if (signal.aborted) {
      abort()
      return
    }
    signal.addEventListener('abort', abort, { once:true })
    Promise.resolve(execution).then(
      value => finish(null, value),
      error => finish(error),
    )
  })
}
async function stopProcessTree(child) {
  if (!child?.pid) return
  if (process.platform === 'win32') {
    const killer = spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio:'ignore', windowsHide:true, shell:false })
    await new Promise(resolve => {
      const timer = setTimeout(() => {
        try { killer.kill() } catch {}
        try { child.kill() } catch {}
        resolve()
      }, 2_000)
      const finish = () => { clearTimeout(timer); resolve() }
      killer.once('error', () => { try { child.kill() } catch {}; finish() })
      killer.once('close', finish)
    })
    return
  }
  try { process.kill(-child.pid, 'SIGTERM') } catch {
    try { child.kill('SIGTERM') } catch {}
  }
  const deadline = Date.now() + 1_000
  const exists = () => {
    try { process.kill(-child.pid, 0); return true } catch { return false }
  }
  while (exists() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 40))
  if (exists()) {
    try { process.kill(-child.pid, 'SIGKILL') } catch {}
  }
}
function codexAppServerArgs() {
  const args = ['app-server', '--stdio', '--strict-config']
  for (const feature of CODEX_DISABLED_FEATURES) args.push('--disable', feature)
  for (const config of CODEX_STRICT_CONFIG) args.push('-c', config)
  return args
}
export class CodexNativeAppServerProcess {
  constructor({ connection, env = process.env, logger = () => {}, spawnProcess = spawn, prepareRuntime = prepareIsolatedRuntime, runtimeDirectory = null, diagnostics = null, diagnosticsEnabled = Boolean(diagnostics), onNotification = null, onRequest = null, onToolReply = null, onGone = null }) {
    this.connection = connection
    this.env = env
    this.logger = logger
    this.spawnProcess = spawnProcess
    this.prepareRuntime = prepareRuntime
    this.runtimeDirectory = runtimeDirectory ? String(runtimeDirectory) : null
    this.child = null
    this.workDir = null
    this.launch = null
    this.nextRequestId = 0
    this.pending = new Map()
    this.buffer = ''
    this.stderr = ''
    this.closed = false
    this.closing = null
    this.termination = null
    this.diagnostics = diagnosticsEnabled ? diagnostics : null
    this.onNotification = this.optionalCallback(onNotification, 'onNotification')
    this.onRequest = this.optionalCallback(onRequest, 'onRequest')
    this.onToolReply = this.optionalCallback(onToolReply, 'onToolReply')
    this.onGone = this.optionalCallback(onGone, 'onGone')
    try { this.diagnostics?.setRawBufferBytes(0) } catch {}
  }

  optionalCallback(value, name) {
    if (value == null) return null
    if (typeof value !== 'function') throw new Error(`Codex app-server ${name} callback is invalid.`)
    return value
  }

  get alive() {
    return !this.closed && Boolean(this.child) && Boolean(this.threadId)
  }

  async start({ model, cwd, baseInstructions, dynamicTools }) {
    if (this.closed) throw new Error('Codex app-server process is closed.')
    if (this.child || this.workDir) throw new Error('Codex app-server process was already started.')
    const runtimeDirectory = this.runtimeDirectory || tmpdir()
    if (this.runtimeDirectory) {
      await mkdir(runtimeDirectory, { recursive:true, mode:0o700 })
      await chmod(runtimeDirectory, 0o700).catch(() => {})
    }
    this.workDir = await mkdtemp(join(runtimeDirectory, 'penecho-canvas-codex-'))
    await chmod(this.workDir, 0o700).catch(() => {})
    try {
    this.launch = resolveCodexLaunch(this.connection.cliPath, this.env)
    const runtimeEnv = await this.prepareRuntime(this.workDir, this.env, { launch:this.launch })
    const childEnv = prepareCodexEnv(runtimeEnv, this.launch.env)
    this.child = this.spawnProcess(this.launch.command, [...this.launch.prefixArgs, ...codexAppServerArgs()], {
      cwd:this.workDir,
      env:childEnv,
      stdio:['pipe', 'pipe', 'pipe'],
      windowsHide:true,
      shell:false,
      detached:process.platform !== 'win32',
    })
    this.child.stdout?.setEncoding?.('utf8')
    this.child.stderr?.setEncoding?.('utf8')
    this.child.stdout?.on?.('data', chunk => this.handleData(chunk))
    this.child.stderr?.on?.('data', chunk => {
      try { this.diagnostics?.recordStderrChunk(chunk) } catch {}
      this.stderr = `${this.stderr}${chunk}`.slice(-MAX_STDERR_BYTES)
    })
    this.child.once('error', error => this.processGone(error))
    this.child.once('exit', (code, signal) => {
      try { this.diagnostics?.recordProcessExit(code, signal) } catch {}
      this.processGone(new Error(`Codex app-server exited (${signal ?? code}).`))
    })
    this.child.stdin?.on?.('error', error => {
      if (error?.code !== 'EPIPE') this.processGone(error)
    })

      await this.request('initialize', {
        clientInfo:{ name:'penecho-canvas-agent', title:'PenEcho Agent', version:'1' },
        capabilities:{ experimentalApi:true },
      }, DEFAULT_REQUEST_TIMEOUT_MS)
      this.notify('initialized', {})
      const result = await this.request('thread/start', {
        ...(configured(model) ? { model:configured(model) } : {}),
        cwd,
        approvalPolicy:'never',
        sandbox:'read-only',
        baseInstructions,
        developerInstructions:null,
        dynamicTools,
        experimentalRawEvents:true,
        environments:[],
        runtimeWorkspaceRoots:[],
        ephemeral:true,
      }, DEFAULT_REQUEST_TIMEOUT_MS)
      this.threadId = String(result?.thread?.id || '')
      if (!this.threadId) throw new Error('Codex app-server did not return a thread id.')
      if (result.thread.ephemeral !== true) throw new Error('Codex app-server returned a non-ephemeral thread.')
      return this.threadId
    } catch (error) {
      await this.close().catch(() => {})
      throw error
    }
  }

  request(method, params = {}, timeoutMs = null) {
    if (!this.child?.stdin?.writable) return Promise.reject(new Error('Codex app-server is not running.'))
    const id = ++this.nextRequestId
    return new Promise((resolve, reject) => {
      let timer = null
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id)
          reject(new Error(`${method} timed out.`))
        }, timeoutMs)
      }
      this.pending.set(id, { method, resolve, reject, timer })
      try {
        this.write({ id, method, params })
      } catch (error) {
        if (timer) clearTimeout(timer)
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  notify(method, params = {}) {
    this.write({ method, params })
  }

  respond(id, result = {}) {
    this.write({ id, result }, { toolReply:true, requestId:id })
  }

  respondError(id, message) {
    this.write({ id, error:{ code:-32000, message:safeError(message, 'Codex dynamic tool failed.') } }, { toolReply:true, requestId:id })
  }

  async interrupt(threadId, turnId) {
    if (!this.alive || !threadId || !turnId) return
    await this.request('turn/interrupt', { threadId, turnId }, INTERRUPT_REQUEST_TIMEOUT_MS)
  }

  async close() {
    if (this.closing) return this.closing
    this.closed = true
    this.closing = (async () => {
      const child = this.child
      this.child = null
      const error = new Error('Codex app-server process closed.')
      for (const pending of this.pending.values()) {
        if (pending.timer) clearTimeout(pending.timer)
        pending.reject(error)
      }
      this.pending.clear()
      if (child) {
        try { child.stdin?.end?.() } catch {}
        this.termination ||= stopProcessTree(child).catch(() => {})
      }
      if (this.termination) await this.termination
      if (this.workDir) {
        await rm(this.workDir, { recursive:true, force:true, maxRetries:5, retryDelay:100 }).catch(error => {
          this.logger({ type:'codex-native-cleanup-error', error:safeError(error) })
        })
        this.workDir = null
      }
    })()
    return this.closing
  }

  handleData(chunk) {
    try { this.diagnostics?.recordStdoutChunk(chunk) } catch {}
    this.buffer += String(chunk)
    try {
      if (Buffer.byteLength(this.buffer, 'utf8') > MAX_PROTOCOL_BYTES && !this.buffer.includes('\n')) {
        this.processGone(codexProtocolLineTooLargeError())
        return
      }
      let newline
      while ((newline = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, newline).trim()
        this.buffer = this.buffer.slice(newline + 1)
        if (!line) continue
        if (Buffer.byteLength(line, 'utf8') > MAX_PROTOCOL_BYTES) {
          this.processGone(codexProtocolLineTooLargeError())
          return
        }
        let message
        try { message = JSON.parse(line) }
        catch {
          this.processGone(new Error('Codex app-server emitted invalid JSON-RPC output.'))
          return
        }
        try { this.diagnostics?.recordJsonLine() } catch {}
        this.handleMessage(message)
        if (!this.child) return
      }
    } finally { try { this.diagnostics?.setRawBufferBytes(Buffer.byteLength(this.buffer, 'utf8')) } catch {} }
  }

  handleMessage(message) {
    if (message?.id !== undefined && message.method === undefined) {
      const pending = this.pending.get(message.id)
      if (!pending) {
        this.processGone(new Error('Codex app-server returned an unknown JSON-RPC response id.'))
        return
      }
      this.pending.delete(message.id)
      if (pending.timer) clearTimeout(pending.timer)
      if (!('result' in message) && !('error' in message)) {
        this.processGone(new Error('Codex app-server returned an invalid JSON-RPC response.'))
        return
      }
      if (message.error) {
        const error = new Error(`${pending.method} failed: ${message.error.message || JSON.stringify(message.error)}`)
        error.data = message.error.data
        pending.reject(error)
      } else pending.resolve(message.result)
      return
    }
    if (message?.method !== undefined && message.id !== undefined) {
      const handler = this.onRequest
      if (!handler) {
        try { this.respondError(message.id, 'Codex app-server request handler is unavailable.') }
        catch (error) { this.processGone(error) }
        return
      }
      Promise.resolve().then(() => handler(message.id, message.method, message.params)).then(
        result => this.respond(message.id, result ?? {}),
        error => this.respondError(message.id, error),
      ).catch(() => {})
      return
    }
    if (message?.method !== undefined) {
      try { this.onNotification?.(message.method, message.params || {}) } catch (error) { this.logger({ type:'codex-native-event-error', error:safeError(error) }) }
    }
  }

  write(message, { toolReply = false, requestId = null } = {}) {
    if (!this.child?.stdin?.writable) throw new Error('Codex app-server is not running.')
    const serialized=`${JSON.stringify(message)}\n`
    if (!toolReply || !this.diagnostics) {
      this.child.stdin.write(serialized)
      return
    }
    this.child.stdin.write(serialized, error => {
      try { this.diagnostics?.recordJsonRpcReply({ callback:true, error:Boolean(error) }) } catch {}
      try { this.onToolReply?.({ stage:'callback', error:Boolean(error), requestId }) } catch {}
    })
    try { this.diagnostics?.recordJsonRpcReply() } catch {}
    try { this.onToolReply?.({ stage:'written', error:false, requestId }) } catch {}
  }

  processGone(error) {
    const child = this.child
    if (!child) return
    this.child = null
    const stderr=safeError(codexFailureStderr(this.stderr),''),failure=stderr ? Object.assign(new Error(`${safeError(error)} ${stderr}`),{cause:error,traceDiagnostic:stderr}) : error
    for (const pending of this.pending.values()) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.reject(failure)
    }
    this.pending.clear()
    try { this.onGone?.(failure) } catch {}
    this.termination ||= stopProcessTree(child).catch(() => {})
  }
}
