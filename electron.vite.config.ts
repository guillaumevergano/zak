import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import { build as bundle } from 'rolldown'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const shared = { '@shared': resolve(__dirname, 'src/shared') }

/**
 * `virtual:cookies-content`: the page side of the « Cookies » tool (src/main/tools/cookies/content.ts
 * and DuckDuckGo's autoconsent) as one self-contained script, exported as text. The main process
 * installs it in the pages; it can't be a module of the main process itself.
 */
function cookiesContent(): Plugin {
  const id = 'virtual:cookies-content'
  const entry = resolve(__dirname, 'src/main/tools/cookies/content.ts')
  return {
    name: 'zak:cookies-content',
    resolveId: (source) => (source === id ? `\0${id}` : null),
    async load(resolved) {
      if (resolved !== `\0${id}`) return null
      this.addWatchFile(entry)
      const { output } = await bundle({ input: entry, platform: 'browser', logLevel: 'warn', write: false, output: { format: 'iife', minify: true } })
      return `export default ${JSON.stringify(output[0].code)}`
    }
  }
}

export default defineConfig({
  main: {
    resolve: { alias: shared },
    plugins: [cookiesContent()],
    // Extension libs stay external: they resolve their own preload files from node_modules at runtime.
    build: { externalizeDeps: true }
  },
  preload: {
    resolve: { alias: shared },
    // The chrome UI runs with sandbox: true, so its preload must be a single self-contained bundle.
    build: {
      externalizeDeps: false,
      // Sandboxed preloads cannot require sibling chunks: one self-contained file per entry.
      isolatedEntries: true,
      rollupOptions: {
        input: {
          chrome: resolve(__dirname, 'src/preload/chrome.ts'),
          'extension-sw': resolve(__dirname, 'src/preload/extension-sw.ts')
        }
      }
    }
  },
  renderer: {
    resolve: { alias: shared },
    plugins: [react(), tailwindcss()],
    build: {
      rollupOptions: {
        input: {
          // Chrome UI + overlay.
          index: resolve(__dirname, 'src/renderer/index.html'),
          // Internal pages, served on zak://<page>/ (src/main/internal/InternalProtocol.ts).
          newtab: resolve(__dirname, 'src/renderer/newtab.html'),
          extensions: resolve(__dirname, 'src/renderer/extensions.html'),
          settings: resolve(__dirname, 'src/renderer/settings.html'),
          history: resolve(__dirname, 'src/renderer/history.html'),
          downloads: resolve(__dirname, 'src/renderer/downloads.html'),
          appearance: resolve(__dirname, 'src/renderer/appearance.html'),
          passwords: resolve(__dirname, 'src/renderer/passwords.html'),
          colors: resolve(__dirname, 'src/renderer/colors.html'),
          recordings: resolve(__dirname, 'src/renderer/recordings.html'),
          account: resolve(__dirname, 'src/renderer/account.html'),
          updates: resolve(__dirname, 'src/renderer/updates.html'),
          welcome: resolve(__dirname, 'src/renderer/welcome.html'),
          error: resolve(__dirname, 'src/renderer/error.html')
        }
      }
    }
  }
})
