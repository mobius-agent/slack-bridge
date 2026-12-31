"""Who can use each integration: the owner keeps Gmail or Google Meet to
people they choose, among those with full access. A Full person kept from one
gets their own chat that Möbius never gives it to; Limited chats get none.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import asyncio
import json
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge_core as core  # noqa: E402
from test_bridge import BOT, ev, fast, make, settle  # noqa: E402,F401

ANA = {"id": "UANA", "name": "Ana Kovač", "level": "full"}
GMAIL_FOR_BEN = {"audiences": {"google/gmail": {"who": "chosen", "people": [{"id": "UBEN", "name": "Ben"}]}}}


def starts(api):
  return [body for m, p, body in api.mobius if p == "/api/app-chats/start"]


def serve(api, audiences):
  """Answer integrations.json with ``audiences`` (None: 404, 'broken': 503)."""
  plain = api.request

  def request(method, path, body=None, **kw):
    if method == "GET" and path.endswith("/" + core.INTEGRATIONS_FILE):
      api.mobius.append((method, path, body))
      if audiences is None:
        return 404, {}, b'{"detail":"Not found"}'
      if audiences == "broken":
        return 503, {}, b'{"detail":"unavailable"}'
      return 200, {}, json.dumps(audiences).encode()
    return plain(method, path, body, **kw)

  api.request = request


def test_an_integration_nobody_chose_people_for_is_for_everyone_with_full_access():
  assert core.withheld_integrations(core.NEVER_SAVED, "UANA") == ()
  assert core.withheld_integrations({"audiences": {"google/gmail": {"who": "full"}}}, "UANA") == ()


def test_a_chosen_integration_is_kept_from_everyone_not_named():
  assert core.withheld_integrations(GMAIL_FOR_BEN, "UBEN") == ()
  assert core.withheld_integrations(GMAIL_FOR_BEN, "UANA") == ("google/gmail",)


def test_an_unreadable_choice_keeps_the_integration_from_everyone():
  for entry in ("chosen", {"who": "chosen"}, {"who": "someone"}, {"who": "chosen", "people": "UANA"}):
    assert core.withheld_integrations({"audiences": {"google/calendar": entry}}, "UANA") == ("google/calendar",)


def test_the_bridge_knows_every_integration_its_manifest_may_ask_for():
  manifest = json.loads((Path(__file__).resolve().parents[1] / "mobius.json").read_text())
  assert sorted(core.OPTIONAL_CONNECTIONS) == sorted(manifest["agent"]["optional_connections"])


def test_a_full_person_kept_from_gmail_gets_a_chat_naming_only_the_rest(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  serve(api, GMAIL_FOR_BEN)

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="mail Ben", ts="2.0", channel="DANA"))
    api.answer("chat-1", "I can't use Gmail here.")
    await settle(b)

  asyncio.run(flow())
  [start] = starts(api)
  assert start["agent_access"] == {"connections": ["google/calendar"]}
  assert start["scope"] == "slack:T1:DANA:2.0:without-gmail"
  assert "can't use Gmail" in start["system_prompt"]
  assert b.state.threads["slack:T1:DANA:2.0:without-gmail"]["withheld"] == ["google/gmail"]


def send(api, b, ts="2.0"):
  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts=ts, channel="DANA"))
    if starts(api):
      api.answer(f"chat-{len(api.chats)}", "Hi.")
      await settle(b)
  asyncio.run(flow())


def unheld(api):
  """Gmail on, under a Möbius that doesn't show the owner each email first."""
  api.connections = [{"connection": "google/gmail", "allowed": True}]


def test_what_moebius_says_about_gmail_decides_whether_a_chat_may_have_it():
  def said(**gmail):
    return core.gmail_unheld({"connections": [{"connection": "google/gmail", **gmail}]})
  assert said(allowed=True, asks_before_sending=True) is False
  assert said(allowed=True) is True and said(allowed=True, asks_before_sending=False) is True
  assert said(allowed=False) is False   # off: Möbius gives it to no chat
  assert core.gmail_unheld({"connections": []}) is False
  for unreadable in ({}, None, [], {"connections": None}):
    assert core.gmail_unheld(unreadable) is None


