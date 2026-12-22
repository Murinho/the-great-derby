import { z } from "zod";

const Environment = z.object({
  NODE_ENV: z
    .enum(["development", "test", "production"])
    .default("development"),
  PHOTO_STORAGE_DIR: z.string().startsWith("/").optional(),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z
    .url()
    .refine(
      (v) =>
        URL.canParse(v) &&
        ["postgres:", "postgresql:"].includes(new URL(v).protocol),
    ),
});
export function parseConfig(env: Record<string, string | undefined>) {
  const result = Environment.safeParse(env);
  if (!result.success)
    throw new Error(
      `Invalid environment: ${result.error.issues.map((i) => i.path.join(".")).join(", ")}`,
    );
  if (result.data.NODE_ENV === "production" && !result.data.PHOTO_STORAGE_DIR)
    throw new Error("PHOTO_STORAGE_DIR required in production");
  return result.data;
}
export type Config = ReturnType<typeof parseConfig>;
