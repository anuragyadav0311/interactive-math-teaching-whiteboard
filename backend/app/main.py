from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth.router import router as auth_router
from app.core.config import settings
from app.core.http_hardening import SecurityHeadersMiddleware
from app.core.logging import configure_logging
from app.database.session import init_db
from app.equations.router import router as equations_router
from app.rooms.router import router as rooms_router
from app.websocket.router import router as websocket_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    configure_logging()
    init_db()
    yield


# Interactive docs are a development convenience and an information leak in
# production, so they are gated by configuration rather than always on.
_docs_enabled = settings.docs_enabled

app = FastAPI(
    title="Interactive Mathematics Teaching Whiteboard API",
    version="0.1.0",
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)

# Added first so CORS ends up outermost and still answers preflight requests.
app.add_middleware(SecurityHeadersMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=list(settings.cors_origins),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(rooms_router)
app.include_router(equations_router)
app.include_router(websocket_router)


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}
