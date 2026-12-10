import { execFile } from 'node:child_process'

/**
 * macOS → Trackpad → More Gestures → « Swipe between pages »: two fingers (the default, also when
 * the setting was never touched) or two-or-three fingers keep `AppleEnableSwipeNavigateWithScrolls`
 * on; three fingers or off turn it off. Elsewhere: no two-finger swipe (swipeScript.ts).
 */
export function twoFingerSwipeEnabled(): Promise<boolean> {
  if (process.platform !== 'darwin') return Promise.resolve(false)
  return new Promise((resolve) => {
    execFile('defaults', ['read', '-g', 'AppleEnableSwipeNavigateWithScrolls'], { timeout: 2000 }, (err, stdout) => {
      // Never set: macOS's default, on.
      resolve(err ? true : stdout.trim() !== '0')
    })
  })
}
