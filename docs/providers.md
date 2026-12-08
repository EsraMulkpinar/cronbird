# AI providers

Cronbird does not include an AI model and has no account of its own. You bring
one of these:

| Provider        | `provider:` value | You need                                                                 |
| --------------- | ----------------- | ------------------------------------------------------------------------ |
| Claude Code CLI | `claude-cli`      | The `claude` command, signed in with your own Claude plan or API key.    |
| Codex CLI       | `codex-cli`       | The `codex` command, signed in with your own ChatGPT account or API key. |
| OpenAI API      | `openai-api`      | An OpenAI API key.                                                       |

The app's provider screen shows whether each one is installed and signed in, and
which version it found. Checking does not start a model call.

## What Cronbird does and does not do

For every provider:

- Cronbird starts the provider for a run, points it at its local gateway, and
  stops it when the run ends or hits its time limit.
- The agent sees only the read tools you allowed for that automation, through the
  gateway. It does not get Cronbird's integration credentials.
- Usage counts against **your** plan or key. Cronbird does not pay for, resell
  or route model usage.
- Cronbird sends nothing to its developers. There is no Cronbird server.

For the CLIs specifically:

- Cronbird runs the CLI you installed, **unmodified**, as a child process. It
  does not ship, patch or wrap the binary.
- You sign in to the CLI yourself, in your terminal, through the provider's own
  flow. Cronbird **never offers a provider login, and never reads, copies or
  stores your CLI's login or session tokens.**
- Each run starts in a new empty temporary folder, with the CLI's own built-in
  tools (shell, file edits, web) turned off, your project settings not loaded,
  and Cronbird's gateway as the only MCP server. The flags used for this are
  pinned per supported CLI version; when your version is outside the tested range,
  the app warns you.

For the API key:

- The key is stored with Electron `safeStorage` (macOS Keychain, Windows DPAPI,
  Linux secret service). It is never written in plain text to disk, logs or
  command lines, and the window can only ask whether a key is stored, never read it.

## Claude Code CLI

1. Install Claude Code: see
   [code.claude.com/docs](https://code.claude.com/docs/en/setup). The usual
   ways are the native installer or `npm install -g @anthropic-ai/claude-code`.
2. Run `claude` once in a terminal and sign in with your Claude account, or set
   it up with an API key from the [Claude Console](https://platform.claude.com/).
3. In Cronbird, open the provider screen and check that `claude-cli` is ready.

**Terms.** Your use of Claude Code is governed by Anthropic's terms for your
plan. Anthropic's
[legal and compliance page](https://code.claude.com/docs/en/legal-and-compliance)
says, in short:

- Third-party developers may not offer a Claude.ai login in their own apps, route
  requests through a user's Free, Pro, Max or Ultra plan credentials, or collect,
  store or intermediate Claude.ai credentials or session tokens. Products built on
  Claude should use API keys.
- Signing in to the **unmodified** Claude Code binary with your own subscription
  is not restricted by that rule.
- Advertised plan limits assume ordinary, individual use.

Cronbird is built to stay on the allowed side: it has no Claude login, never
touches Claude credentials, and runs your own unmodified `claude` binary, which
you signed in to yourself. Runs started by Cronbird with `claude -p` count against
your plan's limits like any other use (see
[Use the Claude Agent SDK with your Claude plan](https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan)).
If you would rather keep automation usage separate, sign the CLI in with an API
key. Policies change; **you are responsible for following your plan's terms.**

## Codex CLI

1. Install the Codex CLI: `npm install -g @openai/codex` (or see
   [OpenAI's Codex docs](https://developers.openai.com/codex)).
2. Sign in in a terminal: `codex login` (ChatGPT account), or
   `printenv OPENAI_API_KEY | codex login --with-api-key`.
3. Check `codex login status`, then check `codex-cli` in Cronbird's provider screen.

**Terms.** OpenAI's [Codex authentication guide](https://learn.chatgpt.com/docs/auth)
describes both sign-in methods. With a ChatGPT account, usage comes from your
plan; with an API key, it is billed at standard API rates. OpenAI recommends API
keys for automation. Cronbird does not use or store your Codex login; the CLI
manages it. **You are responsible for following your plan's terms.**

## OpenAI API key

1. Create a key at [platform.openai.com/api-keys](https://platform.openai.com/api-keys).
   A project key with a spending limit is a good idea.
2. In Cronbird's provider screen, paste the key. It goes straight to the OS
   keychain.
3. Set `model:` in an automation if you want something other than the default.

Usage is billed to your OpenAI account under
[OpenAI's terms](https://openai.com/policies/). `limits.maxBudgetUsd` in an
automation is a per-run cap, passed to providers that support one. For a hard
limit, set one on the key's project.

## Choosing

- You already use Claude Code or Codex every day: use that CLI.
- You want automation usage billed separately and predictably: use an API key,
  either directly (`openai-api`) or by signing a CLI in with a key.
- The [threat model](threat-model.md) covers what a compromised CLI could do.
