// allow: SIZE_OK — Execution state, animation, and lazy renderer release form one component lifecycle.
import {
	Container,
	joinLineArrays,
	Spacer,
	wrapTextWithAnsi,
	type DensityCardRenderOptions,
	type DensityCardView,
	type TUI,
} from "@earendil-works/pi-tui";
import { isModelOnlyText } from "../../../core/tools/model-only-text.ts";
import type { ToolCardIconOverrides } from "../../../core/tool-card-icons.ts";
import { questionDensityCard } from "../../../core/extensions/builtin/ask-user/render.ts";
import { formatTestSummary, readTestSummary } from "../../../core/extensions/builtin/terminal/tools/test-summary.ts";
import { getTextOutput } from "../../../core/tools/render-utils.ts";
import { GrokToolRow } from "../grok/tool-row.ts";
import { theme } from "../theme/theme.ts";
import { formatToolProgressLine, readToolProgress } from "../tool-progress.ts";
import { omoTaskDensityCard } from "./omo-task-density.ts";
import { toolDensitySummary } from "./tool-density-summary.ts";
import { createBoundedRenderSignature } from "./render-signature.ts";
import { ToolExecutionAnimation, toolCardSpins, toolCardStrikes } from "./tool-execution-animation.ts";
import { serializedToolResultBytes, ToolExecutionRenderCache } from "./tool-execution-cache.ts";
import { collapseFallbackResult } from "./tool-execution-fallback-preview.ts";
import { createToolResultFallback } from "./tool-execution-fallback.ts";
import { ToolExecutionImages } from "./tool-execution-images.ts";
import { ToolExecutionRenderer } from "./tool-execution-renderer.ts";
import type {
	ToolExecutionIdentity,
	ToolExecutionRenderState,
	ToolExecutionResult,
	ToolRenderers,
} from "./tool-execution-types.ts";

export type { ToolRenderers } from "./tool-execution-types.ts";

export interface ToolExecutionOptions {
	showImages?: boolean;
	imageWidthCells?: number;
}

/** Visual shell chosen by interactive chrome; classic remains the default. */
export type ToolExecutionPresentation = "classic" | "grok";

export class ToolExecutionComponent extends Container {
	private denseEarlierModel: string | undefined;

	setDenseEarlierModel(model: string | undefined): void {
		if (this.denseEarlierModel === model) return;
		this.denseEarlierModel = model;
		this.bumpRenderRevision();
	}
	private readonly identity: ToolExecutionIdentity;
	private readonly ui: TUI;
	private readonly renderer: ToolExecutionRenderer | undefined;
	private readonly images: ToolExecutionImages | undefined;
	private readonly grokRow: GrokToolRow | undefined;
	private readonly presentation: ToolExecutionPresentation;
	private args: unknown;
	private expanded = false;
	private densityDetail: boolean | undefined;
	private showImages: boolean;
	private imageWidthCells: number;
	private isPartial = true;
	private executionStarted = false;
	private argsComplete = false;
	private result?: ToolExecutionResult;
	private lastDisplaySignature?: string;
	/** Built content was dropped by `invalidate`; the next render rebuilds it. */
	private displayReleased = false;
	private readonly renderCache = new ToolExecutionRenderCache();
	private readonly animation = new ToolExecutionAnimation({
		invalidate: () => this.invalidateRenderCache(),
		redraw: () => {
			this.updateDisplay();
			this.ui.requestRender();
		},
	});

	constructor(
		toolName: string,
		toolCallId: string,
		args: unknown,
		options: ToolExecutionOptions = {},
		toolDefinition: ToolRenderers | undefined,
		ui: TUI,
		cwd: string,
		presentation: ToolExecutionPresentation = "classic",
	) {
		super();
		this.identity = { toolName, toolCallId, cwd, toolDefinition };
		this.args = args;
		this.showImages = options.showImages ?? true;
		this.imageWidthCells = options.imageWidthCells ?? 60;
		this.ui = ui;
		this.presentation = presentation;
		const initialState = this.createRenderState();
		if (this.presentation === "grok") {
			this.grokRow = new GrokToolRow({
				toolName: this.identity.toolName,
				isPartial: initialState.isPartial,
				result: initialState.result,
			});
			this.addChild(new Spacer(1));
			this.addChild(this.grokRow);
		} else {
			this.renderer = new ToolExecutionRenderer(
				this.identity,
				initialState,
				// A renderer asking for a rerender (`context.invalidate()`, e.g. after an async load it cached on its
				// own component) rebuilds now and keeps that component as `lastComponent`; only invalidation from
				// the TUI tree releases the content.
				() => {
					this.rebuildNow();
					this.ui.requestRender();
				},
				// Left-clicking a finished tool card toggles it like the expand keybinding does.
				() => {
					if (this.densityDetail !== undefined) return false;
					this.setExpanded(!this.expanded);
					this.ui.requestRender();
					return true;
				},
			);
			this.images = new ToolExecutionImages(() => {
				this.invalidateRenderCache();
				this.ui.requestRender();
			});
			this.addChild(new Spacer(1));
			this.addChild(this.renderer);
			this.addChild(this.images);
		}
		this.updateSpinnerAnimation();
		this.updateDisplay();
	}

