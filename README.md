# AeroClear AI

Deep Learning-Based Aerial Image Enhancement

A lightweight residual U-Net restores a 256 × 256 RGB view from a cloudy RICE1 image. Open a photo in the local app, drag the line to compare before and after, see what changed in the chart, and save the result. Everything runs offline on a CPU. Uploaded images stay on the computer.

## Setup

Use 64-bit Python 3.12. Extract the project, open PowerShell in the folder containing server.py and run these commands once with internet access. On macOS or Linux, use `python3.12` instead of `py -3.12` and `.venv/bin/python` instead of `.\.venv\Scripts\python.exe`.

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip check
```

Keep the project and environment in the same location. No GPU, API key or network connection is required after setup.

## Prepare the data

Get [RICE1 from the authors](https://github.com/BUPTLdy/RICE_DATASET). The dataset is excluded from this repository. Put it in one of these places inside the project folder:

- data/RICE1.zip, the original archive with cloud/ and label/ at its root
- data/RICE_DATASET/RICE1/, the extracted copy with the cloud/ and label/ folders

The script uses the ZIP when both exist. Then run this once:

```powershell
.\.venv\Scripts\python.exe scripts/prepare_data.py
```

It scores the 108 test pairs and 54 validation pairs, compares the means with the values below, and writes the results and the eight example photos to generated/. It also puts five cloudy photos in demo/ for trying the upload. Every README line it prints should end with OK. Only the ZIP can be checked against the reviewed archive checksum. For a folder, the script checks file names, format and duplicate images.

Git ignores data/, generated/ and demo/, so prepare the data on every computer you present from. Without this step the app still opens your own photos, but it has no examples.

## Run

Double-click **Run_Demo.bat**. It starts the server and opens http://127.0.0.1:8000 when the model is ready. The first start after installation can take a minute, later ones take a few seconds. Keep the terminal open and press Ctrl+C to stop. The same from a terminal:

```powershell
.\.venv\Scripts\python.exe server.py --open
```

Rehearse with Wi-Fi disabled before class.

- Click an example, or open your own photo with "Fotoğraf yükle" or by dropping it on the window. PNG and JPEG work, up to 12 MB and 20 million pixels.
- Drag the line, or move it with the left and right arrow keys.
- The chart beside the photo shows how much of it is dark or light, before and after. Move over the chart to color that tone in the photo.
- Three figures show how much color saturation, local contrast and edge strength changed against the cloudy photo. They need no reference, so examples and your own photos get the same ones. They describe the change and are not accuracy scores. All three rose and got closer to the cloud-free photo in all 108 test pairs.
- "Kaydet" saves the cleaned photo as a 256 × 256 PNG.
- Press F for full screen, N or P to change the photo and Esc to leave.

The eight examples are test tiles picked among the strongest results of each terrain. MAE falls by 38 to 41% in the four mountain tiles and by 64 to 71% in the four desert tiles. The mean over all 108 test pairs is 42%. The "Sonuçlar" tab shows the mean scores and every test pair. Click PSNR, SSIM or MAE there to switch the chart. Click the name "AeroClear" to return to the main screen. The "Model" tab shows the training curve and an interactive U-Net with the feature maps of the open photo.

For 512 × 512 inputs, the app averages 2 × 2 blocks as in training. For other sizes it resizes the central square to 256 × 256. The output may shift colors or soften detail. It cannot verify missing terrain.

### Streamlit backup

The earlier Streamlit demo still works and uses the same model code. It needs no prepared data. Upload cloud/163.png as the input and label/163.png as the reference. It should report about 27.76 dB PSNR, 0.9082 SSIM and 0.03421 MAE.

```powershell
.\.venv\Scripts\python.exe -m streamlit run app.py --server.address 127.0.0.1 --browser.gatherUsageStats false
```

Open the local URL printed in the terminal, usually http://127.0.0.1:8501.

## Code

The app is plain HTML, CSS and JavaScript in static/, without a build step. Its text is in static/strings.js. The FastAPI backend, the data script and app.py share the model code in aeroclear/core.py.

| Endpoint | Purpose |
|---|---|
| GET /api/samples | Example photos with thumbnails and labels |
| POST /api/enhance | Form fields: sample_id or image, optional reference and use_reference |
| POST /api/activations | Form fields: layer, and sample_id or image |
| GET /api/model | Layers, shapes, parameter counts and training history |
| GET /api/results | Test scores |

Run the tests after preparing the data:

```powershell
.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.\.venv\Scripts\python.exe -m pytest
```

## Training and evaluation

RICE1 contains paired Google Earth views with the cloud layer on and off. The original ZIP must contain cloud/0.png through cloud/499.png and the corresponding label files at the root.

Open notebooks/AeroClear_Training.ipynb in Google Colab and select a GPU runtime. Upload the original RICE1.zip in the Files panel. Use train mode and run all cells. Save the automatically downloaded AeroClear_Validation.zip before closing the session.

For evaluation of a fixed checkpoint, place both the original data and its AeroClear_Validation.zip in the Colab Files panel, change MODE to "test" and run all cells. This uses the saved model without retraining. A fresh run can vary across hardware. The demo verifies the supplied checkpoint by SHA-256. To use your own reviewed checkpoint, replace the model and update SHA256 in aeroclear/core.py to its verified digest.

The project split keeps inferred neighboring tiles together. With seed 42, we used 338 pairs for training, 54 for validation and 108 for testing. Groups 0 and 3 form the test set. Group 7 forms the validation set. The model has 487,331 trainable parameters. Training stopped after 18 epochs. Epoch 12 had the lowest validation MAE (0.05005).

| Test mean over 108 RGB pairs | PSNR (dB) | SSIM | MAE |
|---|---:|---:|---:|
| Input | 17.79 | 0.8153 | 0.11588 |
| Enhanced | 23.26 | 0.8558 | 0.06701 |

Both comparisons use the same clean reference at 256 × 256. Test images come from only two inferred scene groups. These scores do not establish performance on drone imagery or real fog.

## References

- [Lin et al. (2019), A Remote Sensing Image Dataset for Cloud Removal](https://arxiv.org/abs/1901.00600)
- [Ronneberger et al. (2015), U-Net: Convolutional Networks for Biomedical Image Segmentation](https://arxiv.org/abs/1505.04597)
