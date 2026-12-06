import assert from "node:assert/strict";
import test from "node:test";
import { collectHistoryPages } from "../src/lib/historyPagination.ts";

test("collects records beyond the first page, including a full final page", async () => {
  const records = Array.from({ length: 1000 }, (_, i) => i);
  const result = await collectHistoryPages(async (offset, size) =>
    records.slice(offset, offset + size)
  );
  assert.deepEqual(result, records);
});

test("propagates errors instead of returning partial history", async () => {
  await assert.rejects(
    collectHistoryPages(async (offset) => {
      if (offset > 0) throw new Error("database unavailable");
      return Array.from({ length: 500 }, (_, i) => i);
    }),
    /database unavailable/
  );
});
