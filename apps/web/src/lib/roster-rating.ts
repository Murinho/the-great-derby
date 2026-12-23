import { InitialRating } from "@derby/contracts/tournament";

/** Preserve valid Elo exactly, removing only display-only trailing zeroes. */
export function compactRating(value: string | null): string {
  const parsed = InitialRating.safeParse(value);
  return parsed.success
    ? parsed.data.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "")
    : "—";
}

/** Round the contract's fixed-point value for display only, without float loss. */
export function rosterRating(value: string | null): string {
  const parsed = InitialRating.safeParse(value);
  if (!parsed.success) return "—";
  const magnitude = BigInt(parsed.data.replace(".", ""));
  const rounded = (magnitude + 500000000000n) / 1000000000000n;
  return rounded.toString();
}
