export function coins(value: string | bigint) {
  const amount = BigInt(value);
  return `${amount < 0n ? "-" : ""}$${(amount < 0n ? -amount : amount).toLocaleString("es-MX")}`;
}
