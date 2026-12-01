import { describe, expect, it, vi } from "vitest";

import { pushDevSchema } from "./pushDevSchema.js";

describe("pushDevSchema", () => {
  it("should retry the schema check after a failed push", async () => {
    const pushSchema = vi.fn().mockRejectedValue(new Error("An explicit migration is required"));
    const adapter = {
      payload: { config: { localization: false } },
      rawTables: { requiresMigration: { columns: {} } },
      requireDrizzleKit: () => ({ pushSchema }),
    };

    await expect(pushDevSchema(adapter as never)).rejects.toThrow(
      "An explicit migration is required",
    );
    await expect(pushDevSchema(adapter as never)).rejects.toThrow(
      "An explicit migration is required",
    );
    expect(pushSchema).toHaveBeenCalledTimes(2);
  });

  it("should retry after applying the generated schema fails", async () => {
    const apply = vi.fn().mockRejectedValue(new Error("Schema application failed"));
    const pushSchema = vi.fn().mockResolvedValue({ apply, hasDataLoss: false, warnings: [] });
    const adapter = {
      payload: { config: { localization: false } },
      rawTables: { cannotApply: { columns: {} } },
      requireDrizzleKit: () => ({ pushSchema }),
    };

    await expect(pushDevSchema(adapter as never)).rejects.toThrow("Schema application failed");
    await expect(pushDevSchema(adapter as never)).rejects.toThrow("Schema application failed");
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it("should recheck a previous schema after a partially applied push fails", async () => {
    const schemaA = { revertAfterFailedApply: { columns: {} } };
    const schemaB = { ...schemaA, addedTable: { columns: {} } };
    const applyError = new Error("A later schema statement failed");
    let databaseSchema = "A";
    const apply = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockImplementationOnce(() => {
        databaseSchema = "partially applied B";
        return Promise.reject(applyError);
      })
      .mockImplementationOnce(() => {
        databaseSchema = "A";
        return Promise.resolve();
      });
    const pushSchema = vi.fn().mockResolvedValue({ apply, hasDataLoss: false, warnings: [] });
    const adapter = {
      execute: vi.fn().mockResolvedValue({ rows: [{ name: "dev" }] }),
      payload: { config: { localization: false } },
      rawTables: schemaA,
      requireDrizzleKit: () => ({ pushSchema }),
    };

    await pushDevSchema(adapter as never);
    adapter.rawTables = schemaB;
    await expect(pushDevSchema(adapter as never)).rejects.toBe(applyError);
    expect(databaseSchema).toBe("partially applied B");

    adapter.rawTables = schemaA;
    await pushDevSchema(adapter as never);

    expect(pushSchema).toHaveBeenCalledTimes(3);
    expect(apply).toHaveBeenCalledTimes(3);
    expect(databaseSchema).toBe("A");

    await pushDevSchema(adapter as never);
    expect(pushSchema).toHaveBeenCalledTimes(3);
  });
});
