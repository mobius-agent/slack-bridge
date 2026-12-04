import React, { useCallback, useState } from 'react'
import { EditPencil, Lightbulb, Plus, Share, Trash, User } from '@openai/apps-sdk-ui/components/Icon'
import { ago, NOTE_LEVEL } from './Channels.jsx'

// Skills, like an AI coworker's: shared skills are this window's own markdown
// files (skills/shared/<name>.md, front matter: title, when, for), read by the
// bridge job. Every chat it starts sees each skill's name and when line and
// opens the instructions with the read_skill tool. Personal skills are kept by
// the job (published in channels.json as "people", one markdown file each in
// skills/people/); the window deletes one through channels-owner.json, the
// same way as a channel note.
const SHARED_DIR = 'skills/shared'
// Skills learning suggested: the job publishes them (skill-drafts.json) and
// carries out the owner's Add or Dismiss from skill-drafts-owner.json within
// a minute, the same way as an Add skill or Dismiss press in Slack.
const DRAFTS = 'skill-drafts.json'
const DRAFTS_OWNER = 'skill-drafts-owner.json'
const MAX_BODY = 20000
const AUDIENCE = [['everyone', 'Everyone'], ['full', 'Full access only']]

export const SKILLS_CSS = `
  .sbk-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 16px 0 4px; }
  .sbk-head:first-child { margin-top: 0; }
  .sbk-head .sbc-label { margin: 0; }
  .sbk-add { min-height: 36px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--border);
    background: transparent; color: var(--accent-text); font: inherit; font-size: 13.5px; font-weight: 600;
    display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .sbk-add:hover:not(:disabled) { background: var(--surface-2); }
  .sbk-add:disabled { cursor: default; opacity: .5; }
  .sbk-add:focus-visible, .sbk-icon-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sbk-skill { padding: 12px 0; border-top: 1px solid var(--border); display: flex; gap: 8px; align-items: flex-start; }
  .sbk-skill:first-of-type { border-top: 0; }
  .sbk-main { flex: 1; min-width: 0; }
  .sbk-title { font-size: 14px; font-weight: 600; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .sbk-when { font-size: 12.5px; color: var(--muted); margin-top: 2px; line-height: 1.4; }
  .sbk-body { font-size: 13px; color: var(--text); margin-top: 6px; line-height: 1.45; white-space: pre-wrap;
    display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  .sbk-icon-btn { flex: none; width: 44px; height: 36px; border: 0; border-radius: 8px; background: transparent;
    color: var(--muted); cursor: pointer; display: grid; place-items: center; }
  .sbk-icon-btn:hover { color: var(--text); background: var(--surface-2); }
  .sbk-icon-btn.del:hover { color: var(--danger-text); background: color-mix(in srgb, var(--danger) 10%, transparent); }
  .sbk-icon-btn:disabled { cursor: default; opacity: .5; }
  .sbk-empty { font-size: 13px; color: var(--muted); padding: 8px 0; line-height: 1.45; }
  .sbk-form { border: 1px solid var(--border); background: var(--surface-2); border-radius: 12px; padding: 14px;
    display: flex; flex-direction: column; gap: 12px; margin: 8px 0; }
  .sbk-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 600; color: var(--text); }
  .sbk-field small { font-weight: 400; color: var(--muted); font-size: 12px; }
  .sbk-field input, .sbk-field textarea { font: inherit; font-size: 16px; font-weight: 400; color: var(--text);
    background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; min-height: 44px; }
  .sbk-field textarea { min-height: 140px; resize: vertical; line-height: 1.45;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; }
  .sbk-field input:focus-visible, .sbk-field textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
  .sbk-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .sbk-actions { display: flex; gap: 8px; justify-content: flex-end; }
  .sbk-person { padding: 10px 0; border-top: 1px solid var(--border); }
  .sbk-confirm { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap;
    margin-top: 8px; padding: 10px 12px; border-radius: 10px; font-size: 13px;
    background: color-mix(in srgb, var(--danger) 8%, transparent); color: var(--text); }
  .sbk-confirm .sb-btn { min-height: 40px; font-size: 14px; }
  .sbk-confirm .sb-btn.danger { background: var(--danger); color: #fff; }
  .sbk-person:first-of-type { border-top: 0; }
  .sbk-person .sbc-notes { margin-left: 44px; }
  .sbk-person .sbc-note { align-items: center; }
`

