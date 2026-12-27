# PIXIE — Mandatory mitigation plan

This plan is binding on the maintaining agent, every other AI, and every human
maintainer. No change is complete, mergeable, or publishable while
it violates this plan. "The tests were green" is never a defence:
a green gate that cannot catch the failure is itself a failure to
repair in the same change.

## Rule zero — no stacked patching

- Never add a layer over a problem that is not understood: no
  override block, wrapper, extra condition, second copy, or
  reconciliation shim between two wrong copies.
- Before editing, name the single source of truth, map relations
  (who writes, who reads, who renders, who persists), and state
  the user-visible side effects.
- Fix the origin and delete what it replaces in the same change.
  "Clean up later" is prohibited.
- Any displayed state must derive from live state. If it cannot
  be proven true at render time, it shows Checking/empty or it
  is removed.
- Any registry, plan, or changelog claim without inspectable
  evidence counts as not done. Evidence level is always stated:
  simulation, local browser, or live device/account.
- When unsure, stop and ask. Never invent an API, a result, a
  measurement, or a user decision.

## Exhaustive known-case taxonomy

### M01 — Wrong place / wrong owner

Cases: code in the wrong layer; one responsibility scattered
across files; a giant file doing everything; UI calling network
or storage directly; Core touching DOM/storage/network; Features
rendering DOM; Data owning presentation; a feature reaching into
another feature; composition logic outside the composition root;
generic `utils/helpers/misc/common/shared` dumping grounds; loose
files outside their feature folder; icons, tokens, labels, or
actions defined away from their single registry; test-only code
in production or production rules hidden in tests; generated
files edited by hand.
Prevention: name the layer and owner before code; search the
registry before creating a file/function/icon/token.
Detection: layer gate, mitigation gate M01, registry bijection.
Response: move to the owner, delete the misplaced copy, rerun
the sibling sweep (below) for the same responsibility elsewhere.

### M02 — Duplication

Cases: exact or near-duplicate files/functions/blocks; copied
validation, formatting, merge, retry, or error logic; duplicate
imports/bindings; duplicate DOM ids; duplicate storage keys;
duplicate event listeners; duplicate CSS selectors/properties/
tokens; duplicate SPEC rows, test names, constants, labels,
status strings, provider paths, schema fields, or settings;
two state copies, two caches, two queues, two sources of truth;
a wrapper that only forwards to a second implementation.
Prevention: search by name, by literal, and by behaviour before
adding; one definition, imported everywhere.
Detection: mitigation gate M02, contracts, function registry.
Response: keep the correct owner, delete every other copy in
the same change, add a guard if the duplicate reached review.

### M03 — Dead, orphaned, or unreachable work

Cases: unused imports/exports/variables; unreachable modules;
dead CSS classes; classes used with no rule; dead settings,
tabs, buttons, branches, feature flags, migrations, or
compatibility shims; commented-out code; TODO/FIXME/HACK;
debugger/console leftovers; computed-then-discarded values;
listeners/timers never released; empty states that can never
occur; docs describing removed behaviour.
Prevention: name what dies before building its replacement.
Detection: mitigation gate M03, reachability, class bijection.
Response: delete it and its registry/docs rows together; never
leave dead space in UI, code, or storage.

### M04 — Stacked or scattered styling

Cases: override block appended instead of fixing the origin;
same selector redefining the same property in one context;
specificity wars; `!important` outside reduced-motion; inline
styles/handlers; colours, fonts, sizes, spacing, radius, shadow,
motion, or z-index outside Theme; borrowed tokens coupling
unrelated components; one-off classes for one screen; broken
small/mobile/enlarged-font/RTL/forced-colors/reduced-motion;
removed element leaving dead space; visual sample approved but
implementation only functionally similar.
Prevention: Theme is the only visual source; edit the original
rule; compare sample vs implementation image by image.
Detection: mitigation gate M04, hardcoded-visual gate, E2E at
laptop/mobile/small-mobile, side-by-side visual comparison.
Response: merge into the origin rule, delete the stack, redo
the visual comparison before claiming parity.

### M05 — False or stale state

Cases: static Connected/Ready/Active/On/Synced claims; checked,
selected, disabled, or tone attributes claiming persisted state
before render; derived values stored until they diverge; stale
cache/index/presence/session; optimistic UI without rollback;
loading that never settles; empty confused with error/offline;
success shown before read-back; counts, badges, summaries, or
progress computed from a different source than the list shown;
clock/timezone/date-boundary errors; unstable ordering.
Prevention: derive at render from the owning state; initial
HTML claims only Checking/empty; settle every async operation
to a visible terminal state.
Detection: mitigation gate M05, state-derivation tests, reload/
offline/failure E2E.
Response: remove the false claim, bind to live state, add a
regression test for the false state specifically.

### M06 — Security, scope, and privacy

