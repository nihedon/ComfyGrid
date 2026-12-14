from fastapi import APIRouter
from fastapi.responses import JSONResponse

from comfygrid.services import settings_service
from comfygrid.domain import state
from comfygrid.services.llama_server import llama_server

router = APIRouter()


@router.get("/opts")
async def get_options():
    return JSONResponse(settings_service.get_options_payload())


@router.post("/opts")
async def save_options(settings: dict):
    previous = llama_server.settings()
    settings_service.save_options(settings)
    if llama_server.process and (state.opts.data.get("ComfyGrid.translation.engine") != "llama.cpp" or previous != llama_server.settings()):
        await llama_server.stop()
