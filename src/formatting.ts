/**
 * Secret-safe, concise Telegram message formatting for Pi lifecycle events.
 *
 * Intentionally excludes user prompts, thinking/reasoning blocks, tool inputs,
 * and raw transcripts.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { redactSecrets, type NotifyConfig } from "./config.ts";

export const MAX_SAFE_MESSAGE_CHARS = 3900;

export type RunStatus = "completed" | "error" | "canceled";

export interface ContentBlockLike {
	type?: string;
	text?: unknown;
}

export interface AssistantMessageLike {
	role?: string;
	content?: unknown;
	provider?: string;
	model?: string;
	stopReason?: string;
	errorMessage?: string;
	timestamp?: number;
}

export interface SettledPayload {
	status: RunStatus;
	sessionId?: string;
	sessionName?: string;
	cwd?: string;
	mode?: string;
	model?: string;
	durationSeconds?: number;
	turnCount?: number;
	responseText?: string;
	errorText?: string;
	host?: string;
}

export interface StartedPayload {
	sessionId?: string;
	sessionName?: string;
	cwd?: string;
	mode?: string;
	model?: string;
	host?: string;
}

export interface UiPromptPayload {
	sessionId?: string;
	sessionName?: string;
	cwd?: string;
	mode?: string;
	model?: string;
	kind?: string;
	title?: string;
	durationSeconds?: number;
	host?: string;
}

export function normalizeWhitespace(value: unknown): string {
	return String(value ?? "").replace(/\s+/g, " ").trim();
}

export function truncateText(value: unknown, maximum: number): string {
	const text = redactSecrets(normalizeWhitespace(value));
	if (maximum <= 0 || !text) return "";
	if (text.length <= maximum) return text;
	if (maximum <= 3) return text.slice(0, maximum);
	return `${text.slice(0, maximum - 1).trimEnd()}…`;
}

export function truncateMultiline(value: unknown, maximum: number): string {
	let text = redactSecrets(String(value ?? "")).trim();
	text = text.replace(/\r\n?/g, "\n").replace(/\n{3,}/g, "\n\n");
	if (maximum <= 0 || !text) return "";
	if (text.length <= maximum) return text;
	if (maximum <= 3) return text.slice(0, maximum);
	return `${text.slice(0, maximum - 1).trimEnd()}…`;
}

export function displayPath(dirPath: unknown): string {
	const text = String(dirPath ?? "").trim();
	if (!text) return "unknown";
	const home = os.homedir();
	if (text === home) return "~";
	if (text.startsWith(home + path.sep)) {
		return `~${text.slice(home.length)}`;
	}
	return text;
}

export function currentHost(): string {
	try {
		return os.hostname() || "unknown-host";
	} catch {
		return "unknown-host";
	}
}

export function formatModeLabel(mode: unknown): string {
	const norm = normalizeWhitespace(mode).toLowerCase();
	switch (norm) {
		case "tui":
			return "Pi TUI";
		case "print":
			return "Pi Print";
		case "rpc":
			return "Pi RPC";
		case "json":
			return "Pi JSON";
		default:
			return norm ? `Pi (${norm})` : "";
	}
}

export function humanDuration(seconds: unknown): string {
	const raw = Number(seconds);
	if (!Number.isFinite(raw) || raw < 0) return "";
	const total = Math.floor(raw);
	const days = Math.floor(total / 86400);
	const hours = Math.floor((total % 86400) / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	if (days > 0) return `${days}d ${hours}h ${minutes}m`;
	if (hours > 0) return `${hours}h ${minutes}m ${secs}s`;
	if (minutes > 0) return `${minutes}m ${secs}s`;
	return `${secs}s`;
}

export function formatTimestamp(now: Date = new Date()): string {
	const pad = (n: number) => String(n).padStart(2, "0");
	const yyyy = now.getFullYear();
	const mm = pad(now.getMonth() + 1);
	const dd = pad(now.getDate());
	const hh = pad(now.getHours());
	const min = pad(now.getMinutes());
	const ss = pad(now.getSeconds());
	const offsetMin = -now.getTimezoneOffset();
	const sign = offsetMin >= 0 ? "+" : "-";
	const absMin = Math.abs(offsetMin);
	const tzH = pad(Math.floor(absMin / 60));
	const tzM = pad(absMin % 60);
	return `${yyyy}-${mm}-${dd} ${hh}:${min}:${ss} UTC${sign}${tzH}:${tzM}`;
}

export function projectInfo(workspacePath: string): { project: string; branch: string } {
	const cleanPath = workspacePath.trim();
	const fallback = cleanPath ? path.basename(cleanPath) || "root" : "unknown";
	const info = { project: fallback, branch: "" };
	if (!cleanPath || !fs.existsSync(cleanPath)) {
		return info;
	}
	try {
		const gitRoot = execFileSync("git", ["-C", cleanPath, "rev-parse", "--show-toplevel"], {
			encoding: "utf8",
			timeout: 1000,
			stdio: ["ignore", "pipe", "ignore"],
		}).trim();
		if (gitRoot) {
			info.project = path.basename(gitRoot) || fallback;
			const branch = execFileSync("git", ["-C", gitRoot, "branch", "--show-current"], {
				encoding: "utf8",
				timeout: 1000,
				stdio: ["ignore", "pipe", "ignore"],
			}).trim();
			if (branch) {
				info.branch = branch;
			}
		}
	} catch {
		// Not a git repo or git unavailable; use directory basename.
	}
	return info;
}

/**
 * Extract only final text blocks from an AssistantMessage.
 * Explicitly ignores thinking/reasoning blocks and tool calls.
 */
