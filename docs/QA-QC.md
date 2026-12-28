# PIXIE — QA/QC gates (mandatory for every change)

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


Quality policy (2026-12-20): every change, however small, follows
these gates while the work is in progress — including the changelog
record — so that a simple change such as a colour adjustment or an
icon move can never break unrelated behaviour.

**No change publishes unless every applicable gate below is done.**
"No UI yet" does not waive a gate; it changes how you run it (tests and
contracts stand in for screens until the UI phase). If a gate cannot be
run, say so explicitly in the changelog entry and PR — never silently
skip it.

Layers, top to bottom (dependencies point down only):
theme/assets → UI → features → core → data (OneDrive JSON files).

---

## Gate 0 — Before touching code

- [ ] **Impact analysis in user terms.** Read `SPEC.md`, find the
      module/action/event and its Appears in / Affects columns. Write
      down, in plain user language: what will look/behave different,
      what else changes with it, and what must *not* change. If a side
      effect affects the user, ask the user **before** implementing.
      (Builder's job, never the user's — see DECISIONS.md.)
- [ ] **One layer named.** State the single layer this change belongs
      to. Touching more than one layer is a danger sign: re-plan into
      one layer, or get explicit approval and record it in
      `docs/DECISIONS.md`.
- [ ] **Registered first.** New module/event/action/icon/colour token
      goes into `SPEC.md` (and its registry in code) in the same
      change, before/with the code — never after.
- [ ] **Reproduce / baseline.** For a bug: a failing test first
      (synthetic data only). For behaviour: note current behaviour so
      "changed on purpose" vs "broke" is decidable later.
- [ ] **Old thing identified.** Name exactly what this replaces; it
      dies in this same change. No "clean up later".
- [ ] **Standards check.** Read the applicable sections of
      [`STANDARDS.md`](STANDARDS.md) (security, releases, data,
      performance, accessibility, dependencies, privacy) and name
      which ones this change touches. A standards violation stops
      the change here, not at publish.

## Gate 1 — While changing

- [ ] **One place changed.** Everything has exactly one definition.
      Found a second copy? That is a bug: delete the copy, keep the
      source, note it in the changelog.
- [ ] **No hardcoding user data.** Tabs, filters, tags, options are
      read from live data; renames must propagate everywhere.
- [ ] **Consistency rules honoured.** Button shape, filter placement,
      long-press behaviour: one definition for every page (SPEC
      "Consistency rules"). A fix applied to one page only is a defect.
- [ ] **Safety rules untouched unless decided:** deleted flag plus
      numbered delete/restore operations, presence/watermark,
      snapshot-coverage cleanup guard, Friday automation and
      retention (4 weekly + monthly 6), account-binding quarantine
      (no sync/mirror/automation/erase until explicit choice),
      three-way merge with visible same-place conflicts. Changing
      any needs a DECISIONS entry + the user's explicit approval.
- [ ] **Docs move with code:** unit headers, boundary comments (*why*),
      SPEC, HOW-TO-CHANGE recipe if the procedure changed.

## Gate 2 — Functional checklist (what could this break?)

Run every row that the change could plausibly touch; write N/A with a
reason rather than leaving blanks.

- [ ] Affected screens/views listed from SPEC, each opened/checked
      (UI phase) or covered by its contract/test (core phase).
- [ ] Affected surfaces: web now; Android/local HTML last, after
      app/shape (N/A with that reason until then) — same source,
      adapter differences only; verify on the real surface before
      claiming (real phone for Android).
- [ ] Tap **and** long-press of every touched control.
- [ ] Empty state (no nodes, no results), error state (offline,
      auth expired, provider error), offline edit → reconnect.
- [ ] Account switch: quarantine per provider; no sync, mirror,
      automation, or erase until explicit choice; no automatic wipe
      (continue-with-new erases local only, return-to-previous keeps
      it); no data or pending delete crosses or resurrects.
- [ ] Conflict path: same node edited in two places → user decides,
      nothing silently overwritten.
- [ ] Small size: icons/text readable at 48px and enlarged font
      (UI phase); enlarged-font check is mandatory, it was missed
- [ ] Accessibility (STANDARDS section 5): enlarged font holds,
      WCAG AA contrast, touch targets at least ~44px, focus order,
      no gesture-only essential action (UI phase).
- [ ] Data (STANDARDS section 3): page-shape change has a numbered
      migration + old-shape fixture test; snapshot creation,
      coverage, readback, and retention guard tested after any sync
      or data-shape change. Restore-from-snapshot is a later feature;
      its test is required once restore exists (recorded exception
      until then, see DECISIONS).
- [ ] Performance (STANDARDS section 4): size/speed measured
      before/after when the change plausibly affects either;
      numbers recorded in the changelog entry.

## Gate 3 — Automated proof

- [ ] `npm test` green. Behaviour change ⇒ test added/adjusted in the
      same change; regression tests stay forever.
