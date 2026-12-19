"""Load ``backend/.env.local`` into the process environment when it exists.

Local runs started without a shell wrapper (for example the managed preview,
which launches uvicorn directly) still need the project's local settings such as
the signing secret. Values already present in the environment always win, so an
operator's export is never overridden. A production or test process never
loads the local development file, and the file cannot select the process mode.
"""

import os
from pathlib import Path

from dotenv import dotenv_values

LOCAL_ENV_PATH = Path(__file__).resolve().parents[2] / ".env.local"


def load_local_env(path: Path = LOCAL_ENV_PATH) -> None:
    mode = os.environ.get("APP_ENV", "development").strip().lower() or "development"
    if mode != "development" or os.environ.get("INKPLOT_SKIP_LOCAL_ENV") == "1":
        return
    if not path.is_file():
        return
    for key, value in dotenv_values(path).items():
        if value is not None and key not in {"APP_ENV", "INKPLOT_SKIP_LOCAL_ENV"} and key not in os.environ:
            os.environ[key] = value
