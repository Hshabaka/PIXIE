// PIXIE tools: enforced QA/QC pull-request gate. Runs inside
// the required CI check on every pull request: PR body clauses,
// accompanying test/changelog/version, registry movement, and
// anti-tamper rules for the enforcement chain itself. A
// forgetful AI cannot merge past a red required check.
const PRODUCTION = /^(app|core|data|features|ui|theme|assets)\/|^index\.html$|^service-worker\.js$|^manifest\.webmanifest$|^(auth|dropbox)-redirect\.html$/;
const ENFORCEMENT = /^tools\/(check|mitigation-gate|pr-gate|spec-registry|contracts)\.mjs$|^\.github\/|^package\.json$|^docs\/(MITIGATION-PLAN|QA-QC)\.md$|^AGENTS\.md$/;
const SOURCE = /\.(mjs|js|css|html)$/;
export const QA_QC_LABELS = Object.freeze(["`npm run verify` green", "Registry, structure, placement, and file responsibility reviewed; every part in its file", "Icons only in the single icon registry; visuals only in Theme", "No duplication, dead code, stacked styling, or false static state", "`SPEC.md` registry updated in this change", "Function registry and contracts regenerated in this change", "`CHANGELOG.md` updated and version bumped in this change", "Accompanying test added/adjusted; regression test for any bug fix", "Seeded guard proves any new check can fail", "Sync/delete/account safety and request budgets re-verified or N/A with reason", "Laptop, mobile, and small-mobile E2E checked or N/A with reason", "Design sample-vs-live image comparison attached or N/A with reason", "Empty, error, offline, and conflict states checked or N/A with reason", "Accessibility: names, focus, contrast, touch targets checked or N/A with reason", "Line-by-line review done; findings and fixes listed below", "What this replaces is removed in this change", "One layer named; multi-layer scope approved in DECISIONS.md if applicable", "Mitigation classification (M01-M17) named; unknown case", "Existing responsibility/literal/selector/state searched", "Sibling sweep done; seeded guard added for any new failure", "Evidence level stated: simulation / local / live"]);

