#!/usr/bin/env python3
"""Möbius for Slack's service: the agent tool read_skill.

Slack chats get only an index of the owner's shared skills and open one with
this tool when a request needs it. The platform says who is calling: a run
that holds the owner's own access (a Full-access Slack chat, or the owner's
own chat) may open every reviewed skill; a confined run (Limited, a
read-along look) only the skills meant for everyone, and the unreviewed ones
learned in the channel the bridge started that chat in. The service has no
other routes.
"""

from __future__ import annotations

import json
import os
import sys

import bridge_core as core


def ok(body):
  return {"status": 200, "body": body}


def fail(message, status=422):
  return {"status": status, "body": {"detail": message}}


def full_access(actor: dict) -> bool:
  """Only a run with the owner's own access; anything confined is not."""
  return actor.get("scope") == "owner" and actor.get("app_id") is None


def dispatch(request: dict) -> dict:
  if request.get("schema") != 1:
    return fail("Unsupported request.", 400)
  path = str(request.get("path", "")).strip("/")
  if path != "tools/read_skill":
    return fail("Not found.", 404)
  body = request.get("body") if isinstance(request.get("body"), dict) else {}
  args = body.get("arguments") if isinstance(body.get("arguments"), dict) else {}
  storage = os.environ.get("APP_STORAGE_DIR")
  if not storage:
    return fail("Möbius for Slack's storage isn't available right now.", 503)
  actor = request.get("actor") if isinstance(request.get("actor"), dict) else {}
  call = body.get("call") if isinstance(body.get("call"), dict) else {}
  found, text = core.read_shared_skill(storage, str(args.get("name") or ""), full_access(actor),
                                       str(call.get("chat_id") or ""))
  return ok(text) if found else fail(text, 404)


if __name__ == "__main__":
  print(json.dumps(dispatch(json.loads(sys.stdin.read())), ensure_ascii=False, separators=(",", ":")))
