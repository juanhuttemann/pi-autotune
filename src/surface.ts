import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { existsSync } from "node:fs";
import { type Tree, writeTree } from "./tree.ts";
import { escapeRe, rmrf, runProc } from "./util.ts";

/*
 * The editable surface: an overlay on the user's pi agent dir. Each part uses a mechanism
 * pi already has:
 *   APPEND_SYSTEM.md          appended to the system prompt, sent with EVERY request
 *   skills/<n>/SKILL.md       name + description listed in the prompt; body read on demand
 *   skills/<n>/<files>        files bundled with that skill, referenced relative to it
 *   prompts/<n>.md            reusable Pi prompt template (slash command `/<n>` with $1/$@)
 *   settings.overlay.json     allowlisted Pi runtime tuning knobs merged into settings.json
 *                             (defaultTools +/- deltas, codemode, defaultThinkingLevel, compaction)
 *   extensions/<n>.ts         a pi extension: tools, hooks, SDK subagents, memory, context
 *                             (or extensions/<n>/index.ts with more .ts files next to it)
 *   extensions/<n>.check.json scripted runs that show the extension working (extcheck.ts)
 */
const SURFACE = [
	/^APPEND_SYSTEM\.md$/,
	/^skills\/[a-z0-9][a-z0-9-]*\/SKILL\.md$/,
	/^skills\/[a-z0-9][a-z0-9-]*\/[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)*$/,
	/^prompts\/[a-z0-9][a-z0-9-]*\.md$/,
	/^settings\.overlay\.json$/,
	/^extensions\/[a-z0-9][a-z0-9-]*(\.ts|\.check\.json)$/,
	/^extensions\/[a-z0-9][a-z0-9-]*\/[a-z0-9][A-Za-z0-9_-]*\.ts$/,
];

const KNOWN_DELTA_TOOLS = new Set(["read", "bash", "powershell", "edit", "write", "grep", "find", "ls", "codemode", "tool_search"]);
const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const SETTINGS_KEYS = new Set(["defaultTools", "codemode", "defaultThinkingLevel", "compaction"]);

const PATH_REF = /(?<![\w/$.])((?:scripts|references|assets|templates)\/[A-Za-z0-9_.\-/]*[A-Za-z0-9_-])/g;
const ABS_PATH = /(\/tmp\/\S*|\/home\/\S*|\/Users\/\S*|[A-Za-z]:\\\S*|pi-autotune-work\S*)/g;

export interface ValidateOpts {
	/** Distinctive names from task workspaces; an installed overlay must not mention them. */
	forbidden: Set<string>;
	/** Skills the user's pi already has (outside the overlay this tool owns). */
	existingSkills: Set<string>;
	/** Skills this tool installed earlier; re-proposing one is allowed, not a collision. */
	ownedSkills?: Set<string>;
	alwaysOnMax: number;
	/** Extensions the user's pi already has (outside the overlay this tool owns). */
	existingExtensions?: Set<string>;
	/** Prompt templates the user's pi already has (outside the overlay this tool owns). */
	existingPrompts?: Set<string>;
	/** Prompt templates this tool installed earlier; re-proposing one is allowed. */
	ownedPrompts?: Set<string>;
}

/** Prompt template names (`prompts/<name>.md`) in this tree. */
export function promptNames(tree: Tree): string[] {
	return Object.keys(tree)
		.map((r) => /^prompts\/([a-z0-9][a-z0-9-]*)\.md$/.exec(r)?.[1])
		.filter((x): x is string => !!x);
}

