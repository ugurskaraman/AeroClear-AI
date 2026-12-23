import { T } from "./strings.js";
import { h, metric, num, s, signed, verdict } from "./util.js";

const NAMES = ["psnr", "ssim", "mae"];

/** One metric: values, verdict and a track from input to output. */
export function metricRow(name, before, after, range) {
  const text = T.metrics[name];
  const state = verdict(name, before, after);
  const values = [before, after].filter((v) => v !== null);
  const low = Math.min(range[0], ...values);
  const high = Math.max(range[1], ...values);
  const at = (v) => (v === null ? 100 : ((v - low) / (high - low)) * 100);
  const [a, b] = [at(before), at(after)];
  const change = before === null || after === null ? "" : signed(name, after - before) + " ";
  const arrow = { better: name === "mae" ? "▼ " : "▲ ", worse: name === "mae" ? "▲ " : "▼ ", same: "" }[state];
  return h("article", { class: `metric ${state === "worse" ? "worsened" : ""}` },
    h("div", { class: "metric-head" }, h("h3", {}, text.name), h("span", {}, text.good)),
    h("div", { class: "metric-values" },
      h("span", { class: "from", "aria-label": `${T.metrics.from} ${metric(name, before)}` }, metric(name, before)),
      h("span", { class: "arrow", "aria-hidden": "true" }, "→"),
      h("span", { class: "to", "aria-label": `${T.metrics.to} ${metric(name, after)}` }, metric(name, after), text.unit && h("small", {}, " " + text.unit))),
    h("p", { class: `verdict ${state}` }, arrow + change + T.metrics[state]),
    h("div", { class: "track-row", "aria-hidden": "true" }, h("span", {}, metric(name, low)), h("div", { class: "track" },
      h("i", { style: { left: `${Math.min(a, b)}%`, width: `${Math.abs(a - b)}%` } }),
      h("b", { style: { left: `${a}%` } }), h("b", { class: "to", style: { left: `${b}%` } })), h("span", {}, metric(name, high))),
    h("p", { class: "metric-text" }, text.text));
}

/** Lowest and highest value of each metric over all test inputs and outputs. */
export function testRanges(pairs) {
  return Object.fromEntries(NAMES.map((n) => {
    const all = pairs.flatMap((p) => [p.input[n], p.output[n]]);
    return [n, [Math.min(...all), Math.max(...all)]];
  }));
}

export function meansTable(test) {
  const R = T.results;
  return h("table", { class: "means" },
    h("thead", {}, h("tr", {}, [R.metric, R.input, R.output, R.change, R.worsened].map((t) => h("th", { scope: "col" }, t)))),
    h("tbody", {}, NAMES.map((n) => {
      const [a, b] = [test.mean.input[n], test.mean.output[n]];
      const worse = test.pairs.filter((p) => verdict(n, p.input[n], p.output[n]) === "worse").length;
      return h("tr", {}, h("td", {}, T.metrics[n].name), h("td", {}, metric(n, a)), h("td", { class: "strong" }, metric(n, b)),
        h("td", { class: verdict(n, a, b) }, signed(n, b - a)), h("td", {}, R.worsenedValue(worse, test.count)));
    })));
}

export function pairsTable(pairs) {
  const R = T.results;
  return h("details", {}, h("summary", {}, R.table), h("div", { class: "scroll", tabindex: "0" }, h("table", {},
    h("thead", {}, h("tr", {}, h("th", { scope: "col" }, R.id),
      NAMES.flatMap((n) => [R.input, R.output].map((side) => h("th", { scope: "col" }, `${T.metrics[n].name} ${side.toLocaleLowerCase("tr")}`))))),
    h("tbody", {}, pairs.map((p) => h("tr", {}, h("td", {}, String(p.id)),
      NAMES.flatMap((n) => ["input", "output"].map((side) => h("td", {}, metric(n, p[side][n]))))))))));
}

function ticks(low, high, count) {
  const raw = (high - low) / count;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * power).find((k) => k >= raw);
  const out = [];
  for (let v = Math.ceil(low / step) * step; v <= high + step * 1e-6; v += step) out.push(v);
  return { out, digits: Math.max(0, -Math.floor(Math.log10(step))) };
}