- [ ] `npm run check` green: no reverse deps, no orphans, no
      unregistered events/actions, QA/QC and standards docs present
      and linked (including `CONTRIBUTING.md` and the CI workflow),
      secret scan clean (STANDARDS section 1), no unjustified
      dependency (STANDARDS section 6), repository text professional
      English only (no non-English script, no personal names, no
      prior-project references), and code cleanliness clean (no
      dead/debug lines, no unreferenced TODO/FIXME markers, unit
      header on every source/test/tool file).
- [ ] **Automatic, never requested:** CI
      (`.github/workflows/ci.yml`) re-runs `npm test`,
      `npm run check`, and the browser E2E (`npm run e2e`, three
      sizes) on every push and pull request. A red CI is a failed
      gate, however green the local run looked, and a red E2E is a
      failed gate exactly like a red unit run.
- [ ] **Never weaken the gate to pass.** If check fails, fix the
      cause. Weakening `tools/check.mjs` needs a DECISIONS entry and
      the user's approval.

## Gate 4 — Records (same change, not later)

- [ ] `SPEC.md` updated: registry matches code exactly.
- [ ] `CHANGELOG.md` entry added with the mandatory template
      (what, why, layer, user impact, tests/QA run). No entry = not
      done, however small the change — colour and icon moves included.
- [ ] `docs/DECISIONS.md` entry if a decision was made or undone,
      dated, with the reason.
- [ ] PR description filled from `.github/pull_request_template.md`
      QA/QC checklist — no empty boxes without an N/A reason.

## Gate 5 — Self-review of the diff, line by line

- [ ] Read the full diff as a stranger would: every line explained,
      no stray edits, no debug leftovers, no secrets, no real user
      data in tests/fixtures.
- [ ] Deleted code really deleted; renamed things renamed everywhere
      (search the old name — zero hits outside CHANGELOG/DECISIONS
      history).
- [ ] The change does only what Gate 0 said. Scope creep found here
      goes back to Gate 0, not into the publish.

---

## QA recipes for the classic small changes

### Change a colour
Theme layer only. Change the one token definition; every screen reads
it, so all pages move together and the old colour cannot survive
anywhere. QA: Gate 0 names the screens using the token (SPEC);
eyeball main screens light/dark contexts, contrast, small size;
tests + check; changelog entry. If a colour change needed a core or
feature edit, wiring is wrong — stop and fix that instead.

### Move / change an icon
Assets layer only. Icons live in one registry keyed by name; moving
one button's icon = change its registration (name/place), never copy
the icon into a page. QA: check every page where that icon/action
appears (SPEC "where it appears"), tap + long-press still do the
registered thing, reads at 48px, neighbours did not shift into
inconsistency (filter placement, nav order), tests + check,
changelog entry.

### Change a button's function
Feature layer only. Shape (shared component), icon (registry name),
and action (registered, feature-owned) are separate; edit the action
in its feature folder. QA: shape/icon unchanged, long-press still as
registered, other buttons untouched, action registered in SPEC
before code, tests + check, changelog entry. This is the exact
unmapped-control failure mode — the registry entry is the QA.

### Change a core rule
Core layer only; distinguish *value* (one reminder's time = data, no
code) from *law* (scheduling rule = core). QA: owning module named
from SPEC, schema bump + migrate-on-read + old-shape fixture test if
node shape changes, safety rules re-verified (tombstone, per-account
isolation, conflict, cursor), full tests + check, no UI edit required
(if it is, the layer contract broke), DECISIONS + changelog entries.

### Change sync
Sync module + provider contract. QA against the fake provider first:
offline stop/resume, conflict both directions, account switch,
resync (410), scoped delta only, delete never resurrected,
Friday automation/retention, and account quarantine. Then synthetic nodes on a real account, then user data.
Tokens never in repo/data/HTML. Tests + check, changelog entry.

Enforcement is automatic: the required CI check runs
`tools/pr-gate.mjs` on the PR body and diff (impact fields,
mitigation class, evidence level, checked QA/QC boxes or N/A
reasons, accompanying test, changelog, version bump,
registry/contracts movement, anti-tamper record) and blocks
merge on any violation. `docs/MITIGATION-PLAN.md` is part of this gate: taxonomy,
unknown-case protocol, seeded guards, sibling sweep, evidence
level, and waiver expiry all block publish when violated.

## 2026-12-28 — Interaction checks for the live graph

A harness that calls a component's own methods can pass a screen a person
cannot use. The graph is checked through real pointer input at 1400 and 390 as
well: a press that travels a few pixels is still a tap and opens the page it
landed on, every control the screen wires is in the page, in the element map
and enabled, and a card that comes back on screen is measured and drawn again.
`tests/graph-interaction.test.mjs` holds the three rules, and the captures for
each width are attached to the pull request that changes them.
