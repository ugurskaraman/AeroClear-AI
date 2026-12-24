import { T } from "./strings.js";
import { h, metric, num, s } from "./util.js";

/** Redraw on resize so chart text keeps its real size on every screen. */
function responsive(draw) {
  const box = h("div", { class: "chart" });
  let size = "";
  const redraw = () => {
    if (!box.clientWidth) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    box.replaceChildren(...draw(box.clientWidth, rem, box.clientHeight));
  };
  new ResizeObserver(() => {
    const now = `${box.clientWidth} ${box.clientHeight}`;
    if (now !== size) { redraw(); size = `${box.clientWidth} ${box.clientHeight}`; }
  }).observe(box);
  return { box, redraw };
}

function placeTip(tip, W, px, py) {
  tip.hidden = false;
  const left = px + 14 + tip.offsetWidth > W ? px - 14 - tip.offsetWidth : px + 14;
  tip.style.left = `${Math.max(0, left)}px`;
  tip.style.top = `${Math.max(0, py - tip.offsetHeight - 8)}px`;
}
const key = (cls, label, value) => h("span", { class: "key" },
  s("svg", { viewBox: "0 0 28 10", "aria-hidden": "true" }, s("path", { class: cls, d: "M0 5H28" })), label, value);

/* Önce / sonra */

const percent = (fraction) => num(Math.abs(fraction) * 100);

/** The same three measures for every photo, with the change against the cloudy version. */
export function changes({ input, output }) {
  const L = T.look;
  return h("div", { class: "changes" }, Object.entries(L.names).map(([name, label]) => {
    const before = input[name], after = output[name], top = Math.max(before, after) || 1;
    const change = before === after ? 0 : after / before - 1;
    const p = percent(change);
    const bar = (cls, side, value) => h("div", { class: `bar ${cls}` }, h("span", {}, side),
      h("i", {}, h("b", { style: { width: `${(value / top) * 100}%` } })));
    return h("div", { class: change < 0 ? "change down" : "change" }, h("p", {}, label),
      h("p", { class: "amount" }, change >= 9 ? L.huge : L.change(p === "0" ? "" : change < 0 ? "−" : "+", p)),
      bar("was", T.before, before), bar("now", T.after, after));
  }));
}

/* Tonlar */

/** Brightness of every pixel, 0 to 1. */
export async function readTones(uri) {
  const image = new Image();
  image.src = uri;
  await image.decode();
  const canvas = h("canvas", { width: image.naturalWidth, height: image.naturalHeight });
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  const tones = new Float32Array(data.length / 4);
  for (let i = 0; i < tones.length; i++) tones[i] = (.299 * data[4 * i] + .587 * data[4 * i + 1] + .114 * data[4 * i + 2]) / 255;
  return { width: canvas.width, height: canvas.height, tones };
}

const BINS = 512, POINTS = 140;
function count(tones) {
  const bins = new Float32Array(BINS);
  for (const t of tones) bins[Math.min(BINS - 1, Math.floor(t * BINS))] += 1 / tones.length;
  return bins;
}
const average = (tones) => tones.reduce((a, b) => a + b, 0) / tones.length;
const spread = (tones) => {
  const mean = average(tones);
  return Math.sqrt(tones.reduce((a, b) => a + (b - mean) ** 2, 0) / tones.length);
};
/** What happened to the tones, in one sentence. */
function toneText(before, after) {
  if (spread(after) > spread(before)) return T.tones.wider;
  return average(after) < average(before) ? T.tones.darker : T.tones.lighter;
}
/** The tones that matter in these photos, so narrow curves do not end up as a spike. */
function toneRange(all) {
  const edge = (bins, share) => { let sum = 0; return bins.findIndex((v) => (sum += v) >= share) / BINS; };
  let low = Math.min(...all.map((b) => edge(b, .004))), high = Math.max(...all.map((b) => edge(b, .996)));
  const pad = Math.max((high - low) * .08, (.24 - (high - low)) / 2);
  return [Math.max(0, low - pad), Math.min(1, high + pad)];
}

