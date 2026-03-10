"""
LLM Client — LangChain ChatOpenAI wrapper for DashScope / Qwen / OpenAI-compatible.

Reads TOKEN, URL, MODEL from environment variables (loaded from .env by main.py).
"""

import os
from functools import lru_cache

from langchain_openai import ChatOpenAI


@lru_cache(maxsize=1)
def get_llm() -> ChatOpenAI:
    """Return a singleton ChatOpenAI instance configured from .env."""
    token = os.getenv("TOKEN", "")
    base_url = os.getenv("URL", "")
    model = os.getenv("MODEL", "qwen-plus")

    if not token or not base_url:
        raise RuntimeError("LLM not configured. Set TOKEN and URL in .env")

    return ChatOpenAI(
        api_key=token,
        base_url=base_url,
        model=model,
        temperature=0.3,
        max_tokens=4096,
        request_timeout=60,
    )


def is_llm_available() -> bool:
    """Check if LLM credentials are configured."""
    token = os.getenv("TOKEN", "")
    url = os.getenv("URL", "")
    return bool(token and url)
