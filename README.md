<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/dark.svg">
    <img alt="duet — Switch models. Keep the thread." src="docs/light.svg" width="100%">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/GDeremaux/duet/actions/workflows/test.yml"><img alt="Tests" src="https://github.com/GDeremaux/duet/actions/workflows/test.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-6b52cc"></a>
  <a href="https://nodejs.org/"><img alt="Node 24.12+" src="https://img.shields.io/badge/node-24.12%2B-242330"></a>
</p>
<p align="center">
  <a href="#installation">Install</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="docs/setup.md">Setup & recovery</a> ·
  <a href="SECURITY.md">Privacy</a>
</p>

**Duet puts Claude in the Codex model picker.** Start a feature with Astra, ask Opus to review the diff, then switch back to run the tests. Your files, tool results and conversation stay in one thread.

It works through the local Codex configuration shared by the desktop app and CLI. You can switch models between turns without restarting Codex.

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

In the app, open the model picker. In an interactive CLI session, use `/model`. Pick one of the four Claude aliases or any of your existing OpenAI models.

| Picker | CLI |
| --- | --- |
| Claude Opus | `codex -m claude-opus` |
| Claude Fable | `codex -m claude-fable` |
| Claude Sonnet | `codex -m claude-sonnet` |
| Claude Haiku | `codex -m claude-haiku` |

For a quick check, give one model a made-up word. Switch models and ask for it back. Try a read-only tool call next.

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
- **Streaming** · Claude returns a complete step at a time. Duet emits Responses events over HTTP. OpenAI traffic also uses HTTP streaming.
- **Limits** · Long-thread compaction on Claude, audio and feature parity across models are outside the current scope. Start a new thread if you reach a context limit.

## Keeping it running

Duet leaves both apps untouched and picks up new OpenAI catalog entries dynamically. CI checks a synthetic model list against the latest Codex CLI every week. Upstream changes can still break compatibility. Use `node duet.mjs doctor` after upgrades. [Update or remove Duet](docs/setup.md#updates) from your checkout.

## Credits

The Claude request and response adapters build on [JPM's claude-codex-proxy](https://github.com/jpm8888/claude-codex-proxy/tree/0bae7f56f6233a4cccc06f7c31c3541ad20ecedb). Duet adds mixed-model routing, a portable Node service, platform installers and a restricted tool setup.

Independent, unofficial project. OpenAI and Anthropic do not endorse Duet. Use your own accounts and follow both providers' terms.

[MIT](LICENSE) · [Contributing](CONTRIBUTING.md)
