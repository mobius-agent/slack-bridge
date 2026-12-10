import React, { useCallback, useEffect, useRef, useState } from 'react'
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
// is gated on GET /api/keys/oauth2/redirect: an older Möbius, or one without
// an HTTPS address, keeps the pasted-token setup.

export const SIGNIN_FILE = 'bot-key.json' // { key, appId, at }
// Where the bot key may be sent: the same sites slack-bot-token asks for.
export const BOT_SITES = [
  { host: 'slack.com', methods: ['POST'], paths: ['/api/*'] },
  { host: 'files.slack.com', methods: ['GET'], paths: ['/files-pri/*'] },
]
// Sent with apps.manifest.create: the vault keeps these from Slack's answer.
export const KEEP_HEADER = JSON.stringify({
  name: 'slack-bot-signin',
  parts: [
    { name: 'client_id', field: 'credentials.client_id', label: 'Client ID', secret: false },
    { name: 'client_secret', field: 'credentials.client_secret', label: 'Client secret', secret: true },
  ],
})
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

// The address Slack sends the browser back to, or null when this Möbius
// can't take Add to Slack (too old, or no HTTPS address).
export async function signinRedirect(token) {
  try {
    const res = await call(token, '/api/keys/oauth2/redirect')
    if (!res.ok) return null
    const body = await res.json()
    return typeof body?.redirect_uri === 'string' && body.redirect_uri.startsWith('https://') ? body.redirect_uri : null
  } catch {
    return null
  }
}

// granted | pending | denied | paused | error, as the other key requests.
export async function askForSignin(token, key) {
  try {
    const res = await call(token, '/api/keys/requests', {
      method: 'POST',
      body: JSON.stringify({
        key, inject: INJECT, sites: BOT_SITES,
        reason: 'Signs Slack Bridge in to your Slack workspace with Add to Slack, so it can read and answer messages sent to the bot and download the files people send it.',
      }),
    })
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
  const key = record?.key || ''

  useEffect(() => {
    const take = (value) => { setRecord(value?.key ? value : null); setLoaded(true) }
    window.mobius.storage.get(SIGNIN_FILE).then(take).catch(() => setLoaded(true))
    return window.mobius.storage.subscribe?.(SIGNIN_FILE, take)
  }, [])

  const refresh = useCallback(async () => {
    if (!key) { setSignedIn(null); return null }
    const status = await signinStatus(token, key)
    if (status) {
      setSignedIn(status.signed_in === true)
      setClientId(status.client_id || '')
      if (status.signed_in) setWaitingUntil(0)
    }
    return status
  }, [token, key])

  useEffect(() => {
    if (!key) return undefined
    refresh()
    const again = () => { if (window.mobius.visible !== false) refresh() }
    const off = window.mobius.onVisibilityChange?.((visible) => { if (visible) refresh() })
    // Möbius's done page tells the tab that opened it; only a hint to check now.
    const told = (event) => { if (event.data?.type === 'mobius-key-sign-in') refresh() }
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
    key, appId: record?.appId || '', loaded, signedIn, clientId, refresh,
    waiting: waitingUntil > Date.now(),
    wait: () => setWaitingUntil(Date.now() + WAIT_FOR_MS),
  }
}

// The Add to Slack button. Opens Slack's consent page in a new tab; Möbius
// finishes the sign-in there and the window notices on its own.
export function AddToSlack({ token, signin, scopes, small = false, quiet = false }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const busyRef = useRef(false)

  async function begin() {
    if (busyRef.current || !signin.key) return
    busyRef.current = true; setBusy(true); setMessage('')
    // Open the tab inside the click, so the browser doesn't block it.
    let tab = null
    try { tab = window.open('about:blank', '_blank') } catch { tab = null }
    try {
      const started = await call(token, `/api/keys/${encodeURIComponent(signin.key)}/oauth2/start`, {
        method: 'POST', body: '{}',
      })
      const start = started.ok ? await started.json() : null
      const status = start && (signin.clientId ? { client_id: signin.clientId } : await signinStatus(token, signin.key))
      if (!start?.state || !start?.redirect_uri || !status?.client_id) {
        try { tab?.close() } catch { /* already gone */ }
        setMessage(started.status === 403 || started.status === 404
          ? 'Allow Slack Bridge to sign in first (the step above), then press Add to Slack again.'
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

  return (
    <>
      <button type="button" className={`sb-btn${small ? ' small' : ''}${quiet ? ' quiet' : ''}`} onClick={begin} disabled={busy}>
        {busy ? 'Opening Slack…' : 'Add to Slack'}<ExternalLink width={14} height={14} aria-hidden="true" />
      </button>
      {message && <p className="sbc-hint sbs-msg" role="status">{message}</p>}
    </>
  )
}
