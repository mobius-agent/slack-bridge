import React, { useCallback, useState } from 'react'
import { Check, ChevronDown, EditPencil, Eye, EyeOff, Lightbulb, Plus, Share, Trash, User } from '@openai/apps-sdk-ui/components/Icon'
import { ago, NOTE_LEVEL } from './Channels.jsx'

// Skills, like an AI coworker's: shared skills are this window's own markdown
// files (skills/shared/<name>.md, front matter: title, when, for), read by the
// bridge job. Every chat it starts sees each skill's name and when line and
// opens the instructions with the read_skill tool. Personal skills are kept by
// the job (published in channels.json as "people", one markdown file each in
// skills/people/); the window deletes one through channels-owner.json, the
// same way as a channel note.
const SHARED_DIR = 'skills/shared'
// Skills learning drafts are added straight away as shared skills (front
// matter "added: automatically", "learned_from" and "learned_in", the
// channel's id). Until the owner presses Share with everyone, which drops the
// "added" and "learned_in" lines, the job gives such a skill only to confined
// chats (Limited and reading along) in that channel; editing keeps the lines.
// Deleting one tells learning not to add it again. Drafts suggested before
// that (skill-drafts.json) can still be answered: the job carries out the
// owner's Add or Dismiss from skill-drafts-owner.json within a minute.
const DRAFTS = 'skill-drafts.json'
const DRAFTS_OWNER = 'skill-drafts-owner.json'
const MAX_BODY = 20000
const AUDIENCE = [['everyone', 'Everyone'], ['full', 'Full access only']]

