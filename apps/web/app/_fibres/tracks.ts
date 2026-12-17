export type Keyframe = [number, number];

export interface MonotoneTrack {
  eval(t: number): number;
}

/**
 * Fritsch-Carlson monotone cubic interpolation with flat end tangents.
 * Guarantees no overshoot and smooth reversal on scroll back.
 */
export function createTrack(keys: Keyframe[]): MonotoneTrack {
  const n = keys.length;
  if (n === 0) return { eval: () => 0 };
  if (n === 1) return { eval: () => keys[0][1] };

  const xs = keys.map((k) => k[0]);
  const ys = keys.map((k) => k[1]);
  const d = new Float64Array(n - 1);
  const m = new Float64Array(n);

  for (let i = 0; i < n - 1; i++) {
    const dx = xs[i + 1] - xs[i];
    d[i] = dx > 0 ? (ys[i + 1] - ys[i]) / dx : 0;
  }

  m[0] = 0;
  m[n - 1] = 0;

  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] <= 0) {
      m[i] = 0;
    } else {
      m[i] = (d[i - 1] + d[i]) * 0.5;
    }
  }

  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(d[i]) < 1e-12) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        m[i] = t * a * d[i];
        m[i + 1] = t * b * d[i];
      }
    }
  }

  return {
    eval(t: number): number {
      if (t <= xs[0]) return ys[0];
      if (t >= xs[n - 1]) return ys[n - 1];
      let lo = 0;
      let hi = n - 2;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (t < xs[mid]) hi = mid - 1;
        else if (t > xs[mid + 1]) lo = mid + 1;
        else {
          lo = mid;
          break;
        }
      }
      const h = xs[lo + 1] - xs[lo];
      if (h <= 0) return ys[lo];
      const u = (t - xs[lo]) / h;
      const u2 = u * u;
      const u3 = u2 * u;
      const h00 = 2 * u3 - 3 * u2 + 1;
      const h10 = u3 - 2 * u2 + u;
      const h01 = -2 * u3 + 3 * u2;
      const h11 = u3 - u2;
      return h00 * ys[lo] + h10 * h * m[lo] + h01 * ys[lo + 1] + h11 * h * m[lo + 1];
    },
  };
}

const S_POINTS = [0, 2.5, 3.0, 10.5, 11.1, 18.0];
const TAU_POINTS = [3.2, 5.7, 7.0, 14.5, 15.7, 22.6];

export function sToTau(s: number): number {
  if (s <= S_POINTS[0]) return TAU_POINTS[0];
  if (s >= S_POINTS[S_POINTS.length - 1]) return TAU_POINTS[TAU_POINTS.length - 1];
  for (let i = 0; i < S_POINTS.length - 1; i++) {
    if (s <= S_POINTS[i + 1]) {
      const f = (s - S_POINTS[i]) / (S_POINTS[i + 1] - S_POINTS[i]);
      return TAU_POINTS[i] + f * (TAU_POINTS[i + 1] - TAU_POINTS[i]);
    }
  }
  return TAU_POINTS[TAU_POINTS.length - 1];
}

