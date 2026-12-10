import { createRequire } from "node:module";
import { partnerCron } from "./partner-schedule.ts";

// Use the parser shipped with the host's existing node-schedule dependency; no extra scheduler or timer is started.
const require = createRequire(import.meta.url);
const schedulerRequire = createRequire(require.resolve("node-schedule"));
const parser = schedulerRequire("cron-parser") as { parseExpression(expression: string, options: { currentDate: Date; tz: string }): { prev(): { toDate(): Date } } };

export function scopedPartnerSlotDue(schedule: unknown, now: Date, catchUp: boolean): boolean {
  const previous = parser.parseExpression(partnerCron(schedule), { currentDate: new Date(now.getTime() + 1), tz: "Asia/Shanghai" }).prev().toDate();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" });
  if (day.format(previous) !== day.format(now)) return false;
  const elapsed = now.getTime() - previous.getTime();
  return elapsed >= 0 && (catchUp || elapsed <= 70_000);
}