	get toolCallId(): string {
		return this.identity.toolCallId;
	}

	/** A dense open row can show the collapsed renderer's preview while it is running. */
	setDensityDetail(detail: boolean | undefined): void {
		if (this.densityDetail === detail) return;
		this.densityDetail = detail;
		this.updateDisplay();
	}

	renderDensityProgress(): string | undefined {
		const progress = readToolProgress(this.result?.details);
		return progress ? formatToolProgressLine(progress, Date.now(), this.animation.frame) : undefined;
	}

	updateArgs(args: unknown): void {
		this.args = args;
		this.lastDisplaySignature = undefined;
		this.updateSpinnerAnimation();
		this.updateDisplay();
	}

	/** Read-only presentation state; execution routing continues to own this original card. */
	get presentationSnapshot() {
		return { identity: this.identity, state: this.createRenderState(), presentation: this.presentation };
	}

	/** Compact rows need lifecycle state and metadata without walking the original result content. */
	get summarySnapshot() {
		const hasImages = this.result?.content.some((part) => part.type === "image") === true;
		return {
			name: this.identity.toolName,
			label: this.identity.toolDefinition?.label,
			args: this.args,
			details: this.result?.details,
			pending: this.isPartial,
			started: this.executionStarted,
			failed: this.result?.isError ?? false,
			expanded: this.expanded,
			hasImages,
			hasVisibleImages: this.showImages && hasImages,
			stockReadImage: this.renderer?.isStockReadRenderer === true && hasImages,
			contentInset: this.renderer?.getDensityContentInset() ?? 0,
		};
	}

	renderDensityCard(width: number, options: DensityCardRenderOptions): DensityCardView | undefined;
	renderDensityCard(width: number, grouped: boolean, expanded?: boolean): DensityCardView | undefined;
	renderDensityCard(
		width: number,
		optionsOrGrouped: DensityCardRenderOptions | boolean,
		legacyExpanded = false,
	): DensityCardView | undefined {
		const options =
			typeof optionsOrGrouped === "boolean"
				? { grouped: optionsOrGrouped, expanded: legacyExpanded }
				: { grouped: optionsOrGrouped.grouped, expanded: optionsOrGrouped.expanded ?? false };
		const summary = this.summarySnapshot;
		const opaqueImages = summary.hasVisibleImages && !summary.stockReadImage;
		if (opaqueImages && !this.identity.toolName.startsWith("mcp_")) return undefined;
		const questionView = questionDensityCard(
			this.identity.toolName,
			this.result ? { ...this.result, details: this.result.details } : undefined,
			this.result?.isError ?? false,
			options.expanded,
			this.args,
		);
		if (questionView !== undefined) return questionView;
		const taskView = omoTaskDensityCard({
			toolName: this.identity.toolName,
			args: this.args,
			result: this.result ? { ...this.result, isPartial: this.isPartial } : undefined,
			earlierModel: this.denseEarlierModel,
			partialText:
				this.identity.toolName === "task" && this.result && this.isPartial && options.expanded
					? getTextOutput(this.result, this.showImages)
					: undefined,
		});
		if (taskView !== undefined) return taskView;
		if (this.identity.toolName === "bash" && !this.isPartial && this.result) {
			const details = this.result.details;
			const summary = readTestSummary(
				details && typeof details === "object" ? Reflect.get(details, "testSummary") : undefined,
			);
			if (summary !== undefined) {
				const output = options.expanded ? getTextOutput(this.result, this.showImages) : "";
				return {
					format: "structured",
					kind: "shell",
					heading: { identity: `${summary.runner} run`, details: [formatTestSummary(summary)] },
					status: this.result.isError || summary.failed > 0 ? "failed" : "done",
					body: output ? [{ type: "text", lines: output.split("\n") }] : [],
					sections: [],
				};
			}
		}
		let view = this.renderer?.renderDensityCard(width, options);
		if (view === undefined && (options.expanded || this.displayReleased)) {
			this.restoreReleasedContent();
			view = this.renderer?.renderDensityCard(width, options);
			if (view !== undefined && !options.expanded) this.invalidate();
		}
		if (opaqueImages && view?.kind !== "mcp") return undefined;
		if (
			view?.format === "structured" &&
			options.expanded &&
			((view.kind === "viewed" && summary.stockReadImage) || (view.kind === "mcp" && summary.hasVisibleImages))
		) {
			view = {
				...view,
				body: [...view.body, { type: "rich", render: (available) => this.images?.render(available) ?? [] }],
			};
		}
		if (view === undefined && this.isPartial && options.expanded && this.renderer?.hasRendererDefinition === false) {
			const state = this.createRenderState();
			const output = createToolResultFallback(state.result, state.showImages);
			const { name, detail } = toolDensitySummary(this.summarySnapshot);
			return {
				kind: "tool",
				name,
				title: name === undefined ? detail : detail.replace(/^ · /u, " • "),
				status: this.executionStarted ? "running" : "pending",
				renderContent: (available) => output?.render(available) ?? [],
				sections: [],
			};
		}
		if (view === undefined && this.identity.toolName === "eval" && this.result?.isError && !this.isPartial) {
			// Validation can fail before the eval extension has a semantic result to render.
			const summary = toolDensitySummary(this.summarySnapshot);
			const output = options.expanded ? getTextOutput(this.result, this.showImages) : "";
			return {
				format: "structured",
				kind: "eval",
				heading: summary.name ? { identity: summary.name } : { description: summary.detail },
				status: "failed",
				body: output
					? [{ type: "rich", render: (width) => wrapTextWithAnsi(theme.fg("toolOutput", output), width) }]
					: [],
				sections: [],
			};
		}
		return view;
	}

