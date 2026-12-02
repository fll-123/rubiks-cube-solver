// Rubik's Cube solver for make.fun's rubiks-cube-solver-01.
//
// Algorithm: Herbert Kociemba's two-phase algorithm, implemented here from
// scratch: my own cube model, coordinates, move tables, pruning tables and
// search driver. (The algorithm itself is Kociemba's, as in the public
// cubejs/min2phase solvers; every line of code below is my own.)
//
// The driver first finds any solution of at most 24 moves (fast, so every
// cube is always answered), then keeps searching inside a fixed node budget
// for shorter ones. The house baseline stops at its first solution of at
// most 22 moves, so the extra search is what beats it.
//
// Deterministic: the search counts nodes, never the clock, so two runs of
// the program write the same bytes. One run answers all ten instances in
// well under the 60 second wall budget.
//
// Usage: MAKEFUN_INPUT_DIR=<dir with i001..i010/cube.txt>
//        MAKEFUN_OUTPUT_DIR=<dir> node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Faces U R F D L B. Corners URF UFL ULB UBR DFR DLF DBL DRB (0..7).
// Edges UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
// A cube is cp/co (corners) and ep/eo (edges). A quarter turn of face f
// sends the cubie at position CP[f][i] to position i, adding CO[f][i]
// (mod 3) to its twist, and likewise for the edges (mod 2).

const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

const FACES = 'URFDLB';
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet indices (Kociemba order: U R F D L B, nine each, row by row).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function solvedCube(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

/** Apply one quarter turn of face f to the cubie arrays, in place. */
function turnFace(c: Cubie, f: number): void {
  const cp = c.cp, co = c.co, ep = c.ep, eo = c.eo;
  const ncp = new Array(8), nco = new Array(8), nep = new Array(12), neo = new Array(12);
  for (let i = 0; i < 8; i++) {
    ncp[i] = cp[CP[f][i]];
    nco[i] = (co[CP[f][i]] + CO[f][i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    nep[i] = ep[EP[f][i]];
    neo[i] = (eo[EP[f][i]] + EO[f][i]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

/** Apply move m (face*3+power: 0 quarter, 1 half, 2 counter-quarter). */
function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) turnFace(c, f);
}

function toFacelets(c: Cubie): string {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++)
    for (let n = 0; n < 3; n++)
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++)
    for (let n = 0; n < 2; n++)
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

/** The cube a 54-letter facelet string names, or null when it names none. */
function fromFacelets(s: string): Cubie | null {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  if (toFacelets(c) !== s) return null;
  return c;
}

// ---------------------------------------------------------------- coordinates
const cnk = (n: number, k: number): number => {
  if (n < k || k < 0) return 0;
  if (k > n - k) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i > n - k; i--, j++) s = (s * i) / j;
  return s;
};
const fact = (n: number): number => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};

/**
 * A coordinate for the cubies [start..end] among nAll slots.
 * index = comb * k! + lehmer, where comb is the combinatorial rank of the
 * set of slots they occupy (counted from the end when fromEnd, so that the
 * slice edges sitting in the slice have rank 0), and lehmer is the
 * factorial-number-system rank of their order in slot order.
 */
class PermCoord {
  readonly k: number;
  readonly nAll: number;
  readonly size: number;
  readonly isCorner: boolean;
  readonly start: number;
  readonly end: number;
  readonly fromEnd: boolean;
  constructor(isCorner: boolean, start: number, end: number, fromEnd: boolean) {
    this.isCorner = isCorner;
    this.start = start;
    this.end = end;
    this.fromEnd = fromEnd;
    this.k = end - start + 1;
    this.nAll = isCorner ? 8 : 12;
    this.size = cnk(this.nAll, this.k) * fact(this.k);
  }

  get(perm: number[]): number {
    const k = this.k;
    const our = new Array(k);
    let a = 0, x = 0;
    if (this.fromEnd) {
      for (let j = this.nAll - 1; j >= 0; j--) {
        const p = perm[j];
        if (p >= this.start && p <= this.end) {
          a += cnk(this.nAll - 1 - j, x + 1);
          our[k - 1 - x] = p;
          x++;
        }
      }
    } else {
      for (let j = 0; j < this.nAll; j++) {
        const p = perm[j];
        if (p >= this.start && p <= this.end) {
          a += cnk(j, x + 1);
          our[x] = p;
          x++;
        }
      }
    }
    // Lehmer code of `our` over the values start..end.
    let b = 0;
    const used = new Array(k).fill(false);
    for (let i = 0; i < k; i++) {
      const v = our[i] - this.start;
      let cnt = 0;
      for (let u = 0; u < v; u++) if (!used[u]) cnt++;
      used[v] = true;
      b = b * (k - i) + cnt;
    }
    return a * fact(k) + b;
  }

  set(index: number, perm: number[]): void {
    const k = this.k;
    const fk = fact(k);
    let a = (index / fk) | 0;
    let b = index % fk;
    // Decode the order (factorial number system) into `our`, in increasing
    // slot order.
    const our = new Array(k);
    const avail = Array.from({ length: k }, (_, i) => i + this.start);
    for (let i = 0; i < k; i++) {
      const f = fact(k - 1 - i);
      const c = (b / f) | 0;
      b %= f;
      our[i] = avail.splice(c, 1)[0];
    }
    // Place the cubies into their slots (combinatorial number system).
    for (let j = 0; j < this.nAll; j++) perm[j] = -1;
    if (this.fromEnd) {
      // Slots chosen from the low end upward, rank counted from the end:
      // the i-th smallest slot takes our[i].
      let x = k - 1;
      for (let j = 0; j < this.nAll && x >= 0; j++) {
        const c = cnk(this.nAll - 1 - j, x + 1);
        if (a - c >= 0) {
          perm[j] = our[k - 1 - x];
          a -= c;
          x--;
        }
      }
    } else {
      const slots = new Array(k);
      let rem = a;
      for (let i = k - 1; i >= 0; i--) {
        let p = i === k - 1 ? this.nAll - 1 : slots[i + 1] - 1;
        while (cnk(p, i + 1) > rem) p--;
        slots[i] = p;
        rem -= cnk(p, i + 1);
      }
      for (let i = 0; i < k; i++) perm[slots[i]] = our[i];
    }
  }
}

const twistGet = (co: number[]): number => {
  let v = 0;
  for (let i = 0; i <= 6; i++) v = 3 * v + co[i];
  return v;
};
const twistSet = (v: number, co: number[]): void => {
  let parity = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = v % 3;
    parity += co[i];
    v = (v / 3) | 0;
  }
  co[7] = (3 - (parity % 3)) % 3;
};
const flipGet = (eo: number[]): number => {
  let v = 0;
  for (let i = 0; i <= 10; i++) v = 2 * v + eo[i];
  return v;
};
const flipSet = (v: number, eo: number[]): void => {
  let parity = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = v % 2;
    parity += eo[i];
    v = (v / 2) | 0;
  }
  eo[11] = (2 - (parity % 2)) % 2;
};

