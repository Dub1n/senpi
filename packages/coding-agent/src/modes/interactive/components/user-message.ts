import {
	Container,
	type DensityCardRenderOptions,
	type DensityCardView,
	Markdown,
	type MarkdownTheme,
	sanitizeTerminalLabel,
} from "@earendil-works/pi-tui";
import {
	type AskUserAnswerFrame,
	isCancelledWithAnswersLine,
} from "../../../core/extensions/builtin/ask-user/format.ts";
import type { MarkdownTransformer } from "../../../core/extensions/types.ts";
import { sharedMarkdownTheme, theme } from "../theme/theme.ts";
import { AskUserAnswerChip, parseAskUserAnswerFrame } from "./ask-user-answer-chip.ts";
import { createMarkdownTransform } from "./markdown-transform.ts";
import type { DensityCardSource } from "./tool-density-row.ts";

const OSC133_ZONE_START = "\x1b]133;A\x07";
const OSC133_ZONE_END = "\x1b]133;B\x07";
const OSC133_ZONE_FINAL = "\x1b]133;C\x07";

/**
 * Component that renders a user message
 */
export class UserMessageComponent extends Container implements DensityCardSource {
	private text: string;
	private markdownTheme: MarkdownTheme;
	private outputPad: number;
	private markdownTransformers: readonly MarkdownTransformer[];
	private readonly answerHeaders: readonly string[];
	private readonly answerFallbackTitle: string | undefined;
	private readonly answer: AskUserAnswerFrame | undefined;
	private densityDetail: boolean | undefined;

	get densityExpanded(): boolean {
		return this.densityDetail ?? false;
	}

	get noticeDensityEligible(): boolean {
		return this.answer !== undefined;
	}

	constructor(
		text: string,
		markdownTheme: MarkdownTheme = sharedMarkdownTheme(),
		outputPad = 1,
		markdownTransformers: readonly MarkdownTransformer[] = [],
		answerHeaders: readonly string[] = [],
		answerFallbackTitle?: string,
	) {
		super();
		this.text = text;
		this.markdownTheme = markdownTheme;
		this.outputPad = outputPad;
		this.markdownTransformers = markdownTransformers;
		this.answerHeaders = answerHeaders;
		this.answerFallbackTitle = answerFallbackTitle;
		this.answer = parseAskUserAnswerFrame(text);
		this.rebuild();
	}

	setOutputPad(padding: number): void {
		this.outputPad = padding;
		this.rebuild();
	}

	renderDensityCard(_width: number, options: DensityCardRenderOptions): DensityCardView | undefined {
		const frame = this.answer;
		if (!frame) return undefined;
		const lines = frame.body.split(/\r?\n/u);
		const commentSubmitted = lines[0]?.startsWith("The user responded:") ?? false;
		const cancelledAt = lines.findIndex(isCancelledWithAnswersLine);
		const answerLines = lines.slice(cancelledAt >= 0 ? cancelledAt + 1 : 0);
		const hasDraftSelections = lines.some((line) => line.startsWith("Before going idle the user had selected"));
		const hasQuestionAnswer =
			!hasDraftSelections &&
			(this.answerHeaders.length > 0
				? this.answerHeaders.some((header) => answerLines.some((line) => line.startsWith(`${header}: `)))
				: answerLines.some(
						(line) =>
							line.includes(": ") &&
							!line.startsWith("Unanswered: ") &&
							!line.startsWith("The user responded:") &&
							!line.startsWith("No answer:"),
					));
		const answered = commentSubmitted || hasQuestionAnswer;
		const shortTitle = this.answerHeaders[0]
			? sanitizeTerminalLabel(this.answerHeaders[0])
			: this.answerFallbackTitle;
		const redundantUnanswered = commentSubmitted && !hasQuestionAnswer && lines.at(-1)?.startsWith("Unanswered: ");
		const body = options.expanded ? (redundantUnanswered ? lines.slice(0, -1) : lines) : [];
		return {
			format: "structured",
			kind: "question",
			heading: {
				details: [answered ? "answered" : "unanswered", ...(shortTitle ? [shortTitle] : [])],
			},
			statusGlyph: "?",
			body: body.length > 0 ? [{ type: "text", lines: body }] : [],
			sections: [],
		};
	}

	renderDensitySummary(_width: number, _grouped: boolean): string[] {
		const view = this.renderDensityCard(0, { grouped: false, expanded: false });
		return view?.format === "structured" ? [view.heading.details?.join(" • ") ?? "question"] : [];
	}

	getBackgroundPainter(): (text: string) => string {
		return (content) => theme.bg("userMessageBg", content);
	}

	setExpanded(expanded: boolean): void {
		this.densityDetail = expanded;
	}

	setDensityDetail(detail: boolean | undefined): void {
		this.densityDetail = detail;
	}

	private rebuild(): void {
		this.clear();
		// The Markdown pads and colors its own background: a Box around it would keep a second full-width copy of every
		// line, with identical output.
		const contentBox = new Markdown(
			this.text,
			this.outputPad,
			1,
			this.markdownTheme,
			{
				color: (content: string) => theme.fg("userMessageText", content),
				bgColor: (content: string) => theme.bg("userMessageBg", content),
			},
			{
				preserveOrderedListMarkers: true,
				preserveBackslashEscapes: true,
				transform: createMarkdownTransform("user", false, this.markdownTransformers),
			},
		);
		this.addChild(this.answer ? new AskUserAnswerChip(this.answer, this.answerHeaders, contentBox) : contentBox);
	}

	/** Output is the zone-marked render of the content box, so it changes only with that subtree. */
	override getRenderRevision(): number | undefined {
		return this.childRenderRevision();
	}

	override render(width: number): string[] {
		const lines = super.render(width);
		if (lines.length === 0) {
			return lines;
		}

		// A one-line render (the compact answer chip) is both first and last line,
		// so the closing markers append instead of prefixing themselves ahead of
		// the opening one. Taller messages keep the markers off the line end.
		if (lines.length === 1) {
			lines[0] = OSC133_ZONE_START + lines[0] + OSC133_ZONE_END + OSC133_ZONE_FINAL;
			return lines;
		}
		lines[0] = OSC133_ZONE_START + lines[0];
		lines[lines.length - 1] = OSC133_ZONE_END + OSC133_ZONE_FINAL + lines[lines.length - 1];
		return lines;
	}
}
