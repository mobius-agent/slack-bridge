"""A paused turn says why in its Slack thread, and messages sent while Möbius
was offline are answered once it is back.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import asyncio
import json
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
  monkeypatch.setattr(bridge, "CATCH_UP_PACE_SECONDS", 0)
  monkeypatch.setattr(bridge, "CATCH_UP_RETRY_SECONDS", 0.02)


class Api(StreamingApi):
  """Slack with a readable history."""

  def __init__(self):
    super().__init__()
    self.history = {}      # channel -> messages
    self.replies = {}      # thread root ts -> messages
    self.errors = {}       # channel -> what Slack answers instead, once each

  def slack(self, method, params=None, **kw):
    result = super().slack(method, params, **kw)
    if method in ("conversations.history", "conversations.replies"):
      if self.errors.get(params["channel"]):
        raise bridge.SlackError(self.errors[params["channel"]].pop(0))
      found = (self.history.get(params["channel"]) if method.endswith("history") else self.replies.get(params["ts"])) or []
      # Like Slack: the newest first, 200 a page.
      found = sorted((m for m in found if m["ts"] > params.get("oldest", "")), key=lambda m: m["ts"], reverse=True)
      at = int(params.get("cursor") or 0)
      more = len(found) > at + 200
      return {"ok": True, "messages": found[at:at + 200], "has_more": more,
              "response_metadata": {"next_cursor": str(at + 200) if more else ""}}
    return result

  def read_chat(self, chat_id, limit=6):
    """Like Möbius, an answer's ``content`` joins every text in it, progress notes too."""
    chat = super().read_chat(chat_id, limit)
    for m in chat["messages"]:
      if m["role"] == "assistant":
        m["content"] = "\n\n".join(b["content"] for b in m["blocks"] if b["type"] == "text")
    return chat

  def stop(self, chat_id, kind, *, pending=(), handoff="recovery", **pause):
    """End the turn on a pause Möbius leaves to a person: ``recovery`` while
    it still holds the paused run, ``none`` once it has given it up."""
    self.park(chat_id, kind=kind, resumes=False)
    note = self.chats[chat_id]["messages"][-1]["blocks"][-1]
    note["pause"] = {"kind": kind, **pause}
    self.chats[chat_id]["pending_messages"] = list(pending)
    self.chats[chat_id]["handoff"] = {"kind": handoff, "reason": None}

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


def test_the_plan_limit_says_when_to_write_again(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "usage_limit", resets_at="2999-01-01T00:00:00+00:00")
    await settle(b)

  asyncio.run(flow())
  assert len(api.texts()) == 1
  assert "usage limit" in api.texts()[0] and "<!date^" in api.texts()[0]
  thread = b.state.threads["slack:T1:DANA:7.0"]
  assert not thread["watching"] and thread["pending"] == []


async def ask_twice(b):
  await b.on_event(dm())
  await b.on_event(dm("and?", ts="7.1", thread_ts="7.0"))


async def answer_the_queued(api, b):
  """What Möbius does once the pause is due: it closes the pause, then starts the queue."""
  chat = api.chats["chat-1"]
  chat["handoff"] = {"kind": "none", "reason": None}
  await asyncio.sleep(0.1)
  chat.update(pending_messages=[], running=True)
  await asyncio.sleep(0.05)
  api.answer("chat-1", "Both done.", mid="a2")
  await settle(b)


@pytest.mark.parametrize("kind, words", [
  ("memory", "low on memory"), ("storage", "low on disk space"), ("processes", "too many things"),
  ("model_capacity", "model is busy"), ("usage_limit", "after the limit resets <!date^")])
