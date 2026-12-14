import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

// Run with node scripts/bench.mjs. Vite loads the production TypeScript stores without listening on a port.
const loader = await createServer({
  root: fileURLToPath(new URL('../', import.meta.url)),
  configFile: false,
  optimizeDeps: { noDiscovery: true, include: [] },
  server: { middlewareMode: true, watch: null, ws: false }
})

const HISTORY_ORIGINS = 500
const PAGES_PER_ORIGIN = 20
const BOOKMARKS = 500
const SAMPLES = 7

const pageUrl = (origin, page) => `https://site-${origin}.test/${page}`
const visits = Array.from({ length: HISTORY_ORIGINS * PAGES_PER_ORIGIN }, (_, i) => ({
  url: pageUrl(Math.floor(i / PAGES_PER_ORIGIN), i % PAGES_PER_ORIGIN),
  title: `Page ${i}`,
  visitedAt: i + 1,
  visitCount: 1
}))
const links = Array.from({ length: BOOKMARKS }, (_, i) => ({
  url: `https://bookmarks.test/${i}`, title: `Bookmark ${i}`, icon: null
}))
const bookmarks = {
  root: links.slice(0, 300),
  folders: Array.from({ length: 10 }, (_, i) => ({ name: `Folder ${i + 1}`, links: links.slice(300 + i * 20, 320 + i * 20) }))
}

function time(fn) {
  const start = performance.now()
  fn()
  return performance.now() - start
}

try {
  const { openMemoryDatabase } = await loader.ssrLoadModule('/src/main/store/db.ts')
  const { HistoryStore } = await loader.ssrLoadModule('/src/main/store/history.ts')
  const { FavoritesStore } = await loader.ssrLoadModule('/src/main/store/favorites.ts')
  const results = new Map([
    ['History recordVisit (100 calls, 10,000 rows)', []],
    ['History setFavicon (50 calls, 10,000 rows)', []],
    ['Favorites bulk import (500 bookmarks)', []],
    ['Favorites favorite(id) (1,000 lookups)', []]
  ])
  for (let sample = 0; sample <= SAMPLES; sample++) {
    const db = openMemoryDatabase()
    try {
      const history = new HistoryStore(db)
      const favorites = new FavoritesStore(db)
      history.importVisits(visits)
      const seedIcon = db.prepare('UPDATE history SET favicon = ? WHERE url = ?')
      db.transaction(() => {
        for (let i = 0; i < 100; i++) seedIcon.run(pageUrl(i, 'favicon.ico'), pageUrl(i, 0))
      })()

      const recordVisit = time(() => {
        for (let i = 0; i < 100; i++) history.recordVisit(pageUrl(i, 1), 'Revisited', 10_001 + i)
      })
      const setFavicon = time(() => {
        for (let i = 100; i < 150; i++) history.setFavicon(pageUrl(i, 0), pageUrl(i, 'favicon.ico'))
      })
      const bulkImport = time(() => {
        const result = favorites.importBookmarks(bookmarks)
        if (result.favorites !== BOOKMARKS || result.folders !== bookmarks.folders.length) throw new Error('Incomplete benchmark import')
      })
      const ids = favorites.favoritesForSuggest().map(({ id }) => id)
      const lookups = time(() => {
        for (let i = 0; i < 1_000; i++) {
          if (!favorites.favorite(ids[i % ids.length])) throw new Error('Missing benchmark favorite')
        }
      })
      if (sample > 0) {
        const timings = [recordVisit, setFavicon, bulkImport, lookups]
        Array.from(results.values()).forEach((times, index) => times.push(timings[index]))
      }
    } finally {
      db.close()
    }
  }
  console.log(`In-memory SQLite · Node ${process.version} · ${process.platform}/${process.arch} · median of ${SAMPLES} runs after one warm-up`)
  for (const [label, times] of results) {
    times.sort((a, b) => a - b)
    console.log(`${label}: ${times[Math.floor(times.length / 2)].toFixed(3)} ms`)
  }
} finally {
  await loader.close()
}
