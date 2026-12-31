"""Google Gemini client for on-demand move explanations.

The key stays server-side. The model EXPLAINS using engine data we supply in the
prompt; it is told not to do its own calculation. We keep the prompt short to
stay inside the free tier's token budget.
"""
from __future__ import annotations

import asyncio
import logging
import socket

import httpx

logger = logging.getLogger(__name__)

# Default model. Chosen from live testing against current free-tier keys:
#   * gemini-3-flash-preview   -> works reliably (this default)
#   * gemini-flash-latest      -> rolling alias; intermittently 503 "high
#                                 demand" and has hit 429 quota, so not a safe
#                                 default even though it usually works
#   * gemini-2.5-flash-lite    -> 404, retired for new keys
# Override with the GEMINI_MODEL env var or the Settings screen.
DEFAULT_MODEL = "gemini-3-flash-preview"

# Offered in the Settings model picker. General-purpose text models only.
KNOWN_MODELS = [
    "gemini-3-flash-preview",
    "gemini-flash-latest",
    "gemini-3.5-flash",
]

_API_ROOT = "https://generativelanguage.googleapis.com/v1beta/models"

# The current Flash models are "thinking" models: they spend output budget on
# hidden reasoning before emitting text, and return EMPTY text when the cap is
# too low (a 5-token answer was observed consuming 231 reasoning tokens). So we
# give a generous output cap AND switch thinking off for these short answers.
# Some models reject `thinkingConfig` outright with 400 INVALID_ARGUMENT, which
# `explain` recovers from by retrying once without it.
MAX_OUTPUT_TOKENS = 800
THINKING_BUDGET = 0

# Transient-failure retry policy: 3 attempts total, ~1s then ~2s backoff.
MAX_ATTEMPTS = 3
BACKOFF_BASE_S = 1.0


def endpoint_for(model: str) -> str:
    """Full generateContent URL for a model name."""
    return f"{_API_ROOT}/{model}:generateContent"