function versionParts(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? ''));
  return match ? match.slice(1).map(Number) : null;
}
export function versionGreater(head, base) {
  const a = versionParts(head);
  const b = versionParts(base);
  if (!a || !b) return false;
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}
function field(body, label) {
  const match = body.match(new RegExp(`^[-*]?\\s*${label}:\\s*(.+)$`, 'im'));
  return match?.[1]?.trim() ?? '';
}
// A push to the live branch must be a merged pull request, never
// a direct push that skipped the PR gate. GitHub merge commits
// say "Merge pull request #N"; squash merges end "(#N)".
export function analyzePush({ ref = '', message = '' } = {}) {
  if (ref !== 'refs/heads/live-0.6.57') return [];
  const firstLine = String(message).split('\n')[0];
  if (/^Merge pull request #\d+\b/.test(firstLine) || /\(#\d+\)\s*$/.test(firstLine)) return [];
  return ['direct push to live-0.6.57 without a merged pull request: '
    + 'the QA/QC PR gate was bypassed (owner ruleset should also block this)'];
}

export function analyzePr({ body = '', changed = [], baseVersion = '', headVersion = '' }) {
  const problems = [];
  const text = String(body ?? '');
  if (!text.trim()) problems.push('PR body is empty: QA/QC clauses are mandatory');
  const whatChanged = text.split(/^##\s+What changed\s*$/im)[1]?.split(/^##\s+/m)[0]?.trim() ?? '';
  if (whatChanged.length < 10) problems.push('PR body: "What changed" section is empty');
  for (const label of ['What looks/behaves different', 'What else changes with it', 'What must not change']) {
    if (field(text, label.replace(/\//g, '\\/')).length < 3) {
      problems.push(`PR body: impact field "${label}" is empty`);
    }
  }
  if (!/^[-*]?\s*Mitigation:\s*M(?:0[1-9]|1[0-7])\b/im.test(text)) {
    problems.push('PR body: mitigation classification M01-M17 is missing');
  }
  if (!/^[-*]?\s*Evidence:\s*(simulation|local|live)\b/im.test(text)) {
    problems.push('PR body: "Evidence: simulation|local|live" line is missing');
  }
  const boxes = [...text.matchAll(/^\s*[-*]\s*\[( |x|X)\]\s*(.+)$/gm)];
  for (const required of QA_QC_LABELS) {
    const box = boxes.find(([, , label]) => label.trim().startsWith(required));
    if (!box) {
      problems.push(`PR body: canonical QA/QC clause missing: ${required}`);
    } else if (box[1] === ' ' && !/N\/A:\s*\S.{2,}/.test(box[2])) {
      problems.push(`PR body: unchecked QA/QC box without N/A reason: ${required}`);
    }
  }
  // Self-attestation is checked against the diff: a ticked box
  // claiming a file moved must name a file that actually moved,
  // and the verify box can never be N/A (CI itself runs it).
  const boxState = (label) => {
    const box = boxes.find(([, , text2]) => text2.trim().startsWith(label));
    if (!box) return 'missing';
    if (box[1] !== ' ') return 'checked';
    return /N\/A:\s*\S.{2,}/.test(box[2]) ? 'na' : 'unchecked';
  };
  const changedPaths = changed.map((entry) => entry.path);
  const claims = [
    [QA_QC_LABELS[4], changedPaths.includes('SPEC.md'), 'SPEC.md'],
    [QA_QC_LABELS[5], changedPaths.includes('docs/FUNCTION-REGISTRY.md')
      && changedPaths.includes('docs/contracts.json'), 'function registry and contracts'],
    [QA_QC_LABELS[6], changedPaths.includes('CHANGELOG.md')
      && versionGreater(headVersion, baseVersion), 'CHANGELOG.md and a version bump'],
    [QA_QC_LABELS[7], changedPaths.some((path) => path.startsWith('tests/')), 'an accompanying test'],
  ];
  for (const [label, holds, what] of claims) {
    if (boxState(label) === 'checked' && !holds) {
      problems.push(`PR body claims "${label}" but the diff has no ${what}`);
    }
  }
  if (boxState(QA_QC_LABELS[0]) === 'na') {
    problems.push('PR body marks "`npm run verify` green" N/A: CI runs it on every PR, it is never N/A');
  }
  if (changedPaths.some((path) => ENFORCEMENT.test(path))
    && boxState(QA_QC_LABELS[8]) !== 'checked') {
    problems.push('enforcement-chain change without the seeded-guard box checked: '
      + 'a new or changed guard must be proven to fail');
  }
  if (/Mitigation:\s*M15\b/.test(text)) {
    for (const label of ['Unknown provisional', 'Why existing categories do not cover it',
      'Root cause', 'Sibling sweep', 'Permanent guard', 'Promote or fold',
      'Live confirmation remaining']) {
      if (field(text, label).length < 3) {
        problems.push(`PR body: M15 unknown-case field missing: ${label}`);
      }
    }
  }
  if (new RegExp('mitigation-' + 'waiver:').test(text)
      && !/Waiver decision:\s*docs\/DECISIONS\.md\s+\S+/.test(text)) {
    problems.push('PR body: waiver without matching DECISIONS.md reference');
  }
  const paths = changed.map((entry) => entry.path);
  const has = (pattern) => paths.some((path) => pattern.test(path));
  const production = changed.filter((entry) => PRODUCTION.test(entry.path));
  if (production.length) {
    if (!has(/^tests\//)) problems.push('production change without an accompanying test change');
    if (!paths.includes('CHANGELOG.md')) problems.push('production change without CHANGELOG.md update');
    if (!versionGreater(headVersion, baseVersion)) {
      problems.push(`production change without version bump (${baseVersion} -> ${headVersion})`);
    }
    if (production.some((entry) => entry.path.endsWith('.mjs'))) {
      if (!paths.includes('docs/FUNCTION-REGISTRY.md')) problems.push('source change without function registry update');
      if (!paths.includes('docs/contracts.json')) problems.push('source change without contracts update');
    }
    const addedOrDeleted = production.some((entry) => entry.status !== 'M' && SOURCE.test(entry.path));
    if (addedOrDeleted && !paths.includes('SPEC.md')) {
      problems.push('added/deleted source file without SPEC.md registry update');
    }
  }
  const enforcement = changed.filter((entry) => ENFORCEMENT.test(entry.path));
  if (enforcement.length) {
    if (!paths.includes('docs/DECISIONS.md')) {
      problems.push('enforcement-chain change without a DECISIONS.md entry');
    }
    if (!/^[-*]?\s*Gate change:\s*(?!N\/A\b)\S.{2,}/im.test(text)) {
      problems.push('enforcement-chain change without a "Gate change:" line in the PR body');
    }
    const realProduction = production.filter((entry) => entry.path !== 'app/app-version.mjs'
      && entry.path !== 'service-worker.js');
    if (realProduction.length && !/^[-*]?\s*Gate change approved:\s*(?!N\/A\b)\S.{2,}/im.test(text)) {
      problems.push('enforcement and production code in one PR without "Gate change approved:" record');
    }
  }
  return problems;
}
