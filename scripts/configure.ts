#!/usr/bin/env node
/**
 * Interactive secure setup and chat-ID discovery for pi-telegram-notify.
 *
 * Usage:
 *   node scripts/configure.ts
 *   node scripts/configure.ts --discover-chat-id
 */

import readline from "node:readline";
import { loadSettings, saveConfig, saveCredentials } from "../src/config.ts";
import { getUpdates, TelegramError } from "../src/telegram.ts";

function promptLine(question: string): Promise<string> {
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	return new Promise((resolve) => {
		rl.question(question, (answer) => {
			rl.close();
			resolve(answer.trim());
		});
	});
}

function promptSecret(question: string): Promise<string> {
	if (!process.stdin.isTTY) {
		return promptLine(question);
	}
	return new Promise((resolve) => {
		process.stdout.write(question);
		const stdin = process.stdin;
		const wasRaw = stdin.isRaw;
		stdin.setRawMode(true);
		stdin.resume();
		stdin.setEncoding("utf8");

		let value = "";
		const onData = (ch: string) => {
			if (ch === "\u0003") {
				// Ctrl+C
				stdin.setRawMode(Boolean(wasRaw));
				stdin.pause();
				stdin.removeListener("data", onData);
				process.stdout.write("\n");
				process.exit(130);
			} else if (ch === "\r" || ch === "\n") {
				stdin.setRawMode(Boolean(wasRaw));
				stdin.pause();
				stdin.removeListener("data", onData);
				process.stdout.write("\n");
				resolve(value.trim());
			} else if (ch === "\u007f" || ch === "\b") {
				if (value.length > 0) value = value.slice(0, -1);
			} else {
				value += ch;
			}
		};
		stdin.on("data", onData);
	});
}

interface DiscoveredChat {
	id: string;
	type: string;
	label: string;
}

function extractChats(updatesResult: unknown): DiscoveredChat[] {
	if (!Array.isArray(updatesResult)) return [];
	const seen = new Map<string, DiscoveredChat>();
	for (const item of updatesResult) {
		if (!item || typeof item !== "object") continue;
		const rec = item as Record<string, unknown>;
		const containers = [
			rec.message,
			rec.edited_message,
			rec.channel_post,
			rec.edited_channel_post,
			rec.my_chat_member,
		];
		for (const container of containers) {
			if (!container || typeof container !== "object") continue;
			const chat = (container as Record<string, unknown>).chat;
			if (!chat || typeof chat !== "object") continue;
			const c = chat as Record<string, unknown>;
			if (c.id === undefined || c.id === null) continue;
			const id = String(c.id);
			const type = String(c.type ?? "unknown");
			const label = String(c.title || c.username || [c.first_name, c.last_name].filter(Boolean).join(" ") || id);
			seen.set(id, { id, type, label });
		}
	}
	return Array.from(seen.values());
}

async function discoverChatIds(): Promise<void> {
	const settings = loadSettings();
	let token = settings.botToken;
	if (!token) {
		token = await promptSecret("Telegram bot token (hidden): ");
	}
	if (!token) {
		console.error("No bot token provided.");
		process.exit(1);
	}
	try {
		const res = await getUpdates(token, settings.config.telegram_timeout_seconds);
		const chats = extractChats(res.result);
		if (chats.length === 0) {
			console.log("No recent chats found. Send a message to your bot (or post in your channel) and try again.");
			return;
		}
		console.log("Discovered Telegram chats:");
		for (const chat of chats) {
			console.log(`  ID: ${chat.id}  (${chat.type})  ${chat.label}`);
		}
	} catch (err) {
		const msg = err instanceof TelegramError ? err.message : "Failed to query Telegram getUpdates";
		console.error(`Error: ${msg}`);
		process.exit(1);
	}
}

async function interactiveSetup(): Promise<void> {
	const current = loadSettings();
	console.log("pi-telegram-notify interactive setup");
	console.log(`Config directory: ${current.paths.configDir}`);
	console.log("");

	const tokenPrompt = current.botToken
		? "Telegram bot token (hidden, press Enter to keep existing): "
		: "Telegram bot token (hidden): ";
	const enteredToken = await promptSecret(tokenPrompt);
	if (enteredToken) {
		const credPath = saveCredentials(enteredToken);
		console.log(`Saved credentials (mode 0600): ${credPath}`);
	} else if (!current.botToken) {
		console.log("Skipped bot token (none saved).");
	}

	const defaultChat = current.config.telegram_chat_id;
	const chatPrompt = defaultChat
		? `Telegram chat/channel ID [${defaultChat}]: `
		: "Telegram chat/channel ID (e.g. -1001234567890): ";
	const enteredChat = await promptLine(chatPrompt);
	const chatId = enteredChat || defaultChat;

	const defaultMin = String(current.config.notify_after_seconds);
	const minPrompt = `Minimum run duration in seconds before notifying [${defaultMin}]: `;
	const enteredMin = await promptLine(minPrompt);
	const minDuration = enteredMin ? Math.max(0, Math.trunc(Number(enteredMin)) || 0) : current.config.notify_after_seconds;

	const configPath = saveConfig({
		telegram_chat_id: chatId,
		notify_after_seconds: minDuration,
	});
	console.log(`Saved config: ${configPath}`);
	console.log("");
	console.log("Next steps:");
	console.log("  node scripts/status.ts");
	console.log("  node scripts/test_notification.ts --dry-run");
	console.log("  node scripts/test_notification.ts");
}

const args = process.argv.slice(2);
if (args.includes("--discover-chat-id")) {
	await discoverChatIds();
} else {
	await interactiveSetup();
}
