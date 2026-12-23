import { T } from "./strings.js";

function build(node, attrs, children) {
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else if (key === "style") Object.assign(node.style, value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
export const h = (tag, attrs, ...children) => build(document.createElement(tag), attrs, children);
export const s = (tag, attrs, ...children) =>
  build(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs, children);
export const $ = (id) => document.getElementById(id);

const DIGITS = { psnr: 2, ssim: 4, mae: 5 };
export const num = (v, digits = 0) =>
  new Intl.NumberFormat("tr-TR", { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
export const metric = (name, v) => (v === null ? "∞" : num(v, DIGITS[name]));
export const signed = (name, v) => (v > 0 ? "+" : v < 0 ? "−" : "") + num(Math.abs(v), DIGITS[name]);

/** "better", "worse" or "same". A null PSNR means a perfect match. */
export function verdict(name, before, after) {
  const [a, b] = [before ?? Infinity, after ?? Infinity];
  if (a === b) return "same";
  return (name === "mae" ? b < a : b > a) ? "better" : "worse";
}

export async function api(path, form, signal) {
  let response;
  try {
    response = await fetch(path, form ? { method: "POST", body: form, signal } : { signal });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error(T.errors.offline);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) {
    throw new Error(typeof body?.detail === "string" ? body.detail : T.errors.generic);
  }
  return body;
}

// One hue, dark to light: zero blends into the canvas, large values stand out.
const RAMP = [[10, 17, 15], [22, 55, 72], [45, 116, 154], [122, 190, 226], [238, 249, 255]];
export const RAMP_CSS = `linear-gradient(to right, ${RAMP.map((c) => `rgb(${c})`).join(", ")})`;
const LUT = Array.from({ length: 256 }, (_, i) => {
  const x = (i / 255) * (RAMP.length - 1);
  const k = Math.min(Math.floor(x), RAMP.length - 2);
  return RAMP[k].map((v, c) => v + (RAMP[k + 1][c] - v) * (x - k));
});

/** Paint a grayscale PNG from the API with the shared color ramp. */
export async function paintMap(canvas, uri) {
  const image = new Image();
  image.src = uri;
  await image.decode();
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const color = LUT[pixels.data[i]];
    for (let c = 0; c < 3; c++) pixels.data[i + c] = color[c];
  }
  context.putImageData(pixels, 0, 0);
}
