# Jev Browser Use

The optional `receive-image.mjs` helper stores one anonymous public HTTP(S) image in a configured room's `received/` directory. It accepts PNG, JPEG, GIF and WebP up to 10,000,000 bytes, preserves original bytes without overwriting, and records source URLs without query strings. It does not open a browser, use cookies, follow redirects or publish anything. Run `node test/receive-image.test.mjs` for synthetic checks; no external requests are needed.

**Jev clicks. Codex or Claude Code thinks and verifies.**

A browser Skill powered by [TypeSafe’s Jev](https://docs.typesafe.ai/introduction). Hand off navigation, clicks, toggles, and scrolling; keep the host agent in charge of text input, visual judgment, and the final check.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

![Jev Browser Use](assets/hero.png)

**~5–10× faster browser operations in our EZCollegeApp workflows.** Your existing browser connection. No extra driver or npm dependencies.

[Install](#install) · [Try it](#try-it) · [How it works](#how-it-works) · [Real-world use](#built-for-ezcollegeapp) · [Cost](#cost) · [Official guides](#official-guides) · [Stars](#star-history)

## Install

**Codex — one command:**

```sh
npx skills add wy-coliney/jev-browser-use -g -a codex -y
```

Then [configure your Jev API](skills/jev-browser-use/references/provider-configuration.md) and start a new Codex task.

You need **Node.js 22+**, **Codex with Computer Use connected to Chrome or its in-app browser**, and **Jev access through TypeSafe or OpenRouter Decisions**. Installing this Skill does not install the browser connection.

<details>
<summary><strong>Prefer the native Codex plugin?</strong></summary>

```sh
codex plugin marketplace add wy-coliney/jev-browser-use && codex plugin add jev-browser-use@jev-browser-use
```

Requires a Codex CLI with `codex plugin` support. Restart Codex after installation. Alternatively, add the marketplace with the first command, then select **Jev Browser Use** in the desktop plugin directory.

This repository supplies the community marketplace. Choose the plugin **or** the standalone Skill to avoid duplicate instructions; both use the same Jev configuration.

</details>

<details>
<summary><strong>Have your agent install and configure it</strong></summary>

Paste this into Codex:

```text
Install Jev Browser Use following this guide:
https://raw.githubusercontent.com/wy-coliney/jev-browser-use/main/INSTALL.md
Preserve existing configuration. Ask for my chosen provider and local
credential file path if needed. Never ask me to paste an API key in chat.
```

</details>

<details>
<summary><strong>Claude Code and other agents</strong></summary>

```sh
npx skills add wy-coliney/jev-browser-use
```

Choose an agent, or install directly into Claude Code:

```sh
npx skills add wy-coliney/jev-browser-use -g -a claude-code -y
```

Claude Code can use the same Jev loop through the DeliciousBuding/codex-browser-bridge transport. Install that bridge separately, then register the included bounded wrapper as an MCP server:

```json
{
  "mcpServers": {
    "jev-browser": {
      "command": "node",
      "args": ["C:/absolute/path/to/jev-browser-use/claude-mcp-server.mjs"],
      "env": { "CODEX_BROWSER_BRIDGE_COMMAND": "C:/absolute/path/to/codex-browser-bridge.cmd" }
    }
  }
}
```

The wrapper accepts an already-authorized ChatGPT desktop browser session and exposes only tab listing, tab claiming, and bounded Jev runs. Text entry, arbitrary JavaScript, cookies, uploads, and consequential actions remain outside the wrapper.

On Windows, start a separate local Chrome state for agent browsing:

```powershell
node C:\absolute\path\to\jev-browser-use\skills\jev-browser-use\start-windows-profile.mjs
```

In that Chrome window, install the ChatGPT browser extension through **ChatGPT
Desktop → Settings → Computer use**, allow only the sites you intend to use,
and sign in yourself. Keep the extension disabled in personal profiles if this
profile is the agent boundary. The launcher stores browser state under
`%LOCALAPPDATA%\JevBrowser\User Data`; it does not copy cookies or enable a
remote-debugging port.

Host policy can narrow the wrapper further in the shared Jev config:

```json
{
  "provider": "typesafe",
  "model": "jev-latest",
  "browser": {
    "actors": {
      "codex": { "allowedOrigins": ["https://x.com"], "maxSteps": 30 },
      "claude": { "allowedOrigins": ["https://x.com"], "maxSteps": 30 },
      "shii": { "allowedOrigins": ["https://x.com"], "maxSteps": 30 }
    }
  }
}
```

Set `JEV_BROWSER_ACTOR` in each MCP registration. These actor labels provide
policy and audit attribution for trusted local hosts; they are not a sandbox
against a malicious local process. A caller may narrow its configured origins
or step limit, but cannot widen them. To expand an agent later, edit only that
actor's entry. The legacy `allowedOrigins` / `allowedActors` form remains
accepted during migration. Do not run two agent tasks against the same browser
at once. A resident runner may additionally impose a per-beat spend budget;
that budget is separate from this shared capability policy.

`allowedOrigins: ["*"]` opens every public HTTP(S) origin, so new sites need no config
edit. This machine and its home network (`localhost`, private and link-local addresses,
`.local`, `.lan`, `.ts.net` and similar names) stay closed unless their exact origin is
listed next to it, as in `["*", "http://127.0.0.1:8766"]`. The rule reads the address as
written. A host that can wait for DNS should also refuse a public name that resolves to a
home address, with `isHomeAddress()`. A shared floor of refused URLs (mail, documents, direct messages, payment
and account pages) still applies to every actor, whether the origin is listed or
covered by `*`. Add more refused addresses with `browser.deniedUrlPrefixes`:

```json
{ "browser": { "deniedUrlPrefixes": ["https://example.com/private"], "actors": { "shii": { "allowedOrigins": ["*"], "maxSteps": 30 } } } }
```

A refused prefix covers that page and everything below it (`/private`, `/private/a`), not a
longer name (`/privateers`). `http`, `www.`, `mobile.` and percent-encoded spellings of the
same page get the same answer. The shared floor applies on every port; your own prefixes apply
only on the port they name. Account pages (`/account`, `/settings`, `/billing`, ...) are
refused only at the start of a path, optionally behind a language (`/zh-Hant/account`), and
financial hosts only by whole words, so `riverbank.example` and `/news/world/security/` stay open.

Within `jev_browser_run`, a supplied `{ "op": "navigate", "url": "https://x.com/..." }`
control can open a URL only when that actor's `allowedOrigins` covers its origin
and the refused list does not. Other URLs are rejected before the browser receives the navigation request.
This does not expose text entry or consequential actions.

The runtime prefers the provider credential from its process environment. A
sandboxed Computer Use runtime may not expose process variables; in that case an
existing `envFile` can be configured as a compatibility fallback. The installer
never creates a credential copy silently.

</details>

<details>
<summary><strong>Manual installation / ZIP</strong></summary>

```sh
git clone https://github.com/wy-coliney/jev-browser-use.git
cd jev-browser-use
node scripts/install.mjs
```

Or extract the repository ZIP and run the same Node command. The installer asks for your provider, model, and local credential file path. Existing settings are preserved; credentials stay outside the Skill.

</details>

## Try it

Give Codex a browser task:

```text
Use Jev Browser Use on the settings page. Open the filters, switch views,
scroll through the results, and restore the original state.
Independently verify the result.
```

Or prepare something for your review:

```text
Use Jev Browser Use to help prepare a post in my open Chrome tab.
Use the draft and image I provide. Check both, then stop before publishing.
```

Jev handles the controls. Codex or Claude Code enters text, handles images, and checks the outcome. When a step needs help, the host takes over and Jev resumes afterward.

## How it works

![Codex plans, types, and verifies; Jev clicks, navigates, and scrolls](assets/teamwork.png)

**Goal → observe controls → Jev chooses an action → browser → repeat → Codex verifies.**

The action loop stays inside the existing Computer Use connection, avoiding a new host-model turn for every click. Sessions retain progress across handoffs and check fresh page state before acting. Jev’s completion signal brings Codex back for verification.

Jev receives accessibility text, not screenshots. Codex handles typing, visual interpretation, and unsupported controls. Use it for dashboards, settings, reports, and browser checks—not just writing tasks.

## Built for EZCollegeApp

We built this while testing **[EZCollegeApp](https://ezcollegeapp.com)**, our college application product. Reviewing an essay feature meant repeatedly opening evaluations, expanding notes, scrolling reports, and returning to the editor.

Jev handles that navigation; Codex checks whether evaluation feedback and inline annotations agree. The same split works anywhere repeated browser operations slow down your agent.

![Approximate browser-operation speedup](assets/speed.svg)

*~5–10× is our approximate browser-operation speedup, varying by task. Server-side processing is excluded; the chart illustrates the ratio.*

## Cost

Put repetitive decisions on Jev and reserve Codex for the work that needs it.

| Model | Input / 1M tokens | Output / 1M tokens | Input price vs. Jev |
| --- | ---: | ---: | ---: |
| **Jev 1.13** | **$0.042** | **Free** | **1×** |
| GPT-5.6 Terra | $2.00 | $12.00 | 48× |
| GPT-5.6 Sol | $4.00 | $20.00 | 95× |
| GPT-6 Astra | $10.00 | $50.00 | 238× |

At 100,000 input tokens, that's **$0.0042 for Jev**, versus $0.20, $0.40, or $1.00 before output charges. Send repetitive action decisions to Jev and reserve Codex for the work that needs it.

Standard uncached API rates, checked September 18, 2026: [TypeSafe pricing](https://docs.typesafe.ai/models), [OpenAI model pricing](https://developers.openai.com/api/docs/models/compare). These compare token prices; total workflow cost also includes Codex and depends on usage.

## Setup and updates

- **Configuration:** [Choose your provider and connect your API](skills/jev-browser-use/references/provider-configuration.md). All installation methods share `~/.config/jev-browser-use/config.json`.
- **npx updates:** `npx skills update jev-browser-use`.
- **Plugin updates:** refresh with `codex plugin marketplace upgrade jev-browser-use`, reinstall with `codex plugin add jev-browser-use@jev-browser-use`, then restart Codex.
- **Manual updates:** pull the repository and run `node scripts/install.mjs --no-config`.

Browser workflows were exercised on macOS. Page text goes to your selected provider; only delegate data you authorize it to process. Keep credentials and private page content out of public issues. See the [full Skill](skills/jev-browser-use/SKILL.md) for runtime requirements and handoffs.

## Official guides

[Jev introduction](https://docs.typesafe.ai/introduction) · [Jev API quick start](https://docs.typesafe.ai/introduction/quickstart) · [Codex plugins](https://developers.openai.com/plugins/build/plugins) · [Skills CLI](https://github.com/vercel-labs/skills)

Also worth exploring: [Browser Use’s Jev Ultrafast](https://github.com/browser-use/jev-ultrafast), a standalone browser-agent project using Jev.

[MIT licensed](LICENSE). An independent integration, not an official OpenAI or TypeSafe product.

## Star history

If this saves you a few hundred clicks, give it a star.

<a href="https://www.star-history.com/?repos=wy-coliney%2Fjev-browser-use&amp;type=date&amp;legend=bottom-right">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/chart?repos=wy-coliney/jev-browser-use&amp;type=date&amp;theme=dark&amp;legend=bottom-right" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/chart?repos=wy-coliney/jev-browser-use&amp;type=date&amp;legend=bottom-right" />
    <img alt="Star History Chart" src="https://api.star-history.com/chart?repos=wy-coliney/jev-browser-use&amp;type=date&amp;legend=bottom-right" />
  </picture>
</a>
