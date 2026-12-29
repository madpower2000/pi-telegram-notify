# Changelog

## [1.0.0] - 2026-12-29

- Initial release of `pi-telegram-notify` as a zero-dependency Pi extension package.
- Subscribes to Pi's native `agent_settled`, `before_agent_start`, `turn_end`, `agent_end`, and `ui_prompt_start` lifecycle events.
- Adds `/telegram-notify` slash command (`status`, `on`, `off`, `test`) inside Pi.
- Includes secure interactive setup (`scripts/configure.ts`), chat-ID discovery (`--discover-chat-id`), sanitized status (`scripts/status.ts`), and dry-run/live test (`scripts/test_notification.ts`).
- Enforces atomic lockfile-protected deduplication, secret redaction, mode-`0600` local credential storage, and bounded JSONL logging.
