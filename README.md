# pi-telegram-notify

`pi-telegram-notify` is an open-source, zero-dependency **Pi** extension package that sends concise, secret-safe Telegram notifications when a Pi agent run settles (completes, fails, or is canceled), starts (optional), or pauses waiting for user input.

It follows the same security-first design and notification UX as [`codex-telegram-notify`](https://github.com/madpower2000/codex-telegram-notify), [`hermes-telegram-notify`](https://github.com/madpower2000/hermes-telegram-notify), and [`antigravity-telegram-notify`](https://github.com/madpower2000/antigravity-telegram-notify), adapted to Pi's native TypeScript extension and package API (`@earendil-works/pi-coding-agent`).

## What It Does

- **Native Pi lifecycle hooks:**
  - `agent_settled`: sends **✅ Pi finished**, **❌ Pi failed**, or (optionally) **⏹️ Pi canceled** only after the full run settles (after retries, auto-compaction, and queued follow-ups).
  - `ui_prompt_start`: sends a debounced **⚠️ Pi waiting for input** alert when Pi pauses on a blocking extension UI prompt (`confirm`, `select`, `input`, `editor`, `custom`).
  - `before_agent_start`: optionally sends **🚀 Pi · Started** (`notify_on_start`, off by default).
- **In-session slash command:** `/telegram-notify status | on | off | test`
- **Zero runtime dependencies:** uses Node.js built-ins (`fetch`, `node:fs`, `node:child_process`, etc.) — no `npm install` required, no daemon, no background service.
- **Rich, bounded context:**
  - Project / Git repo name and current branch
  - Optional session name (`📝 Session: ...` when explicitly named — never derived from user prompts)
  - Completion status, elapsed duration, Pi run mode (`Pi TUI`, `Pi Print`, `Pi RPC`, `Pi JSON`), model (`provider/id`), `~`-shortened workspace directory, hostname, and timestamp
  - Bounded final assistant response (`type === "text"` blocks only — never `thinking` blocks, tool inputs, or user prompts)
  - Sanitized short error summary on failure
- **Privacy & secret safety by default:**
  - Masks Telegram bot tokens, Bearer tokens, and common API keys in all messages, errors, and logs.
  - Stores credentials outside the repository with `0600` permissions.
- **Fail-open & duplicate-safe:**
  - Observer-only: never modifies prompts, tool calls, or Pi's exit behavior.
  - Uses an atomic lockfile-protected state store (`state.json`) with per-run dedupe keys and configurable cooldown/debounce windows, plus bounded JSONL logs (max 512 KB).

## Prerequisites

1. **Pi Coding Agent** (`pi` CLI) with Node.js 22.18+ / 24+.
2. **Create a Telegram bot:**
   - Open `@BotFather` in Telegram and run `/newbot`.
   - Copy the bot token privately (never paste it into prompts, shell history, or Git).
3. **Get your target chat or channel ID:**
   - **Personal chat:** Message your new bot (`hello`).
   - **Dedicated channel:** Create a private channel, add your bot as an administrator with permission to post messages, and post one message.
   - Discover the numeric chat/channel ID:
     ```bash
     node scripts/configure.ts --discover-chat-id
     ```

## Installation

### Option 1: Install as a Pi Package (Recommended)

From a local clone:

```bash
pi install /path/to/pi-telegram-notify
pi list
```

Or directly from GitHub:

```bash
pi install https://github.com/madpower2000/pi-telegram-notify
pi list
```

To try it for a single invocation without adding it to `~/.pi/agent/settings.json`:

```bash
pi -e /path/to/pi-telegram-notify/extensions/index.ts
```

### Non-Interactive / Stripped CLI Delegation (`--no-extensions`)

If you invoke Pi as a stripped external CLI subagent with `--no-extensions` (which disables auto-discovered user packages and built-in extensions), explicit `-e` paths still load. Pass `-e` to keep Telegram notifications active with zero tools or prompt overhead:

```bash
pi -p \
  --no-extensions --no-mcp --no-skills --no-prompt-templates --offline \
  -e /path/to/pi-telegram-notify/extensions/index.ts \
  "Your task prompt..."
```

To remove it later:

```bash
pi remove /path/to/pi-telegram-notify
```

## Configuration

Credentials are **never** stored inside the repository. Configuration precedence is:

1. Process environment variables (`PI_TELEGRAM_*`, with `TELEGRAM_BOT_TOKEN` fallback)
2. Local `.env` file at `~/.config/pi-telegram-notify/.env` (or `$PI_TELEGRAM_ENV_FILE`)
3. Local JSON config (`~/.config/pi-telegram-notify/config.json`) + mode-`0600` credentials (`credentials.json`)
4. Built-in defaults

### Recommended: Interactive Secure Setup

```bash
node scripts/configure.ts
```

This prompts for the bot token with hidden input and writes `credentials.json` with mode `0600` under `~/.config/pi-telegram-notify/`.

### Alternative: Local `.env` File Outside the Repo

```bash
mkdir -p ~/.config/pi-telegram-notify
chmod 700 ~/.config/pi-telegram-notify
cp .env.example ~/.config/pi-telegram-notify/.env
chmod 600 ~/.config/pi-telegram-notify/.env
# Edit ~/.config/pi-telegram-notify/.env with your real token and chat ID
```

### Environment Variables & Config Reference

| Environment Variable | `config.json` Key | Default | Description |
| --- | --- | --- | --- |
| `PI_TELEGRAM_BOT_TOKEN` | `credentials.json: bot_token` | *(none)* | Telegram bot token (also falls back to `TELEGRAM_BOT_TOKEN`). |
| `PI_TELEGRAM_CHAT_ID` | `telegram_chat_id` | `""` | Target Telegram user, group, or channel ID (e.g. `-1001234567890`). |
| `PI_TELEGRAM_ENABLED` | `enabled` | `true` | Master enable/disable switch (`true`/`false`). |
| `PI_TELEGRAM_TIMEOUT` | `telegram_timeout_seconds` | `5` | Telegram HTTPS request timeout in seconds (`1`–`15`). |
| `PI_TELEGRAM_DEDUPE_SECONDS` | `dedupe_window_seconds` | `15` | Per-session cooldown window in seconds for settled notifications. |
| `PI_TELEGRAM_NOTIFY_AFTER` | `notify_after_seconds` | `0` | Minimum run duration in seconds before notifying (`0` = always notify). |
| `PI_TELEGRAM_NOTIFY_ON_START` | `notify_on_start` | `false` | Send a `🚀 Pi · Started` notification when a run begins. |
| `PI_TELEGRAM_NOTIFY_ON_CANCEL` | `notify_on_cancel` | `false` | Notify when a run is aborted/canceled by the user. |
| `PI_TELEGRAM_NOTIFY_ON_UI_PROMPT` | `notify_on_ui_prompt` | `true` | Notify when Pi waits on a blocking extension UI prompt. |
| `PI_TELEGRAM_PROMPT_MIN_ELAPSED` | `ui_prompt_min_elapsed_seconds` | `0` | Minimum elapsed run time before sending a UI prompt alert. |
| `PI_TELEGRAM_PROMPT_DEBOUNCE` | `ui_prompt_debounce_seconds` | `60` | Debounce window in seconds for UI prompt alerts per session. |
| `PI_TELEGRAM_NOTIFY_IN_PRINT_MODE` | `notify_in_print_mode` | `true` | Whether to notify during non-interactive `pi -p` runs. |
| `PI_TELEGRAM_INCLUDE_MODEL` | `include_model` | `true` | Include active model (`provider/id`) in notifications. |
| `PI_TELEGRAM_INCLUDE_CWD` | `include_cwd` | `true` | Include workspace directory path (`~`-shortened). |
| `PI_TELEGRAM_INCLUDE_HOST` | `include_host` | `true` | Include machine hostname. |
| `PI_TELEGRAM_INCLUDE_MODE` | `include_mode` | `true` | Include Pi run mode (`Pi TUI`, `Pi Print`, `Pi RPC`, `Pi JSON`). |
| `PI_TELEGRAM_INCLUDE_SESSION` | `include_session_title` | `true` | Include explicit session name (`📝 Session: ...`) if set. |
| `PI_TELEGRAM_INCLUDE_RESPONSE` | `include_response` | `true` | Include bounded final assistant text (never `thinking` or prompts). |
| `PI_TELEGRAM_RESPONSE_MAX_CHARS` | `response_max_chars` | `2500` | Maximum characters for final assistant response (`0`–`3500`). |
| `PI_TELEGRAM_INCLUDE_ERROR` | `include_error_summary` | `true` | Include sanitized short error summary on failure. |
| `PI_TELEGRAM_ERROR_MAX_CHARS` | `error_max_chars` | `300` | Maximum characters for error summary (`0`–`1000`). |
| `PI_TELEGRAM_DATA_DIR` | *(env only)* | XDG config/data | Override local config, state, and log directory. |
| `PI_TELEGRAM_CONFIG_FILE` | *(env only)* | *(auto)* | Explicit path to a local JSON config file outside the repo. |
| `PI_TELEGRAM_ENV_FILE` | *(env only)* | *(auto)* | Explicit path to a local `.env` file outside the repo. |
| `PI_TELEGRAM_DEBUG` | *(env only)* | `0` | Set to `1` to mirror sanitized diagnostics to `stderr`. |

## Testing & Verification

### 1. Run Automated Tests (Offline, Mocked Telegram API)

```bash
npm test
# or directly:
node --test tests/*.test.ts
```

### 2. Preview Formatted Output (Dry Run, No Network)

```bash
node scripts/test_notification.ts --dry-run
```

### 3. Check Sanitized Status

```bash
node scripts/status.ts
```

### 4. Send a Single Live Test Notification

```bash
node scripts/test_notification.ts
```

Or inside Pi TUI:

```text
/telegram-notify status
/telegram-notify test
```

## Troubleshooting

- **No notification received:** Run `node scripts/status.ts` to confirm `Ready: yes`, or `/telegram-notify status` inside Pi.
- **Check bounded logs:** Inspect `~/.local/share/pi-telegram-notify/logs/notify.log` (JSONL format, max 512 KB, secrets redacted).
- **Duplicate suppressed:** Settled notifications deduplicate by `(sessionId, leafId, status)` and enforce `dedupe_window_seconds` (15s default). Set `PI_TELEGRAM_DEDUPE_SECONDS=0` for rapid manual testing.
- **Channel messages fail with HTTP 400/403:** Ensure the bot is an administrator in the channel with permission to post messages, and that the channel ID starts with `-100`.

## License

MIT — see [LICENSE](LICENSE).
