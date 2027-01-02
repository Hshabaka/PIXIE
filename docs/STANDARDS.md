# PIXIE — Engineering standards (binding)

> **Mandatory quality gate (non-negotiable).** No update of any
> kind — code, documentation, design, configuration, or process —
> is complete, mergeable, or publishable until all of the
> following are true in the same change: `npm run verify` is green
> (test suite + publish gate), the QA/QC gates in
> `docs/QA-QC.md` are passed or marked N/A with a reason, and
> `SPEC.md` / `CHANGELOG.md` are updated to match. There are no
> silent skips. The only exception is a dated entry in
> `docs/DECISIONS.md` stating the reason, the exact scope, a
> compensating check, and an expiry date; an expired exception
> blocks the update until renewed or closed. Weakening this gate
> itself follows the same rule and additionally requires explicit
> product approval.


These standards bind every change and every maintainer, human or
agent, for the life of the product. They sit alongside
[`QA-QC.md`](QA-QC.md): QA/QC governs *how a change is made*;
this document governs *what must always remain true*. A change that
violates a standard here does not publish, however small it is.
Weakening a standard requires a dated entry in
[`DECISIONS.md`](DECISIONS.md) and explicit product approval —
never a quiet edit.

Design horizon: **ten years** of safe, simple maintenance. Every
standard below exists to protect that horizon or the user's data.

---

## 1. Security

- **No secrets in the repository, ever.** No tokens, passwords,
  private keys, client secrets, or personal data in code, docs,
  tests, fixtures, or commit history. If a secret is ever committed,
  treat it as compromised: revoke/rotate it first, then clean.
- **Least privilege.** Request the narrowest permission that works.
  Storage access is limited to PIXIE's own OneDrive app folder
  (`Files.ReadWrite.AppFolder`) and, for the one-way backup mirror,
  its scoped Dropbox app folder (public app key only, never a
  secret); the app must never see the rest of either drive. Hosting
  stays on free GitHub Pages with its shared-origin boundary, and a
  different account quarantines local state. Any widening of scope
  is a product decision recorded in `DECISIONS.md` first.
- **Automated secret scan.** `tools/check.mjs` scans every
  repository file for common secret patterns (private keys, cloud
  and source-host tokens, bearer tokens, credential assignments)
  and blocks publish on any hit. A false positive is resolved by
  removing the pattern from the text, never by weakening the scan
  without a `DECISIONS.md` entry.
- **Tokens live on the device only**, in platform-appropriate
  storage, never in data files, exported HTML, logs, or URLs.
- **Synthetic data only** in tests and fixtures. Real user data
  never enters the repository in any form.

## 2. Releases

- **Clear version numbering.** Semantic versioning
  (`MAJOR.MINOR.PATCH`): MAJOR for breaking data or behaviour
  changes, MINOR for new capability, PATCH for fixes. The version
  is recorded in `package.json`, `app/app-version.mjs`, and the
  service-worker cache name, and the gate enforces exact equality;
  Android/local HTML do not report a version yet (last surfaces).
- **No publish without the release checklist:**
  1. `npm test` and `npm run check` green on the exact source
     being published.
  2. QA/QC gates in [`QA-QC.md`](QA-QC.md) passed and recorded.
  3. `CHANGELOG.md` entry for the release, version bumped.
  4. **Snapshot proof passed** (see §3): creation, coverage, and
     readback verified; restore-from-snapshot test required once
     restore exists (recorded exception until then).
  5. Versioned shell cache matching package/app version, so no
     surface can serve a stale build after publish.
  6. Rollback path named: previous version identifiable and
     restorable without touching user data.
- A release that cannot pass the checklist is delayed, not shipped
  with exceptions noted afterwards.

## 3. Data

- **Existing data is never broken.** Any change to the page shape
  requires: a numbered schema version bump, a migration that
  upgrades old files **on read** (never a mass rewrite of user
  files), and a migration test using an old-shape fixture proving
  old data still loads, edits, and syncs.
