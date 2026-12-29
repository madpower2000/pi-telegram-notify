/**
 * pi-telegram-notify Pi Extension
 *
 * Sends concise, secret-safe Telegram notifications when a Pi agent run settles
 * (completed, failed, or optionally canceled), starts (optional), or pauses on
 * a blocking user-facing UI prompt.
 *
 * Observer-only and fail-open: never alters prompts, tool calls, or exit status.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { loadSettings } from "../src/config.ts";
import {
	extractAssistantError,
	extractAssistantText,
	formatSettledMessage,
	type AssistantMessageLike,
	type RunStatus,
} from "../src/formatting.ts";
import { dispatchSettled, dispatchStarted, dispatchUiPrompt } from "../src/notifier.ts";
import { sendMessage } from "../src/telegram.ts";

interface RunTracker {
	runSequence: number;
	runStartedAtMs: number | null;
	turnCount: number;
	lastOutcome: "completed" | "aborted" | "error" | null;
	lastAssistantMessage: AssistantMessageLike | null;
	sessionEnabledOverride: boolean | null;
}

function getModelLabel(ctx: ExtensionContext, msg: AssistantMessageLike | null): string {
	if (ctx.model) {
		const provider = ctx.model.provider ? `${ctx.model.provider}/` : "";
		return `${provider}${ctx.model.id || ctx.model.name || ""}`.trim();
	}
	if (msg?.model) {
		const provider = msg.provider ? `${msg.provider}/` : "";
		return `${provider}${msg.model}`.trim();
	}
	return "";
}

function safeSessionId(ctx: ExtensionContext): string {
	try {
		return ctx.sessionManager.getSessionId() || "";
	} catch {
		return "";
	}
}

function safeSessionName(ctx: ExtensionContext): string {
	try {
		return ctx.sessionManager.getSessionName() || "";
	} catch {
		return "";
	}
}

function safeLeafId(ctx: ExtensionContext): string {
	try {
		return ctx.sessionManager.getLeafId() || "";
	} catch {
		return "";
	}
}

function findLatestAssistantInBranch(
	ctx: ExtensionContext,
	sinceMs: number | null,
): AssistantMessageLike | null {
	try {
		const branch = ctx.sessionManager.getBranch();
		for (let i = branch.length - 1; i >= 0; i -= 1) {
			const entry = branch[i] as { type?: string; message?: AssistantMessageLike };
			if (entry?.type === "message" && entry.message?.role === "assistant") {
				if (sinceMs !== null && typeof entry.message.timestamp === "number" && entry.message.timestamp + 1000 < sinceMs) {
					break;
				}
				return entry.message;
			}
		}
	} catch {
		// Ignore session branch inspection errors.
	}
	return null;
}

function determineRunStatus(aborted: boolean, tracker: RunTracker, msg: AssistantMessageLike | null): RunStatus {
	if (aborted || tracker.lastOutcome === "aborted" || msg?.stopReason === "aborted") {
		return "canceled";
	}
	if (tracker.lastOutcome === "error" || msg?.stopReason === "error" || Boolean(msg?.errorMessage)) {
		return "error";
	}
	return "completed";
}

export default function piTelegramNotifyExtension(pi: ExtensionAPI): void {
	const tracker: RunTracker = {
		runSequence: 0,
		runStartedAtMs: null,
		turnCount: 0,
		lastOutcome: null,
		lastAssistantMessage: null,
		sessionEnabledOverride: null,
	};

	const resetRunState = () => {
		tracker.runStartedAtMs = null;
		tracker.turnCount = 0;
		tracker.lastOutcome = null;
		tracker.lastAssistantMessage = null;
	};

	pi.on("session_start", async () => {
		tracker.runSequence = 0;
		resetRunState();
	});

	pi.on("before_agent_start", async (_event, ctx) => {
		tracker.runSequence += 1;
		tracker.runStartedAtMs = Date.now();
		tracker.turnCount = 0;
		tracker.lastOutcome = null;
		tracker.lastAssistantMessage = null;

		const sessionId = safeSessionId(ctx);
		await dispatchStarted(
			{
				sessionId,
				sessionName: safeSessionName(ctx),
				cwd: ctx.cwd,
				mode: ctx.mode,
				model: getModelLabel(ctx, null),
			},
			{
				sessionEnabledOverride: tracker.sessionEnabledOverride,
				dedupeKey: sessionId ? `start:${sessionId}:${tracker.runSequence}` : "",
			},
		);
	});

	pi.on("agent_start", async () => {
		if (tracker.runStartedAtMs === null) {
			tracker.runSequence += 1;
			tracker.runStartedAtMs = Date.now();
		}
	});

	pi.on("turn_end", async (event) => {
		tracker.turnCount += 1;
		tracker.lastOutcome = event.outcome;
		const msg = event.message as AssistantMessageLike | undefined;
		if (msg && msg.role === "assistant") {
			tracker.lastAssistantMessage = msg;
		}
	});

	pi.on("agent_end", async (event) => {
		if (Array.isArray(event.messages)) {
			for (let i = event.messages.length - 1; i >= 0; i -= 1) {
				const msg = event.messages[i] as AssistantMessageLike | undefined;
				if (msg && msg.role === "assistant") {
					tracker.lastAssistantMessage = msg;
					break;
				}
			}
		}
	});

	pi.on("agent_settled", async (event, ctx) => {
		const startedAt = tracker.runStartedAtMs;
		const durationSeconds = startedAt !== null ? Math.max(0, (Date.now() - startedAt) / 1000) : undefined;
		const assistantMsg = tracker.lastAssistantMessage ?? findLatestAssistantInBranch(ctx, startedAt);
		const status = determineRunStatus(Boolean(event.aborted), tracker, assistantMsg);
		const sessionId = safeSessionId(ctx);
		const leafId = safeLeafId(ctx);
		const runKey = leafId || `run-${tracker.runSequence}`;

		await dispatchSettled(
			{
				status,
				sessionId,
				sessionName: safeSessionName(ctx),
				cwd: ctx.cwd,
				mode: ctx.mode,
				model: getModelLabel(ctx, assistantMsg),
				durationSeconds,
				turnCount: tracker.turnCount,
				responseText: status === "completed" ? extractAssistantText(assistantMsg) : "",
				errorText: status === "error" ? extractAssistantError(assistantMsg) : "",
			},
			{
				sessionEnabledOverride: tracker.sessionEnabledOverride,
				dedupeKey: sessionId ? `settled:${sessionId}:${runKey}:${status}` : "",
			},
		);

		resetRunState();
	});

	pi.on("ui_prompt_start", async (event, ctx) => {
		const durationSeconds =
			tracker.runStartedAtMs !== null ? Math.max(0, (Date.now() - tracker.runStartedAtMs) / 1000) : undefined;
		const sessionId = safeSessionId(ctx);

		await dispatchUiPrompt(
			{
				sessionId,
				sessionName: safeSessionName(ctx),
				cwd: ctx.cwd,
				mode: ctx.mode,
				model: getModelLabel(ctx, tracker.lastAssistantMessage),
				kind: event.kind,
				title: event.title,
				durationSeconds,
			},
			{
				sessionEnabledOverride: tracker.sessionEnabledOverride,
			},
		);
	});

	pi.on("session_shutdown", async () => {
		resetRunState();
	});

	pi.registerCommand("telegram-notify", {
		description: "Manage pi-telegram-notify (status | on | off | test)",
		handler: async (args, ctx) => {
			const sub = args.trim().toLowerCase() || "status";
			const settings = loadSettings();

			if (sub === "on") {
				tracker.sessionEnabledOverride = true;
				if (ctx.hasUI) ctx.ui.notify("Telegram notifications enabled for this session.", "info");
				return;
			}
			if (sub === "off") {
				tracker.sessionEnabledOverride = false;
				if (ctx.hasUI) ctx.ui.notify("Telegram notifications muted for this session.", "info");
				return;
			}
			if (sub === "test") {
				if (!settings.botToken || !settings.config.telegram_chat_id) {
					if (ctx.hasUI) {
						ctx.ui.notify("Telegram token or chat ID not configured. Run: node scripts/configure.ts", "warning");
					}
					return;
				}
				const text = formatSettledMessage(
					{
						status: "completed",
						sessionName: safeSessionName(ctx),
						cwd: ctx.cwd,
						mode: ctx.mode,
						model: getModelLabel(ctx, null),
						responseText: "Test notification from /telegram-notify test.",
					},
					settings.config,
				);
				try {
					await sendMessage(
						settings.botToken,
						settings.config.telegram_chat_id,
						text,
						settings.config.telegram_timeout_seconds,
					);
					if (ctx.hasUI) ctx.ui.notify("Test Telegram notification sent.", "info");
				} catch (err) {
					const msg = err instanceof Error ? err.message : "Failed to send test notification";
					if (ctx.hasUI) ctx.ui.notify(msg, "error");
				}
				return;
			}

			const effectiveEnabled = tracker.sessionEnabledOverride ?? settings.config.enabled;
			const tokenStatus = settings.botToken ? `configured (${settings.tokenSource})` : "missing";
			const chatStatus = settings.config.telegram_chat_id
				? `${settings.config.telegram_chat_id} (${settings.chatIdSource})`
				: "missing";
			const summary = `pi-telegram-notify: enabled=${effectiveEnabled ? "yes" : "no"}, token=${tokenStatus}, chat=${chatStatus}`;
			if (ctx.hasUI) ctx.ui.notify(summary, "info");
		},
	});
}
