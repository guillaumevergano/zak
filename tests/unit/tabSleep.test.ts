import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { isLowMemory, isPressureLevel } from '../../src/main/tabs/memoryPressure'
import { VIDEO_CODEC_HOOK } from '../../src/main/media/videoCodecs'

describe('memory pressure', () => {
  it('follows the verdict of macOS', () => {
    expect(isPressureLevel('1\n')).toBe(false)
    expect(isPressureLevel('2\n')).toBe(true)
    expect(isPressureLevel('4\n')).toBe(true)
    expect(isPressureLevel('')).toBe(false)
  })
  it('compares what is left elsewhere, caches included on Linux', () => {
    expect(isLowMemory({ total: 100, free: 9 })).toBe(true)
    expect(isLowMemory({ total: 100, free: 20 })).toBe(false)
    expect(isLowMemory({ total: 100, free: 2, available: 50 })).toBe(false)
  })
})

describe('YouTube video format', () => {
  /** Runs the hook in a fake page whose chip decodes `hardware`; returns the formats it then accepts. */
  async function accepted(hostname: string, hardware: string[]): Promise<string[]> {
    class MediaCapabilities {
      decodingInfo(config: { video: { contentType: string } }) {
        return Promise.resolve({ supported: true, smooth: true, powerEfficient: hardware.some((c) => config.video.contentType.includes(c)) })
      }
    }
    class HTMLMediaElement {
      canPlayType() { return 'probably' }
    }
    const MediaSource = { isTypeSupported: (_type: string) => true }
    runInNewContext(VIDEO_CODEC_HOOK, { location: { hostname }, MediaSource, MediaCapabilities, HTMLMediaElement, navigator: { mediaCapabilities: new MediaCapabilities() }, Promise })
    await new Promise((resolve) => setTimeout(resolve, 0))
    return ['av01', 'vp09'].filter((c) => MediaSource.isTypeSupported(`video/mp4; codecs="${c}.0"`))
  }
  it('drops AV1 only where the chip decodes VP9 but not AV1', async () => {
    expect(await accepted('www.youtube.com', ['vp09'])).toEqual(['vp09'])
    expect(await accepted('www.youtube.com', ['vp09', 'av01'])).toEqual(['av01', 'vp09'])
    expect(await accepted('www.youtube.com', [])).toEqual(['av01', 'vp09'])
    expect(await accepted('notyoutube.com', ['vp09'])).toEqual(['av01', 'vp09'])
  })
})
