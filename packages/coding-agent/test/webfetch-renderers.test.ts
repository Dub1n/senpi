import { describe, expect, it } from "vitest";
import { isSemanticDensityCardSource } from "@earendil-works/pi-tui";

import { renderWebfetchResult } from "../src/core/extensions/builtin/webfetch/webfetch/renderers.ts";
import type {
	WebfetchDetails,
	WebfetchProgressDetails,
} from "../src/core/extensions/builtin/webfetch/webfetch/tool.ts";
import type { Theme, ThemeColor } from "../src/modes/interactive/theme/theme.ts";

const passthroughTheme = {
	bold: (value: string) => value,
	fg: (_key: ThemeColor, value: string) => value,
} as unknown as Theme;

function progress(
	phase: WebfetchProgressDetails["phase"],
	details: Partial<WebfetchProgressDetails> = {},
): WebfetchProgressDetails {
	return {
		phase,
		url: "https://example.com/large-page",
		format: "markdown",
		timeoutSeconds: 30,
		progress: {
			activity: "fetching https://example.com/large-page",
			startedAt: 0,
			maxWaitMs: 30_000,
		},
		...details,
	};
}

function renderProgress(details: WebfetchProgressDetails): string {
	return renderWebfetchResult({ content: [], details }, { expanded: false, isPartial: true }, passthroughTheme)
		.render(200)
		.join("\n")
		.trimEnd();
}

describe("webfetch progress renderer", () => {
	it("renders fetching, humanized download bytes, and converting phases", () => {
		expect(renderProgress(progress("fetching"))).toBe("Fetching https://example.com/large-page as markdown (30s)");
		expect(renderProgress(progress("downloading", { bytesRead: 12_595 }))).toBe(
			"Downloading https://example.com/large-page: 12.3 KB",
		);
		expect(renderProgress(progress("downloading", { bytesRead: 12_595, totalBytes: 1_258_291 }))).toBe(
			"Downloading https://example.com/large-page: 12.3 KB / 1.2 MB",
		);
		expect(renderProgress(progress("converting"))).toBe("Converting https://example.com/large-page to markdown");
	});
});

describe("webfetch result density card", () => {
	it("retains the Default renderer and projects status, URL, preview, and expanded content", () => {
		const text = "# Example article\n\n[Read the guide](https://example.com/guide)\nThe article body.";
		const details: WebfetchDetails = {
			url: "https://example.com/article",
			finalUrl: "https://example.com/article",
			format: "markdown",
			status: 200,
			statusText: "OK",
			contentType: "text/html",
			bytes: 1_400,
			timeoutSeconds: 30,
			converted: true,
			truncated: false,
			outputTruncated: false,
			outputBytes: Buffer.byteLength(text),
			outputTotalBytes: Buffer.byteLength(text),
			rendered: false,
			route: "http",
		};
		const result = { content: [{ type: "text", text }], details };

		const defaultFolded = renderWebfetchResult(result, { expanded: false, isPartial: false }, passthroughTheme);
		expect(
			defaultFolded
				.render(200)
				.map((line) => line.trimEnd())
				.join("\n"),
		).toBe(
			"200 OK • markdown • 1.4 KB converted\n  # Example article\n  [Read the guide](https://example.com/guide)\n  The article body.",
		);
		expect(isSemanticDensityCardSource(defaultFolded)).toBe(true);
		if (!isSemanticDensityCardSource(defaultFolded)) throw new Error("missing webfetch density card");

		const folded = defaultFolded.renderDensityCard(120, { grouped: false });
		if (!folded || folded.format !== "structured") throw new Error("missing folded webfetch view");
		expect(folded.kind).toBe("read");
		expect(folded.heading.identity).toBe("webfetch");
		expect(folded.heading.details).toEqual(
			expect.arrayContaining([
				"200 OK",
				"markdown · 1.4 KB · converted",
				"https://example.com/article",
				"# Example article",
			]),
		);
		expect(folded.status).toBe("done");
		expect(folded.body).toEqual([]);

		const defaultExpanded = renderWebfetchResult(result, { expanded: true, isPartial: false }, passthroughTheme);
		const defaultExpandedText = defaultExpanded.render(200).join("\n");
		expect(defaultExpandedText).toContain("URL: https://example.com/article");
		expect(defaultExpandedText).toContain("Content-Type: text/html");
		expect(defaultExpandedText).toContain("[Read the guide](https://example.com/guide)");
		if (!isSemanticDensityCardSource(defaultExpanded)) throw new Error("missing webfetch density card");

		const expanded = defaultFolded.renderDensityCard(120, { grouped: false, expanded: true });
		if (!expanded || expanded.format !== "structured") throw new Error("missing expanded webfetch view");
		const lines = expanded.body.flatMap((block) =>
			block.type === "text"
				? block.lines.map((line) => (typeof line === "string" ? line : line.map((span) => span.text).join("")))
				: [],
		);
		expect(lines.join("\n")).toContain("URL: https://example.com/article");
		expect(lines.join("\n")).toContain("[Read the guide](https://example.com/guide)");
	});
});
