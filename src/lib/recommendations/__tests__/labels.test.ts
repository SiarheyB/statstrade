import { describe, it, expect } from "vitest";
import { directionLabel, levelTypeLabel, signalLabel, rejectReasonLabel, REJECT_REASON_LABELS, LEVEL_TYPE_LABELS, SIGNAL_LABELS, BIAS_2B_SIGNAL_LABELS } from "../labels";

describe("levelTypeLabel", () => {
  it("translates known level types", () => {
    expect(levelTypeLabel("break_point")).toBe("точка излома тренда");
    expect(levelTypeLabel("mirror")).toBe("зеркальный");
  });

  it("falls back to the raw key for unknown types", () => {
    expect(levelTypeLabel("unknown_type")).toBe("unknown_type");
  });
});

describe("directionLabel", () => {
  it("translates trade sides and tolerates a missing direction", () => {
    expect(directionLabel("long")).toBe("лонг");
    expect(directionLabel("short")).toBe("шорт");
    expect(directionLabel(null)).toBe("");
  });
});

describe("signalLabel", () => {
  it("translates known signal keys", () => {
    expect(signalLabel("close_near_level")).toBe("закрытие дня близко к уровню");
    expect(signalLabel("near_retest")).toBe("недавний ретест уровня");
  });

  it("falls back to the raw key for unknown signals", () => {
    expect(signalLabel("some_new_signal")).toBe("some_new_signal");
  });
});

it("provides English wording for all known level, signal and rejection keys", () => {
  for (const [key, russian] of Object.entries(LEVEL_TYPE_LABELS)) {
    const english = levelTypeLabel(key, true);
    expect(english).not.toBe(russian);
    if (key !== "gap") expect(english).not.toBe(key);
  }
  for (const key of Object.keys({ ...SIGNAL_LABELS, ...BIAS_2B_SIGNAL_LABELS })) expect(signalLabel(key, true)).not.toBe(key);
  for (const key of Object.keys(REJECT_REASON_LABELS)) expect(rejectReasonLabel(key, true)).not.toBe(key);
  expect(rejectReasonLabel("blocked_path")).toBe("на пути есть другие уровни");
  expect(rejectReasonLabel("some_new_reason", true)).toBe("some_new_reason");
});
