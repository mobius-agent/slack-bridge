import React, { useCallback, useState } from 'react'
import { Chat, Check, ChevronRight, MinusCircle } from '@openai/apps-sdk-ui/components/Icon'

// Limited people's requests for the owner: one task each, run once with full
// access if approved. The bridge job writes approvals.json (each request and what happened); this window writes only
// approvals-owner.json, the owner's answers. The job reads it every 15 seconds,
// runs an approved task once with full access and answers in its Slack thread.
const APPROVALS = 'approvals.json'
const OWNER = 'approvals-owner.json'

export const APPROVALS_CSS = `
  .sbq-card { border-color: var(--border); }
  .sbq-card h2 { display: flex; align-items: center; gap: 8px; }
  .sbq-card h2::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--warning); flex: none; }
  .sbq-item { padding: 12px 0; border-top: 1px solid var(--border-light, var(--border)); }
  .sbq-item:first-of-type { border-top: 0; padding-top: 4px; }
  .sbq-who { font-size: 13px; color: var(--muted); }
  .sbq-who b { color: var(--text); font-weight: 600; }
  .sbq-task { margin: 7px 0 0; padding: 9px 12px; border-radius: 8px; background: color-mix(in srgb, var(--surface-2) 60%, transparent);
    font-size: 13.5px; line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
  .sbq-why { font-size: 13px; color: var(--muted); margin: 6px 0 0; line-height: 1.45; }
  .sbq-actions { display: flex; gap: 8px; flex-wrap: wrap; justify-content: flex-end; margin-top: 10px; }
  .sbq-past summary { cursor: pointer; min-height: 32px; display: inline-flex; align-items: center; gap: 6px;
    font-size: 13px; font-weight: 500; color: var(--muted); }
  .sbq-past summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 6px; }
  .sbq-row { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0; border-top: 1px solid var(--border);
    font-size: 13px; }
  .sbq-row:first-of-type { border-top: 0; }
  .sbq-row-main { flex: 1; min-width: 0; line-height: 1.45; }
  .sbq-row-task { overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2;
    -webkit-box-orient: vertical; }
`

const STATUS = {
  approved: { label: 'Approved', tone: 'ok' },
  declined: { label: 'Declined', tone: '' },
  expired: { label: 'Expired', tone: 'warn' },
}

function ago(seconds) {
  if (!seconds) return ''
  const diff = Math.max(0, Date.now() / 1000 - seconds)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (diff < 3600) return rtf.format(-Math.max(1, Math.round(diff / 60)), 'minute')
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour')
  return rtf.format(-Math.round(diff / 86400), 'day')
}

function openChat(chatId) {
  window.parent.postMessage({ type: 'moebius:open-chat', chatId }, '*')
}

export function useApprovals() {
  const [items, setItems] = useState([])
  const [decisions, setDecisions] = useState({})
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const reload = useCallback(async () => {
    try {
      const [saved, owner] = await Promise.all([
        window.mobius.storage.get(APPROVALS), window.mobius.storage.get(OWNER),
      ])
      setItems(Array.isArray(saved?.approvals) ? saved.approvals : [])
      setDecisions(owner?.decisions || {})
    } catch {
      setError('Couldn’t read the requests. They will reload shortly.')
    }
  }, [])

  const decide = useCallback(async (id, verdict) => {
    setBusy(true)
    // Keep only answers the job may still need; it acts on each once.
    const live = new Set(items.map((a) => a.id))
    const next = Object.fromEntries(Object.entries({ ...decisions, [id]: verdict }).filter(([k]) => live.has(k)))
    const previous = decisions
    setDecisions(next)
    try {
      await window.mobius.storage.set(OWNER, { decisions: next, updated_at: Date.now() })
      setError('')
    } catch {
      setDecisions(previous)
      setError('Couldn’t save that. Nothing was changed.')
    }
    setBusy(false)
  }, [items, decisions])

  return { items, decisions, error, busy, reload, decide }
}

export function Approvals({ state }) {
  const { items, decisions, error, busy, decide } = state
  if (!items.length) return null
  const pending = items.filter((a) => a.status === 'pending')
  const past = items.filter((a) => a.status !== 'pending')
  const who = (a) => a.person?.name || 'Someone'

  return (
    <section className={`sb-card ${pending.length ? 'sbq-card' : ''}`} aria-labelledby="sbq-title">
      <h2 id="sbq-title">
        {pending.length ? `Waiting for your OK (${pending.length})` : 'Requests for your OK'}
      </h2>
      {pending.length === 0 && (
        <p className="sb-empty">Nothing waiting. When someone at Limited asks for more, their request appears here.</p>
      )}
      {pending.map((a) => {
        const answer = decisions[a.id]
        return (
          <div className="sbq-item" key={a.id}>
            <div className="sbq-who"><b>{who(a)}</b> in {a.where || 'Slack'} · {ago(a.asked_at)}</div>
            <p className="sbq-task">{a.task}</p>
            {a.why && <p className="sbq-why">Why: {a.why}</p>}
            {answer ? (
              <p className="sbq-why">
                {answer === 'approve' ? 'Approved. Starting it with full access…' : 'Declined. Telling them in Slack…'}
              </p>
            ) : (
              <div className="sbq-actions">
                <button type="button" className="sbp-btn block text" disabled={busy} onClick={() => decide(a.id, 'decline')}>
                  <MinusCircle width={14} height={14} /><span>Decline</span>
                </button>
                <button type="button" className="sbp-btn allow text" disabled={busy} onClick={() => decide(a.id, 'approve')}>
                  <Check width={14} height={14} /><span>Approve and run</span>
                </button>
              </div>
            )}
          </div>
        )
      })}
      {past.length > 0 && (
        <details className="sbq-past">
          <summary><ChevronRight className="sb-sched-chev" width={14} height={14} aria-hidden="true" />Earlier requests ({past.length})</summary>
          {past.map((a) => {
            const s = STATUS[a.status] || { label: a.status, tone: '' }
            return (
              <div className="sbq-row" key={a.id}>
                <div className="sbq-row-main">
                  <div className="sbq-row-task">{a.task}</div>
                  <div className="sbq-who">{who(a)} in {a.where || 'Slack'} · {ago(a.decided_at || a.asked_at)}{a.problem ? ` · ${a.problem}` : ''}</div>
                </div>
                <span className={`sb-badge ${s.tone}`}>{s.label}</span>
                {a.chat_id && (
                  <button type="button" className="sb-link" onClick={() => openChat(a.chat_id)} aria-label="Open the approved run">
                    <Chat width={14} height={14} />
                  </button>
                )}
              </div>
            )
          })}
        </details>
      )}
      {error && <p className="sbp-error" role="alert">{error}</p>}
    </section>
  )
}