def test_a_full_chat_gets_no_gmail_while_moebius_cannot_hold_each_email(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  unheld(api)
  send(api, b)
  [start] = starts(api)
  assert start["agent_access"] == {"connections": ["google/calendar"]}
  assert "the owner needs to update Möbius" in start["system_prompt"]
  assert "isn't one of them" not in start["system_prompt"]


@pytest.mark.parametrize("answer", [None, "dropped"])
def test_no_full_chat_starts_while_moebius_cannot_say_whether_it_holds_email(tmp_path, answer):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  api.connections = answer
  send(api, b)
  assert starts(api) == []


def test_an_approved_task_gets_no_gmail_while_moebius_cannot_hold_each_email(tmp_path):
  api, b = make(tmp_path)
  unheld(api)
  item = {"id": "a1", "task": "Email Ana.", "channel": "CDEV", "thread_ts": "9.0", "where": "#dev"}
  asyncio.run(b.run_approved(item))
  [start] = starts(api)
  assert start["agent_access"] == {"connections": ["google/calendar"]}
  assert "the owner needs to update Möbius" in start["system_prompt"]
  api.connections = None
  with pytest.raises(RuntimeError):
    asyncio.run(b.run_approved({**item, "id": "a2"}))
  assert len(starts(api)) == 1


@pytest.mark.parametrize("answer", [None, "dropped"])
def test_a_press_never_reaches_a_chat_that_could_send_unseen_email(tmp_path, answer):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  send(api, b)
  b.state.data["suggestions"]["s1"] = {
    "id": "s1", "scope": "slack:T1:DANA:2.0", "status": "pending", "action": "Send this email.",
    "why": "", "asked_at": time.time(), "channel": "DANA", "card": {"channel": "DANA", "ts": "5.0"}}
  press = core.Click("UANA", "approve", core.SUGGESTION, "s1", "DANA", "5.0", "2.0")
  unheld(api)
  asyncio.run(b.decide_suggestion(press, "Ana", "UANA"))
  sent = [p for m, p, _ in api.mobius if p.endswith("/messages")]
  assert sent == [] and b.state.data["suggestions"]["s1"]["status"] == "pending"
  assert "couldn't pass" not in json.dumps(api.calls[-1], ensure_ascii=False)
  assert "once the owner updates Möbius" in json.dumps(api.calls[-1], ensure_ascii=False)
  api.connections = answer   # Möbius couldn't say: nothing was sent, so either button still works
  asyncio.run(b.decide_suggestion(press, "Ana", "UANA"))
  assert "press again shortly" in json.dumps(api.calls[-1], ensure_ascii=False)
  assert "handoff" not in b.state.data["suggestions"]["s1"]
  del api.connections   # Möbius updated: the same press goes through
  asyncio.run(b.decide_suggestion(press, "Ana", "UANA"))
  assert len([p for m, p, _ in api.mobius if p.endswith("/messages")]) == 1


def test_someone_chosen_keeps_the_thread_chat_with_every_integration(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  serve(api, {"audiences": {"google/gmail": {"who": "chosen", "people": [{"id": "UANA"}]}}})

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="2.0", channel="DANA"))
    api.answer("chat-1", "Hi.")
    await settle(b)

  asyncio.run(flow())
  [start] = starts(api)
  assert "agent_access" not in start and start["scope"] == "slack:T1:DANA:2.0"
  assert "can't use" not in start["system_prompt"]


def test_keeping_gmail_from_someone_moves_their_thread_to_a_new_chat(tmp_path):
  api, b = make(tmp_path)
  api.thread_reply_settings = {"require_mention": False}
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  serve(api, None)  # never chosen

  async def flow():
    await b.on_event(ev(type="app_mention", user="UANA", text=f"<@{BOT}> read my mail", ts="3.0", channel="CDEV"))
    api.answer("chat-1", "Done.")
    await settle(b)
    serve(api, GMAIL_FOR_BEN)
    # A plain reply still counts: the thread is known.
    await b.on_event(ev(type="message", channel_type="channel", user="UANA", text="again",
                        ts="3.1", thread_ts="3.0", channel="CDEV"))
    api.answer("chat-2", "I can't use Gmail here.")
    await settle(b)

  asyncio.run(flow())
  first, second = starts(api)
  assert "agent_access" not in first
  assert second["agent_access"] == {"connections": ["google/calendar"]}
  # The chat that has Gmail never received the turn of someone kept from it.
  assert not any(p.endswith("/chat-1/messages") for _, p, _ in api.mobius)


