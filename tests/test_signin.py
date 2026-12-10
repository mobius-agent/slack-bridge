"""The bot key: an Add to Slack sign-in when one is recorded and signed in,
otherwise the pasted slack-bot-token, always for the same Slack app as the
app-level token; and a sign-in the vault says is missing or revoked reads as
"needs keys" with words for the owner.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import asyncio
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import bridge  # noqa: E402
from test_bridge import FakeApi  # noqa: E402

KEPT = "app12-slack-bot-signin"
RECORD = f"/api/storage/apps/7/{bridge.BOT_SIGNIN_FILE}"
STATUS = f"/api/keys/{KEPT}/oauth2"


def answer(status, body):
  return status, {}, json.dumps(body).encode() if not isinstance(body, bytes) else body


def mobius(monkeypatch, answers):
  """A real Mobius client whose requests are served from `answers` by path
  (a callable gets the path), recording every path asked for."""
  api = bridge.Mobius("http://m", "app-token", "7")
  seen = []

  def request(method, path, body=None, **kw):
    seen.append((method, path))
    hit = answers.get(path) or next((v for k, v in answers.items() if callable(v) and path.startswith(k)), None)
    if callable(hit):
      return hit(path)
    return hit or answer(404, {"detail": "Not found"})

  monkeypatch.setattr(api, "request", request)
  return api, seen


def test_without_a_recorded_sign_in_the_pasted_bot_token_is_used(monkeypatch):
  api, seen = mobius(monkeypatch, {})
  assert api.resolve_bot_key() == bridge.BOT_KEY
  assert api.signin_key == ""
  assert [p for _, p in seen] == [RECORD]   # nothing asked of the vault


def test_a_signed_in_record_becomes_the_bot_key(monkeypatch):
  api, _ = mobius(monkeypatch, {
    RECORD: answer(200, {"key": KEPT, "appId": "A1"}),
    STATUS: answer(200, {"signed_in": True, "token_host": "slack.com", "client_id": "1.2"}),
  })
  assert api.resolve_bot_key() == KEPT
  assert api.bot_key == KEPT and api.signin_key == KEPT


@pytest.mark.parametrize("status", [
  answer(200, {"signed_in": False, "client_id": "1.2"}),
  answer(404, {"detail": "Not found"}),          # a Möbius without sign-ins
  answer(500, b"oops"),
])
def test_a_record_not_signed_in_keeps_the_pasted_token(monkeypatch, status):
  api, _ = mobius(monkeypatch, {RECORD: answer(200, {"key": KEPT}), STATUS: status})
  assert api.resolve_bot_key() == bridge.BOT_KEY
  assert api.signin_key == KEPT   # remembered, so the owner is told to sign in


@pytest.mark.parametrize("record", [b"null", b"{}", b"[]", b"not json",
                                    json.dumps({"key": "../keys/other"}).encode(),
                                    json.dumps({"key": 5}).encode()])
def test_an_unusable_record_is_ignored(monkeypatch, record):
  api, seen = mobius(monkeypatch, {RECORD: (200, {}, record)})
  assert api.resolve_bot_key() == bridge.BOT_KEY
  assert api.signin_key == ""
  assert [p for _, p in seen] == [RECORD]


def test_bot_calls_and_file_downloads_borrow_the_resolved_key_and_the_app_key_stays(monkeypatch):
  slack_ok = lambda path: answer(200, {"ok": True})  # noqa: E731
  files_ok = lambda path: (200, {"Content-Type": "image/png"}, b"\x89PNG\r\n\x1a\n" + b"0" * 64)  # noqa: E731
  api, seen = mobius(monkeypatch, {"/api/keys/use/": lambda p: (files_ok if "files.slack.com" in p else slack_ok)(p)})
  api.bot_key = KEPT
  api.slack("auth.test")
  api.slack("apps.connections.open", key=bridge.APP_KEY)
  api.slack_file("/files-pri/T1-F1/download/a.png", "image/png")
  assert [p for _, p in seen] == [
    f"/api/keys/use/{KEPT}/slack.com/api/auth.test",
    f"/api/keys/use/{bridge.APP_KEY}/slack.com/api/apps.connections.open",
    f"/api/keys/use/{KEPT}/files.slack.com/files-pri/T1-F1/download/a.png",
  ]


@pytest.mark.parametrize("code, words", [
  ("not_signed_in", "Press Add to Slack"),
  ("reauth_required", "signed Slack Bridge out"),
])
def test_a_sign_in_the_vault_needs_reads_as_needs_keys(monkeypatch, code, words):
  refused = answer(409, {"detail": "Sign in first.", "code": code})
  api, _ = mobius(monkeypatch, {"/api/keys/use/": lambda p: refused})
  api.bot_key = KEPT
  with pytest.raises(bridge.VaultDenied, match=words):
    api.slack("auth.test")
  with pytest.raises(bridge.VaultDenied, match=words):
    api.slack_file("/files-pri/T1-F1/download/a.png", "image/png")


def test_the_sign_in_code_is_also_found_inside_detail():
  assert "Add to Slack" in bridge.signin_needed(409, json.dumps({"detail": {"code": "not_signed_in"}}).encode())


def test_any_other_conflict_stays_a_slack_error(monkeypatch):
  api, _ = mobius(monkeypatch, {"/api/keys/use/": lambda p: answer(409, {"code": "something_else"})})
  with pytest.raises(bridge.SlackError):
    api.slack("auth.test")
  assert bridge.signin_needed(200, b'{"code": "not_signed_in"}') == ""
  assert bridge.signin_needed(409, b"not json") == ""


def test_a_recorded_sign_in_not_done_yet_tells_the_owner_to_add_to_slack(tmp_path):
  api = FakeApi()
  api.denied = {bridge.BOT_KEY}       # a new-style setup has no pasted bot token
  api.signin_key = KEPT
  state = bridge.State(tmp_path / "s.json")
  assert asyncio.run(bridge.run(api, state, "")) == 0
  [(_, _, status)] = api.mobius
  assert status["state"] == "needs_keys" and "Add to Slack" in status["detail"]


def test_signing_in_skips_the_wait_before_trying_again(tmp_path):
  api = FakeApi()
  api.denied = {bridge.BOT_KEY}
  api.signin_key = KEPT
  assert asyncio.run(bridge.run(api, bridge.State(tmp_path / "s.json"), "")) == 0
  attempts = api.vault_attempts
  # Still not signed in: the run waits as before and leaves the vault alone.
  api.mobius.clear()
  assert asyncio.run(bridge.run(api, bridge.State(tmp_path / "s.json"), "")) == 0
  assert api.vault_attempts == attempts
  # Signed in now: the bot key changed, so this run tries at once.
  api.bot_key = KEPT
  api.denied = {bridge.APP_KEY}     # stop before the socket: the app token isn't in yet
  api.mobius.clear()
  assert asyncio.run(bridge.run(api, bridge.State(tmp_path / "s.json"), "")) == 0
  assert api.vault_attempts > attempts
  assert ("auth.test", {}) in api.calls


# Replacing a connected bridge with a new app (Create new app): the window
# records the new sign-in with the one the bridge answers with as previous.
OLD = "app12-slack-bot-signin"
NEW = "app12-slack-bot-signin-2"
REPLACING = {"key": NEW, "appId": "ANEW", "keep": "slack-bot-signin-2",
             "previous": {"key": OLD, "appId": "AOLD", "keep": "slack-bot-signin"}}


def signed(*names):
  return {f"/api/keys/{n}/oauth2": answer(200, {"signed_in": n in names, "client_id": "1.2"}) for n in (OLD, NEW)}


def test_replacing_a_signed_in_bridge_keeps_it_until_the_new_app_level_token_is_in(monkeypatch):
  api, _ = mobius(monkeypatch, {RECORD: answer(200, REPLACING), **signed(OLD, NEW)})
  # slack-app-token is still the old app's: the old sign-in goes on answering.
  assert api.resolve_bot_key("AOLD") == OLD and api.bot_ready
  # The new app's app-level token is in: the bot moves with it.
  assert api.resolve_bot_key("ANEW") == NEW and api.bot_ready


def test_a_new_app_not_signed_in_yet_never_takes_over_from_the_old_one(monkeypatch):
  api, _ = mobius(monkeypatch, {RECORD: answer(200, REPLACING), **signed(OLD)})
  assert api.resolve_bot_key("AOLD") == OLD
  # Without the app-level token's app, the newest signed-in sign-in, as before.
  assert api.resolve_bot_key("") == OLD


def test_a_sign_in_for_another_app_leaves_the_pasted_tokens_pair_alone(monkeypatch):
  # A bridge connected with pasted tokens (app AOLD), replaced by a sign-in app.
  api, _ = mobius(monkeypatch, {RECORD: answer(200, {"key": NEW, "appId": "ANEW"}), **signed(NEW)})
  assert api.resolve_bot_key("AOLD") == bridge.BOT_KEY
  assert api.signin_other_app


def test_the_app_level_tokens_own_sign_in_is_used_even_signed_out(monkeypatch):
  # Revoked: the vault's borrow then says "signed out", not "paste a token".
  api, _ = mobius(monkeypatch, {RECORD: answer(200, {"key": KEPT, "appId": "A1"}),
                                STATUS: answer(200, {"signed_in": False})})
  assert api.resolve_bot_key("A1") == KEPT
  assert not api.bot_ready


def test_a_previous_sign_in_needs_a_usable_newest_one(monkeypatch):
  api, _ = mobius(monkeypatch, {RECORD: answer(200, {"key": "../x", "previous": {"key": OLD, "appId": "AOLD"}}),
                                **signed(OLD)})
  assert api.resolve_bot_key("AOLD") == bridge.BOT_KEY and api.signin_key == ""


@pytest.mark.parametrize("url, app", [
  ("wss://wss-primary.slack.com/link/?ticket=12348&app_id=A0123ABC", "A0123ABC"),
  ("wss://wss-primary.slack.com/link/?ticket=12348", ""),
  ("wss://x/?app_id=../evil", ""),
  (None, ""),
])
def test_the_socket_address_names_the_app_level_tokens_app(url, app):
  assert bridge.socket_app({"url": url}) == app


class Choosing(FakeApi):
  """FakeApi whose bot key follows the app the run hands it."""

  def __init__(self, keys):
    super().__init__()
    self.keys, self.asked = keys, []

  def resolve_bot_key(self, slack_app=""):
    self.asked.append(slack_app)
    self.bot_key = self.keys.get(slack_app, bridge.BOT_KEY)
    return self.bot_key


def test_a_run_chooses_the_bot_key_for_the_app_level_tokens_app(tmp_path):
  api = Choosing({"AOLD": OLD, "ANEW": NEW})
  api.denied = {bridge.APP_KEY, OLD, NEW, bridge.BOT_KEY}   # stop at the key check
  state = bridge.State(tmp_path / "s.json")
  asyncio.run(bridge.run(api, state, ""))
  assert api.asked == [""]            # the app-level token isn't in: nothing to pair with
  api.denied = {OLD}
  api.ws_url = "wss://x/link/?ticket=1&app_id=AOLD"
  state.data.pop("key_retry_at")
  asyncio.run(bridge.run(api, state, ""))
  assert api.asked == ["", "", "AOLD"] and api.bot_key == OLD
  assert ("auth.test", {}) not in api.calls    # auth.test went with OLD, which is denied here
  assert state.data["slack_app"] == "AOLD"
  # The next run starts from the app seen last, without asking twice.
  api.asked.clear()
  state.data.pop("key_retry_at")
  asyncio.run(bridge.run(api, state, ""))
  assert api.asked == ["AOLD"]


def test_a_sign_in_for_another_app_than_the_app_level_token_says_so(tmp_path):
  api = FakeApi()
  api.denied = {bridge.BOT_KEY}       # a sign-in setup has no pasted bot token
  api.signin_key = NEW
  api.signin_other_app = True
  assert asyncio.run(bridge.run(api, bridge.State(tmp_path / "s.json"), "")) == 0
  [(_, _, status)] = api.mobius
  assert status["state"] == "needs_keys" and "another Slack app" in status["detail"]


def test_signing_in_again_skips_the_wait(tmp_path):
  api = FakeApi()
  api.bot_key, api.bot_ready = KEPT, False
  api.denied = {KEPT}                 # signed out: the borrow is refused
  assert asyncio.run(bridge.run(api, bridge.State(tmp_path / "s.json"), "")) == 0
  attempts = api.vault_attempts
  api.mobius.clear()
  assert asyncio.run(bridge.run(api, bridge.State(tmp_path / "s.json"), "")) == 0
  assert api.vault_attempts == attempts   # still signed out: waits
  api.bot_ready = True                    # signed in again, same key
  api.denied = {bridge.APP_KEY}
  assert asyncio.run(bridge.run(api, bridge.State(tmp_path / "s.json"), "")) == 0
  assert api.vault_attempts > attempts
