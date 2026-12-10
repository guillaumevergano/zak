import { t } from '@shared/i18n'
import type { InternalApiRoutes } from '@shared/ipc'
import type { WindowManager } from '../windows/WindowManager'
import type { Recordings } from './Recordings'
import type { RecordTool } from './RecordTool'

type Routes = {
  [R in keyof InternalApiRoutes as R extends `recordings/${string}` | `account/${string}` ? R : never]: (
    body: InternalApiRoutes[R]['body']
  ) => InternalApiRoutes[R]['result'] | Promise<InternalApiRoutes[R]['result']>
}

/** zak://recordings (CLAUDE.md §6.8): the screen recordings; zak://account: signing in to record. */
export function recordingRoutes(recordings: Recordings, windows: WindowManager, recorder: RecordTool): Routes {
  return {
    'recordings/state': () => recordings.page(),
    'recordings/share': ({ id }) => {
      void recordings.share(id)
      return null
    },
    'recordings/copyLink': ({ id }) => {
      recordings.copyLink(id)
      return null
    },
    'recordings/openLink': ({ id }) => {
      recordings.openLink(id, windows.focusedNormal())
      return null
    },
    'recordings/unshare': async ({ id }) => {
      await recordings.unshare(id)
      return null
    },
    'recordings/reveal': ({ id }) => {
      recordings.reveal(id)
      return null
    },
    'recordings/play': async ({ id }) => {
      await recordings.play(id)
      return null
    },
    'recordings/remove': async ({ id }) => {
      await recordings.remove(id)
      return null
    },
    'recordings/sendCode': async ({ email }) => {
      await recordings.sendCode(email)
      return null
    },
    'recordings/signIn': async ({ email, code }) => {
      await recordings.signIn(email, code)
      return null
    },
    'recordings/signOut': async () => {
      await recordings.signOut()
      return null
    },
    'recordings/record': () => {
      recorder.start(windows.focusedNormal())
      return null
    },
    'account/state': () => recordings.account(),
    'account/sendCode': async ({ email }) => {
      await recordings.sendCode(email)
      return null
    },
    'account/signIn': async ({ email, code }) => {
      if (!(await recordings.signIn(email, code))) throw new Error(t('Le partage n’a pas marché. Réessaie dans un moment.'))
      return null
    },
    'account/record': () => {
      recorder.start(windows.focusedNormal())
      return null
    }
  }
}
