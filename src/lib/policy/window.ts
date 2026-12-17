export type WindowStatus = "open" | "closed" | "upcoming" | "always" | "byNotice";

export interface Period {
  start: string;
  end: string;
  startTime?: string;
  endTime?: string;
}

export interface PolicyWindow extends Partial<Period> {
  kind: "always" | "fixed" | "byNotice";
  lastPeriod: Period | null;
  nextExpected: { text: string; estimated: boolean } | null;
  currentNotice?: Period;
}

// Korean time, "YYYY-MM-DD" and "HH:MM".
export interface Now {
  date: string;
  time: string;
}

// `meetsNotice`: the person meets both the policy and the open notice. Only then is a notice "open".
export function judgeWindow(window: PolicyWindow, now: Now, meetsNotice = false): WindowStatus {
  if (window.kind === "always") return "always";
  if (window.kind === "byNotice") {
    const isOpen = window.currentNotice && judgePeriod(window.currentNotice, now) === "open";
    return isOpen && meetsNotice ? "open" : "byNotice";
  }
  const { start, end, startTime, endTime } = window;
  const period = start && end ? { start, end, startTime, endTime } : window.lastPeriod;
  if (!period) throw new Error("A fixed window needs a period");
  return judgePeriod(period, now);
}

export function canApplyNow(status: WindowStatus): boolean {
  return status === "open" || status === "always";
}

function judgePeriod({ start, end, startTime = "00:00", endTime = "24:00" }: Period, { date, time }: Now) {
  const now = `${date} ${time}`;
  if (now < `${start} ${startTime}`) return "upcoming";
  return now < `${end} ${endTime}` ? "open" : "closed";
}
