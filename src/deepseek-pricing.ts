// DeepSeek official API peak/off-peak pricing (Beijing time, UTC+8).
// Peak: weekdays 09:00-12:00 and 14:00-18:00, excluding Chinese statutory
// holidays. All other times are off-peak, priced at half of the peak rate.
// Models.dev publishes the off-peak rates, so peak calls are multiplied by 2.
// Sources:
// https://api-docs.deepseek.com/zh-cn/quick_start/pricing/
// https://www.gov.cn/zhengce/zhengceku/202611/content_7085102.htm (2027)
// Add future years here once the State Council publishes the annual schedule.
const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

const holidayRanges = [
  // 2027
  ["2027-01-01", "2027-01-03"],
  ["2027-02-05", "2027-02-13"],
  ["2027-04-03", "2027-04-05"],
  ["2027-05-01", "2027-05-05"],
  ["2027-06-09", "2027-06-09"],
  ["2027-09-15", "2027-09-15"],
  ["2027-10-01", "2027-10-07"],
] as const;

const holidays = new Set<string>();
for (const [start, end] of holidayRanges) {
  const last = Date.parse(`${end}T00:00:00Z`);
  for (let time = Date.parse(`${start}T00:00:00Z`); time <= last; time += DAY_MS) {
    holidays.add(new Date(time).toISOString().slice(0, 10));
  }
}

export function isDeepSeekPeak(timestamp: number): boolean {
  if (!Number.isFinite(timestamp)) return false;
  const beijing = new Date(timestamp + BEIJING_OFFSET_MS);
  const weekday = beijing.getUTCDay();
  if (weekday === 0 || weekday === 6) return false;
  if (holidays.has(beijing.toISOString().slice(0, 10))) return false;
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes();
  return (minutes >= 9 * 60 && minutes < 12 * 60) ||
    (minutes >= 14 * 60 && minutes < 18 * 60);
}

export function deepseekPeakMultiplier(timestamp: number): number {
  return isDeepSeekPeak(timestamp) ? 2 : 1;
}

export function isDirectDeepSeek(provider: string, model?: { provider?: string; baseUrl?: string }): boolean {
  return provider === "deepseek" || model?.provider === "deepseek" ||
    model?.baseUrl?.toLowerCase().includes("deepseek.com") === true;
}
