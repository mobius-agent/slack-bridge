import React, { useCallback, useMemo, useState } from 'react'
import { Chats, Eye, Lock, Notebook, Plus, Tag, Trash } from '@openai/apps-sdk-ui/components/Icon'

// The bridge job writes channels.json (the channels the bot is in, the notes it
// keeps per conversation, and each watched channel's day); this window writes
// only channels-owner.json, the owner's choices: which channels are watched,
// each watched channel's pace, the channels it doesn't learn from
// (learning_off) and which notes were deleted. The job reads it every minute.
const CHANNELS = 'channels.json'
const OWNER = 'channels-owner.json'
// Release posts: the window writes the owner's watches (releases-owner.json:
// a name, a public version URL and a channel each); the job reads it every few
// minutes and writes each watch's live commit and last post (releases.json).
const RELEASES = 'releases.json'
const RELEASES_OWNER = 'releases-owner.json'
// Which chats a note reaches: those at its writer's level or below.
const NOTE_LEVEL = {
  full: 'given to every chat here',
  limited: 'not given to Full chats',
  ask: 'not given to Full chats',   // saved before 0.11.0 by an Ask first chat
  watching: 'only for reading along',
}

export const CHANNELS_CSS = `
  .sbc-list { display: flex; flex-direction: column; }
  .sbc-item { padding: 10px 0; border-top: 1px solid var(--border); }
  .sbc-item:first-child { border-top: 0; }
  .sbc-head { display: flex; align-items: center; gap: 12px; }
  .sbc-icon { flex: none; width: 32px; height: 32px; border-radius: 10px; display: grid; place-items: center;
    background: var(--surface-2); color: var(--muted); }
  .sbc-item.on .sbc-icon { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent-text); }
  .sbc-main { flex: 1; min-width: 0; }
  .sbc-name { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 6px; }
  .sbc-name svg { color: var(--muted); }
  .sbc-meta { font-size: 12.5px; color: var(--muted); line-height: 1.4; margin-top: 2px; }
  .sbc-meta .offered { color: var(--accent-text); }
  .sbc-meta .failed { color: var(--danger-text); }
  .sbc-notes { margin: 6px 0 0 44px; font-size: 13px; }
  .sbc-notes summary { cursor: pointer; min-height: 32px; display: inline-flex; align-items: center; gap: 6px;
    color: var(--accent-text); font-weight: 600; }
  .sbc-notes summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 6px; }
  .sbc-note { display: flex; align-items: flex-start; gap: 8px; padding: 6px 0; border-top: 1px solid var(--border); }
  .sbc-note:first-of-type { border-top: 0; }
  .sbc-note-text { flex: 1; min-width: 0; line-height: 1.45; color: var(--text); }
  .sbc-note-by { display: block; color: var(--muted); font-size: 12px; margin-top: 2px; }
  .sbc-del { flex: none; width: 44px; height: 36px; border: 0; border-radius: 8px; background: transparent;
    color: var(--muted); cursor: pointer; display: grid; place-items: center; }
  .sbc-del:hover { color: var(--danger-text); background: color-mix(in srgb, var(--danger) 10%, transparent); }
  .sbc-del:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sbc-opt { margin: 6px 0 0 44px; display: flex; align-items: center; justify-content: space-between;
    gap: 12px; min-height: 44px; font-size: 13px; color: var(--text); }
  .sbc-opt-text { display: flex; flex-direction: column; min-width: 0; }
  .sbc-opt-hint { font-size: 12px; color: var(--muted); }
  .sbc-opt-hint .failed { color: var(--danger-text); }
  .sbc-seg { display: inline-flex; border: 1px solid var(--border); border-radius: 10px; padding: 2px; gap: 2px; }
  .sbc-seg button { min-height: 32px; min-width: 64px; padding: 0 12px; border: 0; border-radius: 8px;
    background: transparent; color: var(--muted); font: inherit; font-size: 13px; cursor: pointer; }
  .sbc-seg button[aria-checked="true"] { background: var(--accent-fill); color: var(--accent-fg); font-weight: 600; }
  .sbc-seg button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sbc-seg button:disabled { cursor: default; }
  .sbc-rel-form { border: 1px solid var(--border); background: var(--surface-2); border-radius: 12px; padding: 14px;
    display: flex; flex-direction: column; gap: 12px; margin: 8px 0; }
  .sbc-rel-form label { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 600; }
  .sbc-rel-form small { font-weight: 400; color: var(--muted); font-size: 12px; }
  .sbc-rel-form input, .sbc-rel-form select { font: inherit; font-size: 16px; font-weight: 400; color: var(--text);
    background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; min-height: 44px; }
  .sbc-rel-form input:focus-visible, .sbc-rel-form select:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
  .sbc-rel-actions { display: flex; gap: 8px; justify-content: flex-end; }
  .sbc-rel-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 16px 0 4px; }
  .sbc-rel-head .sbc-label { margin: 0; }
  .sbc-add { min-height: 36px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--border);
    background: transparent; color: var(--accent-text); font: inherit; font-size: 13.5px; font-weight: 600;
    display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .sbc-add:hover { background: var(--surface-2); }
  .sbc-add:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sbc-label { font-size: 12.5px; font-weight: 650; color: var(--muted); text-transform: uppercase;
    letter-spacing: .04em; margin: 16px 0 4px; }
`

