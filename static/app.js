import { historyChart, meansTable, metricRow, pairsTable, scatter, testRanges } from "./charts.js";
import { T } from "./strings.js";
import { unet } from "./unet.js";
import { $, api, h, num, paintMap, metric, RAMP_CSS, verdict } from "./util.js";

const state = {
  samples: [], limits: null, ranges: null,
  source: null,   // { sample } or { file, reference }
  result: null, view: "slider", position: 50, request: null, present: false,
};
let scatterChart = null, network = null;

/* Metinler */
const text = (path) => path.split(".").reduce((o, k) => o[k], T);
document.title = T.page.title;
document.querySelectorAll("[data-t]").forEach((n) => { n.textContent = text(n.dataset.t); });
document.querySelectorAll("[data-label]").forEach((n) => n.setAttribute("aria-label", text(n.dataset.label)));
$("limitsList").append(...T.limits.items.map(([a, b]) => h("div", {}, h("dt", {}, a), h("dd", {}, b))));
document.querySelector(".legend-bar").style.background = RAMP_CSS;

/* Kaydırıcı */
function setPosition(p) {
  state.position = Math.min(100, Math.max(0, p));
  const shown = Math.round(state.position);
  $("outputLayer").style.clipPath = `inset(0 0 0 ${state.position}%)`;
  $("handle").style.left = `${state.position}%`;
  $("handle").setAttribute("aria-valuenow", shown);
  $("handle").setAttribute("aria-valuetext", T.viewer.sliderValue(shown));
}
function sliderKey(key) {
  const step = { ArrowLeft: -2, ArrowDown: -2, ArrowRight: 2, ArrowUp: 2, PageDown: -10, PageUp: 10, Home: -100, End: 100 }[key];
  if (step) setPosition(state.position + step);
  return Boolean(step);
}
const frame = $("slider");
const follow = (e) => {
  const box = frame.getBoundingClientRect();
  setPosition(((e.clientX - box.left) / box.width) * 100);
};
frame.addEventListener("pointerdown", (e) => {
  if (e.button) return;
  e.preventDefault();
  frame.setPointerCapture(e.pointerId);
  $("handle").focus({ preventScroll: true });
  follow(e);
});
frame.addEventListener("pointermove", (e) => { if (frame.hasPointerCapture(e.pointerId)) follow(e); });

/* Görünümler */
function renderViews() {
  const names = ["slider", "side", "change", ...(state.result?.error_map ? ["error"] : [])];
  if (!names.includes(state.view)) state.view = "slider";
  $("views").replaceChildren(...names.map((name) => h("button", {
    type: "button", "aria-pressed": String(name === state.view), disabled: !state.result,
    onclick: () => { state.view = name; renderViewer(); $("views").querySelector('[aria-pressed="true"]').focus(); },
  }, T.views[name])));
}
function renderViewer() {
  renderViews();
  const r = state.result;
  const view = state.present ? "slider" : state.view;
  const isMap = view === "change" || view === "error";
  $("canvas").dataset.view = isMap ? "map" : view;
  $("slider").hidden = !r || view !== "slider";
  $("side").hidden = !r || view !== "side";
  $("map").hidden = !r || !isMap;
  $("empty").hidden = Boolean(r);
  $("download").hidden = !r;
  if (!r) return;
  $("sliderInput").src = r.input;
  $("sliderInput").alt = T.viewer.input;
  $("sliderOutput").src = r.output;
  $("sliderOutput").alt = T.viewer.output;
  const images = ["input", "output", "reference"].filter((k) => r[k]);
  $("side").style.setProperty("--n", images.length);
  $("side").replaceChildren(...images.map((k) => h("figure", {}, h("img", { src: r[k], alt: "" }), h("figcaption", {}, T.viewer[k]))));
  if (isMap) {
    const canvas = $("map").querySelector("canvas");
    canvas.setAttribute("aria-label", T.viewer[`${view}Alt`]);
    paintMap(canvas, r[`${view}_map`]);
    $("map").querySelector(".legend p").textContent = T.viewer[`${view}Scale`];
    $("map").querySelector(".legend-ticks").replaceChildren(
      ...[0, .5, 1].map((k) => h("span", {}, num(k * r.map_scale_max, k ? 3 : 0))));
  }
}
const sourceName = (source) => (source.sample ? T.viewer.sample(source.sample.id) : T.viewer.uploaded(source.file.name));
function renderStatus() {
  const { source, result: r } = state;
  if (!r) { $("caption").textContent = $("facts").textContent = ""; return; }
  $("caption").replaceChildren(h("strong", {}, sourceName(source)), source.sample ? ` · ${source.sample.label}` : "");
  const [w, hgt] = r.original_size;
  const side = network?.side;
  $("facts").textContent = [side && T.viewer.size(w, hgt, side), r.center_cropped && T.viewer.cropped, T.viewer.time(num(r.inference_ms))].filter(Boolean).join(" · ");
  $("download").href = r.output;
  $("download").download = `aeroclear_${source.sample ? source.sample.id : source.file.name.replace(/\.[^.]+$/, "")}.png`;
}

