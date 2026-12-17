"""Serve the built frontend bundle from the API process when it exists.

The managed preview starts the FastAPI app directly, and single-origin
deployments do the same, so the process that answers the API also serves the
built single-page app. API routes are registered before this mount and win;
unknown page navigations fall back to the build's 404 page (the app shell) so
the client router can resolve dynamic room and invitation links.
"""

from pathlib import Path

from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException

FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"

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
