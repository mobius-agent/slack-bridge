"""Answers stream into the thread while the agent works, then the finished
answer takes the in-progress message's place.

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
from test_bridge import BOT, FakeApi, ev, settle  # noqa: E402


class StreamingApi(FakeApi):
  """Slack that hands back each posted message's ts, like the real one."""

  refuse_update = False

  def slack(self, method, params=None, **kw):
    result = super().slack(method, params, **kw)
    if method == "chat.update" and self.refuse_update:
      raise bridge.SlackError("chat.update: invalid_blocks")
    if method == "chat.postMessage":
      return {**result, "ts": f"900.{len(self.calls)}"}
    return result

  def write(self, chat_id, *blocks, mid="a1"):
    """The live answer as Möbius's chat read shows it mid-turn."""
    chat = self.chats[chat_id]
    message = {"role": "assistant", "id": mid, "ts": str(int(time.time() * 1000) + 5),
               "blocks": list(blocks)}
    chat["messages"] = [m for m in chat["messages"] if m.get("id") != mid] + [message]
    chat["running"] = True

  def done(self, chat_id):
    chat = self.chats[chat_id]
    chat["running"] = False
    chat["handoff"] = {"kind": "none", "reason": None}

  def sent(self, method):
    return [p for m, p in self.calls if m == method]


@pytest.fixture(autouse=True)
def fast(monkeypatch):
  monkeypatch.setattr(bridge, "POLL_SECONDS", 0.01)
  monkeypatch.setattr(bridge, "STREAM_EVERY_SECONDS", 0)
  monkeypatch.setattr(bridge, "NO_ANSWER_SECONDS", 0.3)


def make(tmp_path):
  api = StreamingApi()
  b = bridge.Bridge(api, bridge.State(tmp_path / "s.json"), origin="https://m.example")
  b.bot_user = BOT
  return api, b


def text_of(params):
  return params["blocks"][0]["text"]


async def ask(b):
  await b.on_event(ev(type="message", channel_type="im", user="UANA", text="status?", ts="7.0", channel="DANA"))


def test_the_answer_streams_into_one_message_that_becomes_the_answer(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await ask(b)
    api.write("chat-1", {"type": "text", "content": "Checking the deploys."}, {"type": "tool"})
    await asyncio.sleep(0.1)
    api.write("chat-1", {"type": "text", "content": "Checking the deploys."}, {"type": "tool"},
              {"type": "text", "content": "All three deploys are"})
    await asyncio.sleep(0.1)
    api.write("chat-1", {"type": "text", "content": "Checking the deploys."}, {"type": "tool"},
              {"type": "text", "content": "All three deploys are green."})
    api.done("chat-1")
    await settle(b)

  asyncio.run(flow())
  [first] = api.sent("chat.postMessage")
  assert text_of(first) == f"Checking the deploys.\n\n{core.STILL_WORKING}"
  assert first["thread_ts"] == "7.0"
  updates = api.sent("chat.update")
  preview_ts = f"900.{api.calls.index(('chat.postMessage', first)) + 1}"
  assert {u["ts"] for u in updates} == {preview_ts}                   # one message, edited
  assert text_of(updates[0]) == f"All three deploys are\n\n{core.STILL_WORKING}"
  assert text_of(updates[-1]) == "All three deploys are green."        # the finished answer
  assert "stream" not in b.state.threads["slack:T1:DANA:7.0"]


def test_bridge_blocks_are_never_shown_half_written(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await ask(b)
    api.write("chat-1", {"type": "text", "content": "I'll set that up.\n\n```mobius-sched"})
    await asyncio.sleep(0.1)
    api.write("chat-1", {"type": "text", "content": "I'll set that up.\n\n```mobius-schedule\n{\"action\": \"add\"}\n```\nDone."})
    await asyncio.sleep(0.1)
    api.done("chat-1")
    await settle(b)

  asyncio.run(flow())
  shown = [text_of(p) for p in api.sent("chat.postMessage") + api.sent("chat.update")]
  assert not any("mobius-" in s for s in shown)
  assert shown[0] == f"I'll set that up.\n\n{core.STILL_WORKING}"


def test_an_answer_that_is_only_a_card_removes_the_in_progress_message(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await ask(b)
    api.write("chat-1", {"type": "text", "content": "Looking."}, {"type": "tool"})
    await asyncio.sleep(0.1)
    suggestion = '```mobius-suggest\n{"action": "Create the ticket Fix login.", "why": "Bug."}\n```'
    api.write("chat-1", {"type": "text", "content": "Looking."}, {"type": "tool"},
              {"type": "text", "content": suggestion})
    api.done("chat-1")
    await settle(b)

  asyncio.run(flow())
  [preview] = [p for p in api.sent("chat.postMessage") if core.STILL_WORKING in text_of(p)]
  [deleted] = api.sent("chat.delete")
  assert deleted["channel"] == "DANA" and deleted["ts"].startswith("900.")
  assert any("Fix login" in json.dumps(p) for p in api.sent("chat.postMessage"))   # the card


def test_when_slack_refuses_the_edit_the_answer_is_posted_anew(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await ask(b)
    api.write("chat-1", {"type": "text", "content": "Looking."}, {"type": "tool"})
    await asyncio.sleep(0.1)
    api.refuse_update = True
    api.write("chat-1", {"type": "text", "content": "Looking."}, {"type": "tool"},
              {"type": "text", "content": "Found it."})
    api.done("chat-1")
    await settle(b)

  asyncio.run(flow())
  assert [text_of(p) for p in api.sent("chat.postMessage")] == [
    f"Looking.\n\n{core.STILL_WORKING}", "Found it."]
  assert len(api.sent("chat.delete")) == 1


def test_a_turn_that_answers_at_once_is_posted_as_before(tmp_path):
  api, b = make(tmp_path)

  async def flow():
    await ask(b)
    api.answer("chat-1", "All green.")
    await settle(b)

  asyncio.run(flow())
  assert [text_of(p) for p in api.sent("chat.postMessage")] == ["All green."]
  assert api.sent("chat.update") == [] and api.sent("chat.delete") == []


def test_bridge_blocks_are_cut_from_live_text():
  cut = core.without_bridge_blocks
  assert cut("Hi\n\n```mobius-suggest\n{}\n```\n\nBye") == "Hi\n\nBye"
  assert cut("Hi\n\n```mobius-choice\n{\"question\":") == "Hi"
  assert cut("Hi\n\n```mob") == "Hi"
  assert cut("Hi\n\n```") == "Hi"
  assert cut("Code:\n\n```python\nprint(1)") == "Code:\n\n```python\nprint(1)"
  assert cut("Code:\n\n```python\nprint(1)\n```") == "Code:\n\n```python\nprint(1)\n```"


def test_a_long_live_answer_shows_its_latest_part():
  shown = core.stream_preview(("para " * 300 + "\n\n") * 20 + "the end")
  assert len(shown) <= core.SLACK_MARKDOWN_LIMIT
  assert shown.startswith("…\n\n") and shown.endswith(f"the end\n\n{core.STILL_WORKING}")