/** Validate allowlisted Pi runtime tuning knobs in `settings.overlay.json`. */
export function validateSettingsOverlay(text: string): string[] {
	let raw: unknown;
	try {
		raw = JSON.parse(text);
	} catch (e) {
		return [`settings.overlay.json: invalid JSON: ${(e as Error).message}`];
	}
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["settings.overlay.json: must be a JSON object"];
	const obj = raw as Record<string, unknown>;
	const errs: string[] = [];
	for (const k of Object.keys(obj)) {
		if (!SETTINGS_KEYS.has(k)) errs.push(`settings.overlay.json: unsupported key \`${k}\` (allowed: ${[...SETTINGS_KEYS].join(", ")})`);
	}
	if ("defaultTools" in obj) {
		const dt = obj.defaultTools;
		if (!Array.isArray(dt) || !dt.length || !dt.every((x) => typeof x === "string")) {
			errs.push("settings.overlay.json: defaultTools must be a non-empty array of +tool/-tool deltas");
		} else {
			for (const entry of dt as string[]) {
				if (!/^[+-][a-z_]+$/.test(entry) || !KNOWN_DELTA_TOOLS.has(entry.slice(1)))
					errs.push(`settings.overlay.json: defaultTools entry \`${entry}\` must be +/- one of ${[...KNOWN_DELTA_TOOLS].join(", ")}`);
			}
		}
	}
	if ("defaultThinkingLevel" in obj) {
		if (typeof obj.defaultThinkingLevel !== "string" || !THINKING_LEVELS.has(obj.defaultThinkingLevel))
			errs.push(`settings.overlay.json: defaultThinkingLevel must be one of ${[...THINKING_LEVELS].join(", ")}`);
	}
	if ("codemode" in obj) {
		const cm = obj.codemode;
		if (!cm || typeof cm !== "object" || Array.isArray(cm)) errs.push("settings.overlay.json: codemode must be an object");
		else {
			const c = cm as Record<string, unknown>;
			for (const k of Object.keys(c)) if (k !== "mode" && k !== "inlineBudget") errs.push(`settings.overlay.json: unknown codemode key \`${k}\``);
			if ("mode" in c && c.mode !== "on" && c.mode !== "only") errs.push('settings.overlay.json: codemode.mode must be "on" or "only"');
			if ("inlineBudget" in c && (typeof c.inlineBudget !== "number" || !Number.isInteger(c.inlineBudget) || c.inlineBudget < 0 || c.inlineBudget > 20000))
				errs.push("settings.overlay.json: codemode.inlineBudget must be an integer between 0 and 20000");
		}
	}
	if ("compaction" in obj) {
		const cp = obj.compaction;
		if (!cp || typeof cp !== "object" || Array.isArray(cp)) errs.push("settings.overlay.json: compaction must be an object");
		else {
			const c = cp as Record<string, unknown>;
			for (const k of Object.keys(c))
				if (!["enabled", "reserveTokens", "keepRecentTokens"].includes(k)) errs.push(`settings.overlay.json: unknown compaction key \`${k}\``);
			if ("enabled" in c && typeof c.enabled !== "boolean") errs.push("settings.overlay.json: compaction.enabled must be boolean");
			for (const nk of ["reserveTokens", "keepRecentTokens"])
				if (nk in c && (typeof c[nk] !== "number" || !Number.isInteger(c[nk]) || (c[nk] as number) < 0))
					errs.push(`settings.overlay.json: compaction.${nk} must be a non-negative integer`);
		}
	}
	return errs;
}

/** The extension a path belongs to, or null. */
export function extensionOf(rel: string): string | null {
	return /^extensions\/([^/]+?)(?:\.ts|\.check\.json|\/.+)$/.exec(rel)?.[1] ?? null;
}

/** Extensions pi would load from this tree (a lone check file is not one). */
export function extensionNames(tree: Tree): string[] {
	const names = Object.keys(tree).map((r) => /^extensions\/([^/]+?)(?:\.ts|\/index\.ts)$/.exec(r)?.[1]);
	return [...new Set(names.filter((x): x is string => !!x))];
}

export function skillNames(tree: Tree): string[] {
	return Object.keys(tree)
		.map((r) => /^skills\/([^/]+)\/SKILL\.md$/.exec(r)?.[1])
		.filter((x): x is string => !!x);
}

