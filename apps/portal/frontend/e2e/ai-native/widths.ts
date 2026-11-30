/** The three desktop widths the guide and the handoff name (`H:1390-1396`, UXB-T015). */
export const WIDTHS = [
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1680, height: 1050 },
] as const;

export type Width = (typeof WIDTHS)[number];

export const widthLabel = (w: Width): string => `${w.width}x${w.height}`;
