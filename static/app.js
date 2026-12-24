import { changes, historyChart, legend, metricBars, metricPanel, METRICS, readTones, toneChart } from "./charts.js";
import { T } from "./strings.js";
import { unet } from "./unet.js";
import { $, api, h, metric, num, paintMap, s } from "./util.js";

const state = { samples: [], limits: null, own: null, current: null, position: 50, request: null, tones: null };
const isFull = () => document.body.classList.contains("is-full");
const isBusy = () => "busy" in $("photo").dataset;
/** Called with the API result whenever another photo opens. */
const onPhoto = [];

document.title = T.app;
document.querySelectorAll("[data-t]").forEach((n) => { n.textContent = T[n.dataset.t]; });
document.querySelectorAll("[data-label]").forEach((n) => n.setAttribute("aria-label", T[n.dataset.label]));
document.querySelectorAll("[data-title]").forEach((n) => { n.title = T[n.dataset.title]; });
$("before").alt = T.before;
$("after").alt = T.after;

/* Çizgi */
let sweep = 0;
function setPosition(p) {
  state.position = Math.min(100, Math.max(0, p));
  const shown = Math.round(state.position);
  $("layer").style.clipPath = `inset(0 0 0 ${state.position}%)`;
  $("handle").style.left = `${state.position}%`;
  $("handle").setAttribute("aria-valuenow", shown);
  $("handle").setAttribute("aria-valuetext", T.sliderValue(shown));
}
const stopSweep = () => cancelAnimationFrame(sweep);
/** Open on the cloudy photo, then wipe it clean. The first time goes all the way across. */
function reveal(first) {
  stopSweep();
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setPosition(50); return; }
  const legs = first ? [[100, 100, 400], [100, 0, 1400], [0, 0, 400], [0, 50, 700]] : [[100, 100, 150], [100, 50, 650]];
  const ease = (x) => (x < .5 ? 4 * x ** 3 : 1 - (2 - 2 * x) ** 3 / 2);
  const begin = performance.now();
  const step = (now) => {
    let t = Math.max(now - begin, 0);
    for (const [from, to, ms] of legs) {
      if (t < ms) { setPosition(from + (to - from) * ease(t / ms)); sweep = requestAnimationFrame(step); return; }
      t -= ms;
    }
    setPosition(50);
  };
  setPosition(100);
  sweep = requestAnimationFrame(step);
}
function moveBy(step) { stopSweep(); setPosition(state.position + step); }
const follow = (e) => {
  const box = $("frame").getBoundingClientRect();
  setPosition(((e.clientX - box.left) / box.width) * 100);
};
$("frame").addEventListener("pointerdown", (e) => {
  if (e.button) return;
  e.preventDefault();
  stopSweep();
  $("frame").setPointerCapture(e.pointerId);
  $("handle").focus({ preventScroll: true });
  follow(e);
});
$("frame").addEventListener("pointermove", (e) => { if ($("frame").hasPointerCapture(e.pointerId)) follow(e); });

/* Tonlar */
let maskFrame = 0;
/** Color one tone in the photo and dim the rest. */
function showTone(tone, reach) {
  cancelAnimationFrame(maskFrame);
  maskFrame = requestAnimationFrame(() => {
    for (const side of ["before", "after"]) {
      const canvas = $(`${side}Mask`), { width, height, tones } = state.tones[side];
      canvas.hidden = tone === null;
      if (tone === null) continue;
      if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
      const context = canvas.getContext("2d");
      const shade = context.createImageData(width, height);
      for (let i = 0; i < tones.length; i++) {
        if (Math.abs(tones[i] - tone) <= reach) shade.data.set([110, 205, 250, 180], 4 * i);
        else shade.data[4 * i + 3] = 120;
      }
      context.putImageData(shade, 0, 0);
    }
  });
}

/* Mesaj */
let toastTimer = 0;
function toast(message) {
  clearTimeout(toastTimer);
  $("toast").hidden = !message;
  $("toast").querySelector("p").textContent = message || "";
}
$("toast").querySelector("button").addEventListener("click", () => toast(null));

/* Fotoğraflar */
const nameOf = (id) => state.samples.find((p) => p.id === id)?.name ?? T.place;
const openSample = (id) => { location.hash = "ana"; show(state.samples.find((p) => p.id === id)); };
function renderGrid() {
  const tile = (photo, name, image, onclick) => h("button", { type: "button", class: "tile", onclick, "aria-pressed": String(Boolean(photo) && photo === state.current) },
    image, h("span", { class: "name" }, name));
  const plus = s("svg", { class: "icon", viewBox: "0 0 24 24" }, s("path", { d: "M12 5v14M5 12h14" }));
  $("grid").replaceChildren(
    h("button", { type: "button", class: "tile upload", onclick: () => $("file").click() }, plus, h("strong", {}, T.upload), h("span", {}, T.uploadHint)),
    ...(state.own ? [tile(state.own, T.ownTile, h("img", { src: state.own.url, alt: "" }), () => show(state.own))] : []),
    ...state.samples.map((p) => tile(p, p.name, h("img", { src: p.thumbnail, alt: "" }), () => show(p))));
  $("grid").style.setProperty("--count", $("grid").children.length);
}
function fieldsOf(photo) { return photo.file ? { image: photo.file } : { sample_id: photo.id }; }

