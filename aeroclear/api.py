"""Local JSON API. Images are returned as base64 PNG data URIs."""
import base64
import io
import json
import mimetypes
import struct
import threading
import time
from contextlib import asynccontextmanager
from functools import lru_cache
from typing import Annotated

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import core

# Windows can map .js to text/plain in the registry, which blocks JavaScript modules.
for kind, suffix in (("text/javascript", ".js"), ("text/css", ".css"), ("font/woff2", ".woff2")):
    mimetypes.add_type(kind, suffix)

GENERATED = core.ROOT / "generated"
MAX_BODY = 2 * core.MAX_BYTES + 64 * 1024  # image + reference + form fields
TOP_MAPS = 8
NOT_PREPARED = "Veriler hazır değil. Önce scripts/prepare_data.py dosyasını çalıştırın."
UNREADABLE = "Okunabilir, en fazla 20 milyon piksellik bir PNG ya da JPEG seçin."
TOO_LARGE = "Dosya 12 MB sınırını aşıyor."
IMAGE_ERRORS = (OSError, ValueError, SyntaxError, struct.error, Image.DecompressionBombError)
model_lock = threading.Lock()  # one inference at a time, so timings stay meaningful


@asynccontextmanager
async def lifespan(_):
    core.load_model()
    yield


# The interactive docs load assets from a CDN, so they are off in this offline app.
app = FastAPI(title="AeroClear AI", lifespan=lifespan, docs_url=None, redoc_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])


@app.middleware("http")
async def limit_body(request: Request, call_next):
    """Refuse oversized uploads before the form parser reads them."""
    if request.method == "POST":
        length = request.headers.get("content-length", "")
        if not length.isdigit():
            return JSONResponse({"detail": "Content-Length başlığı gerekli."}, 411)
        if int(length) > MAX_BODY:
            return JSONResponse({"detail": TOO_LARGE}, 413)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-cache"  # never show a stale page after an update
    return response


def data_uri(raw):
    return "data:image/png;base64," + base64.b64encode(raw).decode("ascii")


def png(values):
    """Encode an array in [0, 1], RGB or single channel."""
    pixels = np.rint(np.clip(values, 0, 1) * 255).astype(np.uint8)
    buffer = io.BytesIO()
    Image.fromarray(pixels).save(buffer, "PNG")
    return data_uri(buffer.getvalue())


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8")) if path.is_file() else None


def gallery():
    return read_json(GENERATED / "gallery" / "samples.json") or []


def read_upload(upload):
    raw = upload.file.read(core.MAX_BYTES + 1)
    if len(raw) > core.MAX_BYTES:
        raise HTTPException(413, TOO_LARGE)
    return raw


def read_input(sample_id, image):
    """Return the prepared input and its original size from a sample ID or an upload."""
    if (sample_id is None) == (image is None):
        raise HTTPException(422, "Bir örnek ID'si ya da bir görüntü gönderin, ikisini birden değil.")
    if image is not None:
        raw = read_upload(image)
    else:
        if sample_id not in {s["id"] for s in gallery()}:
            raise HTTPException(404, "Bu ID galeride yok.")
        raw = (GENERATED / "gallery" / f"cloud_{sample_id}.png").read_bytes()
    try:
        return core.prepare(raw)
    except IMAGE_ERRORS:
        raise HTTPException(400, UNREADABLE) from None


def read_reference(raw, rgb, size):
    """Return (reference, None) when it can be scored, otherwise (None, warning)."""
    try:
        clean, clean_size = core.prepare(raw)
    except IMAGE_ERRORS:
        return None, "Referans okunamadı. " + UNREADABLE + " Skorlar gösterilmiyor."
    if clean_size != size:
        return None, (f"Referansın boyutu ({clean_size[0]}×{clean_size[1]}) girişin boyutundan "
                      f"({size[0]}×{size[1]}) farklı. Skorlar gösterilmiyor.")
    if np.array_equal(rgb, clean):
        return None, ("Referans giriş görüntüsüyle aynı. Aynı sahnenin bulutsuz görüntüsünü "
                      "seçin. Skorlar gösterilmiyor.")
    return clean, None


def named(values):
    # Infinite PSNR (identical images) is not valid JSON, so it becomes null.
    return {n: v if np.isfinite(v) else None for n, v in zip(("psnr", "ssim", "mae"), values)}


