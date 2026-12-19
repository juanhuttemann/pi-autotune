import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readJson } from "./util.ts";

/**
 * Split "provider/id" into its parts. A doubled "provider/provider/id" (configs written
 * before model ids were normalized) splits into provider + "provider/id" as the rest.
 */
export function splitModelId(m: string): [string, string] {
	const i = m.indexOf("/");
	return i < 0 ? [m, ""] : [m.slice(0, i), m.slice(i + 1)];
}

/**
 * Resolve a model string ("provider/id", or a doubled "provider/provider/id" from old
 * configs) through the registry. pi 1.8 can store the provider inside the id itself
 * (models.json entries with ids like "arc-inference/qwen4-..."), so find() must be tried
 * with every split, and the true provider comes from the matched model, not the string.
 */
export function resolveModelId(
	registry: {
		find(provider: string, id: string): { provider: string; id: string; baseUrl?: string } | undefined;
		getAvailable?(): Array<{ provider: string; id: string; baseUrl?: string }>;
	},
	m: string,
): { provider: string; id: string; baseUrl?: string } | undefined {
	const tries: Array<[string, string]> = [];
	const i = m.indexOf("/");
	if (i > 0) {
		const head = m.slice(0, i);
		const rest = m.slice(i + 1);
		// pi 1.8 models.json entries can carry the provider in the model id itself
		// (provider "arc-inference", id "arc-inference/qwen4-…"). Depending on the
		// session the registry may be keyed by the stripped id or the prefixed id, so
		// try every reading of the string, and finally scan by qualified name.
		tries.push([head, rest]); // id is bare: find("arc-inference", "qwen4-…")
		tries.push([head, m]); // id carries the provider: find("arc-inference", "arc-inference/qwen4-…")
		const j = rest.indexOf("/");
		if (j > 0) tries.push([head, rest.slice(j + 1)]); // doubled provider in an old config
	}
	for (const [provider, id] of tries) {
		const found = registry.find(provider, id);
		if (found) return found;
	}
	try {
		const all = registry.getAvailable?.() ?? [];
		const hit = all.find((x) => `${x.provider}/${x.id}` === m || x.id === m);
		if (hit) return hit;
	} catch {
		/* a registry without getAvailable: nothing more to try */
	}
	return undefined;
}

/**
 * Normalize a model reference to "provider/id". pi 1.8 session files and message events
 * already store `model` as "provider/id" (e.g. "arc-inference/qwen4-35b-a3b-unlocked"), while
 * `model.id` alone is "qwen4-35b-a3b-unlocked". Building `${provider}/${model}` on top of that
 * doubles the provider. Accept both forms and any thinking suffix.
 */
export function normalizeModelId(provider: string | undefined, model: string | undefined): string | null {
	if (!model) return null;
	const id = model.split(":")[0];
	if (!id) return null;
	if (id.includes("/")) return id; // already provider/id
	return provider ? `${provider}/${id}` : null;
}

/**
 * The models this user actually uses, best first: their default model, their scoped
 * models, then the models that answered most in their recent sessions.
 */
export function familiarModels(agentDir: string, scoped: string[], recentFiles = 30): string[] {
	const out: string[] = [];
	const add = (m: string | undefined) => {
		if (m && !out.includes(m)) out.push(m);
	};
	const s = readJson<{ defaultProvider?: string; defaultModel?: string }>(join(agentDir, "settings.json"), {});
	if (s.defaultProvider && s.defaultModel) add(`${s.defaultProvider}/${s.defaultModel}`);
	for (const m of scoped) add(m);
	const counts = new Map<string, number>();
	const root = join(agentDir, "sessions");
	if (existsSync(root)) {
		const files: Array<{ f: string; t: number }> = [];
		for (const d of readdirSync(root)) {
			const dd = join(root, d);
			if (!statSync(dd).isDirectory()) continue;
			for (const f of readdirSync(dd)) if (f.endsWith(".jsonl")) files.push({ f: join(dd, f), t: statSync(join(dd, f)).mtimeMs });
		}
		for (const { f } of files.sort((a, b) => b.t - a.t).slice(0, recentFiles)) {
			for (const line of readFileSync(f, "utf8").split("\n")) {
				if (!line.includes('"assistant"')) continue;
				try {
					const m = JSON.parse(line).message as { role?: string; provider?: string; model?: string } | undefined;
					if (m?.role === "assistant" && m.provider && m.model) {
						const ref = normalizeModelId(m.provider, m.model);
						if (ref) counts.set(ref, (counts.get(ref) ?? 0) + 1);
					}
				} catch {
					/* partial line */
				}
			}
		}
	}
	for (const [m] of [...counts].sort((a, b) => b[1] - a[1])) add(m);
	return out;
}

/** Models whose "provider/id" contains every word of the query (case-insensitive). */
export function searchModels(available: string[], query: string): string[] {
	const words = query.toLowerCase().split(/\s+/).filter(Boolean);
	if (!words.length) return [];
	const hits = available.filter((m) => words.every((w) => m.toLowerCase().includes(w)));
	const exact = hits.find((m) => m.toLowerCase() === query.trim().toLowerCase());
	return exact ? [exact] : hits;
}
