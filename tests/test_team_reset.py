"""Deleting the Slack app clears the team and integrations: on the next run
after the window leaves team-reset.json, the job forgets the members and
access requests it remembers, publishes the emptied list, and turns off every
connection the app was allowed, once per reset.

Run: python3 -m pytest -q tests  (from the app folder)
"""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import bridge  # noqa: E402


class FakeApi:
  app_id = "30"

  def __init__(self, reset, connections=None, fail_delete=False):
    self.reset = reset
    self.connections = connections or []
    self.fail_delete = fail_delete
    self.calls = []

  def _stored(self, name):
    assert name == bridge.TEAM_RESET_FILE
    return self.reset

  def request(self, method, path, body=None, **kw):
    self.calls.append((method, path, body))
    if method == "GET" and path.endswith("/connections"):
      return 200, {}, json.dumps({"connections": self.connections}).encode()
    if method == "DELETE":
      return (503 if self.fail_delete else 200), {}, b"{}"
    return 200, {}, b"{}"


def state_with_team(tmp_path):
  state = bridge.State(tmp_path / "bridge-state.json")
  state.data["members"] = {"UANA": {"id": "UANA", "name": "Ana"}}
  state.data["requests"] = {"UBEN": {"id": "UBEN"}}
  state.data["personal"] = {"UANA": {"skills": [{"id": "s1"}]}}
  return state


def test_a_new_reset_forgets_the_team_and_turns_off_allowed_connections(tmp_path):
  state = state_with_team(tmp_path)
  api = FakeApi({"at": 1000}, [
    {"connection": "google/gmail", "allowed": True},
    {"connection": "google/calendar", "allowed": False},
  ])
  bridge.reset_team(api, state)
  assert state.data["members"] == {} and state.data["requests"] == {}
  assert state.data["personal"]  # skills stay
  assert state.data["team_reset_at"] == 1000
  assert ("PUT", f"/api/storage/apps/30/{bridge.REQUESTS_FILE}",
          {"requests": [], "members": [], "updated_at": api.calls[0][2]["updated_at"]}) in api.calls
  assert [c for c in api.calls if c[0] == "DELETE"] == [
    ("DELETE", "/api/apps/30/connections", {"connection": "google/gmail"})]


def test_a_reset_already_handled_changes_nothing(tmp_path):
  state = state_with_team(tmp_path)
  state.data["team_reset_at"] = 1000
  api = FakeApi({"at": 1000}, [{"connection": "google/gmail", "allowed": True}])
  bridge.reset_team(api, state)
  assert state.data["members"] and not api.calls


def test_no_reset_note_changes_nothing(tmp_path):
  state = state_with_team(tmp_path)
  api = FakeApi(None)
  bridge.reset_team(api, state)
  assert state.data["members"] and not api.calls


def test_a_failed_turn_off_is_tried_again_next_run(tmp_path):
  state = state_with_team(tmp_path)
  api = FakeApi({"at": 1000}, [{"connection": "google/gmail", "allowed": True}], fail_delete=True)
  bridge.reset_team(api, state)
  assert state.data["members"] == {}
  assert "team_reset_at" not in state.data