/* Uyarı ve boş durum */
function notice(message) {
  $("notice").hidden = !message;
  $("notice").querySelector("p").textContent = message || "";
}
$("notice").querySelector("button").addEventListener("click", () => notice(null));
function showEmpty(title, message, retry) {
  $("empty").replaceChildren(h("h3", {}, title), h("p", {}, message),
    retry && h("button", { class: "button", type: "button", onclick: retry }, T.errors.retry));
  $("empty").hidden = false;
}

/* Metrikler */
function renderMetrics() {
  const box = $("metrics");
  const { result: r, source } = state;
  if (!r) { box.replaceChildren(h("p", { class: "metric-note" }, T.metrics.waiting)); return; }
  const pick = (label) => h("button", { class: "button", type: "button", onclick: () => $("referenceFile").click() }, label);
  const remove = () => h("button", { class: "link", type: "button", onclick: () => run({ file: source.file, reference: null }) }, T.metrics.removeReference);
  if (!r.metrics) {
    box.replaceChildren(h("div", { class: "metric-none" }, h("h3", {}, T.metrics.noneTitle),
      h("p", {}, r.warning || T.metrics.noReference),
      source.file && pick(source.reference ? T.metrics.changeReference : T.metrics.addReference), " ",
      source.reference && remove()));
    return;
  }
  const { input, output } = r.metrics;
  const rows = ["psnr", "ssim", "mae"].map((n) => {
    const own = [input[n], output[n]].filter((v) => v !== null);
    return metricRow(n, input[n], output[n], state.ranges?.[n] ?? [Math.min(0, ...own), Math.max(...own) * 1.2]);
  });
  box.replaceChildren(...rows, source.reference
    ? h("div", { class: "metric-note" }, T.metrics.referenceName(source.reference.name), h("br"), remove())
    : state.ranges ? h("p", { class: "metric-note" }, T.metrics.axis) : "");
}

/* Galeri */
function renderGallery(message) {
  if (!state.samples.length) { $("galleryList").replaceChildren(h("p", {}, message || T.gallery.empty)); return; }
  const G = T.gallery;
  $("galleryList").replaceChildren(...state.samples.map((sample) => h("button", {
    class: "sample", type: "button", title: sample.label, "data-id": sample.id, "aria-pressed": "false",
    "aria-label": G.item(sample.id, G.split[sample.split], G.quality[sample.quality]), onclick: () => run({ sample }),
  }, h("img", { src: sample.thumbnail, alt: "" }),
  h("div", {}, h("strong", {}, String(sample.id)), h("span", {}, G.quality[sample.quality])),
  h("span", { class: "split", "data-split": sample.split }, G.split[sample.split]))));
}
function markGallery() {
  const id = state.source?.sample?.id;
  $("galleryList").querySelectorAll(".sample").forEach((b) => {
    const on = Number(b.dataset.id) === id;
    b.setAttribute("aria-pressed", String(on));
    if (on) {
      const list = $("galleryList"), a = b.getBoundingClientRect(), c = list.getBoundingClientRect();
      if (a.top < c.top || a.bottom > c.bottom) list.scrollTop += a.top - c.top - 8;
      if (a.left < c.left || a.right > c.right) list.scrollLeft += a.left - c.left - 16;
    }
  });
}

