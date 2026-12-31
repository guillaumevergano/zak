import { execFile } from 'node:child_process'

/** Idle minutes that are enough to put a tab to sleep while the computer is short of memory. */
export const TIGHT_SLEEP_MINUTES = 10

/** macOS's own verdict: 1 = normal, 2 = warning, 4 = critical. */
export const isPressureLevel = (sysctl: string): boolean => Number(sysctl.trim()) >= 2

/** Elsewhere: less than a tenth of the memory left (`available` on Linux: `free` leaves out the caches there). */
export const isLowMemory = ({ total, free, available }: { total: number; free: number; available?: number }): boolean =>
  (available ?? free) < total / 10

/** Whether the computer is short of memory (it compresses or swaps, and everything stutters). */
export async function memoryIsTight(): Promise<boolean> {
  // « free » means nothing on a Mac, which fills its memory with caches on purpose.
  if (process.platform !== 'darwin') return isLowMemory(process.getSystemMemoryInfo())
  return new Promise((resolve) =>
    execFile('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_vm_pressure_level'], { timeout: 2000 }, (err, stdout) => resolve(!err && isPressureLevel(stdout)))
  )
}