	renderNoticeDensitySummary(width: number): string[] | undefined {
		if (this.identity.toolName === "memory" && this.renderer?.renderShell === "self") this.restoreReleasedContent();
		return this.renderer?.renderNoticeDensitySummary(this.identity.toolName, width);
	}

	markExecutionStarted(): void {
		this.executionStarted = true;
		this.updateSpinnerAnimation();
		this.updateDisplay();
		this.ui.requestRender();
	}

	setArgsComplete(): void {
		this.argsComplete = true;
		this.updateSpinnerAnimation();
		this.updateDisplay();
		this.ui.requestRender();
	}

	updateResult(result: ToolExecutionResult, isPartial = false): void {
		this.result = result;
		this.isPartial = isPartial;
		// senpi#1960: a finished card's retained result is measured once at finalize; a streaming card keeps its last figure.
		if (!isPartial) {
			this.argsComplete = true;
			this.renderCache.finalizeResult(serializedToolResultBytes(result));
		}
		this.lastDisplaySignature = undefined;
		this.updateSpinnerAnimation();
		this.updateTodoStrikeAnimation();
		this.updateDisplay();
		this.images?.updateResult(result);
		this.renderCache.setImages(result.content.filter((part) => part.type === "image").length);
		this.invalidateRenderCache();
	}

	stopAnimation(): void {
		this.animation.stop();
	}

	override dispose(): void {
		this.stopAnimation();
		this.renderCache.dispose();
		super.dispose();
	}

	setExpanded(expanded: boolean): void {
		if (this.expanded === expanded) return;
		this.expanded = expanded;
		// Dense row defaults also read this flag, even when its current override
		// leaves the underlying renderer's expansion unchanged.
		if (this.densityDetail !== undefined) this.invalidateRenderCache();
		this.updateDisplay();
	}

	setShowImages(show: boolean): void {
		this.showImages = show;
		this.updateDisplay();
	}

	setImageWidthCells(width: number): void {
		this.imageWidthCells = Math.max(1, Math.floor(width));
		this.updateDisplay();
	}

	setToolCardIconOverrides(overrides: ToolCardIconOverrides | undefined): void {
		if (this.renderer?.setToolCardIconOverrides(overrides)) this.invalidateRenderCache();
	}

	/**
	 * Drops the built call and result content (and its styled output) instead of rebuilding it here;
	 * `render` rebuilds it from the card's state the next time the card is painted (#2537). Every card
	 * in the transcript is invalidated together (theme or terminal-capability changes, and the cards
	 * that scroll above the kept main-screen history), so an eager rebuild kept every finished card's
	 * output for the rest of the session. Grok rows and animating cards are rebuilt at once, as before.
	 */
	private rebuildNow(): void {
		this.invalidateRenderCache();
		super.invalidate();
		this.lastDisplaySignature = undefined;
		this.updateDisplay();
	}