def test_a_thread_only_a_kept_person_started_is_still_known():
  threads = {"slack:T1:CDEV:3.0:without-gmail": {}}
  assert core.thread_is_known(threads, "slack:T1:CDEV:3.0")
  assert not core.thread_is_known(threads, "slack:T1:CDEV:3")


def test_limited_people_are_never_asked_about_integrations(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [{**ANA, "level": "limited"}], "blocked": []}
  serve(api, "broken")

  async def flow():
    await b.on_event(ev(type="app_mention", user="UANA", text=f"<@{BOT}> hi", ts="4.0", channel="CDEV"))
    api.answer("chat-1", "Hi.")
    await settle(b)

  asyncio.run(flow())
  [start] = starts(api)
  assert start["agent_access"]["scope"] == "tools"


def test_no_full_chat_starts_while_the_choices_cant_be_read(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  serve(api, "broken")

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="5.0", channel="DANA"))

  asyncio.run(flow())
  assert starts(api) == []
  [post] = api.posts()
  assert "can't check access" in post["blocks"][0]["text"]


def test_a_moebius_that_cannot_keep_an_integration_back_starts_nothing(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  serve(api, GMAIL_FOR_BEN)
  json_call = api.json

  def older(method, path, body=None):
    if path == "/api/app-chats" and "scope" not in ((body or {}).get("agent_access") or {"scope": 1}):
      api.mobius.append((method, path, body))
      raise RuntimeError(f"{method} {path} -> 422: agent_access must be an object with scope")
    return json_call(method, path, body)

  api.json = older

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="6.0", channel="DANA"))

  asyncio.run(flow())
  assert starts(api) == []
  [post] = api.posts()
  assert "can't keep them to those people yet" in post["blocks"][0]["text"]
  # Limited people's confinement memory is untouched.
  assert "confine_unavailable_at" not in b.state.data


def test_a_saved_rule_without_a_known_who_keeps_the_integration_from_everyone():
  assert core.withheld_integrations({"audiences": {"google/gmail": {}}}, "UANA") == ("google/gmail",)
  assert core.withheld_integrations(
    {"audiences": {"google/gmail": {"who": "chosen", "people": [{"id": "UANA"}, "UBEN"]}}}, "UANA") == ("google/gmail",)


def test_a_file_without_an_audiences_table_keeps_every_integration_from_everyone():
  for saved in ({}, {"updated_at": 1}, {"audiences": []}, {"audiences": None}, ["google/gmail"]):
    assert core.withheld_integrations(saved, "UANA") == ("google/calendar", "google/gmail")


def test_only_a_rule_never_written_is_for_everyone():
  assert core.withheld_integrations({"audiences": {}, "updated_at": 1}, "UANA") == ()
  assert core.audience_rule(core.NEVER_SAVED, "google/gmail") == "full"
  assert core.audience_rule({"audiences": {"google/gmail": None}}, "google/gmail") == core.INVALID_AUDIENCE


def test_a_saved_empty_file_is_not_the_same_as_no_file():
  assert core.withheld_integrations({}, "UANA") == ("google/calendar", "google/gmail")


def test_the_job_reads_no_file_as_everyone_and_a_saved_empty_one_as_nobody(tmp_path):
  for saved, scope in ((None, "slack:T1:DANA:2.0"), ({}, "slack:T1:DANA:2.0:without-calendar+gmail")):
    where = tmp_path / ("absent" if saved is None else "empty")
    where.mkdir()
    api, b = make(where)
    b.bot_user = BOT
    api.access = {"allowed": [ANA], "blocked": []}
    serve(api, saved)

    async def flow():
      await b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="2.0", channel="DANA"))
      api.answer("chat-1", "Hello.")
      await settle(b)

    asyncio.run(flow())
    [start] = starts(api)
    assert start["scope"] == scope


