import { afterEach, describe, expect, it, vi } from "vitest";

// Well-known Anvil test keys: never funded anywhere real.
const PRIMARY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const PRIMARY_ADDR = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const FALLBACK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const FALLBACK_ADDR = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";

type Mod = typeof import("./signer");

async function fresh(env: Record<string, string | undefined>): Promise<Mod> {
  vi.resetModules();
  vi.unstubAllEnvs();
  for (const name of [
    "SERVER_SIGNER_PRIVATE_KEY",
    "SERVER_SIGNER_FALLBACK_PRIVATE_KEY",
    "SIGNER_ROTATED_AT",
    "CHALLENGE_DEPOSIT_ADDRESS",
  ]) {
    vi.stubEnv(name, env[name] ?? "");
  }
  return import("./signer");
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("signer keys", () => {
  it("has only the primary without a fallback", async () => {
    const m = await fresh({ SERVER_SIGNER_PRIVATE_KEY: PRIMARY });
    expect(m.signerAddresses()).toEqual([PRIMARY_ADDR]);
    expect(m.getFallbackSignerKey()).toBeNull();
  });

  it("lists the primary first, then the fallback", async () => {
    const m = await fresh({ SERVER_SIGNER_PRIVATE_KEY: PRIMARY, SERVER_SIGNER_FALLBACK_PRIVATE_KEY: FALLBACK });
    expect(m.signerAddresses()).toEqual([PRIMARY_ADDR, FALLBACK_ADDR]);
  });

  it("ignores a fallback equal to the primary or badly formed", async () => {
    let m = await fresh({ SERVER_SIGNER_PRIVATE_KEY: PRIMARY, SERVER_SIGNER_FALLBACK_PRIVATE_KEY: PRIMARY });
    expect(m.signerKeys()).toEqual([PRIMARY]);
    m = await fresh({ SERVER_SIGNER_PRIVATE_KEY: PRIMARY, SERVER_SIGNER_FALLBACK_PRIVATE_KEY: "0x1234" });
    expect(m.signerKeys()).toEqual([PRIMARY]);
  });

  it("finds the key behind an address, in any case", async () => {
    const m = await fresh({ SERVER_SIGNER_PRIVATE_KEY: PRIMARY, SERVER_SIGNER_FALLBACK_PRIVATE_KEY: FALLBACK });
    expect(m.keyForAddress(FALLBACK_ADDR.toLowerCase() as `0x${string}`)).toBe(FALLBACK);
    expect(m.keyForAddress(PRIMARY_ADDR)).toBe(PRIMARY);
    expect(m.keyForAddress("0x0000000000000000000000000000000000000001")).toBeNull();
  });
});

describe("challenge wallet", () => {
  const rotated = "2026-12-05T18:00:00Z";
  const before = new Date("2026-11-28T20:50:44Z");
  const after = new Date("2026-12-06T10:00:00Z");

  it("keeps a challenge made before the rotation on the old wallet, a later one on the new", async () => {
    const m = await fresh({
      SERVER_SIGNER_PRIVATE_KEY: PRIMARY,
      SERVER_SIGNER_FALLBACK_PRIVATE_KEY: FALLBACK,
      SIGNER_ROTATED_AT: rotated,
    });
    expect(m.challengeWalletAddress(before)).toBe(FALLBACK_ADDR);
    expect(m.challengeWalletAddress(after)).toBe(PRIMARY_ADDR);
  });

  it("is the primary without a rotation time or without a fallback", async () => {
    let m = await fresh({ SERVER_SIGNER_PRIVATE_KEY: PRIMARY, SERVER_SIGNER_FALLBACK_PRIVATE_KEY: FALLBACK });
    expect(m.challengeWalletAddress(before)).toBe(PRIMARY_ADDR);
    m = await fresh({ SERVER_SIGNER_PRIVATE_KEY: PRIMARY, SIGNER_ROTATED_AT: rotated });
    expect(m.challengeWalletAddress(before)).toBe(PRIMARY_ADDR);
  });

  it("lets CHALLENGE_DEPOSIT_ADDRESS win for every challenge", async () => {
    const m = await fresh({
      SERVER_SIGNER_PRIVATE_KEY: PRIMARY,
      SERVER_SIGNER_FALLBACK_PRIVATE_KEY: FALLBACK,
      SIGNER_ROTATED_AT: rotated,
      CHALLENGE_DEPOSIT_ADDRESS: "0x000000000000000000000000000000000000dEaD",
    });
    expect(m.challengeWalletAddress(before)).toBe("0x000000000000000000000000000000000000dEaD");
    expect(m.challengeWalletAddress(after)).toBe("0x000000000000000000000000000000000000dEaD");
  });

  it("ignores an unreadable rotation time", async () => {
    const m = await fresh({
      SERVER_SIGNER_PRIVATE_KEY: PRIMARY,
      SERVER_SIGNER_FALLBACK_PRIVATE_KEY: FALLBACK,
      SIGNER_ROTATED_AT: "soon",
    });
    expect(m.challengeWalletAddress(before)).toBe(PRIMARY_ADDR);
  });

  it("is null with no signer", async () => {
    const m = await fresh({});
    expect(m.challengeWalletAddress(before)).toBeNull();
  });
});
