import type { PreparedTestRun } from "./spawn.ts";
import { readTestPackageScript } from "./test-runner-package-script.ts";
import { prepareReceiptRun } from "./test-runner-receipt.ts";

function isWrapper(argument: string | undefined): argument is string {
	return argument === "scripts/test-playwright.mjs" || argument === "./scripts/test-playwright.mjs";
}

/** Recognize direct Playwright and the project wrapper that forwards its test arguments. */
function playableArgs(tokens: readonly string[]): readonly string[] | undefined {
	if (tokens[0] === "playwright" && tokens[1] === "test") return tokens.slice(2);
	if (tokens[0] === "node" && isWrapper(tokens[1])) return tokens.slice(1);
	return undefined;
}

export function recognizePlaywrightCommand(tokens: readonly string[], cwd: string) {
	if (tokens[0] === "playwright" && tokens[1] === "test") return { args: tokens.slice(2) };
	if (tokens[0] === "node" && isWrapper(tokens[1])) {
		return { executable: "node", script: tokens[1], args: tokens.slice(2) };
	}
	const wrapped = readTestPackageScript(tokens, cwd);
	if (wrapped === undefined || playableArgs(wrapped.scriptArgs) === undefined) return undefined;
	return { args: wrapped.commandArgs, executable: wrapped.executable };
}

export async function preparePlaywrightRun(
	args: readonly string[],
	cwd: string,
	options: {
		readonly launcher?: "direct" | "bun-script";
		readonly executable?: string;
		readonly script?: string;
	} = {},
): Promise<PreparedTestRun> {
	const wrapped = options.executable === "npm" || options.executable === "bun";
	const script = wrapped ? readTestPackageScript([options.executable ?? "", ...args], cwd) : undefined;
	const effective = script === undefined ? args : playableArgs(script.scriptArgs);
	if (
		options.launcher === "bun-script" ||
		(wrapped && script === undefined) ||
		effective === undefined ||
		effective.some((arg) => /^(?:-h|--help|--list|--ui(?:-host|-port)?|--debug)(?:=|$)/.test(arg))
	) {
		throw new Error("The Playwright adapter requires a non-interactive test run.");
	}
	return prepareReceiptRun("playwright", ({ path, runId, write }) => {
		const reporter = write(
			"reporter.cjs",
			`const { writeFileSync } = require("node:fs");

module.exports = class SummaryReporter {
	printsToStdio() { return false; }
	onBegin(config, suite) { this.suite = suite; }
	onError() { this.runError = true; }
	onEnd(result) { this.status = result.status; }
	onExit() {
		if (this.runError || !this.suite || !["passed", "failed"].includes(this.status)) return;
		let passed = 0, failed = 0, skipped = 0;
		for (const test of this.suite.allTests()) {
			if (!test.results.length || test.results.at(-1).status === "interrupted") return;
			switch (test.outcome()) {
				case "expected":
				case "flaky": passed++; break;
				case "unexpected": failed++; break;
				case "skipped": skipped++; break;
				default: return;
			}
		}
		try {
			writeFileSync(${JSON.stringify(path)}, JSON.stringify({
				runId: ${JSON.stringify(runId)}, exitCode: this.status === "passed" ? 0 : 1,
				passed, failed, skipped,
			}), { mode: 0o600, flag: "wx" });
		} catch {
			// Keep the original Playwright result if publication fails.
		}
	}
};
`,
		);
		return {
			command: script?.executable ?? (options.script === undefined ? "playwright" : "node"),
			args: script !== undefined ? args : [options.script ?? "test", ...args],
			environment(env) {
				return env.PW_TEST_REPORTER === undefined && env.PWDEBUG !== "1"
					? { ...env, PW_TEST_REPORTER: reporter }
					: env;
			},
		};
	});
}
