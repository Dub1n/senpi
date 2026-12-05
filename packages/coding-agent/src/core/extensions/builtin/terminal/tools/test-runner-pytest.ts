import { randomUUID } from "node:crypto";
import {
	closeSync,
	constants,
	fstatSync,
	lstatSync,
	mkdtempSync,
	openSync,
	readSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { tmpdir } from "node:os";
import type { PreparedTestRun } from "./spawn.ts";
import { pytestPluginSource } from "./test-runner-pytest-worker-source.ts";

export interface PytestCommand {
	readonly args: readonly string[];
	readonly executable?: string;
}

interface PytestReceipt {
	readonly kind: "senpi-pytest-run";
	readonly version: 1;
	readonly runId: string;
	readonly complete: true;
	readonly exitStatus: number;
	readonly cases: number;
	readonly passed: number;
	readonly failed: number;
	readonly skipped: number;
	readonly collectionErrors: number;
	readonly hookErrors: number;
}

const MAX_RECEIPT_BYTES = 4096;

/**
 * Recognize direct pytest commands and the supported Python module invocations.
 */
export function recognizePytestCommand(tokens: readonly string[]): PytestCommand | undefined {
	if (tokens[0] === "pytest") return { args: tokens.slice(1) };
	if ((tokens[0] === "python" || tokens[0] === "python3") && tokens[1] === "-m" && tokens[2] === "pytest") {
		return { args: tokens.slice(3), executable: tokens[0] };
	}
	return undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function parseReceipt(value: unknown, runId: string): PytestReceipt | undefined {
	if (!isRecord(value)) return undefined;
	const keys = [
		"kind",
		"version",
		"runId",
		"complete",
		"exitStatus",
		"cases",
		"passed",
		"failed",
		"skipped",
		"collectionErrors",
		"hookErrors",
	];
	if (Object.keys(value).length !== keys.length || keys.some((key) => !(key in value))) return undefined;
	if (
		value.kind !== "senpi-pytest-run" ||
		value.version !== 1 ||
		value.runId !== runId ||
		value.complete !== true ||
		!isCount(value.exitStatus) ||
		!isCount(value.cases) ||
		!isCount(value.passed) ||
		!isCount(value.failed) ||
		!isCount(value.skipped) ||
		!isCount(value.collectionErrors) ||
		!isCount(value.hookErrors) ||
		value.cases !== value.passed + value.failed + value.skipped
	)
		return undefined;
	return {
		kind: "senpi-pytest-run",
		version: 1,
		runId,
		complete: true,
		exitStatus: value.exitStatus,
		cases: value.cases,
		passed: value.passed,
		failed: value.failed,
		skipped: value.skipped,
		collectionErrors: value.collectionErrors,
		hookErrors: value.hookErrors,
	};
}

function readReceipt(path: string, runId: string): PytestReceipt | undefined {
	let descriptor: number | undefined;
	try {
		const before = lstatSync(path);
		if (!before.isFile() || before.isSymbolicLink() || before.size > MAX_RECEIPT_BYTES) return undefined;
		descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
		const opened = fstatSync(descriptor);
		if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.size > MAX_RECEIPT_BYTES)
			return undefined;
		const buffer = Buffer.alloc(MAX_RECEIPT_BYTES + 1);
		const bytesRead = readSync(descriptor, buffer, 0, buffer.length, 0);
		const after = fstatSync(descriptor);
		const current = lstatSync(path);
		if (
			bytesRead > MAX_RECEIPT_BYTES ||
			after.size !== opened.size ||
			after.mtimeMs !== opened.mtimeMs ||
			after.ctimeMs !== opened.ctimeMs ||
			current.isSymbolicLink() ||
			current.dev !== opened.dev ||
			current.ino !== opened.ino
		)
			return undefined;
		const serialized = buffer.subarray(0, bytesRead).toString("utf8");
		const receipt = parseReceipt(JSON.parse(serialized) as unknown, runId);
		if (receipt === undefined || JSON.stringify(receipt) !== serialized) return undefined;
		return receipt;
	} catch {
		return undefined;
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
}

/**
 * Prepare one local pytest run and accept only its complete case receipt.
 */
export async function preparePytestRun(
	args: readonly string[],
	_cwd: string,
	options: {
		readonly launcher?: "direct" | "bun-script";
		readonly cwd?: string;
		readonly executable?: string;
	} = {},
): Promise<
	PreparedTestRun & {
		environment(env: Readonly<Record<string, string | undefined>>): Readonly<Record<string, string | undefined>>;
	}
> {
	if (options.launcher === "bun-script")
		throw new Error("The pytest adapter does not support the bun-script launcher.");
	if (
		args.some((arg) =>
			/^(?:-h|--help|--version|--fixtures(?:-per-test)?|--trace-config|--collect-only|--co|--setup-plan|--sw|--stepwise|--debug)(?:=|$)/.test(
				arg,
			),
		)
	)
		throw new Error("The pytest adapter requires a normal test run, not collection, help, or interactive mode.");

	const directory = mkdtempSync(join(tmpdir(), "senpi-pytest-"));
	const runId = randomUUID();
	const receiptPath = join(directory, "receipt.json");
	try {
		writeFileSync(join(directory, "senpi_pytest_plugin.py"), pytestPluginSource, { mode: 0o600 });
	} catch (error) {
		rmSync(directory, { recursive: true, force: true });
		throw error;
	}

	const command = options.executable ?? "pytest";
	const argsPrefix = options.executable === undefined ? [] : ["-m", "pytest"];
	let finished = false;
	let disposed = false;
	return {
		command,
		args: [...argsPrefix, "-p", "senpi_pytest_plugin", ...args],
		environment(env) {
			const pythonPath = env.PYTHONPATH;
			return {
				...env,
				PYTHONPATH: [directory, ...(pythonPath === undefined ? [] : [pythonPath])].join(delimiter),
				SENPI_PYTEST_RECEIPT: receiptPath,
				SENPI_PYTEST_RUN_ID: runId,
			};
		},
		finish(exit) {
			if (finished || disposed) return undefined;
			finished = true;
			if (
				exit === null ||
				exit.cancelled ||
				exit.timedOut ||
				exit.signal !== null ||
				(exit.exitCode !== 0 && exit.exitCode !== 1)
			)
				return undefined;
			const receipt = readReceipt(receiptPath, runId);
			if (
				receipt === undefined ||
				receipt.exitStatus !== exit.exitCode ||
				receipt.cases === 0 ||
				receipt.collectionErrors !== 0 ||
				receipt.hookErrors !== 0 ||
				(exit.exitCode === 0 && receipt.failed !== 0) ||
				(exit.exitCode === 1 && receipt.failed === 0)
			)
				return undefined;
			return {
				version: 1,
				runner: "pytest",
				passed: receipt.passed,
				failed: receipt.failed,
				skipped: receipt.skipped,
			};
		},
		dispose() {
			if (disposed) return;
			disposed = true;
			try {
				rmSync(directory, { recursive: true, force: true });
			} catch {
				return;
			}
		},
	};
}
