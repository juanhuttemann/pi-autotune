/**
 * Harness backstop against the over-engineering spiral: a worker that writes an
 * exponential test and wraps it in `timeout 300`/`timeout 600` burns the whole run
 * budget on one tool call while the model sits idle (no inference, no GPU work).
 *
 * This guard is installed into every worker agent dir as a tiny pi extension. It caps
 * self-imposed long timeouts so no single bash call can eat the run. The PREVENTION is
 * the `simplest-sufficient` skill; this is the ceiling that catches it when the skill
 * is absent or ignored.
 */

/** Ceiling for any single bash tool call, in seconds. Chosen to leave most of a
 *  900s worker budget for real work while still stopping 300-600s test spirals. */
export const BASH_TIMEOUT_CAP_SECONDS = 180;

/**
 * Pure rewrite: cap embedded GNU `timeout <N>` prefixes and an explicit tool `timeout`
 * arg above the ceiling. Returns the (possibly unchanged) command and timeout.
 * Exported for unit tests; the extension below is the runtime wrapper.
 */
export function capBashTimeout(command: string, timeout: number | undefined, cap = BASH_TIMEOUT_CAP_SECONDS): { command: string; timeout: number | undefined } {
	let out = timeout;
	if (typeof out === "number" && out > cap) out = cap;
	// Only rewrite a `timeout <N>` that starts a command or follows a shell separator,
	// so we never touch a number inside a string literal or an argument value.
	const rewritten = command.replace(/(^|[|;&]\s*|\b(?:&&|\|\|)\s*)timeout\s+(\d+)\b/g, (m, pre, n) => {
		const secs = Number(n);
		return Number.isFinite(secs) && secs > cap ? `${pre}timeout ${cap}` : m;
	});
	return { command: rewritten, timeout: out };
}

/** The extension source dropped into each worker agent dir. */
export const BASH_CAP_EXTENSION = `// bash-cap (autotune harness backstop): cap self-imposed long bash timeouts so one
// exponential test cannot eat the whole run budget. Installed by makeProbeAgent.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const CAP = ${BASH_TIMEOUT_CAP_SECONDS};

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event) => {
		if (event.toolName !== "bash") return;
		const input = event.input as { command?: string; timeout?: number };
		if (typeof input.timeout === "number" && input.timeout > CAP) input.timeout = CAP;
		if (typeof input.command === "string") {
			input.command = input.command.replace(/(^|[|;&]\\s*|\\b(?:&&|\\|\\|)\\s*)timeout\\s+(\\d+)\\b/g, (m, pre, n) => {
				const secs = Number(n);
				return Number.isFinite(secs) && secs > CAP ? \`\${pre}timeout \${CAP}\` : m;
			});
		}
	});
}
`;
