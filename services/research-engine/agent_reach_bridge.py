"""Async bridge to the local `agent-reach-env` CLI (Exa search + Jina/Exa web read).

Used strictly as an optional, bounded fallback discovery/read layer inside the
research engine. Never fails the pipeline when unavailable or rate-limited.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
from pathlib import Path
from typing import Any


def _find_agent_reach_bin() -> str | None:
    configured = os.environ.get("AGENT_REACH_BIN", "").strip()
    if configured and Path(configured).is_file():
        return configured

    # Repo layout: <root>/services/research-engine/agent_reach_bridge.py
    repo_root = Path(__file__).resolve().parent.parent.parent
    candidates = [
        repo_root / "agent-reach-env" / ".venv" / "Scripts" / "agent-reach.exe",
        repo_root / "agent-reach-env" / ".venv" / "bin" / "agent-reach",
    ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)

    on_path = shutil.which("agent-reach")
    return on_path


AGENT_REACH_BIN = _find_agent_reach_bin()
AGENT_REACH_AVAILABLE = AGENT_REACH_BIN is not None


async def _run_cli(args: list[str], timeout: float = 16.0) -> dict[str, Any] | None:
    if not AGENT_REACH_BIN:
        return None
    try:
        proc = await asyncio.create_subprocess_exec(
            AGENT_REACH_BIN,
            *args,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        stdout, _ = await asyncio.wait_for(proc.communicate(), timeout=timeout)
        if proc.returncode != 0 or not stdout:
            return None
        parsed = json.loads(stdout.decode("utf-8", errors="replace"))
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


async def agent_reach_web_search(query: str, limit: int = 8, timeout: float = 14.0) -> list[dict[str, Any]]:
    """Run `agent-reach web search` (Exa free MCP) and return normalized raw items."""
    cleaned = query.strip()[:260]
    if len(cleaned) < 2 or not AGENT_REACH_AVAILABLE:
        return []
    payload = await _run_cli(
        ["web", "search", cleaned, "--limit", str(max(1, min(15, limit)))],
        timeout=timeout,
    )
    if not payload or payload.get("ok") is not True:
        return []
    items = payload.get("items")
    return [item for item in items if isinstance(item, dict)] if isinstance(items, list) else []


async def agent_reach_web_read(url: str, timeout: float = 18.0) -> dict[str, Any] | None:
    """Run `agent-reach web read <url>` (Jina + Exa fallback)."""
    if not url or not AGENT_REACH_AVAILABLE:
        return None
    payload = await _run_cli(["web", "read", url], timeout=timeout)
    if not payload or payload.get("ok") is not True:
        return None
    items = payload.get("items")
    if isinstance(items, list) and items and isinstance(items[0], dict):
        return items[0]
    return None