/** Structure + portability + generality. Every message is fed back to the editor verbatim. */
export function validate(tree: Tree, o: ValidateOpts): string[] {
	const errs: string[] = [];
	for (const rel of Object.keys(tree)) {
		if (!SURFACE.some((r) => r.test(rel)))
			errs.push(`off-surface path: ${rel} (allowed: APPEND_SYSTEM.md, skills/<name>/..., prompts/<name>.md, settings.overlay.json, extensions/<name>.ts, extensions/<name>/*.ts, extensions/<name>.check.json)`);
	}
	const always = tree["APPEND_SYSTEM.md"] ?? "";
	if (always.length > o.alwaysOnMax)
		errs.push(`APPEND_SYSTEM.md is ${always.length} chars; cap ${o.alwaysOnMax} (it is sent with every request)`);
	if (/\{\{|\{[A-Za-z_][A-Za-z0-9_]*\}/.test(always)) errs.push("APPEND_SYSTEM.md contains template braces");
	if (/pi-autotune:(begin|end)/.test(always)) errs.push("APPEND_SYSTEM.md must not contain pi-autotune markers");
	for (const m of always.matchAll(PATH_REF))
		errs.push(`APPEND_SYSTEM.md references \`${m[1]}\`: bundle files inside a skill and reference them from its SKILL.md`);
	const skills = skillNames(tree);
	for (const name of skills) {
		const text = tree[`skills/${name}/SKILL.md`];
		const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
		if (!fm) {
			errs.push(`skills/${name}/SKILL.md: missing YAML frontmatter`);
			continue;
		}
		if (!new RegExp(`^name:\\s*['"]?${escapeRe(name)}['"]?\\s*$`, "m").test(fm[1]))
			errs.push(`skills/${name}/SKILL.md: frontmatter \`name:\` must be \`${name}\``);
		if (!/^description:\s*\S/m.test(fm[1])) errs.push(`skills/${name}/SKILL.md: frontmatter needs \`description:\``);
		if (!always.includes(name)) errs.push(`skill \`${name}\` has no trigger line in APPEND_SYSTEM.md, so it would rarely be used`);
		if (o.existingSkills.has(name) && !o.ownedSkills?.has(name))
			errs.push(`skill \`${name}\` collides with a skill the user's pi already has`);
		for (const m of new Set([...text.matchAll(PATH_REF)].map((x) => x[1])))
			if (!(`skills/${name}/${m}` in tree)) errs.push(`skills/${name}/SKILL.md references \`${m}\`, which is not in skills/${name}/`);
	}
	for (const rel of Object.keys(tree)) {
		if (rel.startsWith("skills/") && !skills.includes(rel.split("/")[1])) errs.push(`${rel}: skill directory without SKILL.md`);
	}
	for (const name of promptNames(tree)) {
		const text = tree[`prompts/${name}.md`];
		const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
		if (!body) errs.push(`prompts/${name}.md: prompt template body is empty`);
		if (o.existingPrompts?.has(name) && !o.ownedPrompts?.has(name))
			errs.push(`prompt template \`${name}\` collides with a template the user's pi already has`);
	}
	if ("settings.overlay.json" in tree) {
		errs.push(...validateSettingsOverlay(tree["settings.overlay.json"]));
	}
	const exts = extensionNames(tree);
	for (const name of exts) {
		if (`extensions/${name}.ts` in tree && `extensions/${name}/index.ts` in tree) errs.push(`extension \`${name}\` exists both as a file and as a folder; keep one`);
		if (o.existingExtensions?.has(name)) errs.push(`extension \`${name}\` collides with an extension the user's pi already has`);
	}
	for (const rel of Object.keys(tree)) {
		const name = extensionOf(rel);
		if (name && !exts.includes(name)) errs.push(`${rel}: there is no extensions/${name}.ts (or extensions/${name}/index.ts) for it`);
	}
	for (const [rel, text] of Object.entries(tree)) {
		if (/\$PI_HARNESS\b|\$\{?PI_AUTOTUNE/.test(text)) errs.push(`${rel}: uses a harness-only variable that does not exist in the user's pi`);
		for (const bad of new Set([...text.matchAll(ABS_PATH)].map((m) => m[1])))
			errs.push(`${rel}: absolute/temporary path \`${bad}\` will not exist in the user's pi`);
		const hits = [...o.forbidden].filter((n) => new RegExp(`(?<![\\w.-])${escapeRe(n)}(?![\\w-])`).test(text)).sort();
		if (hits.length)
			errs.push(
				`${rel}: names things from a task workspace ${JSON.stringify(hits)}. This overlay is installed for ALL future tasks: state the general rule, not this repo's files/functions`,
			);
	}
	return errs;
}

function onPath(bin: string): boolean {
	if (bin.includes("/")) return existsSync(bin);
	return (process.env.PATH ?? "").split(delimiter).some((d) => d && existsSync(join(d, bin)));
}

/**
 * Bundled scripts must run on this machine: a shebang whose interpreter is on PATH, and a
 * clean syntax check for the languages we can check without executing anything.
 */
export async function checkScripts(tree: Tree): Promise<string[]> {
	const errs: string[] = [];
	const scripts = Object.keys(tree).filter((r) => /^skills\/[^/]+\/scripts\/[^/]+$/.test(r));
	if (!scripts.length) return errs;
	const dir = mkdtempSync(join(tmpdir(), "pi-autotune-scripts-"));
	try {
		writeTree(tree, dir);
		for (const rel of scripts) {
			const text = tree[rel];
			const she = /^#!\s*(\S+)(?:\s+(\S+))?/.exec(text);
			if (!she) {
				errs.push(`${rel}: needs a shebang line (e.g. #!/usr/bin/env python3) so the agent can run it directly`);
				continue;
			}
			const interp = she[1].endsWith("/env") ? she[2] : she[1];
			if (!interp || !onPath(interp)) {
				errs.push(`${rel}: interpreter \`${interp}\` is not installed on this machine; use python3 or sh`);
				continue;
			}
			const base = interp.split("/").pop() ?? "";
			const p = join(dir, rel);
			const check: [string, string[]] | null = /^python/.test(base)
				? [interp, ["-c", "import ast,sys; ast.parse(open(sys.argv[1]).read(), sys.argv[1])", p]]
				: /^(sh|bash|dash|zsh)$/.test(base)
					? [interp, ["-n", p]]
					: /^node$/.test(base)
						? [interp, ["--check", p]]
						: null;
			if (check) {
				const r = await runProc(check[0], check[1], { timeoutMs: 20_000 });
				if (r.code !== 0) errs.push(`${rel}: syntax check failed: ${(r.stderr || r.stdout).trim().slice(0, 400)}`);
			}
		}
	} finally {
		rmrf(dir);
	}
	return errs;
}

/** Distinctive identifiers (file names, snake_case, camelCase); plain words stay usable. */
export function distinctiveNames(names: Iterable<string>): Set<string> {
	const generic = new Set(["README.md", "README", "tests", "docs", "data", "test", "main", "utils", "index.ts", "index.js",
		"__init__.py", "conftest.py", "setup.py", "package.json", "tsconfig.json", "Makefile", "LICENSE", "SKILL.md",
		"APPEND_SYSTEM.md", "AGENTS.md", "CLAUDE.md", "pyproject.toml", "Cargo.toml", "go.mod", ".gitignore"]);
	const out = new Set<string>();
	for (const n of names) {
		if (generic.has(n) || n.length <= 3) continue;
		if (n.includes(".") || n.replace(/^_+|_+$/g, "").includes("_") || /[a-z][A-Z]/.test(n)) out.add(n);
	}
	return out;
}

const DEF_RE = /^\s*(?:export\s+)?(?:async\s+)?(?:def|class|function|func|fn|interface|type|struct)\s+([A-Za-z_]\w{3,})/gm;

export function definedNames(text: string): string[] {
	return [...text.matchAll(DEF_RE)].map((m) => m[1]);
}
