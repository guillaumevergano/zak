import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import type { WidevineStatus } from '@shared/types'

/** What castLabs' Electron fork exposes for Widevine CDM components. */
export interface WidevineComponents {
  whenReady(): Promise<unknown>
  status(): unknown
}

/** Has this profile downloaded the CDM already (`WidevineCdm/<version>` in its folder)? */
export function widevineInstalled(userData: string): boolean {
  try {
    return readdirSync(join(userData, 'WidevineCdm')).some((name) => /^\d/.test(name))
  } catch {
    return false
  }
}

/**
 * Widevine CDM loading, started in the background so the browser window opens immediately
 * once the CDM is there; its first download is waited for (index.ts, CLAUDE.md §6.6). The status starts as `loading`; it settles to `ready` or `error` once
 * `components.whenReady()` finishes, and listeners are notified on that change.
 */
export class WidevineLoader {
  private status: WidevineStatus = { state: 'loading', ready: false, detail: 'pending' }
  private readonly listeners = new Set<(status: WidevineStatus) => void>()
  private started: Promise<WidevineStatus> | null = null

  constructor(
    private readonly components: WidevineComponents,
    private readonly slowLogMs = 20_000
  ) {}

  getStatus(): WidevineStatus {
    return this.status
  }

  onChange(listener: (status: WidevineStatus) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  start(): Promise<WidevineStatus> {
    if (!this.started) this.started = this.run()
    return this.started
  }

  private async run(): Promise<WidevineStatus> {
    const slowTimer = setTimeout(() => {
      if (this.status.state === 'loading') console.log('[widevine] still loading', this.status)
    }, this.slowLogMs)
    slowTimer.unref?.()
    try {
      await this.components.whenReady()
      this.settle({ state: 'ready', ready: true, detail: JSON.stringify(this.components.status()) })
    } catch (err) {
      this.settle({ state: 'error', ready: false, detail: String(err) })
    } finally {
      clearTimeout(slowTimer)
    }
    return this.status
  }

  private settle(status: WidevineStatus): void {
    this.status = status
    console.log('[widevine]', this.status)
    for (const listener of this.listeners) listener(this.status)
  }
}
