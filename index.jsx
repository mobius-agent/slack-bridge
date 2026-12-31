import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  Analytics, CheckCircleFilled, Play, ExclamationMarkCircle, Key, Reload, Chat, ChevronDown, ChevronRight, Chats, Calendar, Clock, ConnectApps, History, Home, Lightbulb, Members, Plus, Settings,
} from '@openai/apps-sdk-ui/components/Icon'
import { People, PEOPLE_CSS, usePeople } from './People.jsx'
import { CONFIG_KEY, DeleteAppCard, DELETE_APP_CSS, DELETED_FILE, KeyClaims, KeySpot, SLACK_APP_CSS, stillDeleted, useOwedCleanup } from './SlackApp.jsx'
import { CreateApp, CREATE_APP_CSS } from './CreateApp.jsx'
import { Channels, CHANNELS_CSS, useChannels } from './Channels.jsx'
import { Approvals, APPROVALS_CSS, useApprovals } from './Approvals.jsx'
import { Skills, SKILLS_CSS, useDrafts, useSharedSkills } from './Skills.jsx'
import { Usage, USAGE_CSS } from './Usage.jsx'
import { AddToSlack, BOT_SITES, useBotSignin } from './SignIn.jsx'
import { Integrations, INTEGRATIONS_CSS, useAudiences, useIntegrations } from './Integrations.jsx'

const BOT_KEY = 'slack-bot-token'
const APP_KEY = 'slack-app-token'
// Logs shows this many requests at first, and this many more per Show more.
const LOG_PAGE = 20
const KEY_REQUESTS = [
  {
    key: BOT_KEY,
    label: 'Bot token',
    hint: 'Starts with xoxb-. Slack › OAuth & Permissions › Bot User OAuth Token.',
    reason: 'Reads and answers Slack messages sent to the Möbius bot, and downloads the images people send it.',
    sites: BOT_SITES,
  },
  {
    key: APP_KEY,
    label: 'App-level token',
    hint: 'Starts with xapp-. Slack › Basic Information › App-Level Tokens (scope connections:write).',
    reason: 'Opens the live Slack connection, with no public address needed.',
    sites: [{ host: 'slack.com', methods: ['POST'], paths: ['/api/apps.connections.open'] }],
  },
]
const BOT_SCOPES = [
  'app_mentions:read', 'chat:write', 'im:history', 'channels:history',
  'groups:history', 'channels:read', 'groups:read', 'users:read', 'reactions:write', 'files:write',
  'files:read',
]
const BOT_EVENTS = ['app_mention', 'message.im', 'message.channels', 'message.groups']
// What the bridge needs from its Slack app (Create new app sets these up).
const NEEDS = { scopes: BOT_SCOPES, events: BOT_EVENTS }
const STALE_SECONDS = 180
// Key answers that turn into 'granted' only when the owner has just allowed the key.
const JUST_ALLOWED = new Set(['pending', 'denied', 'paused', 'sites-pending'])
// The bridge job writes schedules.json (it alone adds and runs schedules);
// this window writes only schedule-owner.json, the owner's pauses, deletions,
// the schedules given full access (every other schedule runs with the web only)
// and run_now: {id: ms} for Run now presses (the bridge runs each press once and
// reports the newest one it took as run_now_seen).
const SCHEDULES = 'schedules.json'
const SCHEDULE_OWNER = 'schedule-owner.json'
const CHAT_LIST_OWNER = 'chat-list-owner.json'
const CHAT_LIST_DEFAULTS = { slack: false, scheduled: false }
const CHAT_LIST_KINDS = [
  { kind: 'slack', label: 'Slack conversations',
    hint: 'Threads people start with the bot, and the tasks and tickets you approve from Slack.' },
  { kind: 'scheduled', label: 'Scheduled posts',
    hint: 'Every run of a scheduled post starts its own chat, so these add up quickly.' },
]
const LAST_RUN = {
  posted: 'Posted', skipped: 'Skipped (nothing to post)', failed: 'Didn’t post',
  stopped: 'Stopped before posting', waiting: 'Waiting',
}

// The window's pages, in menu order. The menu follows Contribute's: a side
// menu on wide windows with Settings at its foot, and below 980px a header
// with Settings plus one segmented bar of views.
const PAGES = [
  { id: 'home', label: 'Home', Icon: Home },
  { id: 'channels', label: 'Channels', Icon: Chats },
  { id: 'scheduled', label: 'Scheduled tasks', Icon: Calendar },
  { id: 'skills', label: 'Skills', Icon: Lightbulb },
  { id: 'team', label: 'Team', Icon: Members },
  { id: 'integrations', label: 'Integrations', Icon: ConnectApps },
  { id: 'usage', label: 'Usage', Icon: Analytics },
  { id: 'logs', label: 'Logs', Icon: History },
]
const PAGE_TITLES = { settings: 'Settings' }
for (const p of PAGES) PAGE_TITLES[p.id] = p.label

const STATES = {
  connected: { tone: 'ok', title: 'Connected to Slack' },
  connecting: { tone: 'busy', title: 'Connecting to Slack…' },
  reconnecting: { tone: 'busy', title: 'Reconnecting to Slack…' },
  restarting: { tone: 'busy', title: 'Refreshing the connection…' },
  starting: { tone: 'busy', title: 'Starting…' },
  needs_keys: { tone: 'warn', title: 'Waiting for Slack keys' },
  error: { tone: 'bad', title: 'Slack refused the connection' },
  offline: { tone: 'warn', title: 'Not running' },
}

