import json
from zipfile import ZipFile

import pytest

import prepare_data as pd
from aeroclear import core


def test_split_matches_notebook():
    parts, _ = pd.split()
    assert parts["test"] == [*range(54), *range(162, 216)]
    assert parts["validation"] == list(range(378, 432))
    assert len(parts["train"]) == 338


def test_wrong_archive_is_refused(tmp_path):
    path = tmp_path / "RICE1.zip"
    with ZipFile(path, "w") as z:
        z.writestr("cloud/0.png", b"")
    with pytest.raises(ValueError, match="differs"):
        pd.open_source(path, tmp_path / "none")


def test_missing_data_is_refused(tmp_path):
    with pytest.raises(ValueError, match="not found"):
        pd.open_source(tmp_path / "none.zip", tmp_path / "none")


def write_package(path, sha):
    with ZipFile(path, "w") as z:
        z.writestr("run.json", json.dumps({"model_sha256": sha}))
        z.writestr("history.csv", "epoch,loss,val_loss\n0,0.2,0.3\n1,0.1,0.2\n2,0.05,0.25\n")


def test_history(tmp_path):
    path = tmp_path / "v.zip"
    assert pd.read_history(path) is None
    write_package(path, core.SHA256)
    history = pd.read_history(path)
    assert history["best_epoch"] == 2 and history["best_val_loss"] == 0.2
    assert history["epochs"][0] == {"epoch": 1, "loss": 0.2, "val_loss": 0.3}
    write_package(path, "other")
    with pytest.raises(ValueError, match="different checkpoint"):
        pd.read_history(path)


def test_generated_results():
    path = pd.OUT / "results.json"
    if not path.is_file():
        pytest.skip("Run scripts/prepare_data.py first.")
    data = json.loads(path.read_text(encoding="utf-8"))
    rows = data["test"]["pairs"]
    assert len(rows) == 108
    assert all(c["match"] for c in pd.compare_readme(pd.means(rows)))
    samples = json.loads((pd.OUT / "gallery" / "samples.json").read_text(encoding="utf-8"))
    assert len({s["id"] for s in samples}) == 8
    assert {s["id"] for s in samples} <= {r["id"] for r in rows}
    best = max(rows, key=lambda r: pd.gain(r) / r["input"]["mae"])["id"]
    assert {s["id"]: s["rank"] for s in samples}[best] == 1
    # README: all three measures rose and got closer to the cloud-free photo in every test pair.
    assert all(v["rose"] == v["closer"] == 108 for v in data["test"]["look"].values())
