import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, MinusCircle, UserLock } from '@openai/apps-sdk-ui/components/Icon'

// Access is decided per person. The bridge job writes requests.json (people
// who tried the bot); this window writes only access.json (the owner's
// decisions), so the two never overwrite each other. The job reads
// access.json for every message, so a decision applies to the very next one.
// Each allowed person has a level: "limited" (Möbius confines their chats to
// web and Review Bot, and they may ask the owner to approve one task at a time, which then runs once with full access) or "full" (runs as the
// owner). New people start Limited; people allowed before levels existed have
// no level and keep Full. Until 0.11.0 asking was a level of its own, "ask";
// it reads as Limited now.
// Every member of the bot's own workspace may use it at Limited without
// asking; the job lists who did under "members", and they appear in the same
// People list as everyone else, at Limited, so the owner can raise or block them.
const ACCESS = 'access.json'
const REQUESTS = 'requests.json'

export const PEOPLE_CSS = `
  .sbp-group + .sbp-group { margin-top: 18px; }
  .sbp-label { font-size: 12.5px; font-weight: 650; color: var(--muted); text-transform: uppercase;
    letter-spacing: .04em; margin: 0 0 4px; display: flex; align-items: center; gap: 8px; }
  .sbp-count { min-width: 20px; height: 20px; padding: 0 6px; border-radius: 10px; font-size: 12px;
    display: inline-grid; place-items: center; background: var(--accent-fill); color: var(--accent-fg);
    letter-spacing: 0; }
  .sbp-person { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-top: 1px solid var(--border); }
  .sbp-person:first-of-type { border-top: 0; }
  .sbp-avatar { width: 32px; height: 32px; border-radius: 50%; flex: none; display: grid; place-items: center;
    background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent-text);
    font-size: 13px; font-weight: 650; }
  .sbp-request .sbp-avatar { background: color-mix(in srgb, var(--warning) 18%, transparent); color: var(--warning-text); }
  .sbp-blocked .sbp-avatar { background: var(--surface-2); color: var(--muted); }
  .sbp-main { flex: 1; min-width: 0; }
  .sbp-name { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sbp-meta { font-size: 12.5px; color: var(--muted); }
  .sbp-actions { display: flex; gap: 6px; flex: none; }
  .sbp-btn { min-height: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--border);
    background: transparent; color: var(--text); font: inherit; font-size: 13.5px; font-weight: 600;
    cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .sbp-btn.allow { background: var(--accent-fill); border-color: transparent; color: var(--accent-fg); }
  .sbp-btn.allow:hover { background: var(--accent-fill-hover); }
  .sbp-btn.block:hover { color: var(--danger-text); border-color: color-mix(in srgb, var(--danger) 40%, var(--border)); }
  .sbp-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sbp-btn:disabled { opacity: .5; cursor: default; }
  .sbp-seg { display: inline-flex; border: 1px solid var(--border); border-radius: 10px; padding: 2px; gap: 2px; }
  .sbp-seg button { min-height: 40px; padding: 0 12px; border: 0; border-radius: 8px; background: transparent;
    color: var(--muted); font: inherit; font-size: 13.5px; font-weight: 600; cursor: pointer; }
  .sbp-seg button[aria-pressed="true"] { background: var(--surface-2); color: var(--text); }
  .sbp-seg button.full[aria-pressed="true"] { background: color-mix(in srgb, var(--warning) 18%, transparent);
    color: var(--warning-text); }
  .sbp-seg button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sbp-seg button:disabled { cursor: default; }
  .sbp-empty { display: flex; gap: 10px; align-items: flex-start; padding: 12px; border-radius: 12px;
    background: color-mix(in srgb, var(--warning) 10%, transparent); font-size: 14px; line-height: 1.45; }
  .sbp-toggle { flex: none; width: 52px; height: 44px; border: 0; padding: 0; background: transparent;
    cursor: pointer; display: grid; place-items: center; }
  .sbp-toggle .track { width: 44px; height: 26px; border-radius: 13px; background: var(--surface-2);
    border: 1px solid var(--border); position: relative; transition: background .15s; }
  .sbp-toggle .knob { position: absolute; top: 2px; left: 2px; width: 20px; height: 20px; border-radius: 50%;
    background: var(--text); opacity: .55; transition: transform .15s, opacity .15s; }
  .sbp-toggle[aria-checked="true"] .track { background: var(--accent-fill); border-color: transparent; }
  .sbp-toggle[aria-checked="true"] .knob { transform: translateX(18px); background: var(--accent-fg); opacity: 1; }
  .sbp-toggle:focus-visible .track { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sbp-toggle:disabled { cursor: default; opacity: .6; }
  @media (prefers-reduced-motion: reduce) { .sbp-toggle .track, .sbp-toggle .knob { transition: none; } }
  .sbp-error { color: var(--danger-text); font-size: 13px; margin-top: 8px; }
  @media (max-width: 520px) { .sbp-person { flex-wrap: wrap; }
    .sbp-actions { width: 100%; justify-content: flex-end; flex-wrap: wrap; } }
  @media (max-width: 420px) { .sbp-btn span { display: none; } .sbp-btn { padding: 0 12px; }
    .sbp-seg button { padding: 0 9px; } .sbp-btn.text span { display: inline; } }
`

