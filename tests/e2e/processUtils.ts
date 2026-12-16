import { execFileSync } from 'node:child_process'
import { join } from 'node:path'

const defaultLoaderPath = join(__dirname, 'e2eLoader.cjs')

/**
 * Arguments handed to Electron in end-to-end tests. Launching with `executablePath` bypasses
 * Playwright's own `loader.js` (which also disables extensions and component updates), so we pass a
 * minimal `-r` loader that gates `app.whenReady()` on `__playwright_run` plus the safe Chromium
 * stability flags.
 */
export function electronLaunchArgs(
  root: string,
  extra?: string[],
  platform: NodeJS.Platform = process.platform,
  loaderPath: string = defaultLoaderPath
): string[] {
  return [
    '-r',
    loaderPath,
    // Flags mirrored from Playwright's Electron loader (bypassed when `executablePath` is set):
    // keep elevated Windows runners in-tree, enable SwiftShader fallback on GPU-less CI VMs, and
    // avoid background/occlusion throttling in quiet mode.
    '--enable-unsafe-swiftshader',
    '--do-not-de-elevate',
    '--disable-stack-profiler',
    '--disable-hang-monitor',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    ...(platform === 'win32' ? ['--disable-features=TcpPortRandomizationWin'] : []),
    ...(extra ?? []),
    root
  ]
}

/**
 * Kills a process and its children. On Windows the pid is the cmd.exe wrapper Playwright spawns
 * (`shell: true`), so `taskkill /T` is needed; on Unix, kill the whole process group.
 */
export function killProcessTree(
  pid: number | undefined,
  fallbackKill: () => void,
  deps: { platform?: NodeJS.Platform; execFileSync?: typeof execFileSync; kill?: typeof process.kill } = {}
): void {
  const platform = deps.platform ?? process.platform
  const run = deps.execFileSync ?? execFileSync
  const kill = deps.kill ?? process.kill
  if (pid !== undefined && Number.isInteger(pid) && pid > 1) {
    try {
      if (platform === 'win32') {
        run('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', timeout: 10_000, windowsHide: true })
      } else {
        kill(-pid, 'SIGKILL')
      }
    } catch {
      // Already gone, or the command failed: fall back to killing the process directly.
    }
  }
  try {
    fallbackKill()
  } catch {
    // Process already gone.
  }
}

/**
 * Closes the app, killing it if it doesn't quit: a stuck app makes the worker's teardown time out.
 * The total budget stays well inside the 90 s test timeout.
 */
export async function forceCloseWithTimeout(
  app: { close(): Promise<unknown>; process(): { pid?: number; kill(signal?: NodeJS.Signals): boolean } },
  opts: {
    gracefulMs?: number
    settleMs?: number
    killTree?: (pid: number | undefined, fallbackKill: () => void) => void
  } = {}
): Promise<void> {
  const gracefulMs = opts.gracefulMs ?? 8_000
  const settleMs = opts.settleMs ?? 2_000
  const killTree = opts.killTree ?? killProcessTree
  const closed = app.close().then(() => true, () => true)
  let gracefulTimer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<boolean>((resolve) => {
    gracefulTimer = setTimeout(() => resolve(false), gracefulMs)
    gracefulTimer.unref?.()
  })
  try {
    if (!(await Promise.race([closed, timedOut]))) {
      killTree(app.process().pid, () => {
        app.process().kill('SIGKILL')
      })
      let settleTimer: ReturnType<typeof setTimeout> | undefined
      const settled = new Promise<boolean>((resolve) => {
        settleTimer = setTimeout(() => resolve(false), settleMs)
        settleTimer.unref?.()
      })
      try {
        await Promise.race([closed, settled])
      } finally {
        if (settleTimer) clearTimeout(settleTimer)
      }
    }
  } finally {
    if (gracefulTimer) clearTimeout(gracefulTimer)
  }
}
