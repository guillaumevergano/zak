import { spawn as nodeSpawn, type ChildProcess } from 'node:child_process'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AiSubscriptionStatus } from '@shared/ai'
import { t } from '@shared/i18n'
import { buildCliEnv, ensureSandboxDir, formatConversationForCli, geminiHome, resolveAppCli, spawnCommand } from './cliBin'
import type { SpawnFn } from './codex'
import { AiProviderError, AiStreamError, type AiSubscriptionAdapter } from './types'

export interface GeminiCliAdapterOptions {
  spawn?: SpawnFn
  /** The `gemini` binary, or null when it is not installed. */
  resolveBin?: () => string | null
  /** The folder holding `.gemini/` (the user's home). */
  homeDir?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  /** How often a sign-in in the Terminal is checked, and for how long. */
  loginPollMs?: number
  loginTimeoutMs?: number
  /**
   * Empty private folder Gemini CLI runs in (never the user's files). Zak passes
   * `<userData>/ai-sandbox`; without it (unit tests), a private temp one.
   */
  sandboxDir?: string
  /** How long a stopped run has to exit before it is killed. */
  killGraceMs?: number
}

/**
 * The workspace settings of the sandbox folder: no built-in tool (an allowlist naming none), no
 * MCP server (an allowlist naming none, and none declared). Gemini CLI may ignore them (an
 * untrusted folder, another version): a run that calls a tool anyway is killed on the spot.
 */
const LOCKDOWN_SETTINGS = {
  tools: { core: ['zak-no-tool'] },
  mcp: { allowed: ['zak-no-mcp-server'] },
  mcpServers: {}
}

/** Strips ANSI colour/style sequences from CLI error lines before showing them in the sidebar. */
const stripAnsi = (value: string): string => value.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch {
    return null
  }
}

/** An error that means the Google sign-in is missing or expired (not « Loaded cached credentials »). */
const AUTH_FAILURE = /not (?:logged|signed) in|(?:log|sign)[ -]?in (?:is )?required|please (?:log|sign) ?in|unauthori[sz]ed|unauthenticated|invalid[_ ]grant|re-?authenticate|authenticat(?:e|ion) (?:failed|required)|\b401\b/i