function initials(name) {
  return (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()
}

function ago(seconds) {
  if (!seconds) return ''
  const diff = Math.max(0, Date.now() / 1000 - seconds)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (diff < 3600) return rtf.format(-Math.max(1, Math.round(diff / 60)), 'minute')
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour')
  return rtf.format(-Math.round(diff / 86400), 'day')
}

function normalize(saved) {
  // Version 0.2.0 kept the allowed people under "people".
  const allowed = saved?.allowed || saved?.people || []
  return {
    allowed: Array.isArray(allowed) ? allowed : [],
    blocked: Array.isArray(saved?.blocked) ? saved.blocked : [],
  }
}

export const LEVEL_TEXT = {
  limited: 'Limited · web, PR reviews, more with your OK',
  full: 'Full access · runs as you',
}
// Every person in the list has the same switch, with their current level pressed.
const LEVELS = [['limited', 'Limited'], ['full', 'Full']]

// Allowed before levels existed means full access, as it was then.
export function levelOf(p) {
  return p.level === 'limited' || p.level === 'ask' ? 'limited' : 'full'
}

function entry(p, level) {
  return { id: p.id, name: p.name || p.id, handle: p.handle || '', level }
}

// One list of everyone who can use the bot: people saved by name, plus workspace
// members who used it at Limited without being saved. Sorted by name so a
// person keeps their place when their level changes.
export function roster(allowed, members, blocked = []) {
  const saved = new Set([...allowed, ...blocked].map((p) => p.id))
  const byId = new Map(members.map((m) => [m.id, m]))
  return [
    ...allowed.map((p) => ({ ...p, level: levelOf(p), saved: true, seen: byId.get(p.id) })),
    ...members.filter((m) => !saved.has(m.id)).map((m) => ({ ...m, level: 'limited', saved: false, seen: m })),
  ].sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }))
}

export function usePeople() {
  const [access, setAccess] = useState({ allowed: [], blocked: [] })
  const [requests, setRequests] = useState([])
  const [members, setMembers] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const reload = useCallback(async () => {
    try {
      const [saved, asked] = await Promise.all([
        window.mobius.storage.get(ACCESS),
        window.mobius.storage.get(REQUESTS),
      ])
      setAccess(normalize(saved))
      setRequests(Array.isArray(asked?.requests) ? asked.requests : [])
      setMembers(Array.isArray(asked?.members) ? asked.members : [])
    } catch {
      setError('Couldn’t load who has access. Try again in a moment.')
    }
  }, [])

  useEffect(() => { reload() }, [reload])

  const save = useCallback(async (next) => {
    setBusy(true)
    setError('')
    const previous = access
    setAccess(next)
    try {
      await window.mobius.storage.set(ACCESS, { ...next, updated_at: Date.now() })
    } catch {
      setAccess(previous)
      setError('Couldn’t save that. Nothing was changed.')
    }
    setBusy(false)
  }, [access])

  const others = useCallback((list, person) => list.filter((p) => p.id !== person.id), [])

  // Allowing someone starts them Limited; the owner raises them on purpose.
  // verdict is 'allow' (Limited), 'full' (raising a workspace member), or 'block'.
  const decide = useCallback((person, verdict) => save({
    ...access,
    allowed: verdict === 'block'
      ? others(access.allowed, person)
      : [...others(access.allowed, person), entry(person, verdict === 'allow' ? 'limited' : verdict)],
    blocked: verdict === 'block'
      ? [...others(access.blocked, person), entry(person)] : others(access.blocked, person),
  }), [access, others, save])

  // Keeps the person's place in the list.
  const setLevel = useCallback((person, level) => save({
    ...access,
    allowed: access.allowed.map((p) => (p.id === person.id ? entry(p, level) : p)),
  }), [access, save])

  const decided = useMemo(
    () => new Set([...access.allowed, ...access.blocked].map((p) => p.id)), [access])
  const pending = useMemo(
    () => requests.filter((r) => !decided.has(r.id)).sort((a, b) => (b.last_at || 0) - (a.last_at || 0)),
    [requests, decided])
  const people = useMemo(() => roster(access.allowed, members, access.blocked), [access, members])

  // A workspace member nobody saved yet is at Limited; raising them saves
  // them by name. Picking the level they already have changes nothing.
  const choose = useCallback((person, level) => {
    if (person.level === level) return
    if (person.saved) setLevel(person, level)
    else decide(person, level === 'limited' ? 'allow' : level)
  }, [decide, setLevel])

  return { ...access, pending, people, decide, choose, busy, reload, error }
}

