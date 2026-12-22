export function photoDTO(id: number, key?: string | null) {
  return key ? { url: `/api/participants/${id}/photo/${key}` } : null;
}
/** Adapt old immutable JSON at the read boundary, never rewrite historical facts. */
export function withoutLegacyDrawings(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutLegacyDrawings);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== "character" && k !== "defaultCharacter")
        .map(([k, v]) => [k, withoutLegacyDrawings(v)]),
    );
  return value;
}
