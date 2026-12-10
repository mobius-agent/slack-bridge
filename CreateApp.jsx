import React, { useEffect, useState } from 'react'
import { CheckCircleFilled, ExternalLink, Key, Plus, Reload } from '@openai/apps-sdk-ui/components/Icon'
import { CONFIG_KEY, Problem, askForConfigKey, configRequest, slackCall } from './SlackApp.jsx'
import { AddToSlack, LOCAL_RETURN, SIGNIN_FILE, askForSignin, keepHeader, nextSignin, signinRedirect } from './SignIn.jsx'

// Create new app: makes the bridge's own Slack app in one step through
// Slack's app manifest API, the way Slack Bot Maker creates its bots from
// its "Möbius agent" template, then walks the owner through installing it
// and adding its two tokens. The manifest carries everything the bridge
// needs, so SlackApp.jsx's check finds nothing missing afterwards.
//
// The configuration token stays in the key vault: the window borrows it for
// exactly apps.manifest.validate and apps.manifest.create.
//
// On a Möbius that can finish a Slack sign-in itself (SignIn.jsx), the app is
// made for Add to Slack instead of a pasted bot token: the vault keeps its
// client id and secret from Slack's answer, the owner approves that key once
// and signs it in. Only the app-level token is still pasted. Without an HTTPS
// address the app returns to SignIn.jsx's LOCAL_RETURN, and the owner pastes
// the address Slack's tab ends on.

const CREATED = 'created-app.json' // { appId, name, at, replacing?, signin?, previous?, keepFailed? }: the app made here, until it connects
const SAVED = 'slack-app.json' // SlackApp.jsx's remembered app id
const CONFIG_TOKEN_PAGE = 'https://api.slack.com/apps'
const COLOR = '#4A154B'
const NAME_MAX = 35

const CREATE_REQUEST = configRequest(['validate', 'create'],
  'Creates the Slack Bridge app in your Slack workspace through Slack\'s app manifest API.')

export const CREATE_APP_CSS = `
  .sbc-head { display: flex; align-items: center; gap: 12px; margin-bottom: 6px; }
  .sbc-head h2 { margin: 0; }
  .sbc-sub { color: var(--muted); font-size: 14px; line-height: 1.5; margin: 0 0 16px; }
  .sbc-field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 14px; max-width: 420px; }
  .sbc-label { font-size: 13px; font-weight: 600; color: var(--muted); }
  .sbc-input { min-height: 44px; border-radius: 12px; border: 1px solid var(--border); background: var(--bg);
    color: var(--text); font: inherit; font-size: 16px; padding: 10px 12px; width: 100%; }
  .sbc-input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sbc-hint { font-size: 13px; color: var(--muted); line-height: 1.5; margin: 0; }
  .sbc-msg { font-size: 14px; line-height: 1.5; margin: 12px 0 0; }
  .sbc-msg.bad { color: var(--danger-text); }
  .sbc-msg.ok { color: var(--green-text); }
  .sbc-gets { margin: 0 0 14px; }
  .sbc-gets > summary { cursor: pointer; min-height: 40px; display: flex; align-items: center; font-size: 14px;
    font-weight: 600; border-radius: 8px; }
  .sbc-gets > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sbc-gets ul { margin: 4px 0 0; padding-left: 20px; font-size: 13.5px; line-height: 1.6; }
  .sbc-gets code, .sbc-steps code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12.5px;
    padding: 1px 6px; border-radius: 6px; background: var(--surface-2); }
  .sbc-token { margin: 0 0 4px; padding-left: 20px; display: flex; flex-direction: column; gap: 6px;
    font-size: 14px; line-height: 1.5; }
  .sbc-token a, .sbc-hint a { color: var(--accent-text); }
  .sbc a.sb-btn { text-decoration: none; }
  .sbc .sb-btn:disabled { opacity: .55; cursor: default; }
  .sbc .sb-btn.small { min-height: 40px; padding: 0 14px; font-size: 14px; }
  .sbc-steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column;
    border: 1px solid var(--border); border-radius: 14px; background: var(--bg); overflow: hidden; }
  .sbc-step { display: flex; gap: 14px; padding: 14px 16px; border-top: 1px solid var(--border); }
  .sbc-step:first-child { border-top: 0; }
  .sbc-step.later { opacity: .6; }
  .sbc-num { width: 28px; height: 28px; border-radius: 50%; flex: none; display: grid; place-items: center;
    font-size: 13px; font-weight: 700; background: var(--surface-2); color: var(--muted); margin-top: 1px; }
  .sbc-step.now .sbc-num { background: var(--accent-fill); color: var(--accent-fg); }
  .sbc-step.done .sbc-num { background: none; color: var(--green); }
  .sbc-step-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
  .sbc-step-title { font-size: 14.5px; font-weight: 650; line-height: 1.35; }
  .sbc-step-how { font-size: 13.5px; color: var(--muted); line-height: 1.5; margin: 0; }
  .sbc-step-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .sbc-hidden { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .sbc-fold > summary { cursor: pointer; min-height: 44px; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    font-size: 15px; font-weight: 650; list-style: none; border-radius: 8px; }
  .sbc-fold > summary::-webkit-details-marker { display: none; }
  .sbc-fold > summary span { font-weight: 400; font-size: 13.5px; color: var(--muted); }
  .sbc-fold > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sbc-fold[open] > summary { margin-bottom: 10px; }
  .sbs-msg { flex-basis: 100%; }
  .sbs-msg.bad { color: var(--danger-text); }
  .sbs-paste { flex-basis: 100%; display: flex; flex-direction: column; gap: 8px; max-width: 520px; }
  .sbs-paste-row { display: flex; gap: 8px; align-items: center; }
  .sbs-paste-row .sbc-input { flex: 1; min-width: 0; }
  .sbs-paste-row .sb-btn.small { min-height: 44px; }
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

const links = (appId) => ({
  install: `https://api.slack.com/apps/${appId}/install-on-team`,
  appToken: `https://api.slack.com/apps/${appId}/general`,
  settings: `https://api.slack.com/apps/${appId}`,
})

