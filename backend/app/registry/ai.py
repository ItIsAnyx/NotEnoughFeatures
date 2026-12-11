from typing import Annotated, Literal

from pydantic import Field, HttpUrl, Json, JsonValue, StringConstraints, field_validator, model_validator

from ..domain import ContractModel, Port
from .core import BlockSpec, block_spec
from .metrics import METRIC_TYPES

NonEmpty = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class ClientConfig(ContractModel):
    base_url: HttpUrl
    timeout: int = Field(default=60, ge=1, le=600, strict=True)
    max_retries: int = Field(default=0, ge=0, le=5, strict=True)

    @field_validator("base_url")
    @classmethod
    def check_url(cls, value: HttpUrl) -> HttpUrl:
        if value.username or value.password or value.query or value.fragment:
            raise ValueError("Use an API base URL without credentials, query parameters, or a fragment.")
        return value


class OllamaConfig(ClientConfig):
    base_url: HttpUrl = Field(default="http://localhost:11434/v1/", validate_default=True)
    model: NonEmpty = "nemotron-3.5:latest"
    timeout: int = Field(default=300, ge=1, le=600, strict=True)
    num_ctx: int = Field(default=2048, ge=512, le=131072, strict=True)


class OpenAIConfig(ClientConfig):
    base_url: HttpUrl = Field(default="https://api.openai.com/v1", validate_default=True)
    api_key_ref: str = Field(default="OPENAI_API_KEY", pattern=r"^[A-Z_][A-Z0-9_]*$")
    organization: str = ""
    project: str = ""
    model: str = ""


class ResponseFormat(ContractModel):
    type: Literal["text", "json_object", "json_schema"]
    json_schema: dict[str, JsonValue] | None = None

    @model_validator(mode="after")
    def check_format(self):
        if (self.type == "json_schema") != (self.json_schema is not None):
            raise ValueError("The json_schema property is required only for json_schema format.")
        return self


class ChatOptions(ContractModel):
    top_p: float | None = Field(default=None, ge=0, le=1, strict=True)
    frequency_penalty: float | None = Field(default=None, ge=-2, le=2, strict=True)
    presence_penalty: float | None = Field(default=None, ge=-2, le=2, strict=True)
    seed: int | None = Field(default=None, strict=True, ge=-(2**53 - 1), le=2**53 - 1)
    stop: str | list[str] | None = None
    n: int | None = Field(default=None, ge=1, le=128, strict=True)
    reasoning_effort: Literal["none", "minimal", "low", "medium", "high", "xhigh", "max"] | None = None
    response_format: ResponseFormat | None = None

    @field_validator("stop")
    @classmethod
    def check_stop(cls, value):
        if isinstance(value, list) and len(value) > 4:
            raise ValueError("Provide up to four stop sequences.")
        return value


class ChatConfig(ContractModel):
    model: str = ""
    system: str = ""
    prompt: NonEmpty = "Оцени результаты классификации и сравни модели по F1 и ROC-AUC."
    temperature: float | None = Field(default=None, ge=0, le=2, strict=True)
    max_completion_tokens: int | None = Field(default=None, ge=1, strict=True)
    options: Json[ChatOptions] = Field(default="{}", validate_default=True)


class LogConfig(ContractModel):
    include_response: bool = Field(default=True, strict=True)


class SystemPromptConfig(ContractModel):
    text: str = Field(min_length=1)

    @field_validator("text")
    @classmethod
    def check_text(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Provide a non-empty system prompt.")
        return value


def ollama() -> BlockSpec:
    return block_spec(
        "nef.ai.ollama", "Ollama", "Declares a connection to an already registered Ollama model.",
        "ai", OllamaConfig, outputs={"client": Port(type="ChatClient")},
    )


def openai() -> BlockSpec:
    return block_spec(
        "nef.ai.openai", "OpenAI", "Declares a client using an environment variable reference for credentials.",
        "ai", OpenAIConfig, outputs={"client": Port(type="ChatClient")},
    )


def chat_completion() -> BlockSpec:
    return block_spec(
        "nef.ai.chat_completion", "Chat Completions",
        "Declares a prompt and optional structured metrics for model evaluation.",
        "ai", ChatConfig,
        inputs={
            "client": Port(type="ChatClient"),
            "metrics": Port(type="MetricResults", acceptedTypes=list(METRIC_TYPES), cardinality="collection", required=False),
            "system_prompts": Port(type="SystemPrompt", cardinality="collection", required=False, ordered=True),
        },
        outputs={"completion": Port(type="ChatCompletion", cardinality="collection")},
    )


def system_prompt() -> BlockSpec:
    return block_spec(
        "nef.ai.system_prompt", "System Prompt", "Supplies Markdown or plain text for the system role.",
        "ai", SystemPromptConfig, outputs={"prompt": Port(type="SystemPrompt")},
    )


def log_response() -> BlockSpec:
    return block_spec(
        "nef.ai.log", "Log AI Response", "Declares which AI completions to record in the local run log.",
        "ai", LogConfig, inputs={"completion": Port(type="ChatCompletion", cardinality="collection")},
    )


class RegistryGroup:
    block_factories = (ollama, openai, chat_completion, system_prompt, log_response)
