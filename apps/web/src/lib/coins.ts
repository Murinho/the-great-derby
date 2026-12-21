export function coins(value: string | bigint) {
  return BigInt(value).toLocaleString("es-MX");
}
