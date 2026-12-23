import { T } from "./strings.js";
import { api, h, paintMap, s } from "./util.js";

/** Group the layer list from the API into U-Net blocks. */
export function toBlocks(model) {
  const blocks = [];
  let block = null;
  let up = false;
  const correction = model.layers.filter((l) => l.type === "Conv2D").at(-1);
  for (const layer of model.layers) {
    if (layer.type === "UpSampling2D") up = true;
    if (layer.type !== "Conv2D" || layer === correction) { block = null; continue; }
    if (!block) blocks.push(block = { up, layers: [] });
    block.layers.push(layer);
  }
  const down = blocks.filter((b) => !b.up);
  const ups = blocks.filter((b) => b.up);
  const bottleneck = down.pop();
  const single = (role, name, layer) => ({ role, name, layers: [layer] });
  return {
    encoder: down.map((b, i) => ({ ...b, role: "encoder", name: T.model.encoder(i + 1) })),
    bottleneck: { ...bottleneck, role: "bottleneck", name: T.model.bottleneck },
    decoder: ups.map((b, i) => ({ ...b, role: "decoder", name: T.model.decoder(i + 1) })),
    correction: single("correction", T.model.correction, correction),
    output: single("output", T.model.output, model.layers.at(-1)),
  };
}

const shape = (block) => block.layers.at(-1).output_shape;