Cases: widened provider scope; secret/token/password in repo,
logs, URLs, fixtures, or diagnostics; token labelled with the
wrong account; account switch syncing/mirroring/erasing before
explicit choice; HTML/script injection from note content;
`javascript:` or unsafe external URLs; weakened host/scope/CSP
checks to pass a test; personal/real user data in tests;
analytics/telemetry/third-party leakage; approval bypass.
Prevention: least privilege; folder-scoped access only; any
widening or weakened check needs explicit product approval
recorded before implementation.
Detection: secret scan, mitigation gate M06, security tests,
scope-diff review on every auth/provider change.
Response: stop, revert the widening, rotate any exposed secret,
report impact plainly. Never weaken a check to go green.

### M07 — Error handling and async races

Cases: empty catch; swallowed error; blank error reason;
success assumed after timeout/lost response; retrying unsafe
POST/DELETE; retry storms; unbounded timeout/queue; parallel
writers overwriting; edit during upload lost; stale async
result landing after a newer one; listener/timer duplication;
operation never settling; partial failure reported as success;
cleanup/retention proceeding on partial proof.
Prevention: conditional writes, idempotent safe retries only,
bounded time, single-flight/coalescing where required, visible
terminal state, preserved local work on every failure.
Detection: failure-evidence, simulator fault injection, request
audits, mitigation gate M07.
Response: preserve data first, surface the conflict/failure,
fix the race at its owner, add the exact interleaving as a test.

### M08 — Sync, deletion, and data integrity

Cases: silent overwrite; hidden conflict; deleted page
resurrected; cleanup before every active device applied the
operation and a snapshot covers it; snapshot claimed without
read-back/coverage proof; retention deleting incomplete-
deletion coverage; Dropbox mirror becoming a second reference;
full-drive/full-folder scans on ordinary sync; request-budget
regression; schema change without version/migration/old-shape
fixture; filename impersonating another record; parent/child
cycle or orphan silently repaired; duplicate page sharing an
id; large upload restarting or duplicating after lost response.
Prevention: OneDrive sole reference, scoped delta sync,
three-way merge with visible same-place conflicts, numbered
delete/restore log, presence cards, guarded cleanup.
Detection: sync/lifecycle/request-audit/simulator/stress tests
with measured milliseconds and request counts.
Response: stop the unsafe write path, show the conflict, never
choose silently for the user, prove the exact budget again.

### M09 — Test and evidence integrity

Cases: simulation presented as live proof; test mirroring the
implementation; assertion-free or snapshot-only tests; skipped/
focused/todo tests; duplicate test names; flaky timing tests;
happy-path-only coverage; missing regression test for a fixed
defect; gate that cannot fail; seeded violation not caught;
visual comparison accepted without looking; performance claimed
without measurement; synthetic data reaching production;
test fixtures containing real data.
Prevention: failing test first for defects; every guard gets a
seeded-violation test proving it fires; state evidence level.
Detection: mitigation gate M09, CI, gate self-tests.
Response: downgrade the claim to what was proven, add the
missing test before closing, never delete a regression test.

### M10 — Registry, docs, and records drift

Cases: bogus or invented registry rows; file/function/export
missing from SPEC/function registry/contracts; docs contradicting
code; stale architecture/how-to/QA text; changelog missing or
inflated; version/package/cache mismatch; broken links; plan
not updated after implementation; decision recorded after the
fact as if approved before; editing another contributor's
recorded words; generated registry/contracts hand-edited.
Prevention: registry first, same change; generated files only
regenerated by their tool.
Detection: bijection/drift gates, mitigation gate M10.
Response: correct the record to the truth even if progress
falls, announce the correction, regenerate — never hand-patch.

### M11 — Size and responsibility growth

Cases: module growing past one responsibility; composition file
accumulating logic; Theme sections multiplying; test file
covering many domains; function doing validation, persistence,
rendering, and error policy at once; change requiring edits in
many unrelated files for one user-visible tweak.
Prevention: split by responsibility before adding; one-token/
one-file change tests for connector colour, circle icon, arrow,
tag colour, and equivalent single-point changes.
Detection: mitigation gate M11 ceilings (production module
450 lines, Theme 750, test module 1100) plus human review.
Response: division-only change first, behaviour frozen, full
automated proof, one final live confirmation at most.

### M12 — Naming and contract confusion

Cases: same name meaning two things; two names for one thing;
label differing from behaviour; action/icon/shape conflated;
value confused with law (one reminder time vs scheduling rule);
provider capability assumed instead of contracted; error codes
unstable or leaking content; settings that are automatic shown
as daily controls or daily controls hidden in Advanced.
Prevention: registry names the owner, interaction, appears-in,
and affects; UI language is plain and exact.
Detection: registry review, contract tests, user-terms impact
analysis before code.
Response: rename everywhere in one change; zero old-name hits
outside history records.

### M13 — Persistence and migration

Cases: local-state schema change without version/merge/backup;
corrupt state overwritten without preservation; cross-tab last
writer clobbering; storage failure silent; quota exhaustion;
cache without expiry/version; layout/session cache pointing at
another account; exported/imported state not atomic; unknown
newer-schema fields dropped on rewrite.
Prevention: versioned envelopes, merge-on-write, backup before
repair, fail closed on unknown identity/binding storage.
Detection: local-state/account-binding/security tests.
Response: quarantine/preserve first; never erase to recover.

