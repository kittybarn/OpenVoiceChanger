"""Small, anonymous Hugging Face Hub client for the model bay."""

import json
import logging
import re
import tempfile
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

logger = logging.getLogger(__name__)

HUB = "https://huggingface.co"
SUPPORTED_MODEL_SUFFIXES = {".onnx", ".pth", ".pt", ".index"}
MAX_MODEL_BYTES = 4 * 1024 * 1024 * 1024
MAX_CARD_BYTES = 1024 * 1024
MAX_API_BYTES = 8 * 1024 * 1024
MEDIA_SUFFIXES = {".wav", ".mp3", ".ogg", ".flac", ".m4a", ".mp4", ".webm", ".mov"}
REPO_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}/[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$")


def _trusted_hub_url(url: str) -> bool:
    parsed = urlsplit(url)
    host = (parsed.hostname or "").lower()
    return parsed.scheme == "https" and (
        host == "huggingface.co"
        or host.endswith(".huggingface.co")
        or host == "hf.co"
        or host.endswith(".hf.co")
    )


class _HubRedirects(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _trusted_hub_url(newurl):
            raise URLError("Hugging Face redirected to an untrusted host")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = build_opener(_HubRedirects())


def _get(url: str, limit: int, timeout: float = 15) -> bytes:
    if not _trusted_hub_url(url):
        raise ValueError("Only Hugging Face Hub URLs are allowed")
    request = Request(url, headers={"User-Agent": "OpenVoiceChanger/2.1 model-catalog"})
    with _opener.open(request, timeout=timeout) as response:
        content_length = response.headers.get("Content-Length")
        if content_length and int(content_length) > limit:
            raise ValueError("The Hugging Face response is too large")
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError("The Hugging Face response is too large")
    return data


def _hub_json(url: str):
    try:
        return json.loads(_get(url, MAX_API_BYTES).decode("utf-8"))
    except HTTPError as exc:
        if exc.code == 404:
            raise LookupError("Hugging Face model not found") from exc
        if exc.code == 429:
            raise RuntimeError("Hugging Face rate limit reached. Try again shortly.") from exc
        raise RuntimeError(f"Hugging Face returned HTTP {exc.code}") from exc
    except (URLError, TimeoutError) as exc:
        raise RuntimeError("Could not reach Hugging Face. Check the internet connection.") from exc
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise RuntimeError("Hugging Face returned an invalid model listing") from exc


def _repo_id(value: str) -> str:
    if not isinstance(value, str) or not REPO_ID_RE.fullmatch(value):
        raise ValueError("Use a Hugging Face model ID in owner/model format")
    return value


def _files(model: dict) -> list[dict]:
    result = []
    for sibling in model.get("siblings") or []:
        path = sibling.get("rfilename") or sibling.get("path")
        if not isinstance(path, str) or Path(path).suffix.lower() not in SUPPORTED_MODEL_SUFFIXES:
            continue
        # Only simple, relative files are exposed for import. Nested filenames
        # remain supported but cannot escape a repository via path tricks.
        if path.startswith("/") or ".." in Path(path).parts or "\\" in path:
            continue
        lfs = sibling.get("lfs") or {}
        result.append({"name": path, "size": sibling.get("size") or lfs.get("size")})
    return result


def _media(model: dict) -> list[dict]:
    result = []
    revision = model.get("sha") or "main"
    for sibling in model.get("siblings") or []:
        path = sibling.get("rfilename") or sibling.get("path")
        if not isinstance(path, str) or Path(path).suffix.lower() not in MEDIA_SUFFIXES:
            continue
        if path.startswith("/") or ".." in Path(path).parts or "\\" in path:
            continue
        kind = "video" if Path(path).suffix.lower() in {".mp4", ".webm", ".mov"} else "audio"
        media_url = f"{HUB}/{quote(model['id'], safe='/')}/resolve/{quote(revision, safe='')}/{quote(path, safe='/')}"
        result.append({"name": path, "kind": kind, "url": media_url})
        if len(result) >= 8:
            break
    return result


def _summary(model: dict) -> dict:
    card = model.get("cardData") or model.get("card_data") or {}
    return {
        "id": model.get("id"),
        "author": model.get("author"),
        "downloads": model.get("downloads", 0),
        "likes": model.get("likes", 0),
        "pipeline_tag": model.get("pipeline_tag"),
        "license": card.get("license"),
        "tags": (model.get("tags") or [])[:12],
        "sha": model.get("sha") or "main",
        "files": _files(model),
        "url": f"{HUB}/{quote(model.get('id') or '', safe='/')}"
    }


def search_models(query: str, limit: int = 24) -> list[dict]:
    limit = max(1, min(limit, 40))
    params = urlencode({"search": query[:120], "limit": max(1, min(limit, 40)), "sort": "downloads", "direction": -1, "full": "true"})
    response = _hub_json(f"{HUB}/api/models?{params}")
    if not isinstance(response, list):
        raise RuntimeError("Hugging Face returned an invalid model listing")
    models = [_summary(item) for item in response if item.get("id") and _files(item)]
    return models[:limit]


def get_model(repo_id: str) -> dict:
    repo_id = _repo_id(repo_id)
    encoded = quote(repo_id, safe="/")
    response = _hub_json(f"{HUB}/api/models/{encoded}?blobs=true")
    summary = _summary(response)
    summary["description"] = (response.get("cardData") or {}).get("description") or ""
    readme_url = f"{HUB}/{encoded}/resolve/{quote(summary['sha'], safe='')}/README.md"
    try:
        summary["readme"] = _get(readme_url, MAX_CARD_BYTES).decode("utf-8", errors="replace")
    except HTTPError as exc:
        if exc.code != 404:
            raise RuntimeError(f"Could not load model card (HTTP {exc.code})") from exc
        summary["readme"] = "No README.md model card was found in this repository."
    except (URLError, TimeoutError) as exc:
        raise RuntimeError("Could not load the model card from Hugging Face") from exc
    summary["media"] = _media(response)
    return summary


def download_model_file(repo_id: str, revision: str, filename: str, existing_names: set[str]) -> tuple[Path, str]:
    repo_id = _repo_id(repo_id)
    if not isinstance(filename, str) or not filename or "\\" in filename or filename.startswith("/") or ".." in Path(filename).parts:
        raise ValueError("Invalid model file path")
    if Path(filename).suffix.lower() not in SUPPORTED_MODEL_SUFFIXES:
        raise ValueError("Only .onnx, .pth, .pt, and .index files can be imported")
    if not isinstance(revision, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,128}", revision):
        raise ValueError("Invalid model revision")

    url = f"{HUB}/{quote(repo_id, safe='/')}/resolve/{quote(revision, safe='')}/{quote(filename, safe='/')}"
    request = Request(url, headers={"User-Agent": "OpenVoiceChanger/2.1 model-catalog"})
    prefix = re.sub(r"[^A-Za-z0-9_.-]+", "_", repo_id.replace("/", "--"))[:100].strip("._-")
    basename = Path(filename).name
    target_name = f"{prefix}--{basename}"
    if target_name in existing_names:
        raise ValueError(f"{target_name} is already in the local model bay")

    temp_path = None
    keep_temp = False
    total = 0
    try:
        with _opener.open(request, timeout=30) as response, tempfile.NamedTemporaryFile(prefix="ovc-hf-", suffix=Path(filename).suffix, delete=False) as temp:
            temp_path = Path(temp.name)
            content_length = response.headers.get("Content-Length")
            if content_length and int(content_length) > MAX_MODEL_BYTES:
                raise ValueError("Model file exceeds the 4 GB import limit")
            while True:
                chunk = response.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > MAX_MODEL_BYTES:
                    raise ValueError("Model file exceeds the 4 GB import limit")
                temp.write(chunk)
        if total == 0:
            raise ValueError("The selected model file is empty")

        keep_temp = True
        return temp_path, target_name
    except HTTPError as exc:
        if exc.code == 404:
            raise LookupError("This model file no longer exists at that revision") from exc
        if exc.code == 429:
            raise RuntimeError("Hugging Face rate limit reached. Try again shortly.") from exc
        raise RuntimeError(f"Hugging Face download failed (HTTP {exc.code})") from exc
    except (URLError, TimeoutError) as exc:
        raise RuntimeError("Could not download the model from Hugging Face") from exc
    finally:
        if temp_path and not keep_temp:
            temp_path.unlink(missing_ok=True)
