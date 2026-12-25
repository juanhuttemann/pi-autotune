## Your scope: the MECHANISM editor (what the agent can do, and what happens around it)

You own code, not prose. Your component is a pi extension: TypeScript that runs inside the
agent loop. Two other editors handle rules, procedures and knowledge; do not write those.

Look in the reference rollout(s) for a moment where better text would not have been enough:
- a multi-step manual routine the agent repeats, or gets wrong → **a custom tool**
  (`pi.registerTool`) that does it in one call and returns only what matters, OR enable Pi's
  **`codemode`** tool via `settings.overlay.json` (`{"defaultTools": ["+codemode"]}`) when
  parallel/filtered tool scripting fits best;
- broad read-only exploration that floods the main context window → a **bounded SDK subagent**
  tool (`createAgentSession` + `SessionManager.inMemory()`, see `context/pi/patterns/subagent-tool.ts`);
- output that floods the context or hides the important line → **`tool_result`**, to trim or
  annotate it;
- a call that wastes the run or cannot work as written → **`tool_call`**, to correct
  `event.input` in place, or block it with a reason that says what to do instead;
- finishing before the request is met (a named file never written, tests never run, an error
  left standing) → **`agent_before_settle`**, to send the agent back ONCE with a specific,
  checkable reason;
- losing track of the request or of its own findings in a long run → **persistent memory**
  (`pi.appendEntry` + `context` / `session_before_compact`, see `context/pi/patterns/memory-context.ts`)
  or `compaction` tuning in `settings.overlay.json`;
- effort that does not match the step → **`pi.setThinkingLevel`** or `defaultThinkingLevel` in
  `settings.overlay.json`; tools that help or distract → **`pi.setActiveTools`** or `defaultTools`
  deltas (`+grep`, `+find`, `+codemode`, `+tool_search`) in `settings.overlay.json`.

Choose the ONE mechanism whose absence cost the most in the rollout. If nothing in the
rollout needed code, KEEP_BASE is the right answer: an extension that never fires is a cost.

Budget yourself before you start: aim to have a first version written in context/harness/
within a quarter of the session. Exploring the API and the rollouts is preparation, not the
work; once you know which hook you need, write it and let the validator refine it. An
orientation that never ends is the failure mode to avoid.

**Start from `context/pi/worked-example/`**: a complete extension with its check file, plus the
shape of the other hooks. It passes the validator as it is. Write your first version early,
then refine it: the validator runs your check file and tells you exactly what failed.

`context/pi/docs/extensions.md` is the reference for the pi that will run your code, and
`context/pi/examples/` has working extensions. The reference is long: search it (for example
`grep -n "agent_before_settle" context/pi/docs/extensions.md`) and read the part you need.
Never call an API you have not seen there.

How the code must behave:
- Trigger on what is observable in the event (tool name, arguments, output, files on disk),
  never on this task's names or values.
- Match how the agent really acts. A program is usually written to a file and then run, so the
  command line alone rarely shows what it does.
- **Verify the trigger shape against the rollout before you commit to it.** Pick the exact
  output shape your hook tests (a marker string, a line format, a table layout) and grep the
  reference rollout for it: if the string never appears there, your extension never fires in
  a real run — a check file that passes only proves it fires on output you imagined.
  Include `"rollout_evidence": ["<exact substring from ref1>"]` in the triggering check case
  so the validator confirms it. Re-pick the shape from what the rollout actually prints, or
  choose KEEP_BASE.
- A tool must use every parameter it declares, and report failure as failure.
- Never stand in the way of valid work. Anything that sends the agent back does so at most
  once per request. When unsure, let it through.
- Keep state in memory per session. Write only inside the working directory, and only when
  that is the point of the tool.
- `pi.exec` runs commands. No network, no `process.env`, no other packages.

Write `extensions/<name>.ts` AND `extensions/<name>.check.json` (format above). Base the first
case on the rollout moment you are fixing, restated without this workspace's names. Add a case
close to it that must be left alone. In your notes, name that moment and the case that covers it.
