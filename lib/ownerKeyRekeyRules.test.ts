import { keccak256, toBytes } from "viem";
import { describe, expect, it } from "vitest";
import {
  hashRekeySecret,
  isSecretHash,
  REKEY_CLOCK_SKEW_MS,
  rekeyPayload,
  rekeySecretMatches,
  rekeyTxMiss,
} from "@/lib/ownerKeyRekeyRules";

const WALLET = "0x00000000000000000000000000000000000000a1";
const OTHER = "0x00000000000000000000000000000000000000b2";
const VERIFIER = "0x10e72ba8f90945dec16f6e451da4cb2e25dd429b";
const CHALLENGE = "5b0f6f7e-4a2b-4c1d-9e8f-0123456789ab";
const CREATED = new Date("2026-12-22T10:00:00Z");
const EXPIRES = new Date("2026-12-22T10:10:00Z");

function args(over: Partial<Parameters<typeof rekeyTxMiss>[0]> = {}) {
  return {
    receiptStatus: "success" as const,
    tx: {
      from: WALLET.toUpperCase().replace("0X", "0x"),
      to: VERIFIER,
      input: rekeyPayload(42220, WALLET, CHALLENGE),
      value: BigInt(0),
      chainId: 42220,
    },
    blockTimeMs: CREATED.getTime() + 30_000,
    chainId: 42220,
    address: WALLET,
    challengeId: CHALLENGE,
    challengeCreatedAt: CREATED,
    challengeExpiresAt: EXPIRES,
    verifiers: [VERIFIER],
    ...over,
  };
}

describe("rekeyPayload", () => {
  it("binds chain, wallet and challenge", () => {
    const base = rekeyPayload(42220, WALLET, CHALLENGE);
    expect(rekeyPayload(11142220, WALLET, CHALLENGE)).not.toBe(base);
    expect(rekeyPayload(42220, OTHER, CHALLENGE)).not.toBe(base);
    expect(rekeyPayload(42220, WALLET, "00000000-0000-0000-0000-000000000000")).not.toBe(base);
    expect(rekeyPayload(42220, WALLET.toUpperCase().replace("0X", "0x"), CHALLENGE)).toBe(base);
  });
});

describe("rekeyTxMiss", () => {
  it("accepts the challenge's tx, with an attribution suffix", () => {
    expect(rekeyTxMiss(args())).toBeNull();
    const a = args();
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, input: `${a.tx.input}0000beef8021` } })).toBeNull();
  });

  it("refuses a reverted tx", () => {
    expect(rekeyTxMiss(args({ receiptStatus: "reverted" }))).toBe("tx-failed");
  });

  it("refuses a tx sent by another wallet", () => {
    const a = args();
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, from: OTHER } })).toBe("tx-wrong-sender");
  });

  it("refuses a tx to another address", () => {
    const a = args();
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, to: OTHER } })).toBe("tx-not-verifier");
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, to: null } })).toBe("tx-not-verifier");
  });

  it("refuses a tx on another chain", () => {
    const a = args();
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, chainId: 1868 } })).toBe("tx-wrong-chain");
  });

  it("refuses a tx that carries value", () => {
    const a = args();
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, value: BigInt(1) } })).toBe("tx-not-zero");
  });

  it("refuses a tx for another challenge or another wallet", () => {
    const a = args();
    const otherChallenge = rekeyPayload(42220, WALLET, "00000000-0000-0000-0000-000000000000");
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, input: otherChallenge } })).toBe("tx-wrong-data");
    const otherWallet = rekeyPayload(42220, OTHER, CHALLENGE);
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, input: otherWallet } })).toBe("tx-wrong-data");
  });

  it("does not take a link tx as a re-key", () => {
    const a = args();
    const linkTx = keccak256(toBytes("TESTLNK1"));
    expect(rekeyTxMiss({ ...a, tx: { ...a.tx, input: linkTx } })).toBe("tx-wrong-data");
  });

  it("refuses a tx mined before the challenge or after it expired", () => {
    expect(
      rekeyTxMiss(args({ blockTimeMs: CREATED.getTime() - REKEY_CLOCK_SKEW_MS - 1 })),
    ).toBe("tx-too-early");
    expect(rekeyTxMiss(args({ blockTimeMs: CREATED.getTime() - 30_000 }))).toBeNull();
    expect(
      rekeyTxMiss(args({ blockTimeMs: EXPIRES.getTime() + REKEY_CLOCK_SKEW_MS + 1 })),
    ).toBe("tx-too-late");
  });
});

describe("rekey secret", () => {
  const secret = "a".repeat(43);
  it("matches only the secret behind the stored hash", () => {
    const stored = hashRekeySecret(secret);
    expect(isSecretHash(stored)).toBe(true);
    expect(rekeySecretMatches(stored, secret)).toBe(true);
    expect(rekeySecretMatches(stored, "b".repeat(43))).toBe(false);
    expect(rekeySecretMatches(stored, stored)).toBe(false);
  });

  it("refuses a missing or short secret", () => {
    const stored = hashRekeySecret(secret);
    expect(rekeySecretMatches(stored, undefined)).toBe(false);
    expect(rekeySecretMatches(stored, "short")).toBe(false);
  });

  it("accepts only 64 lowercase hex as a secret hash", () => {
    expect(isSecretHash("A".repeat(64))).toBe(false);
    expect(isSecretHash("a".repeat(63))).toBe(false);
    expect(isSecretHash(42)).toBe(false);
  });
});
