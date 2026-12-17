"""Serve the built frontend bundle from the API process when it exists.

The managed preview starts the FastAPI app directly, and single-origin
deployments do the same, so the process that answers the API also serves the
built single-page app. API routes are registered before this mount and win;
unknown page navigations fall back to the build's 404 page (the app shell) so
the client router can resolve dynamic room and invitation links.
"""

from pathlib import Path

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException


def frontend_dist_candidates(module_file: Path = Path(__file__)) -> tuple[Path, ...]:
    """Built-bundle locations for the supported API layouts.

    Source checkout: ``<repo>/backend/app/core/frontend.py`` serves
    ``<repo>/frontend/dist``. Container image: ``<app>/app/core/frontend.py``
    serves ``<app>/frontend/dist``.
    """
    parents = module_file.resolve().parents
    candidates: list[Path] = []
    if len(parents) > 3:
        candidates.append(parents[3] / "frontend" / "dist")
    if len(parents) > 2:
        candidates.append(parents[2] / "frontend" / "dist")
    return tuple(dict.fromkeys(candidates))


def resolve_frontend_dist(module_file: Path = Path(__file__)) -> Path:
    candidates = frontend_dist_candidates(module_file)
    for candidate in candidates:
        if (candidate / "index.html").is_file():
            return candidate
    return candidates[0]


FRONTEND_DIST = resolve_frontend_dist()


def mount_frontend(application: FastAPI, directory: Path) -> bool:
    if not directory.is_dir():
        return False
    application.mount(
        "/", FrontendStaticFiles(directory=directory, html=True), name="frontend"
    )
    return True

# Paths owned by the API. A miss under one of these stays a JSON 404 instead of
# rendering the app shell.
_API_PREFIXES = (
    "/auth",
    "/rooms",
    "/equations",
    "/graphs",
    "/lessons",
    "/ws",
    "/health",
    "/docs",
    "/redoc",
    "/openapi.json",
)


class FrontendStaticFiles(StaticFiles):
    async def get_response(self, path: str, scope):
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException:
            if not _is_page_navigation(path, scope):
                raise
            return await super().get_response("404.html", scope)


def _is_page_navigation(path: str, scope) -> bool:
    if scope.get("method") not in ("GET", "HEAD"):
        return False
    request_path = "/" + path.lstrip("/")
    if any(
        request_path == prefix or request_path.startswith(prefix + "/")
        for prefix in _API_PREFIXES
    ):
        return False
    headers = dict(scope.get("headers") or ())
    accept = headers.get(b"accept", b"").decode("latin-1")
    return "text/html" in accept
