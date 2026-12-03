"""Release posts: a watched version endpoint, posted once per new commit.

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
from test_bridge import fast, make  # noqa: E402,F401

OLD, NEW, NEWER = "a" * 40, "b" * 40, "c" * 40
PROD = {"id": "prod", "name": "Prod", "url": "https://www.example.com/version", "channel": "C0REL1234"}


def version(sha):
  return {"sha": sha, "repo": "acme/site", "site": "https://www.example.com"}


def bridge_with(tmp_path, owner, slack_error=None):
  api, b = make(tmp_path)
  request, slack = api.request, api.slack

  def fake_request(method, path, body=None, **kw):
    if method == "GET" and path.endswith("/releases-owner.json"):
      return 200, {}, json.dumps(owner).encode()
    return request(method, path, body, **kw)

  def fake_slack(method, params=None, **kw):
    if method == "chat.postMessage" and slack_error:
      api.calls.append((method, params))
      raise bridge.SlackError(f"chat.postMessage: {slack_error}")
    return slack(method, params, **kw)

  api.request, api.slack = fake_request, fake_slack
  return api, b


def tick(b, live):
  asyncio.run(b.tick_releases(now=1000, fetch=lambda url: live))


def published(api):
  saved = [body for m, p, body in api.mobius if m == "PUT" and p.endswith("/releases.json")]
  return saved[-1] if saved else {}


def test_first_read_notes_the_commit_without_posting(tmp_path):
  api, b = bridge_with(tmp_path, {"watches": [PROD]})
  tick(b, version(OLD))
  assert api.posts() == []
  assert b.state.data["releases"]["prod"]["sha"] == OLD
  assert published(api)["watches"][0]["sha"] == OLD


def test_a_new_commit_is_posted_once_to_the_channel(tmp_path):
  api, b = bridge_with(tmp_path, {"watches": [PROD]})
  tick(b, version(OLD))
  tick(b, version(NEW))
  tick(b, version(NEW))
  posts = api.posts()
  assert len(posts) == 1 and posts[0]["channel"] == "C0REL1234"
  assert "*Prod* has a new release" in posts[0]["text"] and "`bbbbbbb`" in posts[0]["text"]
  assert f"compare/{OLD}...{NEW}" in posts[0]["text"] and "was `aaaaaaa`" in posts[0]["text"]
  assert b.state.data["releases"]["prod"]["last"]["before"] == OLD


def test_a_failed_post_is_retried_and_names_the_newest_commit(tmp_path):
  api, b = bridge_with(tmp_path, {"watches": [PROD]}, slack_error="not_in_channel")
  tick(b, version(OLD))
  tick(b, version(NEW))
  assert "Invite it" in b.state.data["releases"]["prod"]["problem"]
  assert published(api)["watches"][0]["problem"]
  api2, b2 = bridge_with(tmp_path, {"watches": [PROD]})
  b2.state = b.state
  tick(b2, version(NEWER))
  text = api2.posts()[0]["text"]
  assert "`ccccccc`" in text and f"compare/{OLD}...{NEWER}" in text
  assert "problem" not in b.state.data["releases"]["prod"]


def test_an_unreachable_site_is_a_problem_not_a_post(tmp_path):
  api, b = bridge_with(tmp_path, {"watches": [PROD]})
  tick(b, version(OLD))

  def down(url):
    raise OSError("timed out")
  asyncio.run(b.tick_releases(now=1000, fetch=down))
  asyncio.run(b.tick_releases(now=1100, fetch=down))
  assert api.posts() == [] and b.state.data["releases"]["prod"]["sha"] == OLD
  logged = [a for a in b.state.data["activity"] if a["outcome"] == "release watch problem"]
  assert len(logged) == 1


def test_a_removed_watch_forgets_its_commit(tmp_path):
  api, b = bridge_with(tmp_path, {"watches": []})
  b.state.data["releases"]["prod"] = {"sha": OLD}
  tick(b, version(NEW))
  assert b.state.data["releases"] == {} and api.posts() == []


def test_only_wellformed_watches_count():
  watches = core.release_watches({"watches": [
    PROD, {**PROD, "id": "x", "url": "http://insecure/version"},
    {**PROD, "id": "y", "channel": "#general"}, {**PROD, "id": "z", "paused": True}, "junk"]})
  assert [w["id"] for w in watches] == ["prod"]


def test_version_payloads_are_read_strictly():
  live = core.live_version(json.dumps({"git_sha": NEW.upper(), "source_repo": "acme/site",
                                       "public_canonical_url": "https://www.example.com"}).encode())
  assert live == version(NEW)
  assert core.live_version(b"<html>login</html>") is None
  assert core.live_version(b'{"git_sha": "not a sha"}') is None
  assert core.live_version(json.dumps({"git_sha": NEW, "source_repo": "x y"}).encode())["repo"] == ""


def test_a_commit_that_was_live_before_is_posted_as_live_again_not_new(tmp_path):
  api, b = bridge_with(tmp_path, {"watches": [PROD]})
  tick(b, version(OLD))
  tick(b, version(NEW))
  tick(b, version(OLD))            # rolled back
  first, back = [p["text"] for p in api.posts()]
  assert "has a new release" in first
  assert "is live on" in back and " again" in back and "new release" not in back
  tick(b, version(NEWER))
  assert "has a new release" in api.posts()[-1]["text"]


def test_a_site_link_or_name_cannot_inject_slack_markup():
  assert core.live_version(json.dumps({"git_sha": OLD, "public_canonical_url": "https://x.example|<!channel>"}).encode())["site"] == ""
  assert core.live_version(json.dumps({"git_sha": OLD, "public_canonical_url": "https://x.example/a>b"}).encode())["site"] == ""
  text = core.release_post("Prod <!channel> & co", {"sha": NEW, "repo": "", "site": "https://x.example/?a=1&b=2"}, OLD)
  assert "<!channel>" not in text and "&lt;!channel&gt; &amp; co" in text
  assert "<https://x.example/?a=1&amp;b=2|x.example/?a=1&amp;b=2>" in text
