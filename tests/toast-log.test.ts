import { describe, expect, it } from "vitest";
import { ToastLog } from "../src/obsidian/toast-log";

describe("ToastLog", () => {
  it("records toasts oldest first, with a fresh array each time", () => {
    const log = new ToastLog();
    const before = log.entries;
    log.record({ label: "Athletics check", total: 17 }, 1000);
    log.record({ label: "Rage", detail: "2 of 3 left" }, 2000);
    expect(log.entries).not.toBe(before);
    expect(log.entries.map((e) => [e.spec.label, e.at])).toEqual([
      ["Athletics check", 1000],
      ["Rage", 2000],
    ]);
    expect(new Set(log.entries.map((e) => e.id)).size).toBe(2);
  });

  it("keeps only the most recent hundred", () => {
    const log = new ToastLog();
    for (let i = 0; i < 130; i++) log.record({ label: `roll ${i}` });
    expect(log.entries).toHaveLength(100);
    expect(log.entries[0].spec.label).toBe("roll 30");
    expect(log.entries[99].spec.label).toBe("roll 129");
  });

  it("tells its listeners about a record and a clear, and stops when unsubscribed", () => {
    const log = new ToastLog();
    let calls = 0;
    const stop = log.subscribe(() => calls++);
    log.record({ label: "Inspiration", detail: "Spent" });
    log.clear();
    log.clear();
    stop();
    log.record({ label: "Rage" });
    expect(calls).toBe(2);
  });
});