const cornerParity = (cp: number[]): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--)
    for (let j = i - 1; j >= 0; j--) if (cp[j] > cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;

const COORD = {
  twist: { get: (c: Cubie) => twistGet(c.co), set: (c: Cubie, v: number) => twistSet(v, c.co) },
  flip: { get: (c: Cubie) => flipGet(c.eo), set: (c: Cubie, v: number) => flipSet(v, c.eo) },
  FRtoBR: new PermCoord(false, 8, 11, true),
  URFtoDLF: new PermCoord(true, 0, 5, false),
  URtoDF: new PermCoord(false, 0, 5, false),
  URtoUL: new PermCoord(false, 0, 2, false),
  UBtoDF: new PermCoord(false, 3, 5, false),
};

interface Tables {
  twist: Int32Array;
  flip: Int32Array;
  FRtoBR: Int32Array;
  URFtoDLF: Int32Array;
  URtoDF: Int32Array;
  URtoUL: Int32Array;
  UBtoDF: Int32Array;
  merge: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  sliceURFtoDLFParity: Uint8Array;
  sliceURtoDFParity: Uint8Array;
}

/** Move table for one coordinate: table[i*18+m] = coordinate after move m. */
function moveTable(
  coord: { get: (c: Cubie) => number; set: (c: Cubie, v: number) => void } | PermCoord,
  size: number,
  isCorner: boolean,
): Int32Array {
  const table = new Int32Array(size * 18);
  const c = solvedCube();
  const isPerm = coord instanceof PermCoord;
  const get = isPerm
    ? (cu: Cubie) => (coord as PermCoord).get(isCorner ? cu.cp : cu.ep)
    : (coord as { get: (c: Cubie) => number }).get;
  const set = isPerm
    ? (cu: Cubie, v: number) => {
        const p = isCorner ? cu.cp : cu.ep;
        for (let i = 0; i < p.length; i++) p[i] = -1;
        (coord as PermCoord).set(v, p);
      }
    : (coord as { set: (c: Cubie, v: number) => void }).set;
  for (let i = 0; i < size; i++) {
    set(c, i);
    for (let f = 0; f < 6; f++) {
      for (let k = 0; k < 3; k++) {
        turnFace(c, f);
        table[i * 18 + f * 3 + k] = get(c);
      }
      turnFace(c, f);
    }
  }
  return table;
}

/** Breadth-first pruning table: table[i] = moves to reach 0. */
function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i];
    for (const m of moves) {
      const j = next(i, m);
      if (j >= 0 && j < size && table[j] === 255) {
        table[j] = d + 1;
        queue[tail++] = j;
      }
    }
  }
  return table;
}

