import { describe, expect, it } from "vitest";
import { silentLogger } from "../logger";
import { createTickEndpoint } from "./tick-endpoint";

function setup(cronSecret: string, runTick: () => Promise<unknown> = async () => "done") {
  const calls = { ticks: 0 };
  const background: Promise<unknown>[] = [];
  const handle = createTickEndpoint({
    cronSecret,
    runTick: () => {
      calls.ticks += 1;
      return runTick();
    },
    waitUntil: (work) => void background.push(work),
    log: silentLogger,
  });
  const call = (authorization?: string) =>
    handle(new Request("https://land-finder.test/api/tick", { headers: authorization ? { authorization } : {} }));
  return { call, calls, background };
}

describe("tick endpoint", () => {
  it("answers 401 and starts nothing without the right bearer secret", async () => {
    const { call, calls, background } = setup("s3cret-value");
    for (const header of [undefined, "Bearer wrong", "s3cret-value", "Basic s3cret-value", "Bearer s3cret-value-and-more"]) {
      const res = call(header);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    expect(calls.ticks).toBe(0);
    expect(background).toHaveLength(0);
  });

  it("rejects every request while no secret is configured", () => {
    const { call, calls } = setup("");
    expect(call().status).toBe(401);
    expect(call("Bearer ").status).toBe(401);
    expect(call("Bearer undefined").status).toBe(401);
    expect(calls.ticks).toBe(0);
  });

  it("answers 202 before the tick has finished and hands the work to waitUntil", async () => {
    let finish: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => (finish = resolve));
    const { call, calls, background } = setup("s3cret-value", () => pending);
    const res = call("Bearer s3cret-value");
    expect(res.status).toBe(202);
    expect(await res.json()).toEqual({ accepted: true });
    expect(calls.ticks).toBe(1);
    expect(background).toHaveLength(1);
    finish("done");
    await expect(background[0]).resolves.toBeUndefined();
  });

  it("keeps a failing tick from rejecting the background promise", async () => {
    const { call, background } = setup("s3cret-value", async () => {
      throw new Error("database is down");
    });
    expect(call("Bearer s3cret-value").status).toBe(202);
    await expect(background[0]).resolves.toBeUndefined();
  });
});