/**
 * Share of the photo in every tone, before and after, with the cloud-free photo when there is one.
 * onTone(tone, reach) asks the photo to show one tone; onTone(null) shows everything again.
 */
export function toneChart(before, after, clear, onTone) {
  const M = T.tones;
  const series = [["was", T.before, before], ["now", T.after, after], ...(clear ? [["clear", M.clear, clear]] : [])]
    .map(([cls, label, photo]) => ({ cls, label, bins: count(photo.tones), value: h("b", {}) }));
  const [low, high] = toneRange(series.map((x) => x.bins));
  const reach = (high - low) * .035;
  const at = (i) => low + (i / (POINTS - 1)) * (high - low);
  const blur = Math.max((high - low) * .017, .004);
  for (const x of series) {
    x.curve = Array.from({ length: POINTS }, (_, i) => x.bins.reduce((sum, v, b) => {
      const d = ((b + .5) / BINS - at(i)) / blur;
      return Math.abs(d) < 4 ? sum + v * Math.exp(-d * d / 2) : sum;
    }, 0));
  }
  const top = Math.max(...series.flatMap((x) => x.curve)) * 1.04;
  let morph = 1, tone = null, frame = 0, update = () => {};

  const { box, redraw } = responsive((W, rem, H) => {
    const floor = H - 1.7 * rem;
    const x = (t) => ((t - low) / (high - low)) * W;
    const y = (v) => floor - (v / top) * (floor - 4);
    const line = (values) => values.map((v, i) => `${i ? "L" : "M"}${x(at(i)).toFixed(1)} ${y(v).toFixed(1)}`).join("");
    const shapes = series.map((c) => ({ ...c, line: s("path", { class: `line ${c.cls}` }), area: s("path", { class: `area ${c.cls}` }) }));
    const band = s("rect", { class: "band", y: 0, height: floor, width: x(low + 2 * reach) });
    update = () => {
      for (const c of shapes) {
        // The "after" curve starts as the "before" curve and opens up.
        const values = c.cls === "now" ? c.curve.map((v, i) => shapes[0].curve[i] + (v - shapes[0].curve[i]) * morph) : c.curve;
        c.line.setAttribute("d", line(values));
        c.area.setAttribute("d", `${line(values)}L${W} ${floor}L0 ${floor}Z`);
      }
      band.setAttribute("visibility", tone === null ? "hidden" : "visible");
      if (tone !== null) band.setAttribute("x", x(tone - reach));
    };
    update();
    const point = (e) => { const r = root.getBoundingClientRect(); pick(low + ((e.clientX - r.left) / r.width) * (high - low)); };
    const root = s("svg", {
      viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "slider", tabindex: 0, "aria-label": M.slider,
      "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": Math.round((tone ?? (low + high) / 2) * 100),
      onpointermove: point, onpointerdown: point, onpointerleave: () => pick(null), onpointercancel: () => pick(null), onblur: () => pick(null),
      onkeydown: (e) => {
        const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key];
        if (!step) return;
        e.preventDefault();
        e.stopPropagation();
        pick((tone ?? (low + high) / 2) + step * (high - low) / 40);
      },
    },
    s("line", { class: "floor", x1: 0, x2: W, y1: floor, y2: floor }), band,
    shapes.map((c) => c.cls !== "clear" && c.area), shapes.map((c) => c.line),
    s("text", { x: 0, y: H - .3 * rem }, M.dark), s("text", { x: W, y: H - .3 * rem, "text-anchor": "end" }, M.light));
    return [root];
  });

  function pick(next) {
    tone = next === null ? null : Math.min(high - reach, Math.max(low + reach, next));
    for (const x of series) {
      const share = tone === null ? 0 : x.bins.reduce((sum, v, b) => (Math.abs((b + .5) / BINS - tone) <= reach ? sum + v : sum), 0);
      x.value.textContent = tone === null ? "" : M.share(num(share * 100));
    }
    const root = box.querySelector("svg");
    if (tone !== null) { root?.setAttribute("aria-valuenow", Math.round(tone * 100)); root?.setAttribute("aria-valuetext", series.map((x) => `${x.label} ${x.value.textContent}`).join(", ")); }
    update();
    onTone(tone, reach);
  }
  function play() {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const begin = performance.now() + 250;
    const step = (now) => {
      const t = Math.min(Math.max((now - begin) / 900, 0), 1);
      morph = 1 - (1 - t) ** 3;
      update();
      if (t < 1) frame = requestAnimationFrame(step);
    };
    morph = 0;
    frame = requestAnimationFrame(step);
  }
  play();
  return {
    stop: () => cancelAnimationFrame(frame),
    nodes: [
      h("div", { class: "tones-head" }, h("h2", {}, M.title),
        h("p", { class: "keys" }, series.map((x) => key(`line ${x.cls}`, x.label, x.value)))),
      h("p", { class: "quiet" }, toneText(before.tones, after.tones)),
      box],
    redraw,
  };
}

