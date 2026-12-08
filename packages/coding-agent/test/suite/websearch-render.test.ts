import { isSemanticDensityCardSource } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { renderSearchResult } from "../../src/core/extensions/builtin/websearch/websearch/renderers.ts";
import type { SearchDetails } from "../../src/core/extensions/builtin/websearch/websearch/types.ts";

const theme = {
	bold: (value: string) => value,
	fg: (_key: string, value: string) => value,
};

describe("web_search result density card", () => {
	it("retains the Default renderer and projects the query, summary, sources, and links", () => {
		const details: SearchDetails = {
			provider: "exa",
			query: "render PDF",
			results: [
				{
					title: "Terminal guide",
					url: "https://example.com/guide",
					snippet: "A guide to rendering rows.",
				},
				{
					title: "PDF reference",
					url: "https://example.com/pdf",
					snippet: "PDF output details.",
				},
			],
			durationMs: 1_200,
			truncated: false,
		};
		const result = { content: [], details };
		const defaultFolded = renderSearchResult(result, { expanded: false, isPartial: false }, theme);
		expect(
			defaultFolded
				.render(160)
				.map((line) => line.trimEnd())
				.join("\n"),
		).toBe(
			"2 results via exa in 1s\n" +
				"Terminal guide https://example.com/guide\n" +
				"  A guide to rendering rows.\n" +
				"PDF reference https://example.com/pdf\n" +
				"  PDF output details.",
		);
		expect(isSemanticDensityCardSource(defaultFolded)).toBe(true);
		if (!isSemanticDensityCardSource(defaultFolded)) throw new Error("missing web_search density card");

		const folded = defaultFolded.renderDensityCard(120, { grouped: false });
		if (!folded || folded.format !== "structured") throw new Error("missing folded web_search view");
		expect(folded.kind).toBe("search");
		expect(folded.heading).toEqual({
			identity: "web_search",
			details: ['"render PDF"', "2 results via exa in 1s"],
		});
		expect(folded.status).toBe("done");

		const defaultExpanded = renderSearchResult(result, { expanded: true, isPartial: false }, theme);
		const defaultExpandedText = defaultExpanded.render(160).join("\n");
		expect(defaultExpandedText).toContain("Terminal guide https://example.com/guide");
		expect(defaultExpandedText).toContain("A guide to rendering rows.");
		expect(defaultExpandedText).toContain("PDF reference https://example.com/pdf");
		if (!isSemanticDensityCardSource(defaultExpanded)) throw new Error("missing web_search density card");

		const expanded = defaultFolded.renderDensityCard(120, { grouped: false, expanded: true });
		if (!expanded || expanded.format !== "structured") throw new Error("missing expanded web_search view");
		const [firstSource] = expanded.body;
		if (firstSource?.type !== "text") throw new Error("missing first web_search source");
		expect(firstSource.lines[0]).toEqual([
			{ text: "Terminal guide" },
			{ text: " " },
			{ text: "https://example.com/guide", link: "https://example.com/guide" },
		]);
		expect(
			expanded.body.some((block) => block.type === "text" && block.lines.includes("  A guide to rendering rows.")),
		).toBe(true);
	});
});
