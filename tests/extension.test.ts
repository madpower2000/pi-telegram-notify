import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import piTelegramNotifyExtension from "../extensions/index.ts";

type Handler = (event: any, ctx: any) => Promise<any> | any;

function createMockPi() {
	const handlers = new Map<string, Handler[]>();
	const commands = new Map<string, { description?: string; handler: (args: string, ctx: any) => Promise<void> }>();

	const api = {
		on(event: string, handler: Handler) {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		},
		registerCommand(name: string, options: { description?: string; handler: (args: string, ctx: any) => Promise<void> }) {
			commands.set(name, options);
		},
	} as unknown as ExtensionAPI;

	return {
		api,
		async emit(event: string, payload: any, ctx: any) {
			for (const h of handlers.get(event) ?? []) {
				await h(payload, ctx);
			}
		},
		commands,
	};
}

function createMockCtx(overrides: Record<string, any> = {}) {
	const notifications: Array<{ message: string; type?: string }> = [];
	const ctx = {
		cwd: "/tmp/pi-demo",
		mode: "tui",
		hasUI: true,
		model: { provider: "openai-codex", id: "gpt-5.4-mini", name: "gpt-5.4-mini" },
		ui: {
			notify(message: string, type?: string) {
				notifications.push({ message, type });
			},
		},
		sessionManager: {
			getSessionId: () => "sess-123",
			getSessionName: () => "Nightly refactor",
			getLeafId: () => "leaf-1",
			getBranch: () => [],
		},
		...overrides,
	} as unknown as ExtensionContext;
	return { ctx, notifications };
}

describe("Pi extension integration", () => {
	it("dispatches settled notification with final assistant text and supports /telegram-notify", async () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-tg-ext-"));
		const prevEnv = { ...process.env };
		const prevFetch = globalThis.fetch;
		const sentPayloads: Array<{ url: string; body: any }> = [];

		process.env.PI_TELEGRAM_DATA_DIR = tmpDir;
		process.env.PI_TELEGRAM_BOT_TOKEN = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345";
		process.env.PI_TELEGRAM_CHAT_ID = "-100555666";
		process.env.PI_TELEGRAM_DEDUPE_SECONDS = "0";

		globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
			sentPayloads.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) });
			return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { status: 200 });
		}) as typeof fetch;

		try {
			const mockPi = createMockPi();
			piTelegramNotifyExtension(mockPi.api);

			const { ctx, notifications } = createMockCtx();

			await mockPi.emit("session_start", { type: "session_start", reason: "startup" }, ctx);
			await mockPi.emit("before_agent_start", { type: "before_agent_start", messageType: "user", prompt: "secret user prompt" }, ctx);
			await mockPi.emit(
				"turn_end",
				{
					type: "turn_end",
					turnIndex: 0,
					outcome: "completed",
					message: {
						role: "assistant",
						stopReason: "stop",
						content: [
							{ type: "thinking", text: "hidden reasoning" },
							{ type: "text", text: "All unit tests pass." },
						],
					},
					toolResults: [],
				},
				ctx,
			);
			await mockPi.emit("agent_settled", { type: "agent_settled", aborted: false }, ctx);

			assert.equal(sentPayloads.length, 1);
			const text = sentPayloads[0].body.text as string;
			assert.ok(text.startsWith("✅ Pi finished\n"));
			assert.ok(text.includes("📝 Session: Nightly refactor"));
			assert.ok(text.includes("All unit tests pass."));
			assert.ok(!text.includes("hidden reasoning"));
			assert.ok(!text.includes("secret user prompt"));

			// Test /telegram-notify off suppresses subsequent settled event
			const cmd = mockPi.commands.get("telegram-notify");
			assert.ok(cmd);
			await cmd.handler("off", ctx);
			assert.ok(notifications.some((n) => n.message.includes("muted")));

			await mockPi.emit("before_agent_start", { type: "before_agent_start", messageType: "user", prompt: "next" }, ctx);
			await mockPi.emit("agent_settled", { type: "agent_settled", aborted: false }, {
				...ctx,
				sessionManager: { ...ctx.sessionManager, getLeafId: () => "leaf-2" },
			});
			assert.equal(sentPayloads.length, 1);

			// Test ui_prompt_start after re-enabling
			await cmd.handler("on", ctx);
			await mockPi.emit(
				"ui_prompt_start",
				{ type: "ui_prompt_start", reason: "ui_prompt", kind: "confirm", title: "Approve edit?" },
				ctx,
			);
			assert.equal(sentPayloads.length, 2);
			assert.ok((sentPayloads[1].body.text as string).startsWith("⚠️ Pi waiting for input\n"));
		} finally {
			globalThis.fetch = prevFetch;
			for (const key of Object.keys(process.env)) {
				if (!(key in prevEnv)) delete process.env[key];
			}
			Object.assign(process.env, prevEnv);
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});
});
