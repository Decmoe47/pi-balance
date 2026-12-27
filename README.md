<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://img.shields.io/badge/pi--balance-⚖️-6C5CE7?style=for-the-badge&logo=data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0MCIgaGVpZ2h0PSI0MCIgdmlld0JveD0iMCAwIDQwIDQwIj48cGF0aCBkPSJNMjAgM0wxIDM3aDM4eiIgZmlsbD0iIzZDQ0NFNyIvPjx0ZXh0IHg9IjIwIiB5PSIyNSIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1zaXplPSIxNCIgZm9udC13ZWlnaHQ9ImJvbGQiIGZpbGw9IiMxRTFDMkIiPuKZrzwvdGV4dD48L3N2Zz4=">
    <img src="https://img.shields.io/badge/pi--balance-⚖️-6C5CE7?style=for-the-badge" alt="pi-balance" height="48">
  </picture>
</p>

<p align="center">
  <strong>Real-time AI Provider Balance for <a href="https://github.com/earendil-works/pi-coding-agent">pi</a> Coding Agent</strong>
  <br>
  <sub>Display your API provider credit balance right in the pi status bar</sub>
</p>

<p align="center">
  <a href="#-features"><img src="https://img.shields.io/badge/Features-📋-6C5CE7?style=flat-square"></a>
  <a href="#-installation"><img src="https://img.shields.io/badge/Installation-📦-00B894?style=flat-square"></a>
  <a href="#-supported-providers"><img src="https://img.shields.io/badge/Providers-🔌-FD79A8?style=flat-square"></a>
  <a href="#-usage"><img src="https://img.shields.io/badge/Usage-🚀-0984E3?style=flat-square"></a>
  <a href="https://www.npmjs.com/package/pi-balance"><img src="https://img.shields.io/npm/v/pi-balance?style=flat-square&color=CB3837"></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/🇨🇳_中文-FADB4A?style=flat-square"></a>
</p>

<p align="center">
  <img src="https://img.dog/file/1779542581467_mzRI9XShNB2pFCVDlx1f8.webp" alt="pi-balance preview" width="600">
</p>

---

## 🍴 Fork Updates