const CSS = `
  * { box-sizing: border-box; }
  .sb-root { height: 100dvh; display: flex; flex-direction: column; overflow: hidden; background: var(--bg); color: var(--text); font-family: var(--font);
    --sb-control: 40px; --sb-meta: 13px; --sb-body: 14px; }
  .sb-header { position: relative; flex: none; display: flex; align-items: center; justify-content: space-between; gap: 16px; min-height: 52px;
    padding: max(8px, env(safe-area-inset-top)) 24px 8px; border-bottom: 1px solid var(--border-light, var(--border)); }
  .sb-brand { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .sb-brand img, .sb-brand-fallback { width: 22px; height: 22px; border-radius: 6px; flex: none; object-fit: cover; }
  .sb-brand-fallback { display: flex; align-items: center; justify-content: center; font-weight: 700;
    background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent-text, var(--accent)); }
  .sb-brand-name { margin: 0; font-size: 14.5px; font-weight: 600; letter-spacing: -.01em; white-space: nowrap; }
  .sb-toolbar { display: flex; align-items: center; gap: 8px; }
  .sb-conn { display: inline-flex; align-items: center; gap: 7px; color: var(--muted); font-size: 13px; white-space: nowrap; }
  .sb-conn strong { color: inherit; font-weight: 500; }
  .sb-conn-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--sb-tone); flex: none; }
  .sb-head-settings { display: none; min-height: var(--sb-control); padding: 0 10px; border: 0; border-radius: 10px;
    background: none; color: var(--muted); font: 600 var(--sb-meta) var(--font); cursor: pointer; align-items: center; gap: 6px; }
  .sb-head-settings[aria-current="page"] { color: var(--text); background: var(--sel-fill, var(--surface-2)); }
  .sb-head-settings:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  /* Pinned header; the side menu and the page scroll independently under it. */
  .sb-layout { flex: 1; min-height: 0; display: grid; grid-template-columns: 200px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr); gap: 28px; padding-left: 14px; }
  .sb-wrap[hidden] { display: none; }
  .sb-main { min-width: 0; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 20px 28px 48px 0; }
  .sb-rail { min-height: 0; overflow-y: auto; display: flex; flex-direction: column; padding: 14px 0 12px; }
  .sb-rail-views { display: flex; flex-direction: column; }
  .sb-rail-item { position: relative; display: flex; align-items: center; gap: 9px; width: 100%; min-height: 36px; padding: 4px 10px;
    border: 0 solid transparent; border-block-width: 2px; background: none; background-clip: padding-box; border-radius: 10px;
    color: color-mix(in srgb, var(--text) 78%, var(--bg)); font: 400 14px var(--font); text-align: left; cursor: pointer; }
  @media (hover: hover) { .sb-rail-item:hover { background: var(--surface-2); } }
  .sb-rail-item[aria-current] { background: color-mix(in srgb, var(--surface-2) 60%, transparent); background-clip: padding-box; color: var(--text); font-weight: 600; }
  .sb-rail-item[aria-current]::before { content: ''; position: absolute; inset: 0; border-radius: 10px / 8px; pointer-events: none;
    border: 1px solid color-mix(in srgb, var(--text) 5%, transparent); border-top-color: color-mix(in srgb, var(--text) 9%, transparent); }
  .sb-rail-item svg { color: var(--muted); flex: none; }
  .sb-rail-item[aria-current] svg { color: var(--text); }
  .sb-rail-item:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .sb-rail-label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sb-rail-total { flex: none; color: var(--muted); font: 400 12px/18px var(--font);
    font-variant-numeric: tabular-nums; }
  .sb-rail-count { flex: none; min-width: 18px; padding: 0 5px; border-radius: 999px; text-align: center;
    background: var(--accent-fill, var(--accent)); color: var(--accent-fg, #fff); font: 600 12px/18px var(--font); }
  .sb-rail-foot { margin-top: auto; padding-top: 6px; border-top: 1px solid var(--border-light, var(--border)); }
  .sb-seg-bar { display: none; position: sticky; top: 0; z-index: 5; margin: 0 0 10px; padding: 8px 0 6px;
    background: var(--bg); container: sb-views / inline-size; }
  .sb-seg { display: flex; flex-wrap: wrap; gap: 2px; padding: 2px; border: 1px solid var(--border);
    border-radius: 10px; background: transparent; }
  .sb-seg button { flex: 1 1 0; min-width: 0; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
    min-height: var(--sb-control); padding: 0 4px; border: 0; border-radius: 10px; background: none; color: var(--muted);
    font: 600 var(--sb-meta) var(--font); white-space: nowrap; cursor: pointer; position: relative; }
  .sb-seg button[aria-pressed="true"] { background: var(--sel-fill, var(--surface-2)); color: var(--text); }
  .sb-seg button[aria-pressed="true"] svg { color: var(--text); }
  .sb-seg-badge { position: absolute; top: 4px; left: calc(50% + 6px); min-width: 18px; padding: 0 5px; border-radius: 999px;
    background: var(--accent-fill, var(--accent)); color: var(--accent-fg, #fff); font: 700 11px/18px var(--font);
    text-align: center; font-variant-numeric: tabular-nums; }
  .sb-seg button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .sb-page-head h1 { font-size: 18px; margin: 0 0 2px; font-weight: 600; letter-spacing: -.015em; }
  @media (max-width: 980px) {
    .sb-layout { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 0; }
    .sb-main { padding: 0 18px 48px; }
    .sb-rail { display: none; }
    .sb-seg-bar { display: block; }
    .sb-head-settings { display: inline-flex; }
    .sb-header { padding: max(12px, env(safe-area-inset-top)) 18px 10px; }
  }
  @media (max-width: 680px) {
    .sb-root { --sb-control: 38px; --sb-meta: 13px; --sb-body: 15px; }
    .sb-seg button::after { content: ''; position: absolute; inset: -3px 0; }
    .sb-head-settings { min-width: 44px; justify-content: center; }
    .sb-head-settings-word { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
    .sb-conn-word { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; }
  }
  /* One segmented control: page tabs, the time range, and two-way choices. */
  .sb-pills, .sbp-seg, .sbc-seg, .sbu-ranges { display: inline-flex; gap: 2px; padding: 2px; border: 1px solid var(--border);
    border-radius: 9px; }
  .sb-pills, .sbu-ranges { align-self: flex-start; flex-wrap: wrap; }
  .sb-pill, .sbp-seg button, .sbc-seg button, .sbu-ranges button { position: relative; display: inline-flex; align-items: center;
    gap: 6px; min-height: 26px; padding: 0 10px; border: 0; border-radius: 6px; background: transparent; color: var(--muted);
    font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; transition: background .15s, color .15s; }
  :is(.sb-pill, .sbp-seg button, .sbc-seg button, .sbu-ranges button):is([aria-selected="true"], [aria-pressed="true"], [aria-checked="true"]) {
    background: var(--sel-fill, var(--surface-2)); color: var(--text); font-weight: 600; }
  @media (hover: hover) { .sb-pill:hover { color: var(--text); background: color-mix(in srgb, var(--surface-2) 60%, transparent); } }
  .sb-sched:first-child { border-top: 0; }
  .sb-row > svg { color: var(--muted); flex: none; }
  .sb-row > svg.sb-log-ok { color: var(--green-text); } .sb-row > svg.sb-log-bad { color: var(--warning-text); }
  @media (hover: hover) { .sb-btn.quiet:hover, .sb-small:hover { background: var(--hover-wash, var(--surface-2)); } }
  /* A thumb keeps a 44px tap area on the smaller drawn controls. */
  @media (pointer: coarse) {
    .sb-root :is(.sb-rail-item, .sb-seg button, .sb-head-settings, .sbc-notes summary, .sbq-past summary, input:not([type="checkbox"], [type="radio"]), select) { min-height: 44px; }
    .sb-root :is(.sb-actions, .sb-sched-actions, .sbq-actions, .sbp-actions, .sbk-actions) { row-gap: 14px; }
    :is(.sb-btn, .sb-small, .sb-link, .sbp-btn, .sbc-add, .sbk-add, .sbp-toggle)::after { content: ''; position: absolute; inset: -7px 0; }
    /* Drawn 30px high, and the area is measured from inside the 1px border. */
    :is(.sb-small, .sbc-add)::after { inset: -8px 0; }
    /* Sideways, only half the 8px gap: the areas of two neighbours (Share, Delete) must not overlap. */
    :is(.sbk-icon-btn, .sbc-del)::after { content: ''; position: absolute; inset: -7px -4px; }
    :is(.sb-pill, .sbp-seg button, .sbc-seg button, .sbu-ranges button)::after { content: ''; position: absolute; inset: -9px 0; }
  }
  .sb-pill:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
  .sb-pill-count { font-size: 12px; font-weight: 400; color: var(--muted); font-variant-numeric: tabular-nums; }
  .sb-pill-count.alert { min-width: 18px; padding: 0 5px; border-radius: 99px; text-align: center; background: var(--accent-fill); color: var(--accent-fg); }
  .sb-wrap { max-width: 760px; display: flex; flex-direction: column; gap: 14px; }
  .sb-hero { display: flex; gap: 12px; align-items: flex-start; padding: 14px 16px; border-radius: 12px;
    background: color-mix(in srgb, var(--surface) 45%, var(--bg)); border: 1px solid var(--border); }
  .sb-orb { width: 8px; height: 8px; margin: 6px 2px 0; border-radius: 50%; flex: none; position: relative; background: var(--sb-tone);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--sb-tone) 18%, transparent); }
  .sb-orb.busy::before { content: ''; position: absolute; inset: -6px; border-radius: 50%;
    border: 2px solid var(--sb-tone); opacity: .5; animation: sb-pulse 1.6s ease-out infinite; }
  @keyframes sb-pulse { from { transform: scale(.7); opacity: .7 } to { transform: scale(1.15); opacity: 0 } }
  .tone-ok { --sb-tone: var(--green); } .tone-busy { --sb-tone: var(--accent); }
  .tone-warn { --sb-tone: var(--warning); } .tone-bad { --sb-tone: var(--danger); }
  .sb-hero h1 { font-size: 14.5px; line-height: 20px; margin: 0 0 1px; font-weight: 600; }
  .sb-sub { color: var(--muted); font-size: 13px; line-height: 1.45; margin: 0; }
  .sb-version { color: var(--muted); font-size: 12px; margin: 4px 0 0; }
  .sb-card { background: color-mix(in srgb, var(--surface) 45%, var(--bg)); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
  .sb-card h2 { font-size: 14px; margin: 0 0 8px; font-weight: 600; letter-spacing: -.005em; }
  .sb-warn { border-color: color-mix(in srgb, var(--warning) 45%, var(--border)); }
  .sb-warn h2 { display: flex; align-items: center; gap: 8px; color: var(--warning-text); }
  .sb-row { display: flex; align-items: center; gap: 11px; padding: 9px 0; border-top: 1px solid var(--border-light, var(--border)); }
  .sb-row:first-of-type { border-top: 0; }
  .sb-row-main { flex: 1; min-width: 0; }
  .sb-row-title { font-size: 14px; font-weight: 500; }
  .sb-row-hint { font-size: 12.5px; color: var(--muted); margin-top: 2px; line-height: 1.4; }
  .sb-badge { font-size: 12px; font-weight: 500; padding: 1px 7px; border-radius: 6px; white-space: nowrap;
    background: var(--surface-2); color: var(--muted); }
  .sb-badge.ok { color: var(--green-text); background: color-mix(in srgb, var(--green) 14%, transparent); }
  .sb-badge.warn { color: var(--warning-text); background: color-mix(in srgb, var(--warning) 14%, transparent); }
  .sb-badge.bad { color: var(--danger-text); background: color-mix(in srgb, var(--danger) 14%, transparent); }
  .sb-btn { position: relative; min-height: 34px; padding: 0 14px; border-radius: 8px; border: 1px solid var(--btn-edge, var(--border)); font: inherit; font-size: 13.5px;
    font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; gap: 7px;
    background: var(--btn-fill, var(--surface-2)); color: var(--text); }
  .sb-btn:hover { background: var(--btn-fill-hover, var(--surface-2)); }
  .sb-btn.quiet { background: transparent; border-color: var(--border); color: var(--text); font-weight: 500; }
  .sb-btn:focus-visible, .sb-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sb-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 12px; }
  .sb-empty { color: var(--muted); font-size: 13.5px; margin: 0; }
  .sb-link { position: relative; border: 0; background: none; color: var(--text); font: inherit; font-size: 13px; text-decoration: underline;
    text-decoration-color: color-mix(in srgb, var(--text) 35%, transparent); text-underline-offset: 3px;
    cursor: pointer; padding: 4px 0; min-height: 30px; display: inline-flex; align-items: center; gap: 5px; }
  .sb-note { font-size: 12.5px; color: var(--muted); line-height: 1.5; margin: 10px 0 0; }
  .sb-sched-list { display: flex; flex-direction: column; border: 1px solid var(--border); border-radius: 12px; overflow: hidden; background: color-mix(in srgb, var(--surface) 45%, var(--bg)); }
  .sb-sched-list:empty { display: none; }
  .sb-sched { border-top: 1px solid var(--border-light, var(--border)); transition: background .15s; }
  .sb-sched.open { background: color-mix(in srgb, var(--text) 3%, transparent); }
  .sb-sched-toggle { width: 100%; display: flex; align-items: center; gap: 10px; min-height: 54px; padding: 9px 16px 9px 12px;
    border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
  @media (hover: hover) { .sb-sched:not(.open):hover { background: var(--surface); } }
  .sb-sched-toggle:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
  .sb-sched-chev { flex: none; color: var(--muted); transition: transform .18s ease; }
  .sb-sched.open .sb-sched-chev, details[open] > summary .sb-sched-chev { transform: rotate(90deg); }
  .sb-sched-text { flex: 1; min-width: 0; }
  .sb-sched-title { display: block; font-size: 14px; font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; }
  .sb-sched.paused .sb-sched-title { color: var(--muted); }
  .sb-sched-when { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 2px;
    color: var(--muted); font-size: 12.5px; }
  .sb-sched-when > span { display: inline-flex; align-items: center; gap: 6px; }
  .sb-tag { font-size: 12px; font-weight: 500; padding: 0 6px; border-radius: 5px; background: var(--surface-2); color: var(--muted); }
  .sb-tag.busy { color: var(--text); }
  .sb-tag.bad { color: var(--danger-text); background: color-mix(in srgb, var(--danger) 14%, transparent); }
  .sb-sched-body { padding: 2px 16px 14px 36px; display: flex; flex-direction: column; gap: 12px; }
  .sb-facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 18px; margin: 0; font-size: 13px; }
  .sb-facts dt { color: var(--muted); }
  .sb-facts dd { margin: 0; overflow-wrap: anywhere; }
  .sb-sched-label { font-size: 13px; font-weight: 500; color: var(--muted); margin: 0 0 5px; }
  .sb-sched pre { white-space: pre-wrap; font: 14px/1.5 var(--font); margin: 0; color: var(--text);
    background: var(--surface-2); border-radius: 10px; padding: 10px 12px; max-height: 320px; overflow: auto; }
  .sb-sched-actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  @media (max-width: 680px) {
    .sb-sched-toggle { padding: 14px 14px 14px 10px; gap: 10px; min-height: 68px; }
    .sb-sched-body { padding: 2px 14px 16px 14px; }
    .sb-facts { grid-template-columns: minmax(0, 1fr); gap: 2px; }
    .sb-facts dd { margin-bottom: 8px; }
  }
  @media (prefers-reduced-motion: reduce) { .sb-sched, .sb-sched-chev { transition: none; } }
  .sb-small { position: relative; min-height: 30px; padding: 0 11px; border-radius: 8px; border: 1px solid var(--border);
    background: transparent; color: var(--text); font: inherit; font-size: 13px; font-weight: 500; cursor: pointer;
    display: inline-flex; align-items: center; gap: 6px; }
  .sb-small.danger { color: var(--danger-text); }
  .sb-small:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .sb-small:disabled { opacity: .5; cursor: default; }
  @media (prefers-reduced-motion: reduce) { .sb-orb.busy::before { animation: none; opacity: .4; } .sb-pill { transition: none; } }
  /* First open: one calm loader in the page's place, beside the menu, until everything the screens
     read has arrived. A moment late, so a quick open doesn't flash it. */
  .sb-loading { min-height: 60vh; display: flex; flex-direction: column; align-items: center; justify-content: center;
    gap: 16px; padding: 24px; text-align: center; animation: sb-late .2s .2s both; }
  @keyframes sb-late { from { opacity: 0 } }
  .sb-spinner { width: 24px; height: 24px; border-radius: 50%; border: 2px solid var(--border);
    border-top-color: var(--accent); animation: sb-spin .8s linear infinite; }
  @keyframes sb-spin { to { transform: rotate(360deg) } }
  .sb-loading p { margin: 0; color: var(--muted); font-size: var(--sb-body, 15px); }
  @media (prefers-reduced-motion: reduce) { .sb-spinner { animation: sb-fade 1.6s ease-in-out infinite alternate; } }
  @keyframes sb-fade { from { opacity: 1 } to { opacity: .35 } }
`