def test_a_follow_up_queued_behind_a_pause_still_gets_its_answer(tmp_path, kind, words):
  api, b = make(tmp_path)

  async def flow():
    await ask_twice(b)
    api.stop("chat-1", kind, pending=[{"content": "and?"}], resets_at="2999-01-01T00:00:00+00:00")
    await asyncio.sleep(0.1)
    assert len(api.texts()) == 1 and words in api.texts()[0]
    assert "no need to send it again" in api.texts()[0]
    await answer_the_queued(api, b)

  asyncio.run(flow())
  assert api.texts()[1:] == ["Both done."]
  thread = b.state.threads["slack:T1:DANA:7.0"]
  assert not thread["watching"] and thread["pending"] == []


def test_a_follow_up_replaces_the_promise_that_the_paused_request_continues(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.park("chat-1")
    await asyncio.sleep(0.1)
    assert "It continues by itself" in api.texts()[0]
    await b.on_event(dm("and?", ts="7.1", thread_ts="7.0"))   # Möbius no longer continues the first
    api.chats["chat-1"].update(pending_messages=[{"content": "and?"}],
                               handoff={"kind": "recovery", "reason": "app_attributed_work"})
    await asyncio.sleep(0.1)
    assert any(m == "chat.delete" for m, _ in api.calls)
    await answer_the_queued(api, b)

  asyncio.run(flow())
  assert "this request stopped" in api.texts()[1] and api.texts()[2:] == ["Both done."]


def test_a_queued_message_is_followed_past_a_reset_days_away(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "QUEUED_POLL_SECONDS", 0.01)
  api, b = make(tmp_path)

  async def flow():
    await ask_twice(b)
    api.stop("chat-1", "usage_limit", pending=[{"content": "and?"}], check_at="2999-01-01T00:00:00+00:00")
    await asyncio.sleep(0.05)
    stop_watching(b)   # a run hands over, and the wait is by now longer than any answer's
    b.state.threads["slack:T1:DANA:7.0"]["watch_started"] -= 2 * bridge.GIVE_UP_SECONDS
    again = bridge.Bridge(api, bridge.State(tmp_path / "s.json"), origin="https://m.example")
    again.state.data, again.bot_user, again.team_id = b.state.data, BOT, "T1"
    again.resume()
    await answer_the_queued(api, again)

  asyncio.run(flow())
  assert len(api.texts()) == 2 and api.texts()[1] == "Both done."
  assert "queue_due" not in b.state.threads["slack:T1:DANA:7.0"]


def test_a_follow_up_queued_before_a_crash_still_gets_its_answer(tmp_path):
  """After an unplanned restart Möbius starts the queue by itself."""
  api, b = make(tmp_path)

  async def flow():
    await ask_twice(b)
    api.stop("chat-1", "restart", pending=[{"content": "and?"}], handoff="none", manual=True)
    await asyncio.sleep(0.1)
    assert len(api.texts()) == 1 and "Möbius restarted" in api.texts()[0]
    await answer_the_queued(api, b)

  asyncio.run(flow())
  assert api.texts()[1:] == ["Both done."]


@pytest.mark.parametrize("kind, how", [("usage_limit", {}), ("restart", {"handoff": "none", "manual": True})])
@pytest.mark.parametrize("last, kept", [("First 9 of 10.", "First 9 of 10."), ("", "")])
def test_what_a_stopped_turn_had_written_stays_above_the_queued_answer(tmp_path, monkeypatch, kind, how, last, kept):
  monkeypatch.setattr(bridge, "STREAM_EVERY_SECONDS", 0)
  api, b = make(tmp_path)
  written = [{"type": "text", "content": "Looking."}, {"type": "tool"}] + ([{"type": "text", "content": last}] if last else [])

  async def flow():
    await ask_twice(b)
    api.write("chat-1", *written, mid="p1")
    await asyncio.sleep(0.1)
    assert core.STILL_WORKING in api.texts()[0]
    api.chats["chat-1"]["messages"].pop()   # the same answer, now ending on the pause
    api.stop("chat-1", kind, pending=[{"content": "and?"}], **how)
    api.chats["chat-1"]["messages"][-1]["blocks"][:0] = written
    await asyncio.sleep(0.1)
    if kept:
      assert api.edits()[-1] == kept   # no longer "Still working…"
    else:
      assert len(api.sent("chat.delete")) == 1   # only progress notes: nothing to keep
    before = len(api.edits())
    await answer_the_queued(api, b)
    assert len(api.edits()) == before   # the answer is a message of its own

  asyncio.run(flow())
  assert len(api.texts()) == 3
  assert "this request stopped" in api.texts()[1] and api.texts()[2] == "Both done."


async def write_then_pause(api, b, monkeypatch, pause):
  """Stream an answer, then end it on ``pause`` as Möbius does: the same message."""
  monkeypatch.setattr(bridge, "STREAM_EVERY_SECONDS", 0)
  written = [{"type": "text", "content": "Findings 1-9."}]
  api.write("chat-1", *written, mid="p1")
  await asyncio.sleep(0.1)
  assert core.STILL_WORKING in api.texts()[0]
  api.chats["chat-1"]["messages"].pop()
  pause()
  api.chats["chat-1"]["messages"][-1]["blocks"][:0] = written
  await asyncio.sleep(0.1)
  assert api.edits() == ["Findings 1-9."]


def test_what_a_paused_turn_had_written_stays_when_it_continues(tmp_path, monkeypatch):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    await write_then_pause(api, b, monkeypatch, lambda: api.park("chat-1"))
    api.chats["chat-1"]["running"] = True   # before the continued turn has written anything
    await asyncio.sleep(0.03)
    api.write("chat-1", {"type": "text", "content": "Finding"}, mid="a2")
    await asyncio.sleep(0.03)
    api.chats["chat-1"]["messages"].pop()
    api.answer("chat-1", "Finding 10.", mid="a2")
    await settle(b)

  asyncio.run(flow())
  assert "low on memory" in api.texts()[1]
  assert api.texts()[2:] == [f"Finding\n\n{core.STILL_WORKING}"] and api.edits()[-1] == "Finding 10."
  assert "kept" not in b.state.threads["slack:T1:DANA:7.0"]


def test_what_a_paused_turn_had_written_is_not_repeated_when_it_stops_after_all(tmp_path, monkeypatch):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    await write_then_pause(api, b, monkeypatch, lambda: api.stop("chat-1", "restart"))
    api.chats["chat-1"]["messages"][-1]["blocks"][-1]["pause"]["manual"] = True
    await settle(b)

  asyncio.run(flow())
  assert len(api.texts()) == 3 and "restarting" in api.texts()[1]
  assert "send your message again" in api.texts()[2]
  assert api.edits() == ["Findings 1-9."]


def test_progress_notes_go_when_a_turn_pauses_before_answering(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "STREAM_EVERY_SECONDS", 0)
  api, b = make(tmp_path)
  notes = [{"type": "text", "content": "I'll check the repo."}, {"type": "tool"},
           {"type": "text", "content": "Found a lead."}, {"type": "tool"}]

  async def flow():
    await b.on_event(dm())
    api.write("chat-1", *notes, mid="p1")
    await asyncio.sleep(0.1)
    api.chats["chat-1"]["messages"].pop()
    api.park("chat-1")
    api.chats["chat-1"]["messages"][-1]["blocks"][:0] = notes
    await asyncio.sleep(0.1)
    assert len(api.sent("chat.delete")) == 1 and api.edits() == []   # nothing to keep
    api.answer("chat-1", "Fixed the parser.", mid="a2")
    await settle(b)

  asyncio.run(flow())
  assert "Found a lead." in api.texts()[0] and "low on memory" in api.texts()[1]
  assert api.texts()[2:] == ["Fixed the parser."]


@pytest.mark.parametrize("continues", [True, False])
def test_text_refused_at_a_pause_is_not_lost(tmp_path, monkeypatch, continues):
  monkeypatch.setattr(bridge, "NOTICE_RETRY_SECONDS", 0.1 if continues else 60)
  api, b = make(tmp_path)
  refuse, uploads, slack = ["chat.postMessage HTTP 502: b''"], [], api.slack

  def once(method, params=None, **kw):
    if method == "chat.postMessage" and refuse and text(params) == "Findings 1-9.":
      raise bridge.SlackError(refuse.pop())
    return slack(method, params, **kw)
  api.slack = once

  async def upload(thread, files):
    uploads.append([f["name"] for f in files])
  b.post_files = upload
  monkeypatch.setattr(core, "reply_files", lambda blocks: (
    [{"name": "report.pdf"}] if any(x.get("content") == "Findings 1-9." for x in blocks) else []))

  async def flow():
    await b.on_event(dm())
    api.park("chat-1") if continues else api.stop("chat-1", "restart")
    api.chats["chat-1"]["messages"][-1]["blocks"][:0] = [{"type": "text", "content": "Findings 1-9."}]
    if continues:
      await asyncio.sleep(0.3)
      assert api.texts().count("Findings 1-9.") == 1   # tried again
      api.answer("chat-1", "Finding 10.", mid="a2")
    else:
      await asyncio.sleep(0.05)
      assert "Findings 1-9." not in api.texts()
      api.chats["chat-1"]["messages"][-1]["blocks"][-1]["pause"]["manual"] = True   # it stops before that
    await settle(b)

  asyncio.run(flow())
  assert api.texts().count("Findings 1-9.") == 1 and uploads == [["report.pdf"]]
  assert ("Finding 10." if continues else "send your message again") in api.texts()[-1]


LONG = "\n\n".join(["Part 1. " + "x" * 9000, "Part 2. " + "x" * 9000,
                    *("| Name | Count |\n|---|---|\n| " + n + " | 1 |" for n in ("first", "second")),
                    "Part 3. " + "x" * 9000])


@pytest.mark.parametrize("error", [bridge.SlackError("ratelimited"), OSError("timed out")])
@pytest.mark.parametrize("ends", ["continues", "stops"])
def test_a_long_answer_refused_halfway_is_not_repeated(tmp_path, monkeypatch, ends, error):
  """Four messages (one table each at most); the third is refused at first, or until the request stops."""
  monkeypatch.setattr(bridge, "NOTICE_RETRY_SECONDS", 0.05)
  monkeypatch.setattr(bridge, "STREAM_EVERY_SECONDS", 0)
  api, b = make(tmp_path)
  refusing, tries, shown_by_ts, slack = [True], [], {}, api.slack

  def flaky(method, params=None, **kw):
    if method == "chat.postMessage" and "second" in json.dumps(params["blocks"]):
      tries.append(1)
      if refusing[0]:
        raise error
    sent = slack(method, params, **kw)
    if method in ("chat.postMessage", "chat.update"):
      shown_by_ts[params.get("ts") or sent["ts"]] = json.dumps(params["blocks"])
    return sent
  api.slack = flaky

  def shown():
    """How often the thread holds each piece, every message as last edited."""
    said = " ".join(shown_by_ts.values())
    return [said.count(w) for w in ("Part 1.", "Part 2.", "first", "second", "Part 3.")]

  async def flow():
    await b.on_event(dm())
    api.write("chat-1", {"type": "text", "content": LONG}, mid="p1")   # streamed first
    await asyncio.sleep(0.1)
    assert len(shown_by_ts) == 1
    api.chats["chat-1"]["messages"].pop()
    api.park("chat-1") if ends == "continues" else api.stop("chat-1", "restart")
    api.chats["chat-1"]["messages"][-1]["blocks"][:0] = [{"type": "text", "content": LONG}]
    await asyncio.sleep(0.3)
    assert len(tries) > 1 and shown() == [1, 1, 1, 0, 0]   # tried again, nothing twice
    if ends == "stops":
      bridge.NOTICE_RETRY_SECONDS = 60
      await asyncio.sleep(0.1)
      api.chats["chat-1"]["messages"][-1]["blocks"][-1]["pause"]["manual"] = True
    refusing[0] = False
    await asyncio.sleep(0.2)
    assert shown() == [1, 1, 1, 1, 1]
    if ends == "continues":
      api.answer("chat-1", "All done.", mid="a2")
    await settle(b)

  asyncio.run(flow())
  assert shown() == [1, 1, 1, 1, 1]
  assert ("All done." if ends == "continues" else "send your message again") in text(api.posts()[-1])
  assert "keep_rest" not in b.state.threads["slack:T1:DANA:7.0"]


def test_a_message_sent_while_the_last_notice_is_posted_is_followed(tmp_path):
  api, b = make(tmp_path)
  notice = b.notice

  async def slow(thread, words, ts=""):
    if not thread["watching"]:   # the watch is over, its last notice on the way
      b.notice = notice
      await b.on_event(dm("again?", ts="7.1", thread_ts="7.0"))
      api.answer("chat-1", "Here it is.", mid="a2")
    return await notice(thread, words, ts)
  b.notice = slow

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "usage_limit")
    await settle(b)

  asyncio.run(flow())
  assert "usage limit" in api.texts()[0] and api.texts()[1:] == ["Here it is."]


