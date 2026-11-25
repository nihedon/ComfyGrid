import asyncio
import json
import logging
from collections.abc import Callable
from typing import Literal

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from comfygrid.services import llm_service

router = APIRouter()
logger = logging.getLogger(__name__)
TRANSLATION_TIMEOUT_SECONDS = 120.0


class TranslateRequest(BaseModel):
    text: str
    target_lang: str = "en"
    model: str | None = None
    system: str | None = None
    seed_mode: Literal["fixed", "random"] | None = None
    think: bool | None = None


@router.get("/llm/status")
def get_llm_status():
    try:
        models = llm_service.get_ollama_model_details(raise_on_error=True)
    except llm_service.OllamaModelFetchError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return {
        "available": bool(models),
        "models": [model["name"] for model in models],
        "model_sizes": {model["name"]: model["size"] for model in models},
    }


@router.post("/llm/translate")
async def translate_text(req: TranslateRequest, request: Request):
    return await _translate(req, request)


async def _translate(
    req: TranslateRequest,
    request: Request | None = None,
    on_generation_started: Callable[[], None] | None = None,
):
    async def wait_for_disconnect(connection: Request):
        while not await connection.is_disconnected():
            await asyncio.sleep(0.1)

    translation = asyncio.create_task(llm_service.translate_text(
        req.model, req.text, req.system, req.seed_mode,
        think=req.think, on_generation_started=on_generation_started,
    ))
    disconnected = asyncio.create_task(wait_for_disconnect(request)) if request is not None else None
    tasks = {translation, disconnected} if disconnected is not None else {translation}
    try:
        done, _ = await asyncio.wait(tasks, timeout=TRANSLATION_TIMEOUT_SECONDS, return_when=asyncio.FIRST_COMPLETED)
        if not done:
            logger.warning("Ollama translation timed out.")
            raise HTTPException(status_code=504, detail={"code": "timeout", "message": "Translation timed out."})
        if disconnected is not None and disconnected.done():
            raise HTTPException(status_code=499, detail="Translation cancelled.")
        return {"ok": True, "translated_text": await translation}
    except ValueError as exc:
        logger.warning("Invalid translation request: %s", exc)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except llm_service.TranslationError as exc:
        logger.warning("Ollama translation failed: %s %s", exc, exc.detail["details"])
        raise HTTPException(status_code=exc.status_code, detail=exc.detail) from exc
    except RuntimeError as exc:
        logger.warning("Ollama translation failed: %s", exc)
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


@router.post("/llm/translate/stream")
async def stream_translation(req: TranslateRequest):
    async def events():
        def event(data: dict) -> str:
            return f"data: {json.dumps(data)}\n\n"

        started = asyncio.Event()
        translation = asyncio.create_task(_translate(req, on_generation_started=started.set))
        generation = asyncio.create_task(started.wait())
        pending = {translation, generation}
        try:
            while not translation.done():
                done, _ = await asyncio.wait(pending, timeout=5, return_when=asyncio.FIRST_COMPLETED)
                if generation in done:
                    pending.remove(generation)
                    yield event({"type": "generating"})
                elif not done:
                    yield ": keep-alive\n\n"
            if generation in pending and started.is_set():
                yield event({"type": "generating"})
            try:
                result = await translation
            except HTTPException as exc:
                yield event({"type": "result", "status": exc.status_code, "detail": exc.detail})
            else:
                yield event({"type": "result", "status": 200, **result})
        finally:
            translation.cancel()
            generation.cancel()
            await asyncio.gather(translation, generation, return_exceptions=True)

    return StreamingResponse(events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"})
