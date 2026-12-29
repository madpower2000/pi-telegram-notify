import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { resolvePaths } from "../src/config.ts";
import { appendLog, claimNotification } from "../src/state.ts";

describe("state & logging", () => {
	it("suppresses duplicate keys and enforces per-session cooldown", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-tg-state-"));
		try {
			const paths = resolvePaths({ PI_TELEGRAM_DATA_DIR: dir });

			const c1 = claimNotification(paths, {
				dedupeKey: "settled:s1:leaf1:completed",
				sessionId: "s1",
				kind: "settled",
				cooldownSeconds: 15,
				nowMs: 1000,
			});
			assert.equal(c1.allowed, true);

			// Exact same key blocked
			const c2 = claimNotification(paths, {
				dedupeKey: "settled:s1:leaf1:completed",
				sessionId: "s1",
				kind: "settled",
				cooldownSeconds: 15,
				nowMs: 2000,
			});
			assert.equal(c2.allowed, false);
			assert.equal(c2.reason, "duplicate_key");

			// Different key within cooldown window blocked
			const c3 = claimNotification(paths, {
				dedupeKey: "settled:s1:leaf2:completed",
				sessionId: "s1",
				kind: "settled",
				cooldownSeconds: 15,
				nowMs: 5000,
			});
			assert.equal(c3.allowed, false);
			assert.equal(c3.reason, "cooldown");

			// After cooldown window allowed
			const c4 = claimNotification(paths, {
				dedupeKey: "settled:s1:leaf2:completed",
				sessionId: "s1",
				kind: "settled",
				cooldownSeconds: 15,
				nowMs: 20_000,
			});
			assert.equal(c4.allowed, true);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});

	it("writes redacted JSONL logs", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-tg-log-"));
		try {
			const paths = resolvePaths({ PI_TELEGRAM_DATA_DIR: dir });
			appendLog(paths, {
				event: "settled",
				error: "https://api.telegram.org/bot123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345/sendMessage",
			});
			const content = fs.readFileSync(paths.logFile, "utf8");
			assert.ok(!content.includes("ABCDEFGHIJKLMNOPQRSTUVWXYZ12345"));
			assert.ok(content.includes("https://api.telegram.org/bot[REDACTED]"));
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
