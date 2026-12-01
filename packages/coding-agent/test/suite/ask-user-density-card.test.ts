import { fauxAssistantMessage } from "@earendil-works/pi-ai";
import { beforeAll, describe, expect, it } from "vitest";
import { questionDensityCard } from "../../src/core/extensions/builtin/ask-user/render.ts";
import { TOOL_NAMES } from "../../src/core/extensions/builtin/ask-user/family.ts";
import { getAskUserAnswerFallbackTitle } from "../../src/modes/interactive/components/ask-user-answer-chip.ts";
import { ExplorationTranscriptContainer } from "../../src/modes/interactive/components/exploration-transcript-container.ts";
import { UserMessageComponent } from "../../src/modes/interactive/components/user-message.ts";
import { initTheme } from "../../src/modes/interactive/theme/theme.ts";
import { stripAnsi } from "../../src/utils/ansi.ts";

describe("ask-user dense card", () => {
	beforeAll(() => initTheme("dark"));

	it.each([false, true])("keeps the answered heading when folded=%s", (expanded) => {
		const card = questionDensityCard(
			TOOL_NAMES.codex,
			{
				content: [{ type: "text", text: "Auth: OAuth" }],
				details: { status: "answered", answers: { auth: { answers: ["OAuth"] } }, unanswered: [] },
				isError: false,
			},
			false,
			expanded,
			{ questions: [{ header: "Auth", question: "Which flow should be used?" }] },
		);

		expect(card?.heading).toEqual({ details: ["answered", "Auth"] });
	});

	it.each(["timed_out", "cancelled", "unavailable"] as const)("labels a %s result unanswered", (status) => {
		const card = questionDensityCard(
			TOOL_NAMES.claude,
			{
				content: [{ type: "text", text: "No answer" }],
				details: { status, answers: {}, unanswered: ["Which flow?"] },
				isError: false,
			},
			false,
			false,
			{
				questions: [
					{
						question:
							"Which flow should be used without a short title because this question continues beyond the compact heading.",
					},
				],
			},
		);

		expect(card?.heading).toEqual({
			details: ["unanswered", "Which flow should be used without a short title…"],
		});
	});

	it("marks a submitted comment answered and keeps answer payload text in the body", () => {
		const card = questionDensityCard(
			TOOL_NAMES.claude,
			{
				content: [{ type: "text", text: "The user responded: Existing flow" }],
				details: { status: "comment-submitted", answers: {}, unanswered: ["Which flow?"] },
				isError: false,
			},
			false,
			true,
			{ questions: [{ header: "Auth", question: "Which flow should be used?" }] },
		);

		expect(card?.heading).toEqual({ details: ["answered", "Auth"] });
		expect(card?.body).toEqual([{ type: "text", lines: ["The user responded: Existing flow"] }]);
	});

	it.each(["cancelled", "timed_out"] as const)("does not count %s draft selections as submitted answers", (status) => {
		const card = questionDensityCard(
			TOOL_NAMES.claude,
			{
				content: [
					{
						type: "text",
						text: "The user dismissed the question.\nBefore going idle the user had selected:\nAuth: OAuth",
					},
				],
				details: { status, answers: { auth: { answers: ["OAuth"] } }, unanswered: ["Auth"] },
				isError: false,
			},
			false,
			false,
			{ questions: [{ header: "Auth", question: "Which flow?" }] },
		);

		expect(card?.heading).toEqual({ details: ["unanswered", "Auth"] });
	});

	it("counts a contract-marked partial cancellation as answered", () => {
		const card = questionDensityCard(
			TOOL_NAMES.claude,
			{
				content: [
					{
						type: "text",
						text: "The user cancelled the question after answering part of it.\nAuth: OAuth\nUnanswered: Deploy",
					},
				],
				details: { status: "cancelled", answers: { auth: { answers: ["OAuth"] } }, unanswered: ["Deploy"] },
				isError: false,
			},
			false,
			false,
			{ questions: [{ header: "Auth" }, { header: "Deploy" }] },
		);

		expect(card?.heading).toEqual({ details: ["answered", "Auth"] });
	});

	it.each(["compact", "grouped"] as const)("projects deferred answers through the %s transcript fold", (density) => {
		const transcript = new ExplorationTranscriptContainer({
			tailBudget: 10,
			warmChunkSize: 10,
			requestRender: () => {},
		});
		transcript.addChild(
			new UserMessageComponent(
				"[Answer to question req-private-id]\nThe user responded: Keep the existing flow\nUnanswered: was part of my comment\nUnanswered: Authentication",
				undefined,
				1,
				[],
				["Authentication"],
			),
		);
		transcript.setToolDisplayDensity(density);

		transcript.resetDensityFolds(false);
		const folded = transcript.render(90).map(stripAnsi).join("\n");
		expect(folded).toContain("╶─ ? question • answered · Authentication");
		expect(folded).not.toContain("req-private-id");

		transcript.resetDensityFolds(true);
		const expanded = transcript.render(90).map(stripAnsi).join("\n");
		expect(expanded).toContain("The user responded: Keep the existing flow");
		expect(expanded).toContain("╭─ ? question • answered · Authentication");
		expect(expanded).toContain("Unanswered: was part of my comment");
		expect(expanded).not.toContain("Unanswered: Authentication");
		expect(expanded).not.toContain("req-private-id");
		transcript.dispose();
	});

	it("recovers a truncated title from the original question when replay metadata is missing", () => {
		const requestId = "legacy-request";
		const title = getAskUserAnswerFallbackTitle(
			[
				{
					type: "message",
					id: "question",
					parentId: null,
					timestamp: new Date(0).toISOString(),
					message: fauxAssistantMessage({
						type: "toolCall",
						id: requestId,
						name: TOOL_NAMES.codex,
						arguments: {
							questions: [{ question: "Which flow should be used without a short title for a replay?" }],
						},
					}),
				},
			],
			requestId,
		);
		const card = new UserMessageComponent(
			`[Answer to question ${requestId}]\nThe user responded: Use OAuth.`,
			undefined,
			1,
			[],
			[],
			title,
		);
		const view = card.renderDensityCard(90, { grouped: false, expanded: false });
		expect(view?.format === "structured" && view.heading.details).toEqual([
			"answered",
			"Which flow should be used without a short title…",
		]);
	});

	it("leaves an ordinary user message unchanged in Dense", () => {
		const transcript = new ExplorationTranscriptContainer({
			tailBudget: 10,
			warmChunkSize: 10,
			requestRender: () => {},
		});
		const message = new UserMessageComponent("Ordinary user text.");
		transcript.addChild(message);
		transcript.setToolDisplayDensity("compact");

		expect(transcript.render(90).map(stripAnsi)).toEqual(message.render(90).map(stripAnsi));
		transcript.dispose();
	});
});
