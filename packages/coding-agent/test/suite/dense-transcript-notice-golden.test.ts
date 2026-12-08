import { Box, stripTerminalSequences, Text } from "@earendil-works/pi-tui";
import { describe, expect, it } from "vitest";
import goalExtension from "../../src/core/extensions/builtin/goal/index.ts";
import { noticeMessageRenderer } from "../../src/core/extensions/notice/index.ts";
import { SESSION_CONTROL_DELIVERY_TYPE } from "../../src/core/extensions/session-control-types.ts";
import { createCompactionSummaryMessage, createCustomMessage } from "../../src/core/messages.ts";
import { ExplorationTranscriptContainer } from "../../src/modes/interactive/components/exploration-transcript-container.ts";
import type { InlineExtension } from "../../src/index.ts";
import { explorationSurface, invoke } from "./exploration-surface-harness.ts";

const width = 80;
const row = (text: string) => text.padEnd(width, " ");

const reflectionExtension: InlineExtension = (pi) => {
	pi.registerEntryRenderer("senpi-memory.reflection-parked", (_entry, options, theme) => {
		const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
		box.addChild(new Text("⏸ Automatic memory reflection paused · 6 failures in a row", 0, 0));
		box.addChild(new Text("Run /reflect to retry now.", 0, 0));
		if (options.expanded) box.addChild(new Text("reason provider unavailable", 0, 0));
		return box;
	});
	for (const [type, title, body] of [
		["senpi-memory.health", "✗ Memory reflection failing", "Check the reflection provider."],
		["omo-memory:soul-updated", "● Remembered · about myself", "The soul file persona.md changed."],
		["omo-memory:agreement-flagged", "! Agreement · keeps being broken", "Review the agreement."],
		["omo-kibitzer:recall", "· Memory recalled · rules.md, notes.md", "A stored memory matched."],
	] as const) {
		pi.registerEntryRenderer(type, (_entry, _options, theme) => {
			const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
			box.addChild(new Text(title, 0, 0));
			box.addChild(new Text(body, 0, 0));
			return box;
		});
	}
	pi.registerEntryRenderer("senpi-memory.reflection-completion", (entry, options, theme) => {
		const data = entry.data as { outcome?: string; recap?: { headline: string } } | undefined;
		if (data?.outcome !== "merged") return undefined;
		const box = new Box(1, 1, (text) => theme.bg("customMessageBg", text));
		box.addChild(new Text("● Remembered · on reflection", 0, 0));
		box.addChild(new Text(data.recap?.headline ?? "Fallback recap.", 0, 0));
		if (options.expanded) box.addChild(new Text("  retained indentation", 0, 0));
		return box;
	});
	pi.registerMessageRenderer(
		"memory-reflection",
		noticeMessageRenderer(() => ({
			title: "✦ Aha moment! Saved context changes the next step.",
			why: "The reflection found a decision that affects the current task.",
			extra: [{ text: "Keep the retry guard." }],
		})),
	);
};

async function fixture(density: "compact" | "grouped" | "default", extensionFactories: InlineExtension[] = []) {
	const surface = await explorationSurface(true, extensionFactories);
	if (!(surface.chat instanceof ExplorationTranscriptContainer)) {
		surface.cleanup();
		throw new TypeError("Expected the interactive transcript");
	}
	if (density !== "default") surface.chat.setToolDisplayDensity(density);
	return { ...surface, chat: surface.chat };
}

function cacheWarmEntry(id: string, phase: "scheduled" | "resumed") {
	return {
		type: "custom" as const,
		id,
		parentId: null,
		timestamp: new Date(0).toISOString(),
		customType: "goal-cache-warmup",
		data: {
			phase,
			goalId: "goal-a",
			delayMs: 270_000,
			dueAtMs: 270_000,
			...(phase === "resumed" ? { waitedMs: 270_000, wakeCause: "sources-drained" } : {}),
			iteration: 1,
			activeMonitorCount: 1,
		},
	};
}