def test_a_refused_notice_about_the_queue_is_tried_again(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "NOTICE_RETRY_SECONDS", 0.05)
  api, b = make(tmp_path)
  refuse, slack = ["ratelimited"], api.slack

  def once(method, params=None, **kw):
    if method == "chat.postMessage" and refuse:
      raise bridge.SlackError(refuse.pop())
    return slack(method, params, **kw)
  api.slack = once

  async def flow():
    await ask_twice(b)
    api.stop("chat-1", "usage_limit", pending=[{"content": "and?"}])
    await asyncio.sleep(0.3)
    assert len(api.texts()) == 1 and "still queued" in api.texts()[0]
    await answer_the_queued(api, b)

  asyncio.run(flow())
  assert api.texts()[1:] == ["Both done."]
  assert "notice_due" not in b.state.threads["slack:T1:DANA:7.0"]


def test_waiting_for_a_pause_to_end_is_not_reply_time(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await ask_twice(b)
    api.stop("chat-1", "usage_limit", pending=[{"content": "and?"}])
    await asyncio.sleep(0.1)
    b.state.threads["slack:T1:DANA:7.0"]["watch_started"] -= 5 * 86400
    await answer_the_queued(api, b)

  before = b.state.usage_day(time.time()).get("replies", 0)
  asyncio.run(flow())
  assert api.texts()[1:] == ["Both done."]
  assert b.state.usage_day(time.time()).get("replies", 0) == before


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


@pytest.mark.parametrize("pending", [[], [{"content": "and?"}]])
def test_a_restart_that_wont_continue_asks_to_send_it_again(tmp_path, monkeypatch, pending):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "restart", pending=pending)       # shutting down
    await asyncio.sleep(0.1)
    assert len(api.texts()) == 1 and "restarting" in api.texts()[0]
    api.stop("chat-1", "restart", pending=pending, handoff="none", manual=True)   # back up, given up
    await asyncio.sleep(0.1)
    monkeypatch.setattr(core, "RESTART_SECONDS", 0)   # the time a queue gets to start by itself is over
    await settle(b)

  asyncio.run(flow())
  assert len(api.texts()) == (3 if pending else 2) and "send your message again" in api.texts()[-1]
  assert all("this thread will say so" in t for t in api.texts()[1:-1])   # said at once while it is unclear
  assert any(m == "chat.delete" for m, _ in api.calls)   # the notice that promised it would continue


