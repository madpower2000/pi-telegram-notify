import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { loadSettings, parseDotEnv, redactSecrets, saveConfig, saveCredentials } from "../src/config.ts";

function makeTmpDir(): string {
	return fs.mkdtempSync(path.join(os.tmpdir(), "pi-tg-cfg-"));
}

describe("config & redaction", () => {
	it("redacts Telegram bot tokens, URLs, Bearer tokens, and API keys", () => {
		const fakeToken = "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZ12345";
		const input = `POST https://api.telegram.org/bot${fakeToken}/sendMessage Bearer supersecrettoken12345 sk-abcdef1234567890abcdef`;
		const out = redactSecrets(input);
		assert.ok(!out.includes(fakeToken));
		assert.ok(!out.includes("supersecrettoken12345"));
		assert.ok(!out.includes("sk-abcdef1234567890abcdef"));
		assert.ok(out.includes("https://api.telegram.org/bot[REDACTED]"));
	});

	it("parses .env files with comments, quotes, and export prefixes", () => {
		const parsed = parseDotEnv(`
# comment
export PI_TELEGRAM_CHAT_ID="-100999"
PI_TELEGRAM_ENABLED='false'
PI_TELEGRAM_TIMEOUT=9
`);
		assert.equal(parsed.PI_TELEGRAM_CHAT_ID, "-100999");
		assert.equal(parsed.PI_TELEGRAM_ENABLED, "false");
		assert.equal(parsed.PI_TELEGRAM_TIMEOUT, "9");
	});

	it("respects precedence: env > .env > config.json/credentials.json > defaults", () => {
		const dir = makeTmpDir();
		try {
			const baseEnv: NodeJS.ProcessEnv = { PI_TELEGRAM_DATA_DIR: dir };
			saveCredentials("11111111:AAAAAAAAAAAAAAAAAAAAAAAAA", baseEnv);
			saveConfig({ telegram_chat_id: "-1001", telegram_timeout_seconds: 7, notify_on_cancel: true }, baseEnv);

			const credStat = fs.statSync(path.join(dir, "credentials.json"));
			assert.equal(credStat.mode & 0o777, 0o600);

			// From config + credentials
			const s1 = loadSettings(baseEnv);
			assert.equal(s1.botToken, "11111111:AAAAAAAAAAAAAAAAAAAAAAAAA");
			assert.equal(s1.tokenSource, "credentials");
			assert.equal(s1.config.telegram_chat_id, "-1001");
			assert.equal(s1.chatIdSource, "config");
			assert.equal(s1.config.telegram_timeout_seconds, 7);
			assert.equal(s1.config.notify_on_cancel, true);

			// .env overrides config.json
			fs.writeFileSync(
				path.join(dir, ".env"),
				"PI_TELEGRAM_CHAT_ID=-1002\nPI_TELEGRAM_BOT_TOKEN=22222222:BBBBBBBBBBBBBBBBBBBBBBBBB\n",
				"utf8",
			);
			const s2 = loadSettings(baseEnv);
			assert.equal(s2.botToken, "22222222:BBBBBBBBBBBBBBBBBBBBBBBBB");
			assert.equal(s2.tokenSource, "dotenv");
			assert.equal(s2.config.telegram_chat_id, "-1002");
			assert.equal(s2.chatIdSource, "dotenv");

			// Process env overrides .env
			const s3 = loadSettings({
				...baseEnv,
				PI_TELEGRAM_CHAT_ID: "-1003",
				PI_TELEGRAM_BOT_TOKEN: "33333333:CCCCCCCCCCCCCCCCCCCCCCCCC",
				PI_TELEGRAM_TIMEOUT: "99", // clamped to 15
			});
			assert.equal(s3.botToken, "33333333:CCCCCCCCCCCCCCCCCCCCCCCCC");
			assert.equal(s3.tokenSource, "env");
			assert.equal(s3.config.telegram_chat_id, "-1003");
			assert.equal(s3.chatIdSource, "env");
			assert.equal(s3.config.telegram_timeout_seconds, 15);
		} finally {
			fs.rmSync(dir, { recursive: true, force: true });
		}
	});
});
