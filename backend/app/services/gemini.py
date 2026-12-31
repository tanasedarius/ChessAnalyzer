"""Google Gemini client for on-demand move explanations.

The key stays server-side. The model EXPLAINS using engine data we supply in the
prompt; it is told not to do its own calculation. We keep the prompt short to
stay inside the free tier's token budget.
"""
from __future__ import annotations

import httpx

# Default model. `gemini-2.0-flash` 404s on current free-tier keys, so we target
# the rolling `-latest` alias instead. Override with the GEMINI_MODEL env var or
# the Settings screen.
DEFAULT_MODEL = "gemini-flash-latest"

_API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models"

# The current Flash models are "thinking" models: they spend output budget on
# hidden reasoning before emitting text, and return EMPTY text when the cap is
# too low (a 5-token answer was observed consuming 231 reasoning tokens). So we
# give a generous output cap AND switch thinking off for these short answers.
MAX_OUTPUT_TOKENS = 800
THINKING_BUDGET = 0


def endpoint_for(model: str) -> str:
    """Full generateContent URL for a model name."""
    return f"{_API_ROOT}/{model}:generateContent"


class GeminiError(Exception):
    def __init__(self, message: str, status: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


def build_prompt(
    *,
    san: str,
    fen: str,
    color: str,
    eval_before_cp: int,
    eval_after_cp: int,
    cpl: int,
    classification: str,
    best_move_san: str,
    pv_san: list[str],
    prev_san: str | None,
) -> str:
    """Compose a compact prompt from engine-derived facts."""
    pv_line = " ".join(pv_san[:6]) if pv_san else best_move_san
    prev = f"Previous move: {prev_san}. " if prev_san else ""
    return (
        "You are a concise chess coach. Using ONLY the engine facts below, "
        "explain in 1-2 short plain-English sentences why the move is "
        f"{classification.lower()} and what the better idea was. Do not calculate "
        "new lines or invent moves; rely on the engine data.\n\n"
        f"{prev}"
        f"Side to move: {color}. Position (FEN): {fen}\n"
        f"Move played: {san}\n"
        f"Eval before: {eval_before_cp/100:.2f}, after: {eval_after_cp/100:.2f} "
        "(pawns, White's perspective).\n"
        f"Centipawn loss: {cpl}.\n"
        f"Engine best move: {best_move_san}. Best line: {pv_line}.\n"
    )


async def explain(api_key: str, prompt: str, model: str | None = None) -> str:
    if not api_key:
        raise GeminiError("No Gemini API key configured.", status=400)

    model_name = (model or DEFAULT_MODEL).strip() or DEFAULT_MODEL
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.4,
            "maxOutputTokens": MAX_OUTPUT_TOKENS,
            # Disable hidden reasoning: these explanations are short and the
            # thinking budget would otherwise eat the whole output allowance.
            "thinkingConfig": {"thinkingBudget": THINKING_BUDGET},
        },
    }

    # Requests to this host stall over IPv6 (the body uploads, then nothing comes
    # back); IPv4 answers in a few seconds. Binding the transport to 0.0.0.0
    # forces an AF_INET socket.
    transport = httpx.AsyncHTTPTransport(local_address="0.0.0.0")
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(30.0), transport=transport
    ) as client:
        try:
            resp = await client.post(
                endpoint_for(model_name),
                params={"key": api_key},
                json=payload,
                headers={"Content-Type": "application/json"},
            )
        except httpx.RequestError as exc:
            raise GeminiError(f"Could not reach Gemini: {exc}", status=503) from exc

    if resp.status_code == 429:
        raise GeminiError(
            "Gemini rate limit reached. Try again in a minute.", status=429
        )
    if resp.status_code in (401, 403):
        raise GeminiError(
            "Gemini rejected the API key (invalid, expired, or lacking access). "
            "Create a fresh key at https://aistudio.google.com/apikey and paste "
            "it in Settings.",
            status=401,
        )
    if resp.status_code == 404:
        raise GeminiError(
            f"Gemini model '{model_name}' is not available for this API key. "
            "Change the model in Settings.",
            status=404,
        )
    if resp.status_code == 400:
        raise GeminiError("Gemini rejected the request (check the API key).", status=400)
    if resp.status_code >= 400:
        raise GeminiError(f"Gemini error ({resp.status_code}).", status=502)

    data = resp.json()
    candidates = data.get("candidates") or []
    if not candidates:
        # Usually a safety block; surface the reason when the API gives one.
        reason = (data.get("promptFeedback") or {}).get("blockReason", "")
        raise GeminiError(
            f"Gemini returned no candidates{f' ({reason})' if reason else ''}."
        )

    candidate = candidates[0]
    parts = (candidate.get("content") or {}).get("parts") or []
    text = "".join(p.get("text", "") for p in parts).strip()

    if not text:
        # A thinking model that burns its whole budget reports MAX_TOKENS and
        # sends back no parts at all; make that actionable instead of blank.
        finish = candidate.get("finishReason", "")
        if finish == "MAX_TOKENS":
            raise GeminiError(
                "The model used its whole output budget on reasoning and "
                "returned no text; try again."
            )
        raise GeminiError("The model returned no text; try again.")
    return text
