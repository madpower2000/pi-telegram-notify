#!/usr/bin/env node
/**
 * Print sanitized configuration and readiness status for pi-telegram-notify.
 * Never prints the Telegram bot token.
 */

import fs from "node:fs";
import { loadSettings } from "../src/config.ts";

const settings = loadSettings();
const { config, paths } = settings;

const ready = config.enabled && Boolean(settings.botToken) && Boolean(config.telegram_chat_id);

console.log("pi-telegram-notify status");
console.log("-------------------------");
console.log(`Ready:               ${ready ? "yes" : "no"}`);
console.log(`Enabled:             ${config.enabled ? "yes" : "no"}`);
console.log(`Bot token:           ${settings.botToken ? `configured (${settings.tokenSource})` : "missing"}`);
console.log(`Chat ID:             ${config.telegram_chat_id ? `${config.telegram_chat_id} (${settings.chatIdSource})` : "missing"}`);
console.log(`Timeout:             ${config.telegram_timeout_seconds}s`);
console.log(`Dedupe window:       ${config.dedupe_window_seconds}s`);
console.log(`Min run duration:    ${config.notify_after_seconds}s`);
console.log(`Notify on start:     ${config.notify_on_start ? "yes" : "no"}`);
console.log(`Notify on cancel:    ${config.notify_on_cancel ? "yes" : "no"}`);
console.log(`Notify on UI prompt: ${config.notify_on_ui_prompt ? "yes" : "no"} (debounce ${config.ui_prompt_debounce_seconds}s)`);
console.log(`Notify in print:     ${config.notify_in_print_mode ? "yes" : "no"}`);
console.log(`Include response:    ${config.include_response ? `yes (max ${config.response_max_chars} chars)` : "no"}`);
console.log("");
console.log("Paths:");
console.log(`  Config file:       ${paths.configFile} (${fs.existsSync(paths.configFile) ? "exists" : "not created"})`);
console.log(`  Credentials file:  ${paths.credentialsFile} (${fs.existsSync(paths.credentialsFile) ? "exists" : "not created"})`);
console.log(`  .env file:         ${paths.envFile} (${fs.existsSync(paths.envFile) ? "exists" : "not created"})`);
console.log(`  State file:        ${paths.stateFile} (${fs.existsSync(paths.stateFile) ? "exists" : "not created"})`);
console.log(`  Log file:          ${paths.logFile} (${fs.existsSync(paths.logFile) ? "exists" : "not created"})`);