/* İşleme */
function fieldsOf(source) {
  return source.sample ? { sample_id: source.sample.id } : { image: source.file };
}
async function run(source) {
  state.request?.abort();
  const mine = state.request = new AbortController();
  const form = new FormData();
  for (const [k, v] of Object.entries(fieldsOf(source))) form.append(k, v);
  if (source.reference) form.append("reference", source.reference);
  $("canvas").dataset.busy = "";
  $("busy").textContent = T.viewer.loading;
  $("empty").hidden = true;
  try {
    const result = await api("/api/enhance", form, mine.signal);
    if (mine.signal.aborted) return;
    if (source.file && source.file !== state.source?.file) setPosition(50);
    Object.assign(state, { source, result });
    notice(source.file ? T.notice.outside : null);
    renderAll();
  } catch (error) {
    if (error.name === "AbortError") return;
    // Keep the last good result on screen; only a first failure leaves the canvas empty.
    if (state.result) notice(`${T.errors.title}. ${error.message}`);
    else showEmpty(T.errors.title, error.message, () => run(source));
  } finally {
    if (state.request === mine) delete $("canvas").dataset.busy;
  }
}
function renderAll() {
  renderViewer();
  renderStatus();
  renderMetrics();
  markGallery();
  scatterChart?.redraw();
  network?.chart.update(state.result);
}
const openSample = (id) => {
  const sample = state.samples.find((item) => item.id === id);
  if (!sample) return;
  run({ sample });
  $("analysis").scrollIntoView();
};

/* Yükleme */
function accept(file, asReference) {
  if (!file) return;
  let problem = null;
  if (!["image/png", "image/jpeg"].includes(file.type)) problem = T.errors.type;
  else if (state.limits && file.size > state.limits.max_bytes) problem = T.errors.size(num(state.limits.max_bytes / 2 ** 20));
  if (problem) {
    if (state.result) notice(`${T.errors.title}. ${problem}`);
    else showEmpty(T.errors.title, problem);
    return;
  }
  run(asReference && state.source?.file ? { file: state.source.file, reference: file } : { file, reference: null });
}
$("uploadButton").addEventListener("click", () => $("imageFile").click());
for (const [id, asReference] of [["imageFile", false], ["referenceFile", true]]) {
  $(id).addEventListener("change", (e) => { accept(e.target.files[0], asReference); e.target.value = ""; });
}
const drop = $("drop");
const target = (e) => e.target.closest?.("[data-target]");
addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  drop.querySelector('[data-target="reference"]').hidden = !state.source?.file;
  drop.hidden = false;
});
drop.addEventListener("dragover", (e) => {
  e.preventDefault();
  drop.querySelectorAll("[data-target]").forEach((n) => n.classList.toggle("over", n === target(e)));
});
drop.addEventListener("dragleave", (e) => { if (!e.relatedTarget) drop.hidden = true; });
drop.addEventListener("drop", (e) => {
  e.preventDefault();
  drop.hidden = true;
  accept(e.dataTransfer.files[0], target(e)?.dataset.target === "reference");
});

/* Sunum modu */
function present(on) {
  if (on === state.present) return;
  state.present = on;
  document.body.classList.toggle("present", on);
  renderViewer();
  if (on) {
    scrollTo({ top: 0, behavior: "instant" });
    document.documentElement.requestFullscreen?.().catch(() => {});
    $("handle").focus({ preventScroll: true });
  } else if (document.fullscreenElement) document.exitFullscreen();
}
$("presentButton").addEventListener("click", () => present(true));
$("presentExit").addEventListener("click", () => present(false));
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) present(false); });
let queued = null; // the sample N/P is heading to, so quick presses are not lost
function stepSample(delta) {
  if (!state.samples.length) return;
  const now = state.samples.indexOf($("canvas").dataset.busy === "" && queued ? queued : state.source?.sample);
  const next = now < 0 ? (delta > 0 ? 0 : state.samples.length - 1) : (now + delta + state.samples.length) % state.samples.length;
  run({ sample: queued = state.samples[next] });
}
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "f") present(!state.present);
  else if (state.present && key === "escape") present(false);
  else if (state.present && key === "n") stepSample(1);
  else if (state.present && key === "p") stepSample(-1);
  else if (!((state.present || e.target === $("handle")) && sliderKey(e.key))) return;
  e.preventDefault();
});

