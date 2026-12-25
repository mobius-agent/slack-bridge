"""A paused turn says why in its Slack thread, and messages sent while Möbius
was offline are answered once it is back.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import asyncio
import sys
import time
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge  # noqa: E402
import bridge_core as core  # noqa: E402
from test_bridge import BOT, ev, settle  # noqa: E402
from test_streaming import StreamingApi  # noqa: E402

RESET = 1798201200  # 2026-12-25 12:20 UTC


@pytest.fixture(autouse=True)
def fast(monkeypatch):
  monkeypatch.setattr(bridge, "POLL_SECONDS", 0.01)
  monkeypatch.setattr(bridge, "STREAM_POLL_SECONDS", 0.01)
  monkeypatch.setattr(bridge, "NO_ANSWER_SECONDS", 0.3)
  monkeypatch.setattr(bridge, "RESUMED_SECONDS", 0.05)


class Api(StreamingApi):
  """Slack with a readable history."""

  def __init__(self):
    super().__init__()
    self.history = {}      # channel -> messages
    self.replies = {}      # thread root ts -> messages
    self.history_error = ""

  def slack(self, method, params=None, **kw):
    result = super().slack(method, params, **kw)
    if method in ("conversations.history", "conversations.replies"):
      if self.history_error:
        raise bridge.SlackError(self.history_error)
      found = self.history.get(params["channel"]) if method.endswith("history") else self.replies.get(params["ts"])
      return {"ok": True, "messages": found or []}
    return result

  def stop(self, chat_id, kind, *, pending=(), **pause):
    """End the turn on a pause Möbius leaves to a person."""
    self.park(chat_id, kind=kind, resumes=False)
    note = self.chats[chat_id]["messages"][-1]["blocks"][-1]
    note["pause"] = {"kind": kind, **pause}
    self.chats[chat_id]["pending_messages"] = list(pending)

  def texts(self):
    return [text(p) for p in self.posts()]

  def edits(self):
    return [text(p) for m, p in self.calls if m == "chat.update"]


def text(post):
  block = post["blocks"][0]["text"]
  return block["text"] if isinstance(block, dict) else block


def make(tmp_path):
  api = Api()
  b = bridge.Bridge(api, bridge.State(tmp_path / "s.json"), origin="https://m.example")
  b.bot_user, b.team_id = BOT, "T1"
  return api, b


def dm(words="status?", ts="7.0", **more):
  return ev(type="message", channel_type="im", user="UANA", text=words, ts=ts, channel="DANA", **more)


@pytest.mark.parametrize("kind, words", [("memory", "low on memory"), ("storage", "low on disk space")])
def test_a_pause_is_explained_once_and_the_notice_closes_when_it_continues(tmp_path, kind, words):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.park("chat-1", kind=kind)
    await asyncio.sleep(0.1)
    api.chats["chat-1"]["running"] = True   # a retry that pauses again at once
    await asyncio.sleep(0.02)
    api.chats["chat-1"]["running"] = False
    await asyncio.sleep(0.1)
    assert len(api.texts()) == 1 and words in api.texts()[0] and api.edits() == []
    api.answer("chat-1", "All green.", mid="a2")
    await settle(b)

  asyncio.run(flow())
  assert api.texts()[1:] == ["All green."]
  assert len(api.edits()) == 1 and "has continued" in api.edits()[0]
  assert "waiting" not in b.state.threads["slack:T1:DANA:7.0"]


def test_the_plan_limit_says_when_to_write_again_even_with_a_follow_up_queued(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "usage_limit", pending=[{"content": "and?"}], resets_at="2999-01-01T00:00:00+00:00")
    await settle(b)

  asyncio.run(flow())
  assert len(api.texts()) == 1
  assert "usage limit" in api.texts()[0] and "<!date^" in api.texts()[0]
  thread = b.state.threads["slack:T1:DANA:7.0"]
  assert not thread["watching"] and thread["pending"] == []


def test_the_limit_text_follows_its_reset_time():
  def said(**pause):
    return core.stopped_text({"handoff": {"kind": "recovery"}, "messages": [{"role": "assistant", "blocks": [
      {"type": "error", "pause": {"kind": "usage_limit", **pause}}]}]}, now=RESET - 60)
  assert f"<!date^{RESET}^" in said(resets_at="2026-12-25T12:20:00+00:00")
  assert "2026-12-25 12:20 UTC" in said(resets_at="2026-12-25T12:20:00+00:00")
  assert "should have reset" in said(resets_at="2026-12-25T12:00:00+00:00")
  assert "again later" in said()


def test_a_restart_keeps_the_thread_waiting_for_its_answer(tmp_path):
  """Until Möbius is back up, a turn paused for a restart reads as needing a person."""
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    b.state.threads["slack:T1:DANA:7.0"]["since"] = 0
    api.stop("chat-1", "restart")
    api.chats["chat-1"]["messages"][-1]["ts"] = "1000"   # a turn that began long before the restart
    await asyncio.sleep(0.1)
    assert len(api.texts()) == 1 and "restarting" in api.texts()[0]
    api.answer("chat-1", "Done.", mid="a2")
    await settle(b)

  asyncio.run(flow())
  assert api.texts()[1:] == ["Done."]


def test_a_restart_that_wont_continue_asks_to_send_it_again(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "restart", manual=True)
    await settle(b)

  asyncio.run(flow())
  assert len(api.texts()) == 1 and "send your message again" in api.texts()[0]


def test_a_restart_that_never_resolves_stops_the_wait(tmp_path, monkeypatch):
  monkeypatch.setattr(core, "RESTART_SECONDS", 0.1)
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "restart")
    await settle(b)

  asyncio.run(flow())
  assert "restarting" in api.texts()[0] and "send your message again" in api.texts()[-1]


def test_a_reconnect_during_a_catch_up_reads_again(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    b.connected()
    b.connected()
    await b.catching_up
    assert b.caught_up
    b.connected()
    await asyncio.sleep(0)
    b.state.data["online_at"] = time.time() - 900
    task = asyncio.create_task(b.catch_up())
    await asyncio.sleep(0)
    b.connections += 1
    b.caught_up = False
    await task
    assert not b.caught_up
    b.note_online()
    await b.catching_up
    assert b.caught_up

  asyncio.run(flow())


def test_messages_sent_while_offline_are_answered_once(tmp_path):
  api, b = make(tmp_path)
  now = time.time()
  old, late, mention, reply, chatter = (f"{now - ago:.6f}" for ago in (9000, 600, 500, 400, 300))
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]

  async def flow():
    await b.on_event(dm("before", ts=old))
    api.answer("chat-1", "Hi.")
    await settle(b)
    b.state.data["online_at"] = now - 900
    before = len(api.posts())
    api.history = {
      "DANA": [{"user": "UANA", "text": "anyone?", "ts": late}, {"user": "UANA", "text": "before", "ts": old}],
      "CDEV": [{"user": "UANA", "text": f"<@{BOT}> look", "ts": mention},
               {"user": "UANA", "text": "just talking", "ts": chatter},
               {"bot_id": "B1", "text": f"<@{BOT}> ci", "ts": chatter + "1"}]}
    api.replies = {old: [{"user": "UANA", "text": "more", "ts": reply, "thread_ts": old}]}
    b.connected()
    await b.catching_up
    assert api.texts()[before:] == [core.LATE_TEXT] * 3
    assert {p["thread_ts"] for p in api.posts()[before:]} == {late, mention, old}
    assert b.caught_up and b.state.data["online_at"] >= now
    b.state.data["online_at"] = now - 900   # reading the same messages again starts nothing
    b.connected()
    await b.catching_up
    assert len(api.posts()) == before + 3
    for task in b.watchers.values():
      task.cancel()

  asyncio.run(flow())


def test_catching_up_is_tried_again_and_never_runs_on_the_first_start(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    b.connected()
    await b.catching_up
    assert b.caught_up and not any(m.startswith("conversations.") for m, _ in api.calls)
    b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]
    b.state.data["online_at"] = at = time.time() - 900
    api.history_error = "ratelimited"
    b.connected()
    await b.catching_up
    assert not b.caught_up and b.state.data["online_at"] == at
    api.history_error = ""
    b.note_online()   # the next minute
    await b.catching_up
    assert b.caught_up and b.state.data["online_at"] > at

  asyncio.run(flow())


def test_a_notice_that_couldnt_be_posted_is_tried_again(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "NOTICE_RETRY_SECONDS", 0.05)
  api, b = make(tmp_path)
  slack, down = api.slack, [True]

  def flaky(method, params=None, **kw):
    if down[0] and method == "chat.postMessage":
      raise OSError("connection refused")
    return slack(method, params, **kw)
  api.slack = flaky

  async def flow():
    await b.on_event(dm())
    api.park("chat-1")
    await asyncio.sleep(0.1)
    down[0] = False
    await asyncio.sleep(0.15)
    assert len(api.texts()) == 1
    for task in b.watchers.values():
      task.cancel()

  asyncio.run(flow())
