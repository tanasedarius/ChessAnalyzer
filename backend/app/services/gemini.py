"""Google Gemini client for on-demand move explanations.

The key stays server-side. The model EXPLAINS using engine data we supply in the
prompt; it is told not to do its own calculation. We keep the prompt short to
stay inside the free tier's token budget.
"""
from __future__ import annotations

import httpx

MODEL = "gemini-2.0-flash"
ENDPOINT = (
    "https://generativelanguage.googleapis.com/v1beta/models/"
    f"{MODEL}:generateContent"
)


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


async def explain(api_key: str, prompt: str) -> str:
    if not api_key:
        raise GeminiError("No Gemini API key configured.", status=400)

    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {"temperature": 0.4, "maxOutputTokens": 120},
    }
    async with httpx.AsyncClient(timeout=httpx.Timeout(30.0)) as client:
        try:
            resp = await client.post(
                ENDPOINT,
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
    if resp.status_code == 400:
        raise GeminiError("Gemini rejected the request (check the API key).", status=400)
    if resp.status_code >= 400:
        raise GeminiError(f"Gemini error ({resp.status_code}).", status=502)

    data = resp.json()
    try:
        parts = data["candidates"][0]["content"]["parts"]
        text = "".join(p.get("text", "") for p in parts).strip()
    except (KeyError, IndexError):
        raise GeminiError("Gemini returned an unexpected response.")
    if not text:
        raise GeminiError("Gemini returned an empty explanation.")
    return text
