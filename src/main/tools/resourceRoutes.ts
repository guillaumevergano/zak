import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dialog } from 'electron'
import type { InternalApiRoutes } from '@shared/ipc'
import { resourceFileName, resourceMarkdown } from '@shared/resources'
import type { ResourcesStore } from '../store/resources'
import type { SettingsStore } from '../store/settings'
import type { WindowManager } from '../windows/WindowManager'
import type { Recordings } from './Recordings'
import type { ResourceTool } from './ResourceTool'

type Routes = {
  [R in keyof InternalApiRoutes as R extends `resources/${string}` ? R : never]: (
    body: InternalApiRoutes[R]['body']
  ) => InternalApiRoutes[R]['result'] | Promise<InternalApiRoutes[R]['result']>
}

/** zak://resources (CLAUDE.md §6.8). */
export function resourceRoutes(store: ResourcesStore, tool: ResourceTool, settings: SettingsStore, windows: WindowManager, recordings: Recordings): Routes {
  return {
    'resources/state': () => ({ resources: store.list(), tags: store.tags(), mcp: settings.getMcp().enabled }),
    'resources/get': ({ id }) => {
      const resource = store.get(id)
      if (!resource) return null
      const pictures: Record<number, string> = {}
      for (const { n, mime, data } of store.images(id)) pictures[n] = `data:${mime};base64,${data.toString('base64')}`
      return { resource, pictures }
    },
    'resources/update': ({ id, title, note, tags }) => store.update(id, { title, note, tags }),
    'resources/copy': ({ id, what }) => {
      tool.copy(id, what)
      return null
    },
    'resources/download': async ({ id }) => {
      const resource = store.get(id)
      if (!resource) return null
      const { canceled, filePath } = await dialog.showSaveDialog({
        defaultPath: join(settings.getGeneral().downloadDir, resourceFileName(resource.title)),
        filters: [{ name: 'Markdown', extensions: ['md'] }]
      })
      if (canceled || !filePath) return null
      await writeFile(filePath, resourceMarkdown(resource), 'utf8')
      return filePath
    },
    'resources/refresh': async ({ id }) => {
      await tool.refresh(id)
      return null
    },
    'resources/share': async ({ id }) => {
      // Online links are the Zak account's: zak://account signs in first.
      if (!(await recordings.account())) {
        recordings.openAccount(windows.focusedNormal())
        return { signedIn: false }
      }
      await tool.share(id)
      return { signedIn: true }
    },
    'resources/unshare': async ({ id }) => {
      await tool.unshare(id)
      return null
    },
    'resources/remove': async ({ id }) => {
      await tool.remove(id)
      return null
    }
  }
}
