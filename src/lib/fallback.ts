import { execFile } from "node:child_process";
import { promisify } from "node:util";

const ENABLED = ["1", "true"].includes(process.env.S0NDER_API_FALLBACK?.trim().toLowerCase() ?? "");

// With any of these, Claude does not run on the plan's own login, or not at
// Anthropic. The Console token must never go to somebody else's server.
const ELSEWHERE = Object.keys(process.env).some(
  (name) =>
    process.env[name] &&
    (/^CLAUDE_CODE_USE_/.test(name) ||
      ["ANTHROPIC_BASE_URL", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_CUSTOM_HEADERS", "ANTHROPIC_UNIX_SOCKET"].includes(name)),
);

/**
 * Claude Max, Ultra and Team plans include monthly API credits in a linked
 * Claude Console organization. With S0NDER_API_FALLBACK=1, eltyp00r goes on with
 * those while the plan's own limit is reached. Off by default: once included
 * credits are used up, a Console organization can bill what it uses.
 */
export function fallbackAllowed(): boolean {
  return ENABLED && !ELSEWHERE;
}

/**
 * A short-lived token of the Console login the `ant` CLI keeps. `ant` renews
 * it when it has run out. Null when `ant` is missing or needs `ant auth login`.
 * It goes into the environment of the Claude process and is never stored or shown.
 */
export async function consoleToken(): Promise<string | null> {
  try {
    const { stdout } = await promisify(execFile)("ant", ["auth", "print-credentials", "--access-token"], { timeout: 20_000 });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}
