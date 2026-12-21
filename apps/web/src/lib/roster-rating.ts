import { Elo } from "@derby/contracts";

/** Round the contract's fixed-point value for display only, without float loss. */
export function rosterRating(value: string | null): string {
  if (!Elo.safeParse(value).success || value === null) return "—";
  const negative = value.startsWith("-");
  const magnitude = BigInt(value.replace("-", "").replace(".", ""));
  const rounded = (magnitude + 500000000000n) / 1000000000000n;
  return `${negative && rounded !== 0n ? "−" : ""}${rounded}`;
}
