import { describe, expect, it } from "vitest";
import { SerialWriteQueue } from "../src/infrastructure/writeQueue";
describe("cola de persistencia", () => {
  it("serializa las operaciones aunque la primera sea lenta", async () => {
    const queue = new SerialWriteQueue();
    const order: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = queue.run(async () => { order.push("first-start"); await gate; order.push("first-end"); });
    const second = queue.run(async () => { order.push("second"); });
    await Promise.resolve();
    expect(order).toEqual(["first-start"]);
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first-start", "first-end", "second"]);
  });
  it("permite reintentar después de un fallo", async () => {
    const queue = new SerialWriteQueue();
    const first = queue.run(async () => { throw new Error("synthetic failure"); });
    const second = queue.run(async () => "ok");
    await expect(first).rejects.toThrow("synthetic failure");
    await expect(second).resolves.toBe("ok");
  });
});
