import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getUpdates, sendMessage, TelegramError, type FetchLike } from "../src/telegram.ts";

describe("telegram client", () => {
	it("sends sendMessage payload and parses ok response", async () => {
		let capturedUrl = "";
		let capturedBody = "";
		const mockFetch: FetchLike = async (url, init) => {
			capturedUrl = String(url);
			capturedBody = String(init?.body ?? "");
			return new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		};

		const res = await sendMessage("123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345", "-100123", "hello", 5, mockFetch);
		assert.equal(res.ok, true);
		assert.ok(capturedUrl.endsWith("/sendMessage"));
		const parsed = JSON.parse(capturedBody);
		assert.equal(parsed.chat_id, "-100123");
		assert.equal(parsed.text, "hello");
		assert.equal(parsed.disable_web_page_preview, true);
	});

	it("never leaks bot token on HTTP or network errors", async () => {
		const secretToken = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345";
		const httpFail: FetchLike = async () => new Response("Unauthorized", { status: 401 });
		await assert.rejects(
			() => sendMessage(secretToken, "-100123", "hello", 5, httpFail),
			(err: unknown) => {
				assert.ok(err instanceof TelegramError);
				assert.equal(err.message, "Telegram HTTP 401");
				assert.ok(!err.message.includes(secretToken));
				return true;
			},
		);

		const netFail: FetchLike = async () => {
			throw new Error(`connect failed to https://api.telegram.org/bot${secretToken}/getUpdates`);
		};
		await assert.rejects(
			() => getUpdates(secretToken, 5, netFail),
			(err: unknown) => {
				assert.ok(err instanceof TelegramError);
				assert.ok(!err.message.includes(secretToken));
				assert.ok(err.message.includes("[REDACTED]"));
				return true;
			},
		);
	});
});
