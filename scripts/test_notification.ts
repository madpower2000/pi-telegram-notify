#!/usr/bin/env node
/**
 * Preview (--dry-run) or send a single live test Telegram notification.
 *
 * Usage:
 *   node scripts/test_notification.ts --dry-run
 *   node scripts/test_notification.ts
 */

import { loadSettings } from "../src/config.ts";
import { formatSettledMessage } from "../src/formatting.ts";
import { sendMessage, TelegramError } from "../src/telegram.ts";

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const settings = loadSettings();

const sampleText = formatSettledMessage(
	{
		status: "completed",
		sessionName: "Verification run",
		cwd: process.cwd(),
		mode: "tui",
		model: "openai-codex/gpt-5.4-mini",
		durationSeconds: 42,
		responseText: "Pi completed the verification task cleanly. All checks passed.",
	},
	settings.config,
);

if (dryRun) {
	console.log("=== Dry-run Telegram message preview ===");
	console.log(sampleText);
	process.exit(0);
}

if (!settings.botToken) {
	console.error("Error: Telegram bot token is not configured. Run: node scripts/configure.ts");
	process.exit(1);
}
if (!settings.config.telegram_chat_id) {
	console.error("Error: Telegram chat ID is not configured. Run: node scripts/configure.ts");
	process.exit(1);
}

try {
	await sendMessage(
		settings.botToken,
		settings.config.telegram_chat_id,
		sampleText,
		settings.config.telegram_timeout_seconds,
	);
	console.log("Test Telegram notification sent successfully.");
} catch (err) {
	const msg = err instanceof TelegramError ? err.message : "Failed to send test notification";
	console.error(`Error: ${msg}`);
	process.exit(1);
}
