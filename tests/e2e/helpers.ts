import { join } from 'node:path'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { _electron as electron, expect, type ElectronApplication, type Page } from '@playwright/test'
import { electronLaunchArgs, forceCloseWithTimeout } from './processUtils'

const root = join(__dirname, '../..')
const electronPath = require('electron') as unknown as string

/**
 * The environment the app is launched with: ours, minus ELECTRON_RUN_AS_NODE. Terminals of
 * Electron-based editors set it, and Electron would then start as plain Node and refuse
 * Playwright's `--remote-debugging-port=0` (« bad option »).
 */
export function appEnv(): NodeJS.ProcessEnv {
  const { ELECTRON_RUN_AS_NODE: _ignored, ...env } = process.env
  return env
}

/** Launches the built app with the shared stability flags and a bounded launch timeout. */
export async function launchElectron(options: {
  env: NodeJS.ProcessEnv
  args?: string[]
  colorScheme?: 'light' | null
  timeout?: number
}): Promise<ElectronApplication> {
  return electron.launch({
    executablePath: electronPath,
    args: electronLaunchArgs(root, options.args),
    env: options.env,
    timeout: options.timeout ?? 30_000,
    ...(options.colorScheme !== undefined ? { colorScheme: options.colorScheme } : {})
  })
}

/** Launches the built app on a fresh profile (or `profile`, to relaunch on the same one). */
export async function launch(
  name: string,
  profile?: string,
  env: Record<string, string> = {},
  /** Playwright pins pages' `prefers-color-scheme` to light; null leaves it to Zak. */
  colorScheme: 'light' | null = 'light'
): Promise<{ app: ElectronApplication; chrome: Page; profile: string }> {
  const dir = profile ?? mkdtempSync(join(tmpdir(), `zak-e2e-${name}-`))
  // Profiles of their own: never the list of the Zak installed on this computer.
  const profiles = join(dir, 'Zak Profiles')
  const app = await launchElectron({
    env: { ...appEnv(), ZAK_USER_DATA: dir, ZAK_PROFILES_DIR: profiles, ZAK_E2E: '1', ZAK_LANG: 'fr', ...env },
    colorScheme
  })
  try {
    const chrome = await firstChrome(app)
    await expect(chrome.getByTestId('tab').first()).toBeVisible()
    return { app, chrome, profile: dir }
  } catch (err) {
    // Don't leave a stuck app behind: the worker would hang on teardown (and the retry with it).
    await forceClose(app)
    throw err
  }
}

/** Closes the app, killing it if it doesn't quit: a stuck app makes the worker's teardown time out. */
export async function forceClose(app: ElectronApplication): Promise<void> {
  await forceCloseWithTimeout(app)
}

/**
 * The chrome UI of the first browser window. Not `app.firstWindow()`: tab pages and the
 * overlay view also appear in `app.windows()`.
 */
export async function firstChrome(app: ElectronApplication, timeout = 30_000): Promise<Page> {
  const isChrome = (p: Page): boolean => /\/index\.html(\?|$)|^http:\/\/localhost:\d+\/$/.test(p.url()) && !p.url().includes('#overlay')
  await expect.poll(() => app.windows().some(isChrome), { timeout }).toBe(true)
  return app.windows().find(isChrome)!
}

/** A local HTTP server; `handler` answers every request. */
export async function serve(handler: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ server: Server; origin: string }> {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { server, origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}` }
}

/** Clicks an application menu item by label, like its keyboard shortcut would. */
export async function clickMenu(app: ElectronApplication, label: string): Promise<void> {
  await app.evaluate(({ Menu }, label) => {
    const find = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
      for (const item of items) {
        if (item.label === label) return item
        const inner = item.submenu && find(item.submenu.items)
        if (inner) return inner
      }
      return undefined
    }
    const item = find(Menu.getApplicationMenu()!.items)
    if (!item) throw new Error(`No menu item ${label}`)
    item.click()
  }, label)
}

/** The page (tab or internal page) whose URL starts with `prefix`. */
export async function pageAt(app: ElectronApplication, prefix: string): Promise<Page> {
  await expect.poll(() => app.windows().some((p) => p.url().startsWith(prefix))).toBe(true)
  return app.windows().find((p) => p.url().startsWith(prefix))!
}

/** Types into the omnibox of `window` and presses Enter. */
export async function visit(window: Page, url: string): Promise<void> {
  const omnibox = window.getByTestId('omnibox')
  await omnibox.click()
  await omnibox.fill(url)
  await omnibox.press('Enter')
}

export const activeTabTitle = (window: Page): Promise<string | null> =>
  window.locator('[data-testid="tab"][aria-selected="true"]').getAttribute('title')
