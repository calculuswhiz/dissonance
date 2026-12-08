// Colours for drawing on canvases, which can't read the stylesheet's variables. The named ones
// match styles.css :root (--bg, --text, --gold, --mint, --warm); the greys are the canvases' own.
//
// - COLOURS: [red, green, blue] (0–255) by name
// - colourAlpha: one of them as a CSS colour string, optionally see-through
// - colourMix: a blend of two of them

export const COLOURS = {
  bg: [9, 11, 15], // --bg
  text: [221, 226, 236], // --text
  bright: [233, 236, 243], // hover readouts on the instrument editor's plots
  panel2: [20, 24, 33], // --panel-2
  gold: [255, 209, 107], // --gold: just ratios, minima, the pin
  mint: [107, 246, 214], // --mint
  amber: [255, 177, 90], // off-harmonic partials; high partials on the envelope graph
  pick: [90, 169, 255], // the picked partial: not mint, amber or white
  warm: [255, 143, 90], // --warm
  white: [255, 255, 255], // the cursor
  axis: [160, 172, 196], // axis numbers
  grid: [140, 150, 175], // grid and reference lines
  violet: [120, 80, 190], // the middle of the roughness gradient
};

// colourAlpha(COLOURS.gold, 0.55) → 'rgba(255,209,107,0.55)'
export const colourAlpha = (colour, alpha = 1) => `rgba(${colour.join(',')},${alpha})`;

// colourMix(COLOURS.mint, COLOURS.amber, 0.25): a quarter of the way from mint to amber
export const colourMix = (from, to, amount) => from.map((channel, i) => Math.round(channel + (to[i] - channel) * amount));
