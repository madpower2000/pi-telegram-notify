/**
 * Fail-open notification dispatcher for Pi lifecycle events.
 */

import { loadSettings, type LoadedSettings } from "./config.ts";
import {
	formatSettledMessage,
	formatStartedMessage,
	formatUiPromptMessage,
	type SettledPayload,
	type StartedPayload,
	type UiPromptPayload,
} from "./formatting.ts";
import { appendLog, claimNotification } from "./state.ts";
import { sendMessage, type FetchLike } from "./telegram.ts";

export interface DispatchOptions {
	env?: NodeJS.ProcessEnv;
	settings?: LoadedSettings;
	fetchImpl?: FetchLike;
	sessionEnabledOverride?: boolean | null;
	dedupeKey?: string;
	now?: Date;
}

export interface DispatchResult {
	sent: boolean;
	skippedReason?: string;
	error?: string;
	messageText?: string;
}

function resolveSettings(options: DispatchOptions): LoadedSettings {
	return options.settings ?? loadSettings(options.env ?? process.env);
}

function checkBaseEligibility(
	settings: LoadedSettings,
	mode: string | undefined,
	sessionEnabledOverride: boolean | null | undefined,
): string | null {
	const enabled = sessionEnabledOverride ?? settings.config.enabled;
	if (!enabled) return "disabled";
	if (mode === "print" && !settings.config.notify_in_print_mode) {
		return "print_mode_disabled";
	}
	if (!settings.botToken) return "missing_bot_token";
	if (!settings.config.telegram_chat_id) return "missing_chat_id";
	return null;
}

export async function dispatchSettled(
	payload: SettledPayload,
	options: DispatchOptions = {},
): Promise<DispatchResult> {
	const settings = resolveSettings(options);
	const skipBase = checkBaseEligibility(settings, payload.mode, options.sessionEnabledOverride);
	if (skipBase) {
		appendLog(settings.paths, { event: "settled", outcome: "skipped", reason: skipBase }, settings.debug);
		return { sent: false, skippedReason: skipBase };
	}

	if (payload.status === "canceled" && !settings.config.notify_on_cancel) {
		appendLog(settings.paths, { event: "settled", outcome: "skipped", reason: "cancel_disabled" }, settings.debug);
		return { sent: false, skippedReason: "cancel_disabled" };
	}

	if (
		settings.config.notify_after_seconds > 0 &&
		payload.durationSeconds !== undefined &&
		payload.durationSeconds < settings.config.notify_after_seconds
	) {
		appendLog(
			settings.paths,
			{
				event: "settled",
				outcome: "skipped",
				reason: "below_min_duration",
				elapsed: Math.floor(payload.durationSeconds),
				threshold: settings.config.notify_after_seconds,
			},
			settings.debug,
		);
		return { sent: false, skippedReason: "below_min_duration" };
	}

	const now = options.now ?? new Date();
	const claim = claimNotification(settings.paths, {
		dedupeKey: options.dedupeKey ?? "",
		sessionId: payload.sessionId ?? "",
		kind: "settled",
		cooldownSeconds: settings.config.dedupe_window_seconds,
		nowMs: now.getTime(),
	});
	if (!claim.allowed) {
		appendLog(
			settings.paths,
			{ event: "settled", outcome: "skipped", reason: claim.reason ?? "duplicate" },
			settings.debug,
		);
		return { sent: false, skippedReason: claim.reason ?? "duplicate" };
	}

	const text = formatSettledMessage(payload, settings.config, now);
	try {
		await sendMessage(
			settings.botToken,
			settings.config.telegram_chat_id,
			text,
			settings.config.telegram_timeout_seconds,
			options.fetchImpl,
		);
		appendLog(
			settings.paths,
			{ event: "settled", outcome: "sent", status: payload.status, mode: payload.mode ?? "" },
			settings.debug,
		);
		return { sent: true, messageText: text };
	} catch (err) {
		const message = err instanceof Error ? err.message : "unknown error";
		appendLog(
			settings.paths,
			{ event: "settled", outcome: "error", status: payload.status, error: message },
			settings.debug,
		);
		return { sent: false, error: message, messageText: text };
	}
}

export async function dispatchStarted(
	payload: StartedPayload,
	options: DispatchOptions = {},
): Promise<DispatchResult> {
	const settings = resolveSettings(options);
	if (!settings.config.notify_on_start) {
		return { sent: false, skippedReason: "start_disabled" };
	}

	const skipBase = checkBaseEligibility(settings, payload.mode, options.sessionEnabledOverride);
	if (skipBase) {
		return { sent: false, skippedReason: skipBase };
	}

	const now = options.now ?? new Date();
	const claim = claimNotification(settings.paths, {
		dedupeKey: options.dedupeKey ?? "",
		sessionId: payload.sessionId ?? "",
		kind: "start",
		cooldownSeconds: 0,
		nowMs: now.getTime(),
	});
	if (!claim.allowed) {
		return { sent: false, skippedReason: claim.reason ?? "duplicate" };
	}

	const text = formatStartedMessage(payload, settings.config, now);
	try {
		await sendMessage(
			settings.botToken,
			settings.config.telegram_chat_id,
			text,
			settings.config.telegram_timeout_seconds,
			options.fetchImpl,
		);
		appendLog(settings.paths, { event: "started", outcome: "sent", mode: payload.mode ?? "" }, settings.debug);
		return { sent: true, messageText: text };
	} catch (err) {
		const message = err instanceof Error ? err.message : "unknown error";
		appendLog(settings.paths, { event: "started", outcome: "error", error: message }, settings.debug);
		return { sent: false, error: message, messageText: text };
	}
}

export async function dispatchUiPrompt(
	payload: UiPromptPayload,
	options: DispatchOptions = {},
): Promise<DispatchResult> {
	const settings = resolveSettings(options);
	if (!settings.config.notify_on_ui_prompt) {
		return { sent: false, skippedReason: "ui_prompt_disabled" };
	}

	const skipBase = checkBaseEligibility(settings, payload.mode, options.sessionEnabledOverride);
	if (skipBase) {
		return { sent: false, skippedReason: skipBase };
	}

	if (
		settings.config.ui_prompt_min_elapsed_seconds > 0 &&
		payload.durationSeconds !== undefined &&
		payload.durationSeconds < settings.config.ui_prompt_min_elapsed_seconds
	) {
		return { sent: false, skippedReason: "below_prompt_min_elapsed" };
	}

	const now = options.now ?? new Date();
	const claim = claimNotification(settings.paths, {
		dedupeKey: options.dedupeKey ?? "",
		sessionId: payload.sessionId ?? "",
		kind: "ui_prompt",
		cooldownSeconds: settings.config.ui_prompt_debounce_seconds,
		nowMs: now.getTime(),
	});
	if (!claim.allowed) {
		return { sent: false, skippedReason: claim.reason ?? "cooldown" };
	}

	const text = formatUiPromptMessage(payload, settings.config, now);
	try {
		await sendMessage(
			settings.botToken,
			settings.config.telegram_chat_id,
			text,
			settings.config.telegram_timeout_seconds,
			options.fetchImpl,
		);
		appendLog(
			settings.paths,
			{ event: "ui_prompt", outcome: "sent", kind: payload.kind ?? "" },
			settings.debug,
		);
		return { sent: true, messageText: text };
	} catch (err) {
		const message = err instanceof Error ? err.message : "unknown error";
		appendLog(settings.paths, { event: "ui_prompt", outcome: "error", error: message }, settings.debug);
		return { sent: false, error: message, messageText: text };
	}
}