// A page's title. It stays visible on narrow windows, where the menu bar
// shows icons only.
function PageHead({ title }) {
  return <header className="sb-page-head"><h1>{title}</h1></header>
}

function api(token, path, options = {}) {
  return fetch(path, {
    ...options,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
  })
}

function ago(seconds) {
  if (!seconds) return ''
  const diff = Math.max(0, Date.now() / 1000 - seconds)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  if (diff < 60) return rtf.format(-Math.round(diff), 'second')
  if (diff < 3600) return rtf.format(-Math.round(diff / 60), 'minute')
  if (diff < 86400) return rtf.format(-Math.round(diff / 3600), 'hour')
  return rtf.format(-Math.round(diff / 86400), 'day')
}

function openChat(chatId) {
  window.parent.postMessage({ type: 'moebius:open-chat', chatId }, '*')
}

function useChatList() {
  const [choices, setChoices] = useState(CHAT_LIST_DEFAULTS)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    try {
      const saved = await window.mobius.storage.get(CHAT_LIST_OWNER)
      const next = { ...CHAT_LIST_DEFAULTS }
      for (const key of Object.keys(next)) if (typeof saved?.[key] === 'boolean') next[key] = saved[key]
      setChoices(next)
    } catch { /* keep what is shown; the next refresh tries again */ }
  }, [])
  const set = useCallback(async (kind, show) => {
    const next = { ...choices, [kind]: show }
    setBusy(true)
    try {
      await window.mobius.storage.set(CHAT_LIST_OWNER, next)
      setChoices(next)
      setError('')
    } catch {
      setError('Couldn’t save that change. Try again.')
    }
    setBusy(false)
  }, [choices])
  return { choices, busy, error, reload, set }
}

