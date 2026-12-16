// Rejection sampling avoids modulo bias, including for the 31-character access alphabet.
export function randomString(alphabet: string, length: number): string {
  const limit = 256 - (256 % alphabet.length);
  let result = "";
  while (result.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
      if (byte < limit && result.length < length)
        result += alphabet[byte % alphabet.length];
    }
  }
  return result;
}
export function credentials(admin = false) {
  return {
    accessCode: randomString("ABCDEFGHJKLMNPQRSTUVWXYZ23456789", 10),
    pin: randomString(
      admin ? "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" : "0123456789",
      admin ? 32 : 6,
    ),
  };
}