function ago(seconds) {
  if (!seconds) return ''
  const diff = Math.max(0, Date.now() / 1000 - seconds)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (diff < 3600) return rtf.format(-Math.max(1, Math.round(diff / 60)), 'minute')
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour')
  return rtf.format(-Math.round(diff / 86400), 'day')
}

function plural(n, one, many) {
  return `${n} ${n === 1 ? one : many}`
}

export { ago, NOTE_LEVEL }

export function useChannels() {
  const [data, setData] = useState({ channels: [], notes: {}, people: {}, watch: {}, limits: {}, releases: [], learn: {}, learnLimits: {} })
  const [choices, setChoices] = useState({ watched: [], settings: {}, deleted_notes: [], learning_off: [] })
  const [ownerReleases, setOwnerReleases] = useState([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    try {
      const [saved, owner, releases, releaseChoices] = await Promise.all([
        window.mobius.storage.get(CHANNELS), window.mobius.storage.get(OWNER),
        window.mobius.storage.get(RELEASES).catch(() => null),
        window.mobius.storage.get(RELEASES_OWNER).catch(() => null),
      ])
      setOwnerReleases(Array.isArray(releaseChoices?.watches) ? releaseChoices.watches : [])
      setData({
        channels: Array.isArray(saved?.channels) ? saved.channels : [],
        notes: saved?.notes || {}, people: saved?.people || {}, watch: saved?.watch || {}, limits: saved?.limits || {},
        releases: Array.isArray(releases?.watches) ? releases.watches : [],
        learn: saved?.learn || {}, learnLimits: saved?.learn_limits || {},
        updated: !!saved,
      })
      setChoices({
        watched: Array.isArray(owner?.watched) ? owner.watched : [],
        settings: owner?.settings && typeof owner.settings === 'object' ? owner.settings : {},
        deleted_notes: Array.isArray(owner?.deleted_notes) ? owner.deleted_notes : [],
        learning_off: Array.isArray(owner?.learning_off) ? owner.learning_off : [],
      })
    } catch {
      setError('Couldn’t read the channels. They will reload shortly.')
    }
  }, [])

  const save = useCallback(async (next) => {
    setBusy(true)
    const previous = choices
    setChoices(next)
    try {
      await window.mobius.storage.set(OWNER, { ...next, updated_at: Date.now() })
      setError('')
    } catch {
      setChoices(previous)
      setError('Couldn’t save that. Nothing was changed.')
    }
    setBusy(false)
  }, [choices])

  const setWatched = useCallback((id, on) => save({
    ...choices,
    watched: on ? [...choices.watched.filter((x) => x !== id), id] : choices.watched.filter((x) => x !== id),
  }), [choices, save])

  // Learning is on for every channel unless switched off here.
  const setLearning = useCallback((id, on) => save({
    ...choices,
    learning_off: on ? choices.learning_off.filter((x) => x !== id) : [...choices.learning_off.filter((x) => x !== id), id],
  }), [choices, save])

  // A watched channel's read-along pace: 'relaxed' or 'quick'.
  const setPace = useCallback((id, pace) => save({
    ...choices,
    settings: { ...choices.settings, [id]: { ...(choices.settings[id] || {}), pace } },
  }), [choices, save])

  // Only the newest few hundred deletions matter: the job drops a note once.
  const deleteNote = useCallback((id) => save({
    ...choices, deleted_notes: [...choices.deleted_notes, id].slice(-300),
  }), [choices, save])

  const saveReleases = useCallback(async (watches) => {
    setBusy(true)
    const previous = ownerReleases
    setOwnerReleases(watches)
    try {
      await window.mobius.storage.set(RELEASES_OWNER, { watches, updated_at: Math.floor(Date.now() / 1000) })
      setError('')
      setBusy(false)
      return true
    } catch {
      setOwnerReleases(previous)
      setError('Couldn’t save the release posts. Nothing was changed.')
      setBusy(false)
      return false
    }
  }, [ownerReleases])

  const addRelease = useCallback(({ name, url, channel }) => {
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'site'
    const taken = new Set(ownerReleases.map((w) => w.id))
    let id = base
    for (let i = 2; taken.has(id); i++) id = `${base}-${i}`
    return saveReleases([...ownerReleases, { id, name: name.trim(), url: url.trim(), channel }])
  }, [ownerReleases, saveReleases])

  const removeRelease = useCallback((id) => saveReleases(ownerReleases.filter((w) => w.id !== id)),
    [ownerReleases, saveReleases])

  return { ...data, choices, ownerReleases, error, busy, reload, setWatched, setPace, setLearning, deleteNote, addRelease, removeRelease }
}

