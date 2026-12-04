import React, { useCallback, useMemo, useState } from 'react'
import { BookOpen, EditPencil, Lock, Trash } from '@openai/apps-sdk-ui/components/Icon'

// The knowledge base the bridge job keeps from the channels it learns in: one
// markdown file per page, knowledge/<channel id>/<name>.md (front matter:
// title, summary, channel_name, private, updated). The job writes them; this
// window reads them and lets the owner edit or delete one. A learning run
// opens a page again before changing it, so an edit here is what it builds on.
const DIR = 'knowledge'

export const KNOWLEDGE_CSS = `
  .sbn-group { padding: 10px 0; border-top: 1px solid var(--border); }
  .sbn-group:first-of-type { border-top: 0; }
  .sbn-pages { margin: 4px 0 0 44px; }
  .sbn-page { border-top: 1px solid var(--border); }
  .sbn-page:first-child { border-top: 0; }
  .sbn-page summary { cursor: pointer; list-style: none; padding: 8px 0; min-height: 44px; display: flex;
    flex-direction: column; justify-content: center; gap: 2px; }
  .sbn-page summary::-webkit-details-marker { display: none; }
  .sbn-page summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 6px; }
  .sbn-title { font-size: 14px; font-weight: 600; color: var(--text); }
  .sbn-summary { font-size: 12.5px; color: var(--muted); line-height: 1.4; }
  .sbn-body { font-size: 13px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text);
    padding: 2px 0 8px; }
  .sbn-body a { color: var(--accent-text); }
  .sbn-tools { display: flex; gap: 4px; justify-content: flex-end; padding-bottom: 8px; }
  .sbn-edit { display: flex; flex-direction: column; gap: 8px; padding-bottom: 10px; }
  .sbn-edit textarea { font: inherit; font-size: 16px; line-height: 1.45; color: var(--text); background: var(--bg);
    border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; min-height: 180px; resize: vertical;
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  .sbn-edit textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 0; }
`

// The same reading the bridge does (knowledge.parse_page).
export function parsePage(channel, file, text) {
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
  const name = file.replace(/\.md$/, '')
  return {
    name, channel, file,
    channel_name: meta.channel_name || channel,
    private: (meta.private || '').toLowerCase() !== 'false',
    title: meta.title || name.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase()),
    summary: meta.summary || '',
    updated: meta.updated || '',
    body: body.trim(),
  }
}

const oneLine = (value) => String(value || '').replace(/\s+/g, ' ').trim()

export function pageMarkdown(page) {
  return ['---', `title: ${oneLine(page.title)}`, `summary: ${oneLine(page.summary)}`,
    `channel_name: ${oneLine(page.channel_name)}`, `private: ${page.private ? 'true' : 'false'}`,
    `updated: ${page.updated || ''}`, '---', '', page.body.trim(), ''].join('\n')
}

// Pages link their sources as [date](https://…slack.com/archives/…); only
// https links become links, everything else stays text.
function Rich({ text }) {
  const parts = []
  const link = /\[([^\]\n]+)\]\((https:\/\/[^)\s]+)\)/g
  let at = 0
  for (let m = link.exec(text); m; m = link.exec(text)) {
    if (m.index > at) parts.push(text.slice(at, m.index))
    parts.push(<a key={m.index} href={m[2]} target="_blank" rel="noopener noreferrer">{m[1]}</a>)
    at = m.index + m[0].length
  }
  if (at < text.length) parts.push(text.slice(at))
  return <div className="sbn-body">{parts}</div>
}

export function useKnowledge() {
  const [pages, setPages] = useState([])
  const [loaded, setLoaded] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const store = window.mobius?.storage

  const reload = useCallback(async () => {
    try {
      const top = await store.listWithStatus(`${DIR}/`)
      if (!top.complete) return
      const folders = top.entries.filter((e) => e.type === 'directory')
      const found = []
      for (const folder of folders) {
        const listing = await store.listWithStatus(`${DIR}/${folder.name}/`)
        if (!listing.complete) return
        const files = listing.entries.filter((e) => e.type !== 'directory' && e.name.endsWith('.md'))
        const read = await Promise.all(files.map(async (e) =>
          parsePage(folder.name, e.name, await store.getText(`${DIR}/${folder.name}/${e.name}`))))
        found.push(...read.filter((p) => p.body))
      }
      setPages(found)
      setLoaded(true)
      setError('')
    } catch {
      setError('Couldn’t read the knowledge base. It will reload shortly.')
    }
  }, [store])

  const save = useCallback(async (page, body) => {
    setBusy(true)
    const next = { ...page, body: body.trim(), updated: new Date().toISOString().slice(0, 10) }
    try {
      await store.setText(`${DIR}/${page.channel}/${page.file}`, pageMarkdown(next), { contentType: 'text/markdown;charset=utf-8' })
      setPages((now) => now.map((p) => (p.channel === page.channel && p.file === page.file ? next : p)))
      setError('')
      setBusy(false)
      return true
    } catch {
      setError('Couldn’t save that page. Nothing was changed.')
      setBusy(false)
      return false
    }
  }, [store])

  const remove = useCallback(async (page) => {
    setBusy(true)
    try {
      await store.remove(`${DIR}/${page.channel}/${page.file}`)
      setPages((now) => now.filter((p) => !(p.channel === page.channel && p.file === page.file)))
      setError('')
    } catch {
      setError('Couldn’t delete that page. Nothing was changed.')
    }
    setBusy(false)
  }, [store])

  return { pages, loaded, error, busy, reload, save, remove }
}