/* Sonuçlar */

export const METRICS = ["psnr", "ssim", "mae"];
export const legend = () => h("p", { class: "keys" }, ["was", "now"].map((side) =>
  h("span", { class: "key" }, h("i", { class: side }), side === "was" ? T.before : T.after)));

/** One test mean: the result in large type, the change, and bars from before to after. */
export function metricPanel(name, mean, onclick) {
  const [short, full, note, unit] = T.test.metrics[name];
  const [a, b] = [mean.input[name], mean.output[name]];
  const change = name === "mae" ? `${b < a ? "−" : "+"}%${percent(1 - b / a)}` : `${b < a ? "−" : "+"}${metric(name, Math.abs(b - a))}${unit && ` ${unit}`}`;
  const top = name === "ssim" ? 1 : Math.max(a, b);
  const bar = (cls, label, value) => h("span", { class: `bar ${cls}` }, h("span", {}, label),
    h("i", {}, h("b", { style: { width: `${(value / top) * 100}%` } })), h("span", {}, metric(name, value)));
  return h("button", { type: "button", class: "metric", onclick },
    h("span", { class: "metric-name" }, h("strong", {}, short), ` ${full}`),
    h("span", { class: "figure" }, metric(name, b), unit && h("small", {}, ` ${unit}`), h("em", {}, change)),
    bar("was", T.before, a), bar("now", T.after, b), h("span", { class: "quiet" }, note));
}

/** Two overlaid bars per test photo, before and after, from the best result to the worst. */
export function metricBars(pairs, name, top, isOpen, nameOf, currentId, onOpen) {
  const R = T.test, sign = name === "mae" ? 1 : -1;
  const rows = [...pairs].sort((a, b) => sign * (a.output[name] - b.output[name]));
  const unit = R.metrics[name][3];
  const text = (v) => `${metric(name, v)}${unit && ` ${unit}`}`;
  return responsive((W, rem) => {
    const H = 11 * rem, floor = H - 1, step = W / rows.length, gap = Math.min(2, step / 4);
    const tall = (v) => (v / top) * (H - 1.5 * rem);
    const tip = h("div", { class: "tip", hidden: true });
    const label = (r) => (isOpen(r.id) ? nameOf(r.id) : R.photo(r.id));
    const show = (r, i) => {
      tip.replaceChildren(h("strong", {}, label(r)), h("br"), `${T.before}: ${text(r.input[name])}`, h("br"), `${T.after}: ${text(r.output[name])}`);
      placeTip(tip, W, i * step, floor - tall(Math.max(r.input[name], r.output[name])));
    };
    const root = s("svg", { viewBox: `0 0 ${W} ${H}`, height: H, role: "group", "aria-label": R.chart(R.metrics[name][0]), onpointerleave: () => { tip.hidden = true; } },
      s("line", { class: "floor", x1: 0, x2: W, y1: floor, y2: floor }),
      rows.map((r, i) => {
        const open = isOpen(r.id);
        const bar = (cls, v) => ({ v, node: s("rect", { class: cls, x: i * step + gap / 2, width: step - gap, y: floor - tall(v), height: tall(v) }) });
        // The shorter bar goes in front so both stay visible.
        const bars = [bar("was", r.input[name]), bar("now", r.output[name])].sort((a, b) => b.v - a.v).map((b) => b.node);
        return s("g", { class: `sample ${open ? "open" : ""} ${r.id === currentId() ? "current" : ""}`, onpointermove: () => show(r, i),
          ...(open && { role: "button", tabindex: 0, "aria-label": `${label(r)}, ${T.before} ${text(r.input[name])}, ${T.after} ${text(r.output[name])}`, onclick: () => onOpen(r.id),
            onfocus: () => show(r, i), onblur: () => { tip.hidden = true; }, onkeydown: (e) => { if (e.key === "Enter") onOpen(r.id); } }) },
        s("rect", { class: "hit", x: i * step, y: 0, width: step, height: H }), bars);
      }));
    return [root, tip];
  });
}