def test_an_audience_changed_while_the_message_waited_sends_it_under_the_new_one(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  plain = api.request
  reads = []

  def request(method, path, body=None, **kw):
    if method == "GET" and path.endswith("/" + core.INTEGRATIONS_FILE):
      reads.append(path)
      # Everyone could use Gmail when the message arrived; the owner narrowed
      # it before the turn was sent.
      return 200, {}, json.dumps({} if len(reads) == 1 else GMAIL_FOR_BEN).encode()
    return plain(method, path, body, **kw)

  api.request = request

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="mail Ben", ts="2.0", channel="DANA"))
    api.answer("chat-1", "I can't use Gmail here.")
    await settle(b)

  asyncio.run(flow())
  [start] = starts(api)
  assert start["scope"] == "slack:T1:DANA:2.0:without-gmail"
  assert start["agent_access"] == {"connections": ["google/calendar"]}
  assert "slack:T1:DANA:2.0" not in b.state.threads


def reset_note(api, note):
  """Answer team-reset.json with ``note`` (a deleted Slack app's reset)."""
  plain = api.request

  def request(method, path, body=None, **kw):
    if method == "GET" and path.endswith("/team-reset.json"):
      return 200, {}, json.dumps(note).encode()
    return plain(method, path, body, **kw)

  api.request = request


def test_nothing_is_sent_while_a_deleted_apps_reset_is_under_way(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  serve(api, None)
  reset_note(api, {"at": 1000})  # the window has started clearing; the job hasn't finished

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="mail Ben", ts="2.0", channel="DANA"))

  asyncio.run(flow())
  assert starts(api) == []
  assert b.state.data["activity"][0]["outcome"] == "refused"


def test_a_finished_reset_lets_messages_through_again(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  serve(api, None)
  reset_note(api, {"at": 1000, "cleared": True, "done_at": 2000})

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="hi", ts="2.0", channel="DANA"))
    api.answer("chat-1", "Hello.")
    await settle(b)

  asyncio.run(flow())
  assert len(starts(api)) == 1


def test_access_and_audience_changing_together_while_a_message_waited_is_decided_again(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  serve(api, GMAIL_FOR_BEN)
  plain = api.request
  reads = []

  def request(method, path, body=None, **kw):
    if method == "GET" and path.endswith("/access.json"):
      reads.append(path)
      # Ana was Full when her message arrived; the Team list was cleared
      # (and the audience with it) before the turn was sent.
      team = {"allowed": [ANA], "blocked": []} if len(reads) == 1 else {"allowed": [], "blocked": []}
      api.mobius.append((method, path, body))
      return 200, {}, json.dumps(team).encode()
    if method == "GET" and path.endswith("/" + core.INTEGRATIONS_FILE) and len(reads) > 1:
      api.mobius.append((method, path, body))
      return 200, {}, json.dumps({"audiences": {}, "updated_at": 1}).encode()
    return plain(method, path, body, **kw)

  api.request = request

  async def flow():
    await b.on_event(ev(type="message", channel_type="im", user="UANA", text="mail Ben", ts="2.0", channel="DANA"))
    await asyncio.sleep(0.05)

  asyncio.run(flow())
  # Never moved to an unrestricted Full chat: she is decided again as she is now.
  assert not [s for s in starts(api) if "agent_access" not in s]


def test_a_moebius_that_can_neither_hold_email_nor_keep_gmail_back_says_so(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  unheld(api)
  api.old_moebius = True
  send(api, b)
  assert starts(api) == []
  [post] = api.posts()
  assert "turn off Gmail" in post["blocks"][0]["text"] and "chose who can use" not in post["blocks"][0]["text"]


def test_declining_a_draft_from_before_the_hold_closes_it(tmp_path):
  api, b = make(tmp_path)
  b.bot_user = BOT
  api.access = {"allowed": [ANA], "blocked": []}
  send(api, b)
  item = b.state.data["suggestions"]["s1"] = {
    "id": "s1", "scope": "slack:T1:DANA:2.0", "status": "pending", "action": "Send this email.",
    "why": "", "asked_at": time.time(), "channel": "DANA", "card": {"channel": "DANA", "ts": "5.0"}}
  unheld(api)
  asyncio.run(b.decide_suggestion(core.Click("UANA", "decline", core.SUGGESTION, "s1", "DANA", "5.0", "2.0"),
                                  "Ana", "UANA"))
  assert item["status"] == "declined" and not [p for m, p, _ in api.mobius if p.endswith("/messages")]
