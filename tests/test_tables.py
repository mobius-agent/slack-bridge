"""Markdown tables in answers reach Slack as wrapping table blocks."""
import asyncio
import copy
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import bridge  # noqa: E402
import bridge_core as core  # noqa: E402
from test_bridge import FakeApi  # noqa: E402

ANSWER = """Here's the comparison.

| | **Slack Bridge** | **Viktor** |
|---|:---:|---:|
| Cost | Your own AI plan, no credits | From \\$50/month, see [pricing](https://viktor.com/pricing) |
| Code | `a|b` stays one cell | |

That's all."""


def texts(cell):
  return "".join(e.get("text", "") for e in cell["elements"][0]["elements"])


def test_a_table_becomes_a_table_block_whose_columns_all_wrap():
  [(blocks, source)] = core.message_blocks(ANSWER)
  assert [b["type"] for b in blocks] == ["markdown", "table", "markdown"]
  assert blocks[0]["text"] == "Here's the comparison."
  assert blocks[2]["text"] == "That's all."
  table = blocks[1]
  assert table["column_settings"] == [{"is_wrapped": True, "align": "left"},
                                      {"is_wrapped": True, "align": "center"},
                                      {"is_wrapped": True, "align": "right"}]
  header, cost, code = table["rows"]
  assert header[1]["elements"][0]["elements"] == [{"type": "text", "text": "Slack Bridge", "style": {"bold": True}}]
  assert texts(cost[2]).startswith("From $50/month, see ")
  assert {"type": "link", "url": "https://viktor.com/pricing", "text": "pricing"} in cost[2]["elements"][0]["elements"]
  assert texts(code[1]) == "a|b stays one cell"
  assert texts(code[2]).strip() == ""          # an empty cell is still a valid cell
  assert source == ANSWER


def test_tables_in_code_blocks_and_plain_pipes_stay_markdown():
  text = "```\n| a | b |\n|---|---|\n| 1 | 2 |\n```\nuse a | b here"
  [(blocks, _)] = core.message_blocks(text)
  assert blocks == [{"type": "markdown", "text": text}]


def test_each_message_holds_one_table_at_most():
  one = "| a | b |\n|---|---|\n| 1 | 2 |"
  messages = core.message_blocks(f"First\n\n{one}\n\nSecond\n\n{one}\n\nEnd")
  assert [[b["type"] for b in blocks] for blocks, _ in messages] == [
    ["markdown", "table", "markdown"], ["table", "markdown"]]
  assert messages[1][1] == f"{one}\n\nEnd"


def test_a_table_past_slacks_limits_stays_markdown():
  wide = "|" + "|".join(f"c{i}" for i in range(21)) + "|\n|" + "---|" * 21 + "\n|" + "x|" * 21
  [(blocks, _)] = core.message_blocks(wide)
  assert [b["type"] for b in blocks] == ["markdown"]


class RefusingApi(FakeApi):
  def slack(self, method, params=None, **kw):
    if method == "chat.postMessage" and any(b["type"] == "table" for b in (params or {}).get("blocks", [])):
      self.calls.append((method, copy.deepcopy(params)))
      raise bridge.SlackError("chat.postMessage: invalid_blocks")
    return super().slack(method, params, **kw)


def run_post(api, text, tmp_path):
  b = bridge.Bridge(api, bridge.State(tmp_path / "s.json"), origin="https://m.example")
  asyncio.run(b.post("C1", "1.0", text))
  return [p for m, p in api.calls if m == "chat.postMessage"]


def test_an_answer_with_a_table_is_posted_with_the_table_block(tmp_path):
  [post] = run_post(FakeApi(), ANSWER, tmp_path)
  assert [b["type"] for b in post["blocks"]] == ["markdown", "table", "markdown"]
  assert post["thread_ts"] == "1.0" and post["text"] == "Here's the comparison."


def test_an_answer_without_a_table_is_one_markdown_block_as_before(tmp_path):
  [post] = run_post(FakeApi(), "Just *text*.", tmp_path)
  assert post["blocks"] == [{"type": "markdown", "text": "Just *text*."}]


def test_a_refused_table_is_posted_as_markdown_instead(tmp_path):
  refused, retried = run_post(RefusingApi(), ANSWER, tmp_path)
  assert any(b["type"] == "table" for b in refused["blocks"])
  assert retried["blocks"] == [{"type": "markdown", "text": ANSWER}]
