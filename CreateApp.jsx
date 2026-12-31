import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { CheckCircleFilled, ExternalLink, Key, Reload } from '@openai/apps-sdk-ui/components/Icon'
import { ANSWER_WHERE, APP_KEY, BOT_KEY, CONFIG_KEY, DeleteApp, KeySpot, FRESH_WORDS, Problem, askForConfigKey, freshConfigToken, slackCall, waitForConfigKey } from './SlackApp.jsx'
import { AddToSlack, LOCAL_RETURN, SIGNIN_FILE, askForSignin, keepHeader, nextSignin, signinRedirect } from './SignIn.jsx'

// Create new app: makes the bridge's own Slack app in one step through
// Slack's app manifest API, the way Slack Bot Maker creates its bots from
// its "Möbius agent" template, then walks the owner through installing it
// and adding its two tokens. The manifest carries everything the bridge
// needs.
//
// The configuration token stays in the key vault: the window borrows it for
// exactly apps.manifest.validate, apps.manifest.create and apps.icon.set.
//
// On a Möbius that can finish a Slack sign-in itself (SignIn.jsx), the app is
// made for Add to Slack instead of a pasted bot token: the vault keeps its
// client id and secret from Slack's answer, the owner approves that key once
// and signs it in. Only the app-level token is still pasted. Without an HTTPS
// address the app returns to SignIn.jsx's LOCAL_RETURN, and the owner pastes
// the address Slack's tab ends on.

const CREATED = 'created-app.json' // { appId, name, at, signin?, previous?, tokenAt? }: the app made here, until it connects; tokenAt: when its last token was added here
const SAVED = 'slack-app.json' // SlackApp.jsx's remembered app: { appId, name }
const CONFIG_TOKEN_PAGE = 'https://api.slack.com/apps'
const COLOR = '#4A154B'
const NAME_MAX = 35

const DEFAULT_NAME = 'Mobius'

// The new app's icon (ICON_JPEG, the Möbius icon at 512 px, Slack's smallest
// app icon), uploaded to the app Slack just made. Answers '' when Slack took
// it, else why not; creating goes on either way, and the finish card says
// where to add it by hand.
async function setIcon(token, slackAppId) {
  try {
    const bytes = Uint8Array.from(atob(ICON_JPEG), (c) => c.charCodeAt(0))
    const form = new FormData()
    form.append('app_id', slackAppId)
    form.append('file', new Blob([bytes], { type: 'image/jpeg' }), 'mobius.jpg')
    const res = await fetch(`/api/keys/use/${CONFIG_KEY}/slack.com/api/apps.icon.set`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form,
    })
    if (res.headers.get('X-Vault-Denied')) return 'Möbius for Slack isn’t allowed to set it yet.'
    const body = await res.json().catch(() => null)
    if (body?.ok) return ''
    return body?.error ? `Slack said: ${body.error}.` : `Slack answered unexpectedly (HTTP ${res.status}).`
  } catch {
    return 'Couldn’t reach Slack.'
  }
}

export const CREATE_APP_CSS = `
  .sbc-head { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
  .sbc-head h2 { margin: 0; }
  .sbc-sub { color: var(--muted); font-size: 13.5px; line-height: 1.5; margin: 0 0 14px; }
  .sbc-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; max-width: 420px; }
  .sbc-label { font-size: 13px; font-weight: 500; color: var(--muted); }
  .sbc-input { font: inherit; font-size: 16px; font-weight: 400; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 7px 11px; min-height: 38px; width: 100%; }
  .sbc-input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sbc-hint { font-size: 13px; color: var(--muted); line-height: 1.5; margin: 0; }
  .sbc-msg { font-size: 14px; line-height: 1.5; margin: 12px 0 0; }
  .sbc-msg.bad { color: var(--danger-text); }
  .sbc-msg.ok { color: var(--green-text); }
  .sbc-hint.sbc-why { margin-top: 10px; }
  .sbc-hint.sbc-why-bad { color: var(--danger-text); }
  .sbc-steps code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px;
    padding: 1px 6px; border-radius: 6px; background: var(--surface-2); }
  .sbc-token { margin: 0 0 4px; font-size: 14px; line-height: 1.5; }
  .sbc-token.sbc-recovery { margin-bottom: 18px; }
  .sbc-token.sbc-recovery:empty, .sbc-hint.sbc-why:empty { margin: 0; }
  .sbc-token a, .sbc-hint a { color: inherit; text-decoration: underline; text-underline-offset: 2px; }
  .sbc a.sb-btn { text-decoration: none; }
  .sbc .sb-btn:disabled { opacity: .55; cursor: default; }
  .sbc .sb-btn.small { min-height: 32px; padding: 0 12px; font-size: 13px; }
  .sbc-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column;
    border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
  .sbc-step { display: flex; gap: 11px; padding: 12px 14px; border-top: 1px solid var(--border-light, var(--border)); }
  .sbc-step:first-child { border-top: 0; }
  .sbc-step.later { opacity: .6; }
  .sbc-num { width: 20px; height: 20px; border-radius: 50%; flex: none; display: grid; place-items: center;
    font-size: 12px; font-weight: 600; background: var(--surface-2); color: var(--muted); }
  .sbc-step.now .sbc-num { background: var(--strong-fill, var(--text)); color: var(--strong-fg, var(--bg)); }
  .sbc-step.done .sbc-num { background: none; color: var(--green); }
  .sbc-step-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .sbc-step-title { font-size: 14px; font-weight: 600; line-height: 20px; }
  .sbc-step-how { font-size: 13px; color: var(--muted); line-height: 1.5; margin: 0; }
  .sbc-step-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  /* Holds the video's place from the first paint, in the video's own backdrop
     colour (the same in both themes, so the words on it are light in both). */
  .sbc-video-box { width: 100%; max-width: 360px; aspect-ratio: 1; border-radius: 12px; overflow: clip;
    border: 1px solid var(--border); background: #1d1233; display: flex; align-items: center; justify-content: center; }
  .sbc-video-box p { margin: 0; padding: 12px 16px; font-size: 14px; line-height: 1.5; color: #efeaf9; }
  .sbc-video-box code { color: inherit; background: none; border: 0; padding: 0; }
  .sbc-video { display: block; width: 100%; height: 100%; }
  .sbc-video[hidden] { display: none; }
  .sbc-waiting { display: flex; align-items: center; gap: 10px; font-size: 14px; line-height: 1.5; margin: 0; }
  .sbc-waiting .sb-spinner { width: 18px; height: 18px; flex: none; }
  .sbc-head + .sbc-steps { margin-top: 10px; }
  .sbc-done-title { display: flex; align-items: center; gap: 10px; }
  .sbc-done-title svg { color: var(--green); flex: none; }
  .sbc-key-card { position: relative; max-width: 560px; }
  /* A moment late, so a quick answer doesn't flash it. */
  .sbc-checking { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 10px;
    border: 1px solid var(--border); border-radius: 12px; font-size: 14px; color: var(--muted); animation: sbc-late .2s .15s both; }
  .sbc-checking .sb-spinner { width: 18px; height: 18px; }
  @keyframes sbc-late { from { opacity: 0 } }
  .sbc-howto { display: flex; flex-direction: column; gap: 10px; margin: 0 0 10px; }
  .sbc-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .sbs-msg { flex-basis: 100%; }
  .sbs-msg.bad { color: var(--danger-text); }
  .sbs-paste { flex-basis: 100%; display: flex; flex-direction: column; gap: 8px; max-width: 520px; }
  .sbs-paste-row { display: flex; gap: 8px; align-items: center; }
  .sbs-paste-row .sbc-input { flex: 1; min-width: 0; }
  .sbs-paste-row .sb-btn.small { min-height: 38px; }
  .sbc-spin { animation: sbc-spin 1s linear infinite; }
  @keyframes sbc-spin { to { transform: rotate(360deg) } }
  @media (prefers-reduced-motion: reduce) { .sbc-spin { animation: none; } }
`

