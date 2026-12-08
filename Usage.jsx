import React, { useMemo, useState } from 'react'

// The Usage page: how much the bot is used, from the daily counts the bridge
// job keeps in status.json (`usage`: {since, days: {YYYY-MM-DD (UTC): counts},
// earlier: {people, places}}). The job keeps every day's counts for good (the
// activity log on Logs keeps only the latest few); each day's people and
// places it folds into `earlier` once the day is past the 90-day range, so
// "All time" adds those back in. "All time" runs from the first counted day.
// Each day also holds answered requests' reply times (replies, reply_s,
// reply_max, reply_bands) and models, and the tokens and cost of every chat
// the bot ran (tokens_in, tokens_out, cost, tokens_by and cost_by activity).
// usage.spend_unavailable means this Möbius doesn't show apps that yet.
const RANGES = [7, 30, 90, 'all']
const TILES = [
  { id: 'requests', label: 'Requests', hint: 'messages people sent the bot' },
  { id: 'people', label: 'People', hint: 'who sent at least one' },
  { id: 'scheduled', label: 'Scheduled posts', hint: 'posted on a schedule' },
  { id: 'offers', label: 'Offers', hint: 'help, reviews or tickets offered while reading along' },
  { id: 'learning', label: 'Learning runs', hint: 'that saved facts to Memory or added skills' },
  { id: 'refused', label: 'Turned away', hint: 'requests from people without access' },
]
const DM = 'a direct message to the Möbius bot'
// Reply-time bands the bridge counts (bridge.py REPLY_BANDS), fastest first.
const BANDS = [['30s', 'Under 30 s'], ['1m', '30 s – 1 min'], ['2m', '1–2 min'], ['5m', '2–5 min'], ['more', 'Over 5 min']]
// What the bot was doing when it spent tokens (bridge.py note_spend kinds).
const ACTIVITIES = { requests: 'Requests', scheduled: 'Scheduled posts', reading: 'Reading along', learning: 'Learning' }
const usd = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 })
const usdSmall = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 4 })
const compact = new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 })
const money = (n) => (n > 0 && n < 0.01 ? usdSmall : usd).format(n)

function duration(s) {
  const t = Math.round(s)
  if (t < 60) return `${t} s`
  if (t < 3600) return `${Math.floor(t / 60)} min${t % 60 ? ` ${t % 60} s` : ''}`
  return `${Math.floor(t / 3600)} h${Math.floor((t % 3600) / 60) ? ` ${Math.floor((t % 3600) / 60)} min` : ''}`
}

export const USAGE_CSS = `
  .sbu-ranges { display: flex; gap: 4px; padding: 3px; border: 1px solid var(--sb-edge); border-radius: 12px;
    background: var(--surface); align-self: flex-start; }
  .sbu-ranges button { min-height: 38px; padding: 0 14px; border: 0; border-radius: 9px; background: none;
    color: var(--muted); font: 600 var(--sb-meta) var(--font); cursor: pointer; }
  .sbu-ranges button[aria-pressed="true"] { background: var(--accent-dim, var(--surface-2)); color: var(--text);
    box-shadow: inset 0 0 0 1px var(--accent); }
  .sbu-ranges button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .sbu-tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
  .sbu-tile { padding: 14px 16px; border-radius: 14px; background: var(--surface); border: 1px solid var(--border); }
  .sbu-tile-label { font-size: 13px; color: var(--muted); font-weight: 600; }
  .sbu-tile-value { font-size: 26px; font-weight: 650; letter-spacing: -.02em; margin-top: 2px;
    font-variant-numeric: tabular-nums; }
  .sbu-tile-hint { font-size: 12px; color: var(--muted); line-height: 1.35; margin-top: 2px; }
  .sbu-readout { display: flex; justify-content: space-between; gap: 12px; align-items: baseline; margin: -4px 0 24px;
    font-size: 13px; color: var(--muted); min-height: 20px; }
  .sbu-readout b { color: var(--text); font-weight: 600; font-variant-numeric: tabular-nums; }
  .sbu-chart { position: relative; height: 150px; display: flex; align-items: flex-end; gap: 2px;
    border-bottom: 1px solid var(--border); }
  .sbu-grid { position: absolute; left: 0; right: 0; border-top: 1px dashed color-mix(in srgb, var(--border) 80%, transparent);
    pointer-events: none; }
  .sbu-grid span { position: absolute; right: 0; top: -17px; font-size: 12px; color: var(--muted);
    font-variant-numeric: tabular-nums; }
  .sbu-col { flex: 1 1 0; min-width: 0; height: 100%; display: flex; align-items: flex-end; cursor: default; }
  .sbu-bar { width: 100%; max-width: 28px; margin: 0 auto; border-radius: 4px 4px 0 0; background: var(--accent);
    opacity: .85; min-height: 0; }
  .sbu-col.zero .sbu-bar { height: 2px !important; background: var(--border); opacity: 1; }
  .sbu-col.on .sbu-bar { opacity: 1; box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 30%, transparent); }
  .sbu-axis { display: flex; justify-content: space-between; margin-top: 6px; font-size: 12px; color: var(--muted); }
  .sbu-split { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  @media (max-width: 680px) { .sbu-split { grid-template-columns: 1fr; } .sbu-tile-value { font-size: 22px; } }
  .sbu-list { margin: 0; padding: 0; list-style: none; }
  .sbu-item { padding: 8px 0; border-top: 1px solid var(--border); }
  .sbu-item:first-child { border-top: 0; }
  .sbu-item-row { display: flex; justify-content: space-between; gap: 12px; font-size: 14px; }
  .sbu-item-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sbu-item-n { font-weight: 600; font-variant-numeric: tabular-nums; }
  .sbu-meter { height: 4px; margin-top: 6px; border-radius: 2px; background: var(--surface-2); overflow: hidden; }
  .sbu-meter span { display: block; height: 100%; border-radius: 2px; background: var(--accent); opacity: .7; }
`

