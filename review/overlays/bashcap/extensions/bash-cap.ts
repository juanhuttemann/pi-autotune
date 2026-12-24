// Cap self-imposed long bash timeouts, so one slow command cannot use up the whole run.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const CAP = 180;

export default function (pi: ExtensionAPI) {
	pi.on("tool_call", async (event) => {
		if (event.toolName !== "bash") return;
		const input = event.input as { command?: string; timeout?: number };
		if (typeof input.timeout === "number" && input.timeout > CAP) input.timeout = CAP;
		// Only a `timeout N` that starts a command, never one inside a string or an argument.
		if (typeof input.command === "string")
			input.command = input.command.replace(/(^|[|;&]\s*)timeout\s+(\d+)\b/g, (m, pre, n) => (Number(n) > CAP ? `${pre}timeout ${CAP}` : m));
	});
}
