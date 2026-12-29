#!/usr/bin/env python3
"""Offline CLI for the shared immutable reviewed-pack index.

The same validated builder is used by the optional indexed route; this entry
point remains offline-only, accepts reviewed artifacts, and never downloads.
"""
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[2]/'backend'))
from app.assistance.reviewed_pack_store import *  # noqa: F403
from app.assistance.reviewed_pack_store import cli

if __name__=='__main__':cli()