def test_an_unplanned_restart_says_so(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "restart", handoff="none", manual=True)
    await settle(b)

  asyncio.run(flow())
  assert len(api.texts()) == 1 and "Möbius restarted" in api.texts()[0]


@pytest.mark.parametrize("kind, words", [
  ("credits", "credits are used up"), ("model_capacity_exhausted", "stayed too busy"),
  ("usage_limit", "usage limit")])
def test_a_pause_already_given_up_still_says_why(tmp_path, kind, words):
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", kind, handoff="none")
    await settle(b)

  asyncio.run(flow())
  assert len(api.texts()) == 1 and words in api.texts()[0]


def test_a_restart_that_never_resolves_stops_the_wait(tmp_path, monkeypatch):
  monkeypatch.setattr(core, "RESTART_SECONDS", 0.1)
  api, b = make(tmp_path)

  async def flow():
    await b.on_event(dm())
    api.stop("chat-1", "restart")
    await settle(b)

  asyncio.run(flow())
  assert "restarting" in api.texts()[0] and "send your message again" in api.texts()[-1]


def offline(b, seconds=900):
  b.state.data["online_at"] = time.time() - seconds


def ago(seconds):
  return f"{time.time() - seconds:.6f}"


def said(words, ts, **more):
  return {"user": "UANA", "text": words, "ts": ts, **more}