	override invalidate(): void {
		this.invalidateRenderCache();
		super.invalidate();
		this.lastDisplaySignature = undefined;
		const renderer = this.renderer;
		if (renderer !== undefined && !this.animation.running) {
			renderer.releaseContent();
			this.displayReleased = true;
			return;
		}
		this.updateDisplay();
	}

	/**
	 * A finished card renders from state that only changes through this class's setters, each of which
	 * moves the revision. Cards still streaming arguments, running, animating, or in the grok
	 * presentation keep rendering every frame because their output can change between setter calls.
	 */
	override getRenderRevision(): number | undefined {
		if (
			this.presentation === "grok" ||
			this.isPartial ||
			!this.argsComplete ||
			this.result === undefined ||
			this.animation.running
		) {
			return undefined;
		}
		return this.renderCache.revision;
	}

	private restoreReleasedContent(): void {
		if (this.displayReleased) {
			this.displayReleased = false;
			this.updateDisplay();
		}
	}

	getBackgroundPainter(): (text: string) => string {
		if (this.renderer?.renderShell === "self") {
			this.restoreReleasedContent();
			const paint = this.renderer.getSelfBackgroundPainter();
			if (paint) return paint;
		}
		const color = this.isPartial ? "toolPendingBg" : this.result?.isError ? "toolErrorBg" : "toolSuccessBg";
		return (text) => theme.bg(color, text);
	}

	override render(width: number): string[] {
		if (this.presentation === "grok") return super.render(width);
		this.restoreReleasedContent();
		const signature = this.createRenderSignature();
		const cached = this.renderCache.read(width, signature);
		if (cached) return cached;

		let lines: string[];
		const renderer = this.renderer!;
		const images = this.images!;
		if (renderer.hasRendererDefinition && renderer.renderShell === "self") {
			const contentLines = renderer.render(width);
			const imageLines = images.render(width);
			if (contentLines.length === 0 && imageLines.length === 0) return [];
			lines = contentLines.length > 0 ? joinLineArrays([[""], contentLines, imageLines]) : imageLines;
		} else {
			lines = super.render(width);
		}

		this.renderCache.store(width, signature, lines);
		return lines;
	}

	private updateDisplay(): void {
		// A released card (expand-all, show-images, a new image width) only records the change; `render`
		// rebuilds it if the card is painted again, so cards far above the kept history stay released.
		if (this.displayReleased) {
			this.invalidateRenderCache();
			return;
		}
		const displaySignature = this.createRenderSignature();
		if (this.lastDisplaySignature === displaySignature) return;
		this.lastDisplaySignature = displaySignature;
		this.invalidateRenderCache();
		const state = this.createRenderState();
		if (this.grokRow) {
			this.grokRow.update({
				toolName: this.identity.toolName,
				isPartial: state.isPartial,
				result: state.result,
			});
			return;
		}
		const renderer = this.renderer!;
		const renderState =
			renderer.hasRendererDefinition && !renderer.hasResultRenderer
				? { ...state, result: collapseFallbackResult(state.result, state.showImages, state.expanded) }
				: state;
		renderer.update(renderState);
		const readImageMimeType =
			renderer.isStockReadRenderer && state.showImages && !state.result?.isError
				? state.result?.content.find((part) => part.type === "image")?.mimeType
				: undefined;
		this.images!.updateOptions({
			showImages: state.showImages,
			maxWidthCells: this.imageWidthCells,
			showRendererFallback: renderer.hasResultRenderer,
			...(readImageMimeType === undefined ? {} : { readImageMimeType }),
		});
	}

	private createRenderState(): ToolExecutionRenderState {
		return {
			args: this.args,
			executionStarted: this.executionStarted,
			argsComplete: this.argsComplete,
			isPartial: this.isPartial,
			expanded: this.densityDetail === undefined ? this.expanded : this.densityDetail && !this.isPartial,
			showImages: this.showImages,
			spinnerFrame: this.animation.frame,
			result: this.result
				? { ...this.result, content: this.result.content.filter((part) => !isModelOnlyText(part)) }
				: undefined,
		};
	}

	private createRenderSignature(): string {
		return createBoundedRenderSignature({
			...this.createRenderState(),
			imageWidthCells: this.imageWidthCells,
			toolCallId: this.identity.toolCallId,
			toolName: this.identity.toolName,
		});
	}

	private updateSpinnerAnimation(): void {
		this.animation.spin(toolCardSpins(this.identity.toolName, this.createRenderState()));
	}

	private updateTodoStrikeAnimation(): void {
		this.animation.strike(toolCardStrikes(this.identity.toolName, this.createRenderState()));
	}

	private invalidateRenderCache(): void {
		this.renderCache.invalidate();
	}
}