/** A path as one word of a POSIX shell script. */
const shellQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`

/** The script the Terminal runs to sign in: fixed text and the CLI's own path, nothing from a page. */
const loginScript = (bin: string | null): string =>
  ['#!/bin/sh', bin ? `exec ${shellQuote(bin)}` : 'npm install -g @google/gemini-cli && exec gemini', ''].join('\n')

/**
 * Google Gemini through the user's own Google account and the official Gemini CLI: one `gemini`
 * run per answer (`--output-format stream-json`), the prompt on stdin (never on the command line,
 * where `ps` would show it and long pages would not fit). Signing in is Gemini CLI's own Google
 * page, started in the Terminal; its tokens stay in `~/.gemini` and never reach Zak's interface.
 * It runs in an empty private folder whose settings turn off its tools and MCP servers; a run
 * that calls a tool anyway is killed.
 */
export function createGeminiCliAdapter(options: GeminiCliAdapterOptions = {}): AiSubscriptionAdapter {
  const spawn = options.spawn ?? nodeSpawn
  const resolveBin = options.resolveBin ?? (() => resolveAppCli('gemini'))
  const home = (): string => options.homeDir ?? geminiHome()
  const platform = options.platform ?? process.platform
  const pollMs = options.loginPollMs ?? 2_000
  const timeoutMs = options.loginTimeoutMs ?? 10 * 60_000
  const killGraceMs = options.killGraceMs ?? 3_000
  const authListeners = new Set<() => void>()
  let sandbox: string | null = null
  let loggingIn = false
  let poll: ReturnType<typeof setInterval> | null = null

  const authChanged = (): void => {
    for (const listener of [...authListeners]) listener()
  }

  /** Signed in: Gemini CLI kept a refresh or access token (only its presence is looked at). */
  function signedIn(): boolean {
    const creds = readJson(join(home(), '.gemini', 'oauth_creds.json'))
    if (!isRecord(creds)) return false
    const has = (key: string): boolean => typeof creds[key] === 'string' && (creds[key] as string).trim() !== ''
    return has('refresh_token') || has('access_token')
  }

  function account(): string {
    const accounts = readJson(join(home(), '.gemini', 'google_accounts.json'))
    const active = isRecord(accounts) ? accounts['active'] : null
    return typeof active === 'string' && active.trim() !== '' && active.length <= 320 ? active.trim() : 'Google'
  }

  /** The sandbox folder, with its lock-down settings (written again each time: idempotent). */
  function sandboxDir(): string {
    sandbox ??= ensureSandboxDir(options.sandboxDir)
    const settingsDir = join(sandbox, '.gemini')
    mkdirSync(settingsDir, { recursive: true, mode: 0o700 })
    try {
      chmodSync(settingsDir, 0o700)
    } catch {
      // Windows: no POSIX modes.
    }
    writeFileSync(join(settingsDir, 'settings.json'), JSON.stringify(LOCKDOWN_SETTINGS, null, 2) + '\n', { mode: 0o600 })
    return sandbox
  }

  /** SIGTERM, then SIGKILL if the run is still there a moment later. */
  function stop(child: ChildProcess): void {
    if (child.exitCode !== null || child.signalCode !== null) return
    const force = setTimeout(() => {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }, killGraceMs)
    force.unref?.()
    child.once('close', () => clearTimeout(force))
    child.kill('SIGTERM')
  }

  function stopPolling(): void {
    if (poll) clearInterval(poll)
    poll = null
  }

  async function getAuthStatus(): Promise<AiSubscriptionStatus> {
    const installed = resolveBin() !== null
    const ok = signedIn()
    return { installed, signedIn: ok, account: ok ? account() : null, plan: null, loggingIn }
  }

  return {
    id: 'gemini',
    kind: 'gemini-cli',
    getAuthStatus,

    async startLogin() {
      if (platform !== 'darwin') {
        throw new AiProviderError('config', t('Lance `gemini` dans ton terminal et connecte ton compte Google, puis reviens ici.'))
      }
      // A `.command` script opened with the Terminal: no AppleScript, so no « Automation »
      // permission to ask for.
      const cannotOpen = (): AiProviderError => new AiProviderError('config', t('Impossible d’ouvrir le Terminal. Lance `gemini` dans ton terminal pour te connecter.'))
      let script: string
      try {
        script = join(sandboxDir(), 'gemini-login.command')
        writeFileSync(script, loginScript(resolveBin()), { mode: 0o700 })
        chmodSync(script, 0o700)
      } catch {
        throw cannotOpen()
      }
      await new Promise<void>((resolve, reject) => {
        const child = spawn('open', ['-a', 'Terminal', script], { stdio: 'ignore' })
        child.on('error', () => reject(cannotOpen()))
        child.on('exit', (code) => (code === 0 ? resolve() : reject(cannotOpen())))
      })
      loggingIn = true
      stopPolling()
      const started = Date.now()
      poll = setInterval(() => {
        if (!signedIn() && Date.now() - started < timeoutMs) return
        stopPolling()
        loggingIn = false
        authChanged()
      }, pollMs)
      poll.unref?.()
      return getAuthStatus()
    },

    async logout() {
      stopPolling()
      loggingIn = false
      try {
        rmSync(join(home(), '.gemini', 'oauth_creds.json'))
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new AiProviderError('config', t('Impossible de déconnecter le compte Google.'))
      }
      const status = await getAuthStatus()
      authChanged()
      return status
    },

    onAuthChanged(listener) {
      authListeners.add(listener)
      return () => authListeners.delete(listener)
    },

    async streamChat(request, { onDelta }, signal) {
      const bin = resolveBin()
      if (!bin) throw new AiProviderError('config', t('Installe Gemini CLI (`npm install -g @google/gemini-cli`) puis connecte ton compte Google dans les réglages.'))
      if (!signedIn()) throw new AiProviderError('auth', t('Connecte ton compte Google dans les réglages de l’assistant.'))
      // A model is one `--model=` word: never an option of its own.
      if (request.model.startsWith('-') || /[\r\n]/.test(request.model)) throw new AiProviderError('config', t('Choisis un modèle pour {provider}.', { provider: 'Google Gemini' }))
      if (signal.aborted) return
      const { systemPrompt, userPrompt } = formatConversationForCli(request.messages)
      const prompt = systemPrompt ? `${systemPrompt}\n\n${userPrompt}` : userPrompt
      const cwd = sandboxDir()
      const launch = spawnCommand(bin, ['--output-format=stream-json', `--model=${request.model}`, '-p', ''], platform)
      const child = spawn(launch.command, launch.args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...buildCliEnv(bin, options.env ?? process.env),
          ...launch.extraEnv,
          // Gemini CLI 0.72+ exits 55 on untrusted folders and ignores `.gemini/settings.json`;
          // NO_RELAUNCH keeps the child process directly killable on Windows too.
          GEMINI_CLI_TRUST_WORKSPACE: 'true',
          GEMINI_CLI_NO_RELAUNCH: 'true'
        },
        cwd,
        windowsHide: true
      })
      await new Promise<void>((resolve, reject) => {
        let emitted = ''
        let errorMessage = ''
        let stderr = ''
        let buffer = ''
        let done = false
        const finish = (err?: Error): void => {
          if (done) return
          done = true
          signal.removeEventListener('abort', onAbort)
          if (err) reject(err)
          else resolve()
        }
        const onAbort = (): void => {
          stop(child)
          finish()
        }
        const handle = (line: string): void => {
          if (line.trim() === '') return
          let event: unknown
          try {
            event = JSON.parse(line)
          } catch {
            return
          }
          if (!isRecord(event) || signal.aborted || done) return
          if (event['type'] === 'tool_use' || event['type'] === 'tool_result') {
            // A tool call despite the lock-down: the run is killed before it goes further.
            stop(child)
            finish(new AiStreamError('Gemini tried to use a tool; Zak’s assistant only answers with text.'))
            return
          }
          if (event['type'] === 'message' && event['role'] === 'assistant' && typeof event['content'] === 'string') {
            const content = event['content']
            if (event['delta'] === true) {
              emitted += content
              if (content) onDelta(content)
            } else if (emitted === '') {
              emitted = content
              if (content) onDelta(content)
            } else if (content.startsWith(emitted) && content.length > emitted.length) {
              const suffix = content.slice(emitted.length)
              emitted = content
              onDelta(suffix)
            }
          } else if (event['type'] === 'error') {
            // A warning (a setting it ignores, a slow quota…) does not end the answer.
            if (event['severity'] === 'warning') return
            errorMessage = typeof event['message'] === 'string' ? event['message'] : isRecord(event['error']) && typeof event['error']['message'] === 'string' ? event['error']['message'] : 'Gemini error'
          } else if (event['type'] === 'result' && event['status'] === 'error') {
            const error = isRecord(event['error']) ? event['error'] : {}
            errorMessage = typeof error['message'] === 'string' ? error['message'] : errorMessage || 'Gemini error'
          }
        }
        signal.addEventListener('abort', onAbort, { once: true })
        child.stdout?.setEncoding('utf8')
        child.stdout?.on('data', (chunk: string) => {
          buffer += chunk
          let newline = buffer.indexOf('\n')
          while (newline !== -1) {
            handle(buffer.slice(0, newline))
            buffer = buffer.slice(newline + 1)
            newline = buffer.indexOf('\n')
          }
        })
        child.stderr?.setEncoding('utf8')
        child.stderr?.on('data', (chunk: string) => {
          // The end only (for the error shown); never logged.
          stderr = (stderr + chunk).slice(-4_000)
        })
        child.on('error', () => finish(new AiProviderError('config', t('Impossible de lancer Gemini CLI.'))))
        child.on('close', (code) => {
          if (buffer) handle(buffer)
          buffer = ''
          if (done || signal.aborted) return finish()
          const failed = (code !== 0 && code !== null) || errorMessage !== ''
          if (!failed) return finish()
          const said = stripAnsi(errorMessage || stderr.trim().split('\n').filter(Boolean).pop() || '')
          if (AUTH_FAILURE.test(said) || AUTH_FAILURE.test(stripAnsi(stderr))) {
            return finish(new AiProviderError('auth', t('Gemini CLI refuse la connexion à ton compte Google. Reconnecte-le dans les réglages de l’assistant.')))
          }
          finish(new AiStreamError(said || `Gemini CLI exited with code ${code}.`))
        })
        child.stdin?.on('error', () => {})
        child.stdin?.end(prompt)
      })
    },

    dispose() {
      stopPolling()
    }
  }
}
