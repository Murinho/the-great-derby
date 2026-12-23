export * from "./elo-policy.js";

import { z } from "zod";
export const Id = z.number().int().positive().max(2147483647);
export const OperationId = z.uuidv4();
export const Coins = z.string().regex(/^(0|[1-9][0-9]*)$/);
export const PositiveCoins = z.string().regex(/^[1-9][0-9]*$/);
export const LedgerDelta = z.string().regex(/^(0|-?[1-9][0-9]*)$/);
export const StateVersion = Coins.refine(
  (v) => /^(0|[1-9][0-9]*)$/.test(v) && BigInt(v) <= 9223372036854775807n,
);
export const SceneVersion = StateVersion;
export const MultiplierCents = Coins.refine(
  (v) => /^(0|[1-9][0-9]*)$/.test(v) && BigInt(v) >= 100n,
);
export const Elo = z
  .string()
  .regex(/^-?(0|[1-9][0-9]{0,7})\.[0-9]{12}$/)
  .refine((v) => v !== "-0.000000000000");
export const Probability = z.string().regex(/^(0\.[0-9]{30}|1\.0{30})$/);
export const Timestamp = z.iso.datetime({ offset: false });
export const PowerFactor = z.union([z.literal(1), z.literal(2), z.literal(3)]);
export const AccountRole = z.enum(["player", "admin"]);
export const SessionKind = z.enum(["account", "family_viewer"]);
export const ErrorEnvelope = z.strictObject({
  code: z.string(),
  message: z.string(),
  requestId: z.string(),
  validationIssues: z
    .array(z.strictObject({ path: z.string(), message: z.string() }))
    .optional(),
});
export const LiveResponse = z.strictObject({ status: z.literal("ok") });
export const ReadyResponse = z.strictObject({ status: z.literal("ready") });
export type ErrorEnvelope = z.infer<typeof ErrorEnvelope>;
export type StateVersion = z.infer<typeof StateVersion>;
export type Coins = z.infer<typeof Coins>;