const dayKey = (d) => d.toISOString().slice(0, 10)

function todayStart() {
  const t = new Date()
  return Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate())
}

function lastDays(n) {
  const out = []
  const base = todayStart()
  for (let i = n - 1; i >= 0; i -= 1) out.push(dayKey(new Date(base - i * 86400000)))
  return out
}

// Every day from the first one counted to today (at least a week).
function allDays(usage) {
  const first = [usage?.since ? dayKey(new Date(usage.since * 1000)) : null, ...Object.keys(usage?.days || {})]
    .filter(Boolean).sort()[0]
  const span = first ? Math.round((todayStart() - Date.parse(`${first}T00:00:00Z`)) / 86400000) + 1 : 7
  return lastDays(Math.max(7, span))
}

// Bars for the chart: one a day up to 90 days, then one a week (from Monday),
// then one a month, so a long history stays readable.
function bucketsFor(keys) {
  const unit = keys.length <= 90 ? 'day' : keys.length <= 7 * 104 ? 'week' : 'month'
  const out = []
  for (const k of keys) {
    let id = k
    if (unit === 'week') {
      const d = new Date(`${k}T00:00:00Z`)
      id = dayKey(new Date(d - ((d.getUTCDay() + 6) % 7) * 86400000))
    } else if (unit === 'month') id = k.slice(0, 7)
    if (out.length && out[out.length - 1].id === id) out[out.length - 1].days.push(k)
    else out.push({ id, days: [k] })
  }
  return { unit, buckets: out }
}

function dayLabel(key, opts = { month: 'short', day: 'numeric' }) {
  return new Intl.DateTimeFormat(undefined, { ...opts, timeZone: 'UTC' }).format(new Date(`${key}T00:00:00Z`))
}

function niceMax(n) {
  if (n <= 4) return Math.max(1, n)
  const step = 10 ** Math.floor(Math.log10(n))
  return Math.ceil(n / step) * step
}