async function show(photo) {
  state.request?.abort();
  const mine = state.request = new AbortController();
  const form = new FormData();
  for (const [name, value] of Object.entries(fieldsOf(photo))) form.append(name, value);
  $("photo").dataset.busy = "";
  $("busy").textContent = T.busy;
  toast(null);
  try {
    const result = await api("/api/enhance", form, mine.signal);
    const [before, after, clear] = await Promise.all([result.input, result.output, result.reference].map((uri) => uri && readTones(uri)));
    if (mine.signal.aborted) return;
    const first = !state.current;
    if (photo.file) state.own = photo;
    state.current = photo;
    $("before").src = result.input;
    $("after").src = result.output;
    $("save").href = result.output;
    $("save").download = T.savedAs(photo.name);
    $("frame").hidden = $("save").hidden = $("full").hidden = false;
    $("name").textContent = photo.file ? T.own : photo.name;
    $("changes").replaceChildren(changes(result.look),
      h("p", { class: "quiet" }, [T.look.note, result.center_cropped && T.look.cropped].filter(Boolean).join(" ")));
    state.tones?.chart.stop();
    const chart = toneChart(before, after, clear, showTone);
    state.tones = { before, after, chart };
    $("tones").replaceChildren(...chart.nodes);
    showTone(null);
    renderGrid();
    reveal(first);
    onPhoto.forEach((update) => update(result));
  } catch (error) {
    if (error.name !== "AbortError") toast(error.message);
  } finally {
    if (state.request === mine) delete $("photo").dataset.busy;
  }
}

/* Dosya açma */
/** Check a file before sending it. The server repeats these checks. */
async function problemWith(file) {
  if (!["image/png", "image/jpeg"].includes(file.type)) return T.errors.type;
  const { max_bytes: bytes = Infinity, max_pixels: pixels = Infinity } = state.limits ?? {};
  if (file.size > bytes) return T.errors.size(Math.round(bytes / 2 ** 20));
  try {
    const image = await createImageBitmap(file);
    const count = image.width * image.height;
    image.close();
    return count > pixels ? T.errors.pixels(Math.round(pixels / 1e6)) : null;
  } catch {
    return T.errors.broken;
  }
}
async function openFile(file) {
  if (!file) return;
  location.hash = "ana";
  const problem = await problemWith(file);
  if (problem) { toast(problem); return; }
  show({ file, name: file.name.replace(/\.[^.]+$/, ""), url: URL.createObjectURL(file) });
}
$("file").addEventListener("change", (e) => { openFile(e.target.files[0]); e.target.value = ""; });
addEventListener("dragenter", (e) => {
  if (!e.dataTransfer?.types.includes("Files")) return;
  e.preventDefault();
  $("drop").hidden = false;
});
$("drop").addEventListener("dragover", (e) => e.preventDefault());
$("drop").addEventListener("dragleave", () => { $("drop").hidden = true; });
$("drop").addEventListener("drop", (e) => {
  e.preventDefault();
  $("drop").hidden = true;
  openFile(e.dataTransfer.files[0]);
});

/* Sekmeler */
const links = [...document.querySelectorAll("nav a")];
function showPage() {
  const current = links.find((a) => a.hash === location.hash);
  $("ana").hidden = Boolean(current);
  for (const a of links) {
    if (a === current) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
    document.querySelector(a.hash).hidden = a !== current;
  }
  scrollTo(0, 0);
}
addEventListener("hashchange", showPage);

/* Tam ekran */
function setFull(on) {
  if (on === isFull() || (on && !state.current)) return;
  if (on) { location.hash = "ana"; showPage(); }
  document.body.classList.toggle("is-full", on);
  $("full").title = on ? T.exitFull : T.full;
  $("full").setAttribute("aria-label", $("full").title);
  if (on) document.documentElement.requestFullscreen?.().catch(() => {});
  else if (document.fullscreenElement) document.exitFullscreen();
}
$("full").addEventListener("click", () => setFull(!isFull()));
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) setFull(false); });

let heading = null; // the photo N/P is moving to, so quick presses are not lost
function next(delta) {
  const all = [...(state.own ? [state.own] : []), ...state.samples];
  if (!all.length) return;
  const from = all.indexOf(isBusy() && heading ? heading : state.current);
  show(heading = all[(from + delta + all.length) % all.length]);
}
document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === "f") { setFull(!isFull()); e.preventDefault(); return; }
  if ($("ana").hidden) return;
  const onHandle = { ArrowDown: -2, ArrowUp: 2, PageDown: -10, PageUp: 10, Home: -100, End: 100 };
  const anywhere = { ArrowLeft: -2, ArrowRight: 2 };
  const step = anywhere[e.key] ?? (e.target === $("handle") ? onHandle[e.key] : undefined);
  if (step) moveBy(step);
  else if (key === "escape" && isFull()) setFull(false);
  else if (key === "n") next(1);
  else if (key === "p") next(-1);
  else return;
  e.preventDefault();
});