function Page({ page, busy, onSave, onRemove }) {
  const [editing, setEditing] = useState(null)
  const [confirming, setConfirming] = useState(false)
  return (
    <details className="sbn-page">
      <summary>
        <span className="sbn-title">{page.title}</span>
        <span className="sbn-summary">
          {page.summary}{page.summary && page.updated ? ' · ' : ''}{page.updated && `updated ${page.updated}`}
        </span>
      </summary>
      {editing === null ? (
        <>
          <Rich text={page.body} />
          {confirming ? (
            <div className="sbk-confirm" role="group" aria-label={`Delete ${page.title}?`}>
              <span>Delete “{page.title}”? Chats stop seeing it. Learning may write it again if the channel keeps talking about it.</span>
              <span className="sbk-actions">
                <button type="button" className="sb-btn quiet" onClick={() => setConfirming(false)} autoFocus>Keep</button>
                <button type="button" className="sb-btn danger" disabled={busy}
                  onClick={async () => { await onRemove(page); setConfirming(false) }}>Delete</button>
              </span>
            </div>
          ) : (
            <div className="sbn-tools">
              <button type="button" className="sbk-icon-btn" disabled={busy} onClick={() => setEditing(page.body)}
                aria-label={`Edit ${page.title}`}><EditPencil width={16} height={16} /></button>
              <button type="button" className="sbk-icon-btn del" disabled={busy} onClick={() => setConfirming(true)}
                aria-label={`Delete ${page.title}`}><Trash width={16} height={16} /></button>
            </div>
          )}
        </>
      ) : (
        <form className="sbn-edit" aria-label={`Edit ${page.title}`}
          onSubmit={async (e) => { e.preventDefault(); if (editing.trim() && await onSave(page, editing)) setEditing(null) }}>
          <textarea value={editing} onChange={(e) => setEditing(e.target.value)} maxLength={5000} autoFocus
            aria-label="Page text (Markdown)" />
          <div className="sbk-actions">
            <button type="button" className="sb-btn quiet" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
            <button type="submit" className="sb-btn" disabled={busy || !editing.trim()}>{busy ? 'Saving…' : 'Save page'}</button>
          </div>
        </form>
      )}
    </details>
  )
}

export function Knowledge({ state, channels }) {
  const names = useMemo(() => Object.fromEntries((channels.channels || []).map((c) => [c.id, c])), [channels.channels])
  const groups = useMemo(() => {
    const by = {}
    for (const p of state.pages) (by[p.channel] ||= []).push(p)
    return Object.entries(by)
      .map(([id, pages]) => ({
        id, pages: pages.sort((a, b) => a.title.localeCompare(b.title)),
        name: names[id]?.name || pages[0].channel_name || id,
        private: names[id] ? !!names[id].private : pages[0].private,
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [state.pages, names])

  if (!groups.length) {
    return (
      <p className="sbk-empty">
        {state.loaded ? 'Nothing learned yet. Each channel the bot is in is read within a few minutes of learning starting, back 30 days, and what’s worth knowing appears here.' : 'Loading…'}
      </p>
    )
  }
  return (
    <>
      {groups.map((g) => (
        <div className="sbn-group" key={g.id}>
          <div className="sbc-head">
            <span className="sbc-icon" aria-hidden="true"><BookOpen width={18} height={18} /></span>
            <div className="sbc-main">
              <div className="sbc-name">#{g.name}{g.private && <Lock width={14} height={14} aria-label="private channel" />}</div>
              <div className="sbc-meta">
                {g.pages.length === 1 ? '1 page' : `${g.pages.length} pages`} · {g.private ? 'only for chats in this channel' : 'for every chat'}
              </div>
            </div>
          </div>
          <div className="sbn-pages">
            {g.pages.map((p) => <Page key={p.file} page={p} busy={state.busy} onSave={state.save} onRemove={state.remove} />)}
          </div>
        </div>
      ))}
      {state.error && <p className="sbp-error" role="alert">{state.error}</p>}
    </>
  )
}
