// Finding the Codex program on this computer.
import { createRequire } from 'node:module'
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODEX_CLI_RESOLUTION_CACHE_VERSION } from './limits.mjs'
import { hash, safeError } from './messages.mjs'

const require = createRequire(import.meta.url)
const { prepareCodexEnv, resolveCodexLaunch } = require('../../../packages/providers/codex-cli.js')
const { canonicalFile, cliCandidates } = require('../../../packages/providers/cli-discovery.js')
const { assertCodexCliBundle, runProcess } = require('../../../packages/providers/cli-installer.js')

export function codexCliResolutionKey(connection) {
  return hash(JSON.stringify({
    provider:String(connection?.provider || ''),
    cliPath:String(connection?.cliPath || ''),
  }))
}
function codexCliResolutionFile(stateDirectory) {
  return join(stateDirectory, 'tools', 'codex', 'resolution.json')
}
export function readCodexCliResolutions(stateDirectory) {
  try {
    const parsed=JSON.parse(readFileSync(codexCliResolutionFile(stateDirectory),'utf8'))
    if(parsed?.version!==CODEX_CLI_RESOLUTION_CACHE_VERSION||!Array.isArray(parsed.entries))return new Map()
    return new Map(parsed.entries.flatMap(entry=>{
      const key=String(entry?.key||''),executable=String(entry?.executable||'').trim()
      return /^[0-9a-f]{64}$/.test(key)&&executable&&executable.length<=4096?[[key,executable]]:[]
    }))
  } catch { return new Map() }
}
export function writeCodexCliResolutions(stateDirectory, resolutions) {
  const directory=join(stateDirectory,'tools','codex'),file=codexCliResolutionFile(stateDirectory),temporary=`${file}.${process.pid}.tmp`
  mkdirSync(directory,{recursive:true,mode:0o700})
  const entries=[...resolutions].sort(([left],[right])=>left.localeCompare(right)).map(([key,executable])=>({key,executable}))
  writeFileSync(temporary,`${JSON.stringify({version:CODEX_CLI_RESOLUTION_CACHE_VERSION,entries},null,2)}\n`,{encoding:'utf8',mode:0o600})
  renameSync(temporary,file)
  try { chmodSync(file,0o600) } catch(error) { if(process.platform!=='win32')throw error }
}
export function codexConnectionFingerprint(connection) {
  return hash(JSON.stringify({
    id:String(connection?.id || ''),
    provider:String(connection?.provider || ''),
    cliPath:String(connection?.cliPath || ''),
    cliModel:String(connection?.cliModel || ''),
    effort:String(connection?.effort || ''),
  }))
}
export function installedCodexCandidates(connection, env, stateDirectory, platform = process.platform) {
  const configuredPath=String(connection?.cliPath || 'codex').trim() || 'codex'
  return cliCandidates('codex-cli', {
    env,
    platform,
    stateDir:stateDirectory,
    configuredPath,
  })
}
export async function inspectCodexCandidateVersion(candidate, env, cwd, platform = process.platform) {
  assertCodexCliBundle(candidate.executable,platform)
  const launch=resolveCodexLaunch(candidate.executable,env),result=await runProcess(launch.command,[...launch.prefixArgs,'--version'],{
    cwd,
    env:prepareCodexEnv(env,launch.env,{platform}),
    timeoutMs:15_000,
  })
  return String(result.output||result.diagnostic||'').slice(0,200)
}
export function systemCodexFallbacks(candidates, preferred) {
  const preferredCanonical=preferred?canonicalFile(preferred.executable):'',seen=new Set(),fallbacks=[]
  for(const candidate of candidates){
    const canonical=canonicalFile(candidate.executable)
    if(candidate.privateManaged||candidate.source==='managed'||candidate.source==='penecho-managed'||canonical===preferredCanonical||seen.has(canonical))continue
    seen.add(canonical)
    fallbacks.push(candidate)
  }
  return fallbacks
}
function codexCandidateFailure(failures) {
  if (failures.length === 1) return failures[0].error
  const messages=[...new Set(failures.map(failure=>safeError(failure.error)).filter(Boolean))], authentication=messages.find(message=>/authenticat|unauthori|not logged|login required|\b401\b/i.test(message)),
    error=new Error(authentication
      ? `Every installed Codex CLI candidate requires authentication or failed to start. ${authentication}`
      : `No compatible installed Codex CLI could start PenEcho Agent.${messages.length ? ` ${messages.at(-1)}` : ''}`)
  error.code=authentication ? 'CODEX_CLI_AUTHENTICATION_REQUIRED' : 'CODEX_CLI_INCOMPATIBLE'
  error.diagnostic=JSON.stringify(failures.map(failure=>({source:failure.source,error:safeError(failure.error)})))
  return error
}
// Nothing on this computer could start: say how to install or update Codex, and leave doing it to the person.
export function codexNeedsInstall(failures) {
  const cause=failures.length?codexCandidateFailure(failures):null
  if(cause?.code==='CODEX_CLI_AUTHENTICATION_REQUIRED')return cause
  const error=new Error(`${failures.length?'The Codex on this computer could not start PenEcho Agent. Update it':'Codex is not installed. Install it'}, then try again. macOS or Linux: curl -fsSL https://chatgpt.com/codex/install.sh | sh. Windows PowerShell: irm https://chatgpt.com/codex/install.ps1 | iex.${cause?` (${safeError(cause)})`:''}`)
  error.code=failures.length?'CODEX_CLI_INCOMPATIBLE':'CODEX_CLI_MISSING'
  if(cause?.diagnostic)error.diagnostic=cause.diagnostic
  return error
}
