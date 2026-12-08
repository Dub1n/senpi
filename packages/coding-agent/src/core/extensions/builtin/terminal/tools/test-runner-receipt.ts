import { randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PreparedTestRun } from "./spawn.ts";
import { readTestSummary } from "./test-summary.ts";

const MAX_RECEIPT_BYTES = 4096;

interface ReceiptFiles {
	readonly path: string;
	readonly runId: string;
	write(name: string, source: string): string;
}

/** A private, single-use receipt for an adapter that reports normalized case counts. */
export function prepareReceiptRun(
	runner: string,
	setup: (files: ReceiptFiles) => Pick<PreparedTestRun, "command" | "args" | "environment">,
): PreparedTestRun {
	const directory = mkdtempSync(join(tmpdir(), `senpi-${runner}-`));
	const path = join(directory, "receipt.json");
	const runId = randomUUID();
	let closed = false;
	const dispose = () => {
		if (closed) return;
		closed = true;
		try {
			rmSync(directory, { recursive: true, force: true });
		} catch {
			// A failed cleanup must not change the command's result.
		}
	};
	try {
		const invocation = setup({
			path,
			runId,
			write(name, source) {
				const file = join(directory, name);
				writeFileSync(file, source, { mode: 0o600 });
				return file;
			},
		});
		let finished = false;
		return {
			...invocation,
			finish(exit) {
				if (closed || finished) return undefined;
				finished = true;
				if (exit === null || exit.cancelled || exit.timedOut || exit.signal !== null) return undefined;
				if (exit.exitCode !== 0 && exit.exitCode !== 1) return undefined;
				const receipt = readReceipt(path);
				if (receipt?.runId !== runId || receipt.exitCode !== exit.exitCode) return undefined;
				const summary = readTestSummary({ ...receipt, version: 1, runner });
				return summary && (summary.failed === 0) === (exit.exitCode === 0) ? summary : undefined;
			},
			dispose,
		};
	} catch (error) {
		dispose();
		throw error;
	}
}

function readReceipt(path: string): Record<string, unknown> | undefined {
	let descriptor: number | undefined;
	try {
		descriptor = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
		const before = fstatSync(descriptor);
		if (!before.isFile() || before.size > MAX_RECEIPT_BYTES) return undefined;
		const buffer = Buffer.alloc(MAX_RECEIPT_BYTES + 1);
		const bytes = readSync(descriptor, buffer, 0, buffer.length, 0);
		const after = fstatSync(descriptor);
		if (bytes !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs) return undefined;
		const data: unknown = JSON.parse(buffer.subarray(0, bytes).toString("utf8"));
		if (typeof data !== "object" || data === null || Array.isArray(data)) return undefined;
		return data as Record<string, unknown>;
	} catch {
		return undefined;
	} finally {
		if (descriptor !== undefined) closeSync(descriptor);
	}
}
