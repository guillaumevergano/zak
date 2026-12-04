import { useState } from 'react'
import type { ImportProfiles, ImportSource } from '@shared/types'

/**
 * Choosing what to import from another browser, shared by zak://welcome and zak://settings. The
 * browser's data is read only when the user clicks « Importer » (macOS blocks an app that reads
 * other apps' data on its own): the first click lists its profiles, imports at once when there is
 * one, asks which one when there are several, says so when macOS refused or there is nothing.
 */
export function useBrowserImport(
  sources: ImportSource[],
  readProfiles: (browser: string) => Promise<ImportProfiles>
): {
  browser: string
  setBrowser: (id: string) => void
  profiles: ImportProfiles['profiles'] | null
  profile: string
  setProfile: (path: string) => void
  blocked: boolean
  empty: boolean
  /** The profile folder to import, or null when the user still has to choose (or there is nothing). */
  resolve: () => Promise<string | null>
} {
  const [chosen, setChosen] = useState('')
  const [profiles, setProfiles] = useState<ImportProfiles['profiles'] | null>(null)
  const [profile, setProfile] = useState('')
  const [blocked, setBlocked] = useState(false)
  const [empty, setEmpty] = useState(false)
  const browser = chosen || sources[0]?.id || ''

  const setBrowser = (id: string): void => {
    setChosen(id)
    setProfiles(null)
    setProfile('')
    setBlocked(false)
    setEmpty(false)
  }

  const resolve = async (): Promise<string | null> => {
    if (profiles && profile) return profile
    const found = await readProfiles(browser)
    setBlocked(found.blocked)
    setEmpty(!found.blocked && found.profiles.length === 0)
    if (found.blocked || found.profiles.length === 0) return null
    setProfiles(found.profiles)
    setProfile(found.profiles[0]!.path)
    return found.profiles.length === 1 ? found.profiles[0]!.path : null
  }

  return { browser, setBrowser, profiles, profile, setProfile, blocked, empty, resolve }
}