export const SKILLS_CSS = `
  .sbk-section { display: flex; flex-direction: column; gap: 12px; }
  .sbk-section + .sbk-section { margin-top: 20px; }
  .sbk-tabs { margin-top: 4px; }
  .sbk-section-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .sbk-section-head h2 { font-size: 17px; font-weight: 650; margin: 0 0 4px; }
  .sbk-section-head p { font-size: 13px; color: var(--muted); margin: 0; line-height: 1.45; }
  .sbk-add { position: relative; flex: none; min-height: 32px; padding: 0 12px; border-radius: 8px; border: 1px solid var(--btn-edge, var(--border));
    background: var(--btn-fill, var(--surface-2)); color: var(--text); font: inherit; font-size: 13px; font-weight: 600;
    display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
  .sbk-add:hover:not(:disabled) { background: var(--surface-2); }
  .sbk-add:disabled { cursor: default; opacity: .5; }
  .sbk-add:focus-visible, .sbk-icon-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sbk-list { background: color-mix(in srgb, var(--surface) 45%, var(--bg)); border: 1px solid var(--border); border-radius: 12px; overflow: hidden; }
  .sbk-item { padding: 11px 10px 11px 16px; border-top: 1px solid var(--border-light, var(--border)); }
  .sbk-item:first-child { border-top: 0; }
  .sbk-item.open { background: color-mix(in srgb, var(--text) 3%, transparent); }
  .sbk-item-row { display: flex; gap: 8px; align-items: flex-start; }
  .sbk-main { flex: 1; min-width: 0; }
  .sbk-name { font-size: 14px; font-weight: 500; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    min-height: 20px; overflow-wrap: anywhere; }
  .sbk-desc { font-size: 13px; color: var(--muted); margin-top: 2px; line-height: 1.45; overflow-wrap: anywhere;
    display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .sbk-desc.full { display: block; color: var(--text); }
  .sbk-desc.wrap { display: block; }
  .sbk-meta { font-size: 12.5px; color: var(--muted); margin-top: 4px; line-height: 1.4; }
  .sbk-detail { margin-top: 12px; display: flex; flex-direction: column; gap: 10px; }
  .sbk-label { font-size: 13px; font-weight: 500; color: var(--muted); }
  .sbk-body { font-size: 13.5px; line-height: 1.55; color: var(--text); white-space: pre-wrap; overflow-wrap: anywhere;
    background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; margin: 4px 0 0;
    font-family: inherit; max-height: 360px; overflow: auto; }
  .sbk-icon-btn { position: relative; flex: none; width: 30px; height: 30px; border: 0; border-radius: 8px; background: transparent; color: var(--muted); cursor: pointer; display: grid; place-items: center; margin-top: -3px; }
  .sbk-icon-btn:hover { color: var(--text); background: var(--surface-2); }
  .sbk-icon-btn[aria-expanded="true"] { color: var(--text); }
  .sbk-icon-btn.del:hover { color: var(--danger-text); background: color-mix(in srgb, var(--danger) 10%, transparent); }
  .sbk-icon-btn:disabled { cursor: default; opacity: .5; }
  .sbk-person { display: flex; flex-direction: column; gap: 8px; }
  .sbk-person + .sbk-person { margin-top: 8px; }
  .sbk-person-toggle { font: inherit; color: var(--text); background: transparent; border: 0; cursor: pointer;
    display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 10px 0 6px; margin-left: -6px;
    border-radius: 10px; text-align: left; overflow-wrap: anywhere; }
  .sbk-person-toggle:hover { background: var(--surface-2); }
  .sbk-person-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sbk-chevron { flex: none; color: var(--muted); transition: transform .15s ease; }
  .sbk-person-toggle[aria-expanded="false"] .sbk-chevron { transform: rotate(-90deg); }
  .sbk-list[hidden] { display: none; }
  .sbk-person-name { margin: 0; font-size: 14.5px; font-weight: 650; display: flex; align-items: center; gap: 8px;
    padding: 0 4px; overflow-wrap: anywhere; }
  .sbk-person-name .sb-pill-count { font-weight: 600; }
  .sbk-text { font-size: 14px; color: var(--text); line-height: 1.5; overflow-wrap: anywhere; }
  .sbk-empty { font-size: 13.5px; color: var(--muted); padding: 18px 20px; line-height: 1.5; margin: 0; }
  .sbk-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .sbk-actions .sb-btn { min-height: 32px; font-size: 13px; padding: 0 12px; }
  .sbk-actions .sb-btn.danger, .sbk-confirm .sb-btn.danger { background: var(--danger-fill, var(--danger)); color: #fff; }
  .sbk-form { border: 1px solid var(--border); background: var(--surface); border-radius: 14px; padding: 16px;
    display: flex; flex-direction: column; gap: 12px; }
  .sbk-item .sbk-form { background: transparent; border: 0; padding: 4px 8px 4px 0; }
  .sbk-field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 600; color: var(--text); }
  .sbk-field small { font-weight: 400; color: var(--muted); font-size: 12px; }
  .sbk-field input, .sbk-field textarea { font: inherit; font-size: 16px; font-weight: 400; color: var(--text); background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 7px 11px; min-height: 38px; }
  .sbk-field textarea { min-height: 140px; resize: vertical; line-height: 1.45;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; }
  .sbk-field input:focus-visible, .sbk-field textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
  .sbk-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .sbk-form .sbk-actions { justify-content: flex-end; }
  .sbk-confirm { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap;
    padding: 10px 12px; border-radius: 10px; font-size: 13px;
    background: color-mix(in srgb, var(--danger) 8%, transparent); color: var(--text); }
  .sbk-confirm .sb-btn { min-height: 40px; font-size: 14px; }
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
    learnedFrom: meta.learned_from || '',
    learnedIn: meta.learned_in || '',
    auto: meta.added === 'automatically',
    body: body.trim(),
  }
}

function oneLine(value) {
  return String(value || '').replace(/\s+/g, ' ').trim()
}

export function skillMarkdown({ title, when, audience, learnedFrom, learnedIn, auto, body }) {
  return ['---', `title: ${oneLine(title)}`, ...(oneLine(when) ? [`when: ${oneLine(when)}`] : []),
    `for: ${audience}`, ...(oneLine(learnedFrom) ? [`learned_from: ${oneLine(learnedFrom)}`] : []),
    ...(auto ? [`learned_in: ${oneLine(learnedIn)}`, 'added: automatically'] : []), '---', '', body.trim(), ''].join('\n')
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
      const files = listing.entries.filter((e) => e.type !== 'directory' && e.name.endsWith('.md'))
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
      const saved = { name, title: oneLine(draft.title), when: oneLine(draft.when), for: draft.audience,
        learnedFrom: oneLine(draft.learnedFrom), learnedIn: oneLine(draft.learnedIn), auto: !!draft.auto, body: draft.body.trim() }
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
    <section className="sbk-section" aria-labelledby="sbk-suggested">
      <div className="sbk-section-head">
        <div>
          <h2 id="sbk-suggested">Suggested from your channels</h2>
          <p>Ways of working learning spotted before skills were added automatically. Add or dismiss each one.</p>
        </div>
      </div>
      <div className="sbk-list">
        {waiting.map((d) => {
          const decided = drafts.decisions[d.id]
          return (
            <div className="sbk-item" key={d.id}>
              <div className="sbk-name"><Lightbulb width={14} height={14} aria-hidden="true" />{d.title}</div>
              <div className="sbk-desc">{d.when || oneLine(d.body)}</div>
              <div className="sbk-meta">Learned from {d.where}</div>
              <div className="sbk-actions" style={{ marginTop: 10 }}>
                {decided ? (
                  <span className="sbk-meta" role="status">{decided === 'add' ? 'Adding…' : 'Dismissing…'}</span>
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
          )
        })}
      </div>
    </section>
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
    if (ready) onSave({ name: initial.name, title, when, audience, learnedFrom: initial.learnedFrom, learnedIn: initial.learnedIn, auto: initial.auto, body })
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
          <span className="sbc-opt-hint">Full access only keeps it from Limited, reading along and tickets.</span>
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
  // The shared skill shown in full (the eye button), and the one whose Delete
  // was pressed: it asks once before deleting.
  const [open, setOpen] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [tab, setTab] = useState('shared')
  // People whose personal skills are folded away; everyone starts open.
  const [folded, setFolded] = useState([])
  const foldPerson = (person) => setFolded((f) => (f.includes(person) ? f.filter((p) => p !== person) : [...f, person]))
  const personal = Object.entries(channels.people || {})
    .flatMap(([id, p]) => (p.skills || [])
      .filter((s) => !channels.choices.deleted_notes.includes(s.id))
      .map((s) => ({ ...s, uid: id, person: p.name || id })))
    .sort((a, b) => a.person.localeCompare(b.person) || a.uid.localeCompare(b.uid) || (b.at || 0) - (a.at || 0))
  // One heading per person (by Slack id, so two people with one name stay
  // apart), their skills listed under it, so the name isn't repeated on every row.
  const byPerson = []
  for (const s of personal) {
    const last = byPerson[byPerson.length - 1]
    if (last && last.uid === s.uid) last.skills.push(s)
    else byPerson.push({ uid: s.uid, person: s.person, skills: [s] })
  }

  const close = () => { setEditing(null); setSharing(null) }
  const save = async (draft) => {
    if (await shared.save(draft)) {
      if (sharing) await channels.deleteNote(sharing)
      close()
    }
  }
  const shareSkill = (skill) => {
    const words = oneLine(skill.text).split(' ')
    setSharing(skill.id)
    setOpen(null)
    setTab('shared')
    setEditing({ title: words.slice(0, 6).join(' ').replace(/[.,:;]$/, '') + (words.length > 6 ? '…' : ''), body: skill.text, for: 'everyone' })
  }
  const tabs = [['shared', 'Shared skills', shared.loaded ? shared.skills.length : null], ['personal', 'Personal skills', personal.length]]
  const toggle = (name) => { setConfirming(null); setOpen(open === name ? null : name) }
  const newForm = editing && !editing.name

  return (
    <>
      <div className="sb-pills sbk-tabs" role="tablist" aria-label="Skills">
        {tabs.map(([id, label, count]) => (
          <button key={id} type="button" role="tab" id={`sbk-tab-${id}`} className="sb-pill"
            aria-selected={tab === id} aria-controls={`sbk-panel-${id}`} onClick={() => setTab(id)}>
            {label}{count != null && <span className="sb-pill-count">{count}</span>}
          </button>
        ))}
      </div>
      {tab === 'shared' && drafts && <Suggested drafts={drafts} />}
      {tab === 'shared' && <section className="sbk-section" role="tabpanel" id="sbk-panel-shared" aria-labelledby="sbk-tab-shared">
        <div className="sbk-section-head">
          <div>
            <p>Your team’s playbook, available to everyone who uses the bot in this workspace.</p>
          </div>
          {!editing && (
            <button type="button" className="sbk-add" onClick={() => { setOpen(null); setEditing({}) }} disabled={!shared.loaded}>
              <Plus width={14} height={14} aria-hidden="true" />New skill
            </button>
          )}
        </div>
        {newForm && (
          <SkillForm key={sharing || 'new'} initial={editing} busy={shared.busy} onSave={save} onCancel={close} />
        )}
        <div className="sbk-list">
          {shared.skills.length === 0 && (
            <p className="sbk-empty">
              {shared.loaded ? 'No shared skills yet. Add your team’s conventions, like how tickets are written or which repo is which.' : 'Loading…'}
            </p>
          )}
          {shared.skills.map((s) => {
            const shown = open === s.name
            if (editing?.name === s.name) {
              return (
                <div className="sbk-item open" key={s.name}>
                  <SkillForm initial={editing} busy={shared.busy} onSave={save} onCancel={close} />
                </div>
              )
            }
            return (
              <div className={`sbk-item${shown ? ' open' : ''}`} key={s.name}>
                <div className="sbk-item-row">
                  <div className="sbk-main">
                    <div className="sbk-name">
                      {s.name}
                      {s.for === 'full' && <span className="sb-badge warn">Full access only</span>}
                      {s.auto && <span className="sb-badge">Learned · not reviewed</span>}
                    </div>
                    <div className={`sbk-desc${shown ? ' full' : ''}`}>
                      {s.title}{s.when ? `. Use when: ${s.when}` : ''}
                    </div>
                  </div>
                  <button type="button" className="sbk-icon-btn" onClick={() => toggle(s.name)}
                    aria-expanded={shown} aria-controls={`sbk-d-${s.name}`}
                    aria-label={shown ? `Hide ${s.title}` : `View ${s.title}`} title={shown ? 'Hide' : 'View'}>
                    {shown ? <EyeOff width={16} height={16} /> : <Eye width={16} height={16} />}
                  </button>
                </div>
                {shown && (
                  <div className="sbk-detail" id={`sbk-d-${s.name}`}>
                    {s.learnedFrom && (
                      <div className="sbk-meta">
                        Learned from {s.learnedFrom}.{s.auto
                          ? s.learnedIn && s.for !== 'full'
                            ? ' Until you share it, only Limited chats and reading along in that channel use it.'
                            : ' Until you share it, no chat uses it.'
                          : ''}
                      </div>
                    )}
                    <div>
                      <span className="sbk-label">Instructions</span>
                      <pre className="sbk-body">{s.body}</pre>
                    </div>
                    {confirming === s.name ? (
                      <div className="sbk-confirm" role="group" aria-label={`Delete ${s.title}?`}>
                        <span>Delete “{s.title}”? The bot stops using it, and it can’t be undone.{s.learnedFrom ? ' Learning is told not to add it again.' : ''}</span>
                        <span className="sbk-actions">
                          <button type="button" className="sb-btn quiet" onClick={() => setConfirming(null)} autoFocus>Cancel</button>
                          <button type="button" className="sb-btn danger" disabled={shared.busy}
                            onClick={async () => { await shared.remove(s.name); setConfirming(null); setOpen(null) }}>Delete</button>
                        </span>
                      </div>
                    ) : (
                      <div className="sbk-actions">
                        {s.auto && (
                          <button type="button" className="sb-btn" disabled={shared.busy || !!editing}
                            onClick={() => shared.save({ ...s, audience: s.for, auto: false })}>
                            <Check width={14} height={14} aria-hidden="true" />{s.for === 'full' ? 'Share with Full access' : 'Share with everyone'}
                          </button>
                        )}
                        <button type="button" className="sb-btn quiet" disabled={shared.busy || !!editing}
                          onClick={() => { setSharing(null); setEditing(s) }}>
                          <EditPencil width={14} height={14} aria-hidden="true" />Edit
                        </button>
                        <button type="button" className="sb-btn quiet" disabled={shared.busy}
                          onClick={() => setConfirming(s.name)} style={{ color: 'var(--danger-text)' }}>
                          <Trash width={14} height={14} aria-hidden="true" />Delete
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </section>}

      {tab === 'personal' && <section className="sbk-section" role="tabpanel" id="sbk-panel-personal" aria-labelledby="sbk-tab-personal">
        <div className="sbk-section-head">
          <div>
            <p>What each person asked the bot to remember about working with them. Only chats they start see these.</p>
          </div>
        </div>
        {personal.length === 0 && (
          <div className="sbk-list">
            <p className="sbk-empty">
              Nobody has any yet. When someone tells the bot “always…” or “remember that I…”, it saves a
              personal skill that follows them into every chat they start.
            </p>
          </div>
        )}
        {byPerson.map(({ uid, person, skills }, i) => (
          <div className="sbk-person" key={uid}>
            <h3 className="sbk-person-name">
              <button type="button" className="sbk-person-toggle" aria-expanded={!folded.includes(uid)}
                aria-controls={`sbk-p-${i}`} onClick={() => foldPerson(uid)}>
                <ChevronDown className="sbk-chevron" width={14} height={14} aria-hidden="true" />
                <User width={14} height={14} aria-hidden="true" />{person}
                <span className="sb-pill-count" aria-label={`${skills.length} skills`}>{skills.length}</span>
              </button>
            </h3>
            <div className="sbk-list" id={`sbk-p-${i}`} hidden={folded.includes(uid)}>
              {skills.map((s) => (
                <div className="sbk-item" key={s.id}>
                  <div className="sbk-item-row">
                    <div className="sbk-main">
                      <div className="sbk-text">{s.text}</div>
                      <div className="sbk-meta">
                        {NOTE_LEVEL[s.level] || NOTE_LEVEL.watching}{s.dm_only ? ' · direct messages only' : ''} · {ago(s.at)}
                      </div>
                    </div>
                    <button type="button" className="sbk-icon-btn" disabled={channels.busy || shared.busy || !shared.loaded || !!editing}
                      onClick={() => shareSkill(s)} aria-label={`Share with everyone: ${s.text}`} title="Share with everyone">
                      <Share width={16} height={16} />
                    </button>
                    <button type="button" className="sbk-icon-btn del" disabled={channels.busy}
                      onClick={() => channels.deleteNote(s.id)} aria-label={`Delete: ${s.text}`} title="Delete">
                      <Trash width={16} height={16} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </section>}
      {(shared.error || channels.error || drafts?.error) && (
        <p className="sbp-error" role="alert">{shared.error || channels.error || drafts?.error}</p>
      )}
    </>
  )
}