// The bridge's Slack app as a manifest: Bot Maker's "Möbius agent" template
// plus what only the bridge uses (files, Interactivity for its buttons).
// With a sign-in address it is made for Add to Slack: Slack sends the owner
// back there (LOCAL_RETURN without an HTTPS address), and rotating tokens let
// the vault renew the bot's token.
export function bridgeManifest(name, { scopes, events }, redirectUri = null) {
  const n = name.trim()
  return {
    display_information: { name: n, background_color: COLOR },
    features: {
      app_home: { home_tab_enabled: false, messages_tab_enabled: true, messages_tab_read_only_enabled: false },
      bot_user: { display_name: n, always_online: true },
    },
    oauth_config: { ...(redirectUri ? { redirect_urls: [redirectUri] } : {}), scopes: { bot: [...scopes] } },
    settings: {
      event_subscriptions: { bot_events: [...events] },
      // With Socket Mode, button presses arrive over the same connection: no request URL.
      interactivity: { is_enabled: true },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: !!redirectUri,
    },
  }
}

export function nameProblem(name) {
  const n = name.trim()
  if (!n) return 'Give it a name.'
  if (n.length > NAME_MAX) return `Slack allows names up to ${NAME_MAX} characters.`
  return ''
}

// The token steps show Slack's own pages as short recordings instead of
// written directions. They live in the tracked static/store/ tree, which ships
// with the source and needs no manifest static_assets. The names carry a
// content hash: the app asset route answers byte ranges, which Safari needs
// to play video, only for hashed names, and a new recording gets a new name.
// Each still is its recording's first frame, so playback starts without a skip.
const APP_TOKEN_VIDEO = {
  src: 'store/howto/app-token-24fba33610fc.mp4',
  still: 'store/howto/app-token-7170f9355569.jpg',
  words: 'A 20-second walkthrough of Slack’s Basic Information page: scroll to App-Level Tokens, '
    + 'press Generate Token and Scopes, name the token, press Add Scope and pick connections:write, '
    + 'press Generate, copy the xapp- token, then press Done.',
}
const CONFIG_TOKEN_VIDEO = {
  src: 'store/howto/config-token-b487f848c01d.mp4',
  still: 'store/howto/config-token-42b1ad71b194.jpg',
  words: 'A 15-second walkthrough of Slack’s apps page: under Your App Configuration Tokens press Generate Token, '
    + 'choose your workspace, press Generate, copy the Access Token, then paste it in Möbius.',
}

const asset = (appId, path) => `/app-assets/by-id/${appId}/${path}`

// Fetches and decodes a picture ahead of use: 'waiting', 'ready' or 'missing'.
// What arrived is remembered for the window, so a page opened again shows it
// on its first paint. No src: nothing is fetched.
const pictures = new Map()
function usePicture(src) {
  const [, redraw] = useState(0)
  useEffect(() => {
    if (!src || pictures.get(src) === 'ready') return undefined
    let live = true
    const img = new Image()
    img.src = src
    img.decode().then(() => 'ready', () => 'missing').then((state) => {
      pictures.set(src, state)
      if (live) redraw((n) => n + 1)
    })
    return () => { live = false }
  }, [src])
  return pictures.get(src) || 'waiting'
}

// Plays silently on a loop; with reduced motion it waits for a press. Its box
// has its full size from the first paint, so nothing around it moves: the
// still stands in until the recording plays, and the written directions
// (children) take the same box while neither has arrived, so a missing file
// or network never shows an empty one. Metadata alone doesn't mean the frames
// play: a fetch or decode that fails later brings the directions back for good.
function Walkthrough({ appId, video, children }) {
  const [still] = useState(() => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  const [ready, setReady] = useState(false)
  // The browser's own controls flash over the video, darkening it, whenever
  // they are added or it isn't playing yet. So it starts without them, and
  // they come on reaching for it (pointer, tap or keyboard focus), or when it
  // won't play by itself.
  const [controls, setControls] = useState(false)
  const showControls = () => setControls(true)
  const [failed, setFailed] = useState(false)
  const start = (player) => {
    setReady(true)
    if (still) showControls()
    else player.play().catch(showControls)
  }
  const picture = usePicture(appId ? asset(appId, video.still) : '')
  const shown = !failed && (ready || picture === 'ready')
  return (
    <div className="sbc-video-box">
      {!shown && children}
      {appId && !failed && (
        <video className="sbc-video" src={asset(appId, video.src)} poster={asset(appId, video.still)} width={600} height={600}
          ref={(v) => { if (v) v.muted = true }} muted loop playsInline controls={controls} hidden={!shown}
          tabIndex={0} onPointerEnter={showControls} onFocus={showControls}
          preload={still ? 'metadata' : 'auto'} aria-label={video.words} onLoadedMetadata={(e) => start(e.currentTarget)}
          onError={() => setFailed(true)} />
      )}
    </div>
  )
}

function TokenWalkthrough({ appId }) {
  return (
    <Walkthrough appId={appId} video={APP_TOKEN_VIDEO}>
      <p className="sbc-step-how">Press <b>Create app-level token in Slack</b>. Under <b>App-Level Tokens</b> press <b>Generate Token and Scopes</b>, add <code>connections:write</code>, generate and copy the <code>xapp-…</code> token.</p>
    </Walkthrough>
  )
}

// The spot for Möbius's key card (KeySpot) that keeps the card's room after it
// closes, while `busy`: the answer it left is still being read and checked, so
// the page changes once, when that is known, instead of closing up first.
// The card also closes while the owner is away (copying the token in Slack)
// and comes back with them. onClosed: read the answer now. If the request
// turns out to be waiting still and no card returns, the room is given up.
const CARD_BACK = 1500
function KeyCardSpot({ name, busy, pending, onClosed }) {
  const box = useRef(null)
  const [closed, setClosed] = useState(false)
  const now = useRef({})
  now.current = { busy, onClosed }
  const release = () => { if (box.current) box.current.style.minHeight = ''; setClosed(false) }
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return undefined
    const spot = box.current.querySelector('.sb-key-spot')
    // Set on the element itself, before the paint the card's new height is in.
    const seen = new ResizeObserver(() => {
      const height = spot.offsetHeight
      // Out of view with the whole page (another page, the opening loader).
      if (!box.current?.offsetWidth) return
      if (height) { box.current.style.minHeight = `${height}px`; setClosed(false) } else if (box.current.style.minHeight) {
        if (now.current.busy) setClosed(true); else release()
        now.current.onClosed()
      }
    })
    seen.observe(spot)
    return () => seen.disconnect()
  }, [])
  useLayoutEffect(() => { if (!busy) release() }, [busy])
  useEffect(() => {
    if (!closed || !pending) return undefined
    const timer = setTimeout(release, CARD_BACK)
    return () => clearTimeout(timer)
  }, [closed, pending])
  return (
    <div ref={box} className="sbc-key-card">
      <KeySpot name={name} />
      {closed && <div className="sbc-checking" aria-hidden="true"><span className="sb-spinner" />Checking your token…</div>}
    </div>
  )
}

