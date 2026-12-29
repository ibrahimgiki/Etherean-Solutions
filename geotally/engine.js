// Polygon totals from GeoTIFF rasters, computed in the browser.
// Polygons are open rings of [lng, lat] in EPSG:4326.

const KM_PER_DEG = 111.32; // same constant as the Python API, so results agree

/* ---------- Polygon helpers ---------- */

export function cleanRing(ring) {
  const out = [];
  for (const [x, y] of ring) {
    const p = out[out.length - 1];
    if (!p || Math.abs(p[0] - x) > 1e-6 || Math.abs(p[1] - y) > 1e-6) out.push([x, y]);
  }
  const a = out[0], b = out[out.length - 1];
  if (out.length > 1 && Math.abs(a[0] - b[0]) <= 1e-6 && Math.abs(a[1] - b[1]) <= 1e-6) out.pop();
  return out;
}

const side = (a, b, c) => Math.sign((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]));
const within = (a, b, p) =>
  Math.min(a[0], b[0]) <= p[0] && p[0] <= Math.max(a[0], b[0]) &&
  Math.min(a[1], b[1]) <= p[1] && p[1] <= Math.max(a[1], b[1]);

function segmentsTouch(a, b, c, d) {
  const s1 = side(a, b, c), s2 = side(a, b, d), s3 = side(c, d, a), s4 = side(c, d, b);
  if (s1 !== s2 && s3 !== s4) return true;
  return (!s1 && within(a, b, c)) || (!s2 && within(a, b, d)) ||
         (!s3 && within(c, d, a)) || (!s4 && within(c, d, b));
}

