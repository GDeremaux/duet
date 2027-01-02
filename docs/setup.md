# Setup and recovery

## Before installing

Use a trusted single-user machine. Read the [security notes](../SECURITY.md). Duet needs a ChatGPT login in Codex and a recent native Claude Code installation. Sign in through each vendor's official UI. Never paste a session token into Duet.

1. Check `node --version` (24.12 or later) and `claude --version`. Check the login in each app. The installer checks Claude Code flags and sign-in locally. It does not check your entitlement to individual models.
2. Keep the checkout in a directory you own. Run `npm ci --omit=dev --ignore-scripts`. Only the installer needs the TOML parser. The router uses built-in Node modules.
3. Finish other active turns. Run `node duet.mjs install`, then `node duet.mjs doctor`. Reopen the desktop app and restart existing CLI sessions. In the CLI, run `/model`. Old model catalogs may remain cached for a while.

If Claude isn't on PATH, set `DUET_CLAUDE_BIN` to the absolute path of the official executable during install or update. On Windows choose the native `claude.exe`. Shell wrappers such as `.cmd` are unsupported. Duet doesn't forward API key environment variables to Claude. Check your billing settings before sending requests.

## Platforms

| Host | Automatic startup | Validation |
| --- | --- | --- |
| macOS | Per-user launchd agent | Live local install, update, uninstall, Codex CLI and app-server turns |
| Linux | systemd user unit | Automated tests and unit file generation. Live account testing welcome |
| Windows | Startup folder, minimized Node process | Automated tests and startup script generation. Live account testing welcome |

Use one installation per OS user. Both clients must read the same Codex home. WSL is a separate Linux environment. On a headless Mac or Linux without a systemd user session, use manual mode.

```sh
node duet.mjs install --manual
```

Manual mode starts the service now and skips login registration. Run `node duet.mjs start` before using Codex after each login. Only use this mode on a trusted machine. The configured local port has to be listening while Codex is running.

## What changes

The active Codex home is `CODEX_HOME` or `~/.codex`. Duet creates a private `duet/` subdirectory with runtime files, timestamped TOML backups and `state.json`. It sets the top-level `openai_base_url` after the service passes a health check. An existing endpoint, non-OpenAI default provider or custom model catalog blocks installation. Profiles with their own providers may skip Duet. Never post your full configuration in an issue.

The login entry uses the name `io.github.gderemaux.duet`. Desktop-only users can install without a standalone Codex CLI. The interactive CLI and `codex exec -m claude-sonnet "Reply OK"` use the same local route. That example sends a real request and may consume quota. Your app may remember the last selected model.

## Choosing models

Run `node duet.mjs models` from your checkout. The command queries Claude Code for model metadata without sending a prompt. It prints the model IDs, labels, status, supported effort levels and location of your preferences.

By default, the picker follows Claude Code’s main selection. An alias like `claude-opus` always launches `--model opus`. To keep an older version alongside it, copy its exact optional ID into `~/.codex/duet/models.json` (or `$CODEX_HOME/duet/models.json`).

```json
{
  "extraModels": ["claude-opus-5-5", "claude-fable-5-1"]
}
```

These are examples. Include only IDs reported by your client. Save the file, run `node duet.mjs models` again, then refresh Codex or reopen it if its list is cached. An enabled ID is passed to Claude Code as written. The provider may restrict, retire or substitute a model. Reset `extraModels` to `[]` to restore the default list. Switch away from an optional model before removing it.

Duet rereads your preferences on catalog and Claude requests. It refreshes Claude Code metadata on demand after five minutes or when the executable changes. If discovery fails, Duet retries after 30 seconds and uses its last in-memory list or the four unversioned aliases. The updater preserves the preferences file.

## Reasoning effort

Choose a Claude model in the Codex picker and adjust its effort slider. The selection applies on the next turn. Run `node duet.mjs models` to see which levels your Claude Code client reports for each model. The supported range can include `low`, `medium`, `high`, `xhigh` and `max`. GPT-specific modes such as `ultra` and `persistent` are omitted.

For example, start Codex CLI with `codex -m claude-opus -c 'model_reasoning_effort="high"'`. Duet passes the selected level as `--effort high` to Claude Code. When the client reports no effort controls, Duet leaves the setting to Claude Code. If a previously selected level is unavailable, choose a supported one. Reopen Codex once if the picker still has its old cached list after an update.

## Updates

Close other Codex sessions. Review the changes in the new release before applying them. For a checkout tracking main, run the following from the repository.

```sh
git pull --ff-only
npm ci --omit=dev --ignore-scripts
node duet.mjs update
node duet.mjs doctor
```

If you checked out a release tag, switch to the desired new tag instead of pulling. Updating rechecks Claude Code, refreshes the installed source and restarts the service. It keeps the endpoint and startup mode. On startup failure the updater attempts to restore the previous files. Re-run update if Node or Claude moves. Duet never downloads or executes new versions in the background.

## Remove

Close Codex, then run `node duet.mjs uninstall`. Reopen Codex. This removes Duet's endpoint, clears a top-level Claude alias if selected, stops the service and removes its startup entry. Other settings and local backups stay in place. Delete the private `duet/` directory after reviewing backups if you no longer want them.

## Recovery

- **No Claude entries** · Check `node duet.mjs doctor`, your Codex login and the active profile. Reopen Codex. Test a new thread. A successful health check only confirms the service, local Claude login and configuration.
- **Claude turns fail** · Verify your account has access to that model using the official client. Check CLI versions, limits and billing. The bridge rejects unrecognized Claude aliases.
- **Both providers offline** · Close Codex. Try `node duet.mjs update`. If necessary, manually remove only Duet's top-level `openai_base_url` and any selected top-level Claude model from the active config. Compare with the private backup first. Never overwrite newer settings blindly.
- **Manual startup cleanup** · On macOS unload the user agent with `launchctl bootout gui/$(id -u)/io.github.gderemaux.duet` and remove its plist from `~/Library/LaunchAgents`. On Linux run `systemctl --user disable --now io.github.gderemaux.duet.service` and remove its unit from the user systemd configuration. On Windows remove `io.github.gderemaux.duet.cmd` from `shell:startup` and close only the corresponding Duet process. For manual mode, log out after removing the configuration.
