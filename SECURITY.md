# Security and privacy

Duet is a local, single-user compatibility bridge. Review the source and use a trusted checkout. It is experimental and has not been independently audited.

## Trust boundaries

- Codex sends model traffic and authorization headers over loopback HTTP to Duet. The listener binds to IPv4 `127.0.0.1` on a random port and checks the host and a private URL prefix. Web origins are rejected. The prefix is a local secret. It does not authenticate the server to Codex. Another local process could bind the port while Duet is stopped. Avoid shared or untrusted machines, port forwarding and tunneling. If the service fails, close Codex and follow [recovery](docs/setup.md#recovery).
- The router forwards OpenAI requests only to the fixed ChatGPT HTTPS endpoint. It passes Claude input and tool definitions to the official Claude Code executable over local pipes. It does not give that executable the HTTP authorization headers. Claude Code handles its own login. Duet does not read Claude's token store or implement a login flow.
- Switching providers can transmit prior messages, project instructions, file contents, screenshots, tool output and personal information to the next provider. Existing app features may make separate requests. Never use this setup for data you cannot share with both providers.
- Duet runs Claude Code with restricted tools, disables session persistence and ignores project settings. Codex applies its own tool approval policy. Full access in Codex is still full access. Prompt injection and model errors remain possible. A local program with access to the private endpoint can consume your account quota.
- The router does not intentionally log prompts or credentials. Processes, client histories, diagnostic reports, configuration and backups may contain sensitive data. Protect your home directory and do not publish those files.
- This project is for personal local use with your own authorized accounts. Do not expose it to other users, resell access or bypass provider limits. Check [Anthropic's credential rules](https://code.claude.com/docs/en/legal-and-compliance), [consumer terms](https://www.anthropic.com/legal/consumer-terms) and [OpenAI's terms](https://openai.com/policies/terms-of-use/). The license covers this code only.

## Reporting

Please use GitHub's private vulnerability reporting option when available. Otherwise open an issue requesting a private contact channel without including exploit details, private prompts, credentials, config files or logs.