@app.get("/api/samples")
def samples():
    items = [{**s, "thumbnail": data_uri(
        (GENERATED / "gallery" / f"thumb_{s['id']}.png").read_bytes())} for s in gallery()]
    return {"samples": items, "message": None if items else NOT_PREPARED}


@app.post("/api/enhance")
def enhance(sample_id: Annotated[int | None, Form()] = None,
            image: Annotated[UploadFile | None, File()] = None,
            reference: Annotated[UploadFile | None, File()] = None,
            use_reference: Annotated[bool, Form()] = True):
    """A sample brings its own reference unless one is uploaded or use_reference is false."""
    rgb, size = read_input(sample_id, image)
    raw = None
    if use_reference and reference is not None:
        raw = read_upload(reference)
    elif use_reference and sample_id is not None:
        raw = (GENERATED / "gallery" / f"label_{sample_id}.png").read_bytes()
    clean, warning = read_reference(raw, rgb, size) if raw is not None else (None, None)

    model = core.load_model()
    with model_lock:
        start = time.perf_counter()
        pred = core.predict(model, rgb)
        elapsed = (time.perf_counter() - start) * 1000

    # Both maps share one scale so their brightness can be compared: 255 = map_scale_max.
    maps = {"change_map": np.abs(pred - rgb).mean(-1)}
    if clean is not None:
        maps["error_map"] = np.abs(pred - clean).mean(-1)
    top = max(float(m.max()) for m in maps.values())
    images = {k: png(m / top if top else m) for k, m in maps.items()}
    return {
        "input": png(rgb), "output": png(pred),
        "reference": png(clean) if clean is not None else None,
        "change_map": images["change_map"], "error_map": images.get("error_map"),
        "map_scale_max": top, "inference_ms": elapsed,
        "original_size": list(size), "center_cropped": size[0] != size[1],
        "look": {"input": core.look(rgb), "output": core.look(pred)},
        "metrics": None if clean is None else {
            "input": named(core.scores(rgb, clean)), "output": named(core.scores(pred, clean))},
        "warning": warning}


def visible_layers():
    return [layer for layer in core.load_model().layers
            if type(layer).__name__ != "InputLayer"]


@lru_cache(maxsize=None)
def layer_model(name):
    import tensorflow as tf
    model = core.load_model()
    return tf.keras.Model(model.inputs[0], model.get_layer(name).output)


@app.post("/api/activations")
def activations(layer: Annotated[str, Form()],
                sample_id: Annotated[int | None, Form()] = None,
                image: Annotated[UploadFile | None, File()] = None):
    """The layer's strongest maps by mean absolute activation, each scaled to its own range."""
    if layer not in {item.name for item in visible_layers()}:
        raise HTTPException(404, "Modelde bu adda bir katman yok.")
    rgb, _ = read_input(sample_id, image)
    with model_lock:
        values = layer_model(layer)(rgb[None], training=False).numpy()[0]
    strength = np.abs(values).mean((0, 1))
    maps = []
    for channel in np.argsort(-strength, kind="stable")[:TOP_MAPS]:
        one = values[..., channel]
        low, high = float(one.min()), float(one.max())
        maps.append({"channel": int(channel), "strength": float(strength[channel]),
                     "min": low, "max": high,
                     "image": png((one - low) / (high - low) if high > low else one * 0)})
    return {"layer": layer, "shape": list(values.shape), "maps": maps}


@app.get("/api/model")
def model_info():
    model = core.load_model()
    return {"name": model.name, "sha256": core.SHA256,
            "input_shape": list(model.input_shape[1:]),
            "output_shape": list(model.output_shape[1:]),
            "parameters": model.count_params(),
            "training": {**core.compile_config(),
                         **read_json(core.ROOT / "aeroclear" / "training.json")},
            "limits": {"max_bytes": core.MAX_BYTES, "max_pixels": core.MAX_PIXELS},
            "trainable_parameters": int(sum(np.prod(w.shape) for w in model.trainable_weights)),
            "layers": [{"name": layer.name, "type": type(layer).__name__,
                        "output_shape": list(layer.output.shape[1:]),
                        "parameters": layer.count_params()} for layer in visible_layers()]}


@app.get("/api/results")
def results():
    data = read_json(GENERATED / "results.json")
    if data is None:
        return {"source": None, "test": None, "history": None, "message": NOT_PREPARED}
    return {**data, "message": None}


app.mount("/", StaticFiles(directory=core.ROOT / "static", html=True), name="static")
