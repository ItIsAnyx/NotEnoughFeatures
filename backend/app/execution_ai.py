import asyncio
import json

import httpx
from openai import APIConnectionError, APIStatusError, APITimeoutError, AsyncOpenAI

from .config import settings
from .execution_diagnostics import ExecutionError
from .registry.ai import ChatConfig, OllamaConfig, OpenAIConfig


def verify_client(config: OllamaConfig | OpenAIConfig):
    base = str(config.base_url).rstrip("/")
    if isinstance(config, OllamaConfig):
        configured = settings.NEF_OLLAMA_URL.rstrip("/")
        if base not in {configured, "http://localhost:11434/v1", "http://127.0.0.1:11434/v1",
                        "http://host.docker.internal:11434/v1"}:
            raise ExecutionError("Для другого сервера Ollama укажите NEF_OLLAMA_URL в окружении бэкенда.")
        return configured, "ollama"
    if base != settings.NEF_OPENAI_URL.rstrip("/"):
        raise ExecutionError("Адрес OpenAI должен совпадать с NEF_OPENAI_URL в окружении бэкенда.")
    if config.api_key_ref != "OPENAI_API_KEY" or not settings.OPENAI_API_KEY:
        raise ExecutionError("Укажите OPENAI_API_KEY в корневом .env и пересоздайте контейнер бэкенда.")
    return base, settings.OPENAI_API_KEY.get_secret_value()


async def check_ollama(base: str):
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False, timeout=5) as client:
        try:
            response = await client.get(base.removesuffix("/v1") + "/api/version")
            response.raise_for_status()
            return response.json()["version"]
        except (httpx.HTTPError, ValueError, KeyError) as error:
            raise ExecutionError(f"Ollama недоступна по адресу {base}. Проверьте, что сервер запущен.") from error


async def local_completion(model, base, provider: OllamaConfig, messages, options):
    count = options.pop("n", 1)
    format_spec = options.pop("response_format", None)
    effort = options.pop("reasoning_effort", None)
    limit = options.pop("max_completion_tokens", None)
    options["num_ctx"] = provider.num_ctx
    if limit is not None:
        options["num_predict"] = limit
    if isinstance(options.get("stop"), str):
        options["stop"] = [options["stop"]]
    payload = {"model": model, "messages": messages, "stream": False, "options": options}
    if effort:
        payload["think"] = {"none": False, "minimal": "low", "xhigh": "high", "max": "high"}.get(effort, effort)
    if format_spec and format_spec["type"] == "json_object":
        payload["format"] = "json"
    elif format_spec and format_spec["type"] == "json_schema":
        schema = format_spec["json_schema"].get("schema")
        if not isinstance(schema, dict):
            raise ExecutionError("Для Ollama укажите JSON Schema в response_format.json_schema.schema.")
        payload["format"] = schema

    replies = []
    async with httpx.AsyncClient(follow_redirects=False, trust_env=False,
                                 timeout=httpx.Timeout(provider.timeout, connect=5)) as client:
        for _ in range(count):
            for attempt in range(provider.max_retries + 1):
                try:
                    response = await client.post(base.removesuffix("/v1") + "/api/chat", json=payload)
                except httpx.TimeoutException as error:
                    if attempt == provider.max_retries:
                        raise ExecutionError(f"Ollama не успела ответить за {provider.timeout} с.") from error
                except httpx.RequestError as error:
                    if attempt == provider.max_retries:
                        raise ExecutionError(f"Не удалось подключиться к Ollama по адресу {base}.") from error
                else:
                    if response.is_success:
                        result = response.json()
                        replies.append(result.get("message", {}).get("content") or "")
                        break
                    if response.status_code not in {429, 502, 503, 504} or attempt == provider.max_retries:
                        try:
                            reason = str(response.json().get("error") or "")[:600]
                        except ValueError:
                            reason = ""
                        raise ExecutionError(f"Ollama HTTP {response.status_code} · {reason or model}")
                await asyncio.sleep(min(2 ** attempt, 8))
    return replies


async def complete(config: ChatConfig, provider: OllamaConfig | OpenAIConfig, prompts: list[str], measurements: list[dict]):
    base, key = verify_client(provider)
    model = config.model.strip() or provider.model.strip()
    if not model:
        raise ExecutionError("Укажите имя модели в запросе или блоке подключения.")
    messages = []
    system = "\n\n".join(prompts) if prompts else config.system
    if system.strip():
        messages.append({"role": "system", "content": system})
    text = config.prompt
    if measurements:
        text += "\n\nМетрики эксперимента:\n" + json.dumps(measurements, ensure_ascii=False)
    messages.append({"role": "user", "content": text})
    options = config.options.model_dump(exclude_none=True)
    if config.temperature is not None:
        options["temperature"] = config.temperature
    if config.max_completion_tokens is not None:
        options["max_completion_tokens"] = config.max_completion_tokens

    if isinstance(provider, OllamaConfig):
        replies = await local_completion(model, base, provider, messages, options)
    else:
        replies = await openai_completion(model, base, key, provider, messages, options)
    replies = [reply for reply in replies if reply.strip()]
    if not replies:
        raise ExecutionError(f"Модель «{model}» вернула пустой текст. Проверьте лимит токенов и настройки reasoning.")
    return model, replies


async def openai_completion(model, base, key, provider: OpenAIConfig, messages, options):
    try:
        async with AsyncOpenAI(
            base_url=base, api_key=key,
            organization=provider.organization or None,
            project=provider.project or None,
            timeout=float(provider.timeout), max_retries=provider.max_retries,
            http_client=httpx.AsyncClient(follow_redirects=False, trust_env=False),
        ) as client:
            response = await client.chat.completions.create(model=model, messages=messages, **options)
    except APITimeoutError as error:
        raise ExecutionError(f"Модель «{model}» не успела ответить за {provider.timeout} с.") from error
    except APIConnectionError as error:
        raise ExecutionError(f"Не удалось подключиться к {base}. Проверьте адрес и запущенный сервер модели.") from error
    except APIStatusError as error:
        message = f"API модели «{model}» вернул HTTP {error.status_code}."
        if error.status_code == 404:
            message += " Проверьте имя и тег модели. Для Ollama используйте имя из ollama list."
        raise ExecutionError(message) from error
    return [choice.message.content for choice in response.choices if choice.message.content]
