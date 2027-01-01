import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from "@simplewebauthn/server";
import { prisma } from "@/lib/prisma";
import {
  MAX_PASSKEYS,
  PASSKEY_CHALLENGE_TTL_MS,
  challengeFromResponse,
  credentialIdFromResponse,
  relyingParty,
  type ChallengeKind,
} from "./rules";

/**
 * Двери ключей входа (слайс LF). Заведение зовёт серверное действие кабинета
 * (после калитки своей учётной записи), вход — маршруты `/api/auth/passkey/*`.
 *
 * Вызов живёт в базе и гасится удалением: два одновременных ответа на один вызов
 * не дадут два входа — второе удаление найдёт ноль строк.
 */

const RP_NAME = "Trientes";

function rp() {
  return relyingParty(process.env.PUBLIC_ORIGIN);
}

async function saveChallenge(challenge: string, kind: ChallengeKind, userId: string | null) {
  const now = new Date();
  await prisma.webAuthnChallenge.deleteMany({ where: { expiresAt: { lt: now } } });
  await prisma.webAuthnChallenge.create({
    data: { challenge, kind, userId, expiresAt: new Date(now.getTime() + PASSKEY_CHALLENGE_TTL_MS) },
  });
}

/** Гасит вызов; вернёт его строку, только если он был живым и того же вида. */
async function consumeChallenge(response: unknown, kind: ChallengeKind) {
  const challenge = challengeFromResponse(response);
  if (!challenge) return null;
  const row = await prisma.webAuthnChallenge.findUnique({ where: { challenge } });
  if (!row || row.kind !== kind) return null;
  const gone = await prisma.webAuthnChallenge.deleteMany({
    where: { id: row.id, expiresAt: { gt: new Date() } },
  });
  return gone.count === 1 ? row : null;
}

export async function startPasskeyRegistration(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { username: true, email: true, firstName: true, lastName: true, passkeys: { select: { credentialId: true, transports: true } } },
  });
  if (!user) return { ok: false as const, reason: "unauth" };
  if (user.passkeys.length >= MAX_PASSKEYS) return { ok: false as const, reason: "too_many" };
  const login = user.username ?? user.email ?? userId;
  const display = [user.firstName, user.lastName].filter(Boolean).join(" ") || login;
  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: rp().rpID,
    userID: userId,
    userName: login,
    userDisplayName: display,
    attestationType: "none",
    excludeCredentials: user.passkeys.map((p) => ({
      id: Buffer.from(p.credentialId, "base64url"),
      type: "public-key" as const,
      transports: p.transports as AuthenticatorTransport[],
    })),
    // Ключ обязан жить в устройстве (discoverable): вход идёт без имени входа.
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
  });
  await saveChallenge(options.challenge, "register", userId);
  return { ok: true as const, options };
}

export async function finishPasskeyRegistration(userId: string, response: unknown, name: string) {
  const row = await consumeChallenge(response, "register");
  if (!row || row.userId !== userId) return { ok: false as const, reason: "challenge_expired" };
  const { rpID, origin } = rp();
  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response: response as Parameters<typeof verifyRegistrationResponse>[0]["response"],
      expectedChallenge: row.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
    });
  } catch {
    return { ok: false as const, reason: "verify_failed" };
  }
  const info = verified.registrationInfo;
  if (!verified.verified || !info) return { ok: false as const, reason: "verify_failed" };
  const count = await prisma.passkey.count({ where: { userId } });
  if (count >= MAX_PASSKEYS) return { ok: false as const, reason: "too_many" };
  const transports = ((response as { response?: { transports?: unknown } }).response?.transports ?? []) as unknown[];
  try {
    await prisma.passkey.create({
      data: {
        userId,
        credentialId: Buffer.from(info.credentialID).toString("base64url"),
        publicKey: Buffer.from(info.credentialPublicKey),
        counter: BigInt(info.counter),
        transports: transports.filter((t): t is string => typeof t === "string").slice(0, 8),
        deviceType: info.credentialDeviceType,
        backedUp: info.credentialBackedUp,
        name,
      },
    });
  } catch {
    return { ok: false as const, reason: "already_added" };
  }
  return { ok: true as const };
}

export async function startPasskeyLogin() {
  const options = await generateAuthenticationOptions({ rpID: rp().rpID, userVerification: "required" });
  await saveChallenge(options.challenge, "login", null);
  return options;
}

/** Проверка ответа входа. Вернёт владельца ключа — или причину отказа. */
export async function finishPasskeyLogin(response: unknown) {
  const credentialId = credentialIdFromResponse(response);
  if (!credentialId) return { ok: false as const, reason: "bad_response" };
  const row = await consumeChallenge(response, "login");
  if (!row) return { ok: false as const, reason: "challenge_expired" };
  const key = await prisma.passkey.findUnique({ where: { credentialId } });
  // Чужой или снятый ключ: слова те же, что у неверной подписи, — отказ не
  // должен говорить, есть ли у нас такой ключ.
  if (!key) return { ok: false as const, reason: "verify_failed" };
  const { rpID, origin } = rp();
  let verified;
  try {
    verified = await verifyAuthenticationResponse({
      response: response as Parameters<typeof verifyAuthenticationResponse>[0]["response"],
      expectedChallenge: row.challenge,
      expectedOrigin: origin,
      expectedRPID: rpID,
      requireUserVerification: true,
      authenticator: {
        credentialID: Buffer.from(key.credentialId, "base64url"),
        credentialPublicKey: new Uint8Array(key.publicKey),
        counter: Number(key.counter),
        transports: key.transports as AuthenticatorTransport[],
      },
    });
  } catch {
    return { ok: false as const, reason: "verify_failed", userId: key.userId };
  }
  if (!verified.verified) return { ok: false as const, reason: "verify_failed", userId: key.userId };
  await prisma.passkey.update({
    where: { id: key.id },
    data: { counter: BigInt(verified.authenticationInfo.newCounter), lastUsedAt: new Date() },
  });
  return { ok: true as const, userId: key.userId };
}