function Step({ n, title, done, now, children }) {
  return (
    <li className={`sbc-step ${done ? 'done' : now ? 'now' : 'later'}`} aria-current={now && !done ? 'step' : undefined}>
      <span className="sbc-num" aria-hidden="true">{done ? <CheckCircleFilled width={24} height={24} /> : n}</span>
      <div className="sbc-step-body">
        <div className="sbc-step-title">{title}<span className="sbc-hidden">{done ? ' — done' : ''}</span></div>
        {!done && children}
      </div>
    </li>
  )
}

const SIGNIN_WORDS = {
  denied: 'You declined Slack Bridge’s sign-in. Allow it in Möbius Settings › Keys, then press Allow again.',
  paused: 'Slack Bridge’s sign-in is paused. Switch it back on in Möbius Settings › Keys.',
  error: 'Möbius couldn’t reach your key vault. Try again in a moment.',
}

// keysReady: the bot's key (pasted token or Add to Slack sign-in) and the
// app-level token are allowed; connected: the bridge answers in Slack.
// signin: SignIn.jsx useBotSignin; appKey: the app-level token's request status;
// liveKey: the key the bridge's bot answers with, from its status.
export function CreateApp({ token, needs, keysReady, connected, asking, onAddTokens, signin, appKey, liveKey }) {
  const [name, setName] = useState('Möbius')
  const [phase, setPhase] = useState('idle') // idle | checking | creating | needs-key | checked | error
  const [message, setMessage] = useState('')
  const [created, setCreated] = useState(null) // { appId, name, at, replacing?, signin?, keepFailed? }
  const [loaded, setLoaded] = useState(false)
  // Add to Slack's return address (LOCAL_RETURN: the owner pastes it back);
  // null: paste tokens as before; undefined: still asking.
  const [redirect, setRedirect] = useState(undefined)
  const [allow, setAllow] = useState('') // the sign-in key's request: granted | pending | denied | paused | error
  const [allowing, setAllowing] = useState(false)

  useEffect(() => {
    window.mobius.storage.get(CREATED)
      .then((saved) => { if (saved?.appId) setCreated(saved) })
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
  const signinKey = created?.signin || ''
  useEffect(() => {
    if (signinKey && signin?.key === signinKey && signin.signedIn === false && !allow) askToSignIn(signinKey)
  }, [signinKey, signin?.key, signin?.signedIn]) // eslint-disable-line react-hooks/exhaustive-deps
  // While the dialog waits on the owner, check now and then whether they allowed it.
  useEffect(() => {
    if (!signinKey || allow !== 'pending') return undefined
    const timer = setInterval(() => { if (window.mobius.visible !== false) askToSignIn(signinKey) }, 8000)
    return () => clearInterval(timer)
  }, [signinKey, allow]) // eslint-disable-line react-hooks/exhaustive-deps

  // Once the bridge answers in Slack the app is set up: forget it, so a
  // later outage never brings the setup steps back. An app made while another
  // was connected (replacing) can't be told apart from it by the status, so
  // its steps stay until the owner hides them.
  useEffect(() => {
    if (!connected || !created || created.replacing) return
    setCreated(null)
    window.mobius.storage.set(CREATED, null).catch(() => {})
  }, [connected, created])

  const problem = nameProblem(name)
  const busy = phase === 'checking' || phase === 'creating'

  // Borrowing the configuration token first asks the owner to allow it.
  async function allowed() {
    const status = await askForConfigKey(token, CREATE_REQUEST)
    if (status === 'granted') return true
    setPhase('needs-key')
    setMessage(status === 'denied'
      ? `You declined Slack Bridge’s use of your Slack configuration token. Allow it in Settings › Keys › ${CONFIG_KEY}, then try again.`
      : status === 'paused'
        ? `Slack Bridge’s use of your Slack configuration token is paused. Switch it back on in Settings › Keys › ${CONFIG_KEY}.`
        : 'Allow Slack Bridge to use your Slack configuration token in the dialog (paste it there if it’s new), then press the button again.')
    return false
  }

  async function run(create) {
    if (problem) { setPhase('error'); setMessage(problem); return }
    setPhase(create ? 'creating' : 'checking'); setMessage('')
    try {
      if (!(await allowed())) return
      // Asked once on opening; an answer still on its way counts as "paste tokens".
      const redirectUri = redirect || null
      const manifest = JSON.stringify(bridgeManifest(name, needs, redirectUri))
      await slackCall(token, CONFIG_KEY, 'apps.manifest.validate', { manifest })
      if (!create) { setPhase('checked'); setMessage('Slack is happy with these settings.'); return }
      let kept = null
      let refused = null
      // Never the key the bridge answers with: keeping again would sign it out.
      const next = redirectUri ? nextSignin(await window.mobius.storage.get(SIGNIN_FILE).catch(() => null), liveKey) : null
      const result = await slackCall(token, CONFIG_KEY, 'apps.manifest.create', { manifest }, redirectUri ? {
        headers: { 'X-Vault-Keep': keepHeader(next.keep) },
        onHeaders: (h) => { kept = h.get('X-Vault-Kept'); refused = h.get('X-Vault-Keep-Refused') },
      } : {})
      const entry = { appId: result.app_id, name: name.trim(), at: Date.now(), replacing: connected }
      if (redirectUri && kept) {
        entry.signin = kept
        if (next.previous) entry.previous = next.previous
      }
      // Made to sign in, but the vault didn't keep its client: no way to finish it.
      else if (redirectUri) entry.keepFailed = refused || 'no answer'
      setCreated(entry); setPhase('idle'); setMessage(''); setAllow('')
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
        // The permissions check follows the connected app until the new one takes over.
        if (!connected) await window.mobius.storage.set(SAVED, { appId: result.app_id })
      } catch { /* the steps still show until this window closes */ }
      if (entry.signin) askToSignIn(entry.signin)
    } catch (err) {
      setPhase('error')
      setMessage(err instanceof Problem || err?.message ? err.message : 'Couldn’t reach Slack. Try again.')
    }
  }

  async function startOver() {
    // A sign-in never finished points the bridge nowhere: forget it too, and
    // go back to the sign-in it was replacing, if any.
    const unfinished = created?.signin && signin?.key === created.signin && signin.signedIn !== true
    setCreated(null); setPhase('idle'); setMessage(''); setAllow('')
    try {
      await window.mobius.storage.set(CREATED, null)
      if (unfinished && created.previous) await window.mobius.storage.set(SIGNIN_FILE, created.previous)
      else if (unfinished) await window.mobius.storage.remove(SIGNIN_FILE)
    } catch { /* only a hint */ }
  }

  if (!loaded) return null

  if (created?.keepFailed) {
    const l = links(created.appId)
    return (
      <section className="sb-card sbc" aria-labelledby="sbc-made">
        <div className="sbc-head"><h2 id="sbc-made">{created.name} can’t be finished</h2></div>
        <p className="sbc-sub">
          Slack made <b>{created.name}</b>, but Möbius couldn’t keep the details it needs for Add to Slack
          ({created.keepFailed}). Delete it in Slack (<b>Basic Information › Delete App</b>), then create it again.
        </p>
        <div className="sb-actions">
          <a className="sb-btn quiet" href={l.settings} target="_blank" rel="noreferrer">Open it in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
          <button type="button" className="sb-btn" onClick={startOver}>Create another app</button>
        </div>
      </section>
    )
  }

  if (created?.signin) {
    const l = links(created.appId)
    const replacing = !!created.replacing
    const mine = signin?.key === created.signin
    const signedIn = mine && signin.signedIn === true
    const allowed = signedIn || allow === 'granted'
    const appTokenIn = !replacing && appKey === 'granted'
    const live = !replacing && connected
    const current = !allowed ? 1 : !signedIn ? 2 : replacing || !appTokenIn ? 3 : !live ? 4 : 0
    return (
      <section className="sb-card sbc" aria-labelledby="sbc-made">
        <div className="sbc-head"><h2 id="sbc-made">Finish setting up {created.name}</h2></div>
        <p className="sbc-sub">
          <b>{created.name}</b> now exists in your Slack workspace with everything the bridge needs.
          Allow it, add it to Slack and give it one token to switch it on.
        </p>
        <ol className="sbc-steps">
          <Step n={1} title="Allow Slack Bridge to sign in" done={allowed} now={current === 1}>
            <p className="sbc-step-how">Möbius asks you in a dialog over this window. Its details came straight from Slack, so there’s nothing to paste.</p>
            {SIGNIN_WORDS[allow] && <p className="sbc-msg bad" role="alert">{SIGNIN_WORDS[allow]}</p>}
            <div className="sbc-step-actions">
              <button type="button" className="sb-btn small" onClick={() => askToSignIn(created.signin)} disabled={allowing}>
                <Key width={16} height={16} aria-hidden="true" />{allowing ? 'Asking…' : allow === 'pending' ? 'Check again' : 'Allow'}
              </button>
            </div>
          </Step>
          <Step n={2} title="Add to Slack" done={signedIn} now={current === 2}>
            <p className="sbc-step-how">Press <b>Add to Slack</b>, pick your workspace and press <b>Allow</b>.{mine && signin.paste ? ' Then paste the address of the page that can’t load back here.' : ''} That installs {created.name} and signs the bridge in, with no bot token to copy.</p>
            {current === 2 && mine && (
              <div className="sbc-step-actions">
                <AddToSlack token={token} signin={signin} scopes={needs.scopes} small />
              </div>
            )}
          </Step>
          <Step n={3} title="Add its app-level token" done={appTokenIn} now={current === 3}>
            <p className="sbc-step-how">Press <b>Get token in Slack</b>. Under <b>App-Level Tokens</b> press <b>Generate Token and Scopes</b>, add <code>connections:write</code> and generate. Copy the <code>xapp-…</code> token.</p>
            {replacing ? (
              <p className="sbc-step-how">Then in Möbius <b>Settings › Keys</b>, replace the value of <code>slack-app-token</code> with it. The bridge moves to {created.name} the next time its connection refreshes, within two hours.</p>
            ) : (
              <p className="sbc-step-how">Then press <b>Add app-level token</b>. Möbius asks you to allow it, and that’s where you paste it. If Settings › Keys already holds <code>slack-app-token</code> from another Slack app, replace its value there.</p>
            )}
            <div className="sbc-step-actions">
              <a className="sb-btn small quiet" href={l.appToken} target="_blank" rel="noreferrer">Get token in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
              {!replacing && (
                <button type="button" className="sb-btn small" onClick={onAddTokens} disabled={asking}>
                  <Key width={16} height={16} aria-hidden="true" />{asking ? 'Asking…' : 'Add app-level token'}
                </button>
              )}
            </div>
          </Step>
          <Step n={4} title="Connect" done={live} now={current === 4}>
            <p className="sbc-step-how">The bridge connects within a minute or two of the token being allowed. Then invite it to channels in Slack with <code>/invite @{created.name}</code>, or send it a direct message.</p>
          </Step>
        </ol>
        <div className="sb-actions">
          <a className="sb-btn quiet" href={l.settings} target="_blank" rel="noreferrer">Open it in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
          <button type="button" className="sb-btn quiet" onClick={startOver}>{replacing ? 'Hide these steps' : 'Create another app'}</button>
        </div>
      </section>
    )
  }

  if (created) {
    const l = links(created.appId)
    // While another app is connected, its tokens say nothing about the new one.
    const replacing = !!created.replacing
    const tokensIn = !replacing && keysReady
    const live = !replacing && connected
    const current = !tokensIn ? (asking ? 3 : 1) : !live ? 4 : 0
    return (
      <section className="sb-card sbc" aria-labelledby="sbc-made">
        <div className="sbc-head"><h2 id="sbc-made">Finish setting up {created.name}</h2></div>
        <p className="sbc-sub">
          <b>{created.name}</b> now exists in your Slack workspace with everything the bridge needs.
          Install it and add its two tokens to switch it on.
        </p>
        <ol className="sbc-steps">
          <Step n={1} title="Install it in Slack" done={tokensIn} now={current === 1}>
            <p className="sbc-step-how">Press <b>Install in Slack</b> and allow it. Then copy the <b>Bot User OAuth Token</b> (<code>xoxb-…</code>) Slack shows on its OAuth &amp; Permissions page.</p>
            <div className="sbc-step-actions">
              <a className="sb-btn small" href={l.install} target="_blank" rel="noreferrer">Install in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
            </div>
          </Step>
          <Step n={2} title="Get its app-level token" done={tokensIn} now={false}>
            <p className="sbc-step-how">Press <b>Get token in Slack</b>. Under <b>App-Level Tokens</b> press <b>Generate Token and Scopes</b>, add <code>connections:write</code> and generate. Copy the <code>xapp-…</code> token.</p>
            <div className="sbc-step-actions">
              <a className="sb-btn small quiet" href={l.appToken} target="_blank" rel="noreferrer">Get token in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
            </div>
          </Step>
          <Step n={3} title="Add both tokens to Möbius" done={tokensIn} now={current === 3}>
            {replacing ? (
              <p className="sbc-step-how">The bridge already has tokens from your current Slack app. In Möbius <b>Settings › Keys</b>, replace the values of <code>slack-bot-token</code> and <code>slack-app-token</code> with the new <code>xoxb-…</code> and <code>xapp-…</code> tokens. Within a minute the bridge reconnects as {created.name}.</p>
            ) : (
              <p className="sbc-step-how">Press <b>Add Slack tokens</b>. Möbius asks you to allow each one, and that’s where you paste it. If Settings › Keys already holds <code>slack-bot-token</code> or <code>slack-app-token</code> from another Slack app, replace their values there with these new ones.</p>
            )}
            {!replacing && <div className="sbc-step-actions">
              <button type="button" className="sb-btn small" onClick={onAddTokens} disabled={asking}>
                <Key width={16} height={16} aria-hidden="true" />{asking ? 'Asking…' : 'Add Slack tokens'}
              </button>
            </div>}
          </Step>
          <Step n={4} title="Connect" done={live} now={current === 4}>
            <p className="sbc-step-how">The bridge connects within a minute of the tokens being allowed. Then invite it to channels in Slack with <code>/invite @{created.name}</code>, or send it a direct message.</p>
          </Step>
        </ol>
        <div className="sb-actions">
          <a className="sb-btn quiet" href={l.settings} target="_blank" rel="noreferrer">Open it in Slack<ExternalLink width={14} height={14} aria-hidden="true" /></a>
          <button type="button" className="sb-btn quiet" onClick={startOver}>{replacing ? 'Hide these steps' : 'Create another app'}</button>
        </div>
      </section>
    )
  }

  const intro = connected ? (
    <p className="sbc-sub">
      The bridge is already connected to a Slack app. Create a new one only to replace it: Möbius makes it
      in one step, already set up, and the bridge moves to it once you swap in its tokens. Your current app
      stays in Slack until you delete it there.
    </p>
  ) : (
    <p className="sbc-sub">
      No Slack app yet? Möbius creates the bridge’s app in your Slack workspace in one step, already set up:
      Socket Mode, Interactivity, the Messages tab, and every permission and event below.
    </p>
  )
  // Only where Add to Slack is available: the one setting that can't be undone.
  const oneClick = redirect ? (
    <p className="sbc-hint" style={{ margin: '0 0 14px' }}>
      {redirect === LOCAL_RETURN
        ? 'You then add it to Slack from here, with no bot token to copy: Slack ends on a page that can’t load, and you paste its address back. '
        : 'You then add it to Slack with one click, with no bot token to copy. '}
      It renews its Slack token by itself, which Slack can’t switch off for that app later.
    </p>
  ) : null
  // A plain function, not a component, so typing never remounts the field.
  const wrap = (children) => (connected
    ? (
      <details className="sb-card sbc sbc-fold">
        <summary><Plus width={18} height={18} aria-hidden="true" />Create new app<span>replaces the connected one</span></summary>
        {children}
      </details>
    )
    : (
      <section className="sb-card sbc" aria-labelledby="sbc-title">
        <div className="sbc-head"><h2 id="sbc-title">Create new app</h2></div>
        {children}
      </section>
    ))

  return wrap(
    <>
      {intro}
      {oneClick}
      <label className="sbc-field">
        <span className="sbc-label">App name</span>
        <input className="sbc-input" value={name} onChange={(e) => { setName(e.target.value); if (phase === 'checked') setPhase('idle') }}
          placeholder="e.g. Möbius" maxLength={NAME_MAX} autoComplete="off" enterKeyHint="done" required aria-required="true"
          aria-invalid={!!problem} aria-describedby="sbc-name-hint" />
        <span className="sbc-hint" id="sbc-name-hint">{problem || 'The name people @mention in Slack.'}</span>
      </label>
      <details className="sbc-gets">
        <summary>What it gets ({needs.scopes.length} permissions, {needs.events.length} events)</summary>
        <ul>
          {needs.scopes.map((s) => <li key={s}>Permission <code>{s}</code></li>)}
          {needs.events.map((e) => <li key={e}>Event <code>{e}</code></li>)}
        </ul>
      </details>
      <p className="sbc-label" style={{ margin: '0 0 6px' }}>Creating uses a Slack configuration token</p>
      <ol className="sbc-token">
        <li>Open <a href={CONFIG_TOKEN_PAGE} target="_blank" rel="noreferrer">Slack’s apps page</a>, scroll to <b>Your App Configuration Tokens</b> and press <b>Generate Token</b> for your workspace.</li>
        <li>Copy the <b>Access Token</b> (it starts with <code>xoxe.xoxp-</code>), then press <b>Create in Slack</b>. Möbius asks you to allow it, and that’s where you paste it.</li>
      </ol>
      <p className="sbc-hint">It stays in your Möbius key vault and is only sent to slack.com. If Slack Bot Maker is connected to this workspace, the same token works. They last 12 hours.</p>
      {message && (
        <p className={`sbc-msg ${phase === 'error' ? 'bad' : phase === 'checked' ? 'ok' : ''}`}
          role={phase === 'error' ? 'alert' : 'status'}>{message}</p>
      )}
      <div className="sb-actions">
        <button type="button" className="sb-btn" onClick={() => run(true)} disabled={busy}>
          {phase === 'creating' ? <Reload width={18} height={18} className="sbc-spin" aria-hidden="true" /> : <Plus width={18} height={18} aria-hidden="true" />}
          {phase === 'creating' ? 'Creating…' : 'Create in Slack'}
        </button>
        <button type="button" className="sb-btn quiet" onClick={() => run(false)} disabled={busy}>
          {phase === 'checking' ? 'Checking…' : 'Check with Slack'}
        </button>
      </div>
    </>,
  )
}
