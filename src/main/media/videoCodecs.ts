/**
 * YouTube serves AV1 to any Chromium, even where the graphics chip can't decode it (Apple M1 and
 * M2, older PCs): the processor does the work. There, this script, installed in the page's own
 * world before YouTube's, answers that AV1 isn't supported, and YouTube serves VP9, which those
 * chips decode. Nothing changes where AV1 is decoded by the chip, or where VP9 isn't either.
 * The check is asynchronous but answers long before YouTube's player has loaded; if it did
 * not, that page would simply keep AV1.
 */
export const VIDEO_CODEC_HOOK = `(() => {
  if (!/(^|\\.)youtube(-nocookie)?\\.com$/.test(location.hostname)) return
  if (typeof MediaSource === 'undefined' || !navigator.mediaCapabilities) return
  const AV1 = /\\bav01\\b/i
  const capabilities = navigator.mediaCapabilities
  const decodingInfo = capabilities.decodingInfo
  const inHardware = (codec) => decodingInfo.call(capabilities, {
    type: 'media-source',
    video: { contentType: 'video/mp4; codecs="' + codec + '"', width: 1920, height: 1080, bitrate: 4e6, framerate: 30 }
  }).then((info) => info.supported && info.powerEfficient)
  Promise.all([inHardware('av01.0.08M.08'), inHardware('vp09.00.40.08')]).then(([av1, vp9]) => {
    if (av1 || !vp9) return
    const isTypeSupported = MediaSource.isTypeSupported
    MediaSource.isTypeSupported = function (type) {
      return !AV1.test(type) && isTypeSupported.call(MediaSource, type)
    }
    const canPlayType = HTMLMediaElement.prototype.canPlayType
    HTMLMediaElement.prototype.canPlayType = function (type) {
      return AV1.test(type) ? '' : canPlayType.call(this, type)
    }
    MediaCapabilities.prototype.decodingInfo = function (config) {
      if (!AV1.test(config && config.video && config.video.contentType)) return decodingInfo.call(this, config)
      return Promise.resolve({ supported: false, smooth: false, powerEfficient: false, keySystemAccess: null })
    }
  }).catch(() => {})
})()`
