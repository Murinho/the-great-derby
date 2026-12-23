import { useState } from "react";
import type { z } from "zod";
import type { Photo } from "@derby/contracts/auth";
import "./participant-photo.css";
import { initials } from "./lib/initials.js";
export function ParticipantPhoto({
  photo,
  name,
  className = "",
  decorative = true,
}: {
  photo?: z.infer<typeof Photo> | null;
  name?: string | null;
  className?: string;
  decorative?: boolean;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = photo?.url;
  return (
    <span
      className={`participant-photo ${className}`}
      role="img"
      aria-label={decorative ? undefined : `Foto de ${name || "participante"}`}
      aria-hidden={decorative || undefined}
    >
      <span>
        {initials(name) || (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="8" r="4" fill="currentColor" />
            <path d="M4 23v-3a8 8 0 0 1 16 0v3" fill="currentColor" />
          </svg>
        )}
      </span>
      {url && failed !== url && (
        <img key={url} src={url} alt="" onError={() => setFailed(url)} />
      )}
    </span>
  );
}
