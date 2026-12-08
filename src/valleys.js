// Valleys of a square field (the landscape's roughness): points that are the lowest in the
// square around them, with how high that square rises, for the minima labels.
//
// - valleysFind: every such point, in reading order

// field: resolution² values, row-major. radius: the square reaches this many points each way
// (clipped at the edges). include(i, j): whether to consider the point at column i, row j
// (row 0 and column 0 never are). Returns [{ i, j, value, peak }]: peak is the highest value in
// the point's square. Where equal values tie for lowest, the first in reading order counts.
export function valleysFind(field, resolution, radius, include = () => true) {
  // Each point's square minimum, in two passes (along rows, then down the columns of that), so
  // most points are ruled out with one comparison instead of a scan of their whole square.
  const rowMinimum = new field.constructor(field.length);
  const squareMinimum = new field.constructor(field.length);
  const scratch = { prefix: new Float64Array(resolution + 2 * radius), suffix: new Float64Array(resolution + 2 * radius) };
  for (let j = 0; j < resolution; j++) windowMinimum(field, rowMinimum, j * resolution, 1, resolution, radius, scratch);
  for (let i = 0; i < resolution; i++) windowMinimum(rowMinimum, squareMinimum, i, resolution, resolution, radius, scratch);

  const found = [];
  for (let j = 1; j < resolution; j++)
    for (let i = 1; i < resolution; i++) {
      const value = field[j * resolution + i];
      if (value > squareMinimum[j * resolution + i] || !include(i, j)) continue;
      // the lowest in its square: settle ties, and find the square's highest point
      let isValley = true, peak = value;
      for (let rowOffset = -radius; rowOffset <= radius && isValley; rowOffset++) {
        const row = j + rowOffset;
        if (row < 0 || row >= resolution) continue;
        for (let columnOffset = -radius; columnOffset <= radius; columnOffset++) {
          const column = i + columnOffset;
          if (column < 0 || column >= resolution) continue;
          const neighbour = field[row * resolution + column];
          // (none is lower unless the field holds a NaN, which spreads through Math.min)
          if (neighbour < value || (neighbour === value && (rowOffset < 0 || (rowOffset === 0 && columnOffset < 0)))) {
            isValley = false;
            break;
          }
          if (neighbour > peak) peak = neighbour;
        }
      }
      if (isValley) found.push({ i, j, value, peak });
    }
  return found;
}

// The minimum of every window of radius points each way along one line of `source` (count values
// from `start`, `stride` apart), into the same places in `target`; windows are clipped at the ends.
// van Herk / Gil-Werman: pad the line with +Infinity, cut it into blocks one window long and keep
// running minima forwards and backwards within each block. A window then spans at most two
// blocks, and its minimum is the backward minimum where it starts against the forward minimum
// where it ends: three comparisons a value, however wide the window.
function windowMinimum(source, target, start, stride, count, radius, { prefix, suffix }) {
  const width = 2 * radius + 1, padded = count + 2 * radius;
  const valueAt = (position) => (position < radius || position >= radius + count ? Infinity : source[start + (position - radius) * stride]);
  for (let position = 0; position < padded; position++) {
    const value = valueAt(position);
    prefix[position] = position % width === 0 ? value : Math.min(prefix[position - 1], value);
  }
  for (let position = padded - 1; position >= 0; position--) {
    const value = valueAt(position);
    suffix[position] = position === padded - 1 || (position + 1) % width === 0 ? value : Math.min(suffix[position + 1], value);
  }
  // the window around point k covers padded positions k … k + 2·radius
  for (let k = 0; k < count; k++) target[start + k * stride] = Math.min(suffix[k], prefix[k + 2 * radius]);
}
