# Contributing to Duet

Use Node 24.12+ and a clean checkout.

```sh
npm ci --ignore-scripts
npm run check
npm run format
```

The test suite uses loopback fixtures, temporary directories and synthetic inputs. It does not require either provider account. Keep fixtures anonymous. For manual tests use a throwaway thread, no sensitive files and your own authorized accounts.

- `duet.mjs`, `src/config.mjs`, `src/login.mjs` manage installation and login startup.
- `src/models.ts` reads Claude Code model metadata and local preferences. `src/catalog.ts` merges models. `src/effort.ts` maps model capabilities and turn settings to Claude Code effort levels. `src/router.ts` negotiates the transport and separates providers.
- `src/claude.ts` runs the CLI. `src/request.ts` and `src/responses.ts` translate turns and tool calls. `src/partial.ts` extracts visible text from Claude Code’s incremental structured output.
- `src/server.ts` starts the installed service.

Run `node test/catalog-contract.mjs` with Codex CLI on PATH to validate a synthetic catalog through the actual app-server. CI runs this against the latest published CLI on Linux, including on the weekly schedule. It does not exercise hosted inference.

Include a regression test for behavior changes. For compatibility reports include versions, OS, the failing step and a minimal redacted reproduction. See [SECURITY.md](SECURITY.md) before posting logs.
