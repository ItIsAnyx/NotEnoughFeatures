from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    APP_NAME: str = "NotEnoughFeatures"
    APP_VERSION: str = "0.1.0"

    NEF_DATABASE_URL: SecretStr | None = None
    POSTGRES_HOST: str | None = None
    POSTGRES_PORT: int = Field(default=5432, ge=1, le=65535)
    POSTGRES_USER: str = "nef"
    POSTGRES_PASSWORD: SecretStr | None = None
    POSTGRES_DB: str = "nef"

    NEF_RUNTIME_DIR: Path = Path(".nef-runtime")
    NEF_MAX_DATASET_VARIANTS: int = Field(default=1024, ge=1)
    NEF_OLLAMA_URL: str = "http://localhost:11434/v1/"
    NEF_OPENAI_URL: str = "https://api.openai.com/v1"
    OPENAI_API_KEY: SecretStr | None = None

    NEF_SUPABASE_URL: str | None = None
    NEF_SUPABASE_PUBLISHABLE_KEY: SecretStr | None = None
    NEF_SUPABASE_CA_FILE: Path | None = None
    NEF_CLOUD_SSL_ROOT_CERT: Path | None = None
    NEF_CLOUD_HOST: str | None = None
    NEF_CLOUD_PORT: int = Field(default=5432, ge=1, le=65535)
    NEF_CLOUD_DB: str = "postgres"
    NEF_CLOUD_USER: str = "nef_app"
    NEF_CLOUD_PASSWORD: SecretStr | None = None
    NEF_CLOUD_ADMIN_USER: str = "postgres"
    NEF_CLOUD_ADMIN_PASSWORD: SecretStr | None = None
    NEF_CLOUD_RUNTIME_ROLE: str = "nef_app"
    NEF_CLOUD_DATABASE_URL: SecretStr | None = None
    NEF_CLOUD_DATABASE_URL_FILE: Path | None = None
    NEF_CLOUD_ADMIN_DATABASE_URL: SecretStr | None = None
    NEF_CLOUD_ADMIN_DATABASE_URL_FILE: Path | None = None

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8-sig",
        case_sensitive=True,
        env_ignore_empty=True,
        extra="ignore",
        hide_input_in_errors=True,
    )


settings = Settings()
