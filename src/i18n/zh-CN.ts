/**
 * 简体中文翻译字典
 */
const zhCN: Record<string, string> = {
  newapi_settings: "查询设置",
  newapi_token_display: "令牌额度",
  newapi_token_auto: "自动",
  newapi_token_always: "始终显示",
  newapi_token_hidden: "隐藏",
  newapi_access: "系统访问令牌",
  newapi_user: "用户 ID",
  newapi_clear: "清除查询配置",
  newapi_invalid: "输入无效",
  codex_login: "请用同一账号和工作区登录 openai-codex",
  // ── 通知 ──
  balance_refreshed: "余额状态已刷新",
  sub2api_cache_cleared: "Sub2Api provider 探测缓存已清空，将重新扫描",
  unknown_provider: '未知 provider：{name}',
  provider_enabled: "{label} 显示已开启",
  provider_disabled: "{label} 显示已关闭",
  provider_toggled: "{label} 显示已{status}",

  // ── 语言切换 ──
  lang_switched_zh: "语言已切换为简体中文",
  lang_switched_en: "语言已切换为 English",
  lang_unsupported: "不支持的语言：{name}。可用选项：zh-CN, en",

  // ── 状态关键词 ──
  status_enabled: "开启",
  status_disabled: "关闭",
  status_available: "可用",
  status_not_ready: "未就绪",

  // ── 菜单 ──
  menu_refresh: "刷新",
  menu_back: "返回",
  menu_display: "显示",
  menu_checking: "检查中",
  menu_scanning: "正在扫描 provider…（选择可重新扫描）",
  menu_rescan: "重新扫描 provider",
  menu_hint: "↑/↓ 移动 · Enter 选择/切换 · Esc 关闭",
  display_settings: "显示设置",
  display_separator: "额度分隔符",
  display_custom: "自定义分隔符",
  display_session_cost: "显示会话估算费用",
  display_subscription_usage: "显示订阅额度消耗",
  display_subscription_note: "关于订阅统计准确性",
  display_billing: "按 Provider 设置计费",
  display_billing_provider: "选择 Provider",
  display_multiplier: "计费倍率",
  display_fx: "手动设置货币换算",
  display_fx_unit: "余额币种代码或单位（例如 CNY）",
  display_fx_value: "每美元对应的 {unit} 数量（留空删除）",
  display_prices: "覆盖模型价格",
  display_prices_input: "美元/百万 Token：输入, 输出, 缓存读取, 缓存写入（留空删除）",
  display_invalid: "输入的值无效",
  session_cost: "会话",
  session_cost_unknown: "未知",

  // ── Provider 描述 ──
  desc_apizn: "APIZN（API 智纽）账户余额 / API Key 额度",
  desc_deepseek: "DeepSeek /user/balance 余额",
  desc_moonshot: "Moonshot 余额 / Kimi Code 额度",
  desc_openrouter: "OpenRouter /credits 剩余额度",
  desc_sub2api: "Sub2Api /usage 剩余额度",
  desc_codex: "OpenAI Codex ChatGPT 订阅用量",

  // ── Provider 支持详情 ──
  support_model_found: "已发现 {provider} 模型",
  support_model_not_found: "未发现 {provider} 模型",
  support_auth_available: "{provider} 认证可用",
  support_auth_unavailable: "{provider} 认证不可用",

  // ── Sub2Api 支持详情 ──
  support_sub2api_compat: "兼容 API 会在当前模型 baseUrl 上尝试 /usage 与 /v1/usage",
  support_sub2api_auth_available: "至少一个模型认证可用",
  support_sub2api_no_auth: "未发现可用模型认证",

  // ── Codex 支持详情 ──
  support_codex_fallback_on: "会优先复用 Pi 的 Codex 订阅认证，必要时回退到 codex app-server",
  support_codex_fallback_off: "会仅复用 Pi 的 Codex 订阅认证；codex app-server 回退已关闭",

  // ── Codex 菜单 ──
  codex_no_credits: "no credits",
  codex_unlimited: "unlimited",
  codex_credits: "credits",
  codex_cli_fallback: "CLI fallback",
};

export default zhCN;
