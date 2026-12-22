import { NavLink } from "react-router";
import type { SessionDTO } from "@derby/contracts/auth";
import type { z } from "zod";
import christmasGreenery from "./assets/christmas-greenery.webp";
import { useSelectedEdition } from "./lib/tournament.js";
import "@fontsource/playfair-display/latin-700.css";
import "./participant-masthead.css";

export function ParticipantMasthead({
  session,
}: {
  session: z.infer<typeof SessionDTO> | null | undefined;
}) {
  const identity =
    session?.kind === "account"
      ? `account:${session.accountId}`
      : session?.kind === "family_viewer"
        ? `family:${session.editionId}`
        : null;
  return (
    <header className="participant-masthead">
      <div className="participant-masthead-greenery" aria-hidden="true">
        <img
          className="is-right"
          src={christmasGreenery}
          alt=""
          width="900"
          height="600"
          draggable="false"
        />
        <img
          className="is-left"
          src={christmasGreenery}
          alt=""
          width="900"
          height="600"
          draggable="false"
        />
      </div>
      {identity ? (
        <EditionEyebrow identity={identity} />
      ) : (
        <p>NAVIDAD EN FAMILIA</p>
      )}
      <h1>Gran Derby Navideño</h1>
      {!session && (
        <nav aria-label="Superficies">
          <NavLink to="/">Participantes</NavLink>
          <NavLink to="/admin">Administración</NavLink>
          <NavLink to="/tv">TV</NavLink>
        </nav>
      )}
    </header>
  );
}

function EditionEyebrow({ identity }: { identity: string }) {
  const selection = useSelectedEdition(identity);
  const edition = selection.editions.data?.find((e) => e.id === selection.id);
  return <p>{edition ? `EDICIÓN ${edition.year} · ` : ""}NAVIDAD EN FAMILIA</p>;
}
