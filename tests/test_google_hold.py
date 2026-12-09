"""Google's hold: when Gmail or Calendar holds a call for the owner's OK, the
bridge tells the Slack thread and pushes the owner once.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import bridge_core as core  # noqa: E402

CREATE = "mcp__mobius_connector_2_google_calendar__create_event"


def held_chat(open_id="q9", tool_name="delete_event", header="Google Calendar needs your OK"):
  card = {"type": "question", "question_id": "q9",
          "questions": [{"header": header, "owner_only": True, "multiSelect": False,
                         "question": f"**Allow Möbius to use {tool_name}?**\n\n> **Test** Thu 8:00",
                         "options": [{"label": "Allow once"}, {"label": "Don't allow"}]}]}
  return {"running": True, "pending_question_id": open_id,
          "messages": [{"role": "assistant", "blocks": [{"type": "tool", "tool": CREATE, "status": "running", "tool_use_id": "t1"}, card]}]}


def test_the_card_a_turn_waits_on_names_the_action_and_how_to_approve_it():
  hold = core.google_hold(held_chat())
  assert hold == {"question_id": "q9", "service": "Google Calendar", "action": "Delete meeting",
                  "allow": ["Allow once"]}
  text = core.google_hold_text(hold)
  assert "Google Calendar is holding “Delete meeting”" in text
  assert "Nobody can approve it from Slack" in text
  assert "press **Allow once**." in text and "Don't allow" not in text


def test_a_card_closed_by_stop_or_time_is_not_waiting():
  assert core.google_hold(held_chat(open_id=None)) is None
  assert core.google_hold(held_chat(open_id="other")) is None


def test_the_agents_own_question_is_not_a_google_hold():
  assert core.google_hold(held_chat(header="Pick one")) is None


def test_the_bridge_tells_the_thread_and_pushes_the_owner_once(tmp_path):
  import asyncio
  import bridge
  from test_bridge import make
  api, b = make(tmp_path)
  thread = {"channel": "CDEV", "thread_ts": "1.1", "chat_id": "chat-1"}
  chat = held_chat()
  asyncio.run(b.tell_google_hold(thread, chat))
  asyncio.run(b.tell_google_hold(thread, chat))  # the next poll: same card
  [post] = api.posts()
  assert post["thread_ts"] == "1.1"
  assert "holding “Delete meeting”" in post["blocks"][0]["text"]
  [push] = api.pushes()
  assert push["target"] == "/shell/?chat=chat-1"
  assert push["title"] == "Google Calendar needs your OK"
