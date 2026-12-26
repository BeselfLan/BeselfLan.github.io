// The two loop bodies of loops.ts as text, for the window. loops.test.ts fails
// when a line here differs from the source that runs. `swapped` marks the two
// lines that traded places.

export interface CodeLine {
  text: string;
  swapped?: true;
}

export const CODE: Record<"original" | "swapped", readonly CodeLine[]> = {
  original: [
    { text: "for (let o = 0; o < OC; o++) {", swapped: true },
    { text: "  let sum = 0;" },
    { text: "  for (let c = 0; c < C; c++) {", swapped: true },
    { text: "    sum += x[t * C + c] * W[c * OC + o];" },
    { text: "  }" },
    { text: "  out[t * OC + o] = sum + b[o];" },
    { text: "}" },
  ],
  swapped: [
    { text: "for (let o = 0; o < OC; o++) {" },
    { text: "  out[t * OC + o] = b[o];" },
    { text: "}" },
    { text: "for (let c = 0; c < C; c++) {", swapped: true },
    { text: "  for (let o = 0; o < OC; o++) {", swapped: true },
    { text: "    out[t * OC + o] += x[t * C + c] * W[c * OC + o];" },
    { text: "  }" },
    { text: "}" },
  ],
};
