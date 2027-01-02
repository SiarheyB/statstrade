import { describe, expect, it, vi } from "vitest";
import { refreshHistory } from "../history";

const db = vi.hoisted(() => ({
  mfeHistory: { findMany: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
  trade: { updateMany: vi.fn() },
  analyze: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: { ...db, $transaction: (fn: (tx: typeof db) => unknown) => fn(db) } }));
vi.mock("../mfe", () => ({ analyzeClosedTrade: db.analyze }));

describe("historical metrics", () => {
  it("only replaces verified values and guards concurrent refreshes", async () => {
    const mfeAt = new Date(500);
    db.mfeHistory.findMany.mockResolvedValueOnce(["valid", "missing", "rebuilt", "busy"].map(id => ({
      trade: { id, mfeAt },
    }))).mockResolvedValue([]);
    db.analyze.mockResolvedValueOnce({ result: { mfePct: 5 } })
      .mockResolvedValueOnce({ reason: "incomplete" }).mockResolvedValue({ result: { mfePct: 2 } });
    db.mfeHistory.updateMany.mockImplementation(({ where }) => ({ count: Number(where.tradeId !== "busy") }));
    db.trade.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await refreshHistory();
    expect(db.trade.updateMany).toHaveBeenCalledTimes(2);
    expect(db.trade.updateMany).toHaveBeenCalledWith({
      where: { id: "valid", mfeAt }, data: { mfePct: 5, mfeAttempts: 0, mfeAt: expect.any(Date) },
    });
    expect(db.mfeHistory.updateMany).toHaveBeenCalledWith({
      where: { tradeId: "missing", status: "pending" }, data: { status: "incomplete" },
    });
    expect(db.mfeHistory.update).toHaveBeenCalledWith({
      where: { tradeId: "rebuilt" }, data: { status: "superseded" },
    });
  });
});
