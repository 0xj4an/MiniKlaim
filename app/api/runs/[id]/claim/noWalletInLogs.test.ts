import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// B109: claim and run-label log lines carry the run id, never the wallet. The
// wallet is one join away (runs.user_address), and log.error lines reach Sentry.
const FILES = [
  "app/api/runs/[id]/claim/route.ts",
  "lib/runs/labelRun.ts",
  "lib/drops/detect.ts",
];

/** The text of every log.<level>( ... ) call, up to its closing parenthesis. */
function logCalls(source: string): string[] {
  const calls: string[] = [];
  const re = /log\.(?:debug|info|warn|error)\(/g;
  for (let m = re.exec(source); m; m = re.exec(source)) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < source.length && depth > 0) {
      if (source[i] === "(") depth++;
      else if (source[i] === ")") depth--;
      i++;
    }
    calls.push(source.slice(m.index, i));
  }
  return calls;
}

describe("claim logs (B109)", () => {
  for (const file of FILES) {
    it(`${file} logs no wallet`, () => {
      const calls = logCalls(readFileSync(join(process.cwd(), file), "utf8"));
      expect(calls.length).toBeGreaterThan(0);
      for (const call of calls) {
        expect(call).not.toMatch(
          /userAddress|\bplayer\b\s*[:,}]|\baddress\b\s*[:,}]/,
        );
      }
    });
  }
});
