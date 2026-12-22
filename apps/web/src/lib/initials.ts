export function initials(name?: string | null) {
  const words = (name ?? "")
    .trim()
    .split(/\s+/)
    .filter((w) => /\p{L}|\p{N}/u.test(w));
  const first = (w: string) =>
    Array.from(w).find((c) => /\p{L}|\p{N}/u.test(c)) ?? "";
  return words.length
    ? (
        first(words[0] ?? "") +
        (words.length > 1 ? first(words.at(-1) ?? "") : "")
      ).toLocaleUpperCase("es")
    : "";
}
