// Separable sliding mean with replicated edges, including very narrow drawings.
function smooth(input: Float32Array, width: number, height: number, radius: number) {
  const temp = new Float32Array(input.length);
  const result = new Float32Array(input.length);
  function pass(src: Float32Array, dst: Float32Array, lines: number, length: number, step: number, stride: number) {
    for (let line = 0; line < lines; line++) {
      const base = line * stride;
      let sum = 0;
      for (let i = -radius; i <= radius; i++)
        sum += src[base + Math.min(length - 1, Math.max(0, i)) * step];
      for (let i = 0; i < length; i++) {
        dst[base + i * step] = sum / (2 * radius + 1);
        sum += src[base + Math.min(length - 1, i + radius + 1) * step]
          - src[base + Math.max(0, i - radius) * step];
      }
    }
  }
  pass(input, temp, height, width, 1, width);
  pass(temp, result, width, height, width, 1);
  return result;
}

export type Detail = 0 | 1 | 2;

// Process the watermarked preview before tiling so strokes cross tile borders.
export function detailMap(data: Uint8ClampedArray, width: number, height: number) {
  const light = new Float32Array(width * height);
  for (let i = 0, p = 0; i < light.length; i++, p += 4)
    light[i] = .2126 * data[p] + .7152 * data[p + 1] + .0722 * data[p + 2];
  const fine = smooth(light, width, height, 1);
  const broad = smooth(fine, width, height, 5);
  for (let i = 0; i < light.length; i++) {
    const stroke = light[i] - fine[i];
    const texture = fine[i] - broad[i];
    // Suppress weak compression noise and limit halos near ink boundaries.
    const delta = stroke * Math.min(1, Math.abs(stroke) / 4) + .38 * texture;
    light[i] = delta / (1 + Math.abs(delta) / 26);
  }
  return light;
}

export function enhance(data: Uint8ClampedArray, map: Float32Array, level: Detail) {
  const output = data.slice();
  if (!level) return output;
  for (let i = 0, p = 0; i < map.length; i++, p += 4) {
    const delta = map[i] * (level === 1 ? .85 : 1.65);
    for (let c = 0; c < 3; c++) output[p + c] += delta;
  }
  return output;
}
