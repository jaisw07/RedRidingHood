"""Settings from env. Secrets never logged."""

from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    github_bot_token: SecretStr | None = None
    gemini_api_key: SecretStr | None = None
    groq_api_key: SecretStr | None = None
    openrouter_api_key: SecretStr | None = None
    cerebras_api_key: SecretStr | None = None
    database_url: SecretStr | None = None  # Neon direct (non-pooler) URL
    db_hostaddr: str | None = None  # local only: skip DNS (ISP blocks neon.tech)
    langfuse_public_key: str | None = None
    langfuse_secret_key: SecretStr | None = None
    langfuse_host: str = "https://cloud.langfuse.com"
    cors_origins: list[str] = ["http://localhost:3000"]

    demo_repo: str = "jaisw07/wolfpack"
    bot_login: str | None = None

    main_model: str = "gemini-3-flash-preview"
    main_fallback_model: str = "gemini-3.1-flash-lite"  # separate quota; 3.5-flash 503s/hangs on free tier
    cheap_model: str = "gemini-3.1-flash-lite"

    # Reviewer panel (PLAN.md §3)
    panel_size: int = 3
    panel_timeout_s: float = 40
    panel_retry_delay_s: float = 3

    # Stop rules (PLAN.md §5)
    max_agent_steps: int = 8  # investigator tool rounds
    recursion_limit: int = 40  # LangGraph graph step limit
    job_wall_clock_s: int = 30 * 60  # hard cap per graph run (crash guard); the fix loop stops itself at 20

    # Fix loop (PLAN.md §5, §7)
    sandbox_repos: list[str] = ["jaisw07/wolfpack"]  # upstreams the bot may fork and push fixes for
    max_fix_attempts: int = 3
    fix_wall_clock_s: int = 20 * 60  # whole fix loop, from plan approval, across resumes
    job_token_budget: int = 400_000
    ci_poll_s: float = 10
    ci_timeout_s: float = 15 * 60
    jobs_per_ip_per_hour: int = 20
    # Public /mcp uses the shared bot token: one MCP session is ~3 requests + 1 per tool call.
    mcp_requests_per_ip_per_hour: int = 60

    def db_conninfo(self) -> str:
        url = self.database_url.get_secret_value() if self.database_url else ""
        if url and self.db_hostaddr:
            url += ("&" if "?" in url else "?") + f"hostaddr={self.db_hostaddr}"
        return url


settings = Settings()
