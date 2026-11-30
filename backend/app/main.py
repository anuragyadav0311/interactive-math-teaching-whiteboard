from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.auth.router import router as auth_router
from app.calculus.router import router as calculus_router
from app.core.config import settings
from app.core.rate_limit import SecurityAndRateLimitMiddleware
from app.database.session import init_db
from app.equations.router import router as equations_router
from app.graphs.router import router as graphs_router
from app.lessons.router import router as lessons_router
from app.rooms.router import router as rooms_router
from app.websocket.router import router as websocket_router


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="Interactive Mathematics Teaching Whiteboard API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(SecurityAndRateLimitMiddleware)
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
app.include_router(graphs_router)
app.include_router(calculus_router)
app.include_router(lessons_router)
app.include_router(websocket_router)


@app.get("/health")
def health_check() -> dict[str, str]:
    return {"status": "ok"}
