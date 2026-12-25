// Searching a project with ripgrep.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { opendir, stat as statFile } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { boundedText, textOutput } from '../../../packages/agent-core/text.mjs'
import { killProjectProcess, redactRuntimePath } from '../../../packages/agent-core/shell.mjs'
import { PROJECT_GLOB_RESULT_LIMIT, PROJECT_GREP_LINE_LIMIT, PROJECT_GREP_MATCH_LIMIT, PROJECT_SEARCH_EXCLUDED_DIRECTORIES, PROJECT_SEARCH_RAW_OUTPUT_LIMIT, PROJECT_SEARCH_RESULT_LIMIT, PROJECT_SEARCH_STDERR_LIMIT } from './limits.mjs'
import { assertActiveProjectRoot, projectPathInside } from './project-folder.mjs'

let packagedRipgrepPath = ''
export async function projectRipgrepExecutable() {
  packagedRipgrepPath ||= (await import('@vscode/ripgrep')).rgPath
  const asarMarker = `${sep}app.asar${sep}`
  const unpacked = packagedRipgrepPath.includes(asarMarker)
    ? packagedRipgrepPath.replace(asarMarker, `${sep}app.asar.unpacked${sep}`)
    : packagedRipgrepPath
  if (!existsSync(unpacked)) throw Object.assign(new Error('The packaged project search engine is unavailable.'), { code:'PROJECT_SEARCH_ENGINE_MISSING' })
  return unpacked
}
function projectSearchEnvironment(session) {
  const environment = {
    LANG:'C.UTF-8',
    LC_ALL:'C.UTF-8',
    NO_COLOR:'1',
    TMPDIR:session.projectRuntimeDirectory,
  }
  if (process.platform === 'win32') {
    const systemRoot = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows'
    environment.SystemRoot = systemRoot
    environment.WINDIR = systemRoot
    environment.TEMP = session.projectRuntimeDirectory
    environment.TMP = session.projectRuntimeDirectory
  }
  return environment
}
function projectSearchFailure(toolName, exitCode, stderr, session) {
  const detail = boundedText(redactRuntimePath(stderr, session).trim(), 2_000)
  if (/regex parse error|error parsing glob/i.test(detail)) {
    return new Error(`${toolName} pattern was rejected by ripgrep${detail ? `: ${detail}` : '.'}`)
  }
  return new Error(`${toolName} search failed (exit ${exitCode})${detail ? `: ${detail}` : '.'}`)
}
function projectSearchStartFailure(toolName, error) {
  // Preserve actionable error codes without exposing absolute host paths.
  const code = /^[A-Z][A-Z0-9_]*$/.test(String(error?.code || '')) ? String(error.code) : ''
  return new Error(`The packaged ${toolName} search engine could not start${code ? ` (${code})` : ''}.`)
}
async function runProjectRipgrep(session, toolName, argv, signal) {
  signal?.throwIfAborted()
  let executable
  try { executable = await projectRipgrepExecutable() }
  catch (error) { throw projectSearchStartFailure(toolName, error) }
  return new Promise((resolveSearch, rejectSearch) => {
    signal?.throwIfAborted()
    assertActiveProjectRoot(session.project.path)
    let child
    try {
      child = spawn(executable, ['--no-config', ...argv], {
        cwd:session.project.path,
        detached:process.platform !== 'win32',
        windowsHide:true,
        stdio:['ignore', 'pipe', 'pipe'],
        env:projectSearchEnvironment(session),
      })
    } catch (error) {
      rejectSearch(projectSearchStartFailure(toolName, error))
      return
    }
    const stdout = [], stderr = []
    let stdoutBytes = 0, stderrBytes = 0, overflow = false, settled = false
    const finish = (error, value) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', abort)
      if (error) rejectSearch(error)
      else resolveSearch(value)
    }
    const abort = () => {
      killProjectProcess(child)
      finish(signal?.reason instanceof Error ? signal.reason : new Error(`The ${toolName} search was cancelled.`))
    }
    const append = (chunk, target) => {
      const bytes = Buffer.from(chunk), isStdout = target === stdout, current = isStdout ? stdoutBytes : stderrBytes, limit = isStdout ? PROJECT_SEARCH_RAW_OUTPUT_LIMIT : PROJECT_SEARCH_STDERR_LIMIT
      if (current + bytes.length > limit) {
        if (isStdout) {
          overflow = true
          killProjectProcess(child)
        } else {
          const remaining = Math.max(0, limit - current)
          if (remaining) target.push(bytes.subarray(0, remaining))
          stderrBytes = limit
        }
        return
      }
      target.push(bytes)
      if (isStdout) stdoutBytes += bytes.length
      else stderrBytes += bytes.length
    }
    child.stdout.on('data', chunk => append(chunk, stdout))
    child.stderr.on('data', chunk => append(chunk, stderr))
    child.once('error', error => finish(projectSearchStartFailure(toolName, error)))
    signal?.addEventListener('abort', abort, { once:true })
    if (signal?.aborted) return abort()
    child.once('close', (exitCode, signalName) => {
      killProjectProcess(child)
      if (settled) return
      if (overflow) return finish(new Error(`${toolName} produced more than ${PROJECT_SEARCH_RAW_OUTPUT_LIMIT} bytes of raw output; narrow pattern, path, or include and retry.`))
      if (signalName || exitCode === null) return finish(new Error(`The ${toolName} search stopped before completion.`))
      const stdoutText = Buffer.concat(stdout).toString('utf8'), stderrText = Buffer.concat(stderr).toString('utf8')
      if (exitCode === 0 || exitCode === 1) return finish(null, { stdout:stdoutText, noMatches:exitCode === 1 })
      finish(projectSearchFailure(toolName, exitCode, stderrText, session))
    })
  })
}
function projectPathOrRoot(input) {
  const requested = input == null ? '' : String(input)
  return requested.trim() ? requested : '.'
}
async function projectSearchTarget(session, agentCtx, input, signal, directoryOnly) {
  const requested = projectPathOrRoot(input)
  const target = await agentCtx.fs.resolve(requested, { cwd:session.project.path, signal }), localPath = agentCtx.fs.processPath(target)
  if (!projectPathInside(session.project.path, localPath)) throw new Error('That search path is outside the selected project.')
  const info = await statFile(localPath)
  if (directoryOnly && !info.isDirectory()) throw new Error('glob path must be a directory.')
  if (!directoryOnly && !info.isDirectory() && !info.isFile()) throw new Error('grep path must be a regular file or directory.')
  return target.displayPath || '.'
}
function projectSearchDisplayPath(session, value) {
  const raw = String(value || '').replace(/\r$/, ''), candidate = isAbsolute(raw) ? resolve(raw) : resolve(session.project.path, raw)
  if (!projectPathInside(session.project.path, candidate)) throw new Error('Project search returned a path outside the selected project.')
  const scoped = relative(session.project.path, candidate)
  if (scoped.split(sep)[0]?.toLowerCase() === '.penecho') throw new Error('PenEcho project metadata is not exposed to project tools.')
  return scoped ? scoped.split(sep).join('/') : '.'
}
export function projectGlobTool(session, agentCtx) {
  return defineTool({
    name:'glob',
    description:`Find files whose paths match a glob pattern inside the selected project. Results include hidden and ignored files except VCS and PenEcho metadata directories, are ordered by modification time, and are capped at ${PROJECT_GLOB_RESULT_LIMIT} paths. A pattern with no "/" matches basenames at any depth.`,
    parameters:{
      pattern:{ type:'string', required:true, description:'Glob pattern such as "**/*.ts" or "src/**/*.test.js".' },
      path:{ type:'string', description:'Relative project directory to search. Defaults to the project root.' },
    },
    output:textOutput(),
    timeoutMs:30_000,
    async execute(args, exec) {
      const pattern = String(args.pattern || '')
      if (!pattern.trim()) throw new Error('pattern must be a non-empty string.')
      const searchPath = await projectSearchTarget(session, agentCtx, args.path, exec.signal, true)
      const excludes = PROJECT_SEARCH_EXCLUDED_DIRECTORIES.flatMap(name => [`--glob=!**/${name}`, `--glob=!**/${name}/**`])
      const result = await runProjectRipgrep(session, 'glob', ['--files', `--glob=${pattern}`, '--sort=modified', '--no-ignore', '--hidden', ...excludes, '--', searchPath], exec.signal)
      if (result.noMatches || !result.stdout) return 'No files found'
      const paths = result.stdout.split('\n').filter(Boolean).map(value => projectSearchDisplayPath(session, value)), shown = paths.slice(0, PROJECT_GLOB_RESULT_LIMIT)
      const footer = paths.length > shown.length ? `\n\n(Showing ${shown.length} of ${paths.length} paths. Narrow pattern or path to see more.)` : ''
      return boundedText(`${shown.join('\n')}${footer}`, PROJECT_SEARCH_RESULT_LIMIT)
    },
  })
}
function validateProjectGrepInclude(value) {
  if (!value.trim()) throw new Error('include must be a non-empty glob when given.')
  if (value.startsWith('!')) throw new Error('include must be a positive glob filter; negated patterns are not supported.')
  let braces = 0
  for (const character of value) {
    if (character === '{') braces += 1
    else if (character === '}') braces = Math.max(0, braces - 1)
    else if (character === ',' && braces === 0) throw new Error('include must be one glob, not a comma-separated list; use {a,b} alternation instead.')
  }
}
function parseProjectGrepMatches(session, stdout) {
  const matches = []
  for (const line of stdout.split('\n')) {
    if (!line) continue
    let record
    try { record = JSON.parse(line) } catch { throw new Error('grep returned malformed ripgrep JSON output.') }
    if (record?.type !== 'match') continue
    const data = record.data, rawPath = data?.path?.text, lineNumber = data?.line_number
    if (typeof rawPath !== 'string' || !Number.isInteger(lineNumber) || !data?.lines) throw new Error('grep returned an incomplete ripgrep match record.')
    let preview
    if (typeof data.lines.text === 'string') preview = data.lines.text.replace(/\r?\n$/, '')
    else if (typeof data.lines.bytes === 'string') preview = '(line is not valid UTF-8)'
    else throw new Error('grep returned a match without line content.')
    matches.push({ path:projectSearchDisplayPath(session, rawPath), lineNumber, line:preview.length > PROJECT_GREP_LINE_LIMIT ? `${preview.slice(0, PROJECT_GREP_LINE_LIMIT)}…` : preview })
  }
  return matches
}
function renderProjectGrepMatches(matches) {
  if (!matches.length) return 'No matches found'
  const retained = matches.slice(0, PROJECT_GREP_MATCH_LIMIT)
  let body = '', kept = 0, previousPath = ''
  for (const match of retained) {
    const prefix = match.path === previousPath ? '' : `${body ? '\n\n' : ''}${match.path}\n`, row = `${prefix}Line ${match.lineNumber}: ${match.line}`
    if (body.length + row.length > PROJECT_SEARCH_RESULT_LIMIT - 500) break
    body += `${body && !prefix ? '\n' : ''}${row}`
    previousPath = match.path
    kept += 1
  }
  const truncated = kept < matches.length, header = truncated ? `Found ${kept} of ${matches.length} matches` : `Found ${matches.length} ${matches.length === 1 ? 'match' : 'matches'}`
  return `${header}\n\n${body}${truncated ? '\n\n(The result was capped; narrow pattern, path, or include to see more.)' : ''}`
}
export function projectGrepTool(session, agentCtx) {
  return defineTool({
    name:'grep',
    description:`Search file contents inside the selected project with a ripgrep regular expression. Returns matching lines with line numbers, grouped by file, with at most ${PROJECT_GREP_MATCH_LIMIT} matches inline. Use read for surrounding context.`,
    parameters:{
      pattern:{ type:'string', required:true, description:'Regular expression to search for using ripgrep syntax.' },
      path:{ type:'string', description:'Relative project file or directory to search. Defaults to the project root.' },
      include:{ type:'string', description:'One positive glob filter such as "*.ts" or "*.{js,jsx}".' },
    },
    output:textOutput(),
    timeoutMs:30_000,
    async execute(args, exec) {
      const pattern = String(args.pattern ?? '')
      if (!pattern) throw new Error('pattern must be a non-empty string.')
      const include = args.include === undefined ? '' : String(args.include)
      if (args.include !== undefined) validateProjectGrepInclude(include)
      const searchPath = await projectSearchTarget(session, agentCtx, args.path, exec.signal, false)
      const argv = ['--json', `--regexp=${pattern}`, '--glob=!**/.penecho', '--glob=!**/.penecho/**']
      if (include) argv.push(`--glob=${include}`)
      argv.push('--', searchPath)
      const result = await runProjectRipgrep(session, 'grep', argv, exec.signal)
      return renderProjectGrepMatches(result.noMatches ? [] : parseProjectGrepMatches(session, result.stdout))
    },
  })
}
export function projectDirectoryListTool(session, agentCtx) {
  return defineTool({
    name:'list_directory',
    description:'List one bounded directory inside the selected project folder. This is the folder-discovery fallback when confined Bash is unavailable on the host.',
    parameters:{ path:{ type:'string', description:'Relative project directory. Defaults to the project root.' } },
    output:textOutput(),
    async execute(args, exec) {
      const target = await agentCtx.fs.resolve(projectPathOrRoot(args.path), { cwd:session.project.path, signal:exec.signal }), localPath = agentCtx.fs.processPath(target)
      if (!projectPathInside(session.project.path, localPath)) throw new Error('That directory is outside the selected project.')
      const info = await statFile(localPath)
      if (!info.isDirectory()) throw new Error('list_directory requires a directory.')
      const directory = await opendir(localPath), entries = []
      let scanned = 0, truncated = false
      try {
        for await (const entry of directory) {
          scanned += 1
          if (scanned > 2_000 || entries.length >= 200) { truncated = true; break }
          if (entry.name === '.penecho') continue
          entries.push({ name:entry.name, kind:entry.isDirectory() ? 'directory' : entry.isFile() ? 'file' : entry.isSymbolicLink() ? 'symlink' : 'other' })
        }
      } finally { await directory.close().catch(error => { if (error?.code !== 'ERR_DIR_CLOSED') throw error }) }
      entries.sort((left, right) => Number(left.kind !== 'directory') - Number(right.kind !== 'directory') || left.name.localeCompare(right.name))
      const rendered = entries.map(entry => `${entry.kind === 'directory' ? 'directory' : entry.kind}: ${JSON.stringify(entry.name)}${entry.kind === 'directory' ? '/' : ''}`)
      return boundedText(`<path>${String(args.path || '.')}</path>\n<type>directory</type>\n<content>\n${rendered.join('\n') || '(empty directory)'}${truncated ? '\n…[directory listing truncated]' : ''}\n</content>`, 50_000)
    },
  })
}
