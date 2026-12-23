"""Score the 108 test pairs and build the demo gallery from the local RICE1 copy.

Run from the project folder: python scripts/prepare_data.py
Reads data/RICE1.zip when present, otherwise the extracted data/RICE_DATASET/RICE1.
Everything is written to generated/, which stays out of Git.
"""
import csv
import hashlib
import io
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zipfile import ZipFile

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import numpy as np
from PIL import Image

from aeroclear import core

DATA = core.ROOT / "data"
ZIP = DATA / "RICE1.zip"
FOLDER = DATA / "RICE_DATASET" / "RICE1"
VALIDATION_ZIP = DATA / "AeroClear_Validation.zip"
OUT = core.ROOT / "generated"
ZIP_SHA256 = "acc9ef4dd5046abb4a25820c4ef65d312b2bd551f2eab0a448fa3da593152a68"
EXPECTED = {f"{side}/{i}.png" for side in ("cloud", "label") for i in range(500)}
NAMES = ("psnr", "ssim", "mae")
README = {"input": {"psnr": 17.79, "ssim": 0.8153, "mae": 0.11588},
          "output": {"psnr": 23.26, "ssim": 0.8558, "mae": 0.06701}}
RECORD = json.loads((core.ROOT / "aeroclear" / "training.json").read_text(encoding="utf-8"))
DECIMALS = {"psnr": 2, "ssim": 4, "mae": 5}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def split():
    """The notebook's grouped split: seed 42 over the nine 54-tile grids."""
    ids = np.arange(500)
    groups = np.where(ids < 486, ids // 54, 9 + (ids - 486) // 2)
    order = np.random.default_rng(42).permutation(9)
    check(order[:3].tolist() == [3, 0, 7], "Unexpected group assignment.")
    test = np.isin(groups, order[:2])
    validation = groups == order[2]
    return {"train": ids[~test & ~validation].tolist(),
            "validation": ids[validation].tolist(),
            "test": ids[test].tolist()}, groups.tolist()


def open_source(zip_path=ZIP, folder=FOLDER):
    """Return (read, info), where read("cloud/163.png") gives the original PNG bytes."""
    if zip_path.is_file():
        raw = zip_path.read_bytes()
        check(hashlib.sha256(raw).hexdigest() == ZIP_SHA256,
              f"{zip_path.name} differs from the reviewed archive.")
        files = {}
        with ZipFile(io.BytesIO(raw)) as z:
            files = {e.filename: z.read(e) for e in z.infolist() if not e.is_dir()}
        check(set(files) == EXPECTED, "Incomplete or unexpected paths in the archive.")
        return files.__getitem__, {"kind": "zip", "archive_sha256_verified": True}
    check(folder.is_dir(), "RICE1 not found. Put the original RICE1.zip in data/.")
    found = {f"{side}/{p.name}" for side in ("cloud", "label")
             for p in (folder / side).glob("*") if p.name != ".DS_Store"}
    check(found == EXPECTED, "Incomplete or unexpected files in the RICE1 folder.")
    return (lambda name: (folder / name).read_bytes(),
            {"kind": "folder", "archive_sha256_verified": False})


def audit(read):
    """The notebook's per-file checks: format, size, mode, bit depth, unique pixels."""
    def one(name):
        raw = read(name)
        with Image.open(io.BytesIO(raw)) as im:
            check((im.format, im.size, im.mode, raw[24]) == ("PNG", (512, 512), "RGB", 8),
                  f"Unexpected image format: {name}")
            return hashlib.sha256(im.tobytes()).digest()
    with ThreadPoolExecutor(4) as pool:
        digests = set(pool.map(one, sorted(EXPECTED)))
    check(len(digests) == len(EXPECTED), "Repeated images in RICE1.")


def evaluate(model, read, i):
    rgb, _ = core.prepare(read(f"cloud/{i}.png"))
    clean, _ = core.prepare(read(f"label/{i}.png"))
    pred = core.predict(model, rgb)
    return {"input": dict(zip(NAMES, core.scores(rgb, clean))),
            "output": dict(zip(NAMES, core.scores(pred, clean)))}


def means(rows):
    return {side: {n: float(np.mean([r[side][n] for r in rows])) for n in NAMES}
            for side in ("input", "output")}


def compare_readme(mean):
    return [{"side": side, "metric": n, "readme": README[side][n], "computed": mean[side][n],
             "match": round(mean[side][n], DECIMALS[n]) == README[side][n]}
            for side in ("input", "output") for n in NAMES]


def gain(row):
    """MAE improvement, the ranking used in the notebook. Negative means it got worse."""
    return row["input"]["mae"] - row["output"]["mae"]


def pick_gallery(rows):
    """Pairs 163 and 19 plus five fixed ranks from the best to the worst MAE gain.

    Quality is the pair's third of the ranking, so labels follow the scores.
    """
    ranked = sorted(rows, key=gain, reverse=True)
    rank = {r["id"]: k for k, r in enumerate(ranked, 1)}
    others = [r["id"] for r in ranked if r["id"] not in (163, 19)]
    spread = [others[round(q * (len(others) - 1))] for q in (0.0, 0.1, 0.5, 0.9, 1.0)]
    notes = {163: "Demo örneği. ", 19: "Renk kayması. "}
    return [{"id": i, "split": "test", "rank": rank[i],
             "quality": ("iyi", "orta", "kötü")[(rank[i] - 1) * 3 // len(ranked)],
             "label": f"{notes.get(i, '')}Test seti, MAE kazancında {rank[i]}/{len(ranked)}"}
            for i in (163, 19, *spread)]


def read_history(path=VALIDATION_ZIP):
    """Training history from the validation package, or None when it is absent."""
    if not path.is_file():
        return None
    with ZipFile(path) as z:
        record = json.loads(z.read("run.json"))
        check(record["model_sha256"] == core.SHA256,
              "The validation package belongs to a different checkpoint.")
        table = list(csv.DictReader(io.StringIO(z.read("history.csv").decode("utf-8"))))
    epochs = [{k: int(v) + 1 if k == "epoch" else float(v) for k, v in row.items()}
              for row in table]
    check(epochs and all(math.isfinite(v) for row in epochs for v in row.values()),
          "Empty or non-finite training history.")
    best = min(epochs, key=lambda row: row["val_loss"])
    return {"epochs": epochs, "best_epoch": best["epoch"], "best_val_loss": best["val_loss"]}


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False),
                    encoding="utf-8")


