import {
	type DensityCardStructuredView,
	sanitizeTerminalLabel,
	stripTerminalSequences,
	Text,
	truncateToWidth,
} from "@earendil-works/pi-tui";
import { defaultToolCardTitle } from "../../../default-tool-card-title.ts";
import { toolResultUserWords } from "../../../tool-result-user-words.ts";
import type { ToolDefinition } from "../../types.ts";
import { TOOL_NAMES } from "./family.ts";
import { isCancelledWithAnswersLine } from "./format.ts";
import { resolveUserWordReferences } from "./user-words.ts";

export const renderCall: NonNullable<ToolDefinition["renderCall"]> = (args, theme, context) => {
	const values = typeof args === "object" && args !== null ? args : {};
	const headers =
		"questions" in values && Array.isArray(values.questions)
			? values.questions
					.map((q: unknown) =>
						typeof q === "object" && q !== null && "header" in q ? `[${q.header}]` : "[Question]",
					)
					.join(" ")
			: "Question";
	const wait =
		("waitForAnswer" in values && values.waitForAnswer === true) ||
		("wait_for_answer" in values && values.wait_for_answer === true);
	const title = defaultToolCardTitle(headers, context, (details) => ({
		kind: "question",
		glyph: questionGlyph(details, context?.isError ?? false),
		status: "done",
	}));
	return new Text(`${theme.fg("toolTitle", title)} ${wait ? "wait for answer" : "answer later"}`, 0, 0);
};
export const renderResult: NonNullable<ToolDefinition["renderResult"]> = (result) => {
	const details: unknown = result.details;
	let summary = "";
	const words = toolResultUserWords({ details });
	if (typeof details === "object" && details !== null && "status" in details) {
		summary = String(details.status);
		if ("answers" in details && typeof details.answers === "object" && details.answers !== null)
			summary += `; ${Object.keys(details.answers).length} answered`;
		if ("unanswered" in details && Array.isArray(details.unanswered))
			summary += `; ${details.unanswered.length} unanswered`;
	}
	return new Text(
		[summary, ...result.content.flatMap((c) => (c.type === "text" ? [resolveUserWordReferences(c.text, words)] : []))]
			.filter(Boolean)
			.join("\n"),
		0,
		0,
	);
};

function questionGlyph(details: unknown, isError: boolean): string {
	const status = details && typeof details === "object" && "status" in details ? details.status : undefined;
	return isError ? "✗" : status === "cancelled" ? "×" : "?";
}

/** Prefer a short header and fall back to the question text for incomplete or legacy arguments. */
export function firstQuestionTitle(args: unknown): string | undefined {
	if (typeof args !== "object" || args === null || !("questions" in args) || !Array.isArray(args.questions))
		return undefined;
	const [question] = args.questions;
	if (typeof question !== "object" || question === null) return undefined;
	if ("header" in question && typeof question.header === "string" && question.header.trim())
		return sanitizeTerminalLabel(question.header.trim());
	if ("question" in question && typeof question.question === "string" && question.question.trim())
		return stripTerminalSequences(truncateToWidth(sanitizeTerminalLabel(question.question.trim()), 48, "…"));
	return undefined;
}

/** Frame both stock question tools in dense mode. */
export function questionDensityCard(
	name: string,
	result: Parameters<NonNullable<ToolDefinition["renderResult"]>>[0] | undefined,
	isError: boolean,
	expanded: boolean,
	args?: unknown,
): DensityCardStructuredView | undefined {
	if (name !== TOOL_NAMES.codex && name !== TOOL_NAMES.claude) return undefined;
	const details: unknown = result?.details;
	const rawStatus = details && typeof details === "object" && "status" in details ? details.status : undefined;
	const answers =
		details &&
		typeof details === "object" &&
		"answers" in details &&
		typeof details.answers === "object" &&
		details.answers !== null
			? details.answers
			: undefined;
	const hasAnswer =
		answers !== undefined &&
		Object.values(answers).some((answer) => {
			if (typeof answer === "string") return answer.length > 0;
			if (typeof answer !== "object" || answer === null) return false;
			if ("answers" in answer && Array.isArray(answer.answers) && answer.answers.length > 0) return true;
			return "selected" in answer && Array.isArray(answer.selected) && answer.selected.length > 0;
		});
	const partialCancellation =
		(rawStatus === "cancelled" || rawStatus === "canceled") &&
		hasAnswer &&
		result?.content.some(
			(part) => part.type === "text" && part.text.split(/\r?\n/u).some((line) => isCancelledWithAnswersLine(line)),
		);
	const answered = rawStatus === "answered" || rawStatus === "comment-submitted" || partialCancellation === true;
	const shortTitle = firstQuestionTitle(args);
	const words = expanded && result ? toolResultUserWords(result) : [];
	const lines =
		expanded && result
			? result.content.flatMap((part) =>
					part.type === "text" ? resolveUserWordReferences(part.text, words).split("\n") : [],
				)
			: [];
	return {
		format: "structured",
		kind: "question",
		heading: {
			details: [!isError && answered ? "answered" : "unanswered", ...(shortTitle ? [shortTitle] : [])],
		},
		statusGlyph: questionGlyph(details, isError),
		body: lines.length > 0 ? [{ type: "text", lines }] : [],
		sections: [],
	};
}

/**
 * Renderers for a question card whose tool definition is not resolvable: the tools are registered
 * when the session synchronizes them, so a card streamed while a reload is in flight - or replayed
 * in a session where ask-user is disabled - would otherwise fall back to a raw argument dump.
 */
export function askUserRenderers(toolName: string): Pick<ToolDefinition, "renderCall" | "renderResult"> | undefined {
	return Object.values(TOOL_NAMES).includes(toolName) ? { renderCall, renderResult } : undefined;
}
