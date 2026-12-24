import base64
import io

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from aeroclear import api, core


@pytest.fixture(scope="module")
def client():
    with TestClient(api.app, base_url="http://127.0.0.1") as c:
        yield c


@pytest.fixture
def prepared():
    if not api.gallery():
        pytest.skip("Run scripts/prepare_data.py first.")


def picture(size=(512, 512), seed=0):
    rgb = np.random.default_rng(seed).integers(0, 256, (size[1], size[0], 3), np.uint8)
    buffer = io.BytesIO()
    Image.fromarray(rgb).save(buffer, "PNG")
    return buffer.getvalue()


def decode(uri):
    return np.asarray(Image.open(io.BytesIO(base64.b64decode(uri.split(",", 1)[1]))))


def test_samples(client, prepared):
    items = client.get("/api/samples").json()["samples"]
    assert len(items) == 8 and all(s["split"] == "test" for s in items)
    assert all(decode(s["thumbnail"]).shape == (384, 384, 3) for s in items)
    # Each example keeps its own scores.
    assert all(s["metrics"]["output"]["mae"] < .65 * s["metrics"]["input"]["mae"] for s in items)


def test_unprepared_data_is_reported(client, tmp_path, monkeypatch):
    monkeypatch.setattr(api, "GENERATED", tmp_path)
    assert client.get("/api/samples").json() == {"samples": [], "message": api.NOT_PREPARED}
    assert client.get("/api/results").json()["test"] is None


def test_enhance_sample(client, prepared):
    r = client.post("/api/enhance", data={"sample_id": 175}).json()
    out = r["metrics"]["output"]
    assert out["psnr"] == pytest.approx(31.11, abs=0.005)
    assert out["ssim"] == pytest.approx(0.9292, abs=0.00005)
    assert out["mae"] == pytest.approx(0.02293, abs=0.000005)
    assert r["warning"] is None and r["inference_ms"] > 0
    x, y, ref = (decode(r[k]).astype(float) for k in ("input", "output", "reference"))
    assert x.shape == y.shape == (256, 256, 3)
    for key, other in (("change_map", x), ("error_map", ref)):
        shown = decode(r[key]) / 255 * r["map_scale_max"]
        np.testing.assert_allclose(shown, np.abs(y - other).mean(-1) / 255, atol=0.006)


def test_every_photo_gets_the_same_measures(client, prepared):
    sample = client.post("/api/enhance", data={"sample_id": 175}).json()
    upload = client.post("/api/enhance", files={"image": (api.GENERATED / "gallery" / "cloud_175.png").read_bytes()}).json()
    assert upload["metrics"] is None and upload["look"] == sample["look"]
    assert all(sample["look"]["output"][n] > sample["look"]["input"][n] for n in ("color", "contrast", "edges"))


def test_sample_reference_can_be_hidden(client, prepared):
    r = client.post("/api/enhance", data={"sample_id": 175, "use_reference": "false"}).json()
    assert r["metrics"] is r["error_map"] is r["reference"] is r["warning"] is None


def test_upload_with_and_without_reference(client):
    r = client.post("/api/enhance", files={"image": picture((700, 300))}).json()
    assert r["metrics"] is None and r["center_cropped"] and r["original_size"] == [700, 300]
    r = client.post("/api/enhance", files={"image": picture(), "reference": picture(seed=1)}).json()
    assert r["metrics"]["output"]["mae"] > 0 and r["error_map"]


@pytest.mark.parametrize("reference, text", [
    (picture((256, 256)), "farklı"), (picture(), "aynı"), (b"broken", "okunamadı")])
def test_bad_reference_gives_warning_without_scores(client, reference, text):
    r = client.post("/api/enhance", files={"image": picture(), "reference": reference})
    assert r.status_code == 200
    r = r.json()
    assert text in r["warning"] and r["metrics"] is None and r["error_map"] is None
    assert r["output"]


def test_refused_requests(client):
    def status(path="/api/enhance", **kw):
        return client.post(path, **kw).status_code
    assert status() == 422
    assert status(data={"sample_id": 175}, files={"image": picture()}) == 422
    assert status(data={"sample_id": 100}) == 404
    assert status(files={"image": b"broken"}) == 400
    assert status(files={"image": picture()[:5000]}) == 400
    assert status(files={"image": b"0" * (core.MAX_BYTES + 1)}) == 413
    assert status(files={"image": b"0" * (api.MAX_BODY + 1)}) == 413
    assert status("/api/activations", data={"layer": "yok"}, files={"image": picture()}) == 404
    assert client.get("/api/model", headers={"host": "example.com"}).status_code == 400


def test_model_and_every_activation(client):
    info = client.get("/api/model").json()
    assert info["parameters"] == info["trainable_parameters"] == 487331
    assert sum(item["parameters"] for item in info["layers"]) == 487331
    for item in info["layers"]:
        r = client.post("/api/activations", data={"layer": item["name"]},
                        files={"image": picture()}).json()
        assert r["shape"] == item["output_shape"]
        assert len(r["maps"]) == min(8, item["output_shape"][-1])
        strengths = [m["strength"] for m in r["maps"]]
        assert strengths == sorted(strengths, reverse=True)
        assert decode(r["maps"][0]["image"]).shape == tuple(r["shape"][:2])


def test_model_settings_come_from_the_checkpoint(client):
    info = client.get("/api/model").json()
    assert info["training"]["loss"] == "mae" and info["training"]["optimizer"] == "Adam"
    assert info["training"]["checkpoint_learning_rate"] == pytest.approx(0.0005)
    history = info["training"]["history"]
    best = min(history, key=lambda row: row["val_loss"])
    assert len(history) == info["training"]["epochs_run"] == 18
    assert (best["epoch"], best["val_loss"]) == (info["training"]["best_epoch"], info["training"]["best_val_mae"])
    assert info["limits"] == {"max_bytes": core.MAX_BYTES, "max_pixels": core.MAX_PIXELS}


def test_page_is_served_and_works_offline(client):
    page = client.get("/")
    assert page.status_code == 200 and 'lang="tr"' in page.text
    script = client.get("/app.js")
    assert script.headers["content-type"].startswith("text/javascript")
    assert client.get("/fonts/SourceSans3VF.woff2").status_code == 200
    for path in (core.ROOT / "static").glob("*.*"):
        source = path.read_text(encoding="utf-8").replace("http://www.w3.org/2000/svg", "")
        assert "http://" not in source and "https://" not in source and "//cdn" not in source, path


def test_results(client, prepared):
    r = client.get("/api/results").json()
    assert r["test"]["count"] == 108 and "history" in r
    assert [r["split"][k]["count"] for k in ("train", "validation", "test")] == [338, 54, 108]
    assert r["validation"]["match"]