class GeminiError(Exception):
    def __init__(self, message: str, status: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


def _redact(text: str, secret: str) -> str:
    """Strip the API key out of anything we are about to log or return.

    httpx error messages and URLs can embed the query string, which carries the
    key, so every diagnostic string goes through this first.
    """
    if secret and secret in text:
        return text.replace(secret, "***redacted***")
    return text


class _IPv4OnlyTransport(httpx.AsyncHTTPTransport):
    """Transport that reaches the Gemini host over IPv4 only.

    This machine resolves generativelanguage.googleapis.com to AAAA records
    first. Connecting over IPv6 is unreliable here, and the previous attempt at
    a fix (`local_address="0.0.0.0"`) did NOT help: binding the source socket to
    the IPv4 any-address does not stop httpx from *resolving* the host to an
    IPv6 address and trying it, so every IPv6 candidate had to fail before the
    connection fell back to IPv4 — measured at ~8.8s versus ~3.3s here.

    So we resolve the name ourselves with AF_INET and dial that address
    directly. The original hostname is kept for SNI and the Host header, so TLS
    certificate verification still validates against the real hostname (an IP
    would not match the certificate).
    """

    async def handle_async_request(
        self, request: httpx.Request
    ) -> httpx.Response:
        host = request.url.host
        port = request.url.port or 443
        loop = asyncio.get_running_loop()
        infos = await loop.getaddrinfo(
            host, port, family=socket.AF_INET, type=socket.SOCK_STREAM
        )
        if infos:
            ipv4 = infos[0][4][0]
            # Preserve SNI + Host so certificate verification stays on the name.
            request.extensions = dict(request.extensions)
            request.extensions["sni_hostname"] = host
            request.url = request.url.copy_with(host=ipv4)
            request.headers["Host"] = host
        return await super().handle_async_request(request)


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


def _build_payload(prompt: str, *, thinking: bool) -> dict:
    """Request body. `thinking=False` omits the config some models reject."""
    generation_config: dict = {
        "temperature": 0.4,
        "maxOutputTokens": MAX_OUTPUT_TOKENS,
    }
    if thinking:
        generation_config["thinkingConfig"] = {"thinkingBudget": THINKING_BUDGET}
    return {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": generation_config,
    }


def _error_fields(resp: httpx.Response) -> tuple[str, str, str]:
    """Pull (status, message, reason) out of a Google API error body."""
    try:
        error = (resp.json() or {}).get("error") or {}
    except ValueError:
        return "", resp.text[:300], ""
    status = str(error.get("status", ""))
    message = str(error.get("message", ""))
    reason = ""
    for detail in error.get("details") or []:
        if isinstance(detail, dict) and detail.get("reason"):
            reason = str(detail["reason"])
            break
    return status, message, reason


def _looks_like_bad_key(resp: httpx.Response) -> bool:
    """True when a 400 is really "your API key is wrong".

    Google reports an invalid key as 400 INVALID_ARGUMENT with
    reason=API_KEY_INVALID rather than as a 401, so it has to be recognised
    here or it gets reported as a vague model/request problem.
    """
    _status, message, reason = _error_fields(resp)
    if reason.upper() == "API_KEY_INVALID":
        return True
    return "api key not valid" in message.lower()


def _looks_like_thinking_rejection(resp: httpx.Response) -> bool:
    """True when a 400 is plausibly a `thinkingConfig` rejection.

    Google gives nothing specific to match on here: a model that refuses the
    field answers with a bare `INVALID_ARGUMENT` / "Request contains an invalid
    argument." and no field name (verified against gemini-3.5-flash-lite, which
    then succeeds the moment the field is dropped).

    So the test is "generic invalid-argument, AND not the bad-key case" —
    an invalid key is also reported as INVALID_ARGUMENT, and retrying that would
    waste a request and then mis-report a key problem as a model problem. The
    key check therefore has to come first, and does, both here and in
    `_raise_for_status`.
    """
    if _looks_like_bad_key(resp):
        return False
    status, message, _reason = _error_fields(resp)
    haystack = f"{status} {message}".lower().replace("_", " ")
    return "invalid argument" in haystack


def _raise_for_status(
    resp: httpx.Response, model_name: str, api_key: str
) -> None:
    """Map a non-2xx response onto a user-facing GeminiError."""
    if resp.status_code < 400:
        return

    body = _redact(resp.text[:300].replace("\n", " "), api_key)
    logger.error(
        "Gemini HTTP %s for model %s: %s", resp.status_code, model_name, body
    )

    if resp.status_code == 429:
        raise GeminiError(
            "Gemini rate limit reached. Try again in a minute.", status=429
        )
    # An invalid key arrives as either 401/403 or 400 + API_KEY_INVALID.
    if resp.status_code in (401, 403) or (
        resp.status_code == 400 and _looks_like_bad_key(resp)
    ):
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
    if resp.status_code == 503:
        raise GeminiError(
            f"Gemini model '{model_name}' is overloaded right now (503). Try "
            "again shortly, or pick another model in Settings.",
            status=503,
        )
    if resp.status_code == 400:
        raise GeminiError(
            f"Gemini rejected the request for model '{model_name}' (400).",
            status=400,
        )
    raise GeminiError(f"Gemini error ({resp.status_code}).", status=502)


def _extract_text(data: dict) -> str:
    """Pull the answer text out of a successful response."""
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
        if candidate.get("finishReason", "") == "MAX_TOKENS":
            raise GeminiError(
                "The model used its whole output budget on reasoning and "
                "returned no text; try again."
            )
        raise GeminiError("The model returned no text; try again.")
    return text


async def explain(api_key: str, prompt: str, model: str | None = None) -> str:
    """Ask Gemini to explain a move.

    Resilience, in order:
      * transport errors (connect/read/write) and HTTP 503 "overloaded" are
        retried up to MAX_ATTEMPTS with exponential backoff;
      * a 400 INVALID_ARGUMENT triggers exactly one retry with `thinkingConfig`
        stripped, since some models reject that field outright;
      * 429, 401/403, 404 and other 400s surface immediately — retrying a quota
        or auth failure only wastes time.
    """
    if not api_key:
        raise GeminiError("No Gemini API key configured.", status=400)

    model_name = (model or DEFAULT_MODEL).strip() or DEFAULT_MODEL
    thinking = True
    thinking_fallback_used = False
    attempt = 0

    # Resolve to IPv4 explicitly (see _IPv4OnlyTransport for why).
    async with httpx.AsyncClient(
        timeout=httpx.Timeout(30.0), transport=_IPv4OnlyTransport()
    ) as client:
        while True:
            attempt += 1
            try:
                resp = await client.post(
                    endpoint_for(model_name),
                    params={"key": api_key},
                    json=_build_payload(prompt, thinking=thinking),
                    headers={"Content-Type": "application/json"},
                )
            except httpx.TransportError as exc:
                # Connect/read/write/pool problem: worth another go.
                detail = _redact(f"{type(exc).__name__}: {exc}", api_key)
                if attempt < MAX_ATTEMPTS:
                    logger.warning(
                        "Gemini transport error (attempt %s/%s), retrying: %s",
                        attempt, MAX_ATTEMPTS, detail,
                    )
                    await asyncio.sleep(BACKOFF_BASE_S * 2 ** (attempt - 1))
                    continue
                logger.error("Gemini request failed after %s attempts: %s",
                             attempt, detail)
                raise GeminiError(
                    f"Could not reach Gemini ({detail})", status=503
                ) from exc
            except httpx.RequestError as exc:
                # Non-transport request problem (bad URL, etc.) — not retryable.
                detail = _redact(f"{type(exc).__name__}: {exc}", api_key)
                logger.error("Gemini request error: %s", detail)
                raise GeminiError(
                    f"Could not reach Gemini ({detail})", status=503
                ) from exc
            except Exception as exc:  # unexpected: still must not leak the key
                detail = _redact(f"{type(exc).__name__}: {exc}", api_key)
                logger.exception("Gemini request raised unexpectedly: %s", detail)
                raise GeminiError(
                    f"Unexpected Gemini failure ({detail})", status=502
                ) from exc

            # Some models reject thinkingConfig; retry once without it.
            if (
                resp.status_code == 400
                and thinking
                and not thinking_fallback_used
                and _looks_like_thinking_rejection(resp)
            ):
                thinking_fallback_used = True
                thinking = False
                attempt -= 1  # a config fix is not a transient attempt
                logger.warning(
                    "Model %s rejected thinkingConfig (400 INVALID_ARGUMENT); "
                    "retrying once without it.",
                    model_name,
                )
                continue

            # Overloaded: back off and retry.
            if resp.status_code == 503 and attempt < MAX_ATTEMPTS:
                logger.warning(
                    "Gemini 503 for model %s (attempt %s/%s), retrying.",
                    model_name, attempt, MAX_ATTEMPTS,
                )
                await asyncio.sleep(BACKOFF_BASE_S * 2 ** (attempt - 1))
                continue

            break

    _raise_for_status(resp, model_name, api_key)

    try:
        data = resp.json()
    except ValueError as exc:
        logger.error("Gemini returned a non-JSON body: %s", type(exc).__name__)
        raise GeminiError("Gemini returned a malformed response.") from exc

    return _extract_text(data)