export function extractAssistantText(message: AssistantMessageLike | null | undefined): string {
	if (!message || message.role !== "assistant" || !Array.isArray(message.content)) {
		return "";
	}
	const parts: string[] = [];
	for (const block of message.content as ContentBlockLike[]) {
		if (block && block.type === "text" && typeof block.text === "string") {
			const trimmed = block.text.trim();
			if (trimmed) parts.push(trimmed);
		}
	}
	return parts.join("\n\n");
}

export function extractAssistantError(message: AssistantMessageLike | null | undefined): string {
	if (!message || message.role !== "assistant") return "";
	if (typeof message.errorMessage === "string" && message.errorMessage.trim()) {
		return normalizeWhitespace(message.errorMessage);
	}
	if (message.stopReason === "error") {
		return "Assistant turn ended with an error";
	}
	return "";
}

export function formatSettledMessage(
	payload: SettledPayload,
	config: NotifyConfig,
	now: Date = new Date(),
): string {
	const headerMap: Record<RunStatus, [string, string]> = {
		completed: ["✅ Pi finished", "Completed"],
		error: ["❌ Pi failed", "Error"],
		canceled: ["⏹️ Pi canceled", "Canceled by user"],
	};
	const [header, statusLabel] = headerMap[payload.status] ?? ["✅ Pi finished", "Completed"];

	const workspace = String(payload.cwd ?? "").trim();
	const proj = projectInfo(workspace);
	const projectLine = proj.branch ? `${proj.project} (${proj.branch})` : proj.project;

	const lines: string[] = [header];
	if (config.include_session_title && payload.sessionName) {
		const title = truncateText(payload.sessionName, 100);
		if (title) lines.push(`📝 Session: ${title}`);
	}
	lines.push(`Project: ${redactSecrets(projectLine, 120)}`);
	lines.push(`Status: ${statusLabel}`);

	if (payload.durationSeconds !== undefined) {
		const dur = humanDuration(payload.durationSeconds);
		if (dur) lines.push(`Duration: ${dur}`);
	}

	const modeLabel = formatModeLabel(payload.mode);
	if (config.include_mode && modeLabel) {
		lines.push(`Mode: ${modeLabel}`);
	}

	const modelName = normalizeWhitespace(payload.model);
	if (config.include_model && modelName) {
		lines.push(`Model: ${redactSecrets(modelName, 80)}`);
	}

	if (config.include_cwd && workspace) {
		lines.push(`Directory: ${redactSecrets(displayPath(workspace), 160)}`);
	}

	if (config.include_host) {
		lines.push(`Host: ${redactSecrets(payload.host || currentHost(), 80)}`);
	}

	const errText = normalizeWhitespace(payload.errorText);
	if (config.include_error_summary && errText && config.error_max_chars > 0) {
		lines.push(`Error: ${truncateText(errText, config.error_max_chars)}`);
	}

	lines.push(`Time: ${formatTimestamp(now)}`);

	const prefix = lines.join("\n");
	if (config.include_response && payload.responseText && config.response_max_chars > 0) {
		const available = Math.min(config.response_max_chars, MAX_SAFE_MESSAGE_CHARS - prefix.length - 2);
		if (available > 0) {
			const body = truncateMultiline(payload.responseText, available);
			if (body) {
				return `${prefix}\n\n${body}`.slice(0, MAX_SAFE_MESSAGE_CHARS);
			}
		}
	}
	return prefix.slice(0, MAX_SAFE_MESSAGE_CHARS);
}