/* Model */

/** Training and validation error per epoch. */
export function historyChart(rows, best, held) {
  const M = T.network, heldOut = held ? M.validation(held) : M.validationPlain;
  const chart = responsive((W, rem) => {
    const H = 17 * rem;
    const m = { left: 3 * rem, right: .8 * rem, top: 1.8 * rem, bottom: 2.9 * rem };
    const x1 = rows.at(-1).epoch, y1 = Math.max(...rows.flatMap((r) => [r.loss, r.val_loss])) * 1.05;
    const x = (v) => m.left + ((v - 1) / (x1 - 1)) * (W - m.left - m.right);
    const y = (v) => H - m.bottom - (v / y1) * (H - m.top - m.bottom);
    const path = (name) => rows.map((r, i) => `${i ? "L" : "M"}${x(r.epoch)} ${y(r[name])}`).join("");
    const tip = h("div", { class: "tip", hidden: true });
    const cross = s("line", { class: "cross", y1: m.top, y2: H - m.bottom, visibility: "hidden" });
    const chosen = rows.find((r) => r.epoch === best);
    const near = W < 30 * rem ? 6 : 3;
    const root = s("svg", {
      viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": M.lossTitle,
      onpointerleave: () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); },
      onpointermove: (e) => {
        const px = e.clientX - root.getBoundingClientRect().left;
        const r = rows.reduce((a, b) => (Math.abs(x(b.epoch) - px) < Math.abs(x(a.epoch) - px) ? b : a));
        tip.replaceChildren(h("strong", {}, M.epochAt(r.epoch)), h("br"), `${M.train}: ${num(r.loss, 3)}`, h("br"), `${heldOut}: ${num(r.val_loss, 3)}`);
        for (const end of ["x1", "x2"]) cross.setAttribute(end, x(r.epoch));
        cross.setAttribute("visibility", "visible");
        placeTip(tip, W, x(r.epoch), y(Math.max(r.val_loss, r.loss)));
      },
    },
    [0, .05, .1].filter((v) => v <= y1).map((v) => [
      s("line", { class: "floor", x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }),
      s("text", { x: m.left - .5 * rem, y: y(v) + .33 * rem, "text-anchor": "end" }, num(v, 2))]).flat(),
    rows.filter((r) => r.epoch % near === 0).map((r) => s("text", { x: x(r.epoch), y: H - m.bottom + 1.4 * rem, "text-anchor": "middle" }, r.epoch)),
    s("text", { x: x(x1), y: H - .15 * rem, "text-anchor": "end" }, M.epoch), s("text", { x: 0, y: .9 * rem }, M.error),
    cross, s("path", { class: "line was", d: path("loss") }), s("path", { class: "line now", d: path("val_loss") }),
    s("circle", { class: "spot now", cx: x(best), cy: y(chosen.val_loss), r: .45 * rem }),
    s("text", { class: "strong", x: x(best), y: y(Math.min(chosen.val_loss, chosen.loss)) + 1.7 * rem, "text-anchor": "middle" }, M.chosen));
    return [root, tip];
  });
  return h("div", {}, h("p", { class: "keys" }, key("line was", M.train), key("line now", heldOut)), chart.box);
}