async def caught_up(b):
  b.connected()
  if b.catching_up:
    await asyncio.wait_for(b.catching_up, 3)


def stop_watching(b):
  for task in b.watchers.values():
    task.cancel()


def sent(api):
  """What reached Möbius: each new chat's first message and each follow-up."""
  return [body["content"].split("\n")[0] for _, path, body in api.mobius
          if path.endswith(("/app-chats/start", "/messages"))]


def test_messages_sent_while_offline_are_answered_once(tmp_path):
  api, b = make(tmp_path)
  old, late, mention, reply, again, chatter = (ago(s) for s in (9000, 600, 500, 400, 390, 300))
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]

  async def flow():
    await b.on_event(dm("before", ts=old))
    api.answer("chat-1", "Hi.")
    await settle(b)
    offline(b)
    before = len(api.posts())
    api.history = {
      "DANA": [said("anyone?", late), said("before", old)],
      "CDEV": [said(f"<@{BOT}> look", mention), said("just talking", chatter),
               {"bot_id": "B1", "text": f"<@{BOT}> ci", "ts": ago(200)}]}
    api.replies = {old: [said("before", old), said("more", reply, thread_ts=old),
                         said("still there?", again, thread_ts=old)]}
    await caught_up(b)
    # one notice a thread, however many messages it got
    assert sorted(p["thread_ts"] for p in api.posts()[before:]) == sorted([late, mention, old])
    assert set(api.texts()[before:]) == {core.LATE_TEXT}
    assert sorted(sent(api)) == sorted(["before", "anyone?", "look", "more", "still there?"])
    assert b.state.data["missed"] == {}
    offline(b)   # reading the same messages again starts nothing
    await caught_up(b)
    assert len(api.posts()) == before + 3 and len(sent(api)) == 5
    stop_watching(b)

  asyncio.run(flow())


