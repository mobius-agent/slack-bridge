"""Which of the bridge's chats show in the owner's Möbius chat list.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import asyncio
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge  # noqa: E402
import bridge_core as core  # noqa: E402
from test_bridge import BOT, FakeApi  # noqa: E402


def chat(chat_id, scope, shown, has_messages=True):
  return {"id": chat_id, "scope": scope, "owner_visible": shown, "has_messages": has_messages}


# The rule ---------------------------------------------------------------------------

def test_missing_or_broken_choices_fall_back_to_both_hidden():
  assert core.chat_list_choices(None) == {"slack": False, "scheduled": False}
  assert core.chat_list_choices({"slack": "no", "scheduled": True}) == {"slack": False, "scheduled": True}


def test_each_chat_follows_the_switch_for_its_kind_and_background_chats_are_never_touched():
  chats = [
    chat("thread", "slack:T1:CDEV:5.5", False),
    chat("approved", "approved:a1", True),
    chat("ticket", "ticket:t1", True),
    chat("run", "schedule:s1:100", True),
    chat("look", "watch:CDEV:100", False),
    chat("learn", "learn:CDEV:100", False),
    chat("panel", None, True),
  ]
  changes = core.chat_list_changes(chats, {"slack": True, "scheduled": False})
  assert changes == [("thread", True), ("run", False)]
  changes = core.chat_list_changes(chats, {"slack": False, "scheduled": False})
  assert changes == [("approved", False), ("ticket", False), ("run", False)]


def test_a_chat_that_never_got_a_message_is_never_brought_into_view():
  leftover = chat("pre-1", "slack:T1:CDEV:5.5:limited", False, has_messages=False)
  assert core.chat_list_changes([leftover], {"slack": True, "scheduled": True}) == []


# The bridge -------------------------------------------------------------------------

class ChatListApi(FakeApi):
  saved = None        # the window's choices; None means never saved
  existing = ()       # the bridge's chats as Möbius lists them

  def request(self, method, path, body=None, **kw):
    if method == "GET" and path.endswith("/" + core.CHAT_LIST_OWNER_FILE):
      self.mobius.append((method, path, body))
      if self.saved is None:
        return 404, {}, b'{"detail":"Not found"}'
      return 200, {}, json.dumps(self.saved).encode()
    return super().request(method, path, body, **kw)

  def json(self, method, path, body=None):
    if method == "GET" and path == "/api/app-chats":
      self.mobius.append((method, path, body))
      return list(self.existing)
    if method == "PATCH" and path.startswith("/api/app-chats/"):
      self.mobius.append((method, path, body))
      chat_id = path.rsplit("/", 1)[1]
      self.existing = [{**c, **body} if c["id"] == chat_id else c for c in self.existing]
      return {}
    return super().json(method, path, body)

  def patches(self):
    return [(p.rsplit("/", 1)[1], body) for m, p, body in self.mobius if m == "PATCH"]


def make(tmp_path, saved=None, existing=()):
  api = ChatListApi()
  api.saved, api.existing = saved, list(existing)
  b = bridge.Bridge(api, bridge.State(tmp_path / "s.json"), origin="https://m.example")
  b.bot_user = BOT
  return api, b


def test_new_chats_follow_the_owners_switches(tmp_path):
  api, b = make(tmp_path)
  assert asyncio.run(b.shown_in_chat_list("slack")) is False
  assert asyncio.run(b.shown_in_chat_list("scheduled")) is False
  api.saved = {"slack": True, "scheduled": True}
  assert asyncio.run(b.shown_in_chat_list("slack")) is True
  assert asyncio.run(b.shown_in_chat_list("scheduled")) is True


def test_flipping_a_switch_moves_existing_chats_once(tmp_path):
  api, b = make(tmp_path, saved={"slack": True, "scheduled": False},
                existing=[chat("run", "schedule:s1:100", True), chat("thread", "slack:T1:C:1.0", True)])
  asyncio.run(b.sync_chat_list())
  assert api.patches() == [("run", {"owner_visible": False})]

  api.mobius.clear()
  asyncio.run(b.sync_chat_list())  # nothing changed since: Möbius isn't asked again
  assert not any(p == "/api/app-chats" for _, p, _ in api.mobius)

  api.mobius.clear()
  api.saved = {"slack": False, "scheduled": False}
  asyncio.run(b.sync_chat_list())
  assert api.patches() == [("thread", {"owner_visible": False})]


def test_an_unreadable_choice_moves_nothing(tmp_path):
  api, b = make(tmp_path, saved={"slack": True}, existing=[chat("run", "schedule:s1:100", True)])

  def broken(method, path, body=None, **kw):
    return 503, {}, b'{"detail":"unavailable"}'
  api.request = broken
  asyncio.run(b.sync_chat_list())
  assert api.patches() == [] and "chat_list_applied" not in b.state.data


def test_an_unexpected_chat_listing_moves_nothing_and_is_tried_again(tmp_path):
  api, b = make(tmp_path, saved={"slack": False, "scheduled": False},
                existing=[chat("thread", "slack:T1:C:1.0", True)])
  listing = api.json
  api.json = lambda method, path, body=None: {"detail": "not a list"} if path == "/api/app-chats" else listing(method, path, body)
  asyncio.run(b.sync_chat_list())
  assert api.patches() == [] and "chat_list_applied" not in b.state.data