/** Redraw on resize so chart text keeps its real size on every screen. */
function responsive(draw) {
  const box = h("div", { class: "chart" });
  let width = 0;
  const redraw = () => {
    if (!box.clientWidth) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
    box.replaceChildren(...draw(box.clientWidth, rem));
  };
  new ResizeObserver(() => {
    if (box.clientWidth !== width) { width = box.clientWidth; redraw(); }
  }).observe(box);
  return { box, redraw };
}

function axes(W, H, m, x, y, tx, ty, xLabel, yLabel, rem) {
  return [
    ...ty.out.flatMap((v) => [
      s("line", { class: "grid", x1: m.left, x2: W - m.right, y1: y(v), y2: y(v) }),
      s("text", { x: m.left - .5 * rem, y: y(v) + .33 * rem, "text-anchor": "end" }, num(v, ty.digits))]),
    ...tx.out.map((v) => s("text", { x: x(v), y: H - m.bottom + 1.4 * rem, "text-anchor": "middle" }, num(v, tx.digits))),
    s("text", { x: (m.left + W - m.right) / 2, y: H - .3 * rem, "text-anchor": "middle" }, xLabel),
    s("text", { x: 0, y: .9 * rem }, yLabel)];
}

function placeTip(tip, W, px, py) {
  tip.hidden = false;
  const left = px + 14 + tip.offsetWidth > W ? px - 14 - tip.offsetWidth : px + 14;
  tip.style.left = `${Math.max(0, left)}px`;
  tip.style.top = `${Math.max(0, py - tip.offsetHeight - 8)}px`;
}

/** Input vs output PSNR. Points in the gallery can be opened. */
export function scatter(pairs, galleryIds, currentId, onOpen) {
  return responsive((W, rem) => {
    const H = Math.min(Math.max(W * .68, 18 * rem), 31 * rem);
    const m = { left: 2.2 * rem, right: .8 * rem, top: 1.9 * rem, bottom: 3.4 * rem };
    const xs = pairs.map((p) => p.input.psnr), ys = pairs.map((p) => p.output.psnr);
    const x0 = Math.floor(Math.min(...xs)), x1 = Math.ceil(Math.max(...xs));
    const y0 = Math.floor(Math.min(x0, ...ys)), y1 = Math.ceil(Math.max(...ys));
    const x = (v) => m.left + ((v - x0) / (x1 - x0)) * (W - m.left - m.right);
    const y = (v) => H - m.bottom - ((v - y0) / (y1 - y0)) * (H - m.top - m.bottom);
    const tip = h("div", { class: "tip", hidden: true });
    const show = (p) => {
      tip.replaceChildren(h("strong", {}, T.results.tip(p.id)), h("br"), `${metric("psnr", p.input.psnr)} → ${metric("psnr", p.output.psnr)} dB`);
      placeTip(tip, W, x(p.input.psnr), y(p.output.psnr));
    };
    const current = currentId();
    // The open point is drawn last so nothing covers it.
    const order = [...pairs].sort((a, b) => (a.id === current) - (b.id === current) || galleryIds.has(a.id) - galleryIds.has(b.id));
    const dots = order.map((p) => {
      const open = galleryIds.has(p.id);
      const state = verdict("psnr", p.input.psnr, p.output.psnr);
      return s("circle", {
        class: `dot ${state === "worse" ? "worse" : ""} ${open ? "open" : ""} ${p.id === current ? "current" : ""}`,
        cx: x(p.input.psnr), cy: y(p.output.psnr), r: (p.id === current ? .5 : open ? .4 : .33) * rem,
        ...(open && { tabindex: 0, role: "button", "aria-label": T.results.tip(p.id), onfocus: () => show(p), onblur: () => { tip.hidden = true; },
          onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpen(p.id); } } }),
      });
    });
    const nearest = (e) => {
      const box = root.getBoundingClientRect();
      const [px, py] = [e.clientX - box.left, e.clientY - box.top];
      const far = (p) => Math.hypot(x(p.input.psnr) - px, y(p.output.psnr) - py);
      const best = pairs.reduce((a, b) => (far(b) < far(a) ? b : a));
      return far(best) < 1.4 * rem ? best : null;
    };
    const lineEnd = Math.min(x1, y1);
    const mine = pairs.find((p) => p.id === current);
    const root = s("svg", {
      viewBox: `0 0 ${W} ${H}`, height: H, role: "group", "aria-label": T.results.scatterTitle,
      onpointermove: (e) => { const p = nearest(e); if (p) show(p); else tip.hidden = true; },
      onpointerleave: () => { tip.hidden = true; },
      onclick: (e) => { const p = nearest(e); if (p && galleryIds.has(p.id)) onOpen(p.id); },
    },
    axes(W, H, m, x, y, ticks(x0, x1, 5), ticks(y0, y1, 5), T.results.xAxis, T.results.yAxis, rem),
    s("line", { class: "identity", x1: x(x0), y1: y(x0), x2: x(lineEnd), y2: y(lineEnd) }),
    s("text", { x: x(lineEnd) - .3 * rem, y: y(lineEnd) + 3.4 * rem, "text-anchor": "end" }, T.results.identity),
    dots,
    mine && s("text", { class: "strong", x: x(mine.input.psnr), y: y(mine.output.psnr) - .8 * rem, "text-anchor": "middle" }, String(current)));
    return [root, tip];
  });
}

