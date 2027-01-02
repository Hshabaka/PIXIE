// PIXIE tools: Theme gate. Proves, from the stylesheet itself:
// every accent meets WCAG AA (4.5:1) as text/icon/focus and as a
// background under its on-accent text, on every surface; text and
// muted meet AA on every surface background; no --pixie-* token
// is defined but never used; accent/surface swatches read the
// ramp tokens instead of restating hex; density, spacing and
// zoom variants exist and reach layout rules. Pure text analysis
// so tests can seed each failure. tools/check.mjs runs this.

const BACKGROUNDS = [
  '--pixie-bg', '--pixie-surface', '--pixie-surface-raised',
  '--pixie-sidebar-surface', '--pixie-settings-panel-bg',
  '--pixie-settings-row-bg', '--pixie-settings-selected-bg',
  '--pixie-settings-pill-bg',
];

function blockVars(css, selectorPattern) {
  const vars = {};
  for (const match of css.matchAll(selectorPattern)) {
    for (const decl of match[1].matchAll(/(--pixie-[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
      vars[decl[1]] = decl[2].trim();
    }
  }
  return vars;
}
function resolve(vars, name, seen = new Set()) {
  const value = vars[name];
  if (!value || seen.has(name)) return null;
  const ref = /^var\((--pixie-[a-z0-9-]+)\)$/.exec(value);
  return ref ? resolve(vars, ref[1], new Set([...seen, name])) : value;
}
function luminance(hex) {
  const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
export function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

export function analyzeTheme(css, { accents = [], surfaces = [] } = {}) {
  const problems = [];
  const add = (detail) => problems.push(`theme: ${detail}`);
  // Base :root blocks (the first holds most tokens; a later :root
  // holds nav tokens). Attribute blocks are handled per surface.
  const base = blockVars(css, /(?:^|\n):root\s*\{([^}]*)\}/g);
  const surfaceVars = (surface) => {
    const own = blockVars(css, new RegExp(
      `:root\\[data-theme-surface="${surface}"\\](?:\\s*,\\s*:root\\[data-theme-surface="[a-z]+"\\])?\\s*\\{([^}]*)\\}`, 'g'));
    const shared = blockVars(css, new RegExp(
      `:root\\[data-theme-surface="[a-z]+"\\]\\s*,\\s*:root\\[data-theme-surface="${surface}"\\]\\s*\\{([^}]*)\\}`, 'g'));
    return { ...base, ...shared, ...own };
  };
  for (const surface of surfaces) {
    const vars = surfaceVars(surface);
    const backgrounds = BACKGROUNDS
      .map((name) => [name, resolve(vars, name)])
      .filter(([, value]) => /^#[0-9a-f]{6}$/i.test(value ?? ''));
    if (backgrounds.length < BACKGROUNDS.length) {
      add(`surface ${surface} does not resolve every background token`);
    }
    for (const foreground of ['--pixie-text', '--pixie-muted']) {
      const color = resolve(vars, foreground);
      for (const [name, bg] of backgrounds) {
        if (color && contrastRatio(color, bg) < 4.5) {
          add(`${foreground} on ${name} (${surface}) is ${contrastRatio(color, bg).toFixed(2)}:1, below WCAG AA 4.5:1`);
        }
      }
    }
    const onAccent = resolve(vars, '--pixie-on-accent');
    for (const accent of accents) {
      const color = resolve(vars, `--pixie-accent-${accent}`);
      if (!color) { add(`accent ${accent} has no ramp token`); continue; }
      for (const [name, bg] of backgrounds) {
        const ratio = contrastRatio(color, bg);
        if (ratio < 4.5) {
          add(`accent ${accent} text/icon/focus on ${name} (${surface}) is ${ratio.toFixed(2)}:1, below WCAG AA 4.5:1`);
        }
      }
      if (onAccent && contrastRatio(onAccent, color) < 4.5) {
        add(`on-accent text on accent ${accent} (${surface}) is ${contrastRatio(onAccent, color).toFixed(2)}:1, below WCAG AA 4.5:1`);
      }
      if (!css.includes(`[data-theme-accent="${accent}"] { --pixie-accent: var(--pixie-accent-${accent}); }`)) {
        add(`accent ${accent} selector does not read its ramp token`);
      }
      if (!css.includes(`[data-theme-swatch="${accent}"] { --tag-color: var(--pixie-accent-${accent}); }`)) {
        add(`accent ${accent} swatch does not read its ramp token`);
      }
    }
    if (!css.includes(`[data-theme-swatch="${surface}"] { --tag-color: var(--pixie-surface-${surface}); }`)) {
      add(`surface ${surface} swatch does not read its ramp token`);
    }
  }
  // No dead tokens: every defined --pixie-* is read somewhere.
  const defined = new Set([...css.matchAll(/(--pixie-[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  for (const token of defined) {
    if (!css.includes(`var(${token})`) && !css.includes(`var(${token},`)) {
      add(`token ${token} is defined but never used`);
    }
  }
  // Density/spacing/zoom must change layout, not just exist.
  const densityPads = ['compact', 'roomy', 'airy'].map((density) => {
    const vars = blockVars(css, new RegExp(
      `:root\\[data-theme-density="${density}"\\]\\s*\\{([^}]*)\\}`, 'g'));
    return vars['--pixie-row-pad-y'];
  });
  if (new Set([base['--pixie-row-pad-y'], ...densityPads]).size !== 4) {
    add('density steps do not each set a distinct row padding');
  }
  if (!/\.home-line \{[^}]*padding: var\(--pixie-row-pad-y\)/.test(css)) {
    add('density row padding does not reach Home lines');
  }
  if (!/\.sb-row \{[^}]*min-height: var\(--pixie-nav-row\)/.test(css)) {
    add('density nav row does not reach sidebar rows');
  }
  for (const spacing of ['tight', 'relaxed', 'loose']) {
    if (!css.includes(`[data-theme-spacing="${spacing}"] { --pixie-line-height:`)) {
      add(`spacing ${spacing} sets no line height`);
    }
  }
  if (!/(?:^|\n)p \{[^}]*line-height: var\(--pixie-line-height\)/.test(css)
    || !/\.page-body \{[^}]*line-height: var\(--pixie-line-height\)/.test(css)) {
    add('spacing line height does not reach prose and page body');
  }
  for (const zoom of [85, 90, 95, 105, 110, 115, 120]) {
    if (!css.includes(`[data-theme-zoom="${zoom}"] { font-size: ${zoom}%; }`)) {
      add(`zoom ${zoom} sets no root font size`);
    }
  }
  return problems.sort();
}
