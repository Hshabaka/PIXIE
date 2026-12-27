# How to change PIXIE

The exact procedure for any change, however small.

1. **Mitigation plan first.** Read `docs/MITIGATION-PLAN.md`.
   Classify the case (M01-M17); unknown cases follow its
   unknown-case protocol before any code is touched.
2. **Start from the registry.** Read `SPEC.md`. Find the piece,
   its owner, where it appears, and what it affects.
3. **Impact analysis in user terms.** Write down what will look
   or behave differently, what else changes with it, and what
   must not change. If a side effect affects the user, ask
   before implementing.
4. **Name one layer.** A change belongs to one layer. Touching
   more than one is a danger sign: re-plan, or record explicit
   approval in `DECISIONS.md`.
5. **Register first.** New component, action, event, icon, or
   token goes into `SPEC.md` in the same change, before or with
   the code — never after.
6. **Baseline.** For a bug, a failing test first. For behavior,
   note current behavior so intentional change is decidable.
7. **Name what dies.** State exactly what this replaces; it is
   removed in this same change. No "clean up later", no leftover
   space, no dead settings.
8. **Standards check.** Name which of the seven standards in
   `STANDARDS.md` this change touches. A violation stops the
   change here.
9. **Build in the correct place.** One source of truth; no
   duplicated rule, label, state, or rendering. Options come
   from live data.
10. **Line-by-line review.** Review every new or changed line
   before opening the pull request; record findings and fixes
   in the pull request description.
11. **Verify.** `npm run verify` green, QA/QC gates passed or
    N/A with a reason, `SPEC.md` and `CHANGELOG.md` updated in
    the same change. Screen changes also run `npm run e2e` at
    laptop, mobile, and small-mobile, including the 200% root-font
    overflow pass.
12. **Branch and pull request.** CI `test-and-check` must pass.
    Merge requires explicit product approval.