/* Bölümler */
function renderResults(data) {
  const body = $("resultsBody"), R = T.results;
  if (!data?.test) { body.replaceChildren(h("p", { class: "lead" }, data?.message || R.empty)); return; }
  const { test, history } = data;
  state.ranges = testRanges(test.pairs);
  const worseOutside = state.samples.filter((p) => p.split === "validation" && verdict("mae", p.metrics.input.mae, p.metrics.output.mae) === "worse");
  scatterChart = scatter(test.pairs, new Set(state.samples.map((p) => p.id)), () => state.source?.sample?.id, openSample);
  body.replaceChildren(
    h("p", { class: "lead" }, R.lead(test.count, data.split.test.groups)),
    h("div", { class: "results" },
      h("div", {}, meansTable(test),
        h("p", { class: "finding" }, test.higher_mae_count ? R.maeSome(test.higher_mae_count, test.count) : R.maeNone(test.count)),
        worseOutside.length ? h("p", {}, R.validationWorse(worseOutside.map((p) => p.id).join(", "))) : ""),
      h("div", {}, h("h3", {}, R.scatterTitle), h("p", { class: "chart-text" }, R.scatterText), scatterChart.box)),
    history ? h("div", { class: "history" }, h("h3", {}, R.historyTitle), h("p", { class: "chart-text" }, R.historyText(history.best_epoch)), historyChart(history).box) : "",
    pairsTable(test.pairs));
}
function renderModel(model, results) {
  const body = $("modelBody"), M = T.model, F = M.facts;
  if (!model) { body.replaceChildren(h("p", { class: "lead" }, M.empty)); return; }
  state.limits = model.limits;
  const chart = unet(model, () => state.result && { fields: fieldsOf(state.source), name: sourceName(state.source) });
  network = { chart, side: model.input_shape[0] };
  const t = model.training, split = results?.split;
  const rate = (v) => v.toLocaleString("tr-TR", { maximumSignificantDigits: 2 });
  const fact = (name, value, note) => h("div", {}, h("dt", {}, name), h("dd", {}, value), h("dd", {}, note));
  body.replaceChildren(h("p", { class: "lead" }, M.lead), chart.box, h("dl", { class: "facts" },
    fact(F.parameters, num(model.parameters), model.parameters === model.trainable_parameters ? M.parametersText : ""),
    fact(F.loss, M.losses[t.loss] ?? t.loss, M.lossText),
    fact(F.optimizer, t.optimizer, M.optimizerText(rate(t.initial_learning_rate), rate(t.checkpoint_learning_rate))),
    split && fact(F.split, M.splitValue(split.train.count, split.validation.count, split.test.count), M.splitText),
    fact(F.epoch(t.best_epoch), M.epochValue(metric("mae", results?.validation?.mean.output.mae ?? t.best_val_mae)),
      M.epochText(t.best_epoch, t.epochs_run - t.best_epoch, t.epochs_run))));
}
const links = [...document.querySelectorAll("nav a")];
const spy = () => {
  const line = innerHeight * .4;
  const end = scrollY + innerHeight >= document.documentElement.scrollHeight - 4;
  const current = end ? links.at(-1) : links.findLast((a) => document.querySelector(a.hash).getBoundingClientRect().top < line) ?? links[0];
  links.forEach((a) => (a === current ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
};
addEventListener("scroll", spy, { passive: true });

async function start() {
  setPosition(50);
  renderViewer();
  renderMetrics();
  $("empty").hidden = true;
  $("canvas").dataset.busy = "";
  $("busy").textContent = T.viewer.starting;
  const [samples, model, results] = await Promise.allSettled([api("/api/samples"), api("/api/model"), api("/api/results")]);
  delete $("canvas").dataset.busy;
  state.samples = samples.value?.samples ?? [];
  renderGallery(samples.value?.message ?? samples.reason?.message);
  renderResults(results.value);
  renderModel(model.value, results.value);
  spy();
  if (state.samples.length) await run({ sample: state.samples[0] });
  else if (samples.reason) showEmpty(T.errors.offlineTitle, samples.reason.message, start);
  else showEmpty(T.errors.emptyTitle, samples.value.message);
}
start();