function ThreadReplies() {
  const file = 'thread-replies-owner.json'
  const [requireMention, setRequireMention] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    window.mobius.storage.get(file).then((saved) => {
      if (active) setRequireMention(saved?.require_mention !== false)
    }).catch(() => {
      if (active) setError('Couldn’t load this setting. Reopen Settings to try again.')
    })
    return () => { active = false }
  }, [])

  async function toggle() {
    setBusy(true)
    setError('')
    try {
      await window.mobius.storage.set(file, { require_mention: !requireMention })
      setRequireMention(!requireMention)
    } catch {
      setError('Couldn’t save that change. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="sb-card">
      <h2>Channel thread replies</h2>
      <div className="sb-row">
        <div className="sb-row-main">
          <div className="sb-row-title" id="sb-require-mention">Require an @mention for each reply</div>
          <div className="sb-row-hint" id="sb-require-mention-hint">
            Applies to existing and new channel threads. Use @Möbius resume replies to opt in to
            automatic replies in one thread. Read along can still offer help; @mention the bot to accept.
            DMs are unchanged.
          </div>
        </div>
        <button type="button" role="switch" className="sbp-toggle" aria-checked={requireMention === true}
          aria-labelledby="sb-require-mention" aria-describedby="sb-require-mention-hint"
          disabled={busy || requireMention === null} onClick={toggle}>
          <span className="track"><span className="knob" /></span>
        </button>
      </div>
      {error && <p className="sb-note" role="alert">{error}</p>}
    </section>
  )
}

function ChatList({ state }) {
  const { choices, busy, error, set } = state
  return (
    <section className="sb-card">
      <h2>Your Möbius chat list</h2>
      {CHAT_LIST_KINDS.map((k) => (
        <div className="sb-row" key={k.kind}>
          <div className="sb-row-main">
            <div className="sb-row-title" id={`sb-list-${k.kind}`}>{k.label}</div>
            <div className="sb-row-hint">{k.hint}</div>
          </div>
          <button type="button" role="switch" className="sbp-toggle" aria-checked={choices[k.kind]}
            aria-labelledby={`sb-list-${k.kind}`} disabled={busy}
            onClick={() => set(k.kind, !choices[k.kind])}>
            <span className="track"><span className="knob" /></span>
          </button>
        </div>
      ))}
      {error && <p className="sbp-error" role="alert">{error}</p>}
      <p className="sb-note">
        Hidden chats keep working and still open from Logs and Scheduled tasks. They also stay out of the
        recent chats new Möbius chats are given as context. Switching moves existing chats too, within a minute.
      </p>
    </section>
  )
}

function useSchedules() {
  const [list, setList] = useState([])
  const [choices, setChoices] = useState({ paused: [], deleted: [], full: [], run_now: {} })
  const [error, setError] = useState('')
  const reload = useCallback(async () => {
    try {
      const [saved, owner] = await Promise.all([
        window.mobius.storage.get(SCHEDULES), window.mobius.storage.get(SCHEDULE_OWNER),
      ])
      setList(Array.isArray(saved?.schedules) ? saved.schedules : [])
      setChoices({
        paused: owner?.paused || [], deleted: owner?.deleted || [], full: owner?.full || [],
        run_now: owner?.run_now && typeof owner.run_now === 'object' ? owner.run_now : {},
      })
      setError('')
    } catch {
      setError('Couldn’t read the schedules. They will reload shortly.')
    }
  }, [])
  const save = useCallback(async (choice) => {
    // Drop Run now presses for schedules that are gone, such as a one-time
    // post the bridge removed a day after its moment, so the file never grows.
    const ids = new Set(list.map((s) => s.id))
    const runNow = Object.fromEntries(Object.entries(choice.run_now || {}).filter(([id]) => ids.has(id)))
    const next = { ...choice, run_now: runNow }
    try {
      await window.mobius.storage.set(SCHEDULE_OWNER, next)
      setChoices(next)
      setError('')
    } catch {
      setError('Couldn’t save that change. Try again.')
    }
  }, [list])
  return { list, choices, error, reload, save }
}

// "Every day at 3:00 PM" in the viewer's own words and clock, from the schedule's
// days/date/time; the bridge's English `when` stays the fallback. The zone is
// named only when it differs from the viewer's.
function scheduleWhen(s) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.time || '')
  const hourly = s.cadence === 'hourly'
  if (!m && !hourly) return s.when ? s.when[0].toUpperCase() + s.when.slice(1) : ''
  const at = m && new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })
    .format(new Date(Date.UTC(2024, 0, 1, +m[1], +m[2])))
  // 2024-01-01 was a Monday, so day d (1 = Monday) is Jan d.
  const dayName = (d, width) => new Intl.DateTimeFormat(undefined, { weekday: width, timeZone: 'UTC' })
    .format(new Date(Date.UTC(2024, 0, d)))
  let on
  if (s.date && /^\d{4}-\d{2}-\d{2}$/.test(s.date)) {
    const [y, mo, d] = s.date.split('-').map(Number)
    on = 'Once on ' + new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
      .format(new Date(Date.UTC(y, mo - 1, d)))
  } else {
    const days = [...new Set(s.days || [])].sort()
    if (days.length === 7) on = 'Every day'
    else if (days.join() === '1,2,3,4,5') on = 'Every weekday'
    else if (days.join() === '6,7') on = 'Every weekend'
    else if (days.length === 1) on = `Every ${dayName(days[0], 'long')}`
    else on = 'Every ' + new Intl.ListFormat(undefined, { type: 'conjunction' }).format(days.map((d) => dayName(d, 'short')))
  }
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone
  const when = hourly
    ? on === 'Every day' ? 'Every hour' : `Every hour · ${on}`
    : `${on} at ${at}`
  return `${when}${s.tz && s.tz !== here ? ` (${s.tz.replace(/_/g, ' ')})` : ''}`
}

// Where a post lands. A direct message is sent by the bot to a person (the one
// named in `to`, or whoever set it up in their own DM with the bot), so the
// bridge's "a direct message to the Möbius bot" would read backwards here.
function scheduleDestination(s) {
  const to = s.to?.name || (String(s.channel || '').startsWith('D')
    ? (s.created_by?.name || 'the person who set it up') : '')
  return to ? `Direct message from the Möbius bot to ${to}` : s.where
}

const SCHEDULE_TABS = [
  { id: 'all', label: 'All tasks', keep: () => true },
  { id: 'active', label: 'Active', keep: (s, paused) => !paused },
  { id: 'paused', label: 'Paused', keep: (s, paused) => paused },
]

