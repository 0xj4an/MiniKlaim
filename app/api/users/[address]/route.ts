import { eq, inArray, max } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { runs, users } from "@/lib/db/schema";
import { msFromEnv, TIMED_OUT, withDeadline } from "@/lib/deadline";
import { createLogger } from "@/lib/logger";
import { getChain, parseChainKey } from "@/lib/onchain/chains";
import { addressesForPlayer, usernameForAddress } from "@/lib/players";
import { userRead } from "@/lib/profile/userReadCache";
import { inviteCodeOpen } from "@/lib/referralCode";

const log = createLogger("api:users:address");

type UserAnswer = {
  user: {
    address: string;
    username: string | null;
    createdAt: unknown;
    lastRunAt: string | null;
    /** Offer the invite code field (lib/referralCode.ts inviteCodeOpen). */
    inviteCodeOpen: boolean;
  } | null;
};

export const dynamic = "force-dynamic";

/**
 * The most this route holds a request (B084). On 22 Dec 2026 09:48Z it took
 * up to 80 s while the database was stalled. Past this it answers 503 with
 * no `user` field, which the client retries and never reads as "no player".
 */
const routeBudgetMs = () => msFromEnv("USER_ROUTE_BUDGET_MS", 8_000);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ address: string }> },
) {
  const { address } = await params;
  const lower = address.toLowerCase();
  const chainId = getChain(
    parseChainKey(new URL(request.url).searchParams.get("chain")),
  ).chainId;
  const answer = await withDeadline(userRead(lower, chainId, build), routeBudgetMs());
  if (answer === TIMED_OUT) {
    log.warn("user read over budget", { budgetMs: routeBudgetMs() });
    return NextResponse.json(
      { error: "slow, try again" },
      { status: 503, headers: { "Retry-After": "3" } },
    );
  }
  return NextResponse.json(answer);
}

async function build(lower: string, chainId: number): Promise<UserAnswer> {
  const [u] = await db
    .select({ username: users.username, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.address, lower))
    .limit(1);

  // Shared username resolves across linked wallets (e.g. Soneium inherits Celo).
  const sharedName = await usernameForAddress(lower, chainId);
  const username = sharedName ?? u?.username ?? null;

  if (!u && sharedName === null) {
    return { user: null };
  }

  const linked = await addressesForPlayer(lower);
  const [last] = await db
    .select({ at: max(runs.startedAt) })
    .from(runs)
    .where(inArray(runs.userAddress, linked));
  const lastRunAt = last?.at ? new Date(last.at).toISOString() : null;
  const codeOpen = await inviteCodeOpen(db, lower);

  return {
    user: {
      address: lower,
      username,
      createdAt: u?.createdAt ?? new Date().toISOString(),
      lastRunAt,
      inviteCodeOpen: codeOpen,
    },
  };
}
