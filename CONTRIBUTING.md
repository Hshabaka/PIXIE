# Contributing to PIXIE

- Repository writing is professional English only. No personal
  names, quotes, or previous-project mentions.
- Work on a branch; open a pull request. Direct pushes to `main`
  are not the process.
- CI `test-and-check` is required and must pass. Branches stay up
  to date with `main`; force pushes are blocked.
- Merge requires explicit product approval for that change.
- Every change follows `docs/HOW-TO-CHANGE.md` and passes the
  mandatory QA/QC gate in `docs/QA-QC.md`: `npm run verify`
  green, registry and changelog updated in the same change, and
  a line-by-line review recorded in the pull request.
- Batch related writes to minimize approval interruptions, and
  finish assigned work with one complete result.
- No secrets, tokens, or personal data in the repository, ever.
- Every change follows `docs/MITIGATION-PLAN.md`; unknown
  cases use its provisional-classification and sibling-sweep
  protocol before any patch is stacked.
