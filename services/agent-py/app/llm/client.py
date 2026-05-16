import os
from typing import Literal

from anthropic import Anthropic

Tier = Literal["haiku", "sonnet", "opus"]

MODEL_IDS: dict[Tier, str] = {
    "haiku": "claude-haiku-4-5-20251001",
    "sonnet": "claude-sonnet-4-6",
    "opus": "claude-opus-4-7",
}

# Per-agent default tier; overridable via env (e.g., AGENT_FUNDAMENTAL_TIER=sonnet)
AGENT_TIER_DEFAULTS: dict[str, Tier] = {
    "fundamental": "haiku",
    "technical": "haiku",
    "news": "haiku",
    "industry": "haiku",
    "bull": "sonnet",
    "bear": "sonnet",
    "risk": "sonnet",
    "pm": "opus",
}


def tier_for_agent(agent: str) -> Tier:
    """Resolve the LLM tier for ``agent``.

    Env override ``AGENT_<NAME>_TIER`` (e.g. ``AGENT_FUNDAMENTAL_TIER=sonnet``)
    wins when set to a valid tier. Unknown values fall back to the default
    rather than KeyError-ing deep inside ``MODEL_IDS`` at call time.
    """
    env_key = f"AGENT_{agent.upper()}_TIER"
    override = os.getenv(env_key)
    if override is not None and override in MODEL_IDS:
        return override  # type: ignore[return-value]
    return AGENT_TIER_DEFAULTS[agent]


# Cost table (CNY per 1M tokens, approximate as of model release)
_PRICING = {
    "claude-haiku-4-5-20251001": (3, 15),     # input, output
    "claude-sonnet-4-6":         (15, 75),
    "claude-opus-4-7":           (105, 525),
}


def _cost_cny(model: str, in_tok: int, out_tok: int) -> float:
    pi, po = _PRICING[model]
    # Convert USD -> CNY at 7.2 (rough)
    return (in_tok * pi + out_tok * po) / 1_000_000 * 7.2


class LLMClient:
    def __init__(self, api_key: str | None = None):
        key = api_key or os.getenv("ANTHROPIC_API_KEY")
        if not key:
            raise RuntimeError(
                "ANTHROPIC_API_KEY is unset. Set it in .env or pass api_key=..."
            )
        self.client = Anthropic(api_key=key)

    def call(
        self,
        *,
        agent: str,
        system: str,
        user: str,
        max_tokens: int = 1024,
        temperature: float = 0.3,
    ) -> tuple[str, dict]:
        """Returns (text, usage_dict). usage_dict has input_tokens, output_tokens, cost_cny."""
        model = MODEL_IDS[tier_for_agent(agent)]
        resp = self.client.messages.create(
            model=model,
            max_tokens=max_tokens,
            temperature=temperature,
            system=system,
            messages=[{"role": "user", "content": user}],
        )
        text = resp.content[0].text
        usage = {
            "input_tokens": resp.usage.input_tokens,
            "output_tokens": resp.usage.output_tokens,
            "cost_cny": _cost_cny(model, resp.usage.input_tokens, resp.usage.output_tokens),
            "model": model,
        }
        return text, usage