/** getSource() returns { fields, name } for the selected image, or null. */
export function unet(model, getSource) {
  const blocks = toBlocks(model);
  const depth = blocks.encoder.length;
  const levelY = (k) => 205 + 112 * k - 5 * k * k;
  const columns = 2 * depth + 1;
  const columnX = (i) => 225 + i * (850 / (columns - 1));
  const buttons = new Map();
  let selected = null, layer = null, request = null, stale = true, visible = false;

  const size = (b) => ({ w: 34 + 7 * Math.sqrt(shape(b)[2]), h: 52 + 6 * Math.sqrt(shape(b)[0]) });
  const place = (b, x, y) => Object.assign(b, { x, y, ...size(b) });
  blocks.encoder.forEach((b, i) => place(b, columnX(i), levelY(i)));
  place(blocks.bottleneck, columnX(depth), levelY(depth));
  blocks.decoder.forEach((b, i) => place(b, columnX(depth + 1 + i), levelY(depth - 1 - i)));
  place(blocks.correction, 1185, levelY(0));
  Object.assign(blocks.output, { x: 1370, y: levelY(0), w: 116, h: 116 });
  const input = { x: 80, y: levelY(0), w: 116, h: 116 };
  const addX = 1262;

  const wire = (d, cls = "") => s("path", { class: `wire ${cls}`, d, "marker-end": "url(#head)" });
  const right = (b) => b.x + b.w / 2, left = (b) => b.x - b.w / 2;
  const bottom = (b) => b.y + b.h / 2, top = (b) => b.y - b.h / 2;
  const wires = [wire(`M${right(input)} ${input.y}H${left(blocks.encoder[0]) - 8}`)];
  [...blocks.encoder, blocks.bottleneck].reduce((a, b) => { wires.push(wire(`M${a.x} ${bottom(a)}V${b.y}H${left(b) - 8}`)); return b; });
  [blocks.bottleneck, ...blocks.decoder].reduce((a, b) => { wires.push(wire(`M${right(a)} ${a.y}H${b.x}V${bottom(b) + 8}`)); return b; });
  blocks.encoder.forEach((e, i) => { const d = blocks.decoder[depth - 1 - i]; wires.push(wire(`M${right(e)} ${e.y}H${left(d) - 8}`, "skip-wire")); });
  wires.push(wire(`M${right(blocks.decoder.at(-1))} ${levelY(0)}H${left(blocks.correction) - 8}`),
    wire(`M${right(blocks.correction)} ${levelY(0)}H${addX - 26}`), wire(`M${addX + 18} ${levelY(0)}H${left(blocks.output) - 8}`),
    wire(`M${input.x} ${top(input)}V46H${addX}V${levelY(0) - 26}`, "residual"));

  const images = { input: s("image", { x: left(input), y: top(input), width: 116, height: 116 }),
    output: s("image", { x: left(blocks.output), y: top(blocks.output), width: 116, height: 116 }) };
  const node = (b) => {
    const [side, , channels] = shape(b);
    const press = () => { select(b); features.scrollIntoView({ block: "nearest" }); };
    const group = s("g", { class: "block", role: "button", tabindex: 0, "aria-pressed": "false",
      "aria-label": `${T.model.open(b.name)}, ${T.model.channels(channels)}, ${side}×${side}`, onclick: press,
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); press(); } } },
    b.role === "output" && images.output,
    s("rect", { x: left(b), y: top(b), width: b.w, height: b.h, rx: 3 }),
    b.role !== "output" && s("text", { class: "big", x: b.x, y: b.y + 9 }, String(channels)),
    ["correction", "output"].includes(b.role)
      ? s("text", { x: b.x, y: bottom(b) + 26 }, b.name)
      : s("text", { class: "quiet", x: b.x, y: top(b) - 10 }, `${side}×${side}`));
    buttons.set(b, group);
    return group;
  };
  const all = [...blocks.encoder, blocks.bottleneck, ...blocks.decoder, blocks.correction, blocks.output];
  const svg = s("svg", { viewBox: `0 0 1450 ${levelY(depth) + 85}`, role: "group", "aria-label": T.model.diagram },
    s("defs", {}, s("marker", { id: "head", viewBox: "0 0 8 8", refX: 4, refY: 4, markerWidth: 5, markerHeight: 5, orient: "auto" }, s("path", { class: "wire-head", d: "M0 0L8 4L0 8z" }))),
    wires, images.input, s("text", { x: input.x, y: bottom(input) + 26 }, T.model.input),
    all.map(node),
    s("circle", { cx: addX, cy: levelY(0), r: 17, fill: "#101715", stroke: "#a9b7b1", "stroke-width": 2.5 }), s("text", { class: "big", x: addX, y: levelY(0) + 9 }, "+"),
    s("text", { class: "quiet", x: columnX(depth), y: levelY(0) - 14 }, T.model.skip),
    s("text", { class: "quiet", x: columnX(depth), y: 32 }, T.model.residual));

  const title = h("h3", {});
  const layers = h("div", { class: "segmented", role: "group", "aria-label": T.model.layer });
  const text = h("p", { role: "status" });
  const grid = h("div", { class: "feature-grid" });

  async function load() {
    const source = getSource();
    if (!source || !selected) { text.textContent = T.model.mapsWaiting; return; }
    if (!visible) { stale = true; return; }
    stale = false;
    request?.abort();
    const mine = request = new AbortController();
    const form = new FormData();
    form.append("layer", layer);
    for (const [k, v] of Object.entries(source.fields)) form.append(k, v);
    title.textContent = T.model.mapsTitle(selected.name, source.name);
    text.textContent = T.model.mapsLoading;
    try {
      const data = await api("/api/activations", form, mine.signal);
      const figures = await Promise.all(data.maps.map(async (map) => {
        const canvas = h("canvas", { role: "img", "aria-label": T.model.channel(map.channel) });
        await paintMap(canvas, map.image);
        return h("figure", {}, canvas, h("figcaption", {}, T.model.channel(map.channel)));
      }));
      if (mine.signal.aborted) return;
      grid.replaceChildren(...figures);
      text.textContent = T.model.mapsText(data.maps.length, data.shape[2], data.shape[1], data.shape[0]);
    } catch (error) {
      if (error.name === "AbortError") return;
      grid.replaceChildren();
      text.textContent = error.message;
    }
  }

  function pickLayer(name) {
    layer = name;
    layers.hidden = selected.layers.length < 2;
    layers.replaceChildren(...selected.layers.map((l) =>
      h("button", { type: "button", "aria-pressed": String(l.name === name), onclick: () => pickLayer(l.name) }, l.name)));
    load();
  }
  function select(b) {
    selected = b;
    for (const [other, group] of buttons) group.setAttribute("aria-pressed", String(other === b));
    pickLayer(b.layers.at(-1).name);
  }

  const features = h("div", { class: "features" }, h("div", { class: "features-head" }, title, layers), text, grid);
  const box = h("div", {}, h("div", { class: "unet", tabindex: "0", "aria-label": T.model.diagram, role: "region" }, svg), features);
  // Compute maps only once the section is on screen.
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible && stale) load(); }, { rootMargin: "200px" }).observe(box);
  select(blocks.encoder[0]);
  return {
    box,
    update(result) {
      images.input.setAttribute("href", result.input);
      images.output.setAttribute("href", result.output);
      load();
    },
  };
}