const links = (appId) => ({
  install: `https://api.slack.com/apps/${appId}/install-on-team`,
  appToken: `https://api.slack.com/apps/${appId}/general`,
  settings: `https://api.slack.com/apps/${appId}`,
})

// Slack didn't take the default icon on creating: say why and where to add it.
function IconNote({ created }) {
  if (!created.iconProblem) return null
  return (
    <p className="sbc-hint" style={{ margin: '-6px 0 14px' }}>
      Its icon wasn’t set ({created.iconProblem.replace(/\.$/, '')}). Add one under <b>Display Information</b>
      on its <a href={links(created.appId).settings} target="_blank" rel="noreferrer">Slack settings page</a>.
    </p>
  )
}

const CONFIRM_STEP = 'Wait for Slack to confirm'

function Step({ n, title, done, now, children }) {
  return (
    <li className={`sbc-step ${done ? 'done' : now ? 'now' : 'later'}`} aria-current={now && !done ? 'step' : undefined}>
      <span className="sbc-num" aria-hidden="true">{done ? <CheckCircleFilled width={18} height={18} /> : n}</span>
      <div className="sbc-step-body">
        <div className="sbc-step-title">{title}<span className="sbc-hidden">{done ? ' — done' : ''}</span></div>
        {!done && children}
      </div>
    </li>
  )
}

// Why a token step's box shows nothing for key `name`: the owner said Not now, paused the key, or
// the vault didn't answer. A declined image download (sites-denied) is settled and needs nothing.
function TokenWords({ name, state }) {
  const words = state === 'denied'
    ? `You declined Möbius for Slack’s use of ${name}. Allow it in Settings › Keys › ${name}, then press Check again.`
    : state === 'paused' ? `Möbius for Slack’s use of ${name} is paused. Switch it back on in Settings › Keys › ${name}, then press Check again.`
      : state === 'error' ? `Möbius couldn’t ask your key vault for ${name}.` : ''
  return words ? <p className="sbc-msg bad" role="alert">{words}</p> : null
}

// The answers that leave no card in a token step's spot: each required key in
// one gets its own words above, and one button asks for every key again.
const RECHECK = new Set(['error', 'denied', 'paused'])
// The configuration token answers the vault documents; askForConfigKey passes
// any other straight through, and the Create screen reads it as 'error'.
const CFG_ANSWERS = new Set(['granted', 'pending', 'denied', 'paused'])
const recheckable = (states) => states.some((s) => RECHECK.has(s))
function Recheck({ states, asking, onAddTokens }) {
  if (!recheckable(states)) return null
  return (
    <button type="button" className="sb-btn small" onClick={onAddTokens} disabled={asking}>
      <Key width={14} height={14} aria-hidden="true" />{asking ? 'Asking…' : states.includes('error') ? 'Try again' : 'Check again'}
    </button>
  )
}

const SIGNIN_WORDS = {
  denied: 'You declined Möbius for Slack’s sign-in. Allow it in Möbius Settings › Keys, then press Allow sign-in again.',
  paused: 'Möbius for Slack’s sign-in is paused. Switch it back on in Möbius Settings › Keys.',
  error: 'Möbius couldn’t reach your key vault. Try again in a moment.',
}
// Its sign-in key was deleted in Settings › Keys: Slack's client details for
// this app went with it, so only deleting it and creating a new one helps.
const signinGone = (name) => `Its sign-in was deleted from Settings › Keys, so ${name} can’t be finished. Delete it in Settings › Delete Slack app, then create a new app.`

