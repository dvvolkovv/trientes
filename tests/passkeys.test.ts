import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  challengeFromResponse,
  credentialIdFromResponse,
  defaultPasskeyName,
  parsePasskeyName,
  relyingParty,
} from "@/lib/passkeys/rules";

const cd = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");

describe("passkeys rules", () => {
  it("relying party comes from the public origin", () => {
    expect(relyingParty("https://trientes.org")).toEqual({ rpID: "trientes.org", origin: "https://trientes.org" });
    expect(relyingParty("https://trientes.org/ru/")).toEqual({ rpID: "trientes.org", origin: "https://trientes.org" });
    expect(relyingParty("nonsense").rpID).toBe("trientes.org");
    expect(relyingParty(undefined).rpID).toBe("trientes.org");
  });

  it("names are trimmed and capped, empty is null", () => {
    expect(parsePasskeyName("  my\tiPhone \u0007 ")).toBe("my iPhone");
    expect(parsePasskeyName("   ")).toBeNull();
    expect(parsePasskeyName(5)).toBeNull();
    expect(parsePasskeyName("x".repeat(80))).toHaveLength(40);
  });

  it("default name follows the user agent", () => {
    expect(defaultPasskeyName("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone");
    expect(defaultPasskeyName("Mozilla/5.0 (Linux; Android 15)")).toBe("Android");
    expect(defaultPasskeyName(null)).toBe("Passkey");
  });

  it("challenge is read from clientDataJSON only when well-formed", () => {
    const ch = "A".repeat(43);
    expect(challengeFromResponse({ response: { clientDataJSON: cd({ challenge: ch }) } })).toBe(ch);
    expect(challengeFromResponse({ response: { clientDataJSON: cd({ challenge: "a b" }) } })).toBeNull();
    expect(challengeFromResponse({ response: { clientDataJSON: "%%%" } })).toBeNull();
    expect(challengeFromResponse(null)).toBeNull();
  });

  it("credential id must be base64url", () => {
    expect(credentialIdFromResponse({ id: "abcDEF_-0123456789" })).toBe("abcDEF_-0123456789");
    expect(credentialIdFromResponse({ id: "ab/cd+ef==0123456" })).toBeNull();
    expect(credentialIdFromResponse({})).toBeNull();
  });

  it("passkey sign-in never sets the staff second-factor stamp", () => {
    for (const f of ["src/lib/passkeys/server.ts", "src/app/api/auth/passkey/verify/route.ts"]) {
      expect(readFileSync(f, "utf8")).not.toMatch(/mfaAt/);
    }
  });

  it("registration is guarded by the own-account gate", () => {
    const src = readFileSync("src/app/actions/passkeys.ts", "utf8");
    const exported = src.match(/export async function \w+/g) ?? [];
    const guarded = src.match(/await requireOwnAccount\(\)/g) ?? [];
    expect(guarded.length).toBe(exported.length);
  });
});