function buildTables(): Tables {
  const T = {} as Tables;
  T.twist = moveTable(COORD.twist, N_TWIST, true);
  T.flip = moveTable(COORD.flip, N_FLIP, false);
  T.FRtoBR = moveTable(COORD.FRtoBR, N_FRtoBR, false);
  T.URFtoDLF = moveTable(COORD.URFtoDLF, N_URFtoDLF, true);
  T.URtoDF = moveTable(COORD.URtoDF, N_URtoDF, false);
  T.URtoUL = moveTable(COORD.URtoUL, N_URtoUL, false);
  T.UBtoDF = moveTable(COORD.UBtoDF, N_UBtoDF, false);

  // Merge table: (URtoUL, UBtoDF) -> URtoDF, valid in the phase-1 subgroup
  // where those indices are below 336.
  T.merge = new Int32Array(336 * 336);
  const a = solvedCube();
  const b = solvedCube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      for (let i = 0; i < 12; i++) { a.ep[i] = -1; b.ep[i] = -1; }
      COORD.URtoUL.set(x, a.ep);
      COORD.UBtoDF.set(y, b.ep);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { bad = true; break; }
          b.ep[i] = a.ep[i];
        }
      }
      T.merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b.ep);
    }
  }

  const all = Array.from({ length: 18 }, (_, m) => m);
  T.sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const twist = (i / N_SLICE1) | 0;
    return T.twist[twist * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  T.sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const flip = (i / N_SLICE1) | 0;
    return T.flip[flip * 18 + m] * N_SLICE1 + ((T.FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  // Phase 2's moves: U U2 U' R2 F2 D D2 D' L2 B2.
  const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
  const parityAfter = (parity: number, m: number): number => parity ^ (m % 3 === 1 ? 0 : 1);
  T.sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URFtoDLF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + parityAfter(parity, m);
  });
  T.sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (T.URtoDF[c * 18 + m] * N_SLICE2 + T.FRtoBR[slice * 18 + m]) * 2 + parityAfter(parity, m);
  });
  return T;
}

// ---------------------------------------------------------------- search
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face `last` (6 = none): no face twice in a
 * row, and opposite faces only in the order U D, R L, F B. */
function nextMoves(last: number, moves: number[]): Int8Array {
  const out: number[] = [];
  for (const m of moves) {
    const f = (m / 3) | 0;
    if (last === 6 || (f !== last && f !== last - 3)) out.push(m);
  }
  return Int8Array.from(out);
}
const NEXT1 = Array.from({ length: 7 }, (_, last) =>
  nextMoves(last, Array.from({ length: 18 }, (_, m) => m)));
const NEXT2 = Array.from({ length: 7 }, (_, last) => nextMoves(last, MOVES2));

const PER_CUBE_NODES = 25_000_000;
const FIRST_MAX = 24;

function solveCube(cube: Cubie, T: Tables, nodeBudget: number): number[] {
  const flip0 = flipGet(cube.eo);
  const twist0 = twistGet(cube.co);
  const frtobr0 = COORD.FRtoBR.get(cube.ep);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube.cp);
  const urftodlf0 = COORD.URFtoDLF.get(cube.cp);
  const urtoul0 = COORD.URtoUL.get(cube.ep);
  const ubtodf0 = COORD.UBtoDF.get(cube.ep);

  const path = new Int8Array(32);
  let best: number[] | null = null;
  let bestLen = FIRST_MAX + 1;
  let spent = 0;
  let stop = false;
  let firstOnly = true;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(T.sliceFlip[N_SLICE1 * flip + slice], T.sliceTwist[N_SLICE1 * twist + slice]);
  const dist2 = (urtodf: number, urftodlf: number, frtobr: number, parity: number): number =>
    Math.max(
      T.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity],
    );
  const parityAfter = (parity: number, m: number): number => parity ^ (m % 3 === 1 ? 0 : 1);

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (++spent > nodeBudget) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, T.URtoDF[urtodf * 18 + m], T.URFtoDLF[urftodlf * 18 + m], T.FRtoBR[frtobr * 18 + m], parityAfter(parity, m), (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = parityAfter(parity, m);
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (firstOnly) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, T.flip[flip * 18 + m], T.twist[twist * 18 + m], (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  // Pass 1: any solution of at most FIRST_MAX moves, stop at the first.
  firstOnly = true;
  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  // Pass 2: keep improving inside the node budget. Phase 1 never needs
  // more than 12 moves to reach the subgroup, so cap d1 there and spend the
  // budget where shorter totals live.
  if (best !== null) {
    stop = false;
    firstOnly = false;
    for (let d1 = 0; d1 <= 12 && d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  }
  return best ?? [];
}

// ---------------------------------------------------------------- driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const t0 = Date.now();
const T = buildTables();
const initMs = Date.now() - t0;
const ids = readdirSync(I).sort();
let totalMs = 0;
for (const id of ids) {
  const s = Date.now();
  const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube, T, PER_CUBE_NODES);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  const ms = Date.now() - s;
  totalMs += ms;
  console.log(`${id}: ${moves.length} moves, ${ms} ms`);
}
console.log(`tables ${initMs} ms, solve ${totalMs} ms, total ${Date.now() - t0} ms`);