export const STORY_TRACKS = {
  camDolly: createTrack([
    [3.2, 0],
    [3.6, 0.5],
    [4.0, 2.4],
    [4.4, 3.2],
    [5.4, 3.5],
    [7.2, 2.2],
    [9.4, 0.2],
    [16.0, 0.0],
    [16.6, 0.6],
    [17.2, 1.4],
    [17.8, 3.0],
    [18.4, 4.4],
    [18.7, 0.0],
  ]),
  camYaw: createTrack([
    [3.2, 0],
    [4.4, 0.18],
    [7.0, 0.16],
    [9.4, 0],
  ]),

  introLength: createTrack([
    [0.2, 0],
    [0.4, 0.26],
    [0.6, 0.43],
    [1.0, 0.72],
    [1.5, 0.9],
    [2.1, 1.0],
  ]),
  introStrands: createTrack([
    [0.3, 0.3],
    [2.0, 1.0],
  ]),
  introSettle: createTrack([
    [1.9, 0],
    [3.0, 1.0],
  ]),

  heroOriginDrop: createTrack([
    [3.2, 0],
    [4.6, 0.25],
    [7.0, 0.22],
    [9.2, 0.1],
  ]),
  heroWaveAmp: createTrack([
    [3.2, 0.012],
    [4.6, 0.23],
    [7.0, 0.18],
    [8.5, 0.06],
  ]),
  heroCurl: createTrack([
    [3.2, 0],
    [4.6, 0.35],
    [7.6, 0.12],
  ]),
  wallX: createTrack([
    [3.2, 0.47],
    [3.6, 0.48],
    [4.6, 0.53],
    [7.0, 0.55],
    [9.2, 0.62],
  ]),
  wallBeadAlpha: createTrack([
    [3.2, 0.25],
    [3.4, 1.0],
    [7.2, 1.0],
    [8.2, 0.0],
  ]),
  heroThinOut: createTrack([
    [7.0, 1.0],
    [8.4, 0.3],
  ]),
  heroAlpha: createTrack([
    [7.0, 1.0],
    [8.4, 0.75],
    [9.2, 0.65],
    [11.6, 0.0],
  ]),
  heroShiftRight: createTrack([
    [9.2, 0],
    [11.6, 0.45],
  ]),

  bokehScrollFade: createTrack([
    [3.3, 1.0],
    [4.6, 0.0],
  ]),

  lineReveal: createTrack([
    [4.15, 0],
    [4.6, 1.0],
    [5.8, 1.0],
    [6.6, 0.0],
  ]),
  nodeAlpha: createTrack([
    [4.35, 0],
    [4.65, 1.0],
    [7.2, 1.0],
    [8.5, 0.0],
  ]),

  brushReveal: createTrack([
    [4.6, 0],
    [4.7, 0.2],
    [4.85, 0.38],
    [5.0, 0.52],
    [5.2, 0.68],
    [5.5, 0.86],
    [5.9, 1.0],
  ]),
  brushWidth: createTrack([
    [4.6, 2.8],
    [7.0, 2.8],
    [8.2, 1.9],
    [10.8, 1.5],
    [12.2, 0.0],
  ]),
  brushDroop: createTrack([
    [4.6, 2.2],
    [7.0, 2.0],
    [7.6, 0.9],
    [8.2, 0.2],
    [9.2, 0.1],
  ]),
  brushSpread: createTrack([
    [4.6, 1.0],
    [7.0, 1.1],
    [8.2, 1.8],
    [9.5, 2.2],
  ]),
  brushNodeX: createTrack([
    [4.6, 0.605],
    [7.0, 0.6],
    [9.8, 1.08],
  ]),
  brushNodeY: createTrack([
    [4.6, 0.5],
    [7.0, 0.5],
    [9.8, 0.18],
  ]),

  w2Strength: createTrack([
    [8.5, 0],
    [9.05, 1.0],
    [10.8, 1.0],
    [11.8, 0.0],
  ]),
  w2WallX: createTrack([
    [8.5, 0.38],
    [9.1, 0.49],
    [9.25, 0.52],
    [9.8, 0.58],
    [10.5, 0.62],
    [11.5, 0.7],
  ]),
  w2BeadAlpha: createTrack([
    [8.55, 0],
    [9.0, 1.0],
    [10.4, 1.0],
    [11.2, 0.0],
  ]),

  beamReveal: createTrack([
    [9.0, 0],
    [9.3, 0.2],
    [9.6, 0.45],
    [10.0, 0.8],
    [10.4, 1.0],
  ]),
  beamX: createTrack([
    [9.0, 0.52],
    [9.8, 0.58],
    [10.5, 0.62],
    [11.2, 0.66],
    [12.0, 0.5],
  ]),
  beamRadius: createTrack([
    [9.0, 0.04],
    [10.5, 0.4],
    [12.0, 0.09],
    [13.4, 0.62],
    [14.2, 1.0],
    [14.8, 1.35],
    [15.7, 1.35],
    [16.4, 0.03],
  ]),
  beamRoll: createTrack([
    [9.0, 0],
    [12.0, -0.35],
    [12.4, -0.52],
    [12.8, -0.7],
    [13.1, -1.15],
    [13.4, -1.8],
    [13.7, -2.62],
    [14.0, -3.1],
    [14.5, -Math.PI],
  ]),
  hgMix: createTrack([
    [13.0, 0],
    [14.0, 1.0],
    [16.0, 1.0],
    [16.5, 0.0],
  ]),
  hgTwist: createTrack([
    [13.2, 0.6],
    [14.5, 2.75],
    [15.7, 2.75],
    [16.4, 0.4],
  ]),
  hgWidth: createTrack([
    [9.0, 1.6],
    [13.4, 2.4],
    [14.5, 2.9],
    [16.4, 2.2],
  ]),
  hgDof: createTrack([
    [12.8, 0.02],
    [13.35, 0.14],
    [14.2, 0.02],
  ]),

  tubeMix: createTrack([
    [15.9, 0],
    [16.5, 1.0],
  ]),
  tubeScale: createTrack([
    [16.0, 0.7],
    [16.4, 0.82],
    [16.8, 0.98],
    [17.2, 1.08],
    [17.6, 1.22],
    [18.0, 1.5],
    [18.4, 1.9],
  ]),
  tubeX: createTrack([
    [16.0, 0],
    [18.4, 0.7],
  ]),
  tubeTiltX: createTrack([
    [16.0, 0],
    [18.4, 0.9],
  ]),
  tubeAlpha: createTrack([
    [9.0, 0],
    [9.2, 1.0],
    [18.2, 1.0],
    [18.6, 0.0],
  ]),

  irisAlpha: createTrack([
    [18.55, 0],
    [18.8, 1.0],
    [22.6, 0.85],
  ]),
  irisInnerR: createTrack([
    [18.6, 0.03],
    [18.8, 0.04],
    [19.2, 0.09],
    [19.6, 0.16],
    [20.2, 0.32],
  ]),
  irisOuterR: createTrack([
    [18.6, 0.05],
    [18.8, 0.09],
    [19.2, 0.19],
    [19.6, 0.45],
    [20.2, 0.95],
  ]),
  irisTilt: createTrack([
    [18.6, 0.8],
    [20.2, 0.5],
  ]),
  irisY: createTrack([
    [18.6, 0.5],
    [20.2, 0.4],
  ]),

  heroTextSlide: createTrack([
    [3.6, 0],
    [3.95, 1.0],
  ]),
  secBReveal: createTrack([
    [4.75, 0],
    [5.1, 1.0],
  ]),
  secBSlide: createTrack([
    [7.0, 0],
    [7.9, 1.0],
  ]),
  secCReveal: createTrack([
    [13.95, 0],
    [14.3, 1.0],
  ]),
  secCSlide: createTrack([
    [15.75, 0],
    [16.45, 1.0],
  ]),
  dashRise: createTrack([
    [19.3, 0],
    [20.2, 0.45],
    [21.4, 0.85],
    [22.6, 1.0],
  ]),
};
