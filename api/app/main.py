from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings

app = FastAPI(title="RedRidingHood API")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health() -> dict:
    return {
        "ok": True,
        "github": settings.github_bot_token is not None,
        "gemini": settings.gemini_api_key is not None,
        "db": settings.database_url is not None,
        "langfuse": settings.langfuse_public_key is not None,
    }