// Lives on Home and shows only while no Slack app is connected: there is no
// replacing a connected app from here.
// keysReady: the bot's key (pasted token or Add to Slack sign-in) and the
// app-level token are allowed; connected: a Slack app is connected.
// signin: SignIn.jsx useBotSignin; keys: each token's request status by key
// name (undefined until asked); liveKey: the key the bridge's bot answers with,
// from its status; liveApp: that bot's Slack app, also while it reconnects ('' until
// the bridge has confirmed it); connectedApp: the Slack app the bridge is verified to
// answer with while connected ('' otherwise).
// notice: what Settings' Delete Slack app just did, shown until the owner moves on.
// connecting: the bridge is connecting or refreshing with liveKey's bot; problem: why Slack
// refused it, and when ({ words, at }), or null; activity: the bridge's newest log lines.
// onReadTokens: read the tokens' answers now, quietly. onSetup(true) while this card alone
// tells how connecting goes, from the last token to the owner's Done; index.jsx then looks
// at the bridge more often and leaves its own status card out.
// offline: the bridge isn't running, which index.jsx's status card tells; signedOutApp: the
// Slack app whose sign-in the bridge says Slack ended, which the vault may not know. It can
// be an earlier app's, which the bridge answers with until slack-app-token is the new one's.
// onReady(true): this card can show without rearranging itself a moment later
// (or has nothing to show), at the latest after READY_LIMIT; the page's loader
// stays up until then. onReady(false): it left with its page.
const READY_LIMIT = 1500
// The vault's last answer about the configuration token, so coming back to
// Home shows the card at once instead of waiting to hear the same again. It is
// still asked again; an error isn't an answer worth repeating.
let lastCfg = ''
// Connecting usually takes well under a minute; past this it says what may be wrong.
const SLOW_AFTER = 120000
export function CreateApp({ token, appId, needs, keysReady, connected, connectedApp = '', asking, onAddTokens, signin, keys = {}, liveKey, liveApp = '', notice = '', onReady,
  connecting = false, problem: refused = null, offline = false, signedOutApp = '', activity = [], team = '', botName = '', onReadTokens, onSetup }) {
  const appKey = keys[APP_KEY]
  const [name, setName] = useState(DEFAULT_NAME)
  const [phase, setPhase] = useState('idle') // idle | checking | creating | renewing | checked | error
  const [message, setMessage] = useState(notice)
  const [created, setCreated] = useState(null) // { appId, name, at, signin? }
  const [finished, setFinished] = useState(null) // { name, greeted }: the app just set up here, until Done
  const [orphan, setOrphan] = useState(null) // { id, name }: made for Add to Slack, but the vault didn't keep its client
  // Its Delete is under way: the form's token spot steps aside, so Möbius asks
  // for the configuration token in that confirmation, the only spot showing.
  const [orphanOpen, setOrphanOpen] = useState(false)
  const [loaded, setLoaded] = useState(false)
  // Add to Slack's return address (LOCAL_RETURN: the owner pastes it back);
  // null: paste tokens as before; undefined: still asking.
  const [redirect, setRedirect] = useState(undefined)
  const [allow, setAllow] = useState('') // the sign-in key's request: granted | pending | denied | paused | error
  const [allowing, setAllowing] = useState(false)
  // Slack's words and which button, while the owner declined a fresh token.
  const [stale, setStale] = useState(null) // { words, create }
  const [waiting, setWaiting] = useState(false) // a press waits for the owner's OK on the token
  const live = useRef(true)
  // The Create or Check press a wait belongs to: Stop waiting, or a Slack
  // app connecting meanwhile (this card then shows nothing), clears it, so a
  // late OK sends nothing.
  const press = useRef(null)
  const connectedNow = useRef(connected)
  connectedNow.current = connected
  useEffect(() => () => { live.current = false }, [])
  useEffect(() => {
    if (!connected || !press.current) return
    press.current = null
    setWaiting(false); setPhase('idle'); setMessage('')
  }, [connected])

  function stopWaiting() {
    press.current = null
    setWaiting(false); setPhase('idle'); setMessage('')
  }

  useEffect(() => {
    window.mobius.storage.get(CREATED)
      .then((saved) => {
        if (!saved?.appId) return
        // An older version saved an app it couldn't finish; it's reported on creating now.
        if (saved.keepFailed) window.mobius.storage.set(CREATED, null).catch(() => {})
        else setCreated(saved)
      })
      .catch(() => {})
      .finally(() => setLoaded(true))
    let live = true
    signinRedirect(token).then((uri) => { if (live) setRedirect(uri) })
    return () => { live = false }
  }, [token])

  // Asking again is how the vault is checked; the owner answers in the dialog over this window.
  async function askToSignIn(key) {
    setAllowing(true)
    const status = await askForSignin(token, key)
    setAllow(status); setAllowing(false)
    return status
  }
  // Asked on open too: the vault usually allows a key kept from Slack's own
  // answer by itself, and when it does ask, Möbius draws that card in the
  // Add to Slack step's spot rather than over the steps.
  const signinKey = created?.signin || ''
  const signedOut = !!created && signedOutApp === created.appId
  // Its own sign-in record, not an earlier app's under the same key name.
  const mine = !!signinKey && signin?.key === signinKey && signin.appId === created.appId
  const signedInHere = mine && signin.signedIn === true && !signedOut
  useEffect(() => {
    if (signinKey && !signedInHere && allow === '') askToSignIn(signinKey)
  }, [signinKey, signedInHere]) // eslint-disable-line react-hooks/exhaustive-deps
  // While the dialog waits on the owner, check now and then whether they allowed it.
  useEffect(() => {
    if (!signinKey || allow !== 'pending') return undefined
    const timer = setInterval(() => { if (window.mobius.visible !== false) askToSignIn(signinKey) }, 8000)
    return () => clearInterval(timer)
  }, [signinKey, allow]) // eslint-disable-line react-hooks/exhaustive-deps

  // The Create screen asks for the configuration token as soon as it shows,
  // so a missing one gets Möbius's paste field in its spot before any press.
  // cfg: '' | granted | pending | denied | paused | error; cfgSaved: the
  // owner answered while this screen waited.
  const [cfg, setCfg] = useState(lastCfg)
  const [cfgSaved, setCfgSaved] = useState(false)
  // Whether Slack takes the allowed token, from apps.manifest.validate (it
  // makes nothing): '' | checking | ok | unknown (no clear answer: Create
  // stays on and reports) | { bad: Slack's words } | renewing.
  const [tokenCheck, setTokenCheck] = useState('')
  const onCreateScreen = loaded && !connected && !created && !finished
  // Each read of the answer takes a number and only the newest is shown. A
  // press takes one too and holds the answer while it waits: a read started
  // before it (return to the app, the timer) can't replace the press's answer.
  const cfgRead = useRef(0)
  const pressReads = useRef(false)
  async function checkConfigKey() {
    if (pressReads.current) return
    const n = ++cfgRead.current
    let status
    try { status = await askForConfigKey(token) } catch { status = 'error' }
    if (!live.current || n !== cfgRead.current) return
    noteCfg(status)
  }
  // Every read lands here (opening, coming back, the timer, a press), so an
  // undocumented answer can't leave Create checking with Slack for good.
  function noteCfg(answer) {
    const status = CFG_ANSWERS.has(answer) ? answer : 'error'
    lastCfg = status === 'error' ? '' : status
    setCfg((was) => {
      if (was === 'pending' && status === 'granted') setCfgSaved(true)
      return status
    })
  }
  // Each Slack check takes a number; a grant that changes (lost, or Slack's
  // fresh-token window opened) makes the running check's answer out of date,
  // so only the newest check may turn Create on or off.
  const tokenRun = useRef(0)
  async function checkToken() {
    const n = ++tokenRun.current
    setTokenCheck('checking')
    let result = 'ok'
    try {
      await slackCall(token, CONFIG_KEY, 'apps.manifest.validate', { manifest: JSON.stringify(bridgeManifest(DEFAULT_NAME, needs, null)) })
    } catch (err) {
      // A refused manifest is about the settings, not the token.
      result = err?.kind === 'stale-config' ? { bad: err.message }
        : err?.kind === 'slack' && err.code === 'invalid_manifest' ? 'ok' : 'unknown'
    }
    if (live.current && n === tokenRun.current) setTokenCheck(result)
  }
  // Slack stopped taking the token: ask for a fresh one in this screen's spot.
  // Renewing counts as a check: a grant that changes meanwhile (the token
  // deleted and pasted again in Settings) clears it, and its late answer
  // mustn't bring back "Slack says…" over the newer grant's own check.
  async function renewToken() {
    const n = ++tokenRun.current
    setTokenCheck('renewing')
    let result
    try { result = await freshConfigToken(token, () => live.current) } catch { result = 'error' }
    if (!live.current || n !== tokenRun.current) return
    if (result === 'saved') { setCfgSaved(true); checkToken() } else setTokenCheck({ bad: tokenCheck?.bad || '' })
  }
  // Each time the form opens, not only the first: a connection can hide it for
  // a while with its last answer kept, and the key may have changed since.
  useEffect(() => {
    if (onCreateScreen) checkConfigKey()
  }, [onCreateScreen]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (onCreateScreen && cfg === 'granted' && tokenCheck === '') checkToken()
    if (cfg !== 'granted') {
      tokenRun.current += 1
      if (tokenCheck !== '') setTokenCheck('')
    }
  }, [onCreateScreen, cfg]) // eslint-disable-line react-hooks/exhaustive-deps
  // While the field waits, check now and then whether the owner pasted it.
  useEffect(() => {
    if (!onCreateScreen || cfg !== 'pending') return undefined
    const timer = setInterval(() => { if (window.mobius.visible !== false) checkConfigKey() }, 4000)
    return () => clearInterval(timer)
  }, [onCreateScreen, cfg]) // eslint-disable-line react-hooks/exhaustive-deps
  // The owner changes the answer in Settings › Keys (allows, switches off,
  // deletes), so ask again whenever they come back, whatever this screen shows
  // (Check again does the same by hand). Listening as long as the form shows
  // also catches a return while a read is still on its way: the new read
  // takes the newer number, so the old answer is dropped.
  // onVisibilityChange also calls back at once on subscribing, just as the
  // opening read starts: only hidden-to-shown asks.
  // Settings open beside the app may never hide it, so paused and declined
  // name Check again instead of relying on this.
  useEffect(() => {
    if (!onCreateScreen) return undefined
    let shown = window.mobius.visible !== false
    const off = window.mobius.onVisibilityChange?.((visible) => {
      if (visible && !shown) checkConfigKey()
      shown = visible
    })
    return () => { off?.() }
  }, [onCreateScreen]) // eslint-disable-line react-hooks/exhaustive-deps

  // The card shows in one piece: it waits for the token's answer, which
  // decides whether the how-to shows at all, and for the still, but not past
  // READY_LIMIT. Once shown it stays, whatever is asked again later.
  const picture = usePicture(!appId || !loaded || connected ? ''
    : asset(appId, (created ? APP_TOKEN_VIDEO : CONFIG_TOKEN_VIDEO).still))
  const pictured = !appId || picture !== 'waiting'
  const settled = created ? pictured : cfg === 'granted' || (cfg !== '' && pictured)
  const [late, setLate] = useState(false)
  const [shown, setShown] = useState(false)
  useEffect(() => {
    if (connected) return undefined
    const timer = setTimeout(() => setLate(true), READY_LIMIT)
    return () => { clearTimeout(timer); setLate(false); setShown(false) }
  }, [connected])
  useEffect(() => { if (!connected && loaded && (settled || late)) setShown(true) }, [connected, loaded, settled, late])
  // Before the paint, so opening Home with an app connected shows no gap.
  useLayoutEffect(() => { if (connected || shown || late) onReady?.(true) }, [connected, shown, late, onReady])
  useLayoutEffect(() => () => onReady?.(false), [onReady])

  // The steps ask for their tokens as soon as they show, so Möbius draws its
  // paste field in the app-level token step's spot before any press. With Add
  // to Slack that is only the app-level token, and that step shows only once
  // this app's sign-in in SIGNIN_FILE is done (until then the ask would
  // include the bot token, and the step has no spot for Möbius's card).
  // Asked once per app these steps show for, whatever an earlier ask
  // answered: a remembered Not now or pause may be settled since, and only a
  // fresh ask puts a card in the spot.
  const tokensAsked = useRef('')
  const stepsReady = !!created && (!created.signin || signedInHere)
  useEffect(() => {
    if (!stepsReady || connected || asking) return
    if (tokensAsked.current === created.appId) return
    tokensAsked.current = created.appId
    onAddTokens()
  }, [stepsReady, connected, asking, created?.appId]) // eslint-disable-line react-hooks/exhaustive-deps

  // Once the bridge is verified to answer in Slack with this very app, it is
  // set up: forget it, so a later outage never brings the setup steps back.
  // An earlier app still (or briefly) connected keeps it, and with it
  // Settings' Delete for the unfinished app.
  // The owner hears it here first, until they press Done or leave the page.
  useLayoutEffect(() => {
    if (!created || !connectedApp || connectedApp !== created.appId) return
    const said = (outcome) => activity.some((a) => a.outcome === outcome && a.at * 1000 >= created.at)
    setFinished({ name: created.name, greeted: said('greeted installer') })
    setCreated(null)
    window.mobius.storage.set(CREATED, null).catch(() => {})
  }, [connectedApp, created])

  // The last token was added here: from then on this card says what happens
  // next, instead of still asking for it. Kept with the app, so reopening
  // Möbius meanwhile says the same. A token that was allowed without being
  // asked for (kept from an earlier app) may be another app's, so its
  // directions stay.
  const needed = !created ? [] : created.signin ? [appKey] : [keys[BOT_KEY], appKey]
  const isIn = (state) => state === 'granted' || (typeof state === 'string' && state.startsWith('sites-'))
  const wasAsked = useRef(false)
  if (needed.includes('pending')) wasAsked.current = true
  function tokenAdded() {
    const next = { ...created, tokenAt: Date.now() }
    setCreated(next)
    window.mobius.storage.set(CREATED, next).catch(() => {})
  }
  const allIn = stepsReady && needed.every(isIn)
  useLayoutEffect(() => {
    if (!allIn || !wasAsked.current) return
    wasAsked.current = false
    tokenAdded()
  }, [allIn]) // eslint-disable-line react-hooks/exhaustive-deps
  // Known not to be signed in (null: the vault hasn't said): back to Add to Slack.
  const notSignedIn = mine && (signin.signedIn === false || signedOut)
  const finishing = !!created?.tokenAt && !notSignedIn && needed.every((state) => state === undefined || isIn(state))
  // The bridge is connecting with this app's bot, not an earlier one's: pasted
  // tokens share one key, so the key alone doesn't tell them apart.
  const ours = !!created && connecting && liveKey === (created.signin || BOT_KEY) && (!liveApp || liveApp === created.appId)
  const hereAlone = !offline && (finished ? connected : (!connected && finishing) || ours)
  useLayoutEffect(() => {
    onSetup?.(hereAlone)
    return () => onSetup?.(false)
  }, [hereAlone, onSetup])
  // Counted anew once the bridge runs, or is signed in, again: nothing was
  // trying the token meanwhile, so the wait said nothing about it.
  const [slow, setSlow] = useState(false)
  const tokenAt = created?.tokenAt || 0
  const held = offline || notSignedIn
  const heldUntil = useRef(0)
  useEffect(() => {
    setSlow(false)
    if (held) return () => { heldUntil.current = Date.now() }
    if (!tokenAt) return undefined
    const timer = setTimeout(() => setSlow(true), Math.max(0, Math.max(tokenAt, heldUntil.current) + SLOW_AFTER - Date.now()))
    return () => clearTimeout(timer)
  }, [tokenAt, held])
  // Tells the bridge to try again now rather than at its next regular check.
  function connectAgain() {
    tokenAdded()
    window.mobius.storage.set('keys-allowed.json', { at: Date.now() }).catch(() => {})
    onReadTokens?.()
  }

  const problem = nameProblem(name)
  const busy = phase === 'checking' || phase === 'creating' || phase === 'renewing'

  // Slack rejected the configuration token: ask for a fresh one over this
  // window, then press the same button again by itself.
  async function renewThenRun(words, create) {
    setPhase('renewing'); setStale(null); setMessage(`${words} ${FRESH_WORDS.waiting}`)
    let result
    try { result = await freshConfigToken(token, () => live.current) } catch (err) { result = err.message }
    if (result === 'saved') return run(create)
    if (result === 'gone') return undefined
    setPhase('error')
    if (result === 'declined') { setStale({ words, create }); setMessage(`${words} ${FRESH_WORDS.declined}`) }
    else setMessage(result === 'paused' ? FRESH_WORDS.paused : `${words} ${typeof result === 'string' ? result : ''}`.trim())
    return undefined
  }

  // Borrowing the configuration token first asks the owner to allow it.
  // Checking carries on by itself once they do. Creating only waits: one OK
  // wakes every Möbius for Slack window waiting for it, and Slack makes a new app
  // for every apps.manifest.create, so an OK given in Möbius's window never
  // creates by itself; Create takes its own press here.
  async function allowed(create, current) {
    let waited = false
    let status
    cfgRead.current += 1
    pressReads.current = true
    try {
      status = await waitForConfigKey(token, {
        live: current,
        // The answer on opening may be out of date (the token deleted or
        // switched off since): the how-to and its walkthrough show again.
        onWaiting: () => { waited = true; setWaiting(true); noteCfg('pending'); setMessage(`Allow Möbius for Slack to use your Slack configuration token ${ANSWER_WHERE}, pasting it there if it’s new. ${create ? 'Then press Create.' : 'Checking carries on by itself.'}`) },
      })
    } finally {
      pressReads.current = false
    }
    if (status === 'gone') return false
    setWaiting(false)
    if (status === 'granted') {
      noteCfg(status)
      if (create && waited) {
        // The line under the token box asks for the press, while the key stays allowed.
        press.current = null; setPhase('idle'); setMessage('')
        return false
      }
      setMessage('')
      return true
    }
    // Not allowed: the screen takes the answer, and what to do next comes from
    // it (the how-to and the line under Create), so it changes with the key
    // instead of staying behind as this press's message.
    noteCfg(status)
    setPhase('idle'); setMessage('')
    return false
  }

  async function run(create) {
    if (problem) { setPhase('error'); setMessage(problem); return }
    const mine = {}
    press.current = mine
    // This press, on a card that still offers Create: nothing connected meanwhile.
    const current = () => live.current && press.current === mine && !connectedNow.current
    setPhase(create ? 'creating' : 'checking'); setMessage(''); setStale(null); setOrphan(null)
    try {
      if (!(await allowed(create, current))) return
      // Asked once on opening; an answer still on its way counts as "paste tokens".
      const redirectUri = redirect || null
      const manifest = JSON.stringify(bridgeManifest(name, needs, redirectUri))
      await slackCall(token, CONFIG_KEY, 'apps.manifest.validate', { manifest })
      if (!current()) return
      if (!create) { setPhase('checked'); setMessage('Slack is happy with these settings.'); return }
      // Another window may have made one since this card opened.
      const made = await window.mobius.storage.getWithVersion(CREATED).catch(() => null)
      if (!current()) return
      if (made?.value?.appId) { setCreated(made.value); setPhase('idle'); return }
      let kept = null
      let refused = null
      // Never the key the bridge answers with: keeping again would sign it out.
      const next = redirectUri ? nextSignin(await window.mobius.storage.get(SIGNIN_FILE).catch(() => null), liveKey) : null
      if (!current()) return // nothing awaited between here and sending it
      const result = await slackCall(token, CONFIG_KEY, 'apps.manifest.create', { manifest }, redirectUri ? {
        headers: { 'X-Vault-Keep': keepHeader(next.keep) },
        onHeaders: (h) => { kept = h.get('X-Vault-Kept'); refused = h.get('X-Vault-Keep-Refused') },
      } : {})
      // Made to sign in, but the vault didn't keep its client: no way to finish
      // it, so nothing is saved and the owner deletes it and creates again.
      if (redirectUri && !kept) {
        setOrphan({ id: result.app_id, name: name.trim() }); setPhase('error')
        setMessage(`Slack made ${name.trim()}, but Möbius couldn’t keep the details it needs for Add to Slack (${refused || 'no answer'}). Delete it below, then press Create again.`)
        return
      }
      const entry = { appId: result.app_id, name: name.trim(), at: Date.now() }
      const iconProblem = await setIcon(token, result.app_id)
      if (iconProblem) entry.iconProblem = iconProblem
      if (redirectUri) {
        entry.signin = kept
        if (next.previous) entry.previous = next.previous
      }
      setCreated(entry); setOrphan(null); setPhase('idle'); setMessage(''); setAllow('')
      try {
        await window.mobius.storage.set(CREATED, entry)
        // The bridge job reads this to sign its bot in with the new key, once
        // slack-app-token is the new app's too; until then it keeps previous.
        if (entry.signin) {
          await window.mobius.storage.set(SIGNIN_FILE, {
            key: entry.signin, appId: result.app_id, at: entry.at, keep: next.keep,
            ...(redirectUri === LOCAL_RETURN ? { paste: true } : {}),
            ...(next.previous ? { previous: next.previous } : {}),
          })
        }
        // Settings' Delete Slack app follows the new app, by the name it was made with.
        await window.mobius.storage.set(SAVED, { appId: result.app_id, name: entry.name })
      } catch { /* the steps still show until this window closes */ }
      // The Add to Slack step asks for entry.signin by itself once these steps show.
    } catch (err) {
      if (!current()) return
      setWaiting(false)
      if (err?.kind === 'stale-config') { await renewThenRun(err.message, create); return }
      setPhase('error')
      setMessage(err instanceof Problem || err?.message ? err.message : 'Couldn’t reach Slack. Try again.')
    }
  }

  if (finished) {
    return (
      <section className="sb-card sbc" aria-labelledby="sbc-finished">
        <div className="sbc-head sbc-done-title">{connected && <CheckCircleFilled width={22} height={22} aria-hidden="true" />}<h2 id="sbc-finished">{finished.name} is {connected ? 'connected to Slack' : 'set up'}</h2></div>
        <p className="sbc-sub" role="status">{connected ? <>
          Möbius checked the connection: it’s answering{botName ? <> as <b>@{botName}</b></> : ''} in {team || 'your workspace'}.
          {finished.greeted ? ' It also sent you a message in Slack. Reply there to give it its first job.' : ' Mention it in a Slack channel to give it its first job.'}
        </> : 'It connected to Slack, but it isn’t connected right now.'}</p>
        <div className="sb-actions"><button type="button" className="sb-btn" onClick={() => setFinished(null)}>Done</button></div>
      </section>
    )
  }

  if ((!shown || connected) && !ours) return null

  if (finishing || (ours && created)) {
    const l = links(created.appId)
    const wrong = refused && refused.at > tokenAt ? refused.words : ''
    const before = created.signin ? ['Add to Slack', 'Add its app-level token'] : ['Install it in Slack', 'Get its app-level token', 'Add both tokens to Möbius']
    return (
      <section className="sb-card sbc" aria-labelledby="sbc-made">
        <div className="sbc-head"><h2 id="sbc-made">Finish setting up {created.name}</h2></div>
        <ol className="sbc-steps">
          {before.map((title, i) => <Step key={title} n={i + 1} title={title} done now={false} />)}
          <Step n={before.length + 1} title={CONFIRM_STEP} done={false} now>
            {offline ? <p className="sbc-step-how" role="status">Token added. {created.name} connects once the bridge is running again.</p>
              : wrong ? <p className="sbc-msg bad" role="alert" style={{ margin: 0 }}>{wrong}</p> : <>
              <p className="sbc-waiting" role="status"><span className="sb-spinner" aria-hidden="true" />Token added. Connecting {created.name} to Slack…</p>
              <p className="sbc-step-how">
                This can take a minute, and there’s nothing else to do.
                {created.signin ? ` ${created.name} will send you a message in Slack to confirm, and this page will say so too.` : ' This page will say when it’s connected.'}
              </p>
            </>}
            {!wrong && slow && (
              <p className="sbc-step-how" role="status">
                This is taking longer than usual. <code>{APP_KEY}</code> may hold another Slack app’s token: replace its value in Settings › Keys with {created.name}’s, then press <b>Try again</b>.
              </p>
            )}
            {(wrong || slow) && (
              <div className="sbc-step-actions">
                <button type="button" className="sb-btn small" onClick={connectAgain}><Reload width={14} height={14} aria-hidden="true" />Try again</button>
                <a className="sb-btn small quiet" href={l.appToken} target="_blank" rel="noreferrer">Open its tokens in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
              </div>
            )}
          </Step>
        </ol>
      </section>
    )
  }

  if (created?.signin) {
    const l = links(created.appId)
    const signedIn = signedInHere
    // It was signed in before, or the token step couldn't have been done.
    const lost = notSignedIn && (signedOut || !!created.tokenAt)
    const allowed = signedIn || allow === 'granted'
    // Permission to use slack-app-token isn't proof it holds this app's token:
    // a key kept from an earlier app is allowed at once. Only the bridge can
    // tell (it connects only when the token's app is the one signed in), and
    // once it does this card is gone, so step 2 never ticks itself here and
    // its directions stay until Slack connects.
    const appTokenAllowed = appKey === 'granted'
    const current = !signedIn ? 1 : 2
    return (
      <section className="sb-card sbc" aria-labelledby="sbc-made">
        <div className="sbc-head"><h2 id="sbc-made">Finish setting up {created.name}</h2></div>
        <p className="sbc-sub">
          <b>{created.name}</b> now exists in your Slack workspace with everything the bridge needs.
          Add it to Slack and give it one token to switch it on.
        </p>
        <IconNote created={created} />
        <ol className="sbc-steps">
          <Step n={1} title="Add to Slack" done={signedIn} now={current === 1}>
            {lost && <p className="sbc-msg bad" role="alert" style={{ margin: 0 }}>{created.name}’s Slack sign-in ended before it connected. Add it to Slack again to carry on.</p>}
            <p className="sbc-step-how">Press <b>Add to Slack</b>, pick your workspace and press <b>Allow</b>.{mine && signin.paste ? ' Then paste the address of the page that can’t load back here.' : ''} That installs {created.name} and signs the bridge in, with no bot token to copy.</p>
            {current === 1 && allowed && mine && (
              <div className="sbc-step-actions">
                <AddToSlack token={token} signin={signin} scopes={needs.scopes} small />
              </div>
            )}
            {/* Möbius usually allows the sign-in by itself (its details came
                straight from Slack); only when it asks does this show. */}
            {!allowed && SIGNIN_WORDS[allow] && <p className="sbc-msg bad" role="alert">{SIGNIN_WORDS[allow]}</p>}
            {!allowed && allow === 'gone' && <p className="sbc-msg bad" role="alert">{signinGone(created.name)}</p>}
            {!allowed && allow && allow !== 'gone' && <div className="sbc-step-actions">
              <button type="button" className="sb-btn small" onClick={() => askToSignIn(created.signin)} disabled={allowing}>
                <Key width={14} height={14} aria-hidden="true" />{allowing ? 'Asking…' : allow === 'pending' ? 'Check again' : 'Allow sign-in'}
              </button>
            </div>}
            {!allowed && <KeySpot name={created.signin} />}
          </Step>
          {/* Its title shows from the start; what to do, and Möbius's paste
              field, only once Add to Slack is done. */}
          <Step n={2} title="Add its app-level token" done={false} now={current === 2}>
            {signedIn && <>
            <TokenWalkthrough appId={appId} />
            <div className="sbc-step-actions">
              <a className="sb-btn small quiet" href={l.appToken} target="_blank" rel="noreferrer">Create app-level token in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
              <Recheck states={[appKey]} asking={asking} onAddTokens={onAddTokens} />
            </div>
            <TokenWords name={APP_KEY} state={appKey} />
            <KeyCardSpot name={APP_KEY} busy={appKey === 'pending'} pending={appKey === 'pending'} onClosed={onReadTokens} />
            {/* Allowed: the bridge connects on its own once the token is this
                app's, and then greets whoever pressed Add to Slack in a direct
                message (greet_installer). */}
            {appTokenAllowed && (
              <p className="sbc-step-how" role="status">
                Möbius for Slack may use <code>{APP_KEY}</code>. Waiting for Slack to connect {created.name}; it will message you in Slack when setup is done.
                If it doesn’t within a few minutes, <code>{APP_KEY}</code> may still hold another Slack app’s token: replace its value in Settings › Keys with {created.name}’s.
              </p>
            )}
            </>}
          </Step>
          <Step n={3} title={CONFIRM_STEP} done={false} now={false} />
        </ol>
        <div className="sb-actions">
          <a className="sb-btn quiet" href={l.settings} target="_blank" rel="noreferrer">Open it in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
        </div>
      </section>
    )
  }

  if (created) {
    const l = links(created.appId)
    const tokensIn = keysReady
    const current = !tokensIn ? (asking ? 3 : 1) : 4
    return (
      <section className="sb-card sbc" aria-labelledby="sbc-made">
        <div className="sbc-head"><h2 id="sbc-made">Finish setting up {created.name}</h2></div>
        <p className="sbc-sub">
          <b>{created.name}</b> now exists in your Slack workspace with everything the bridge needs.
          Install it and add its two tokens to switch it on.
        </p>
        <IconNote created={created} />
        <ol className="sbc-steps">
          <Step n={1} title="Install it in Slack" done={tokensIn} now={current === 1}>
            <p className="sbc-step-how">Press <b>Install in Slack</b> and allow it. Then copy the <b>Bot User OAuth Token</b> (<code>xoxb-…</code>) Slack shows on its OAuth &amp; Permissions page.</p>
            <div className="sbc-step-actions">
              <a className="sb-btn small" href={l.install} target="_blank" rel="noreferrer">Install in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
            </div>
          </Step>
          <Step n={2} title="Get its app-level token" done={tokensIn} now={false}>
            <TokenWalkthrough appId={appId} />
            <div className="sbc-step-actions">
              <a className="sb-btn small quiet" href={l.appToken} target="_blank" rel="noreferrer">Create app-level token in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
            </div>
          </Step>
          <Step n={3} title="Add both tokens to Möbius" done={tokensIn} now={current === 3}>
            <p className="sbc-step-how">Paste each one in its box below. If Settings › Keys already holds <code>slack-bot-token</code> or <code>slack-app-token</code> from another Slack app, replace their values there with these new ones.</p>
            {recheckable([keys[BOT_KEY], appKey]) && (
              <div className="sbc-step-actions">
                <Recheck states={[keys[BOT_KEY], appKey]} asking={asking} onAddTokens={onAddTokens} />
              </div>
            )}
            <TokenWords name={BOT_KEY} state={keys[BOT_KEY]} />
            <TokenWords name={APP_KEY} state={appKey} />
            <KeyCardSpot name={BOT_KEY} busy={keys[BOT_KEY] === 'pending'} pending={keys[BOT_KEY] === 'pending'} onClosed={onReadTokens} />
            <KeyCardSpot name={APP_KEY} busy={appKey === 'pending'} pending={appKey === 'pending'} onClosed={onReadTokens} />
          </Step>
          <Step n={4} title={CONFIRM_STEP} done={false} now={false} />
        </ol>
        <div className="sb-actions">
          <a className="sb-btn quiet" href={l.settings} target="_blank" rel="noreferrer">Open it in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
        </div>
      </section>
    )
  }

  // Create stays off until the token is allowed and Slack takes it; this says why.
  const tokenBad = typeof tokenCheck === 'object' || tokenCheck === 'renewing'
  const tokenReady = cfg === 'granted' && (tokenCheck === 'ok' || tokenCheck === 'unknown')
  // A token just pasted here: the form keeps its how-to until Slack has
  // answered, then changes once, to the ready form or to what is wrong.
  const verifying = cfg === 'granted' && cfgSaved && (tokenCheck === '' || tokenCheck === 'checking')
  const showHowTo = cfg !== 'granted' || tokenBad || verifying
  // Paused, declined or unreadable: no paste box shows, so getting a new token
  // (the walkthrough and its video) isn't the next step; Settings or Check again is.
  // Create stays off until Check again reads the new answer, so that is the
  // press these name. This line is also why Create is off: the line under the
  // buttons stays empty rather than saying it again. Both lines are live
  // regions, and only a change inside one already on the page is announced, so
  // they stay mounted and are empty when they have nothing to say.
  const recovery = cfg === 'denied' ? <>You declined Möbius for Slack’s use of it. Allow it in Settings › Keys › <code>{CONFIG_KEY}</code>, then press <b>Check again</b>.</>
    : cfg === 'paused' ? <>Möbius for Slack’s use of it is paused. Switch it back on in Settings › Keys › <code>{CONFIG_KEY}</code>, then press <b>Check again</b>.</>
    : cfg === 'error' ? <>Möbius couldn’t ask your key vault about it. Press <b>Check again</b>.</>
    : null
  const offWhy = tokenReady || recovery ? ''
    : cfg === '' ? 'Checking for your configuration token…'
    : cfg === 'pending' ? 'Create turns on once you paste your configuration token above.'
    : tokenCheck === 'renewing' ? FRESH_WORDS.waiting
    : tokenBad ? `${tokenCheck.bad} Paste a fresh one to turn Create on.`
    : 'Checking your configuration token with Slack…'

  return (
    <section className="sb-card sbc" aria-labelledby="sbc-title">
      <div className="sbc-head"><h2 id="sbc-title">Create new app</h2></div>
      <label className="sbc-field">
        <span className="sbc-label">App name</span>
        <input className="sbc-input" value={name} onChange={(e) => { setName(e.target.value); if (phase === 'checked') setPhase('idle') }}
          placeholder="e.g. Mobius" maxLength={NAME_MAX} autoComplete="off" enterKeyHint="done" required aria-required="true"
          aria-invalid={!!problem} aria-describedby="sbc-name-hint" />
        <span className="sbc-hint" id="sbc-name-hint">{problem || 'The name people @mention in Slack.'}</span>
      </label>
      {/* Once the token is allowed the how-to goes; it comes back only if Slack refuses it. */}
      {showHowTo && <p className="sbc-label" style={{ margin: '0 0 6px' }}>Creating uses a Slack configuration token</p>}
      <p className="sbc-token sbc-recovery" id="sbc-recovery" role="status">{recovery}</p>
      {showHowTo && !recovery && (
        <div className="sbc-howto">
          <Walkthrough appId={appId} video={CONFIG_TOKEN_VIDEO}>
            <p className="sbc-token">
              Press <b>Get configuration token in Slack</b>. Under <b>Your App Configuration Tokens</b> press <b>Generate Token</b> for your workspace and copy the <b>Access Token</b> (it starts with <code>xoxe.xoxp-</code>). {cfg === 'granted' ? <>Then press <b>Create</b>.</> : <>Paste it in the box below, then press <b>Create</b>.</>}
            </p>
          </Walkthrough>
          <div className="sbc-step-actions">
            <a className="sb-btn small quiet" href={CONFIG_TOKEN_PAGE} target="_blank" rel="noreferrer">Get configuration token in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
          </div>
        </div>
      )}
      {!orphanOpen && <KeyCardSpot name={CONFIG_KEY} onClosed={checkConfigKey} pending={cfg === 'pending'}
        busy={cfg === 'pending' || verifying || tokenCheck === 'renewing' || phase === 'renewing'} />}
      {cfgSaved && tokenReady && !message && (
        <p className="sbc-msg ok" role="status">Möbius for Slack may use your configuration token now. Press Create.</p>
      )}
      {message && (
        <p className={`sbc-msg ${phase === 'error' ? 'bad' : phase === 'checked' ? 'ok' : ''}`}
          role={phase === 'error' ? 'alert' : 'status'}>{message}</p>
      )}
      {orphan && phase === 'error' && (
        <DeleteApp token={token} app={orphan} setup label={`Delete ${orphan.name}`} onActive={setOrphanOpen}
          onDeleted={(_id, gone) => { setOrphan(null); setPhase('idle'); setMessage(`${gone ? `Forgot ${orphan.name} here, as you said it’s already deleted in Slack.` : `Deleted ${orphan.name} from Slack.`} Press Create to make it again.`) }} />
      )}
      <div className="sb-actions">
        {orphan && phase === 'error' && (
          <a className="sb-btn quiet" href={links(orphan.id).settings} target="_blank" rel="noreferrer">Open it in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
        )}
        {stale && (
          <button type="button" className="sb-btn" onClick={() => renewThenRun(stale.words, stale.create)} disabled={busy}>
            <Key width={16} height={16} aria-hidden="true" />Paste a fresh token
          </button>
        )}
        {tokenBad && (
          <button type="button" className="sb-btn" onClick={renewToken} disabled={tokenCheck === 'renewing'}>
            <Key width={16} height={16} aria-hidden="true" />Paste a fresh token
          </button>
        )}
        {(cfg === 'error' || cfg === 'denied' || cfg === 'paused') && (
          <button type="button" className="sb-btn quiet" onClick={() => { setCfg(''); checkConfigKey() }}>Check again</button>
        )}
        <button type="button" className={stale || tokenBad ? 'sb-btn quiet' : 'sb-btn'} onClick={() => run(true)}
          disabled={busy || !tokenReady} aria-describedby={recovery ? 'sbc-recovery' : offWhy ? 'sbc-create-why' : undefined}>
          {phase === 'creating' ? <Reload width={16} height={16} className="sbc-spin" aria-hidden="true" /> : null}
          {phase === 'creating' ? 'Creating…' : 'Create'}
        </button>
        {waiting && <button type="button" className="sb-btn quiet" onClick={stopWaiting}>Stop waiting</button>}
      </div>
      <p className={`sbc-hint sbc-why${tokenBad ? ' sbc-why-bad' : ''}`} id="sbc-create-why" role="status">{offWhy}</p>
    </section>
  )
}

// 512×512 JPEG of the Möbius icon; see setIcon.
const ICON_JPEG = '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'
