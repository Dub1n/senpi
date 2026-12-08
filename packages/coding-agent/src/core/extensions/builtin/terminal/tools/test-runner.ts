import type { PreparedTestRun } from "./spawn.ts";
import { recognizeVitestCommand } from "./test-runner-contract.ts";
import { prepareGoTestRun, recognizeGoTestCommand } from "./test-runner-go.ts";
import { prepareGradleTestRun, recognizeGradleTestCommand } from "./test-runner-gradle.ts";
import { prepareNodeTestRun, recognizeNodeTestCommand } from "./test-runner-node.ts";
import { preparePlaywrightRun, recognizePlaywrightCommand } from "./test-runner-playwright.ts";
import { preparePytestRun, recognizePytestCommand } from "./test-runner-pytest.ts";
import { prepareUnittestRun, recognizeUnittestCommand } from "./test-runner-unittest.ts";
import { prepareVitestRun } from "./test-runner-vitest.ts";

interface TestRunnerOptions {
	readonly launcher?: "direct" | "bun-script";
	readonly cwd?: string;
	readonly executable?: string;
	readonly script?: string;
}

interface TestRunnerInvocation extends TestRunnerOptions {
	readonly args: readonly string[];
}

interface TestRunnerAdapter {
	readonly title: string;
	readonly wrappedPermissionCommand?: string;
	recognize(tokens: readonly string[], cwd: string): TestRunnerInvocation | undefined;
	prepare(args: readonly string[], cwd: string, options: TestRunnerOptions): Promise<PreparedTestRun>;
}

const adapters = {
	vitest: {
		title: "vitest run",
		wrappedPermissionCommand: "bun run test; vitest run",
		recognize: recognizeVitestCommand,
		prepare: prepareVitestRun,
	},
	pytest: { title: "pytest", recognize: recognizePytestCommand, prepare: preparePytestRun },
	node: { title: "node --test", recognize: recognizeNodeTestCommand, prepare: prepareNodeTestRun },
	playwright: { title: "playwright test", recognize: recognizePlaywrightCommand, prepare: preparePlaywrightRun },
	unittest: { title: "python3 -m unittest", recognize: recognizeUnittestCommand, prepare: prepareUnittestRun },
	go: { title: "go test", recognize: recognizeGoTestCommand, prepare: prepareGoTestRun },
	gradle: { title: "gradle test", recognize: recognizeGradleTestCommand, prepare: prepareGradleTestRun },
} satisfies Record<string, TestRunnerAdapter>;

type TestRunner = keyof typeof adapters;
export const testRunnerNames = Object.keys(adapters) as TestRunner[];

export interface TestRunnerRequest extends TestRunnerInvocation {
	readonly runner: TestRunner;
}

export function isTestRunner(runner: unknown): runner is TestRunner {
	return typeof runner === "string" && Object.hasOwn(adapters, runner);
}

export function testRunnerTitle(runner: TestRunner): string {
	return adapters[runner].title;
}

export function testRunnerPermissionCommand(runner: TestRunner, launcher: unknown): string {
	const adapter: TestRunnerAdapter = adapters[runner];
	return (launcher === "bun-script" ? adapter.wrappedPermissionCommand : undefined) ?? adapter.title;
}

/** Recognize only bare argv-like commands, never shell compositions or expansions. */
export function classifyTestRunnerCommand(command: string, cwd: string): TestRunnerRequest | undefined {
	if (/[\u0000-\u001f\u007f]/.test(command)) return undefined;
	const tokens = command.replace(/^ +| +$/g, "").split(/ +/);
	// Only Node gets bare glob arguments; they are passed to its own test-file resolver.
	if (tokens[0] === "node" && tokens.every((token) => /^[A-Za-z0-9_./:@%+=,*?-]+$/.test(token))) {
		const invocation = recognizeNodeTestCommand(tokens, cwd);
		if (invocation !== undefined) return { runner: "node", ...invocation };
	}
	if (tokens.some((token) => !/^[A-Za-z0-9_./:@%+=,-]+$/.test(token))) return undefined;
	for (const runner of testRunnerNames) {
		const invocation = adapters[runner].recognize(tokens, cwd);
		if (invocation !== undefined) return { runner, ...invocation };
	}
	return undefined;
}

export async function prepareTestRun(
	runner: string,
	args: readonly string[],
	cwd: string,
	options: TestRunnerOptions = {},
): Promise<PreparedTestRun> {
	if (!isTestRunner(runner)) throw new Error(`Unsupported test runner: ${runner}`);
	return adapters[runner].prepare(args, cwd, options);
}