function Row({ person, kind, children, meta }) {
  return (
    <div className={`sbp-person sbp-${kind}`}>
      <span className="sbp-avatar" aria-hidden="true">{initials(person.name)}</span>
      <div className="sbp-main">
        <div className="sbp-name">{person.name}</div>
        <div className="sbp-meta">{meta}</div>
      </div>
      <div className="sbp-actions">{children}</div>
    </div>
  )
}

function seenText(p) {
  if (!p.seen) return ''
  const when = ago(p.seen.last_at)
  const where = p.seen.where || 'Slack'
  return p.seen.via === 'button'
    ? ` · pressed a button they can’t use ${when} in ${where}`
    : ` · last wrote ${when} in ${where}`
}

export function People({ state }) {
  const { blocked, pending, people, decide, choose, busy, error } = state
  const handle = (p) => (p.handle ? `@${p.handle}` : p.id)

  const allowBtn = (p) => (
    <button type="button" className="sbp-btn allow" disabled={busy} onClick={() => decide(p, 'allow')}
      aria-label={`Allow ${p.name}`}>
      <Check width={16} height={16} /><span>Allow</span>
    </button>
  )
  const blockBtn = (p) => (
    <button type="button" className="sbp-btn block" disabled={busy} onClick={() => decide(p, 'block')}
      aria-label={`Block ${p.name}`}>
      <MinusCircle width={16} height={16} /><span>Block</span>
    </button>
  )

  return (
    <>
      {pending.length > 0 && (
        <div className="sbp-group" aria-label="Access requests">
          <p className="sbp-label">Requests from outside your workspace <span className="sbp-count">{pending.length}</span></p>
          {pending.map((r) => (
            <Row key={r.id} person={r} kind="request"
              meta={`${handle(r)} · tried ${r.count > 1 ? `${r.count} times, last ` : ''}${ago(r.last_at)} in ${r.where || 'Slack'}`}>
              {allowBtn(r)}{blockBtn(r)}
            </Row>
          ))}
        </div>
      )}

      <div className="sbp-group" aria-label="People">
        <p className="sbp-label">People</p>
        {people.length === 0 ? (
          <div className="sbp-empty">
            <UserLock width={20} height={20} aria-hidden="true" />
            <span>Everyone in your workspace can use the bot at Limited. People show up here once they’ve used it, so you can give them Full or block them.</span>
          </div>
        ) : people.map((p) => (
          <Row key={p.id} person={p} kind="allowed" meta={`${handle(p)} · ${LEVEL_TEXT[p.level]}${seenText(p)}`}>
            <div className="sbp-seg" role="group" aria-label={`What ${p.name} can do`}>
              {LEVELS.map(([level, label]) => (
                <button key={level} type="button" className={level} disabled={busy}
                  aria-pressed={p.level === level} onClick={() => choose(p, level)}>
                  {label}
                </button>
              ))}
            </div>
            {blockBtn(p)}
          </Row>
        ))}
      </div>

      {blocked.length > 0 && (
        <div className="sbp-group" aria-label="Blocked people">
          <p className="sbp-label">Blocked</p>
          {blocked.map((p) => (
            <Row key={p.id} person={p} kind="blocked" meta={`${handle(p)} · gets no access and no new requests`}>
              {allowBtn(p)}
            </Row>
          ))}
        </div>
      )}
      {error && <p className="sbp-error" role="alert">{error}</p>}
    </>
  )
}
