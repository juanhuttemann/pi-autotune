// Pattern: bounded read-only subagent tool backed by Pi's TypeScript SDK (Harness² component #7).
// Use when a task requires scanning many files or verifying a spec without flooding the main
// agent's context window (big-in / small-out delegation).
import { createAgentSession, SessionManager, type ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

export default function (pi: ExtensionAPI) {
	pi.registerTool({
		name: "audit_subagent",
		label: "Audit Subagent",
		description: "Run an isolated, read-only subagent to inspect files and return a compact factual report.",
		parameters: Type.Object({
			question: Type.String({ description: "Specific read-only audit question to answer from the workspace" }),
		}),
		async execute(_id, params, signal, _onUpdate, ctx) {
			const { session } = await createAgentSession({
				cwd: ctx.cwd,
				tools: ["read", "grep", "find", "ls"],
				sessionManager: SessionManager.inMemory(ctx.cwd),
			});
			const onAbort = () => void session.abort();
			signal?.addEventListener("abort", onAbort, { once: true });
			try {
				await session.prompt(
					`${params.question}\n\nBe concise: list exact file paths, line numbers, and factual findings only.`,
				);
				const text = session.getLastAssistantText() || "(no findings)";
				return { content: [{ type: "text", text }], details: {} };
			} finally {
				signal?.removeEventListener("abort", onAbort);
				session.dispose();
			}
		},
	});
}
