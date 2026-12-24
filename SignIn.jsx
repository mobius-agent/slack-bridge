import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { ExternalLink } from '@openai/apps-sdk-ui/components/Icon'

// Add to Slack: an app made with Create new app on a Möbius that can finish a
// sign-in at its own HTTPS address needs no pasted bot token. Creating it asks
// the vault to keep the app's client id and secret from Slack's answer as a
// key of this app's own (the window never holds the secret), the owner
// approves that key once, and Add to Slack signs it in, which also installs
// the app in the workspace. The vault then renews the bot's token by itself.
//
// The vault's name for that key is recorded in SIGNIN_FILE, which the bridge
// job reads to pick its bot key (bridge.py resolve_bot_key). Everything here
// is gated on GET /api/keys/oauth2/redirect: an older Möbius keeps the
// pasted-token setup.
//
// A Möbius without an HTTPS address (the redirect answers null) can't take
// Slack's return itself, so the app is made to return to LOCAL_RETURN
// instead: the browser lands on a page that can't load, with the code in its
// address bar, and the owner pastes that address here. The code never leaves
// the owner's machine except to the vault, which exchanges it; the window
// checks the state it made itself (readSlackReturn) and never stores the code.

// { key, appId, at, keep, paste?, previous?: { key, appId, keep, paste? } }: previous is
// the sign-in the bridge answered with when this app was made to replace it.
// The job uses whichever of the two belongs to slack-app-token's Slack app.
export const SIGNIN_FILE = 'bot-key.json'
// Slack takes https://localhost as a return address, and nothing answers there.
export const LOCAL_RETURN = 'https://localhost/slack-bridge-signed-in'
const PENDING_FILE = 'signin-pending.json' // { key, state, at }: a pasted sign-in under way
export const PASTE_FOR_MS = 15 * 60 * 1000
// Where the bot key may be sent: the same sites slack-bot-token asks for.
export const BOT_SITES = [
  { host: 'slack.com', methods: ['POST'], paths: ['/api/*'] },
  { host: 'files.slack.com', methods: ['GET'], paths: ['/files-pri/*'] },
]
// Sent with apps.manifest.create: the vault keeps these from Slack's answer
// in the app's own key `name`. Keeping again under a name gives that key new
// credentials and signs it out, so each new app takes the slot the bridge
// isn't answering with (nextSignin), and replacing never touches the live key.
export const SIGNIN_SLOTS = ['slack-bot-signin', 'slack-bot-signin-2']
export const keepHeader = (name) => JSON.stringify({
  name,
  parts: [
    { name: 'client_id', field: 'credentials.client_id', label: 'Client ID', secret: false },
    { name: 'client_secret', field: 'credentials.client_secret', label: 'Client secret', secret: true },
  ],
})

// For a new app: the slot to keep its client in, and the sign-in to record as
// previous, which is the one in SIGNIN_FILE the bridge answers with
// (liveKey, from its status). A pasted bot token or no bridge: none.
export function nextSignin(record, liveKey) {
  const entries = [record, record?.previous].filter((e) => typeof e?.key === 'string' && e.key)
  const slot = (e) => (SIGNIN_SLOTS.includes(e.keep) ? e.keep : SIGNIN_SLOTS[0])
  const live = liveKey ? entries.find((e) => e.key === liveKey) : null
  return {
    keep: SIGNIN_SLOTS.find((s) => !live || s !== slot(live)),
    previous: live ? { key: live.key, appId: live.appId || '', keep: slot(live), ...(live.paste ? { paste: true } : {}) } : null,
  }
}
const INJECT = {
  type: 'oauth2_refresh', client_id: 'client_id', client_secret: 'client_secret', refresh_token: 'refresh_token',
  token_endpoint: 'https://slack.com/api/oauth.v2.access', client_auth: 'post',
}
const AUTHORIZE = 'https://slack.com/oauth/v2/authorize'
const WAIT_MS = 4000 // re-check this often while a sign-in tab is open
const IDLE_MS = 60000 // and this often otherwise, while it isn't signed in
const WAIT_FOR_MS = 15 * 60 * 1000

const call = (token, path, options = {}) => fetch(path, {
  ...options,
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
})

// The address Slack sends the browser back to: this Möbius's own, LOCAL_RETURN
// when it has no HTTPS address (the owner pastes the address back), or null
// when it can't take Add to Slack at all (too old, or any error).
export async function signinRedirect(token) {
  try {
    const res = await call(token, '/api/keys/oauth2/redirect')
    if (!res.ok) return null
    const body = await res.json()
    if (body?.redirect_uri === null) return LOCAL_RETURN
    return typeof body?.redirect_uri === 'string' && body.redirect_uri.startsWith('https://') ? body.redirect_uri : null
  } catch {
    return null
  }
}

