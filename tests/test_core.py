import io

import numpy as np
import pytest
from PIL import Image, ImageOps

import prepare_data
from aeroclear import core


def encode(array, kind="PNG"):
    buffer = io.BytesIO()
    Image.fromarray(array).save(buffer, kind)
    return buffer.getvalue()


def noise(height, width):
    return np.random.default_rng(0).integers(0, 256, (height, width, 3), np.uint8)


def test_512_uses_block_mean():
    a = noise(512, 512)
    rgb, size = core.prepare(encode(a))
    expected = (a[::2, ::2].astype(np.float32) + a[1::2, ::2] + a[::2, 1::2] + a[1::2, 1::2]) / 4
    np.testing.assert_allclose(rgb, expected / 255, atol=1e-6)
    assert size == (512, 512)


@pytest.mark.parametrize("shape", [(300, 700), (640, 480), (256, 256)])
def test_other_sizes_use_centered_lanczos(shape):
    a = noise(*shape)
    rgb, size = core.prepare(encode(a))
    expected = ImageOps.fit(Image.fromarray(a), (256, 256), method=Image.Resampling.LANCZOS)
    np.testing.assert_array_equal(rgb, np.asarray(expected, np.float32) / 255)
    assert size == shape[::-1]


def test_limits_and_formats():
    core.prepare(encode(noise(64, 64), "JPEG"))
    with pytest.raises(OSError):
        core.prepare(encode(noise(64, 64), "BMP"))
    with pytest.raises(ValueError, match="20 million"):
        core.prepare(encode(np.zeros((4001, 5000), np.uint8)))


def test_changed_checkpoint_is_refused(tmp_path, monkeypatch):
    bad = tmp_path / "model.keras"
    bad.write_bytes(core.MODEL.read_bytes()[:-1] + b"x")
    monkeypatch.setattr(core, "MODEL", bad)
    with pytest.raises(ValueError):
        core.load_model.__wrapped__()


def test_look_measures():
    flat = core.look(np.full((256, 256, 3), .5, np.float32))
    assert flat == pytest.approx({"color": 0, "contrast": 0, "edges": 0}, abs=1e-6)
    stripes = np.zeros((256, 256, 3), np.float32)
    stripes[:, ::2] = [1, 0, 0]
    # Every other column is pure red (brightness .299), the rest is black.
    assert core.look(stripes) == pytest.approx({"color": .5, "contrast": .1495, "edges": .299}, abs=1e-4)


def test_pair_163():
    try:
        read, _ = prepare_data.open_source()
    except ValueError as exc:
        pytest.skip(str(exc))
    row = prepare_data.evaluate(core.load_model(), read, 163)
    assert row["output"]["psnr"] == pytest.approx(27.76, abs=0.005)
    assert row["output"]["ssim"] == pytest.approx(0.9082, abs=0.00005)
    assert row["output"]["mae"] == pytest.approx(0.03421, abs=0.000005)


def test_streamlit_backup_runs():
    from streamlit.testing.v1 import AppTest
    page = AppTest.from_file(str(core.ROOT / "app.py"), default_timeout=60).run()
    assert not page.exception and not page.error
    assert page.title[0].value == "AeroClear AI"
