/**
 * Atomic file-locked deduplication state store and bounded JSONL logger.
 */

import fs from "node:fs";
import path from "node:path";
import { ensurePrivateDir, redactSecrets, writeFileAtomic, type ResolvedPaths } from "./config.ts";

const MAX_LOG_BYTES = 512 * 1024;
const MAX_STATE_KEYS = 200;
const KEY_TTL_MS = 24 * 60 * 60 * 1000;
const LOCK_STALE_MS = 10_000;

interface PersistedState {
	claimed: Record<string, number>;
	lastSettledBySession: Record<string, number>;
	lastPromptBySession: Record<string, number>;
}

function emptyState(): PersistedState {
	return {
		claimed: {},
		lastSettledBySession: {},
		lastPromptBySession: {},
	};
}

function sleepSync(ms: number): void {
	const sab = new SharedArrayBuffer(4);
	const view = new Int32Array(sab);
	Atomics.wait(view, 0, 0, ms);
}

function withFileLock<T>(lockFile: string, fn: () => T): T {
	ensurePrivateDir(path.dirname(lockFile));
	const deadline = Date.now() + 1500;
	let fd: number | null = null;

	while (Date.now() < deadline) {
		try {
			fd = fs.openSync(lockFile, "wx", 0o600);
			fs.writeFileSync(fd, `${process.pid}\n`);
			break;
		} catch (err) {
			const code = (err as NodeJS.ErrnoException)?.code;
			if (code !== "EEXIST") {
				break;
			}
			try {
				const stat = fs.statSync(lockFile);
				if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
					fs.unlinkSync(lockFile);
					continue;
				}
			} catch {
				continue;
			}
			sleepSync(20);
		}
	}

	try {
		return fn();
	} finally {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch {
				// Ignore.
			}
			try {
				fs.unlinkSync(lockFile);
			} catch {
				// Ignore.
			}
		}
	}
}

function readState(stateFile: string): PersistedState {
	try {
		if (!fs.existsSync(stateFile)) return emptyState();
		const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8")) as Partial<PersistedState>;
		return {
			claimed: parsed.claimed && typeof parsed.claimed === "object" ? { ...parsed.claimed } : {},
			lastSettledBySession:
				parsed.lastSettledBySession && typeof parsed.lastSettledBySession === "object"
					? { ...parsed.lastSettledBySession }
					: {},
			lastPromptBySession:
				parsed.lastPromptBySession && typeof parsed.lastPromptBySession === "object"
					? { ...parsed.lastPromptBySession }
					: {},
		};
	} catch {
		return emptyState();
	}
}

function pruneRecord(record: Record<string, number>, nowMs: number): Record<string, number> {
	const entries = Object.entries(record)
		.filter(([, ts]) => typeof ts === "number" && nowMs - ts <= KEY_TTL_MS)
		.sort((a, b) => b[1] - a[1])
		.slice(0, MAX_STATE_KEYS);
	return Object.fromEntries(entries);
}

export interface ClaimResult {
	allowed: boolean;
	reason?: "duplicate_key" | "cooldown";
}

export function claimNotification(
	paths: ResolvedPaths,
	options: {
		dedupeKey: string;
		sessionId: string;
		kind: "settled" | "start" | "ui_prompt";
		cooldownSeconds: number;
		nowMs?: number;
	},
): ClaimResult {
	const nowMs = options.nowMs ?? Date.now();
	try {
		return withFileLock(paths.lockFile, () => {
			const state = readState(paths.stateFile);
			state.claimed = pruneRecord(state.claimed, nowMs);
			state.lastSettledBySession = pruneRecord(state.lastSettledBySession, nowMs);
			state.lastPromptBySession = pruneRecord(state.lastPromptBySession, nowMs);

			if (options.dedupeKey && state.claimed[options.dedupeKey] !== undefined) {
				return { allowed: false, reason: "duplicate_key" };
			}

			const cooldownMs = Math.max(0, options.cooldownSeconds) * 1000;
			if (cooldownMs > 0 && options.sessionId) {
				const bucket =
					options.kind === "ui_prompt" ? state.lastPromptBySession : options.kind === "settled" ? state.lastSettledBySession : null;
				if (bucket) {
					const lastTs = bucket[options.sessionId];
					if (typeof lastTs === "number" && nowMs - lastTs < cooldownMs) {
						return { allowed: false, reason: "cooldown" };
					}
				}
			}

			if (options.dedupeKey) {
				state.claimed[options.dedupeKey] = nowMs;
			}
			if (options.sessionId) {
				if (options.kind === "settled") {
					state.lastSettledBySession[options.sessionId] = nowMs;
				} else if (options.kind === "ui_prompt") {
					state.lastPromptBySession[options.sessionId] = nowMs;
				}
			}

			writeFileAtomic(paths.stateFile, `${JSON.stringify(state, null, 2)}\n`, 0o600);
			return { allowed: true };
		});
	} catch {
		// Fail-open if state store is inaccessible.
		return { allowed: true };
	}
}

export function appendLog(
	paths: ResolvedPaths,
	entry: Record<string, unknown>,
	debug = false,
): void {
	const safeEntry: Record<string, unknown> = {
		ts: new Date().toISOString(),
	};
	for (const [k, v] of Object.entries(entry)) {
		if (typeof v === "string") {
			safeEntry[k] = redactSecrets(v, 300);
		} else {
			safeEntry[k] = v;
		}
	}
	const line = `${JSON.stringify(safeEntry)}\n`;

	if (debug) {
		try {
			process.stderr.write(`[pi-telegram-notify] ${line}`);
		} catch {
			// Ignore stderr failures.
		}
	}

	try {
		ensurePrivateDir(path.dirname(paths.logFile));
		if (fs.existsSync(paths.logFile)) {
			const stat = fs.statSync(paths.logFile);
			if (stat.size + Buffer.byteLength(line, "utf8") > MAX_LOG_BYTES) {
				const raw = fs.readFileSync(paths.logFile, "utf8");
				const lines = raw.split("\n").filter(Boolean);
				const kept = lines.slice(Math.floor(lines.length / 2)).join("\n");
				writeFileAtomic(paths.logFile, kept ? `${kept}\n` : "", 0o600);
			}
		}
		fs.appendFileSync(paths.logFile, line, { encoding: "utf8", mode: 0o600 });
	} catch {
		// Never throw from logging.
	}
}
