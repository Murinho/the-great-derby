import { z } from "zod";
import { AccountRole, Id, Timestamp } from "./index.js";

export const AccessCode = z
  .string()
  .regex(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/);
export const PlayerPin = z.string().regex(/^\d{6}$/);
export const AdminCredential = z.string().min(20).max(128);
export const LoginInput = z.strictObject({
  accessCode: AccessCode,
  pin: z.string().min(6).max(128),
});
export const FamilyLoginInput = z.strictObject({
  editionId: Id,
  accessKey: z.string().min(16).max(128),
});
export const Character = z.strictObject({
  catalogVersion: z.literal("1"),
  skin: z.enum(["warm", "deep"]),
  hair: z.enum(["short", "none"]),
  hairColor: z.enum(["brown", "black"]),
  uniform: z.enum(["burgundy", "green"]),
  hat: z.enum(["helmet", "none"]),
  accessories: z.array(z.literal("scarf")).max(1),
  horse: z.enum(["chestnut", "cream"]),
});
export const DEFAULT_CHARACTER: z.infer<typeof Character> = {
  catalogVersion: "1",
  skin: "warm",
  hair: "short",
  hairColor: "brown",
  uniform: "burgundy",
  hat: "helmet",
  accessories: [],
  horse: "chestnut",
};
const ProfileFields = {
  defaultDisplayName: z.string().trim().min(1).max(80),
  defaultNickname: z.string().trim().min(1).max(40).nullable(),
  defaultCharacter: Character,
};
export const ProfileInput = z.strictObject(ProfileFields);
export const ProfilePatch = ProfileInput.partial().refine(
  (value) => Object.keys(value).length > 0,
);
export const CreateParticipantInput = ProfileInput.extend({
  accessCode: AccessCode,
  pin: PlayerPin,
});
export const AccountPatch = z.strictObject({ enabled: z.boolean() });
export const ResetCredentialsInput = z.strictObject({
  pin: z.string().min(6).max(128),
  accessCode: AccessCode.optional(),
});
export const LookupInput = z.strictObject({ accessCode: AccessCode });
export const AccountDTO = z.strictObject({
  id: Id,
  participantId: Id.nullable(),
  role: AccountRole,
  disabledAt: Timestamp.nullable(),
});
export const ParticipantDTO = ProfileInput.extend({
  id: Id,
  account: AccountDTO.nullable(),
});
export const DirectoryDTO = z.array(ParticipantDTO);
export const Confirmation = z.strictObject({ confirmed: z.literal(true) });
export const SessionDTO = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("account"),
    accountId: Id,
    role: AccountRole,
    participantId: Id.nullable(),
    expiresAt: Timestamp,
    permissions: z.array(z.enum(["account.read", "participants.manage"])),
  }),
  z.strictObject({
    kind: z.literal("family_viewer"),
    editionId: Id,
    expiresAt: Timestamp,
    permissions: z.array(z.literal("edition.read")),
  }),
]);
export type SessionDTO = z.infer<typeof SessionDTO>;
export type ParticipantDTO = z.infer<typeof ParticipantDTO>;
