import { beforeEach, expect, it, vi } from "vitest";
import { asGuest, asUser, mockPrisma } from "@/lib/__tests__/helpers/routeMocks";
import { PATCH } from "../route";

const rename = (name: string) => PATCH(new Request("https://example.com/api/account/name", {
  method: "PATCH",
  body: JSON.stringify({ name }),
}));

beforeEach(() => {
  vi.clearAllMocks();
  asUser();
});

it("normalizes the profile name and updates only the current user", async () => {
  expect((await rename("  Анна   С-2  ")).status).toBe(200);
  expect(mockPrisma.user.update).toHaveBeenCalledWith({
    where: { id: "u1" },
    data: { name: "Анна С-2" },
  });
});

it("rejects guest and invalid edits without writing", async () => {
  for (const invalid of ["a", "     ", "abc!", "x".repeat(21)]) {
    expect((await rename(invalid)).status).toBe(400);
  }
  asGuest();
  expect((await rename("Анна")).status).toBe(401);
  expect(mockPrisma.user.update).not.toHaveBeenCalled();
});