def test_people_with_different_access_share_one_offline_notice_in_a_thread(tmp_path):
  api, b = make(tmp_path)
  api.users["UBOB"] = {**api.users["UANA"], "id": "UBOB"}
  api.access = {"allowed": [{"id": "UANA", "name": "Ana", "level": "full"},
                            {"id": "UBOB", "name": "Bob", "level": "limited"}], "blocked": []}
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]
  root, reply = ago(600), ago(500)
  api.history = {"CDEV": [said(f"<@{BOT}> look", root),
                          {**said(f"<@{BOT}> me too", reply, thread_ts=root), "user": "UBOB"}]}

  async def flow():
    offline(b)
    await caught_up(b)
    assert len(sent(api)) == 2 and len(b.state.threads) == 2   # a chat for each level
    assert api.texts() == [core.LATE_TEXT]
    stop_watching(b)

  asyncio.run(flow())


def test_a_long_catch_up_never_answers_a_message_twice(tmp_path, monkeypatch):
  monkeypatch.setattr(bridge, "SEEN_KEEP", 5)
  api, b = make(tmp_path)
  b.state.data["channel_list"] = [{"id": "CBUSY", "name": "busy"}, {"id": "CDEV", "name": "dev"}]
  live = ago(910)   # just before the connection dropped, so catching up reads it again
  api.history = {"CBUSY": [said("talk", ago(800 - i)) for i in range(20)], "CDEV": [said(f"<@{BOT}> look", live)]}

  async def flow():
    await b.on_event(ev(type="app_mention", user="UANA", text=f"<@{BOT}> look", ts=live, channel="CDEV"))
    offline(b)
    await caught_up(b)
    assert sent(api) == ["look"]
    b.state.seen("CDEV:1.0")
    assert len(b.state.data["seen"]) == 5   # and the list is short again afterwards
    stop_watching(b)

  asyncio.run(flow())