// The same small front-matter reading the bridge job does.
export function parseSkill(name, text) {
  let body = text || ''
  const meta = {}
  const found = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(body)
  if (found) {
    for (const line of found[1].split('\n')) {
      const at = line.indexOf(':')
      if (at > 0) meta[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim().replace(/^["']|["']$/g, '')
    }
    body = body.slice(found[0].length)
  }
  const slug = name.replace(/\.md$/, '')
  return {
    name: slug,
    title: meta.title || slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    when: meta.when || '',
    for: meta.for === 'full' ? 'full' : 'everyone',
    body: body.trim(),
  }
}

function oneLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

export function skillMarkdown({ title, when, audience, body }) {
  return ['---', `title: ${oneLine(title)}`, ...(oneLine(when) ? [`when: ${oneLine(when)}`] : []),
    `for: ${audience}`, '---', '', body.trim(), ''].join('\n')
}

function slugFor(title, taken) {
  const base = oneLine(title).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'skill'
  let slug = base
  for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`
  return slug
}

export function useSharedSkills() {
  const [skills, setSkills] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const store = window.mobius?.storage

  const reload = useCallback(async () => {
    try {
      const listing = await store.listWithStatus(`${SHARED_DIR}/`)
      if (!listing.complete) return // keep what is shown; the next reload tries again
      const files = listing.entries.filter((e) => e.type !== 'dir' && e.name.endsWith('.md'))
      const read = await Promise.all(files.map(async (e) => parseSkill(e.name, await store.getText(`${SHARED_DIR}/${e.name}`))))
      setSkills(read.filter((s) => s.body).sort((a, b) => a.title.localeCompare(b.title)))
      setLoaded(true)
      setError('')
    } catch {
      setError('Couldn’t read the shared skills. They will reload shortly.')
    }
  }, [store])

  const save = useCallback(async (draft) => {
    // A new skill's file name must not match one that exists, which only the
    // loaded list can tell; the buttons that make one wait for it too.
    if (!draft.name && !loaded) {
      setError('The shared skills are still loading. Try again in a moment.')
      return false
    }
    setBusy(true)
    const name = draft.name || slugFor(draft.title, new Set(skills.map((s) => s.name)))
    try {
      await store.setText(`${SHARED_DIR}/${name}.md`, skillMarkdown(draft), { contentType: 'text/markdown;charset=utf-8' })
      const saved = { name, title: oneLine(draft.title), when: oneLine(draft.when), for: draft.audience, body: draft.body.trim() }
      setSkills((now) => [...now.filter((s) => s.name !== name), saved].sort((a, b) => a.title.localeCompare(b.title)))
      setError('')
      setBusy(false)
      return true
    } catch {
      setError('Couldn’t save that skill. Nothing was changed.')
      setBusy(false)
      return false
    }
  }, [loaded, skills, store])

  const remove = useCallback(async (name) => {
    setBusy(true)
    try {
      await store.remove(`${SHARED_DIR}/${name}.md`)
      setSkills((now) => now.filter((s) => s.name !== name))
      setError('')
    } catch {
      setError('Couldn’t delete that skill. Nothing was changed.')
    }
    setBusy(false)
  }, [store])

  return { skills, loaded, error, busy, reload, save, remove }
}

export function useDrafts() {
  const [drafts, setDrafts] = useState([])
  const [decisions, setDecisions] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const store = window.mobius?.storage

  const reload = useCallback(async () => {
    try {
      const [saved, owner] = await Promise.all([store.get(DRAFTS).catch(() => null), store.get(DRAFTS_OWNER).catch(() => null)])
      setDrafts(Array.isArray(saved?.drafts) ? saved.drafts : [])
      setDecisions(owner?.decisions && typeof owner.decisions === 'object' ? owner.decisions : {})
      setError('')
    } catch {
      setError('Couldn’t read the suggested skills. They will reload shortly.')
    }
  }, [store])

  const decide = useCallback(async (id, verdict) => {
    setBusy(true)
    const previous = decisions
    // Only the newest decisions matter: the job settles each draft once.
    const next = Object.fromEntries([...Object.entries(decisions).filter(([k]) => k !== id), [id, verdict]].slice(-200))
    setDecisions(next)
    try {
      await store.set(DRAFTS_OWNER, { decisions: next, updated_at: Date.now() })
      setError('')
    } catch {
      setDecisions(previous)
      setError('Couldn’t save that. Nothing was changed.')
    }
    setBusy(false)
  }, [decisions, store])

  return { drafts, decisions, error, busy, reload, decide }
}

function Suggested({ drafts }) {
  const waiting = drafts.drafts.filter((d) => d.status === 'pending')
  if (!waiting.length) return null
  return (
    <>
      <div className="sbk-head"><p className="sbc-label">Suggested from your channels</p></div>
      {waiting.map((d) => {
        const decided = drafts.decisions[d.id]
        return (
          <div className="sbk-skill" key={d.id}>
            <span className="sbc-icon" aria-hidden="true"><Lightbulb width={18} height={18} /></span>
            <div className="sbk-main">
              <div className="sbk-title">{d.title}</div>
              <div className="sbk-when">
                Learned from {d.where}{d.when ? ` · use when: ${d.when}` : ''}
              </div>
              <div className="sbk-body">{d.body}</div>
              <div className="sbk-actions" style={{ marginTop: 8, justifyContent: 'flex-start' }}>
                {decided ? (
                  <span className="sbk-when" role="status">{decided === 'add' ? 'Adding…' : 'Dismissing…'}</span>
                ) : (
                  <>
                    <button type="button" className="sb-btn" disabled={drafts.busy}
                      onClick={() => drafts.decide(d.id, 'add')}>Add skill</button>
                    <button type="button" className="sb-btn quiet" disabled={drafts.busy}
                      onClick={() => drafts.decide(d.id, 'dismiss')}>Dismiss</button>
                  </>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}

function SkillForm({ initial, busy, onSave, onCancel }) {
  const [title, setTitle] = useState(initial.title || '')
  const [when, setWhen] = useState(initial.when || '')
  const [audience, setAudience] = useState(initial.for || 'everyone')
  const [body, setBody] = useState(initial.body || '')
  const ready = oneLine(title) && body.trim()

  const submit = (event) => {
    event.preventDefault()
    if (ready) onSave({ name: initial.name, title, when, audience, body })
  }

  return (
    <form className="sbk-form" onSubmit={submit} aria-label={initial.name ? `Edit ${initial.title}` : 'New shared skill'}>
      <label className="sbk-field">Name
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} required autoFocus
          autoComplete="off" enterKeyHint="next" placeholder="Kanban tickets" />
      </label>
      <label className="sbk-field">When to use it <small>The bot sees only the name and this line until a request needs the skill, so say when it applies.</small>
        <input value={when} onChange={(e) => setWhen(e.target.value)} maxLength={160}
          autoComplete="off" enterKeyHint="next" placeholder="Creating or changing Kanban cards" />
      </label>
      <label className="sbk-field">Instructions <small>Markdown. What the bot should do or know.</small>
        <textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={MAX_BODY} required
          placeholder={'Put tickets on the Team board.\nStart every title with a verb.'} />
      </label>
      <div className="sbk-row">
        <div className="sbc-opt-text">
          <span id="sbk-aud" className="sbk-field" style={{ display: 'block' }}>Who gets it</span>
          <span className="sbc-opt-hint">Full access only keeps it from Limited and reading along.</span>
        </div>
        <span className="sbc-seg" role="radiogroup" aria-labelledby="sbk-aud">
          {AUDIENCE.map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={audience === value}
              onClick={() => setAudience(value)}>{label}</button>
          ))}
        </span>
      </div>
      <div className="sbk-actions">
        <button type="button" className="sb-btn quiet" onClick={onCancel} disabled={busy}>Cancel</button>
        <button type="submit" className="sb-btn" disabled={busy || !ready}>{busy ? 'Saving…' : 'Save skill'}</button>
      </div>
    </form>
  )
}

export function Skills({ shared, channels, drafts }) {
  // null: no form; {}: a new skill; a skill: editing it. sharing: the personal
  // skill a new shared one is made from, dropped once that is saved.
  const [editing, setEditing] = useState(null)
  const [sharing, setSharing] = useState(null)
  // The shared skill whose Delete was pressed: it asks once before deleting.
  const [confirming, setConfirming] = useState(null)
  const people = Object.entries(channels.people || {})
    .map(([id, p]) => ({ id, name: p.name || id, skills: (p.skills || []).filter((s) => !channels.choices.deleted_notes.includes(s.id)) }))
    .filter((p) => p.skills.length)
    .sort((a, b) => a.name.localeCompare(b.name))

  const close = () => { setEditing(null); setSharing(null) }
  const save = async (draft) => {
    if (await shared.save(draft)) {
      if (sharing) await channels.deleteNote(sharing)
      close()
    }
  }
  const shareSkill = (person, skill) => {
    const words = oneLine(skill.text).split(' ')
    setSharing(skill.id)
    setEditing({ title: words.slice(0, 6).join(' ').replace(/[.,:;]$/, '') + (words.length > 6 ? '…' : ''), body: skill.text, for: 'everyone' })
  }

  return (
    <>
      {drafts && <Suggested drafts={drafts} />}
      <div className="sbk-head">
        <p className="sbc-label">Shared skills</p>
        {!editing && (
          <button type="button" className="sbk-add" onClick={() => setEditing({})} disabled={!shared.loaded}>
            <Plus width={16} height={16} aria-hidden="true" />New skill
          </button>
        )}
      </div>
      {editing && (
        <SkillForm key={editing.name || sharing || 'new'} initial={editing} busy={shared.busy}
          onSave={save} onCancel={close} />
      )}
      {shared.skills.length === 0 && !editing && (
        <p className="sbk-empty">
          {shared.loaded ? 'No shared skills yet. Add your team’s conventions, like how tickets are written or which repo is which.' : 'Loading…'}
        </p>
      )}
      {shared.skills.map((s) => (
        <div className="sbk-skill" key={s.name}>
          <div className="sbk-main">
            <div className="sbk-title">
              {s.title}
              {s.for === 'full' && <span className="sb-badge warn">Full access only</span>}
            </div>
            {s.when && <div className="sbk-when">Use when: {s.when}</div>}
            <div className="sbk-body">{s.body}</div>
            {confirming === s.name && (
              <div className="sbk-confirm" role="group" aria-label={`Delete ${s.title}?`}>
                <span>Delete “{s.title}”? The bot stops using it, and it can’t be undone.</span>
                <span className="sbk-actions">
                  <button type="button" className="sb-btn quiet" onClick={() => setConfirming(null)} autoFocus>Keep</button>
                  <button type="button" className="sb-btn danger" disabled={shared.busy}
                    onClick={async () => { await shared.remove(s.name); setConfirming(null) }}>Delete</button>
                </span>
              </div>
            )}
          </div>
          <button type="button" className="sbk-icon-btn" disabled={shared.busy}
            onClick={() => { setSharing(null); setConfirming(null); setEditing(s) }} aria-label={`Edit ${s.title}`}>
            <EditPencil width={16} height={16} />
          </button>
          <button type="button" className="sbk-icon-btn del" disabled={shared.busy || confirming === s.name}
            onClick={() => setConfirming(s.name)} aria-label={`Delete ${s.title}`}>
            <Trash width={16} height={16} />
          </button>
        </div>
      ))}

      <div className="sbk-head"><p className="sbc-label">Personal skills</p></div>
      {people.length === 0 && (
        <p className="sbk-empty">
          Nobody has any yet. When someone tells the bot “always…” or “remember that I…”, it saves a
          personal skill that follows them into every chat they start.
        </p>
      )}
      {people.map((p) => (
        <div className="sbk-person" key={p.id}>
          <div className="sbc-head">
            <span className="sbc-icon" aria-hidden="true"><User width={18} height={18} /></span>
            <div className="sbc-main">
              <div className="sbc-name">{p.name}</div>
              <div className="sbc-meta">{p.skills.length === 1 ? '1 skill' : `${p.skills.length} skills`}</div>
            </div>
          </div>
          <div className="sbc-notes">
            {p.skills.map((s) => (
              <div className="sbc-note" key={s.id}>
                <span className="sbc-note-text">
                  {s.text}
                  <span className="sbc-note-by">{NOTE_LEVEL[s.level] || NOTE_LEVEL.watching}{s.dm_only ? ' · direct messages only' : ''} · {ago(s.at)}</span>
                </span>
                <button type="button" className="sbk-icon-btn" disabled={channels.busy || shared.busy || !shared.loaded || !!editing}
                  onClick={() => shareSkill(p, s)} aria-label={`Share with everyone: ${s.text}`} title="Share with everyone">
                  <Share width={16} height={16} />
                </button>
                <button type="button" className="sbk-icon-btn del" disabled={channels.busy}
                  onClick={() => channels.deleteNote(s.id)} aria-label={`Delete: ${s.text}`}>
                  <Trash width={16} height={16} />
                </button>
              </div>
            ))}
          </div>
        </div>
      ))}
      {(shared.error || channels.error || drafts?.error) && (
        <p className="sbp-error" role="alert">{shared.error || channels.error || drafts?.error}</p>
      )}
    </>
  )
}