export function crossesItself(ring) {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // these two sides share a corner
      if (segmentsTouch(ring[i], ring[i + 1], ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

/** Area in km² on the WGS84 ellipsoid. */
export function areaKm2(ring) {
  const e = 0.0818191908426, b = 6356.7523142, rad = Math.PI / 180;
  const q = (lat) => {
    const s = Math.sin(lat * rad), es = e * s;
    return (b * b / 2) * (s / (1 - es * es) + Math.log((1 + es) / (1 - es)) / (2 * e));
  };
  let sum = 0;
  ring.forEach(([x0, y0], i) => {
    const [x1, y1] = ring[(i + 1) % ring.length];
    const steps = Math.max(1, Math.ceil(Math.abs(y1 - y0) / 0.05));
    for (let k = 0; k < steps; k++) {
      const t0 = k / steps, t1 = (k + 1) / steps;
      const xm = x0 + (x1 - x0) * (t0 + t1) / 2;
      sum += xm * rad * (q(y0 + (y1 - y0) * t1) - q(y0 + (y1 - y0) * t0));
    }
  });
  return Math.abs(sum);
}

/* ---------- Share of each cell inside the polygon ---------- */

// Exact coverage by signed-area accumulation: each side adds its contribution
// to the cells it crosses, and a running sum along the row fills the inside.
// `ring` is in cell coordinates relative to the window's top-left corner.
export function coverage(ring, w, h) {
  const stride = w + 2;
  const acc = new Float64Array(stride * h);

  const add = (x0, y0, x1, y1) => { // x already inside 0..w
    if (y0 === y1) return;
    const dir = y0 < y1 ? 1 : -1;
    if (dir < 0) [x0, y0, x1, y1] = [x1, y1, x0, y0];
    const dxdy = (x1 - x0) / (y1 - y0);
    let x = x0;
    for (let row = Math.floor(y0); row < Math.min(h, Math.ceil(y1)); row++) {
      const dy = Math.min(row + 1, y1) - Math.max(row, y0);
      if (dy <= 0) continue;
      const xn = Math.min(w, Math.max(0, x + dxdy * dy));
      const l = Math.min(x, xn), r = Math.max(x, xn), d = dir * dy;
      const o = row * stride, first = Math.floor(l), last = Math.ceil(r);
      if (last <= first + 1) {
        const right = (l + r) / 2 - first;
        acc[o + first] += d * (1 - right);
        acc[o + first + 1] += d * right;
      } else {
        const s = 1 / (r - l);
        let before = 0; // cumulative area left of the current cell's right edge
        for (let c = first; c < last; c++) {
          const a = Math.max(l, c), b = Math.min(r, c + 1);
          const part = d * s * ((b - a) * (c + 1 - (a + b) / 2));
          const full = d * s * (a - l); // height already crossed, fills whole cell
          const cell = part + full;
          acc[o + c] += cell - before;
          before = cell;
        }
        acc[o + last] += d - before;
      }
      x = xn;
    }
  };

  for (let i = 0; i < ring.length; i++) {
    let [x0, y0] = ring[i], [x1, y1] = ring[(i + 1) % ring.length];
    if ((y0 <= 0 && y1 <= 0) || (y0 >= h && y1 >= h) || y0 === y1) continue;
    const at = (y) => x0 + (x1 - x0) * (y - y0) / (y1 - y0);
    const ya = Math.min(h, Math.max(0, y0)), yb = Math.min(h, Math.max(0, y1));
    // Split where the side crosses the window's left and right edges.
    const cuts = [ya, yb];
    for (const edge of [0, w]) {
      if ((x0 - edge) * (x1 - edge) < 0) {
        const y = y0 + (y1 - y0) * (edge - x0) / (x1 - x0);
        if ((y - ya) * (y - yb) < 0) cuts.push(y);
      }
    }
    cuts.sort((p, q) => (y1 > y0 ? p - q : q - p));
    const clamp = (x) => Math.min(w, Math.max(0, x));
    for (let k = 0; k + 1 < cuts.length; k++) {
      add(clamp(at(cuts[k])), cuts[k], clamp(at(cuts[k + 1])), cuts[k + 1]);
    }
  }

  const out = new Float64Array(w * h);
  for (let r = 0; r < h; r++) {
    let run = 0;
    for (let c = 0; c < w; c++) {
      run += acc[r * stride + c];
      const v = Math.abs(run);
      out[r * w + c] = v < 1e-9 ? 0 : v > 1 ? 1 : v;
    }
  }
  return out;
}

/* ---------- Rasters ---------- */

export class Raster {
  static async open(GeoTIFF, dataset, resolve = (p) => p) {
    const r = new Raster();
    r.dataset = dataset;
    if (dataset.tiles) {
      const [tiff, res] = await Promise.all([
        GeoTIFF.fromUrl(resolve(dataset.file), { allowFullFile: true }),
        fetch(resolve(dataset.tiles)),
      ]);
      if (!res.ok) throw new Error(`Could not load ${dataset.tiles}`);
      r.image = await tiff.getImage();
      r.summary = await res.json();
    } else {
      const res = await fetch(resolve(dataset.file));
      if (!res.ok) throw new Error(`Could not load ${dataset.file}`);
      r.image = await (await GeoTIFF.fromArrayBuffer(await res.arrayBuffer())).getImage();
    }
    r.width = r.image.getWidth();
    r.height = r.image.getHeight();
    const [west, south, east, north] = r.image.getBoundingBox();
    Object.assign(r, { west, north, dx: (east - west) / r.width, dy: (north - south) / r.height });
    r.nodata = r.image.getGDALNoData();
    if (!r.summary) r.values = await r.read(0, 0, r.width, r.height);
    return r;
  }

  async read(x0, y0, x1, y1, signal) {
    const [band] = await this.image.readRasters({ window: [x0, y0, x1, y1], samples: [0], signal });
    return band;
  }

  has(v) {
    // Livestock files use the lowest float32 as "no data", so compare loosely.
    return Number.isFinite(v) && v !== this.nodata && v > -1e30;
  }

  cellKm2(row) {
    const lat = this.north - (row + 0.5) * this.dy;
    return this.dy * KM_PER_DEG * this.dx * KM_PER_DEG * Math.cos(lat * Math.PI / 180);
  }

  /** Returns { total, covered }: covered is the share of the polygon with data. */
  async sum(ring, { signal, onProgress } = {}) {
    const cells = ring.map(([lng, lat]) => [(lng - this.west) / this.dx, (this.north - lat) / this.dy]);
    const xs = cells.map((p) => p[0]), ys = cells.map((p) => p[1]);
    const box = [
      Math.max(0, Math.floor(Math.min(...xs))), Math.max(0, Math.floor(Math.min(...ys))),
      Math.min(this.width, Math.ceil(Math.max(...xs))), Math.min(this.height, Math.ceil(Math.max(...ys))),
    ];
    let whole = 0;
    cells.forEach(([x, y], i) => {
      const [u, v] = cells[(i + 1) % cells.length];
      whole += (x * v - u * y) / 2;
    });
    whole = Math.abs(whole);
    if (box[0] >= box[2] || box[1] >= box[3] || !whole) return { total: 0, covered: 0 };

    const scale = this.dataset.scale ?? 1;
    let total = 0, valid = 0;
    const addWindow = (values, cov, x0, y0, w, h, valueWidth, valueX, valueY) => {
      for (let r = 0; r < h; r++) {
        const weight = this.dataset.kind === "density" ? this.cellKm2(y0 + r) : 1;
        for (let c = 0; c < w; c++) {
          const share = cov[r * w + c];
          if (!share) continue;
          const v = values[(valueY + r) * valueWidth + valueX + c];
          if (!this.has(v)) continue;
          total += v * share * weight;
          valid += share;
        }
      }
    };

    if (!this.summary) {
      const w = box[2] - box[0], h = box[3] - box[1];
      const cov = coverage(cells.map(([x, y]) => [x - box[0], y - box[1]]), w, h);
      addWindow(this.values, cov, box[0], box[1], w, h, this.width, box[0], box[1]);
      return { total: total * scale, covered: Math.min(1, valid / whole) };
    }

    // Large tiled raster: only tiles on the polygon's edge are downloaded.
    // Tiles fully inside use their precomputed totals.
    const { tile, cols, sum, valid: tileValid } = this.summary;
    const jobs = [];
    for (let ty = Math.floor(box[1] / tile); ty * tile < box[3]; ty++) {
      for (let tx = Math.floor(box[0] / tile); tx * tile < box[2]; tx++) {
        const id = ty * cols + tx;
        if (!tileValid[id]) continue;
        const x0 = tx * tile, y0 = ty * tile;
        const w = Math.min(tile, this.width - x0), h = Math.min(tile, this.height - y0);
        if (!edgeTouches(cells, x0, y0, x0 + w, y0 + h)) {
          if (contains(cells, x0 + w / 2, y0 + h / 2)) { total += sum[id]; valid += tileValid[id]; }
          continue;
        }
        jobs.push({ x0, y0, w, h });
      }
    }
    let done = 0;
    const work = async () => {
      while (jobs.length) {
        signal?.throwIfAborted();
        const { x0, y0, w, h } = jobs.pop();
        const cov = coverage(cells.map(([x, y]) => [x - x0, y - y0]), w, h);
        if (cov.some((v) => v > 0)) {
          addWindow(await this.read(x0, y0, x0 + w, y0 + h, signal), cov, x0, y0, w, h, w, 0, 0);
        }
        onProgress?.(++done / (done + jobs.length));
      }
    };
    await Promise.all(Array.from({ length: 6 }, work));
    return { total: total * scale, covered: Math.min(1, valid / whole) };
  }
}

function contains(ring, x, y) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function edgeTouches(ring, x0, y0, x1, y1) {
  return ring.some(([ax, ay], i) => {
    const [bx, by] = ring[(i + 1) % ring.length];
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[ax - bx, ax - x0], [bx - ax, x1 - ax], [ay - by, ay - y0], [by - ay, y1 - ay]]) {
      if (p === 0) { if (q < 0) return false; continue; }
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t);
      if (t0 > t1) return false;
    }
    return true;
  });
}