// What the owner pasted after pressing Allow: the whole address or just its
// query. { code } when it is Slack's answer to the sign-in in `pending`
// ({ state, at }) and still fresh, otherwise { problem }: empty | address
// (not LOCAL_RETURN, or no answer in it) | expired | other (an earlier
// sign-in's) | cancelled | refused (with Slack's error as detail).
export function readSlackReturn(pasted, pending, now = Date.now()) {
  const text = String(pasted || '').trim()
  if (!text) return { problem: 'empty' }
  let query
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /^localhost[/:?]/i.test(text)) {
    let url
    try { url = new URL(/^localhost/i.test(text) ? 'https://' + text : text) } catch { return { problem: 'address' } }
    if (`${url.origin}${url.pathname}` !== LOCAL_RETURN) return { problem: 'address' }
    query = url.searchParams
  } else {
    query = new URLSearchParams(text.replace(/^\?/, ''))
  }
  const state = query.get('state')
  const code = query.get('code')
  const error = query.get('error')
  if (!state || (!code && !error)) return { problem: 'address' }
  const age = now - Number(pending?.at)
  if (!pending?.state || !(age >= -60000 && age < PASTE_FOR_MS)) return { problem: 'expired' }
  if (state !== pending.state) return { problem: 'other' }
  if (error) return error === 'access_denied' ? { problem: 'cancelled' } : { problem: 'refused', detail: error }
  return { code }
}

const PASTE_WORDS = {
  empty: 'Paste the address from the Slack tab first.',
  address: 'That isn’t the address Slack sent you to. Copy the whole address of the page that couldn’t load, starting with https://localhost/slack-bridge-signed-in',
  expired: 'That sign-in has expired. Press Add to Slack again.',
  other: 'That address is from an earlier try. Use the tab from your latest Add to Slack, or press it again.',
  cancelled: 'The sign-in was cancelled in Slack. Press Add to Slack to try again.',
}

