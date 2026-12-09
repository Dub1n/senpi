import { pathToFileURL } from "node:url";
import type { PreparedTestRun } from "./spawn.ts";
import { readTestPackageScript } from "./test-runner-package-script.ts";
import { prepareReceiptRun } from "./test-runner-receipt.ts";

const testFlags = new Set(["--test", "--test-only", "--experimental-test-coverage"]);
const valueFlags = new Set([
	"--import",
	"--require",
	"-r",
	"--test-concurrency",
	"--test-name-pattern",
	"--test-skip-pattern",
	"--test-shard",
	"--test-timeout",
]);

/** Decode literal quoted test filters, never replace shell evaluation with argv. */
export function tokenizeNodeTestCommand(command: string): string[] | undefined {
	if (!/^node(?: |$)/.test(command)) return undefined;
	const token =
		/(?:(--test-(?:name|skip)-pattern)(=| +)(?:"([^"$`\\!]*)"|'([^']*)')|([A-Za-z0-9_./:@%+=,*?-]+))(?= |$) */gy;
	const args: string[] = [];
	let end = 0;
	for (let match = token.exec(command); match; match = token.exec(command)) {
		end = token.lastIndex;
		const [, flag, separator, doubleQuoted, singleQuoted, bare] = match;
		if (bare !== undefined) {
			if (
				/[*?]/.test(bare) &&
				(/^--test-(?:name|skip)-pattern=/.test(bare) || /^--test-(?:name|skip)-pattern$/.test(args.at(-1) ?? ""))
			)
				return undefined;
			args.push(bare);
		} else if (separator === "=") args.push(`${flag}=${doubleQuoted ?? singleQuoted ?? ""}`);
		else if (flag !== undefined) args.push(flag, doubleQuoted ?? singleQuoted ?? "");
	}
	return end === command.length ? args : undefined;
}

/** Keep Node options that don't run scripts, select another reporter, or leave a watcher alive. */
function operandsStart(args: readonly string[]): number | undefined {
	let test = false;
	let i = 0;
	for (; i < args.length; i++) {
		const current = args[i] ?? "";
		if (current === "--" || !current.startsWith("-")) break;
		const key = current.split("=", 1)[0] ?? "";
		if (testFlags.has(current)) {
			test ||= current === "--test";
		} else if (valueFlags.has(key)) {
			if (current === key && ++i >= args.length) return undefined;
		} else {
			return undefined;
		}
	}
	return test ? i : undefined;
}

/** Recognize the direct Node CLI, including Node's own test-file glob syntax. */
export function recognizeNodeTestCommand(tokens: readonly string[], cwd: string) {
	const wrapped = tokens[0] === "node" ? undefined : readTestPackageScript(tokens, cwd);
	const command = wrapped?.scriptArgs ?? tokens;
	if (command[0] !== "node") return undefined;
	const args = command.slice(1);
	const start = operandsStart(args);
	if (start === undefined) return undefined;
	for (let i = 0; i < start; i++) {
		const arg = args[i] ?? "";
		if (/^--test-(?:name|skip)-pattern(?:=|$)/.test(arg)) {
			if (!arg.includes("=")) i++;
		} else if (/[*?]/.test(arg)) return undefined;
	}
	return wrapped === undefined ? { args } : { args: wrapped.commandArgs, executable: wrapped.executable };
}

export async function prepareNodeTestRun(
	args: readonly string[],
	cwd: string,
	options: { readonly launcher?: "direct" | "bun-script"; readonly executable?: string } = {},
): Promise<PreparedTestRun> {
	const wrapped = options.executable === "npm" || options.executable === "bun";
	const invocation = args.includes("--test") ? args : ["--test", ...args];
	if (
		options.launcher === "bun-script" ||
		(wrapped
			? recognizeNodeTestCommand([options.executable ?? "", ...args], cwd) === undefined
			: operandsStart(invocation) === undefined)
	) {
		throw new Error("The Node adapter requires a direct node --test run with the default reporter.");
	}
	return prepareReceiptRun("node", ({ path, runId, write }) => {
		const reporter = write(
			"reporter.mjs",
			`import { writeFileSync } from "node:fs";
import { compose } from "node:stream";
import { spec, tap } from "node:test/reporters";

async function* observe(source) {
	let summary;
	for await (const event of source) {
		if (event.type === "test:summary" && event.data.file === undefined) summary = event.data;
		yield event;
	}
	const counts = summary?.counts;
	if (!counts || counts.cancelled !== 0 || (summary.success ? counts.failed !== 0 : counts.failed === 0)) return;
	try {
		writeFileSync(${JSON.stringify(path)}, JSON.stringify({
			runId: ${JSON.stringify(runId)}, exitCode: summary.success ? 0 : 1,
			passed: counts.passed, failed: counts.failed, skipped: counts.skipped + counts.todo,
		}), { mode: 0o600, flag: "wx" });
	} catch {
		// Report publication is optional, even when the tests run normally.
	}
}

export default async function* report(source) {
	yield* compose(observe(source), process.stdout.isTTY ? spec() : tap);
}
`,
		);
		const option = `--test-reporter=${pathToFileURL(reporter).href}`;
		return {
			command: wrapped ? (options.executable ?? "node") : "node",
			args: wrapped ? args : invocation,
			environment(env) {
				const original = env.NODE_OPTIONS ?? "";
				return original.includes("--test-reporter")
					? env
					: { ...env, NODE_OPTIONS: original ? `${original} ${option}` : option };
			},
		};
	});
}
