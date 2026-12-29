# PIXIE — binding instructions for every AI and maintainer

Read this file, `docs/MITIGATION-PLAN.md`, `SPEC.md`,
`docs/QA-QC.md`, and `docs/STANDARDS.md` before changing anything.
`docs/MITIGATION-PLAN.md` is mandatory for the maintaining agent and any AI:
no stacked patches, no duplicate responsibility, no false state,
no unregistered file/function/icon/token, no silent scope or
check weakening, and no claim beyond its evidence level.

Unknown cases follow the unknown-case protocol in
`docs/MITIGATION-PLAN.md`: stop, freeze expansion, capture
evidence, provisional classification, root cause, sibling sweep,
permanent seeded guard, registry/docs update, and closure only
with proof. Expired or malformed waivers fail `npm run check`.

## How code is divided (his rule, 2026-12-29)

Read these before writing code, and check `docs/FUNCTION-REGISTRY.md`
for who calls what before adding or moving a function.

1. **One job per file.** A file answers one question and changes one
   thing. No file both draws how something looks and controls sign-in,
   sync or storage. If a file holds two jobs, they are separated.
2. **One layer per file.** Each file sits in its layer (Data, Core,
   Features, UI) and does not work across two. `npm run check` enforces
   the layer direction; a file that needs another layer's job calls it
   through the layer below, not by reaching across.
3. **One job is never split to fit a number.** Size is a target, not a
   rule: roughly 100 lines for new code. A single job that runs to 200
   lines stays in one file; splitting it into fragments that only make
   sense together is the mistake this rule exists to prevent.
4. **Every change is traceable.** For any function you must be able to
   say what it depends on and what it affects, from the registry, before
   you touch it. A function with no registry row does not ship.
5. **Report the job.** Any change describes the file's one job and what
   moved, so a reader can find where to make the next change.
