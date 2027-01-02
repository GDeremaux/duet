<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)" srcset="docs/still-dark.png">
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/still-light.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/duet-dark.gif">
    <img src="docs/duet-light.gif" width="100%" alt="Duet — Use your Claude subscription inside Codex. Illustrated demo of Astra building a focus timer and Claude Opus testing it in the built-in browser.">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/GDeremaux/duet/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/GDeremaux/duet/actions/workflows/test.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6b52cc"></a>
  <a href="https://nodejs.org/"><img alt="Node 24.12+" src="https://img.shields.io/badge/node-24.12%2B-242330"></a>
</p>
<p align="center">
  <a href="#installation">Install</a> ·
  <a href="docs/model-picker.png">Model picker</a> ·
  <a href="docs/setup.md">Setup & recovery</a> ·
  <a href="SECURITY.md">Privacy</a>
</p>

**Duet adds Claude models to Codex.** Pick Opus, Fable, Sonnet or Haiku alongside your GPT models. Switch mid-conversation in the desktop app or CLI without losing the thread or restarting Codex.

## Installation

**Ask Astra to set it up.** Copy this into a fresh local Codex thread.

```text
Install Duet from https://github.com/GDeremaux/duet on this computer.
Read README.md, SECURITY.md and docs/setup.md first. Review the installer
and router before running them. Use a separate checkout and the latest
stable release if available. Check Node, Claude Code and my Codex login.
Keep my current default model, existing projects and approval settings.
Stop if another provider or proxy is configured. Never print credentials.
Use the normal per-user install, run doctor and verify the model catalog.
Tell me what passed and whether I need to reopen Codex. Don't send a
test prompt to another provider without asking me first.
```

Prefer a terminal? Use Node.js **24.12+**, Codex signed in with ChatGPT and an authenticated, recent [Claude Code](https://code.claude.com/docs/en/setup) executable. Run as your normal user.

```sh
git clone https://github.com/GDeremaux/duet.git
cd duet
npm ci --omit=dev --ignore-scripts
node duet.mjs install
node duet.mjs doctor
```

Restart Codex once. The installer saves your config, starts a local service and adds one setting to `config.toml`. See [platform instructions](docs/setup.md) for macOS, Linux, Windows and manual startup.

> [!IMPORTANT]
> Duet runs on your machine. Inference still happens at the provider. The local service handles Codex authorization headers and model traffic, including OpenAI turns. Selecting Claude sends the available thread context to Anthropic. Use a fresh thread to keep providers separate. [Read the trust model](SECURITY.md) before installing.

## Try it

In the app, open the model picker. In an interactive CLI session, use `/model`. Duet shows the versions reported by Claude Code. The CLI aliases stay the same as those versions change.

| Example picker label | CLI |
| --- | --- |
| Claude Opus 5.6 | `codex -m claude-opus` |
| Claude Fable 5.2 | `codex -m claude-fable` |
| Claude Sonnet 5.6 | `codex -m claude-sonnet` |
| Claude Haiku 5.5 | `codex -m claude-haiku` |

**Reasoning effort** · Use the Codex effort slider to adjust Claude between turns. Duet reads the levels available for each model from Claude Code and passes the selection to its CLI. [Effort settings](docs/setup.md#reasoning-effort)

For a quick check, give one model a made-up word. Switch models and ask for it back. Try a read-only tool call next.

**Want an older model too?** Run `node duet.mjs models` to see the IDs available to you. [Add optional versions](docs/setup.md#choosing-models) in `~/.codex/duet/models.json`. Your preferences survive Duet updates.

Claude Code chooses the version behind each alias. Availability, limits and possible charges depend on your account. Seeing an entry in the picker doesn't confirm access. Check [Anthropic's model guide](https://code.claude.com/docs/en/model-config) for Fable and fallback behavior.

## How it works

```text
Codex app / CLI
       │
       └── Duet on 127.0.0.1
              ├── OpenAI model  →  ChatGPT
              └── Claude model  →  local Claude Code  →  Anthropic
```

Duet extends the live model list and translates Claude's structured replies into Codex tool calls. Codex runs the tools under your existing approval policy. Claude Code runs in restricted mode with its built-in tools disabled.

- **Tools** · Function calls, custom tools, namespaces, discovery and inline screenshots. Browser and MCP availability depend on the host. Hosted web search and individual plugins can behave differently.
- **Streaming** · Claude replies appear as Claude Code generates them. Tool calls wait for validation. If a turn has no partial text, Duet delivers the final reply once.
- **Limits** · Long-thread compaction on Claude, audio and feature parity across models are outside the current scope. Start a new thread if you reach a context limit.

## Is this allowed?

We found no explicit ban on this specific local setup for personal use with your own accounts. [OpenAI documents proxy routing](https://learn.chatgpt.com/docs/config-file/config-advanced), and [Anthropic allows users to sign in to the unmodified Claude Code client](https://code.claude.com/docs/en/legal-and-compliance). Duet uses separate logins. [OpenAI does not support using a ChatGPT login for third-party inference](https://learn.chatgpt.com/docs/enterprise/connect-to-a-gateway).

Neither provider has approved Duet. [OpenAI’s terms](https://openai.com/policies/terms-of-use/) restrict automated extraction, and [Anthropic’s terms](https://www.anthropic.com/legal/consumer-terms) restrict automation outside permitted uses. How these rules apply to relaying a conversation between providers remains uncertain. Check the terms for your account before using Duet.

## Keeping it running

Duet leaves both apps untouched and picks up new OpenAI catalog entries dynamically. CI checks a synthetic model list against the latest Codex CLI every week. Upstream changes can still break compatibility. Use `node duet.mjs doctor` after upgrades. [Update or remove Duet](docs/setup.md#updates) from your checkout.

## Credits

The Claude request and response adapters build on [JPM's claude-codex-proxy](https://github.com/jpm8888/claude-codex-proxy/tree/0bae7f56f6233a4cccc06f7c31c3541ad20ecedb). Duet adds mixed-model routing, a portable Node service, platform installers and a restricted tool setup.

Independent, unofficial project. OpenAI and Anthropic do not endorse Duet. Use your own accounts and follow both providers' terms.

[MIT](LICENSE) · [Contributing](CONTRIBUTING.md) · [Brand kit](docs/brand/)