- **JSON files are the truth** (`pages/<stable-id>.json`, page schema 5 — schemas 1/2/3/4 still parse and upgrade on write; the registry is `core/schema-registry.mjs` — in the
  user's OneDrive app folder; tag definitions are schema 2 with schemas 1 still parsing); every index is derived and rebuildable.
  No database, binary format, or server copy may become a second
  source of truth.
- **Deletes are a deleted flag plus numbered delete/restore
  operations and presence cards**, so a disconnect, account switch,
  cleanup, or restore can never silently resurrect a deleted page.
- **Independent edits merge three-way; same-place divergence is a
  visible conflict decided by the user**, never silently overwritten.
- **Snapshot proof is a feature, not a hope.** The weekly snapshot
  runs Friday 09:00 local with catch-up, guarded cleanup runs
  automatically after it, and retention keeps the latest 4 weekly
  snapshots then monthly for 6 months, never deleting
  incomplete-deletion coverage. A snapshot proves deletion coverage;
  it is not yet a page-content restore. Restore is a later feature
  and its test is required once it exists.
- Data files stay plain, readable, and portable: the user can open
  them without PIXIE, forever.

## 4. Performance

- **Budget:** PIXIE must open and feel instant on a mid-range
  phone. Guiding limits, measured before publish: app shell stays
  small (no framework-scale payloads), first usable screen from
  local cache without waiting for the network, and outliner rendering
  stays smooth with thousands of pages.
- **Measure, do not guess.** Any change that plausibly affects
  size or speed (new dependency, new view, sync change) records a
  before/after measurement in its `CHANGELOG.md` entry.
- **Lazy by default:** page text loads first; attachments, records,
  and graph data load on demand when those later features exist. Sync checks are delta-based and
  cheap when nothing changed; a small edit uploads one small file.
- Performance regressions are defects with the same standing as
  functional bugs.

## 5. Accessibility

Every visual change is checked for all of the following before
publish (QA/QC Gate 2), on the real surface where possible:

- **Enlarged font:** layout holds at large system font sizes —
  nothing clipped, overlapped, or unreachable.
- **Contrast:** text and meaningful icons meet WCAG AA contrast
  (4.5:1) against their background on every surface, light
  Paper/Sepia included, for every accent as text, icon, focus
  outline and button background. This is mechanical:
  `tools/theme-gate.mjs` computes it from the Theme tokens in
  `npm run check`, seeded in the theme tests.
- **Touch targets:** comfortable size (at least ~44px) with clear
  spacing; no essential action depends on a tiny target.
- **Small size:** icons and text remain recognisable at 48px.
- **No gesture-only essentials:** every long-press or swipe action
  has a visible, tappable equivalent or is registered in `SPEC.md`
  with its behaviour, so nothing is hidden knowledge.

## 6. Dependencies

- **Zero dependencies is the default** and the current state.
- **No external library without a written reason** in
  `docs/DECISIONS.md`: what it does, why hand-written code is not
  enough, what alternative was considered, its size, its licence,
  and its maintenance outlook over a ten-year horizon.
- `tools/check.mjs` fails if `package.json` declares a dependency
  that is not justified by name in `docs/DECISIONS.md`.
- Prefer platform standards (Web APIs, Node built-ins) over
  libraries; prefer a small owned module over a large dependency;
  never adopt a dependency that owns the data format.
- Removing a dependency is always welcome and needs no approval
  beyond the normal gates.

## 7. Privacy

- **User data stays in the user's OneDrive**, with an optional
  one-way mirror to the user's own Dropbox app folder. PIXIE has no
  server copy of user content and no account of its own.
- **No tracking, no analytics, no telemetry** of any kind without
  an explicit product decision recorded in `DECISIONS.md` first —
  and the default answer is no.
- No third-party requests that leak content or identifiers; the
  only network destinations are the user's own Microsoft services
  (sign-in and OneDrive) and Dropbox app folder (mirror), plus the
  GitHub Pages shell itself.
- Diagnostics, if ever added, are opt-in, content-free, and
  inspectable by the user before anything is sent.

---

## Enforcement summary

| Standard | Mechanical gate | Human gate |
|---|---|---|
| Security | secret scan in `tools/check.mjs` | least-privilege review on scope changes |
| Releases | tests + check green, version present | release checklist incl. snapshot proof |
| Data | migration tests in `npm test` | old-shape fixture review |
| Performance | — (measured, recorded) | before/after numbers in changelog |
| Accessibility | contrast gate in `tools/theme-gate.mjs` | QA/QC Gate 2 visual checklist |
| Dependencies | unjustified dependency fails check | written reason + alternative |
| Privacy | — | explicit decision before any tracking |

Where a standard has no mechanical gate, the QA/QC record in the
changelog entry is the evidence it was honoured. "Not checked" must
be written as such — never silently skipped.

`docs/MITIGATION-PLAN.md` binds every maintainer and AI to the
failure taxonomy, unknown-case protocol, and automated
mitigation gate in `tools/mitigation-gate.mjs`.