This fork ([Decmoe47/pi-balance](https://github.com/Decmoe47/pi-balance)) builds on the upstream project with the following main additions:

- **NewAPI provider** — automatic detection with account/token balance display, selectable token quota modes (Auto / Always show / Hidden), and configurable query credentials and Base URL.
- **OpenAI OAuth / Codex usage** — shows remaining 5-hour and weekly usage with local reset times, plus optional subscription quota drop (percentage-point change) during a session.
- **Session cost estimates** — optional estimated session cost across all providers/models in the session, including cache reads/writes, per-provider billing multipliers, manual model rates, Models.dev / Pi pricing, and automatic exchange-rate conversion.
- **DeepSeek peak/off-peak pricing** — estimates direct DeepSeek calls using Beijing-time weekday peak hours (excluding Chinese statutory holidays) and off-peak rates.
- **Display settings** — configurable quota separator, session statistics toggles, and persisted balance/display/billing settings across Pi restarts.

## 📋 Features

pi-balance is an **extension** for the [pi coding agent](https://github.com/earendil-works/pi-coding-agent) that automatically fetches and displays your AI provider's API credit balance in the pi **status bar**.

- ✅ **Auto-detects** your currently active model provider
- ✅ **Refreshes during tasks** — updates after each model response and once a minute while a task is running (with delta display ▲▼)
- ✅ **Live updates** on provider/model switch
- ✅ **Multi-provider support** — APIZN, DeepSeek, Moonshot/Kimi, OpenRouter, Sub2Api, OpenAI Codex (and compatible APIs)
- ✅ **Zero configuration for balance APIs** — supported balance APIs work from existing model headers
- ✅ **Graceful fallback** — quietly hides when balance info is unavailable
- ✅ **i18n support** — English and Simplified Chinese, with `/balance lang <zh-CN|en>` command

## 📦 Installation

### Upstream npm release

```bash
pi install npm:pi-balance
```

### Option 2: Install from GitHub

```bash
pi install git:github.com/Decmoe47/pi-balance
```

### Option 3: Local Development

```bash
git clone https://github.com/Decmoe47/pi-balance.git
cd pi-balance
npm install
npm run build
pi install ./
```

### Verify Installation

Restart pi. You should see the balance indicator appear in the status bar once you connect to a supported provider.

## 🔌 Supported Providers

| Provider | Balance Endpoint | Display |
|----------|--------------------------|---------|
| **APIZN (API 智纽)** | `/api/usage/token/`, `/v1/dashboard/billing/{subscription,usage}` | Account balance; explicitly labeled key quota when only that is available |
| **DeepSeek** | `/user/balance` | Balance in the selected currency (CNY or USD) |
| **Moonshot** | `/v1/users/me/balance` | ¥ (CNY) available balance |
| **Kimi Code** | `/v1/usages`, `/usages` | 5-hour and weekly quota remaining, reset countdowns, and enabled booster balance |
| **NewAPI** | `/api/usage/token/`, `/api/user/self` | Account and token balances |
| **Sub2Api** | `/usage` | $ (USD) remaining balance |
| **Compatible APIs** | `/usage`, `/v1/usage` | $ (USD) remaining balance |
| **OpenAI Codex** | ChatGPT Codex usage API / `codex app-server` | 5-hour and weekly usage remaining |
| **OpenRouter** | `/v1/credits` | $ (USD) remaining credits |

> The extension automatically detects which provider you're using based on your current model configuration — no manual setup required.


## 🚀 Usage

Once installed, pi-balance works **completely automatically**:

1. **On session start** — it fetches your balance immediately
2. **On model switch** — it re-fetches for the new provider
3. **During a task** — refreshes immediately after each model response, with an additional query once a minute during generation or long tool calls
4. **After a task** (`agent_end`) — refreshes again for the final balance; updates during and after a run show balance changes (▲▼)

Automatic refreshes run without blocking model responses or tools. The current balance stays visible while a query is pending, overlapping refresh events are combined, and polling stops when the task ends.

The balance is displayed in the **status bar** at the bottom of your pi terminal:

```
DeepSeek: ¥49.87
```

> If the extension cannot determine your balance (e.g., unsupported provider or network issue), the status bar entry is gracefully hidden.

### `/balance` Command

Run `/balance` to open an interactive configuration menu. You can:

- View support status for configured providers
- Expand/collapse providers to toggle display and extra options
- Enable/disable **Sub2Api** sub-providers inline (with auto-discovery)
- Toggle **Codex CLI fallback** on/off
- Refresh the current status immediately

You can also use command arguments directly:

```bash
/balance status
/balance refresh
/balance enable apizn
/balance enable deepseek
/balance disable moonshot
/balance toggle codex
/balance toggle openrouter
/balance toggle sub2api
/balance sub2api               # Open Sub2Api sub-provider menu
/balance sub2api rescan         # Re-scan for new Sub2Api providers
/balance lang zh-CN             # Switch to Simplified Chinese
/balance lang en                # Switch to English
```

### Configuration Notes

Open **`/balance → Display settings`** to change the quota separator (`·`, `/`, `|`, or a custom string) and enable either session statistic. Both statistics are off by default; settings are saved in `~/.pi/agent/pi-balance/config.json` and shared across sessions.

- **Estimated session cost** (`Session: $0.42`) uses token counts saved by Pi, including separate cache reads and writes, across all providers and models used in the session. Under **Billing settings by provider**, set a multiplier (default `1.0`), model rates (USD per million tokens), or a manual conversion rate (balance units per USD). Prices are resolved from manual overrides, the original model maker's [Models.dev](https://models.dev) prices, then Pi model pricing. Direct DeepSeek calls automatically use peak/off-peak pricing in Beijing time: weekdays 09:00–12:00 and 14:00–18:00 (excluding Chinese statutory holidays) are estimated at twice the off-peak rate, while all other times, weekends, and holidays use the off-peak rate. Manual model overrides are treated as fixed prices and do not receive the peak multiplier. The price catalog is cached locally and refreshed when needed after 24 hours. Conversion uses the current provider's published rate, then a manual rate, then automatically fetched public exchange rates (cached locally for 12 hours), and finally falls back to USD. Missing prices are shown as `unknown` rather than as a free session. Estimates are recalculated from the saved usage when prices or settings change.
- **Subscription quota usage** shows the percentage-point drop in each Codex or Kimi Code window, e.g. `5h 54% (-3%)`. The baseline survives `/reload` and session restore. A window reset or a provider/account switch starts a new baseline. Subscription usage is based on account-wide quota changes and may be inaccurate when other sessions or clients are active.

- **APIZN (API 智纽)** is detected from `apizn` / `apizn-*` / `zn` provider IDs or an `apizn.com` host. The current model's API host, path prefix, and auth headers are reused; no separate login is needed. Account quota is preferred when the key permits it, followed by compatible billing endpoints (which follow the site's account/key statistics setting). If only key quota is available, it is labeled `APIZN Key: $…` or `APIZN Key: ∞` (unlimited key, not unlimited account funds). Units and exchange rates come from the site's public `/api/status`; raw quotas are not dollar amounts. Use `/balance enable apizn` or `/balance disable apizn` to toggle display.
- **DeepSeek currencies** are grouped separately. The largest nonzero per-currency balance is shown, with a stable currency-code tie break; zero and negative balances stay visible. Set `PI_BALANCE_CNY_RATE` to a finite positive USD-to-CNY rate (for example, `7.2`) to display a selected USD balance in CNY. Different currencies are never added together.
- **Kimi Code quota** shows the remaining percentage for each available window, for example `Kimi: 5h·56%↺2h30m 7d·80%↺6d`. An enabled booster wallet is shown in CNY with two decimal places. Both `kimi` / `kimi-*` providers and `kimi.com` endpoints are detected; Kimi shares the `moonshot` display toggle. If usage endpoints are unavailable, the standard Moonshot balance endpoint is tried.
- **Provider display toggles** are saved by the `/balance` menu and apply on the next refresh.
- **Custom Sub2Api providers** are discovered from your pi model configuration (`~/.pi/agent/models.json`) and can be enabled/disabled individually from the main menu or `/balance sub2api`. Use `/balance sub2api rescan` after changing model configuration.
- **NewAPI** uses the active model key automatically. Under `/balance → NewAPI → Token quota`, cycle between **Auto** (default, show only a separate finite token quota), **Always show** (include `Token Unlimited` when reported), and **Hidden** (only show the account balance when available). Unrecognized units are shown as raw points. Open `/balance → NewAPI → Query settings` or `/balance newapi` for query credentials. Set the Base URL before the query API key. Add a system access token and user ID for account queries. Changing destinations clears credentials. Model keys never cross origins.
- Overrides are stored in plaintext under `pi-balance/` in the Pi agent directory, scoped to provider and model endpoint, outside session history. Input may be visible on screen.
- **OpenAI OAuth** shows remaining percentages and local reset times. Native `openai` requires `/login openai-codex` in the same account and workspace. The extension matches the app registration before showing shared plan usage. The Codex CLI fallback toggle applies to `openai-codex`.
- In Pi's TUI, the menu stays open and preserves the cursor when expanding providers or changing toggles. Balance requests and Sub2Api discovery run in the background; Esc closes the menu immediately and cancels its scan. Support checks run on open or **Refresh**, not on every toggle. RPC clients retain the standard selection dialogs.
- Dedicated provider balance APIs are tried first; generic Sub2Api `/usage` endpoints are used as a fallback.
- Network requests time out quickly and failures are hidden from the status bar instead of interrupting your session.

## 🧠 How It Works

```
┌─────────────────────────────────────────────────────────────┐
│  pi Coding Agent                                            │
│  ┌───────────────────────────────────────────────────────┐  │
│  │                                                       │  │
│  │  [Chat Interface]                                     │  │
│  │                                                       │  │
│  ├───────────────────────────────────────────────────────┤  │
│  │  Status Bar:  DeepSeek: ¥49.87     ◉ Connected        │  │
│  └───────────────────────────────────────────────────────┘  │
│                                                             │
│  ┌─ Extension: pi-balance ───────────────────────────────┐  │
│  │  session_start  ──►  fetchBalance()  ──►  setStatus() │  │
│  │  model_select   ──►  fetchBalance()  ──►  setStatus() │  │
│  │  agent_start   ────►  start polling every 60s         │  │
│  │  message_end   ────►  refresh after model response    │  │
│  │  agent_end     ────►  stop polling + final refresh    │  │
│  └────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────┘
```

### Events Handled

- **`session_start`** — initial balance fetch when a session begins
- **`model_select`** — re-fetch when you switch models/providers
- **`agent_start`** — refresh immediately and start polling once a minute
- **`message_end`** — refresh after each assistant response; user and tool-result messages do not trigger queries
- **`agent_end`** — stop polling and refresh the final balance
- **`session_shutdown`** — stop polling, abort requests, and clear status

## 🏗️ Project Structure

```
pi-balance/
├── src/
│   ├── index.ts                  # Entry point, commands, lifecycle
│   ├── types.ts                   # Type definitions and constants
│   ├── config.ts                  # Config load/persist/toggle
│   ├── utils.ts                   # Helpers (fetch, JSON, type guards)
│   ├── menu.ts                    # Balance menu state and support checks
│   ├── menu-ui.ts                 # Persistent TUI menu / RPC selection fallback
│   └── providers/
│       ├── types.ts               # BalanceProvider interface
│       ├── registry.ts            # Singleton provider registry
│       ├── apizn.ts               # APIZN account balance / key quota
│       ├── deepseek.ts            # DeepSeek provider
│       ├── moonshot.ts            # Moonshot/Kimi provider
│       ├── openrouter.ts          # OpenRouter provider
│       ├── sub2api.ts             # Sub2Api + auto-discovery
│       └── codex.ts               # OpenAI Codex + CLI fallback
│   └── i18n/
│       ├── index.ts              # t() function + language detection
│       ├── zh-CN.ts              # Chinese translations
│       └── en.ts                 # English translations
├── tests/
│   ├── deepseek.test.ts          # Currency selection and conversion regressions
│   ├── index.test.ts
│   ├── moonshot.test.ts          # Kimi quota parsing, detection, and request fallback
│   └── refresh.test.ts           # Refresh timing, coalescing, and lifecycle regressions
├── LICENSE                       # MIT license
├── README.md                     # English documentation
├── README.zh-CN.md               # Chinese documentation
├── package.json                  # Node.js and pi package manifest
├── tsconfig.build.json           # Build configuration
└── tsconfig.json                 # TypeScript configuration
```

## 🛠️ For Developers

### Type-Checking

```bash
npm run typecheck
```

### Build

```bash
npm run build
```

### Test

```bash
npm test
```

### Publish Checklist

This project publishes through GitHub Actions when a version tag is pushed.

Before publishing, verify the package contents:

```bash
npm pack --dry-run
```

Then create and push a tag that matches `package.json`:

```bash
git tag vX.Y.Z
git push origin vX.Y.Z
```

Before pushing the tag, configure npm Trusted Publishing for this package:

- Publisher: GitHub Actions
- Owner: `DragonYH`
- Repository: `pi-balance`
- Workflow: `release.yml`
- Environment: leave empty unless you add one to the workflow.

### Adding a New Provider

The extension uses a pluggable provider architecture. To add support for a new provider, create a module in `src/providers/` that implements the `BalanceProvider` interface, then import it in `src/index.ts` to trigger auto-registration:

```typescript
// src/providers/yourprovider.ts
import type { BalanceProvider } from "./types.js";
import { registry } from "./registry.js";
import type {
  BalanceResult,
  BalanceConfig,
  FetchContext,
  ProviderSupport,
} from "../types.js";
import { getJson } from "../utils.js";

export const yourProvider: BalanceProvider = {
  key: "yourprovider",
  definition: {
    key: "yourprovider",
    label: "YourProvider",
    color: "#FFD700",
  },

  shouldTry(model, baseUrl) {
    return baseUrl.includes("yourprovider.com");
  },

  async fetchBalance(
    ctx: FetchContext,
    signal?: AbortSignal,
  ): Promise<BalanceResult | undefined> {
    const data = await getJson(`${ctx.baseUrl}/your/endpoint`, ctx.headers, signal);
    const amount = data?.credits_remaining;
    return typeof amount === "number" ? { amount, unit: "$" } : undefined;
  },

  async getSupport(
    ctx: ExtensionContext,
    config: BalanceConfig,
  ): Promise<ProviderSupport> {
    return {
      provider: this.definition,
      configured: true,
      details: ["Configured"],
    };
  },
};

registry.register(yourProvider);
```

Then add one import in `src/index.ts`:

```typescript
import "./providers/yourprovider.js";
```

That's it — the provider auto-registers, appears in the `/balance` menu, and participates in balance fetching. No other code changes needed.

## 📄 License

[MIT](./LICENSE)

---

<p align="center">
  <sub>Fork maintained at <a href="https://github.com/Decmoe47/pi-balance">Decmoe47/pi-balance</a> · Built for the <a href="https://github.com/earendil-works/pi-coding-agent">pi coding agent</a> ecosystem</sub>
  <br>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/🇨🇳_阅读中文版本-FFD700?style=for-the-badge"></a>
</p>