function Notes({ notes, onDelete, busy }) {
  if (!notes.length) return null
  return (
    <details className="sbc-notes">
      <summary><Notebook width={16} height={16} aria-hidden="true" />{plural(notes.length, 'note', 'notes')}</summary>
      {notes.map((n) => (
        <div className="sbc-note" key={n.id}>
          <span className="sbc-note-text">
            {n.text}
            <span className="sbc-note-by">
              from {n.by === 'watching' ? 'reading along' : (n.by || 'Slack')}
              {` · ${NOTE_LEVEL[n.level] || NOTE_LEVEL.watching}`} · {ago(n.at)}
            </span>
          </span>
          <button type="button" className="sbc-del" disabled={busy} onClick={() => onDelete(n.id)}
            aria-label={`Delete note: ${n.text}`}>
            <Trash width={16} height={16} />
          </button>
        </div>
      ))}
    </details>
  )
}

function watchLine(w, limits) {
  if (!w || !w.day || w.day !== new Date().toISOString().slice(0, 10)) {
    return <>Reading along. Nothing to look at yet today.</>
  }
  const parts = [`${plural(w.looks || 0, 'look', 'looks')} and ${plural(w.offers || 0, 'offer', 'offers')} today`]
  if (w.offers >= (limits.offers_per_day || 3)) parts.push('done offering for today')
  if (w.review_offers) parts.push(plural(w.review_offers, 'review offer', 'review offers'))
  if (w.looking) parts.push('reading now')
  else if (w.waiting) parts.push(`${plural(w.waiting, 'new message', 'new messages')} waiting`)
  const last = w.last
  return (
    <>
      {parts.join(' · ')}
      {last?.outcome && (
        <>
          {' · last: '}
          <span className={last.outcome === 'offered help' ? 'offered' : last.outcome === 'failed' ? 'failed' : ''}>
            {last.outcome}{last.detail && last.outcome !== 'nothing to add' ? ` (${last.detail})` : ''}
          </span>
          {' '}{ago(last.at)}
        </>
      )}
    </>
  )
}

// What learning keeps, while it is on. A channel shared with another
// organisation adds only skills; a list from an older bridge doesn't say.
function learnKeeps(shared) {
  if (shared === true) return 'Adds Skills only: shared with another organisation · '
  if (shared === false) return 'Saves lasting facts to Memory and adds Skills · '
  return ''
}

