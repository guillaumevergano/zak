/** Starts the console messages of the script below (its nonce follows, see Passkeys.ts). */
export const PASSKEY_PREFIX = '__zak_passkey:'

/** What the page's script tells: a request refused at once, one waiting for a security key, one over. */
export type PasskeyTold = { state: 'refused' | 'waiting' | 'done'; id: number }

/**
 * Passkey requests (WebAuthn) on macOS and Linux. Electron has no interface for them there: a
 * request for Touch ID, iCloud Keychain or a phone never settles, and the page's button spins for
 * ever. Installed before the page runs, in its own world (like the window.chrome shim):
 * - a request only this computer or a phone could answer is refused at once, as when Chrome's
 *   sheet is closed (`NotAllowedError`): the site offers another way;
 * - one a USB security key could answer goes on, and can be cancelled by Zak (an event named
 *   after the nonce).
 * Passkeys offered in a field's autofill (`mediation: 'conditional'`) wait silently by design:
 * left alone, like everything that isn't a passkey.
 */
export const passkeyScript = (nonce: string): string => `(() => {
  if (typeof CredentialsContainer === 'undefined' || typeof PublicKeyCredential === 'undefined') return
  const debug = console.debug.bind(console)
  const tell = (state, id) => debug(${JSON.stringify(PASSKEY_PREFIX + nonce + ':')} + JSON.stringify({ state, id }))
  const refusal = () => new DOMException('The operation either timed out or was not allowed. See: https://www.w3.org/TR/webauthn-2/#sctn-privacy-considerations-client.', 'NotAllowedError')
  const waiting = new Map()
  let last = 0
  document.addEventListener(${JSON.stringify(`zak-passkey-${nonce}`)}, () => { for (const cancel of [...waiting.values()]) cancel() })

  // No security key can answer: every passkey the site accepts lives in a device or a phone.
  const withoutKey = (name, publicKey) => {
    if (name === 'create') return publicKey.authenticatorSelection?.authenticatorAttachment === 'platform'
    const allowed = [...(publicKey.allowCredentials ?? [])]
    return allowed.length > 0 && allowed.every(({ transports }) => {
      const list = [...(transports ?? [])]
      return list.length > 0 && list.every((t) => t === 'internal' || t === 'hybrid' || t === 'cable')
    })
  }

  const fakes = new WeakSet()
  const toString = Function.prototype.toString
  Function.prototype.toString = new Proxy(toString, {
    apply(target, self, args) {
      return fakes.has(self) ? 'function ' + self.name + '() { [native code] }' : Reflect.apply(target, self, args)
    }
  })
  fakes.add(Function.prototype.toString)

  for (const name of ['get', 'create']) {
    const original = CredentialsContainer.prototype[name]
    const wrapped = { [name](options) {
      let refuse = false
      const signal = options?.signal
      try {
        if (!options?.publicKey || options.mediation === 'conditional' || signal?.aborted) return original.apply(this, arguments)
        refuse = withoutKey(name, options.publicKey)
      } catch {
        return original.apply(this, arguments) // malformed: the browser's own error
      }
      const id = ++last
      if (refuse) {
        tell('refused', id)
        return Promise.reject(refusal())
      }
      return new Promise((resolve, reject) => {
        const own = new AbortController()
        const forward = () => own.abort(signal.reason)
        const over = (settle) => (value) => {
          if (!waiting.delete(id)) return
          signal?.removeEventListener('abort', forward)
          tell('done', id)
          settle(value)
        }
        const fail = over(reject)
        signal?.addEventListener('abort', forward)
        waiting.set(id, () => { fail(refusal()); own.abort() })
        tell('waiting', id)
        original.call(this, { ...options, signal: own.signal }).then(over(resolve), fail)
      })
    } }[name]
    fakes.add(wrapped)
    Object.defineProperty(CredentialsContainer.prototype, name, { ...Object.getOwnPropertyDescriptor(CredentialsContainer.prototype, name), value: wrapped })
  }
})()`