function Schedules({ state }) {
  const { list, choices, error, save } = state
  const [confirming, setConfirming] = useState('')
  const [tab, setTab] = useState('all')
  const [open, setOpen] = useState('')
  const live = list.filter((s) => !choices.deleted.includes(s.id))
  const counts = Object.fromEntries(SCHEDULE_TABS.map((t) => [t.id, live.filter((s) => t.keep(s, choices.paused.includes(s.id))).length]))
  const current = SCHEDULE_TABS.find((t) => t.id === tab) || SCHEDULE_TABS[0]
  const shown = live.filter((s) => current.keep(s, choices.paused.includes(s.id)))
  const toggle = (id) => {
    const paused = choices.paused.includes(id)
      ? choices.paused.filter((x) => x !== id) : [...choices.paused, id]
    save({ ...choices, paused })
  }
  const remove = (id) => {
    setConfirming('')
    const { [id]: _pressed, ...runNow } = choices.run_now
    save({
      ...choices, paused: choices.paused.filter((x) => x !== id),
      full: choices.full.filter((x) => x !== id), deleted: [...choices.deleted, id], run_now: runNow,
    })
  }
  const runNow = (id) => {
    setConfirming('')
    // Always above the last press, so a device whose clock is behind another's
    // is never ignored; the running bridge doesn't judge a press by its time.
    const seen = list.find((s) => s.id === id)?.run_now_seen || 0
    const pressed = Math.max(Date.now(), (choices.run_now[id] || 0) + 1, seen + 1)
    save({ ...choices, run_now: { ...choices.run_now, [id]: pressed } })
  }
  const setFull = (id, on) => {
    setConfirming('')
    save({ ...choices, full: on ? [...choices.full.filter((x) => x !== id), id] : choices.full.filter((x) => x !== id) })
  }
  return (
    <>
      <div className="sb-pills" role="group" aria-label="Show scheduled tasks">
        {SCHEDULE_TABS.map((t) => (
          <button key={t.id} type="button" className="sb-pill" aria-pressed={tab === t.id}
            onClick={() => setTab(t.id)}>
            {t.label}<span className="sb-pill-count">{counts[t.id]}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 && (
        <p className="sb-empty">
          {live.length === 0
            ? 'None yet. Anyone you allow can ask the bot, for example “every morning at 9, post what’s new in AI here”, and it appears here.'
            : tab === 'paused' ? 'Nothing is paused.' : 'Every scheduled task is paused.'}
        </p>
      )}
      <div className="sb-sched-list">
        {shown.map((s) => {
          const paused = choices.paused.includes(s.id)
          const full = choices.full.includes(s.id)
          const last = s.last
          const isOpen = open === s.id
          // Pressed, and the bridge hasn't taken the press yet (it looks every half minute).
          const starting = !s.running && (choices.run_now[s.id] || 0) > (s.run_now_seen || 0)
          const bodyId = `sb-sched-${s.id}`
          return (
            <div className={`sb-sched${isOpen ? ' open' : ''}${paused ? ' paused' : ''}`} key={s.id}>
              <button type="button" className="sb-sched-toggle" aria-expanded={isOpen} aria-controls={bodyId}
                onClick={() => { setOpen(isOpen ? '' : s.id); setConfirming('') }}>
                <ChevronRight className="sb-sched-chev" width={16} height={16} aria-hidden="true" />
                <span className="sb-sched-text">
                  <span className="sb-sched-title">{s.title}</span>
                  <span className="sb-sched-when">
                    {paused && <span className="sb-tag">Paused</span>}
                    {s.running && <span className="sb-tag busy">Posting now</span>}
                    {starting && <span className="sb-tag busy">Starting</span>}
                    {!s.running && last?.outcome === 'failed' && <span className="sb-tag bad">Didn’t post</span>}
                    <span><Clock width={13} height={13} aria-hidden="true" />{scheduleWhen(s)}</span>
                  </span>
                </span>
              </button>
              {isOpen && (
                <div className="sb-sched-body" id={bodyId}>
                  <dl className="sb-facts">
                    <dt>Posts to</dt>
                    <dd>{scheduleDestination(s)}</dd>
                    <dt>Set up by</dt>
                    <dd>
                      {s.created_by?.name || 'someone'}
                      {s.asked_where && s.asked_in !== s.channel ? `, from ${s.asked_where}` : ''}
                      {s.created_at ? ` · ${ago(s.created_at)}` : ''}
                    </dd>
                    <dt>Access</dt>
                    <dd>{full ? 'Full access: runs as you, with everything your agent can reach except Gmail'
                      : 'Web only: searches the web and opens public pages'}</dd>
                    <dt>Last run</dt>
                    <dd>
                      {s.running ? 'Writing a post now…'
                        : starting ? 'Starting a run now…'
                        : last ? `${LAST_RUN[last.outcome] || last.outcome} ${ago(last.at)}${last.detail ? `: ${last.detail}` : ''}`
                          : 'Hasn’t posted yet'}
                    </dd>
                  </dl>
                  <div>
                    <p className="sb-sched-label">Instructions</p>
                    <pre>{s.instructions}</pre>
                  </div>
                  <div className="sb-sched-actions">
                    {!paused && (
                      <button type="button" className="sb-small" disabled={s.running || starting}
                        title="Writes and posts it once right away. Its schedule stays the same."
                        onClick={() => runNow(s.id)}>
                        <Play width={14} height={14} aria-hidden="true" />
                        {starting ? 'Starting…' : s.running ? 'Posting now…' : 'Run now'}
                      </button>
                    )}
                    <button type="button" className="sb-small" onClick={() => toggle(s.id)}>
                      {paused ? 'Resume' : 'Pause'}
                    </button>
                    {full ? (
                      <button type="button" className="sb-small" onClick={() => setFull(s.id, false)}>Back to web only</button>
                    ) : confirming === `full:${s.id}` ? (
                      <>
                        <button type="button" className="sb-small" onClick={() => setFull(s.id, true)}>Yes, run it as me</button>
                        <button type="button" className="sb-small" onClick={() => setConfirming('')}>Keep web only</button>
                      </>
                    ) : (
                      <button type="button" className="sb-small" onClick={() => setConfirming(`full:${s.id}`)}>Give full access</button>
                    )}
                    {confirming === s.id ? (
                      <>
                        <button type="button" className="sb-small danger" onClick={() => remove(s.id)}>Delete for good</button>
                        <button type="button" className="sb-small" onClick={() => setConfirming('')}>Keep it</button>
                      </>
                    ) : (
                      <button type="button" className="sb-small danger" onClick={() => setConfirming(s.id)}>Delete</button>
                    )}
                    {last?.chat_id && (
                      <button type="button" className="sb-link" onClick={() => openChat(last.chat_id)}>
                        <Chat width={14} height={14} />Last run
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </div>
      {error && <p className="sbp-error" role="alert">{error}</p>}
    </>
  )
}

export default function App({ token, appId }) {
  const [status, setStatus] = useState(null)
  const [deleted, setDeleted] = useState(null) // SlackApp.jsx DELETED_FILE: the Slack app deleted from here
  const [keys, setKeys] = useState({})
  const keysSeen = useRef({}) // the last check's answers, to notice a key just allowed
  const [asking, setAsking] = useState(false)
  // An app made for Add to Slack signs its bot in instead of a pasted bot
  // token: then only the app-level token is asked for.
  const signin = useBotSignin(token)
  const keyRequests = signin.key ? KEY_REQUESTS.filter((r) => r.key !== BOT_KEY) : KEY_REQUESTS
  const [error, setError] = useState('')
  const [page, setPage] = useState('home')
  const [iconFailed, setIconFailed] = useState(false)
  const [logShown, setLogShown] = useState(LOG_PAGE)
  const mainRef = useRef(null)
  // What Settings' Delete Slack app said, carried to Home until the next move.
  const [deletedNote, setDeletedNote] = useState('')
  const go = useCallback((id) => { setPage(id); setDeletedNote(''); mainRef.current?.scrollTo?.(0, 0) }, [])
  const people = usePeople()
  const reloadPeople = people.reload
  const schedules = useSchedules()
  const reloadSchedules = schedules.reload
  const channels = useChannels()
  const reloadChannels = channels.reload
  const approvals = useApprovals()
  const integrations = useIntegrations(token, appId)
  // Back from Settings mid-way through turning on an integration, in a new
  // frame: open where the owner was, so the allow step follows.
  const resumeTo = integrations.resumeTo
  useEffect(() => { if (resumeTo) go('integrations') }, [resumeTo, go])
  // A delete whose cleanup didn't all save finishes when the app opens.
  const owedCleanup = useOwedCleanup(token)
  const audiences = useAudiences()
  const reloadAudiences = audiences.reload
  const reloadApprovals = approvals.reload
  const shared = useSharedSkills()
  const reloadShared = shared.reload
  const drafts = useDrafts()
  const reloadDrafts = drafts.reload
  const chatList = useChatList()
  const reloadChatList = chatList.reload

  // False until the first load has settled (read or failed), so the app never
  // flashes Offline and the setup steps before the bridge's status arrives.
  const [loaded, setLoaded] = useState(false)
  const [setupReady, setSetupReady] = useState(false) // CreateApp's onReady
  const [settingUp, setSettingUp] = useState(false) // CreateApp's onSetup
  const readStatus = useCallback(async () => {
    try {
      const value = await window.mobius.storage.get('status.json')
      setStatus(value || null)
      setError('')
      setDeleted(await window.mobius.storage.get(DELETED_FILE).catch(() => null))
    } catch {
      setError('Couldn’t read the bridge status. It will retry.')
    }
  }, [])
  const load = useCallback(async () => {
    const reads = [
      reloadPeople(), reloadSchedules(), reloadChannels(), reloadApprovals(),
      reloadShared(), reloadDrafts(), reloadChatList(), reloadAudiences(),
    ]
    await readStatus()
    await Promise.allSettled(reads)
    setLoaded(true)
  }, [reloadPeople, reloadSchedules, reloadChannels, reloadApprovals, reloadShared, reloadDrafts, reloadChatList, reloadAudiences])

  const cleanupPhase = owedCleanup?.phase
  useEffect(() => { if (cleanupPhase === 'done') load() }, [cleanupPhase, load])

  // quiet: a re-check while a key waits on the owner, with no busy button.
  const checkKeys = useCallback(async (quiet = false) => {
    if (!quiet) { setAsking(true); setError('') }
    const next = {}
    for (const request of keyRequests) {
      try {
        const res = await api(token, '/api/keys/requests', {
          method: 'POST',
          body: JSON.stringify({
            key: request.key, reason: request.reason, sites: request.sites,
            inject: { type: 'header', name: 'Authorization', prefix: 'Bearer ' },
          }),
        })
        const body = await res.json().catch(() => ({}))
        // An allowed key asked for a site it lacks (image downloads) waits on
        // that ask alone; the key keeps working everywhere it already did.
        const widening = body.status === 'granted' && body.sites_not_allowed?.length
        next[request.key] = !res.ok ? 'error' : widening ? `sites-${body.sites_request}` : body.status
      } catch {
        next[request.key] = 'error'
      }
    }
    // A token the owner just allowed (seen waiting or refused before): tell
    // the bridge, which reconnects with it even while an old connection runs.
    const before = keysSeen.current
    keysSeen.current = next
    if (Object.entries(next).some(([key, value]) => value === 'granted' && JUST_ALLOWED.has(before[key]))) {
      window.mobius.storage.set('keys-allowed.json', { at: Date.now() }).catch(() => {})
    }
    setKeys(next)
    if (!quiet) setAsking(false)
  }, [token, signin.key]) // eslint-disable-line react-hooks/exhaustive-deps
  const askForKeys = useCallback(() => checkKeys(false), [checkKeys])
  const readKeys = useCallback(() => checkKeys(true), [checkKeys])
  // While the owner answers the window over this app, notice their answer.
  const keyWaiting = Object.values(keys).some((v) => v === 'pending' || v === 'sites-pending')
  useEffect(() => {
    if (!keyWaiting) return undefined
    const timer = setInterval(() => { if (window.mobius.visible !== false) checkKeys(true) }, 5000)
    return () => clearInterval(timer)
  }, [keyWaiting, checkKeys])

  useEffect(() => {
    load()
    const timer = setInterval(() => { if (window.mobius.visible !== false) load() }, 10000)
    const off = window.mobius.onVisibilityChange?.((visible) => { if (visible) load() })
    return () => { clearInterval(timer); off?.() }
  }, [load])
  // Keys are asked for here only when the owner presses a button, into the
  // token rows' spots in Settings. The setup steps (CreateApp.jsx) ask as they
  // show, into their own spots. KeyClaims keeps a request still waiting quiet
  // on pages without its spot. Until asked, a token's answer is unknown here,
  // and its row shows no badge.

  const fresh = status && Date.now() / 1000 - (status.updated_at || 0) < STALE_SECONDS
  // The bridge rewrites its status at least once a minute; stale means stopped.
  let stateName = status?.state || 'offline'
  if (!fresh) stateName = 'offline'
  // The Slack app was deleted from here: until another app connects, say so,
  // even while the bridge hasn't noticed yet.
  const appDeleted = stillDeleted(deleted, status, signin)
  // A deleted app reads as no app yet, as on a fresh install: no "deleted"
  // status, Home leads with Create new app.
  const view = appDeleted ? STATES.needs_keys : STATES[stateName] || STATES.offline
  // A Slack app is connected: answering now, or briefly refreshing a
  // connection the bridge already had. Home offers Create new app otherwise.
  const appConnected = !appDeleted && (stateName === 'connected' || (view.tone === 'busy' && !!status?.bot))
  // The owner is waiting for a new Slack app to connect: look often, so this
  // window says so about when Slack's own message arrives.
  const watching = settingUp && stateName !== 'connected'
  useEffect(() => {
    if (!watching) return undefined
    const timer = setInterval(() => { if (window.mobius.visible !== false) readStatus() }, 2000)
    return () => clearInterval(timer)
  }, [watching, readStatus])
  // Why Slack refused the bridge's tokens; null while nothing is wrong with them.
  const refused = fresh && (stateName === 'error' || /another Slack app/.test(status?.detail || ''))
    ? { words: status.detail || 'Slack refused the connection.', at: status.updated_at * 1000 } : null
  // The token was just added here: the bridge isn't waiting for keys but about to connect with them.
  const headline = watching && !refused && view === STATES.needs_keys ? STATES.connecting : view
  // The Slack app whose sign-in Slack refused to renew, '' for none. The vault
  // still holds that sign-in and calls it signed in, so only the bridge tells,
  // until a newer sign-in here.
  const saidSignedOut = (fresh && status.signed_out_app) || ''
  const signedOutApp = saidSignedOut && status.updated_at * 1000 > signin.doneAt ? saidSignedOut : ''
  // Signed in again, perhaps: this window can miss the news (it reloaded, or
  // the message never came), so on opening, on coming back and on that news the
  // bridge tries now, not after its wait, and its fresh answer decides.
  useEffect(() => {
    if (!saidSignedOut) return undefined
    const retry = () => window.mobius.storage.set('keys-allowed.json', { at: Date.now() }).catch(() => {})
    retry()
    let shown = window.mobius.visible !== false
    const off = window.mobius.onVisibilityChange?.((visible) => { if (visible && !shown) retry(); shown = visible })
    return () => { off?.() }
  }, [saidSignedOut, signin.doneAt])
  // The bridge says something new about why it waits: its sign-in may be gone.
  const refreshSignin = signin.refresh
  useEffect(() => { if (settingUp && status?.detail) refreshSignin() }, [settingUp, status?.detail, refreshSignin])
  // Another app connected since: the note has done its job.
  useEffect(() => {
    if (!deleted || appDeleted || stateName !== 'connected') return
    setDeleted(null)
    window.mobius.storage.set(DELETED_FILE, null).catch(() => {})
  }, [deleted, appDeleted, stateName])
  const widening = (value) => typeof value === 'string' && value.startsWith('sites-')
  // Every key allowed while the bridge waits for keys: tell it, so it checks
  // on its next run instead of finishing its 10-minute wait. Once per wait.
  const keysAllowed = keyRequests.length > 0 && keyRequests.every((r) => keys[r.key] === 'granted' || widening(keys[r.key]))
  const toldAllowed = useRef(false)
  useEffect(() => {
    if (stateName !== 'needs_keys') { toldAllowed.current = false; return }
    if (!keysAllowed || toldAllowed.current) return
    toldAllowed.current = true
    window.mobius.storage.set('keys-allowed.json', { at: Date.now() }).catch(() => { toldAllowed.current = false })
  }, [stateName, keysAllowed])
  // A declined site is settled: asking again only gets the same refusal, so
  // it counts as ready and the owner changes it in Settings › Keys.
  const imagesDeclined = (value) => value === 'sites-denied'
  const imagesWaiting = keyRequests.some((r) => widening(keys[r.key]) && !imagesDeclined(keys[r.key]))
  const signinNeeded = !!signin.key && signin.signedIn === false
  const keysReady = ((keyRequests.every((r) => keys[r.key] === 'granted' || imagesDeclined(keys[r.key]))
    && !(signin.key && signin.signedIn !== true)) || stateName === 'connected') && !imagesWaiting
  const activity = status?.activity || []
  // The menu's numbers: Team's waiting people ask for the owner (accent), the
  // others are quiet totals, as in Contribute.
  const scheduledCount = schedules.list.filter((x) => !schedules.choices.deleted.includes(x.id)).length
  const menuCounts = {
    channels: channels.channels.length ? { value: channels.channels.length } : null,
    scheduled: scheduledCount ? { value: scheduledCount } : null,
    skills: shared.loaded && shared.skills.length ? { value: shared.skills.length } : null,
    team: people.pending?.length ? { value: people.pending.length, you: true } : null,
  }

  // Waiting for keys shows on Settings, above the tokens it waits for; Home
  // then leads with Create new app.
  const waitingForKeys = stateName === 'needs_keys' || appDeleted
  let sub = 'Möbius checks for the connection every minute.'
  if (waitingForKeys && signinNeeded) {
    sub = 'Press Add to Slack below to sign the bridge in to your Slack workspace. It connects within a few minutes.'
  } else if (waitingForKeys && signin.key) {
    sub = 'Add the app-level token below. The bridge connects within a few minutes of approval.'
  } else if (waitingForKeys) {
    sub = 'Add the two Slack tokens below. The bridge connects within a few minutes of approval.'
  } else if (stateName === 'connected') {
    sub = `Answering as @${status.bot?.name || 'bot'} in ${status.bot?.team || 'your workspace'}${status.since ? `, since ${ago(status.since)}` : ''}.`
  } else if (stateName === 'error') {
    sub = status?.detail || 'Check your Slack app setup in Settings.'
  } else if (stateName === 'offline') {
    sub = 'The bridge starts within a minute of installing. If this stays, check the steps in Settings.'
  }

  const badge = (value) => {
    if (value === 'granted') return <span className="sb-badge ok">Allowed</span>
    if (value === 'pending') return <span className="sb-badge warn">Waiting for you</span>
    if (value === 'denied') return <span className="sb-badge bad">Declined</span>
    if (value === 'paused') return <span className="sb-badge warn">Paused</span>
    if (value === 'error') return <span className="sb-badge bad">Couldn’t ask</span>
    if (value === 'sites-pending') return <span className="sb-badge warn">Images: waiting for you</span>
    if (value === 'sites-denied') return <span className="sb-badge bad">Images declined</span>
    if (widening(value)) return <span className="sb-badge warn">Images: not allowed yet</span>
    // Not asked yet this visit (see checkKeys): unknown, so no claim.
    return value === undefined ? null : <span className="sb-badge">Not added</span>
  }

  // The menu and header show from the first paint; only the page waits, behind
  // a loader in its place. Home is built hidden behind it until its setup card
  // can show in one piece (CreateApp's onReady), each time Home opens. KeyClaims
  // is already up by then, so the token that card asks for can't open as a
  // window over the app.
  const read = loaded && signin.loaded
  const opening = !read || (page === 'home' && !setupReady)
  return (
    <div className="sb-root">
      <style>{CSS + PEOPLE_CSS + SLACK_APP_CSS + CREATE_APP_CSS + DELETE_APP_CSS + CHANNELS_CSS + APPROVALS_CSS + SKILLS_CSS + USAGE_CSS + INTEGRATIONS_CSS}</style>
      <KeyClaims names={[CONFIG_KEY, ...KEY_REQUESTS.map((r) => r.key), signin.key]} />
      <header className="sb-header">
        <div className="sb-brand">
          {appId && !iconFailed
            ? <img src={`/api/apps/${appId}/icon?size=64`} alt="" width={22} height={22} onError={() => setIconFailed(true)} />
            : <span className="sb-brand-fallback" aria-hidden="true">S</span>}
          <span className="sb-brand-name">Möbius for Slack</span>
        </div>
        <div className="sb-toolbar">
          {/* Unknown until the bridge's status is read: nothing, not Offline. */}
          {read && <span className={`sb-conn tone-${headline.tone}`} role="status">
            <span className="sb-conn-dot" aria-hidden="true" />
            <span className="sb-conn-word"><strong>{headline.title}</strong></span>
          </span>}
          <button type="button" className="sb-head-settings" title="Settings" aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => go('settings')}>
            <Settings width={16} height={16} aria-hidden="true" /><span className="sb-head-settings-word">Settings</span>
          </button>
        </div>
      </header>
      <div className="sb-layout">
      <aside className="sb-rail">
        <nav className="sb-rail-views" aria-label="Möbius for Slack">
          {PAGES.map(({ id, label, Icon }) => (
            <button key={id} type="button" className="sb-rail-item" aria-current={page === id ? 'page' : undefined}
              onClick={() => go(id)}>
              <Icon width={16} height={16} aria-hidden="true" />
              <span className="sb-rail-label">{label}</span>
              {menuCounts[id]?.you
                ? <b className="sb-rail-count" aria-label={`${menuCounts[id].value} waiting`}>{menuCounts[id].value}</b>
                : menuCounts[id] ? <span className="sb-rail-total">{menuCounts[id].value}</span> : null}
            </button>
          ))}
        </nav>
        <div className="sb-rail-foot">
          <button type="button" className="sb-rail-item" aria-current={page === 'settings' ? 'page' : undefined}
            onClick={() => go('settings')}>
            <Settings width={16} height={16} aria-hidden="true" /><span className="sb-rail-label">Settings</span>
          </button>
        </div>
      </aside>
      <main className="sb-main" ref={mainRef}>
      <div className="sb-seg-bar">
        <div className="sb-seg" role="group" aria-label="Möbius for Slack views">
          {PAGES.map(({ id, label, Icon }) => {
            // Icons only in the bar; the name is the button's label and tooltip,
            // and only a count waiting on the owner shows.
            const c = menuCounts[id]?.you ? menuCounts[id] : null
            return (
              <button key={id} type="button" aria-pressed={page === id} title={label}
                aria-label={c ? `${label}, ${c.value} waiting` : label} onClick={() => go(id)}>
                <Icon width={18} height={18} aria-hidden="true" />
                {c ? <b className="sb-seg-badge" aria-hidden="true">{c.value}</b> : null}
              </button>
            )
          })}
        </div>
      </div>
      {opening && (
        <div className="sb-loading" role="status">
          <div className="sb-spinner" aria-hidden="true" />
          <p>Loading…</p>
        </div>
      )}
      {!read ? null : page === 'scheduled' ? (
        <div className="sb-wrap">
          <PageHead title="Scheduled tasks" />
          <Schedules state={schedules} />
        </div>
      ) : page === 'channels' ? (
        <div className="sb-wrap">
          <PageHead title="Channels" />
          <section className="sb-card">
            <Channels state={channels} />
          </section>
        </div>
      ) : page === 'skills' ? (
        <div className="sb-wrap">
          <PageHead title="Skills" />
          <Skills shared={shared} channels={channels} drafts={drafts} />
        </div>
      ) : page === 'team' ? (
        <div className="sb-wrap">
          <PageHead title="Team" />
          <section className="sb-card">
            <People state={people} />
          </section>
        </div>
      ) : page === 'integrations' ? (
        <div className="sb-wrap">
          <PageHead title="Integrations" />
          <Integrations integrations={integrations} audiences={audiences} people={people.people} />
        </div>
      ) : page === 'usage' ? (
        <div className="sb-wrap">
          <PageHead title="Usage" />
          <Usage usage={status?.usage} />
        </div>
      ) : page === 'logs' ? (
        <div className="sb-wrap">
          <PageHead title="Logs" />
          <section className="sb-card">
            <h2>Recent requests</h2>
            {activity.length === 0 && <p className="sb-empty">Nothing yet. @mention the bot in Slack to try it.</p>}
            {activity.slice(0, logShown).map((a, i) => (
              <div className="sb-row" key={`${a.at}-${i}`}>
                {a.outcome === 'sent'
                  ? <CheckCircleFilled className="sb-log-ok" width={16} height={16} aria-hidden="true" />
                  : <ExclamationMarkCircle className="sb-log-bad" width={16} height={16} aria-hidden="true" />}
                <div className="sb-row-main">
                  <div className="sb-row-title">{a.name || a.user || 'Slack'} · {a.where || ''}</div>
                  <div className="sb-row-hint">
                    {a.outcome === 'sent' ? 'Sent to Möbius' : a.outcome === 'refused' ? `Turned away (${a.detail || 'not allowed'})` : `${a.outcome}${a.detail ? `: ${a.detail}` : ''}`} · {ago(a.at)}
                  </div>
                </div>
                {a.chat_id && (
                  <button type="button" className="sb-link"
                    onClick={() => openChat(a.chat_id)}>
                    <Chat width={14} height={14} />Open
                  </button>
                )}
              </div>
            ))}
            <div className="sb-actions">
              {activity.length > logShown && (
                <button type="button" className="sb-btn quiet" onClick={() => setLogShown((n) => n + LOG_PAGE)}>
                  <ChevronDown width={14} height={14} />Show more ({activity.length - logShown} older)
                </button>
              )}
              <button type="button" className="sb-btn quiet" onClick={load}><Reload width={14} height={14} />Refresh</button>
            </div>
          </section>
        </div>
      ) : page === 'settings' ? (
        <div className="sb-wrap">
          <PageHead title="Settings" />
          {waitingForKeys && (
            <section className={`sb-hero tone-${view.tone}`} aria-live="polite">
              <div className="sb-orb" aria-hidden="true" />
              <div>
                <h1>{view.title}</h1>
                <p className="sb-sub">{sub}</p>
                {status?.version && <p className="sb-version">Running version {status.version}</p>}
                {!appConnected && (
                  <div className="sb-actions">
                    <button type="button" className="sb-btn quiet" onClick={() => go('home')}>
                      <Plus width={14} height={14} aria-hidden="true" />No Slack app yet? Create one on Home
                    </button>
                  </div>
                )}
              </div>
            </section>
          )}
          <section className="sb-card">
            <h2>Slack tokens</h2>
            {signin.key && (
              <div className="sb-row">
                <Key width={16} height={16} aria-hidden="true" />
                <div className="sb-row-main">
                  <div className="sb-row-title">Slack sign-in</div>
                  <div className="sb-row-hint">
                    {signinNeeded
                      ? 'The bot’s access comes from Add to Slack. Press it to sign the bridge in to your workspace.'
                      : 'The bot’s access comes from Add to Slack, and Möbius renews it by itself.'}
                  </div>
                  {signinNeeded && <div className="sb-actions"><AddToSlack token={token} signin={signin} scopes={BOT_SCOPES} small /></div>}
                </div>
                {signin.signedIn === true ? <span className="sb-badge ok">Signed in</span>
                  : signinNeeded ? <span className="sb-badge warn">Not signed in</span> : <span className="sb-badge">Checking…</span>}
              </div>
            )}
            {keyRequests.map((r) => (
              <div className="sb-row" key={r.key}>
                <Key width={16} height={16} aria-hidden="true" />
                <div className="sb-row-main">
                  <div className="sb-row-title">{r.label}</div>
                  <div className="sb-row-hint">{r.hint}</div>
                  {imagesDeclined(keys[r.key]) ? (
                    <div className="sb-row-hint">
                      You declined image downloads for this token, so the bot tells people it couldn’t
                      open their images. To allow them, open Möbius Settings › Keys.
                    </div>
                  ) : widening(keys[r.key]) && (
                    <div className="sb-row-hint">
                      To see images people send the bot, allow this token on files.slack.com. Until then,
                      the bot answers their text and tells them it couldn’t open the image.
                    </div>
                  )}
                  <KeySpot name={r.key} />
                </div>
                {badge(widening(keys[r.key]) || stateName !== 'connected' || appDeleted ? keys[r.key] : 'granted')}
              </div>
            ))}
            {!keysReady && !keyRequests.every((r) => keys[r.key] === 'granted' || imagesDeclined(keys[r.key])) && (
              <div className="sb-actions">
                <button type="button" className="sb-btn" onClick={askForKeys} disabled={asking}>
                  <Key width={16} height={16} />{asking ? 'Asking…' : imagesWaiting ? 'Allow image downloads' : signin.key ? 'Add app-level token' : 'Add Slack tokens'}
                </button>
              </div>
            )}
            <p className="sb-note">
              Tokens go into your key vault and are only ever sent to Slack: slack.com, and files.slack.com
              to download the images people send the bot. This app never sees them.
            </p>
          </section>

          <ThreadReplies />
          <ChatList state={chatList} />

          <DeleteAppCard token={token} status={fresh ? status : null} deleted={deleted} signin={signin}
            botKey={signin.signedIn === true ? signin.key : BOT_KEY}
            botReady={!appDeleted && (stateName === 'connected' || keys[BOT_KEY] === 'granted' || signin.signedIn === true)}
            owed={owedCleanup} onDeleted={(_id, _gone, words) => { load(); go('home'); setDeletedNote(words || '') }} />
        </div>
      ) : (
      <div className="sb-wrap" hidden={opening}>
        {!waitingForKeys && !settingUp && (
        <section className={`sb-hero tone-${view.tone}`} aria-live="polite">
          <div className={`sb-orb ${view.tone === 'busy' ? 'busy' : ''}`} aria-hidden="true" />
          <div>
            <h1>{view.title}</h1>
            <p className="sb-sub">{sub}</p>
            {status?.version && <p className="sb-version">Running version {status.version}</p>}
            {!appDeleted && (['error', 'offline'].includes(stateName) || imagesWaiting || signinNeeded) && (
              <div className="sb-actions">
                {/* Pasting the address back happens in Settings. */}
                {signinNeeded && !signin.paste && <AddToSlack token={token} signin={signin} scopes={BOT_SCOPES} />}
                <button type="button" className="sb-btn quiet" onClick={() => go('settings')}>
                  <Settings width={14} height={14} aria-hidden="true" />Open Settings
                </button>
              </div>
            )}
          </div>
        </section>
        )}

        {error && <p className="sb-note" role="alert">{error}</p>}

        <CreateApp token={token} appId={appId} needs={NEEDS} keysReady={keysReady} connected={appConnected}
          connectedApp={stateName === 'connected' && status?.bot?.verified ? status.bot.app || '' : ''}
          asking={asking} onAddTokens={askForKeys} signin={signin} keys={keys} liveKey={status?.bot?.key} liveApp={status?.bot?.app || ''}
          notice={deletedNote} onReady={setSetupReady}
          connecting={!appDeleted && view.tone === 'busy' && !!status?.bot} team={status?.bot?.team} botName={status?.bot?.name}
          problem={refused} offline={stateName === 'offline'} signedOutApp={signedOutApp}
          activity={activity} onReadTokens={readKeys} onSetup={setSettingUp} />

        {fresh && status?.confinement === 'unavailable' && (
          <section className="sb-card sb-warn" role="status">
            <h2><ExclamationMarkCircle width={16} height={16} aria-hidden="true" />Update Möbius to use the limited levels</h2>
            <p className="sb-sub">
              This Möbius can’t keep a chat to web access yet. Until it’s updated, the bot turns away
              Limited people, reading along doesn’t look, and only
              schedules you gave full access post. Full people work as usual.
            </p>
          </section>
        )}

        <Approvals state={approvals} />
      </div>
      )}
      </main>
      </div>
    </div>
  )
}
