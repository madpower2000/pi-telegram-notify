import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { DEFAULT_CONFIG } from "../src/config.ts";
import {
	extractAssistantError,
	extractAssistantText,
	formatSettledMessage,
	formatStartedMessage,
	formatUiPromptMessage,
	humanDuration,
	MAX_SAFE_MESSAGE_CHARS,
} from "../src/formatting.ts";

describe("formatting", () => {
	it("extracts only text blocks and ignores thinking and toolCall blocks", () => {
		const text = extractAssistantText({
			role: "assistant",
			content: [
				{ type: "thinking", text: "secret chain of thought" },
				{ type: "toolCall", text: "bash rm -rf" },
				{ type: "text", text: "First paragraph." },
				{ type: "text", text: "Second paragraph." },
			],
		});
		assert.equal(text, "First paragraph.\n\nSecond paragraph.");
		assert.ok(!text.includes("secret chain of thought"));
	});

	it("extracts assistant error message or fallback", () => {
		assert.equal(
			extractAssistantError({ role: "assistant", stopReason: "error", errorMessage: "Rate limit exceeded" }),
			"Rate limit exceeded",
		);
		assert.equal(
			extractAssistantError({ role: "assistant", stopReason: "error" }),
			"Assistant turn ended with an error",
		);
		assert.equal(extractAssistantError({ role: "assistant", stopReason: "stop" }), "");
	});

	it("formats completed message with metadata, redacted response, and safe length cap", () => {
		const longBody = "Hello 123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345 " + "x".repeat(5000);
		const msg = formatSettledMessage(
			{
				status: "completed",
				sessionName: "Refactor auth",
				cwd: "/tmp/demo-project",
				mode: "tui",
				model: "openai-codex/gpt-5.4-mini",
				durationSeconds: 125,
				host: "workstation",
				responseText: longBody,
			},
			DEFAULT_CONFIG,
			new Date("2026-12-29T10:00:00Z"),
		);

		assert.ok(msg.startsWith("✅ Pi finished\n"));
		assert.ok(msg.includes("📝 Session: Refactor auth"));
		assert.ok(msg.includes("Project: demo-project"));
		assert.ok(msg.includes("Status: Completed"));
		assert.ok(msg.includes("Duration: 2m 5s"));
		assert.ok(msg.includes("Mode: Pi TUI"));
		assert.ok(msg.includes("Model: openai-codex/gpt-5.4-mini"));
		assert.ok(msg.includes("Host: workstation"));
		assert.ok(!msg.includes("ABCDEFGHIJKLMNOPQRSTUVWXYZ12345"));
		assert.ok(msg.includes("[REDACTED_TOKEN]"));
		assert.ok(msg.length <= MAX_SAFE_MESSAGE_CHARS);
	});

	it("formats error, canceled, started, and UI prompt messages", () => {
		const errMsg = formatSettledMessage(
			{
				status: "error",
				cwd: "/tmp/demo",
				errorText: "Upstream failed with Bearer secret1234567890",
			},
			DEFAULT_CONFIG,
		);
		assert.ok(errMsg.startsWith("❌ Pi failed\n"));
		assert.ok(errMsg.includes("Error: Upstream failed with Bearer [REDACTED]"));

		const cancelMsg = formatSettledMessage({ status: "canceled", cwd: "/tmp/demo" }, DEFAULT_CONFIG);
		assert.ok(cancelMsg.startsWith("⏹️ Pi canceled\n"));

		const startMsg = formatStartedMessage({ cwd: "/tmp/demo", mode: "print" }, DEFAULT_CONFIG);
		assert.ok(startMsg.startsWith("🚀 Pi · Started\n"));
		assert.ok(startMsg.includes("Mode: Pi Print"));

		const promptMsg = formatUiPromptMessage(
			{ cwd: "/tmp/demo", kind: "confirm", title: "Allow destructive bash command?", durationSeconds: 18 },
			DEFAULT_CONFIG,
		);
		assert.ok(promptMsg.startsWith("⚠️ Pi waiting for input\n"));
		assert.ok(promptMsg.includes("Prompt type: confirm"));
		assert.ok(promptMsg.includes("Prompt: Allow destructive bash command?"));
		assert.ok(promptMsg.includes("Elapsed: 18s"));
	});

	it("formats humanDuration cleanly", () => {
		assert.equal(humanDuration(5), "5s");
		assert.equal(humanDuration(65), "1m 5s");
		assert.equal(humanDuration(3665), "1h 1m 5s");
		assert.equal(humanDuration(90061), "1d 1h 1m");
	});
});