function learnLine(l, on, limits, shared) {
  if (!on) return 'Off. What it already saved stays in Memory and Skills.'
  const keeps = learnKeeps(shared)
  const days = limits.backfill_days || 30
  if (!l || !l.read_from) return `${keeps}Starts within a few minutes, reading back ${days} days.`
  if (l.learning) return `${keeps}Reading now.`
  const last = l.last || {}
  const failed = last.outcome === 'failed'
  const outcome = last.outcome ? (
    <span className={failed ? 'failed' : ''}>{last.outcome}{last.detail ? ` (${last.detail})` : ''}</span>
  ) : null
  const lead = l.more ? `Reading back ${days} days` : `Reads new messages about every ${limits.every_hours || 24} hours`
  return (
    <>
      {keeps}{lead}{l.last_run ? <> · last {ago(l.last_run)}</> : null}{outcome && <>: {outcome}</>}
    </>
  )
}

function releaseLine(r) {
  if (r.problem) return <span className="failed">{r.problem}</span>
  if (!r.sha) return <>Starts watching within a few minutes.</>
  const live = `Live on ${r.sha.slice(0, 7)}`
  if (r.last?.sha) return <>{live} · posted {ago(r.posted_at)}</>
  return <>{live} · posts when the next release goes live</>
}

function ReleaseForm({ channels, busy, onAdd, onCancel }) {
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [channel, setChannel] = useState(channels[0]?.id || '')
  const good = /^https:\/\/\S+$/.test(url.trim())
  const ready = name.trim() && good && channel

  const submit = async (event) => {
    event.preventDefault()
    if (ready && await onAdd({ name, url, channel })) onCancel()
  }

  return (
    <form className="sbc-rel-form" onSubmit={submit} aria-label="New release post">
      <label>Name
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus
          autoComplete="off" placeholder="Production" />
      </label>
      <label>Version URL <small>A public https address that answers JSON with the live commit, like /version.</small>
        <input value={url} onChange={(e) => setUrl(e.target.value)} type="url" inputMode="url" required
          autoComplete="off" placeholder="https://example.com/version" aria-invalid={url.trim() !== '' && !good} />
      </label>
      <label>Post in
        <select value={channel} onChange={(e) => setChannel(e.target.value)} required>
          {channels.map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
        </select>
      </label>
      <div className="sbc-rel-actions">
        <button type="button" className="sb-btn quiet" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="sb-btn" disabled={busy || !ready}>{busy ? 'Saving…' : 'Add'}</button>
      </div>
    </form>
  )
}

function Releases({ owned, releases, channels, busy, onAdd, onRemove }) {
  const [adding, setAdding] = useState(false)
  const status = Object.fromEntries(releases.map((r) => [r.id, r]))
  const names = Object.fromEntries(channels.map((c) => [c.id, c.name]))
  return (
    <>
      <div className="sbc-rel-head">
        <p className="sbc-label">Release posts</p>
        {!adding && channels.length > 0 && (
          <button type="button" className="sbc-add" onClick={() => setAdding(true)}>
            <Plus width={16} height={16} aria-hidden="true" />Add
          </button>
        )}
      </div>
      {adding && <ReleaseForm channels={channels} busy={busy} onAdd={onAdd} onCancel={() => setAdding(false)} />}
      {owned.length === 0 && !adding && (
        <p className="sb-empty">Post in a channel whenever a site goes live on a new commit.</p>
      )}
      <div className="sbc-list">
        {owned.map((w) => {
          const r = status[w.id] || {}
          return (
            <div className="sbc-item on" key={w.id}>
              <div className="sbc-head">
                <span className="sbc-icon" aria-hidden="true"><Tag width={18} height={18} /></span>
                <div className="sbc-main">
                  <div className="sbc-name">{w.name} → {names[w.channel] ? `#${names[w.channel]}` : r.where || w.channel}</div>
                  <div className="sbc-meta">{w.paused ? 'Paused' : releaseLine(r)}</div>
                </div>
                <button type="button" className="sbc-del" disabled={busy}
                  onClick={() => onRemove(w.id)} aria-label={`Stop release posts for ${w.name}`}>
                  <Trash width={16} height={16} />
                </button>
              </div>
            </div>
          )
        })}
      </div>
    </>
  )
}

export function Channels({ state }) {
  const { channels, notes, watch, limits, releases, ownerReleases, choices, error, busy, setWatched, setPace,
    setLearning, learn, learnLimits, deleteNote, addRelease, removeRelease, updated } = state
  const deleted = useMemo(() => new Set(choices.deleted_notes), [choices.deleted_notes])
  const notesFor = (id) => (notes[id]?.notes || []).filter((n) => !deleted.has(n.id))
  const listed = new Set(channels.map((c) => c.id))
  const others = Object.keys(notes).filter((id) => !listed.has(id) && notesFor(id).length)

  return (
    <>
      {channels.length === 0 && (
        <p className="sb-empty">
          {updated ? 'The bot isn’t in any channels yet. Invite it with /invite in Slack.'
            : 'The channel list appears within a few minutes of the bridge connecting.'}
        </p>
      )}
      <div className="sbc-list">
        {channels.map((c) => {
          const on = choices.watched.includes(c.id)
          const pace = choices.settings[c.id]?.pace === 'quick' ? 'quick' : 'relaxed'
          const list = notesFor(c.id)
          const label = `Read along in #${c.name}`
          const learning = !choices.learning_off.includes(c.id)
          return (
            <div className={`sbc-item ${on ? 'on' : ''}`} key={c.id}>
              <div className="sbc-head">
                <span className="sbc-icon" aria-hidden="true">
                  {on ? <Eye width={18} height={18} /> : <Chats width={18} height={18} />}
                </span>
                <div className="sbc-main">
                  <div className="sbc-name">
                    #{c.name}{c.private && <Lock width={14} height={14} aria-label="private channel" />}
                  </div>
                  <div className="sbc-meta">
                    {on ? watchLine(watch[c.id], limits) : 'Answers when asked'}
                  </div>
                </div>
                <button type="button" role="switch" className="sbp-toggle" aria-checked={on}
                  aria-label={label} disabled={busy} onClick={() => setWatched(c.id, !on)}>
                  <span className="track"><span className="knob" /></span>
                </button>
              </div>
              {on && (
                <div className="sbc-opt">
                  <span className="sbc-opt-text">
                    <span id={`sbc-pace-${c.id}`}>Read-along pace</span>
                    <span className="sbc-opt-hint">
                      {pace === 'quick' ? 'After 2 quiet minutes, every 5 min at most'
                        : 'After 10 quiet minutes, every 30 min at most'}
                    </span>
                  </span>
                  <span className="sbc-seg" role="radiogroup" aria-labelledby={`sbc-pace-${c.id}`}>
                    {[['relaxed', 'Relaxed'], ['quick', 'Quick']].map(([value, label]) => (
                      <button key={value} type="button" role="radio" aria-checked={pace === value}
                        disabled={busy} onClick={() => pace !== value && setPace(c.id, value)}>
                        {label}
                      </button>
                    ))}
                  </span>
                </div>
              )}
              <div className="sbc-opt">
                <span className="sbc-opt-text">
                  <span id={`sbc-learn-${c.id}`}>Learn from this channel</span>
                  <span className="sbc-opt-hint">{learnLine(learn[c.id], learning, learnLimits, c.shared)}</span>
                </span>
                <button type="button" role="switch" className="sbp-toggle" aria-checked={learning}
                  aria-labelledby={`sbc-learn-${c.id}`} disabled={busy} onClick={() => setLearning(c.id, !learning)}>
                  <span className="track"><span className="knob" /></span>
                </button>
              </div>
              <Notes notes={list} onDelete={deleteNote} busy={busy} />
            </div>
          )
        })}
      </div>
      <Releases owned={ownerReleases} releases={releases} channels={channels} busy={busy}
        onAdd={addRelease} onRemove={removeRelease} />
      {others.length > 0 && (
        <>
          <p className="sbc-label">Other conversations</p>
          <div className="sbc-list">
            {others.map((id) => (
              <div className="sbc-item" key={id}>
                <div className="sbc-head">
                  <span className="sbc-icon" aria-hidden="true"><Notebook width={18} height={18} /></span>
                  <div className="sbc-main">
                    <div className="sbc-name">{notes[id].where || id}</div>
                  </div>
                </div>
                <Notes notes={notesFor(id)} onDelete={deleteNote} busy={busy} />
              </div>
            ))}
          </div>
        </>
      )}
      {error && <p className="sbp-error" role="alert">{error}</p>}
    </>
  )
}
