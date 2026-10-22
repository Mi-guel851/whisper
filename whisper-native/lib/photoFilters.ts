/**
 * Real colour filters for the chat photo editor, expressed as SVG
 * feColorMatrix 4x5 matrices (the 20 numbers are row-major: each output
 * channel is a linear combination of R, G, B, A plus an offset).
 *
 * These are applied twice from the same definition — in the live preview
 * (react-native-svg over the canvas image) and in the baked file the send
 * path uploads (react-native-view-shot captures the same rendered tree),
 * so what the sender sees is literally what gets sent. No fake swatches:
 * a filter that does not change pixels does not ship.
 */

export type PhotoFilter = {
  id: string;
  name: string;
  /** 20 numbers, row-major 4x5 matrix. */
  values: readonly number[];
};

const IDENTITY: readonly number[] = [
  1, 0, 0, 0, 0,
  0, 1, 0, 0, 0,
  0, 0, 1, 0, 0,
  0, 0, 0, 1, 0,
];

/** Rec. 601 luma rows, repeated: a true grayscale. */
export function grayscaleMatrix(): number[] {
  return [
    0.299, 0.587, 0.114, 0, 0,
    0.299, 0.587, 0.114, 0, 0,
    0.299, 0.587, 0.114, 0, 0,
    0, 0, 0, 1, 0,
  ];
}

/** The standard SVG saturation matrix for factor `s` (1 = unchanged). */
export function saturateMatrix(s: number): number[] {
  return [
    0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0, 0,
    0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s, 0, 0,
    0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s, 0, 0,
    0, 0, 0, 1, 0,
  ];
}

/** Scales each channel around mid-gray: out = c * in + (1 - c) / 2. */
function contrastMatrix(c: number): number[] {
  const offset = (1 - c) / 2;
  return [
    c, 0, 0, 0, offset,
    0, c, 0, 0, offset,
    0, 0, c, 0, offset,
    0, 0, 0, 1, 0,
  ];
}

/** Row-wise composition: apply `b` first, then `a` (matrix product a·b). */
export function composeMatrices(a: readonly number[], b: readonly number[]): number[] {
  const out = new Array<number>(20).fill(0);
  for (let row = 0; row < 4; row += 1) {
    for (let col = 0; col < 5; col += 1) {
      if (col === 4) {
        out[row * 5 + 4] = a[row * 5] * b[4] + a[row * 5 + 1] * b[9] + a[row * 5 + 2] * b[14] + a[row * 5 + 3] * b[19] + a[row * 5 + 4];
      } else {
        out[row * 5 + col] =
          a[row * 5] * b[col] + a[row * 5 + 1] * b[5 + col] + a[row * 5 + 2] * b[10 + col] + a[row * 5 + 3] * b[15 + col];
      }
    }
  }
  return out;
}

const SEPIA: readonly number[] = [
  0.393, 0.769, 0.189, 0, 0,
  0.349, 0.686, 0.168, 0, 0,
  0.272, 0.534, 0.131, 0, 0,
  0, 0, 0, 1, 0,
];

export const PHOTO_FILTERS: readonly PhotoFilter[] = [
  { id: "none", name: "Original", values: IDENTITY },
  { id: "mono", name: "Mono", values: grayscaleMatrix() },
  { id: "noir", name: "Noir", values: composeMatrices(contrastMatrix(1.3), grayscaleMatrix()) },
  { id: "sepia", name: "Sepia", values: SEPIA },
  { id: "vivid", name: "Vivid", values: saturateMatrix(1.55) },
  { id: "fade", name: "Fade", values: composeMatrices(contrastMatrix(0.88), saturateMatrix(0.72)) },
  {
    id: "cool",
    name: "Cool",
    values: [
      0.9, 0, 0, 0, 0,
      0, 1.0, 0, 0, 0,
      0, 0, 1.14, 0, 0.02,
      0, 0, 0, 1, 0,
    ],
  },
  {
    id: "warm",
    name: "Warm",
    values: [
      1.13, 0, 0, 0, 0.02,
      0, 1.02, 0, 0, 0,
      0, 0, 0.87, 0, 0,
      0, 0, 0, 1, 0,
    ],
  },
];

export function photoFilterById(id: string): PhotoFilter {
  return PHOTO_FILTERS.find((filter) => filter.id === id) ?? PHOTO_FILTERS[0];
}

/** The `values` attribute string react-native-svg expects. */
export function filterMatrixString(id: string): string {
  return photoFilterById(id).values.join(" ");
}
