/**
 * Procedural particle formations for the reTrade 3D field.
 * Every formation returns exactly `count` points so the field can morph
 * between any two of them by interpolating per-particle positions.
 *
 * `pulse` is a per-particle phase in [0, 1) used by the shader to send
 * bright "packets" travelling along rings and arcs (the cross-chain relay).
 * A negative pulse means the particle never lights up.
 */

export type Formation = { pos: Float32Array; pulse: Float32Array };

export type ShapeId = 'globe' | 'terrain' | 'curve' | 'trio' | 'relay' | 'helix' | 'cap';

type Rng = () => number;

function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(r: Rng): number {
  const u = Math.max(1e-6, r());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

/** Writes a point on a sphere surface (Fibonacci-ish with jitter). */
function spherePoint(r: Rng, radius: number, shell = 0.04): [number, number, number] {
  const u = r() * 2 - 1;
  const t = r() * Math.PI * 2;
  const s = Math.sqrt(1 - u * u);
  const rr = radius * (1 + gauss(r) * shell);
  return [s * Math.cos(t) * rr, u * rr, s * Math.sin(t) * rr];
}

function rotateX([x, y, z]: [number, number, number], a: number): [number, number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x, y * c - z * s, y * s + z * c];
}

function rotateZ([x, y, z]: [number, number, number], a: number): [number, number, number] {
  const c = Math.cos(a);
  const s = Math.sin(a);
  return [x * c - y * s, x * s + y * c, z];
}

function build(count: number, seed: number, fn: (i: number, r: Rng) => { p: [number, number, number]; pulse: number }): Formation {
  const r = mulberry32(seed);
  const pos = new Float32Array(count * 3);
  const pulse = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const { p, pulse: ph } = fn(i, r);
    pos[i * 3] = p[0];
    pos[i * 3 + 1] = p[1];
    pos[i * 3 + 2] = p[2];
    pulse[i] = ph;
  }
  return { pos, pulse };
}

/** Landing: the shared cap as a planet, with three chains orbiting it. */
function globe(count: number): Formation {
  const rings = [
    { radius: 5.0, tiltX: 1.18, tiltZ: 0.32 },
    { radius: 5.7, tiltX: 1.42, tiltZ: -0.55 },
    { radius: 6.4, tiltX: 0.95, tiltZ: 1.1 },
  ];
  return build(count, 11, (i, r) => {
    const k = i / count;
    if (k < 0.58) return { p: spherePoint(r, 3.3, 0.035), pulse: -1 };
    if (k < 0.66) return { p: spherePoint(r, 1.6 + r() * 1.4, 0.2), pulse: -1 };
    const ring = rings[i % 3];
    const a = r() * Math.PI * 2;
    const w = gauss(r) * 0.07;
    let p: [number, number, number] = [Math.cos(a) * (ring.radius + w), gauss(r) * 0.05, Math.sin(a) * (ring.radius + w)];
    p = rotateZ(rotateX(p, ring.tiltX), ring.tiltZ);
    return { p, pulse: (a / (Math.PI * 2) + (i % 3) * 0.33) % 1 };
  });
}

/** Terminal: a breathing market terrain (the shader adds the wave). */
function terrain(count: number): Formation {
  const cols = Math.ceil(Math.sqrt(count * 2.2));
  const rows = Math.ceil(count / cols);
  return build(count, 23, (i, r) => {
    const cx = i % cols;
    const cz = Math.floor(i / cols);
    const x = (cx / (cols - 1) - 0.5) * 22 + (r() - 0.5) * 0.08;
    const z = (cz / Math.max(1, rows - 1) - 0.5) * 11 + (r() - 0.5) * 0.08;
    const y = Math.sin(x * 0.35) * 0.9 + Math.cos(z * 0.5 + x * 0.12) * 0.6 - 2.2;
    return { p: [x, y, z], pulse: r() < 0.06 ? (cx / cols) % 1 : -1 };
  });
}

/** Delta: concentrated-liquidity curve with the [Pa, Pb] range gates. */
function curve(count: number): Formation {
  return build(count, 37, (i, r) => {
    const k = i / count;
    if (k < 0.7) {
      const t = r() * 2 - 1;
      const x = t * 8;
      const y = Math.tanh(x / 2.4) * 3.2;
      const a = r() * Math.PI * 2;
      const rad = 0.45 + Math.abs(gauss(r)) * 0.12;
      return { p: [x, y + Math.cos(a) * rad, Math.sin(a) * rad], pulse: (t + 1) / 2 };
    }
    if (k < 0.86) {
      // range gates at Pa / Pb
      const side = r() < 0.5 ? -4.2 : 4.2;
      return { p: [side + gauss(r) * 0.04, (r() - 0.5) * 9, (r() - 0.5) * 4], pulse: -1 };
    }
    // flat hedge line (the perp short) mirrored under the curve
    const x = (r() * 2 - 1) * 8;
    return { p: [x, -Math.tanh(x / 2.4) * 3.2 - 0.2 + gauss(r) * 0.05, -1.6 + gauss(r) * 0.05], pulse: -1 };
  });
}

