import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { dispatchMouseEvent, type TuiMouseEvent } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import { AssistantMessageComponent } from "../../src/modes/interactive/components/assistant-message.ts";
import { ExplorationTranscriptContainer } from "../../src/modes/interactive/components/exploration-transcript-container.ts";
import { isDensityCardSource } from "../../src/modes/interactive/components/tool-density-row.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../../src/utils/ansi.ts";

const HANDOFF =
	"Ask: inspect the patch - wanted: all behavior remains. For you: the answer stays visible. Now: review. Next: report.";

function nativeSearch(status = "completed") {
	return {
		type: "providerNative" as const,
		subtype: "web_search_call",
		raw: {
			status,
			action: {
				query: "private search query",
				sources: [{ title: "Private result", url: "https://example.test/private" }],
			},
		},
	};
}

function cards(component: AssistantMessageComponent, grouped: boolean) {
	return component.getDensityChildren(grouped).filter(isDensityCardSource);
}

function click(y: number, width: number, height: number): TuiMouseEvent {
	return {
		type: "click",
		button: "left",
		x: 6,
		y,
		screenX: 6,
		screenY: y,
		width,
		height,
		shift: false,
		alt: false,
		ctrl: false,
		clickCount: 1,
	};
}

function press(y: number, width: number, height: number): TuiMouseEvent {
	return {
		type: "press",
		button: "left",
		x: 6,
		y,
		screenX: 6,
		screenY: y,
		width,
		height,
		shift: false,
		alt: false,
		ctrl: false,
	};
}

describe("assistant density cards", () => {
	it("reuses a grouped provider projection without inserting inter-card spacers", () => {
		initTheme("dark");
		const component = new AssistantMessageComponent(
			fauxAssistantMessage([nativeSearch(), nativeSearch("in_progress")]),
		);

		const projected = component.getDensityChildren(true);
		expect(projected).toHaveLength(2);
		expect(projected.map(isDensityCardSource)).toEqual([true, true]);
		expect(projected[0]).not.toBe(projected[1]);
		expect(component.getDensityChildren(true)).toBe(projected);
		expect(cards(component, true)).toHaveLength(2);
	});

	it("shows compact provider status while withholding queries and URLs until expansion", () => {
		initTheme("dark");
		const component = new AssistantMessageComponent(fauxAssistantMessage([nativeSearch()]));
		const [card] = cards(component, false);
		if (!card) throw new Error("missing provider density card");

		const compact = card.renderDensitySummary(120, false).map(stripAnsi);
		expect(compact).toHaveLength(2);
		expect(compact[1]).toBe("status: completed");
		expect(compact.join("\n")).not.toContain("private search query");
		expect(compact.join("\n")).not.toContain("example.test");
	});

	it("keeps an unknown provider status as detail rather than guessing a failure state", () => {
		initTheme("dark");
		const component = new AssistantMessageComponent(fauxAssistantMessage([nativeSearch("incomplete")]));
		const [card] = cards(component, false);
		if (!card) throw new Error("missing provider density card");
		if (!card.renderDensityCard) throw new Error("provider density card has no semantic view");

		const compact = card.renderDensitySummary(120, false).map(stripAnsi);
		expect(compact[1]).toBe("status: incomplete");

		const view = card.renderDensityCard(120, { grouped: true });
		if (!view || view.format !== "structured") throw new Error("missing structured provider density card");
		expect(view.kind).toBe("search");
		expect(view.heading).toEqual({
			details: [
				[{ text: "1 source" }, { text: " · " }, { text: '"private search query"', role: "muted", italic: true }],
				"incomplete",
			],
		});
		expect(view.status).toBeUndefined();
	});

	it.each(["compact", "grouped"] as const)("expands provider details from a %s transcript click", (density) => {
		initTheme("dark");
		const transcript = new ExplorationTranscriptContainer({
			tailBudget: 10,
			warmChunkSize: 10,
			requestRender: () => {},
		});
		try {
			transcript.addChild(new AssistantMessageComponent(fauxAssistantMessage([nativeSearch()])));
			transcript.setToolDisplayDensity(density);
			const collapsed = transcript.render(120);
			const collapsedText = collapsed.map(stripAnsi);
			const row = collapsedText.findIndex((line) => line.includes("search •"));
			expect(row).toBeGreaterThanOrEqual(0);
			dispatchMouseEvent(transcript, press(row, 120, collapsed.length));
			expect(dispatchMouseEvent(transcript, click(row, 120, collapsed.length))?.handled).toBe(true);

			const expanded = transcript.render(120).map((line) => stripAnsi(line));
			expect(expanded.find((line) => line.includes("search •"))).toBeDefined();
			expect(expanded.join("\n")).toContain("private search query");
			expect(expanded.join("\n")).toContain("example.test/private");
		} finally {
			transcript.dispose();
		}
	});

	it.each(["compact", "grouped"] as const)(
		"keeps the Handoff heading and swaps its answer on a %s click",
		(density) => {
			initTheme("dark");
			const transcript = new ExplorationTranscriptContainer({
				tailBudget: 10,
				warmChunkSize: 10,
				requestRender: () => {},
			});
			try {
				transcript.addChild(new AssistantMessageComponent(fauxAssistantMessage(HANDOFF)));
				transcript.setToolDisplayDensity(density);
				const width = 160;
				const title = "↗ handoff • now: review · next: report";
				const toggle = (frame: string) => {
					const lines = transcript.render(width).map(stripAnsi);
					const row = lines.findIndex((line) => line.includes(`${frame} ${title}`));
					expect(row).toBeGreaterThanOrEqual(0);
					dispatchMouseEvent(transcript, press(row, width, lines.length));
					expect(dispatchMouseEvent(transcript, click(row, width, lines.length))?.handled).toBe(true);
				};
				const answer = "the answer stays visible.";
				const render = () => transcript.render(width).map((line) => stripAnsi(line).trim());
				expect(render()).toContain(answer);
				toggle("╶─");
				const open = render();
				expect(open).toContain(`╭─ ${title}`);
				expect(open).toContain(`│ ${HANDOFF}`);
				expect(open).not.toContain(answer);
				toggle("╭─");
				expect(render()).toContain(answer);
			} finally {
				transcript.dispose();
			}
		},
	);
});
