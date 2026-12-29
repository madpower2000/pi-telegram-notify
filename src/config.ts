/**
 * Configuration, credential storage, and secret redaction for pi-telegram-notify.
 *
 * Precedence:
 *   1. Process environment variables (PI_TELEGRAM_*, TELEGRAM_BOT_TOKEN fallback)
 *   2. Local .env file (~/.config/pi-telegram-notify/.env or $PI_TELEGRAM_ENV_FILE)
 *   3. Local JSON config (config.json) + mode-0600 credentials (credentials.json)
 *   4. Built-in defaults
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const APP_NAME = "pi-telegram-notify";

export interface NotifyConfig {
	enabled: boolean;
	telegram_chat_id: string;
	telegram_timeout_seconds: number;
	dedupe_window_seconds: number;
	notify_after_seconds: number;
	notify_on_start: boolean;
	notify_on_cancel: boolean;
	notify_on_ui_prompt: boolean;
	ui_prompt_min_elapsed_seconds: number;
	ui_prompt_debounce_seconds: number;
	notify_in_print_mode: boolean;
	include_model: boolean;
	include_cwd: boolean;
	include_host: boolean;
	include_mode: boolean;
	include_session_title: boolean;
	include_response: boolean;
	response_max_chars: number;
	include_error_summary: boolean;
	error_max_chars: number;
}

export interface ResolvedPaths {
	configDir: string;
	dataDir: string;
	configFile: string;
	credentialsFile: string;
	envFile: string;
	stateFile: string;
	lockFile: string;
	logFile: string;
}

export interface LoadedSettings {
	config: NotifyConfig;
	botToken: string;
	tokenSource: "env" | "dotenv" | "credentials" | "none";
	chatIdSource: "env" | "dotenv" | "config" | "none";
	paths: ResolvedPaths;
	debug: boolean;
}

export const DEFAULT_CONFIG: NotifyConfig = {
	enabled: true,
	telegram_chat_id: "",
	telegram_timeout_seconds: 5,
	dedupe_window_seconds: 15,
	notify_after_seconds: 0,
	notify_on_start: false,
	notify_on_cancel: false,
	notify_on_ui_prompt: true,
	ui_prompt_min_elapsed_seconds: 0,
	ui_prompt_debounce_seconds: 60,
	notify_in_print_mode: true,
	include_model: true,
	include_cwd: true,
	include_host: true,
	include_mode: true,
	include_session_title: true,
	include_response: true,
	response_max_chars: 2500,
	include_error_summary: true,
	error_max_chars: 300,
};

const SECRET_PATTERNS: Array<[RegExp, string]> = [
	[/https?:\/\/api\.telegram\.org\/bot[^\s/]+/gi, "https://api.telegram.org/bot[REDACTED]"],
	[/\bbot\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, "bot[REDACTED]"],
	[/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]"],
	[/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, "$1[REDACTED]"],
	[/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[baprs]-[A-Za-z0-9-]{12,}|AIza[0-9A-Za-z_-]{20,})\b/g, "[REDACTED_SECRET]"],
];

export function redactSecrets(value: unknown, limit?: number): string {
	let text = String(value ?? "");
	for (const [pattern, replacement] of SECRET_PATTERNS) {
		text = text.replace(pattern, replacement);
	}
	if (typeof limit === "number" && limit > 0 && text.length > limit) {
		if (limit <= 3) return text.slice(0, limit);
		return `${text.slice(0, limit - 1).trimEnd()}…`;
	}
	return text;
}

export function resolvePaths(env: NodeJS.ProcessEnv = process.env): ResolvedPaths {
	const home = os.homedir();
	const overrideDataDir = env.PI_TELEGRAM_DATA_DIR?.trim();

	const configDir = overrideDataDir
		? overrideDataDir
		: path.join(env.XDG_CONFIG_HOME?.trim() || path.join(home, ".config"), APP_NAME);

	const dataDir = overrideDataDir
		? overrideDataDir
		: path.join(env.XDG_DATA_HOME?.trim() || path.join(home, ".local", "share"), APP_NAME);

	const configFile = env.PI_TELEGRAM_CONFIG_FILE?.trim() || path.join(configDir, "config.json");
	const credentialsFile = path.join(path.dirname(configFile), "credentials.json");
	const envFile = env.PI_TELEGRAM_ENV_FILE?.trim() || path.join(configDir, ".env");
	const stateFile = path.join(dataDir, "state.json");
	const lockFile = path.join(dataDir, "state.lock");
	const logFile = path.join(dataDir, "logs", "notify.log");

	return {
		configDir,
		dataDir,
		configFile,
		credentialsFile,
		envFile,
		stateFile,
		lockFile,
		logFile,
	};
}

export function parseDotEnv(content: string): Record<string, string> {
	const result: Record<string, string> = {};
	for (const rawLine of content.split(/\r?\n/)) {
		const trimmed = rawLine.trim();
		if (!trimmed || trimmed.startsWith("#")) continue;
		const line = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed;
		const eqIdx = line.indexOf("=");
		if (eqIdx <= 0) continue;
		const key = line.slice(0, eqIdx).trim();
		let val = line.slice(eqIdx + 1).trim();
		if (
			(val.startsWith('"') && val.endsWith('"') && val.length >= 2) ||
			(val.startsWith("'") && val.endsWith("'") && val.length >= 2)
		) {
			val = val.slice(1, -1);
		}
		if (key) {
			result[key] = val;
		}
	}
	return result;
}

function readJsonObject(filePath: string): Record<string, unknown> {
	try {
		if (!fs.existsSync(filePath)) return {};
		const raw = fs.readFileSync(filePath, "utf8");
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
			return parsed as Record<string, unknown>;
		}
	} catch {
		// Fail-soft on malformed config files.
	}
	return {};
}

function readDotEnvFile(filePath: string): Record<string, string> {
	try {
		if (!fs.existsSync(filePath)) return {};
		return parseDotEnv(fs.readFileSync(filePath, "utf8"));
	} catch {
		return {};
	}
}

function parseBool(value: unknown, fallback: boolean): boolean {
	if (typeof value === "boolean") return value;
	if (typeof value === "number") return value !== 0;
	if (typeof value === "string") {
		const norm = value.trim().toLowerCase();
		if (["1", "true", "yes", "on"].includes(norm)) return true;
		if (["0", "false", "no", "off"].includes(norm)) return false;
	}
	return fallback;
}

function parseClampedInt(value: unknown, fallback: number, min: number, max: number): number {
	const num = typeof value === "number" ? value : Number(String(value ?? "").trim());
	if (!Number.isFinite(num)) return fallback;
	return Math.max(min, Math.min(max, Math.trunc(num)));
}

function firstDefined(
	env: NodeJS.ProcessEnv,
	dotenv: Record<string, string>,
	envKey: string,
): { value: string; source: "env" | "dotenv" } | undefined {
	const fromEnv = env[envKey];
	if (fromEnv !== undefined && fromEnv.trim() !== "") {
		return { value: fromEnv.trim(), source: "env" };
	}
	const fromDotEnv = dotenv[envKey];
	if (fromDotEnv !== undefined && fromDotEnv.trim() !== "") {
		return { value: fromDotEnv.trim(), source: "dotenv" };
	}
	return undefined;
}

export function loadSettings(env: NodeJS.ProcessEnv = process.env): LoadedSettings {
	const paths = resolvePaths(env);
	const dotenv = readDotEnvFile(paths.envFile);
	const fileCfg = readJsonObject(paths.configFile);
	const creds = readJsonObject(paths.credentialsFile);

	const pickBool = (envKey: string, cfgKey: keyof NotifyConfig): boolean => {
		const override = firstDefined(env, dotenv, envKey);
		if (override) return parseBool(override.value, DEFAULT_CONFIG[cfgKey] as boolean);
		if (cfgKey in fileCfg) return parseBool(fileCfg[cfgKey], DEFAULT_CONFIG[cfgKey] as boolean);
		return DEFAULT_CONFIG[cfgKey] as boolean;
	};

	const pickInt = (envKey: string, cfgKey: keyof NotifyConfig, min: number, max: number): number => {
		const override = firstDefined(env, dotenv, envKey);
		if (override) return parseClampedInt(override.value, DEFAULT_CONFIG[cfgKey] as number, min, max);
		if (cfgKey in fileCfg) return parseClampedInt(fileCfg[cfgKey], DEFAULT_CONFIG[cfgKey] as number, min, max);
		return DEFAULT_CONFIG[cfgKey] as number;
	};

	let botToken = "";
	let tokenSource: LoadedSettings["tokenSource"] = "none";
	const tokenOverride =
		firstDefined(env, dotenv, "PI_TELEGRAM_BOT_TOKEN") ?? firstDefined(env, dotenv, "TELEGRAM_BOT_TOKEN");
	if (tokenOverride) {
		botToken = tokenOverride.value;
		tokenSource = tokenOverride.source;
	} else if (typeof creds.bot_token === "string" && creds.bot_token.trim()) {
		botToken = creds.bot_token.trim();
		tokenSource = "credentials";
	}

	let chatId = "";
	let chatIdSource: LoadedSettings["chatIdSource"] = "none";
	const chatOverride = firstDefined(env, dotenv, "PI_TELEGRAM_CHAT_ID");
	if (chatOverride) {
		chatId = chatOverride.value;
		chatIdSource = chatOverride.source;
	} else if (fileCfg.telegram_chat_id !== undefined && String(fileCfg.telegram_chat_id).trim()) {
		chatId = String(fileCfg.telegram_chat_id).trim();
		chatIdSource = "config";
	}

	const config: NotifyConfig = {
		enabled: pickBool("PI_TELEGRAM_ENABLED", "enabled"),
		telegram_chat_id: chatId,
		telegram_timeout_seconds: pickInt("PI_TELEGRAM_TIMEOUT", "telegram_timeout_seconds", 1, 15),
		dedupe_window_seconds: pickInt("PI_TELEGRAM_DEDUPE_SECONDS", "dedupe_window_seconds", 0, 3600),
		notify_after_seconds: pickInt("PI_TELEGRAM_NOTIFY_AFTER", "notify_after_seconds", 0, 86400),
		notify_on_start: pickBool("PI_TELEGRAM_NOTIFY_ON_START", "notify_on_start"),
		notify_on_cancel: pickBool("PI_TELEGRAM_NOTIFY_ON_CANCEL", "notify_on_cancel"),
		notify_on_ui_prompt: pickBool("PI_TELEGRAM_NOTIFY_ON_UI_PROMPT", "notify_on_ui_prompt"),
		ui_prompt_min_elapsed_seconds: pickInt("PI_TELEGRAM_PROMPT_MIN_ELAPSED", "ui_prompt_min_elapsed_seconds", 0, 3600),
		ui_prompt_debounce_seconds: pickInt("PI_TELEGRAM_PROMPT_DEBOUNCE", "ui_prompt_debounce_seconds", 0, 3600),
		notify_in_print_mode: pickBool("PI_TELEGRAM_NOTIFY_IN_PRINT_MODE", "notify_in_print_mode"),
		include_model: pickBool("PI_TELEGRAM_INCLUDE_MODEL", "include_model"),
		include_cwd: pickBool("PI_TELEGRAM_INCLUDE_CWD", "include_cwd"),
		include_host: pickBool("PI_TELEGRAM_INCLUDE_HOST", "include_host"),
		include_mode: pickBool("PI_TELEGRAM_INCLUDE_MODE", "include_mode"),
		include_session_title: pickBool("PI_TELEGRAM_INCLUDE_SESSION", "include_session_title"),
		include_response: pickBool("PI_TELEGRAM_INCLUDE_RESPONSE", "include_response"),
		response_max_chars: pickInt("PI_TELEGRAM_RESPONSE_MAX_CHARS", "response_max_chars", 0, 3500),
		include_error_summary: pickBool("PI_TELEGRAM_INCLUDE_ERROR", "include_error_summary"),
		error_max_chars: pickInt("PI_TELEGRAM_ERROR_MAX_CHARS", "error_max_chars", 0, 1000),
	};

	const debugOverride = firstDefined(env, dotenv, "PI_TELEGRAM_DEBUG");
	const debug = debugOverride ? parseBool(debugOverride.value, false) : false;

	return {
		config,
		botToken,
		tokenSource,
		chatIdSource,
		paths,
		debug,
	};
}

export function ensurePrivateDir(dirPath: string): void {
	fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
	try {
		fs.chmodSync(dirPath, 0o700);
	} catch {
		// Ignore on filesystems that do not support POSIX chmod.
	}
}

export function writeFileAtomic(filePath: string, content: string, mode = 0o600): void {
	const dir = path.dirname(filePath);
	ensurePrivateDir(dir);
	const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
	fs.writeFileSync(tmpPath, content, { encoding: "utf8", mode });
	try {
		fs.chmodSync(tmpPath, mode);
	} catch {
		// Best effort.
	}
	fs.renameSync(tmpPath, filePath);
}

export function saveConfig(config: Partial<NotifyConfig>, env: NodeJS.ProcessEnv = process.env): string {
	const paths = resolvePaths(env);
	const existing = readJsonObject(paths.configFile);
	const merged = { ...DEFAULT_CONFIG, ...existing, ...config };
	writeFileAtomic(paths.configFile, `${JSON.stringify(merged, null, 2)}\n`, 0o600);
	return paths.configFile;
}

export function saveCredentials(botToken: string, env: NodeJS.ProcessEnv = process.env): string {
	const paths = resolvePaths(env);
	const payload = { bot_token: botToken.trim() };
	writeFileAtomic(paths.credentialsFile, `${JSON.stringify(payload, null, 2)}\n`, 0o600);
	return paths.credentialsFile;
}
