"""Model loading, preprocessing and metrics. The only copy of this logic."""
import hashlib
import json
import os
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")
os.environ["CUDA_VISIBLE_DEVICES"] = "-1"

import numpy as np
from PIL import Image, ImageOps

SIZE = 256
MAX_BYTES = 12 * 1024 * 1024
MAX_PIXELS = 20_000_000
ROOT = Path(__file__).resolve().parent.parent
MODEL = ROOT / "models" / "aeroclear_model.keras"
SHA256 = "9e0defda4327add26534475666cc8914a737f1eced8fb393ffa8e13a48aa2b31"


@lru_cache(maxsize=1)
def load_model():
    """Verify the checkpoint, load it and warm it up. Runs once per process."""
    if not MODEL.is_file() or hashlib.sha256(MODEL.read_bytes()).hexdigest() != SHA256:
        raise ValueError("Restore the original models/aeroclear_model.keras file.")
    import tensorflow as tf
    model = tf.keras.models.load_model(MODEL, compile=False, safe_mode=True)
    model(tf.zeros([1, SIZE, SIZE, 3]), training=False)
    return model


def compile_config():
    """Loss and optimizer settings stored in the checkpoint."""
    with ZipFile(MODEL) as z:
        config = json.loads(z.read("config.json"))["compile_config"]
    return {"loss": config["loss"], "optimizer": config["optimizer"]["class_name"],
            "checkpoint_learning_rate": config["optimizer"]["config"]["learning_rate"]}


def prepare(data):
    """Decode PNG/JPEG bytes into a 256 x 256 RGB array in [0, 1] and the original size."""
    with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as im:
        if im.width * im.height > MAX_PIXELS:
            raise ValueError("Choose an image with at most 20 million pixels.")
        image = ImageOps.exif_transpose(im).convert("RGB")
    original = image.size
    if original == (512, 512):
        rgb = np.asarray(image, np.float32).reshape(SIZE, 2, SIZE, 2, 3).mean((1, 3))
    else:
        resized = ImageOps.fit(image, (SIZE, SIZE), method=Image.Resampling.LANCZOS)
        rgb = np.asarray(resized, dtype=np.float32)
    return rgb / 255.0, original


def predict(model, rgb):
    """Enhance one prepared image."""
    pred = model(rgb[None], training=False).numpy()[0]
    if pred.shape != rgb.shape or not np.isfinite(pred).all():
        raise RuntimeError("Could not compute a valid RGB image.")
    return pred


def scores(rgb, target):
    """PSNR (dB), SSIM and MAE for images in [0, 1]."""
    import tensorflow as tf
    return (float(tf.image.psnr(rgb, target, 1.0)),
            float(tf.image.ssim(rgb, target, 1.0)),
            float(np.abs(rgb - target).mean()))


def look(rgb):
    """Color, contrast and edge strength of an image in [0, 1]. Needs no reference.

    color: mean HSV saturation. contrast: mean standard deviation of brightness inside
    16 x 16 px blocks. edges: mean brightness step between neighboring pixels.
    """
    high = rgb.max(-1)
    gray = rgb @ np.array([.299, .587, .114], np.float32)
    n = SIZE // 16
    step = np.hypot(np.diff(gray, axis=0)[:, :-1], np.diff(gray, axis=1)[:-1])
    return {"color": float(((high - rgb.min(-1)) / np.maximum(high, 1e-3)).mean()),
            "contrast": float(gray.reshape(n, 16, n, 16).std((1, 3)).mean()),
            "edges": float(step.mean())}
