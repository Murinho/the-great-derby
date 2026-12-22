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
export const Photo = z.strictObject({
  url: z
    .string()
    .regex(/^\/api\/participants\/[1-9][0-9]*\/photo\/[0-9a-f-]{36}$/),
});
export const PhotoResult = z.strictObject({ photo: Photo.nullable() });
// Integer pixels in the EXIF-oriented source, origin top-left; square side length.
export const PhotoCrop = z.strictObject({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  size: z.number().int().positive(),
});
const ProfileFields = {
  defaultDisplayName: z.string().trim().min(1).max(80),
  defaultNickname: z.string().trim().min(1).max(40).nullable(),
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
  photo: Photo.nullable(),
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
