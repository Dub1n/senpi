import { type AssistantMessage, fauxAssistantMessage } from "@earendil-works/pi-ai";
import { Spacer, stripTerminalSequences, Text, visibleWidth } from "@earendil-works/pi-tui";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AssistantMessageComponent } from "../../src/modes/interactive/components/assistant-message.ts";
import { ExplorationTranscriptContainer } from "../../src/modes/interactive/components/exploration-transcript-container.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";

const start = Date.UTC(2026, 11, 11, 12);
const minute = 60_000;
const chatgptLimit = "You have hit your ChatGPT usage limit.";
const alternateRoute = "To keep going now, switch providers.";

function failure(
	errorMessage: string,
	fields: Partial<Pick<AssistantMessage, "provider" | "providerDiagnostic" | "timestamp">> = {},
): AssistantMessage {
	return {
		...fauxAssistantMessage(""),
		content: [],
		stopReason: "error",
		errorMessage,
		provider: "chatgpt-subscription",
		timestamp: start,
		...fields,
	};
}

function add(chat: ExplorationTranscriptContainer, message: AssistantMessage) {
	const card = new AssistantMessageComponent(message);
	chat.addChild(card);
	return card;
}

function rows(chat: ExplorationTranscriptContainer, width = 110) {
	return chat.render(width).map((line) => stripTerminalSequences(line).trim());
}

function headlines(chat: ExplorationTranscriptContainer) {
	return rows(chat).filter((line) => line.startsWith("╶─ ■ status • usage limit reached"));
}

beforeAll(() => initTheme("dark"));

describe("dense usage-limit status", () => {
	it.each(["compact", "grouped"] as const)(
		"combines adjacent %s notices without freezing or discarding the earlier countdown",
		(density) => {
			vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
			vi.setSystemTime(start + 2 * minute);
			const redraw = vi.fn();
			const chat = new ExplorationTranscriptContainer({ requestRender: redraw, tailBudget: 20, warmChunkSize: 10 });
			try {
				chat.setToolDisplayDensity(density);
				add(
					chat,
					failure(
						`You have hit your ChatGPT usage limit (plus plan). Upgrade your plan. ${alternateRoute} Try again in ~42 min.`,
					),
				);
				chat.addChild(new Spacer(1));
				const latest = add(chat, failure(`${chatgptLimit} ${alternateRoute}`));
				const title = "╶─ ■ status • usage limit reached · chatgpt-subscription";
				expect(headlines(chat)).toEqual([`${title} · ~40 min`]);
				redraw.mockClear();
				vi.advanceTimersByTime(minute);
				expect(redraw).toHaveBeenCalledOnce();
				expect(headlines(chat)).toEqual([`${title} · ~39 min`]);

				latest.updateContent(
					failure("You have hit your ChatGPT usage limit (pro plan). To keep going now, buy credits.", {
						providerDiagnostic: {
							category: "quota",
							code: "usage_limit_reached",
							evidence: "structured_code",
							resetsAt: start + 8 * minute,
						},
					}),
				);
				expect(headlines(chat)).toEqual([`${title} · ~5 min`]);
				chat.resetDensityFolds(true);
				const expanded = rows(chat).join(" ");
				expect(expanded).toContain("Upgrade your plan.");
				expect(expanded).toContain("pro plan");
				expect(expanded).toContain("To keep going now, buy credits.");
				expect(expanded).not.toContain(alternateRoute);
				expect(expanded).not.toContain("plus plan");
				expect(expanded.match(/usage limit reached/g)).toHaveLength(1);
				expect(expanded).not.toContain("Try again in ~42 min.");
				expect(chat.render(38).every((line) => visibleWidth(line) <= 38)).toBe(true);
				vi.advanceTimersByTime(5 * minute);
				expect(rows(chat).join(" ")).toContain("reset time passed");

				chat.setToolDisplayDensity("default");
				expect(rows(chat).join(" ")).toContain("Try again in ~42 min.");
			} finally {
				chat.dispose();
				vi.useRealTimers();
			}
		},
	);

	it("keeps different providers' reset times separate and stops merging at visible content", () => {
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
		vi.setSystemTime(start);
		const chat = new ExplorationTranscriptContainer({ requestRender: () => {}, tailBudget: 20, warmChunkSize: 10 });
		try {
			chat.setToolDisplayDensity("compact");
			add(chat, failure(`${chatgptLimit} ${alternateRoute} Try again in ~5 min.`));
			add(chat, failure("Weekly usage limit reached.", { provider: "anthropic-subscription" }));
			chat.addChild(new Text("A visible reply separates the failure runs.", 1, 0));
			add(chat, failure(`${chatgptLimit} ${alternateRoute}`));
			expect(headlines(chat)).toEqual([
				"╶─ ■ status • usage limit reached · anthropic-subscription",
				"╶─ ■ status • usage limit reached · chatgpt-subscription",
			]);
			chat.resetDensityFolds(true);
			expect(rows(chat).join(" ")).toContain("chatgpt-subscription · ~5 min");
		} finally {
			chat.dispose();
			vi.useRealTimers();
		}
	});
});
