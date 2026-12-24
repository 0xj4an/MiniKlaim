import { describe, expect, it } from "vitest";
import { processShared } from "./processShared";

describe("processShared", () => {
  it("hands every caller the same instance for a name, made once", () => {
    let made = 0;
    const make = () => ({ n: ++made });
    const a = processShared("test.processShared.a", make);
    const b = processShared("test.processShared.a", make);
    expect(b).toBe(a);
    expect(made).toBe(1);
    expect(processShared("test.processShared.b", make)).not.toBe(a);
  });
});