/** Training and validation loss per epoch. */
export function historyChart(history) {
  return responsive((W, rem) => {
    const rows = history.epochs;
    const H = Math.min(Math.max(W * .4, 16 * rem), 24 * rem);
    const m = { left: 3.4 * rem, right: .8 * rem, top: 2 * rem, bottom: 3.4 * rem };
    const all = rows.flatMap((r) => [r.loss, r.val_loss]);
    const [x0, x1] = [rows[0].epoch, rows.at(-1).epoch];
    const [y0, y1] = [Math.min(...all) * .95, Math.max(...all) * 1.02];
    const x = (v) => m.left + ((v - x0) / (x1 - x0 || 1)) * (W - m.left - m.right);
    const y = (v) => H - m.bottom - ((v - y0) / (y1 - y0 || 1)) * (H - m.top - m.bottom);
    const path = (key) => rows.map((r, i) => `${i ? "L" : "M"}${x(r.epoch)} ${y(r[key])}`).join("");
    const tip = h("div", { class: "tip", hidden: true });
    const cross = s("line", { class: "grid", y1: m.top, y2: H - m.bottom, visibility: "hidden" });
    const hide = () => { tip.hidden = true; cross.setAttribute("visibility", "hidden"); };
    const tx = ticks(x0, x1, 8);
    tx.out = tx.out.filter(Number.isInteger);
    tx.digits = 0;
    const root = s("svg", {
      viewBox: `0 0 ${W} ${H}`, height: H, role: "img", "aria-label": T.results.historyTitle,
      onpointerleave: hide,
      onpointermove: (e) => {
        const px = e.clientX - root.getBoundingClientRect().left;
        const r = rows.reduce((a, b) => (Math.abs(x(b.epoch) - px) < Math.abs(x(a.epoch) - px) ? b : a));
        tip.replaceChildren(h("strong", {}, `${T.results.epoch} ${r.epoch}`), h("br"),
          `${T.results.train} ${metric("mae", r.loss)}`, h("br"), `${T.results.validation} ${metric("mae", r.val_loss)}`);
        cross.setAttribute("x1", x(r.epoch)); cross.setAttribute("x2", x(r.epoch)); cross.setAttribute("visibility", "visible");
        placeTip(tip, W, x(r.epoch), y(r.val_loss));
      },
    },
    axes(W, H, m, x, y, tx, ticks(y0, y1, 4), T.results.epoch, T.results.loss, rem),
    s("line", { class: "identity", x1: x(history.best_epoch), x2: x(history.best_epoch), y1: m.top, y2: H - m.bottom }),
    cross, s("path", { class: "line-train", d: path("loss") }), s("path", { class: "line-validation", d: path("val_loss") }),
    s("circle", { class: "dot", cx: x(history.best_epoch), cy: y(history.best_val_loss), r: .4 * rem }));
    const key = (cls, label) => h("span", { style: { marginRight: "1.6rem" } },
      s("svg", { width: 28, height: 10, style: { display: "inline", width: "28px", marginRight: ".5rem" } }, s("path", { class: cls, d: "M0 5H28" })), label);
    return [h("p", { class: "chart-text" }, key("line-train", T.results.train), key("line-validation", T.results.validation)),
      h("div", { style: { position: "relative" } }, root, tip)];
  });
}
