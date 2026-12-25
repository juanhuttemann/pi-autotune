// Pattern: persistent session memory across turns & compactions (Harness² component #3).
// Use when a long-horizon task loses track of key constraints or verified facts after compaction.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

const ENTRY_TYPE = "working-memory";

export default function (pi: ExtensionAPI) {
	const notes: string[] = [];

	pi.registerTool({
		name: "remember_fact",
		label: "Remember Fact",
		description: "Record a verified constraint or finding so it stays visible even after context compaction.",
		parameters: Type.Object({
			fact: Type.String({ description: "Short verified fact (max 200 chars)" }),
		}),
		async execute(_id, params) {
			const fact = params.fact.trim().slice(0, 200);
			if (!fact) throw new Error("fact must be non-empty");
			if (!notes.includes(fact)) {
				notes.push(fact);
				pi.appendEntry(ENTRY_TYPE, { fact });
			}
			return { content: [{ type: "text", text: `Saved (${notes.length} total).` }], details: { count: notes.length } };
		},
	});

	pi.on("context", async (event) => {
		if (!notes.length) return;
		const summary = `Verified session facts:\n${notes.map((n) => `- ${n}`).join("\n")}`;
		return {
			messages: [
				{ role: "user", content: [{ type: "text", text: summary }], timestamp: Date.now() },
				...event.messages,
			],
		};
	});
}
