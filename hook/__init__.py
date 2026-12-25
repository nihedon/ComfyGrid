from server import PromptServer

# ComfyUI can discover the same extension in multiple custom node roots.
if not getattr(PromptServer.instance, "_comfygrid_loaded", False):
    from .hook import hook_comfygrid

    hook_comfygrid()
    PromptServer.instance._comfygrid_loaded = True

WEB_DIRECTORY = "./js"
NODE_CLASS_MAPPINGS = {}
NODE_DISPLAY_NAME_MAPPINGS = {}
__all__ = ["NODE_CLASS_MAPPINGS", "NODE_DISPLAY_NAME_MAPPINGS", "WEB_DIRECTORY"]