/** Markets: three planets, one per perp book (BTC / ETH / SOL). */
function trio(count: number): Formation {
  const centers: [number, number, number][] = [
    [-5.4, -0.6, 0],
    [0, 1.1, -1.2],
    [5.4, -0.6, 0],
  ];
  const radii = [2.1, 1.7, 1.45];
  return build(count, 41, (i, r) => {
    const b = i % 3;
    const c = centers[b];
    if (r() < 0.82) {
      const [x, y, z] = spherePoint(r, radii[b], 0.04);
      return { p: [x + c[0], y + c[1], z + c[2]], pulse: -1 };
    }
    const a = r() * Math.PI * 2;
    const rr = radii[b] * 1.65 + gauss(r) * 0.05;
    let p: [number, number, number] = [Math.cos(a) * rr, 0, Math.sin(a) * rr];
    p = rotateX(p, 1.25 + b * 0.12);
    return { p: [p[0] + c[0], p[1] + c[1], p[2] + c[2]], pulse: a / (Math.PI * 2) };
  });
}

/** Proof: Base → Lasna → Unichain, three nodes joined by relay arcs. */
function relay(count: number): Formation {
  const nodes: [number, number, number][] = [
    [-6.5, -1.4, 0],
    [0, 1.6, -0.5],
    [6.5, -1.4, 0],
  ];
  const bez = (a: number[], b: number[], c: number[], t: number) =>
    a.map((v, j) => (1 - t) * (1 - t) * v + 2 * (1 - t) * t * b[j] + t * t * c[j]) as [number, number, number];
  return build(count, 53, (i, r) => {
    const k = i / count;
    if (k < 0.45) {
      const n = nodes[i % 3];
      const [x, y, z] = spherePoint(r, 1.15, 0.08);
      return { p: [x + n[0], y + n[1], z + n[2]], pulse: -1 };
    }
    // arcs: 0→1, 1→2 and the return 2→0 callback underneath
    const arc = i % 3;
    const t = r();
    const jitter = (): number => gauss(r) * 0.07;
    let p: [number, number, number];
    if (arc === 0) p = bez(nodes[0], [-3.6, 5.2, 0.5], nodes[1], t);
    else if (arc === 1) p = bez(nodes[1], [3.6, 5.2, 0.5], nodes[2], t);
    else p = bez(nodes[2], [0, -6.4, 1.2], nodes[0], t);
    return { p: [p[0] + jitter(), p[1] + jitter(), p[2] + jitter()], pulse: (t + arc) / 3 };
  });
}

/** History: an ascending timeline helix of settled loops. */
function helix(count: number): Formation {
  return build(count, 67, (i, r) => {
    const t = r();
    const strand = i % 2;
    const a = t * Math.PI * 7 + strand * Math.PI;
    const rad = 3 + gauss(r) * 0.08;
    const x = (t - 0.5) * 18;
    if (r() < 0.12) {
      // rungs between strands
      const u = r() * 2 - 1;
      return { p: [x, Math.cos(a) * rad * u, Math.sin(a) * rad * u], pulse: -1 };
    }
    return { p: [x, Math.cos(a) * rad, Math.sin(a) * rad], pulse: t };
  });
}

/** Risk cap: a ceiling disc held above rising exposure columns. */
function cap(count: number): Formation {
  return build(count, 79, (i, r) => {
    const k = i / count;
    if (k < 0.42) {
      const a = r() * Math.PI * 2;
      const rr = Math.sqrt(r()) * 6.5;
      return { p: [Math.cos(a) * rr, 3 + gauss(r) * 0.04, Math.sin(a) * rr], pulse: rr > 6.2 ? a / (Math.PI * 2) : -1 };
    }
    // columns: filled (dense) and open (sparse) stacks below the cap
    const col = i % 9;
    const ang = (col / 9) * Math.PI * 2;
    const h = 2.2 + ((col * 37) % 9) * 0.55;
    const y = -4 + r() * Math.min(h, 6.6);
    const rr = 0.35 * Math.sqrt(r());
    const ca = r() * Math.PI * 2;
    return { p: [Math.cos(ang) * 3.6 + Math.cos(ca) * rr, y, Math.sin(ang) * 3.6 + Math.sin(ca) * rr], pulse: -1 };
  });
}

const BUILDERS: Record<ShapeId, (count: number) => Formation> = { globe, terrain, curve, trio, relay, helix, cap };

const cache = new Map<string, Formation>();

export function formation(id: ShapeId, count: number): Formation {
  const key = `${id}:${count}`;
  let f = cache.get(key);
  if (!f) {
    f = BUILDERS[id](count);
    cache.set(key, f);
  }
  return f;
}
