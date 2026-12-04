#!/usr/bin/env python3
"""Slack Bridge's service: the agent tools read_skill and read_knowledge.

Slack chats get only an index of the owner's shared skills and open one with
this tool when a request needs it. The platform says who is calling: a run
that holds the owner's own access (a Full-access Slack chat, or the owner's
own chat) may open every skill; a confined run (Limited, a
read-along look) only the skills meant for everyone.

read_knowledge opens a page of what the bot learned from its channels. A
public channel's pages are open to every chat inside the workspace; a private
channel's only to chats in that channel. A chat someone from another
organisation started, or one in a channel shared with another organisation,
sees only its own channel's pages. The call's chat id tells which (the job
notes where each chat it starts is, and for whom). Only the owner's own chats
outside Slack see every page. The service has no other routes.
"""

from __future__ import annotations

import json
import os
import sys

import bridge_core as core
import knowledge as kb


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
  if path not in ("tools/read_skill", "tools/read_knowledge"):
    return fail("Not found.", 404)
  body = request.get("body") if isinstance(request.get("body"), dict) else {}
  args = body.get("arguments") if isinstance(body.get("arguments"), dict) else {}
  storage = os.environ.get("APP_STORAGE_DIR")
  if not storage:
    return fail("Slack Bridge's storage isn't available right now.", 503)
  actor = request.get("actor") if isinstance(request.get("actor"), dict) else {}
  if path == "tools/read_knowledge":
    call = body.get("call") if isinstance(body.get("call"), dict) else {}
    found, text = read_knowledge(storage, str(args.get("name") or ""), str(call.get("chat_id") or ""),
                                 full_access(actor))
    return ok(text) if found else fail(text, 404)
  found, text = core.read_shared_skill(storage, str(args.get("name") or ""), full_access(actor))
  return ok(text) if found else fail(text, 404)


def read_knowledge(storage: str, name: str, chat_id: str, full: bool) -> tuple[bool, str]:
  """A chat the bridge started sees the pages for where it is and for whom
  (kb.pages_for), whatever its access. Any other chat sees every page when it
  is the owner's own, and none when it is confined: a confined chat the
  bridge hasn't noted may have been started by someone from another
  organisation."""
  chats = kb.chat_channels(storage)
  if chat_id in chats:
    channel, internal = kb.chat_audience(chats[chat_id])
    pages = kb.pages_for(kb.knowledge_files(storage), channel, internal)
  else:
    channel, pages = None, kb.knowledge_files(storage) if full else []
  return kb.read_page(pages, name, channel)


if __name__ == "__main__":
  print(json.dumps(dispatch(json.loads(sys.stdin.read())), ensure_ascii=False, separators=(",", ":")))