### M14 — Release and surface drift

Cases: publish before approval; stale service-worker shell;
version not bumped; mixed old/new shell; Android/local-HTML
logic forked from web source; surface claimed done without
real-device proof; rollback path unnamed; merge conflict
resolution silently dropping code; rejected design revived.
Prevention: one source for all surfaces, adapters only;
versioned atomic shell; Android/local HTML last.
Detection: contracts shell closure/version gate, CI, live
version read-back after publish.
Response: roll back to the last sound version, then investigate;
never patch forward on a broken publish without proof.

### M15 — Unknown future cases (catch-all)

Any failure not matching M01–M14 or M16–M17 is handled by the
unknown-case protocol below. Unknown never means unowned,
unrecorded, or free to patch around.

### M16 — Dependencies and external origins

Cases: unjustified dependency; CDN script/style/font; bare
import in production; unapproved network origin; library owning
the data format; abandoned/heavy dependency; dependency added
for what platform APIs already do.
Prevention: zero dependencies by default; DECISIONS entry with
reason, alternative, size, licence, and ten-year outlook first.
Detection: mitigation gate M16, dependency gate.
Response: remove it or record the decision before merge.

### M17 — Accessibility and interaction integrity

Cases: button without type/label; image without alt; icon-only
action without accessible name; touch target under ~44px;
contrast failure; focus lost or trapped wrongly; gesture-only
essential action; enlarged font clipping; tap and long-press
doing unregistered things; disabled-looking control still
acting or enabled-looking control doing nothing.
Prevention: registered interaction per control; visible
equivalent for every gesture.
Detection: mitigation gate M17, E2E, enlarged-font/small-size
checks.
Response: fix the control contract, not only its appearance.

## Unknown-case protocol (mandatory)

When a case is unknown, unclassified, or fits no category:

1. **Stop and freeze expansion.** Do not stack a patch, do not
   publish, and do not widen scope. Preserve user data and, if
   already published and harmful, rollback first.
2. **Capture evidence.** Exact symptom, file/line or screen,
   reproduction, affected users/devices/accounts, data at risk,
   and evidence level (simulation/local/live). No invented facts.
3. **Assign a provisional classification** `M15-<date>-<slug>`
   in the PR/changelog and state why existing categories do not
   cover it. Provisional is a working label, never a dismissal.
4. **Root-cause before remedy.** Identify the single source of
   truth and the first wrong assumption. Symptom-only fixes are
   prohibited.
5. **Sibling sweep.** Search the whole repo for the same
   pattern, literal, responsibility, selector, state, and
   contract — including tests, docs, registry, and generated
   files. Fix or explicitly list every sibling found.
6. **Permanent guard.** Add an automated gate/test that fails on
   a seeded reproduction of the case, or record why automation
   is impossible and name the manual check that replaces it.
   A guard that has never been seen to fail is not a guard.
7. **Promote or fold.** Either add a permanent category/case to
   this plan in the same change, or fold it into an existing
   category with the wording updated so the next reader finds it.
8. **Registry and records.** Update SPEC, function registry,
   contracts, QA/QC or standards if the rule changed, DECISIONS
   if a decision was made, and CHANGELOG with evidence level.
9. **Waiver only by exception.** A waiver must be written as
   `mitigation-waiver: code=M15 reason=<slug> expiry=YYYY-MM-DD`
   beside the code, with product approval in DECISIONS. Expired
   or malformed waivers fail the gate. No waiver for data loss,
   silent overwrite/resurrection, secret exposure, or scope
   widening.
10. **Close only with proof.** Regression test green, sibling
    sweep result stated, guard seeded-failure proven, and any
    remaining live confirmation named as exactly one step.

## Mandatory pre-merge gate for any AI

1. Read `AGENTS.md`, this plan, `SPEC.md`, `docs/QA-QC.md`,
   `docs/STANDARDS.md`, and the owning module before editing.
2. Impact analysis in user terms; ask before user-affecting
   side effects.
3. Search for existing responsibility/literal/selector/state
   before creating anything; record the search in the PR.
4. Name what dies; delete it in the same change.
5. Failing/seeded test first for defects and new guards.
6. `npm run verify` green; E2E green for UI changes; visual
   sample-vs-live comparison for design changes.
7. Sync changes report measured milliseconds and request counts
   against budget; no full scans on ordinary paths.
8. Registry/contracts/changelog updated in the same change.
9. Line-by-line self-review of the full diff as a stranger.
10. Report: what changed, what was proven, evidence level, what
    remains unproven, and the single live step if one is owed.

## Incident response

Stop, freeze expansion, rollback if published and harmful,
preserve data, root-cause, sibling sweep, fix at the origin,
seeded guard, correct the records, and report impact plainly —
including when the correct report is that progress went down.
