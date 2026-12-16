import {
  argon2,
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from "node:crypto";

export const ACCESS_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ARGON_PARAMETERS = {
  memory: 19 * 1024,
  passes: 2,
  parallelism: 1,
  tagLength: 32,
} as const;
export class HashCapacityError extends Error {}

// Reject overload immediately; secrets must never wait in an unbounded queue.
export class CredentialHasher {
  private active = 0;
  constructor(
    private readonly pepper: string,
    private readonly deriveKey: typeof argon2 = argon2,
  ) {
    if (Buffer.byteLength(pepper) < 32)
      throw new Error("Invalid credential configuration");
  }
  private async derive(secret: string, salt: Buffer): Promise<Buffer> {
    if (this.active >= 4)
      throw new HashCapacityError("Credential capacity exhausted");
    this.active++;
    try {
      return await new Promise<Buffer>((resolve, reject) => {
        this.deriveKey(
          "argon2id",
          {
            ...ARGON_PARAMETERS,
            message: secret,
            nonce: salt,
            secret: this.pepper,
          },
          (error, key) => {
            if (error) reject(new Error("Credential hashing failed"));
            else resolve(key);
          },
        );
      });
    } finally {
      this.active--;
    }
  }
  async hash(secret: string): Promise<string> {
    const salt = randomBytes(16);
    const key = await this.derive(secret, salt);
    return `$argon2id$v=19$m=19456,t=2,p=1$${salt.toString("base64").replace(/=+$/, "")}$${key.toString("base64").replace(/=+$/, "")}`;
  }
  async verify(secret: string, encoded: string): Promise<boolean> {
    const match =
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$([A-Za-z0-9+/]{22})\$([A-Za-z0-9+/]{43})$/.exec(
        encoded,
      );
    if (!match?.[1] || !match[2]) return false;
    const key = await this.derive(secret, Buffer.from(match[1], "base64"));
    return timingSafeEqual(key, Buffer.from(match[2], "base64"));
  }
}
export function generateAccessCode(): string {
  return Array.from(
    { length: 10 },
    () => ACCESS_ALPHABET[randomInt(ACCESS_ALPHABET.length)],
  ).join("");
}
export function generatePlayerPin(): string {
  return randomInt(1_000_000).toString().padStart(6, "0");
}
export function generateStrongCredential(): string {
  return randomBytes(24).toString("base64url");
}
export function accessCodeDigest(code: string, key: string): Buffer {
  if (Buffer.byteLength(key) < 32)
    throw new Error("Invalid credential configuration");
  return createHmac("sha256", key).update(code).digest();
}
export function tokenDigest(token: string): Buffer {
  return createHash("sha256").update(token).digest();
}
export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}