def test_a_reply_to_a_scheduled_direct_message_is_found(tmp_path):
  api, b = make(tmp_path)
  post, old = ago(3600), ago(3 * 86400)
  b.state.invite_replies("T1", "DANA", post)
  b.state.data["offered"][f"slack:T1:DANA:{old}"] = float(old)
  api.replies = {post: [{"bot_id": "B1", "text": "Good morning", "ts": post}, said("thanks, and?", ago(500), thread_ts=post)]}

  async def flow():
    offline(b)
    await caught_up(b)
    assert sent(api) == ["thanks, and?"]
    assert [p["ts"] for m, p in api.calls if m == "conversations.replies" and "oldest" in p] == [post]
    stop_watching(b)

  asyncio.run(flow())


@pytest.mark.parametrize("hello, answered", [
  ({"type": "hello"}, []), ({"type": "hello", "connection_info": {"app_id": "ABRIDGE"}}, ["look"])])
def test_missed_messages_wait_until_the_slack_app_is_confirmed(tmp_path, monkeypatch, hello, answered):
  from websockets.asyncio.server import serve
  monkeypatch.setattr(bridge, "HEARTBEAT_SECONDS", 0.05)
  api, b = make(tmp_path)
  b.bot_app = "ABRIDGE"
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]
  api.history = {"CDEV": [said(f"<@{BOT}> look", ago(500))]}
  offline(b)
  before = b.state.data["online_at"]

  async def slack_side(ws):
    await ws.send(json.dumps(hello))
    await asyncio.sleep(1)

  async def flow():
    beat = asyncio.create_task(bridge.heartbeat(b))
    async with serve(slack_side, "127.0.0.1", 0) as server:
      api.ws_url = f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}/"
      await bridge.socket_loop(b, time.time() + 0.4)
    beat.cancel()
    stop_watching(b)

  asyncio.run(flow())
  assert sent(api) == answered
  assert (b.state.data["online_at"] > before) == bool(answered)   # else that time still counts as offline


def test_nothing_is_read_on_the_first_start(tmp_path):
  api, b = make(tmp_path)
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]

  async def flow():
    await caught_up(b)
    assert b.state.data["online_at"] and not any(m.startswith("conversations.") for m, _ in api.calls)

  asyncio.run(flow())


def test_one_unreadable_channel_neither_stops_nor_loses_the_others(tmp_path):
  api, b = make(tmp_path)
  b.state.data["channel_list"] = [{"id": c, "name": c} for c in ("CBUSY", "CDOWN", "CGONE", "CDEV")]
  api.errors = {"CBUSY": ["ratelimited"], "CDOWN": ["conversations.history HTTP 503: b'x'"] * 2,
                "CGONE": ["conversations.history: not_in_channel"] * 9}
  api.history = {c: [said(f"<@{BOT}> {c}", ago(500 - i))] for i, c in enumerate(("CBUSY", "CDOWN", "CDEV"))}

  async def flow():
    offline(b)
    await caught_up(b)
    assert sent(api) == ["CDEV", "CBUSY", "CDOWN"]
    assert len(api.errors["CGONE"]) == 8   # asked once
    assert b.state.data["missed"] == {}
    stop_watching(b)

  asyncio.run(flow())