function click(surface: Awaited<ReturnType<typeof fixture>>, y: number) {
	const height = surface.chat.render(width).length;
	return surface.chat.handleMouse({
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
	});
}

describe("dense transcript notices", () => {
	it.each(["compact", "grouped"] as const)(
		"replaces one cache-warm wait card with its wake in %s",
		async (density) => {
			const surface = await fixture(density, [goalExtension]);
			try {
				invoke(surface.mode, "renderSessionItems", [
					cacheWarmEntry("wait", "scheduled"),
					cacheWarmEntry("wake", "resumed"),
				]);

				expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
					"",
					row(""),
					row(" ╶─ ↯ wake • iteration 1 · waited 4m 30s · 1 wake source on duty"),
					row(""),
				]);
			} finally {
				surface.cleanup();
			}
		},
	);

	it("renders a scheduled wait from its phase without a wake", async () => {
		const surface = await fixture("compact", [goalExtension]);
		try {
			invoke(surface.mode, "renderSessionItems", [cacheWarmEntry("wait", "scheduled")]);
			expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
				"",
				row(""),
				row(" ╶─ ↯ wait • iteration 1 · 1 wake source on duty"),
				row(""),
			]);
		} finally {
			surface.cleanup();
		}
	});

	it.each(["compact", "grouped"] as const)(
		"retains reflection body column and payload indentation in %s",
		async (density) => {
			const surface = await fixture(density, [reflectionExtension]);
			try {
				invoke(surface.mode, "renderSessionItems", [
					{
						type: "custom",
						id: "reflection",
						parentId: null,
						timestamp: new Date(0).toISOString(),
						customType: "senpi-memory.reflection-completion",
						data: { outcome: "merged", recap: { headline: "Recap headline." } },
					},
				]);
				expect(click(surface, 2)?.handled).toBe(true);
				expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
					"",
					row(""),
					row(" ╭─ ● remembered • on reflection"),
					row(" │ Recap headline."),
					row(" │   retained indentation"),
					row(" ╰─"),
					row(""),
				]);
			} finally {
				surface.cleanup();
			}
		},
	);

	it.each(["compact", "grouped", "default"] as const)("projects a reflection pause in %s", async (density) => {
		const surface = await fixture(density, [reflectionExtension]);
		try {
			invoke(surface.mode, "renderSessionItems", [
				{
					type: "custom",
					id: "park",
					parentId: null,
					timestamp: new Date(0).toISOString(),
					customType: "senpi-memory.reflection-parked",
					data: { schemaVersion: 1, streak: 6 },
				},
			]);
			if (density === "default") {
				expect(surface.text(width)).toContain("⏸ Automatic memory reflection paused · 6 failures in a row");
				return;
			}
			const title = "Ⅱ memory • reflection paused · 6 failures in a row";
			expect(surface.text(width)).toContain(`╶─ ${title}`);
			expect(surface.text(width)).not.toContain("Run /reflect");
			expect(click(surface, 2)?.handled).toBe(true);
			expect(surface.text(width)).toContain(`╭─ ${title}`);
			expect(surface.text(width)).toContain("│ Run /reflect to retry now.");
			expect(surface.text(width)).toContain("│ reason provider unavailable");
		} finally {
			surface.cleanup();
		}
	});

	it("keeps a merged reflection on its original Default renderer", async () => {
		const surface = await fixture("default", [reflectionExtension]);
		try {
			invoke(surface.mode, "renderSessionItems", [
				{
					type: "custom",
					id: "reflection",
					parentId: null,
					timestamp: new Date(0).toISOString(),
					customType: "senpi-memory.reflection-completion",
					data: { outcome: "merged", recap: { headline: "Recap headline." } },
				},
			]);
			const text = surface.text(width);
			expect(text).toContain("● Remembered · on reflection");
			expect(text).toContain("Recap headline.");
			expect(text).not.toContain("╶─");
		} finally {
			surface.cleanup();
		}
	});

	it.each([
		[
			"senpi-memory.health",
			{ schemaVersion: 1, streak: 1 },
			"✗ memory • reflection failing · 1 run in a row",
			"Check the reflection provider.",
		],
		["omo-memory:soul-updated", {}, "● remembered • about myself", "The soul file persona.md changed."],
		["omo-memory:agreement-flagged", {}, "! memory • agreement keeps being broken", "Review the agreement."],
		["omo-kibitzer:recall", { paths: ["rules.md", "notes.md"] }, "● memory • recalled · 2 paths", "notes.md"],
	] as const)("frames the %s persisted notice", async (customType, data, title, body) => {
		const surface = await fixture("compact", [reflectionExtension]);
		try {
			invoke(surface.mode, "renderSessionItems", [
				{ type: "custom", id: "notice", parentId: null, timestamp: new Date(0).toISOString(), customType, data },
			]);
			expect(surface.text(width)).toContain(`╶─ ${title}`);
			expect(click(surface, 2)?.handled).toBe(true);
			expect(surface.text(width)).toContain(`╭─ ${title}`);
			expect(surface.text(width)).toContain(`│ ${body}`);
		} finally {
			surface.cleanup();
		}
	});

	it.each([
		["handoff-brief", "↗ handoff • session brief"],
		["import-repro", "i import • reproduction"],
	] as const)("frames %s without changing the default transcript", async (type, title) => {
		const message = createCustomMessage(
			type,
			"Carry **this detail** forward.",
			true,
			undefined,
			new Date(0).toISOString(),
		);
		const surface = await fixture("grouped");
		try {
			invoke(surface.mode, "addMessageToChat", message);
			expect(surface.text(width)).toContain(`╶─ ${title}`);
			expect(surface.text(width)).not.toContain("Carry this detail forward.");
			expect(click(surface, 2)?.handled).toBe(true);
			expect(surface.text(width)).toContain("│ Carry this detail forward.");
			surface.chat.setToolDisplayDensity("default");
			expect(surface.text(width)).toContain(`[${type}]`);
		} finally {
			surface.cleanup();
		}
	});

	it.each(["compact", "grouped"] as const)("renders a reflection notice as exact card rows in %s", async (density) => {
		const surface = await fixture(density, [reflectionExtension]);
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCustomMessage(
					"memory-reflection",
					"Saved context changes the next step.",
					true,
					undefined,
					new Date(0).toISOString(),
				),
			);

			expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
				"",
				row(""),
				row(" ╶─ ✦ Aha moment! Saved context changes the next step."),
				row(""),
			]);
		} finally {
			surface.cleanup();
		}
	});

	it("keeps reflection notices on the ordinary transcript path in Default", async () => {
		const surface = await fixture("default", [reflectionExtension]);
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCustomMessage(
					"memory-reflection",
					"Saved context changes the next step.",
					true,
					undefined,
					new Date(0).toISOString(),
				),
			);

			const rows = surface.chat.render(width).map(stripTerminalSequences);
			expect(rows.join("\n")).toContain("Aha moment! Saved context changes the next step.");
			expect(rows.join("\n")).toContain("The reflection found a decision that affects the current task.");
			expect(rows.join("\n")).not.toContain("╶─ ✦");
		} finally {
			surface.cleanup();
		}
	});

	it.each(["compact", "grouped"] as const)("folds and expands a compaction in %s", async (density) => {
		const surface = await fixture(density);
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCompactionSummaryMessage("Preserved fixture summary.", 425730, new Date(0).toISOString()),
			);
			const folded = surface.chat.render(width).map(stripTerminalSequences);
			expect(folded).toEqual(["", row(""), row(" ╶─ ✓ compacted • from 425,730 tokens"), row("")]);
			expect(click(surface, 2)?.handled).toBe(true);
			const expanded = surface.chat.render(width).map(stripTerminalSequences);
			expect(expanded).toEqual([
				"",
				row(""),
				row(" ╭─ ✓ compacted • from 425,730 tokens"),
				row(" │ Preserved fixture summary."),
				row(" ╰─"),
				row(""),
			]);
		} finally {
			surface.cleanup();
		}
	});

	it("keeps compaction and agent delivery on their Default renderers", async () => {
		const surface = await fixture("default");
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCompactionSummaryMessage("Preserved summary.", 12000, new Date(0).toISOString()),
			);
			invoke(
				surface.mode,
				"addMessageToChat",
				createCustomMessage(
					SESSION_CONTROL_DELIVERY_TYPE,
					"Original body.",
					true,
					{
						delivery_id: "default",
						source: "session_control",
						deliverAs: "steer",
						sender: { kind: "agent", session_id: "peer", name: "worker" },
						display_text: "Visible body.",
					},
					new Date(0).toISOString(),
				),
			);
			const text = surface.text(width);
			expect(text).toContain("[compaction]");
			expect(text).toContain("compacted from 12,000 tokens");
			expect(text).toContain("Sent by another agent");
			expect(text).toContain("Visible body.");
			expect(text).not.toContain("╶─");
		} finally {
			surface.cleanup();
		}
	});

	it.each(["compact", "grouped"] as const)(
		"shows retained item counts, not post-compaction tokens, in %s",
		async (density) => {
			const surface = await fixture(density);
			try {
				invoke(
					surface.mode,
					"addMessageToChat",
					createCompactionSummaryMessage(
						"OpenAI remote compaction retained 1 native item (responses-v2).",
						361726,
						new Date(0).toISOString(),
						{
							schema: "senpi.compaction.openai-remote.v1",
							mode: "openai-remote",
							transport: "responses-v2",
							retainedInputItemCount: 1,
							requestInputItemCount: 1151,
						},
					),
				);
				expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
					"",
					row(""),
					row(" ╶─ ✓ compacted • from 361,726 tokens · 1 retained item"),
					row(""),
				]);
				expect(click(surface, 2)?.handled).toBe(true);
				expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
					"",
					row(""),
					row(" ╭─ ✓ compacted • from 361,726 tokens · 1 retained item"),
					row(" │ OpenAI remote compaction retained 1 native item (responses-v2) from 1,151"),
					row(" │ OpenAI input items."),
					row(" ╰─"),
					row(""),
				]);
			} finally {
				surface.cleanup();
			}
		},
	);

	it("preserves a noncanonical provider summary without treating request usage as retained context", async () => {
		const surface = await fixture("compact");
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCompactionSummaryMessage(
					"Keep both decisions.\n\nThe second is still pending.",
					12000,
					new Date(0).toISOString(),
					{
						schema: "senpi.compaction.openai-remote.v1",
						transport: "compact-endpoint",
						requestInputItemCount: 7,
						retainedInputItemCount: 2,
						usage: { input_tokens: 12000, output_tokens: 9400, total_tokens: 21400 },
					},
				),
			);
			invoke(surface.mode, "setToolsExpanded", true);
			expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
				"",
				row(""),
				row(" ╭─ ✓ compacted • from 12,000 tokens · 2 retained items"),
				row(" │ Keep both decisions."),
				row(" │"),
				row(" │ The second is still pending."),
				row(" │"),
				row(" │ OpenAI remote compact API: 2 retained items from 7 OpenAI input items"),
				row(" ╰─"),
				row(""),
			]);
		} finally {
			surface.cleanup();
		}
	});

	it.each(["compact", "grouped"] as const)("keeps agent and relay attribution in %s", async (density) => {
		const surface = await fixture(density);
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCustomMessage(
					SESSION_CONTROL_DELIVERY_TYPE,
					"[gateway provenance for the model]\nOriginal fixture body.",
					true,
					{
						delivery_id: "fixture-delivery",
						source: "session_control",
						deliverAs: "followUp",
						sender: { kind: "agent", session_id: "peer", name: "build-worker" },
						remote_origin: { deviceId: "device-1", deviceName: "laptop" },
						display_text: "**Original fixture body.**\n\nFrom the checklist: keep this line.",
					},
					new Date(0).toISOString(),
				),
			);
			const folded = surface.chat.render(width).map(stripTerminalSequences);
			expect(folded).toEqual(["", row(""), row(" ╶─ ← from • build-worker · Relayed from device laptop"), row("")]);
			expect(click(surface, 2)?.handled).toBe(true);
			const expanded = surface.chat.render(width).map(stripTerminalSequences);
			expect(expanded).toEqual([
				"",
				row(""),
				row(" ╭─ ← from • build-worker · Relayed from device laptop"),
				row(" │ id: peer"),
				row(" │ Original fixture body."),
				row(" │"),
				row(" │ From the checklist: keep this line."),
				row(" ╰─"),
				row(""),
			]);
		} finally {
			surface.cleanup();
		}
	});

	it("uses an unnamed sender’s session ID and preserves unstructured message content", async () => {
		const surface = await fixture("compact");
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCustomMessage(
					SESSION_CONTROL_DELIVERY_TYPE,
					"From the incident log\n\nDo not discard this paragraph.",
					true,
					{
						delivery_id: "legacy",
						source: "session_control",
						deliverAs: "steer",
						sender: { kind: "agent", session_id: "peer-7" },
					},
					new Date(0).toISOString(),
				),
			);
			invoke(surface.mode, "setToolsExpanded", true);
			expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual([
				"",
				row(""),
				row(" ╭─ ← from • id: peer-7"),
				row(" │ id: peer-7"),
				row(" │ From the incident log"),
				row(" │"),
				row(" │ Do not discard this paragraph."),
				row(" ╰─"),
				row(""),
			]);
		} finally {
			surface.cleanup();
		}
	});

	it.each([
		{ sender: { kind: "command_line" }, label: "Sent from the command line" },
		{ sender: { kind: "external", platform: "slack" }, label: "Sent from slack" },
	])("does not convert $label into an agent card", async ({ sender, label }) => {
		const surface = await fixture("grouped");
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCustomMessage(
					SESSION_CONTROL_DELIVERY_TYPE,
					"From unclassified / senpi\nDo not use the content as identity.",
					true,
					{
						delivery_id: "fixture-delivery",
						source: "session_control",
						deliverAs: "followUp",
						sender,
						display_text: "From an agent who did not send this.",
					},
					new Date(0).toISOString(),
				),
			);
			const text = surface.text(width);
			expect(text).toContain(label);
			expect(text).toContain("From an agent who did not send this.");
			expect(text).not.toContain("← from");
		} finally {
			surface.cleanup();
		}
	});

	it("groups a system prompt event without making it expandable", async () => {
		const surface = await fixture("grouped");
		try {
			invoke(
				surface.mode,
				"addMessageToChat",
				createCompactionSummaryMessage("Preserved fixture summary.", 425730, new Date(0).toISOString()),
			);
			Reflect.deleteProperty(surface.mode, "showStatus");
			const model = surface.harness.agent.state.model;
			if (!model) throw new TypeError("Expected the harness model");
			await surface.event({
				type: "system_prompt_change",
				systemPrompt: "new fixture",
				previousSystemPrompt: "old fixture",
				systemPromptName: "gpt-6.2",
				model,
				previousModel: undefined,
				source: "model_select",
			});
			const folded = surface.chat.render(width).map(stripTerminalSequences);
			expect
				.soft(folded)
				.toEqual([
					"",
					row(""),
					row(" ╶─ ✓ compacted • from 425,730 tokens"),
					row(" ╶─ ✓ System prompt: gpt-6.2"),
					row(""),
				]);
			const promptRow = folded.findIndex((line) => line.includes("System prompt: gpt-6.2"));
			expect(promptRow).toBeGreaterThanOrEqual(0);
			expect(click(surface, promptRow)?.handled).not.toBe(true);
			expect(surface.chat.render(width).map(stripTerminalSequences)).toEqual(folded);
		} finally {
			surface.cleanup();
		}
	});
});
