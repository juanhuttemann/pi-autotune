/**
 * Loaded into a sandboxed pi next to a candidate extension. It is a scripted stand-in for the
 * model: a loopback endpoint that plays fixed tool calls and then says "Done.". Everything
 * else (the agent loop, the tools, the extension's hooks) is the real pi.
 */
export const CANARY_EXTENSION = `import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
export default async function (pi) {
	const steps = JSON.parse(process.env.AUTOTUNE_CANARY_STEPS);
	const log = process.env.AUTOTUNE_CANARY_LOG;
	let n = 0;
	const srv = createServer((req, res) => {
		let body = "";
		req.on("data", (c) => (body += c));
		req.on("end", () => {
			appendFileSync(log, body + "\\n");
			// A request without tools is a side job of some package (a summary, a title), not the agent.
			const agent = JSON.parse(body).tools?.length > 0;
			const step = agent ? steps[n++] : undefined;
			if (n > steps.length + 8) process.exit(97); // the extension never lets the agent finish
			res.writeHead(200, { "content-type": "text/event-stream" });
			const send = (delta, finish_reason) =>
				res.write("data: " + JSON.stringify({ id: "c", object: "chat.completion.chunk", created: 1, model: "canary", choices: [{ index: 0, delta, finish_reason }] }) + "\\n\\n");
			if (step) {
				send({ role: "assistant", tool_calls: [{ index: 0, id: "call_" + n, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.input) } }] }, null);
				send({}, "tool_calls");
			} else {
				send({ role: "assistant", content: "Done." }, null);
				send({}, "stop");
			}
			res.end("data: [DONE]\\n\\n");
		});
	});
	await new Promise((r) => srv.listen(0, "127.0.0.1", r));
	srv.unref();
	pi.registerProvider("canary", {
		baseUrl: "http://127.0.0.1:" + srv.address().port + "/v1",
		apiKey: "none",
		api: "openai-completions",
		models: [{ id: "canary", name: "canary", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 4000 }],
	});
}
`;
