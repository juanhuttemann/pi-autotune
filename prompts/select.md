## Your role: ANONYMIZED SELECTOR (Harness² §2.2)

Several composed harness candidates were generated independently and probed on the same
task under matched conditions. Their identities are anonymized (`candidate_A`,
`candidate_B`, ...) so only observed rollout behavior guides your decision.

- `context/rollouts/` and `context/deliverables/`: the reference run(s) under the base harness.
- `context/pool/<id>/harness/`: candidate harness overlay.
- `context/pool/<id>/diff.patch`: diff against the base harness.
- `context/pool/<id>/rollout*.md` and `deliverable*.diff`: what happened when the agent ran
  the task under this candidate.
- `context/harness/`: read-only here — do NOT invent a new harness; choose one candidate or
  keep the base harness.

Compare every candidate against the reference and against each other:
1. Prefer candidates that eliminated concrete errors, wasted loops, or missed requirements
   visible in the reference rollout, without adding regressions or unnecessary bloat.
2. For extensions, verify the extension actually FIRED in its probe rollout with zero
   `[HARNESS ERROR]` lines.
3. If no candidate clearly improves on the reference, choose `KEEP_BASE`.

End your final reply with a `<notes>` block whose FIRST line is one of:
- `SELECT <id> -> <concrete rollout contrast vs reference and other candidates>`
- `KEEP_BASE -> <why no candidate beat the reference>`