def test_a_passing_error_after_the_read_only_delays_the_message(tmp_path):
  api, b = make(tmp_path)
  api.users["UBOB"] = {**api.users["UANA"], "id": "UBOB"}
  api.access = {"allowed": [{"id": "UANA", "name": "Ana"}, {"id": "UBOB", "name": "Bob"}], "blocked": []}
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]
  api.history = {"CDEV": [said(f"<@{BOT}> first", ago(500)),
                          {**said(f"<@{BOT}> second", ago(400)), "user": "UBOB"}]}
  refuse, slack = ["ratelimited"], api.slack

  def once(method, params=None, **kw):
    if method == "users.info" and params["user"] == "UANA" and refuse:
      raise bridge.SlackError(refuse.pop())
    return slack(method, params, **kw)
  api.slack = once

  async def flow():
    offline(b)
    await caught_up(b)
    assert sent(api) == ["second", "first"]   # the other one didn't wait, and neither came twice
    assert b.state.data["missed"] == {}
    stop_watching(b)

  asyncio.run(flow())


def test_a_mention_under_a_busy_channels_first_page_is_found(tmp_path):
  api, b = make(tmp_path)
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]
  api.history = {"CDEV": [said(f"<@{BOT}> look", ago(800))] + [said("talk", ago(700 - i)) for i in range(450)]}

  async def flow():
    offline(b)
    await caught_up(b)
    assert sent(api) == ["look"]
    stop_watching(b)

  asyncio.run(flow())


def test_what_wasnt_read_yet_is_read_by_the_next_run(tmp_path):
  api, b = make(tmp_path)
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]
  api.errors = {"CDEV": ["ratelimited"]}
  api.history = {"CDEV": [said(f"<@{BOT}> look", ago(500))]}

  async def first():
    offline(b)
    b.connected()
    await asyncio.sleep(0.01)
    b.catching_up.cancel()

  asyncio.run(first())
  assert sent(api) == []
  again = bridge.Bridge(api, bridge.State(tmp_path / "s.json"), origin="https://m.example")
  again.bot_user, again.team_id = BOT, "T1"

  async def second():
    await caught_up(again)   # online a moment ago, yet the older gap is still owed
    assert sent(api) == ["look"] and again.state.data["missed"] == {}
    stop_watching(again)

  asyncio.run(second())


def test_a_run_ending_mid_catch_up_finishes_the_message_it_began(tmp_path):
  api, b = make(tmp_path)
  b.state.data["channel_list"] = [{"id": "CDEV", "name": "dev"}]
  api.history = {"CDEV": [said(f"<@{BOT}> look", ago(500)), said(f"<@{BOT}> next", ago(400))]}
  begun, go = asyncio.Event(), asyncio.Event()
  start = b.start_chat

  async def slow(*args, **kw):
    begun.set()
    await go.wait()
    return await start(*args, **kw)
  b.start_chat = slow

  async def flow():
    offline(b)
    b.connected()
    await asyncio.wait_for(begun.wait(), 3)
    b.catching_up.cancel()          # as run() does, before waiting for the inflight
    await asyncio.sleep(0)
    go.set()
    await asyncio.wait(b.inflight, timeout=3)
    assert sent(api) == ["look"]
    assert any(t["channel"] == "CDEV" and t["watching"] for t in b.state.threads.values())
    assert b.state.data["missed"]   # the rest of the channel is the next run's
    stop_watching(b)

  asyncio.run(flow())


def test_gaps_that_touch_are_read_as_one_and_others_apart():
  queue = {}
  core.add_missed_reads(queue, [("C", "channel", "")], 100, 200)
  core.add_missed_reads(queue, [("C", "channel", "")], 150, 300)
  assert [(q["since"], q["until"]) for q in queue.values()] == [(100, 300)]
  core.add_missed_reads(queue, [("C", "channel", "")], 900, 950)
  assert sorted((q["since"], q["until"]) for q in queue.values()) == [(100, 300), (900, 950)]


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
