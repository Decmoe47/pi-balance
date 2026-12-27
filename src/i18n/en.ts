/**
 * English translation dictionary
 */
const en: Record<string, string> = {
  newapi_settings: "Query settings",
  newapi_token_display: "Token quota",
  newapi_token_auto: "Auto",
  newapi_token_always: "Always show",
  newapi_token_hidden: "Hidden",
  newapi_access: "System access token",
  newapi_user: "User ID",
  newapi_clear: "Clear overrides",
  newapi_invalid: "Invalid value",
  codex_login: "Sign in to openai-codex with the same account and workspace",
  // ── Notifications ──
  balance_refreshed: "Balance status refreshed",
  sub2api_cache_cleared: "Sub2Api probe cache cleared, will rescan",
  unknown_provider: "Unknown provider: {name}",
  provider_enabled: "{label} display enabled",
  provider_disabled: "{label} display disabled",
  provider_toggled: "{label} display {status}",

  // ── Language switching ──
  lang_switched_zh: "Switched to Simplified Chinese",
  lang_switched_en: "Switched to English",
  lang_unsupported: "Unsupported language: {name}. Available: zh-CN, en",

  // ── Status keywords ──
  status_enabled: "enabled",
  status_disabled: "disabled",
  status_available: "available",
  status_not_ready: "not ready",

  // ── Menu ──
  menu_refresh: "Refresh",
  menu_back: "Back",
  menu_display: "Display",
  menu_checking: "checking",
  menu_scanning: "Scanning providers… (select to restart)",
  menu_rescan: "Rescan providers",
  menu_hint: "↑/↓ move · Enter select/toggle · Esc close",
  display_settings: "Display settings",
  display_separator: "Quota separator",
  display_custom: "Custom separator",
  display_session_cost: "Show estimated session cost",
  display_subscription_usage: "Show subscription quota usage",
  display_subscription_note: "About subscription usage accuracy",
  display_billing: "Billing settings by provider",
  display_billing_provider: "Select provider",
  display_multiplier: "Billing multiplier",
  display_fx: "Manual currency conversion",
  display_fx_unit: "Balance currency code or unit (e.g. CNY)",
  display_fx_value: "{unit} per USD (blank to remove)",
  display_prices: "Model price overrides",
  display_prices_input: "USD per 1M tokens: input, output, cache read, cache write (blank to remove)",
  display_invalid: "Invalid value",
  session_cost: "Session",
  session_cost_unknown: "unknown",

  // ── Provider descriptions ──
  desc_apizn: "APIZN account balance / API key quota",
  desc_deepseek: "DeepSeek /user/balance balance",
  desc_moonshot: "Moonshot balance / Kimi Code quota",
  desc_openrouter: "OpenRouter /credits remaining credits",
  desc_sub2api: "Sub2Api /usage remaining quota",
  desc_codex: "OpenAI Codex ChatGPT subscription usage",

  // ── Provider support details ──
  support_model_found: "Found {provider} model",
  support_model_not_found: "No {provider} model found",
  support_auth_available: "{provider} auth available",
  support_auth_unavailable: "{provider} auth unavailable",

  // ── Sub2Api support details ──
  support_sub2api_compat: "Compatible API will try /usage and /v1/usage on current model baseUrl",
  support_sub2api_auth_available: "At least one model auth available",
  support_sub2api_no_auth: "No available model auth found",

  // ── Codex support details ──
  support_codex_fallback_on: "Will reuse Pi Codex subscription auth, fallback to codex app-server if needed",
  support_codex_fallback_off: "Will only reuse Pi Codex subscription auth; codex app-server fallback disabled",

  // ── Codex menu ──
  codex_no_credits: "no credits",
  codex_unlimited: "unlimited",
  codex_credits: "credits",
  codex_cli_fallback: "CLI fallback",
};

export default en;