function Ranked({ title, rows, empty, format = (n) => n.toLocaleString(), note = null }) {
  const top = Math.max(0, ...rows.map((r) => r.n)) || 1
  return (
    <section className="sb-card">
      <h2>{title}</h2>
      {rows.length === 0 ? <p className="sb-empty">{empty}</p> : (
        <ul className="sbu-list">
          {rows.slice(0, 10).map((r) => (
            <li className="sbu-item" key={r.key}>
              <div className="sbu-item-row">
                <span className="sbu-item-name">{r.label}</span>
                <span className="sbu-item-n">{format(r.n)}</span>
              </div>
              <div className="sbu-meter" aria-hidden="true"><span style={{ width: `${(r.n / top) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
      {note && <p className="sb-note">{note}</p>}
    </section>
  )
}

export function Usage({ usage }) {
  const [range, setRange] = useState(30)
  const [hover, setHover] = useState('')
  const days = usage?.days || {}
  const keys = useMemo(() => (range === 'all' ? allDays(usage) : lastDays(range)), [range, usage])
  const { unit, buckets } = useMemo(() => bucketsFor(keys), [keys])
  const rangeText = range === 'all' ? 'all time' : `the last ${range} days`

  const summary = useMemo(() => {
    const totals = { requests: 0, scheduled: 0, offers: 0, learning: 0, refused: 0, problems: 0,
      replies: 0, reply_s: 0, tokens_in: 0, tokens_out: 0, cost: 0 }
    let slowest = 0
    let spent = false
    const people = {}
    const places = {}
    const bands = {}
    const models = {}
    const costBy = {}
    const tokensBy = {}
    const add = (into, from) => { for (const [k, n] of Object.entries(from || {})) into[k] = (into[k] || 0) + n }
    const folded = range === 'all' && usage?.earlier ? [usage.earlier] : []
    for (const d of [...folded, ...keys.map((k) => days[k])]) {
      if (!d) continue
      for (const t of Object.keys(totals)) totals[t] += d[t] || 0
      slowest = Math.max(slowest, d.reply_max || 0)
      if ('tokens_in' in d || 'cost' in d) spent = true
      add(bands, d.reply_bands)
      add(models, d.models)
      add(costBy, d.cost_by)
      add(tokensBy, d.tokens_by)
      for (const [uid, p] of Object.entries(d.people || {})) {
        const e = people[uid] || (people[uid] = { key: uid, label: p.name || 'Someone in Slack', n: 0 })
        e.n += p.n || 0
        if (p.name) e.label = p.name
      }
      for (const [where, n] of Object.entries(d.places || {})) {
        const e = places[where] || (places[where] = { key: where, label: where === DM ? 'Direct messages' : where, n: 0 })
        e.n += n
      }
    }
    const byN = (a, b) => b.n - a.n || a.label.localeCompare(b.label)
    const rows = (from, label) => Object.entries(from).filter(([, n]) => n > 0)
      .map(([k, n]) => ({ key: k, label: label(k), n })).sort(byN)
    return {
      totals: { ...totals, people: Object.keys(people).length },
      people: Object.values(people).sort(byN),
      places: Object.values(places).sort(byN),
      slowest,
      spent,
      bands: totals.replies ? BANDS.map(([k, label]) => ({ key: k, label, n: bands[k] || 0 })) : [],
      models: rows(models, (k) => k),
      costBy: rows(costBy, (k) => ACTIVITIES[k] || k),
      tokensBy: rows(tokensBy, (k) => ACTIVITIES[k] || k),
    }
  }, [days, keys, range, usage])

  const t = summary.totals
  const tokens = t.tokens_in + t.tokens_out
  const unavailable = !!usage?.spend_unavailable
  const spendSince = usage?.spend_since ? dayLabel(dayKey(new Date(usage.spend_since * 1000)),
    { month: 'short', day: 'numeric', year: 'numeric' }) : ''
  const answerTiles = [
    { id: 'avg', label: 'Average reply', value: t.replies ? duration(t.reply_s / t.replies) : '—',
      hint: t.replies ? `from message to answer, over ${t.replies.toLocaleString()} answer${t.replies === 1 ? '' : 's'}`
        : 'from message to answer' },
    { id: 'slowest', label: 'Slowest reply', value: t.replies ? duration(summary.slowest) : '—',
      hint: 'not counting waits for your answer in Möbius' },
    { id: 'tokens', label: 'Tokens', value: summary.spent ? compact.format(tokens) : '—',
      hint: summary.spent ? `${compact.format(t.tokens_in)} in · ${compact.format(t.tokens_out)} out`
        : unavailable ? 'not shown to apps by this Möbius yet' : 'read and written by the AI' },
    { id: 'cost', label: 'Estimated cost', value: summary.spent ? money(t.cost) : '—',
      hint: unavailable && !summary.spent ? 'not shown to apps by this Möbius yet' : 'at the AI provider’s list prices' },
  ]
  const spendNote = unavailable
    ? 'This Möbius doesn’t let apps read the tokens and cost of their chats yet. Counting starts by itself once Möbius is updated.'
    : spendSince ? `Tokens and cost counted since ${spendSince}, for every chat the bot runs: requests, scheduled posts, reading along and learning.` : null

  const counts = buckets.map((b) => b.days.reduce((n, k) => n + (days[k]?.requests || 0), 0))
  const max = niceMax(Math.max(0, ...counts))
  const peak = Math.max(0, ...counts)
  const since = usage?.since ? new Date(usage.since * 1000) : null
  const sinceInRange = since && (range === 'all' || dayKey(since) > keys[0])
  const hovered = buckets.findIndex((b) => b.id === hover)
  const shown = hovered >= 0 ? { b: buckets[hovered], n: counts[hovered] } : null
  const per = unit
  const bucketText = (b) => (unit === 'day'
    ? `on ${dayLabel(b.id, { weekday: 'short', month: 'short', day: 'numeric' })}`
    : unit === 'week' ? `in the week of ${dayLabel(b.id)}`
      : `in ${dayLabel(`${b.id}-01`, { month: 'long', year: 'numeric' })}`)

  return (
    <>
      <div className="sbu-ranges" role="group" aria-label="Time range">
        {RANGES.map((n) => (
          <button key={n} type="button" aria-pressed={range === n} onClick={() => setRange(n)}>
            {n === 'all' ? 'All time' : `${n} days`}
          </button>
        ))}
      </div>

      <div className="sbu-tiles">
        {TILES.map((t) => (
          <div className="sbu-tile" key={t.id}>
            <div className="sbu-tile-label">{t.label}</div>
            <div className="sbu-tile-value">{summary.totals[t.id].toLocaleString()}</div>
            <div className="sbu-tile-hint">{t.hint}</div>
          </div>
        ))}
      </div>

      <div className="sbu-tiles">
        {answerTiles.map((tile) => (
          <div className="sbu-tile" key={tile.id}>
            <div className="sbu-tile-label">{tile.label}</div>
            <div className="sbu-tile-value">{tile.value}</div>
            <div className="sbu-tile-hint">{tile.hint}</div>
          </div>
        ))}
      </div>

      <section className="sb-card">
        <h2>Requests per {per}</h2>
        <div className="sbu-readout" aria-live="polite">
          <span>
            {shown
              ? <><b>{shown.n}</b> request{shown.n === 1 ? '' : 's'} {bucketText(shown.b)}</>
              : <><b>{summary.totals.requests}</b> in {rangeText}{peak ? <>, busiest {per} <b>{peak}</b></> : null}</>}
          </span>
          {summary.totals.problems > 0 && <span>{summary.totals.problems} problem{summary.totals.problems === 1 ? '' : 's'} (see Logs)</span>}
        </div>
        <div className="sbu-chart" role="img"
          aria-label={`Requests per ${per} over ${rangeText}: ${summary.totals.requests} in total, at most ${peak} in one ${per}.`}
          onMouseLeave={() => setHover('')}>
          {max > 1 && (
            <div className="sbu-grid" style={{ bottom: '100%' }} aria-hidden="true"><span>{max}</span></div>
          )}
          {buckets.map((b, i) => (
            <div key={b.id} className={`sbu-col${counts[i] ? '' : ' zero'}${hover === b.id ? ' on' : ''}`}
              onMouseEnter={() => setHover(b.id)} onTouchStart={() => setHover(b.id)}>
              <div className="sbu-bar" style={{ height: `${(counts[i] / max) * 100}%` }} />
            </div>
          ))}
        </div>
        <div className="sbu-axis" aria-hidden="true">
          <span>{dayLabel(keys[0], keys.length > 300
            ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' })}</span>
          <span>Today</span>
        </div>
        {sinceInRange && (
          <p className="sb-note">
            {range === 'all'
              ? `Counted since ${dayLabel(dayKey(since), { month: 'short', day: 'numeric', year: 'numeric' })} and kept for good. Days follow UTC.`
              : `Counting started ${dayLabel(dayKey(since))}, so earlier days show nothing. Days follow UTC.`}
          </p>
        )}
      </section>

      <div className="sbu-split">
        <Ranked title="Reply time" rows={summary.bands}
          empty="No answers timed in this range." />
        <Ranked title="Answered by model" rows={summary.models}
          empty="No answers in this range." />
      </div>

      <div className="sbu-split">
        <Ranked title="Cost by activity" rows={summary.costBy} format={money}
          empty={unavailable ? 'Not shown to apps by this Möbius yet.' : 'No cost counted in this range.'}
          note={spendNote} />
        <Ranked title="Tokens by activity" rows={summary.tokensBy} format={(n) => compact.format(n)}
          empty={unavailable ? 'Not shown to apps by this Möbius yet.' : 'No tokens counted in this range.'} />
      </div>

      <div className="sbu-split">
        <Ranked title="Who uses it" rows={summary.people} empty="Nobody has sent a request in this range." />
        <Ranked title="Where" rows={summary.places} empty="No requests in this range." />
      </div>
    </>
  )
}
