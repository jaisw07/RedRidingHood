"""Settings from env. Secrets never logged."""

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    github_bot_token: SecretStr | None = None
    gemini_api_key: SecretStr | None = None
    database_url: SecretStr | None = None  # Neon direct (non-pooler) URL
    langfuse_public_key: str | None = None
    langfuse_secret_key: SecretStr | None = None
    langfuse_host: str = "https://cloud.langfuse.com"
    cors_origins: list[str] = ["http://localhost:3000"]


settings = Settings()