function randomState() {
  const bytes = new Uint8Array(16)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

// The vault's or Slack's reason, from a refused exchange.
async function refusal(res) {
  const body = await res.json().catch(() => null)
  const detail = body?.detail
  const text = typeof detail === 'string' ? detail : typeof detail?.message === 'string' ? detail.message : ''
  return text.trim().replace(/\.+$/, '') || `error ${res.status}`
}

// granted | pending | denied | paused | error, as the other key requests, or
// gone: the key was deleted, so this app can't be finished.
export async function askForSignin(token, key) {
  try {
    const res = await call(token, '/api/keys/requests', {
      method: 'POST',
      body: JSON.stringify({
        key, inject: INJECT, sites: BOT_SITES,
        reason: 'Signs Möbius for Slack in to your Slack workspace with Add to Slack, so it can read and answer messages sent to the bot and download the files people send it.',
      }),
    })
    // This ask never changes and names no parts, so the vault refuses it as
    // malformed (400) only when the key no longer exists: deleted in
    // Settings › Keys, which takes the Slack app's client with it.
    if (res.status === 400) return 'gone'
    if (!res.ok) return 'error'
    const body = await res.json()
    if (body.status === 'granted' && body.sites_not_allowed?.length) {
      return body.sites_request === 'denied' ? 'denied' : 'pending'
    }
    return body.status || 'error'
  } catch {
    return 'error'
  }
}

// { signed_in, client_id } or null when the vault can't say.
export async function signinStatus(token, key) {
  try {
    const res = await call(token, `/api/keys/${encodeURIComponent(key)}/oauth2`)
    return res.ok ? await res.json() : null
  } catch {
    return null
  }
}

// The recorded sign-in key, whether it's allowed and signed in, re-checked
// when the window comes back and while a sign-in tab is open.
export function useBotSignin(token) {
  const [record, setRecord] = useState(null) // { key, appId } | null
  const [loaded, setLoaded] = useState(false)
  const [signedIn, setSignedIn] = useState(null) // true | false | null (unknown)
  const [clientId, setClientId] = useState('')
  const [waitingUntil, setWaitingUntil] = useState(0)
  const [pending, setPending] = useState(null) // { key, state, at } of a pasted sign-in
  const [doneAt, setDoneAt] = useState(0) // when a sign-in last finished here
  const key = record?.key || ''
  const appId = record?.appId || ''

  useEffect(() => {
    const take = (value) => { setRecord(value?.key ? value : null); setLoaded(true) }
    window.mobius.storage.get(SIGNIN_FILE).then(take).catch(() => setLoaded(true))
    return window.mobius.storage.subscribe?.(SIGNIN_FILE, take)
  }, [])

  useEffect(() => {
    const take = (value) => setPending(value?.state ? value : null)
    window.mobius.storage.get(PENDING_FILE).then(take).catch(() => {})
    return window.mobius.storage.subscribe?.(PENDING_FILE, take)
  }, [])
  const keep = useCallback(async (value) => {
    setPending(value)
    await window.mobius.storage.set(PENDING_FILE, value)
  }, [])

  // A new app can reuse an earlier one's key: what was known belongs to that
  // app, so forget it and ask again (before the effect below does).
  useEffect(() => { setSignedIn(null); setClientId('') }, [key, appId])

  const refresh = useCallback(async () => {
    if (!key) { setSignedIn(null); return null }
    const status = await signinStatus(token, key)
    if (status) {
      setSignedIn(status.signed_in === true)
      setClientId(status.client_id || '')
      if (status.signed_in) setWaitingUntil(0)
    }
    return status
  }, [token, key, appId]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!key) return undefined
    refresh()
    const again = () => { if (window.mobius.visible !== false) refresh() }
    const off = window.mobius.onVisibilityChange?.((visible) => { if (visible) refresh() })
    // Möbius's done page tells the tab that opened it; only a hint to check now.
    const told = (event) => {
      if (event.data?.type !== 'mobius-key-sign-in') return
      if (event.data.ok) setDoneAt(Date.now())
      refresh()
    }
    window.addEventListener('message', told)
    window.addEventListener('focus', again)
    const waiting = waitingUntil > Date.now()
    const timer = signedIn === true && !waiting ? null : setInterval(() => {
      if (waiting && Date.now() > waitingUntil) setWaitingUntil(0)
      again()
    }, waiting ? WAIT_MS : IDLE_MS)
    return () => {
      off?.(); window.removeEventListener('message', told); window.removeEventListener('focus', again)
      if (timer) clearInterval(timer)
    }
  }, [key, refresh, signedIn, waitingUntil])

  return {
    key, appId, loaded, signedIn, clientId, refresh, doneAt,
    done: () => setDoneAt(Date.now()),
    waiting: waitingUntil > Date.now(),
    wait: () => setWaitingUntil(Date.now() + WAIT_FOR_MS),
    // Made to return to LOCAL_RETURN: the owner pastes the address back.
    paste: record?.paste === true,
    pending: key && pending?.key === key ? pending : null,
    keepPending: keep,
  }
}