export function formatStartedMessage(
	payload: StartedPayload,
	config: NotifyConfig,
	now: Date = new Date(),
): string {
	const workspace = String(payload.cwd ?? "").trim();
	const proj = projectInfo(workspace);
	const projectLine = proj.branch ? `${proj.project} (${proj.branch})` : proj.project;

	const lines: string[] = ["🚀 Pi · Started"];
	if (config.include_session_title && payload.sessionName) {
		const title = truncateText(payload.sessionName, 100);
		if (title) lines.push(`📝 Session: ${title}`);
	}
	lines.push(`Project: ${redactSecrets(projectLine, 120)}`);

	const modeLabel = formatModeLabel(payload.mode);
	if (config.include_mode && modeLabel) {
		lines.push(`Mode: ${modeLabel}`);
	}

	const modelName = normalizeWhitespace(payload.model);
	if (config.include_model && modelName) {
		lines.push(`Model: ${redactSecrets(modelName, 80)}`);
	}

	if (config.include_cwd && workspace) {
		lines.push(`Directory: ${redactSecrets(displayPath(workspace), 160)}`);
	}

	if (config.include_host) {
		lines.push(`Host: ${redactSecrets(payload.host || currentHost(), 80)}`);
	}

	lines.push(`Time: ${formatTimestamp(now)}`);
	return lines.join("\n").slice(0, MAX_SAFE_MESSAGE_CHARS);
}

export function formatUiPromptMessage(
	payload: UiPromptPayload,
	config: NotifyConfig,
	now: Date = new Date(),
): string {
	const workspace = String(payload.cwd ?? "").trim();
	const proj = projectInfo(workspace);
	const projectLine = proj.branch ? `${proj.project} (${proj.branch})` : proj.project;

	const lines: string[] = ["⚠️ Pi waiting for input"];
	if (config.include_session_title && payload.sessionName) {
		const title = truncateText(payload.sessionName, 100);
		if (title) lines.push(`📝 Session: ${title}`);
	}
	lines.push(`Project: ${redactSecrets(projectLine, 120)}`);

	const promptKind = normalizeWhitespace(payload.kind);
	if (promptKind) {
		lines.push(`Prompt type: ${truncateText(promptKind, 40)}`);
	}

	const promptTitle = normalizeWhitespace(payload.title);
	if (promptTitle) {
		lines.push(`Prompt: ${truncateText(promptTitle, 200)}`);
	}

	if (payload.durationSeconds !== undefined) {
		const dur = humanDuration(payload.durationSeconds);
		if (dur) lines.push(`Elapsed: ${dur}`);
	}

	if (config.include_host) {
		lines.push(`Host: ${redactSecrets(payload.host || currentHost(), 80)}`);
	}

	lines.push(`Time: ${formatTimestamp(now)}`);
	return lines.join("\n").slice(0, MAX_SAFE_MESSAGE_CHARS);
}
