/**
 * Zero-dependency Telegram Bot API client with strict secret redaction.
 */

import { redactSecrets } from "./config.ts";

export class TelegramError extends Error {
	constructor(message: string) {
		super(redactSecrets(message));
		this.name = "TelegramError";
	}
}

export type FetchLike = typeof fetch;

export interface TelegramApiResponse {
	ok: boolean;
	result?: unknown;
	description?: string;
}

async function apiCall(
	token: string,
	method: string,
	payload: Record<string, unknown>,
	timeoutSeconds: number,
	fetchImpl: FetchLike = fetch,
): Promise<TelegramApiResponse> {
	const cleanToken = token.trim();
	if (!cleanToken) {
		throw new TelegramError("Telegram bot token is not configured");
	}

	const endpoint = `https://api.telegram.org/bot${cleanToken}/${method}`;
	const timeoutMs = Math.max(1000, Math.round(timeoutSeconds * 1000));

	let response: Response;
	try {
		response = await fetchImpl(endpoint, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
			},
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(timeoutMs),
		});
	} catch (err) {
		const isTimeout =
			err instanceof Error &&
			(err.name === "TimeoutError" || err.name === "AbortError" || /timeout/i.test(err.message));
		if (isTimeout) {
			throw new TelegramError("Telegram request timed out");
		}
		const msg = err instanceof Error ? redactSecrets(err.message, 120) : "network error";
		throw new TelegramError(`Telegram network error: ${msg}`);
	}

	if (!response.ok) {
		throw new TelegramError(`Telegram HTTP ${response.status}`);
	}

	let decoded: unknown;
	try {
		decoded = await response.json();
	} catch {
		throw new TelegramError("Telegram returned invalid JSON");
	}

	if (!decoded || typeof decoded !== "object" || (decoded as TelegramApiResponse).ok !== true) {
		const desc =
			decoded && typeof decoded === "object" && typeof (decoded as TelegramApiResponse).description === "string"
				? (decoded as TelegramApiResponse).description
				: "";
		if (desc) {
			throw new TelegramError(`Telegram API error: ${redactSecrets(desc, 160)}`);
		}
		throw new TelegramError("Telegram API returned an unsuccessful response");
	}

	return decoded as TelegramApiResponse;
}

export async function sendMessage(
	token: string,
	chatId: string,
	text: string,
	timeoutSeconds = 5,
	fetchImpl: FetchLike = fetch,
): Promise<TelegramApiResponse> {
	const cleanChatId = String(chatId ?? "").trim();
	if (!cleanChatId) {
		throw new TelegramError("Telegram chat ID is not configured");
	}
	return apiCall(
		token,
		"sendMessage",
		{
			chat_id: cleanChatId,
			text,
			disable_web_page_preview: true,
		},
		timeoutSeconds,
		fetchImpl,
	);
}

export async function getUpdates(
	token: string,
	timeoutSeconds = 5,
	fetchImpl: FetchLike = fetch,
): Promise<TelegramApiResponse> {
	return apiCall(
		token,
		"getUpdates",
		{ limit: 20, timeout: 0 },
		timeoutSeconds,
		fetchImpl,
	);
}