def main():
    read, source = open_source()
    print("Source:", source["kind"], "· archive SHA-256 verified:",
          source["archive_sha256_verified"])
    audit(read)
    parts, groups = split()
    model = core.load_model()
    rows = [{"id": i, "group": groups[i], **evaluate(model, read, i)} for i in parts["test"]]
    validation = {i: evaluate(model, read, i) for i in parts["validation"]}
    validation_mean = means(list(validation.values()))
    validation_match = round(validation_mean["output"]["mae"], 5) == RECORD["best_val_mae"]
    mean = means(rows)
    comparison = compare_readme(mean)
    history = read_history()

    gallery = OUT / "gallery"
    gallery.mkdir(parents=True, exist_ok=True)
    for old in gallery.glob("*.png"):
        old.unlink()
    by_id = {r["id"]: r for r in rows}
    picks = pick_gallery(rows)
    picks.insert(2, {"id": 408, "split": "validation", "rank": None, "quality": "kötü",
                     "label": "Doğrulama seti (test değil). SSIM artıyor, MAE kötüleşiyor"})
    samples = []
    for pick in picks:
        i = pick["id"]
        for side in ("cloud", "label"):
            (gallery / f"{side}_{i}.png").write_bytes(read(f"{side}/{i}.png"))
        with Image.open(io.BytesIO(read(f"cloud/{i}.png"))) as im:
            im.resize((128, 128), Image.Resampling.LANCZOS).save(gallery / f"thumb_{i}.png")
        row = by_id.get(i) or validation[i]
        samples.append({**pick, "metrics": {k: row[k] for k in ("input", "output")}})
    write_json(gallery / "samples.json", samples)
    write_json(OUT / "results.json", {
        "source": source, "model_sha256": core.SHA256,
        "split": {name: {"count": len(ids), "groups": len({groups[i] for i in ids})}
                  for name, ids in parts.items()},
        "validation": {"count": len(validation), "mean": validation_mean,
                       "readme_mae": RECORD["best_val_mae"], "match": validation_match},
        "test": {"count": len(rows), "mean": mean, "readme_comparison": comparison,
                 "higher_mae_count": sum(gain(r) < 0 for r in rows), "pairs": rows},
        "history": history})

    for c in comparison:
        print(f"{c['side']:<6} {c['metric']:<4} README {c['readme']:<8} computed "
              f"{c['computed']:.5f}  {'OK' if c['match'] else 'MISMATCH'}")
    print(f"validation mae README {RECORD['best_val_mae']} computed "
          f"{validation_mean['output']['mae']:.5f}  {'OK' if validation_match else 'MISMATCH'}")
    for s in samples:
        print(f"gallery {s['id']:>3} {s['split']:<10} {s['quality']:<5} "
              f"MAE gain {gain(s['metrics']):+.5f}  {s['label']}")
    print("Pairs with higher MAE:", sum(gain(r) < 0 for r in rows), "of", len(rows))
    print("Training history:", "written" if history else "absent, left empty")
    return 0 if validation_match and all(c["match"] for c in comparison) else 1


if __name__ == "__main__":
    sys.exit(main())