/* Sonuçlar */
function renderResults(data) {
  const page = $("sonuclar"), R = T.test;
  if (!data?.test) { page.replaceChildren(h("h1", {}, T.results), h("p", { class: "lead" }, data ? R.empty : T.errors.offline)); return; }
  const { test } = data;
  const isOpen = (id) => state.samples.some((p) => p.id === id);
  const groups = [...new Set(test.pairs.map((p) => p.group))].map((g) => ({ g, pairs: test.pairs.filter((p) => p.group === g) }));
  const mean = (pairs, side, name) => pairs.reduce((sum, p) => sum + p[side][name], 0) / pairs.length;
  groups.sort((a, b) => mean(b.pairs, "output", "psnr") - mean(a.pairs, "output", "psnr"));
  const title = h("h2", {}), charts = h("div", { class: "pair" });
  let redraws = [];
  onPhoto.push(() => redraws.forEach((redraw) => redraw()));
  const panels = METRICS.map((name) => metricPanel(name, test.mean, () => choose(name)));
  function choose(name) {
    panels.forEach((panel, i) => panel.setAttribute("aria-pressed", String(METRICS[i] === name)));
    const [short, , , unit] = R.metrics[name];
    title.textContent = R.chart(short);
    const top = Math.max(...test.pairs.flatMap((p) => [p.input[name], p.output[name]]));
    const parts = groups.map(({ g, pairs }) => ({ g, pairs, chart: metricBars(pairs, name, top, isOpen, nameOf, () => state.current?.id, openSample) }));
    redraws = parts.map((part) => part.chart.redraw);
    charts.replaceChildren(...parts.map(({ g, pairs, chart }) => h("div", {},
      h("div", { class: "group-head" }, h("h3", {}, R.terrain[g] ?? R.terrainFallback, " ", h("small", {}, R.count(pairs.length))),
        h("p", {}, `${metric(name, mean(pairs, "input", name))} → `, h("strong", {}, metric(name, mean(pairs, "output", name))), unit && ` ${unit}`)),
      chart.box)));
  }
  page.replaceChildren(h("h1", {}, R.title), h("p", { class: "lead" }, R.lead(test.count)),
    h("div", { class: "metrics", role: "group", "aria-label": R.choose }, panels),
    h("div", { class: "chart-head" }, title, legend()), charts, h("p", { class: "quiet" }, R.note));
  choose(METRICS[0]);
}

/* Model */
function renderModel(model, results) {
  const page = $("model"), M = T.network;
  if (!model) { page.replaceChildren(h("h1", {}, T.model), h("p", { class: "lead" }, M.empty)); return; }
  const before = h("img", { alt: "" }), fix = h("canvas", {}), after = h("img", { alt: "" });
  const network = unet(model, () => state.current && fieldsOf(state.current));
  onPhoto.push((result) => {
    before.src = result.input;
    after.src = result.output;
    paintMap(fix, result.change_map);
    network.update(result);
  });
  const step = (node, i) => h("figure", {}, node, h("figcaption", {}, M.steps[i]));
  const t = model.training, split = results?.split;
  page.replaceChildren(h("h1", {}, M.title),
    h("div", { class: "sum" }, step(before, 0), h("span", {}, "+"), step(fix, 1), h("span", {}, "="), step(after, 2)),
    h("div", { class: "learn" },
      h("div", {}, h("h2", {}, M.learnTitle), split && h("p", {}, M.learn(split.train.count)), h("p", {}, M.best(t.epochs_run, t.best_epoch))),
      historyChart(t.history, t.best_epoch, split?.validation.count)),
    h("h2", {}, M.insideTitle), h("p", { class: "lead" }, M.inside(num(model.parameters))), network.box);
}

async function start() {
  showPage();
  setPosition(50);
  renderGrid();
  $("photo").dataset.busy = "";
  $("busy").textContent = T.starting;
  const [samples, model, results] = await Promise.allSettled([api("/api/samples"), api("/api/model"), api("/api/results")]);
  delete $("photo").dataset.busy;
  state.limits = model.value?.limits;
  const order = (p) => { const i = T.places.findIndex(([id]) => id === p.id); return i < 0 ? T.places.length : i; };
  state.samples = (samples.value?.samples ?? []).sort((a, b) => order(a) - order(b))
    .map((p) => ({ ...p, name: T.places[order(p)]?.[1] ?? T.place }));
  renderGrid();
  renderResults(results.value);
  renderModel(model.value, results.value);
  document.body.classList.toggle("no-photo", !state.samples.length);
  if (samples.reason) toast(samples.reason.message);
  if (state.samples.length) await show(state.samples[0]);
}
onPhoto.push(() => document.body.classList.remove("no-photo"));
start();
