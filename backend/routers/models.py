import asyncio
import logging
from pathlib import Path

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from backend.services import hf_catalog

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/models", tags=["models"])


class HubImportRequest(BaseModel):
    repo_id: str = Field(min_length=3, max_length=193)
    revision: str = Field(min_length=1, max_length=128)
    filename: str = Field(min_length=1, max_length=512)


class FolderPresetRequest(BaseModel):
    settings: dict


class LocalUpload:
    """Async file-like adapter for ModelManager's streaming upload method."""

    def __init__(self, path: Path):
        self._file = path.open("rb")

    async def read(self, size=-1):
        return self._file.read(size)

    def close(self):
        self._file.close()

# Activating a model runs torch.load, loads HuBERT and does a warm-up
# inference — seconds to a minute of pure CPU work. Calling that directly from
# an async handler stalls the whole event loop, which freezes the live audio
# WebSocket and every other request until it finishes. These operations run in
# a worker thread instead; ModelManager already serialises them with its own
# lock, so concurrent requests queue there exactly as before.


def _get_manager(request: Request):
    """Retrieve the ModelManager instance from app state."""
    manager = getattr(request.app.state, "model_manager", None)
    if manager is None:
        raise HTTPException(status_code=503, detail="Model manager not initialized")
    return manager


@router.get("/catalog/search")
async def search_hub_models(query: str = "RVC", limit: int = 24) -> list[dict]:
    """Search public Hugging Face repositories that contain supported files."""
    try:
        return await asyncio.to_thread(hf_catalog.search_models, query, limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/catalog/model")
async def get_hub_model(repo_id: str) -> dict:
    """Load a Hub model card and demo media metadata."""
    try:
        return await asyncio.to_thread(hf_catalog.get_model, repo_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.post("/catalog/import")
async def import_hub_model(request: Request, selection: HubImportRequest) -> dict:
    """Download one explicitly selected Hub file into the local model bay."""
    manager = _get_manager(request)
    names = {item.get("name") for item in manager.list_models()}
    try:
        temp_path, target_name = await asyncio.to_thread(
            hf_catalog.download_model_file,
            selection.repo_id,
            selection.revision,
            selection.filename,
            names,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except RuntimeError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    upload = LocalUpload(temp_path)
    try:
        meta = await manager.upload_model(target_name, upload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Failed to register imported Hub model")
        raise HTTPException(status_code=500, detail="Downloaded file could not be added to the model bay") from exc
    finally:
        upload.close()
        temp_path.unlink(missing_ok=True)

    return {"model": meta, "repo_id": selection.repo_id}


@router.get("/")
async def list_models(request: Request) -> list[dict]:
    """List all available models with metadata."""
    manager = _get_manager(request)
    return await asyncio.to_thread(manager.list_models)


@router.post("/upload")
async def upload_model(request: Request, file: UploadFile) -> dict:
    """Upload a new model file (.onnx or .pth)."""
    manager = _get_manager(request)

    if not file.filename:
        raise HTTPException(status_code=400, detail="No filename provided")

    try:
        meta = await manager.upload_model(file.filename, file)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    except Exception as exc:
        logger.error("Upload failed: %s", exc)
        raise HTTPException(status_code=500, detail="Upload failed")

    return meta


@router.post("/folder")
async def upload_model_folder(
    request: Request,
    folder_name: str = Form(min_length=1, max_length=80),
    files: list[UploadFile] = File(min_length=1),
) -> dict:
    """Install a named model folder containing a checkpoint and optional index."""
    manager = _get_manager(request)
    if not any(Path(file.filename or "").suffix.lower() in {".onnx", ".pth", ".pt"} for file in files):
        raise HTTPException(status_code=400, detail="Choose a folder with a .pth, .pt, or .onnx model file.")
    installed = []
    try:
        for file in files:
            if not file.filename:
                continue
            installed.append(await manager.upload_model(file.filename, file, folder_name=folder_name))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        logger.error("Folder upload failed: %s", exc)
        raise HTTPException(status_code=500, detail="Model folder upload failed") from exc
    installed_folder = next((item.get("folder_name") for item in installed if item.get("folder_name")), folder_name)
    return {"folder_name": installed_folder, "files": installed}


@router.put("/folders/{folder_name}/preset")
async def save_folder_preset(request: Request, folder_name: str, payload: FolderPresetRequest) -> dict:
    manager = _get_manager(request)
    try:
        await asyncio.to_thread(manager.save_folder_preset, folder_name, payload.settings)
    except (ValueError, FileNotFoundError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    return {"status": "saved", "folder_name": folder_name}


@router.get("/folders/{folder_name}/preset")
async def get_folder_preset(request: Request, folder_name: str) -> dict:
    manager = _get_manager(request)
    try:
        preset = await asyncio.to_thread(manager.get_folder_preset, folder_name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {"settings": preset}


@router.delete("/{name}")
async def delete_model(request: Request, name: str) -> dict:
    """Delete a model by name."""
    manager = _get_manager(request)

    try:
        await asyncio.to_thread(manager.delete_model, name)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=f"Model not found: {name}")
    except Exception as exc:
        logger.error("Delete failed: %s", exc)
        raise HTTPException(status_code=500, detail="Delete failed")

    return {"status": "deleted", "name": name}


@router.post("/{name}/activate")
async def activate_model(request: Request, name: str) -> dict:
    """Activate a model for voice conversion."""
    manager = _get_manager(request)

    try:
        result = await asyncio.to_thread(manager.activate_model, name)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail=f"Model not found: {name}")
    except RuntimeError as exc:
        raise HTTPException(status_code=500, detail=str(exc))

    return result


@router.post("/deactivate")
async def deactivate_model(request: Request) -> dict:
    """Deactivate the currently active model."""
    manager = _get_manager(request)
    await asyncio.to_thread(manager.deactivate_model)
    return {"status": "deactivated"}


@router.get("/active")
async def get_active_model(request: Request) -> dict:
    """Get info about the currently active model."""
    manager = _get_manager(request)
    active = await asyncio.to_thread(manager.get_active_model)
    if active is None:
        return {"active": False}
    return active