// The Add to Slack button. Opens Slack's consent page in a new tab; Möbius
// finishes the sign-in there and the window notices on its own. An app made
// to return to LOCAL_RETURN instead shows a field for the address Slack's
// tab ends on, once a sign-in has started.
export function AddToSlack({ token, signin, scopes, small = false, quiet = false }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [pasted, setPasted] = useState('') // holds the code until Finish; never stored
  const [finishing, setFinishing] = useState(false)
  const [bad, setBad] = useState(false)
  const busyRef = useRef(false)
  const hintId = useId()

  // The address-pasting sign-in: the window makes the state and keeps it.
  async function beginPaste(tab) {
    const status = signin.clientId ? { client_id: signin.clientId } : await signinStatus(token, signin.key)
    if (!status?.client_id) {
      try { tab?.close() } catch { /* already gone */ }
      setMessage('Möbius for Slack isn’t allowed to sign in yet. Allow it when Möbius asks, then press Add to Slack again.')
      return
    }
    const state = randomState()
    await signin.keepPending({ key: signin.key, state, at: Date.now() })
    setPasted(''); setBad(false)
    const url = `${AUTHORIZE}?${new URLSearchParams({
      client_id: status.client_id, scope: scopes.join(','), redirect_uri: LOCAL_RETURN, state,
    })}`
    if (tab) tab.location.href = url
    else if (!window.open(url, '_blank')) {
      setMessage('Your browser blocked the Slack tab. Allow pop-ups for Möbius, then press Add to Slack again.')
    }
  }

  async function finish() {
    if (finishing) return
    const read = readSlackReturn(pasted, signin.pending)
    if (!read.code) {
      setBad(true)
      setMessage(read.problem === 'refused'
        ? `Slack didn’t sign you in (${read.detail}). Press Add to Slack to try again.`
        : PASTE_WORDS[read.problem])
      if (read.problem === 'cancelled' || read.problem === 'refused') {
        setPasted(''); signin.keepPending(null).catch(() => {})
      }
      return
    }
    setFinishing(true); setMessage(''); setBad(false)
    try {
      let res
      try {
        res = await call(token, `/api/keys/${encodeURIComponent(signin.key)}/oauth2/exchange`, {
          method: 'POST', body: JSON.stringify({ code: read.code, redirect_uri: LOCAL_RETURN }),
        })
      } catch {
        setBad(true); setMessage('Möbius couldn’t reach your key vault. Press Finish again in a moment.')
        return
      }
      // Slack takes a code once: whatever the vault answered, this try is over.
      setPasted('')
      signin.keepPending(null).catch(() => {})
      const body = res.ok ? await res.json().catch(() => null) : null
      if (body?.signed_in) {
        signin.done()
        setMessage('Signed in. The bridge connects within a few minutes.')
      } else {
        setBad(true)
        setMessage(`The sign-in didn’t finish: ${res.ok ? 'no sign-in came back' : await refusal(res)}. Press Add to Slack to try again.`)
      }
      signin.refresh()
    } finally {
      setFinishing(false)
    }
  }

  async function begin() {
    if (busyRef.current || !signin.key) return
    busyRef.current = true; setBusy(true); setMessage(''); setBad(false)
    // Open the tab inside the click, so the browser doesn't block it.
    let tab = null
    try { tab = window.open('about:blank', '_blank') } catch { tab = null }
    try {
      if (signin.paste) { await beginPaste(tab); return }
      const started = await call(token, `/api/keys/${encodeURIComponent(signin.key)}/oauth2/start`, {
        method: 'POST', body: '{}',
      })
      const start = started.ok ? await started.json() : null
      const status = start && (signin.clientId ? { client_id: signin.clientId } : await signinStatus(token, signin.key))
      if (!start?.state || !start?.redirect_uri || !status?.client_id) {
        try { tab?.close() } catch { /* already gone */ }
        setMessage(started.status === 403 || started.status === 404
          ? 'Möbius for Slack isn’t allowed to sign in yet. Allow it when Möbius asks, then press Add to Slack again.'
          : 'Möbius couldn’t start the sign-in. Try again in a moment.')
        return
      }
      const url = `${AUTHORIZE}?${new URLSearchParams({
        client_id: status.client_id, scope: scopes.join(','), redirect_uri: start.redirect_uri, state: start.state,
      })}`
      if (tab) tab.location.href = url
      else if (!window.open(url, '_blank')) {
        setMessage('Your browser blocked the Slack tab. Allow pop-ups for Möbius, then press Add to Slack again.')
        return
      }
      signin.wait()
      setMessage('Finish in the Slack tab: pick the workspace and press Allow. This updates by itself when you’re back.')
    } catch {
      try { tab?.close() } catch { /* already gone */ }
      setMessage('Möbius couldn’t start the sign-in. Try again in a moment.')
    } finally {
      busyRef.current = false; setBusy(false)
    }
  }

  const pasting = signin.paste && !!signin.pending
  return (
    <>
      <button type="button" className={`sb-btn${small ? ' small' : ''}${quiet || pasting ? ' quiet' : ''}`} onClick={begin} disabled={busy}>
        {busy ? 'Opening Slack…' : 'Add to Slack'}<ExternalLink width={14} height={14} aria-hidden="true" />
      </button>
      {pasting && (
        <div className="sbs-paste">
          <p className="sbc-hint" id={hintId}>
            After you press <b>Allow</b>, your browser shows a page that can’t load. Copy the whole address from
            the address bar and paste it here.
          </p>
          <div className="sbs-paste-row">
            <input className="sbc-input" type="url" inputMode="url" autoComplete="off" autoCapitalize="off"
              autoCorrect="off" spellCheck={false} enterKeyHint="done" value={pasted}
              onChange={(e) => { setPasted(e.target.value); if (bad) { setBad(false); setMessage('') } }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); finish() } }}
              placeholder="https://localhost/slack-bridge-signed-in?code=…" aria-label="Address from the Slack tab"
              aria-describedby={hintId} aria-invalid={bad} />
            <button type="button" className="sb-btn small" onClick={finish} disabled={finishing}>
              {finishing ? 'Finishing…' : 'Finish'}
            </button>
          </div>
        </div>
      )}
      {message && <p className={`sbc-hint sbs-msg${bad ? ' bad' : ''}`} role={bad ? 'alert' : 'status'}>{message}</p>}
    </>
  )
}
