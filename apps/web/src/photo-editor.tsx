import { PhotoResult } from "@derby/contracts/auth";
import type { Photo } from "@derby/contracts/auth";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { z } from "zod";
import { request, HttpError } from "./lib/http.js";
import { ParticipantPhoto } from "./participant-photo.js";
import { ParticipantIcon } from "./participant-art.js";
type Selection = { file: File; url: string; width: number; height: number };
export function PhotoEditor({
  participantId,
  name,
  photo,
  presentation = "default",
}: {
  participantId: number;
  name: string;
  photo: z.infer<typeof Photo> | null;
  presentation?: "default" | "participant";
}) {
  const client = useQueryClient();
  const [saved, setSaved] = useState(photo);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [zoom, setZoom] = useState(1),
    [x, setX] = useState(0.5),
    [y, setY] = useState(0.5);
  const [pending, setPending] = useState(false),
    [message, setMessage] = useState("");
  const [removing, setRemoving] = useState(false);
  const picker = useRef<HTMLInputElement>(null),
    dialog = useRef<HTMLDialogElement>(null);
  const busy = useRef(false),
    generation = useRef(0);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(
    null,
  );
  useEffect(() => setSaved(photo), [photo]);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  useEffect(
    () => () => {
      if (selection) URL.revokeObjectURL(selection.url);
    },
    [selection],
  );
  useEffect(() => {
    if (selection || removing) dialog.current?.showModal();
    else dialog.current?.close();
  }, [selection, removing]);
  const close = () => {
    if (!busy.current) {
      setSelection(null);
      setRemoving(false);
    }
  };
  async function select(file?: File) {
    if (!file) return;
    const token = ++generation.current;
    setMessage("");
    if (file.size > 5_242_880) {
      setMessage("La foto supera los 5 MB.");
      return;
    }
    if (
      file.type &&
      !["image/jpeg", "image/png", "image/webp"].includes(file.type)
    ) {
      setMessage("Elige un archivo JPG, PNG o WebP.");
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
      if (token !== generation.current) {
        URL.revokeObjectURL(url);
        return;
      }
      if (image.naturalWidth * image.naturalHeight > 24_000_000)
        throw new Error();
      setZoom(1);
      setX(0.5);
      setY(0.5);
      setSelection({
        file,
        url,
        width: image.naturalWidth,
        height: image.naturalHeight,
      });
    } catch {
      URL.revokeObjectURL(url);
      if (token === generation.current)
        setMessage(
          "No se pudo abrir la imagen. Usa una foto de hasta 24 megapíxeles.",
        );
    }
  }
  async function save(remove = false) {
    if (busy.current) return;
    const target = participantId;
    busy.current = true;
    setPending(true);
    setMessage("");
    try {
      let body: FormData | undefined;
      if (!remove && selection) {
        const size = Math.max(
          1,
          Math.floor(Math.min(selection.width, selection.height) / zoom),
        );
        body = new FormData();
        body.append(
          "crop",
          JSON.stringify({
            x: Math.round(x * (selection.width - size)),
            y: Math.round(y * (selection.height - size)),
            size,
          }),
        );
        body.append("photo", selection.file);
      }
      const result = await request(
        `/api/participants/${target}/photo`,
        PhotoResult,
        remove ? "DELETE" : "POST",
        body,
      );
      setSaved(result.photo);
      setSelection(null);
      setRemoving(false);
      void client.invalidateQueries({ queryKey: ["participants"] });
      void client.invalidateQueries({ queryKey: ["edition"] });
      setMessage(remove ? "Foto eliminada." : "Foto guardada.");
    } catch (e) {
      setMessage(
        e instanceof HttpError && e.status === 413
          ? "La foto supera los 5 MB."
          : e instanceof HttpError && e.code === "PHOTO_INVALID_IMAGE"
            ? "La imagen no es válida. Usa JPG, PNG o WebP sin animación, de hasta 24 megapíxeles."
            : e instanceof HttpError && e.code === "PHOTO_INVALID_CROP"
              ? "El recorte no es válido. Ajusta la foto de nuevo."
              : e instanceof HttpError && e.status === 429
                ? "Se está procesando otra foto. Espera un momento y vuelve a guardar."
                : e instanceof HttpError && e.status === 403
                  ? "No tienes permiso para cambiar esta foto."
                  : "No se pudo guardar la foto. Reconsulta el perfil antes de reintentar; si sigue abierta, puedes conservar este recorte.",
      );
      void client.invalidateQueries({ queryKey: ["participants"] });
      void client.invalidateQueries({ queryKey: ["edition"] });
    } finally {
      busy.current = false;
      setPending(false);
    }
  }
  const size = selection
    ? Math.max(
        1,
        Math.floor(Math.min(selection.width, selection.height) / zoom),
      )
    : 1;
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  return (
    <section
      className={`photo-editor${presentation === "participant" ? " participant-profile-photo" : ""}`}
      aria-label={`Foto de ${name}`}
    >
      <div className="photo-editor-portrait">
        <ParticipantPhoto photo={saved} name={name} />
        <button
          className="photo-camera"
          type="button"
          aria-label={`Elegir foto para ${name}`}
          disabled={pending}
          onClick={() => picker.current?.click()}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M3 7h4l2-3h6l2 3h4v13H3Z"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
            <circle
              cx="12"
              cy="13"
              r="4"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
          </svg>
        </button>
      </div>
      <input
        ref={picker}
        hidden
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          void select(e.currentTarget.files?.[0]);
          e.currentTarget.value = "";
        }}
      />
      <button
        className="photo-change"
        type="button"
        disabled={pending}
        onClick={() => picker.current?.click()}
      >
        {presentation === "participant" && <ParticipantIcon name="image" />}
        {saved || presentation === "participant"
          ? "Cambiar foto"
          : "Subir foto"}
      </button>
      <small>JPG, PNG o WebP · Máx. 5 MB</small>
      {saved && (
        <button
          className="photo-remove"
          type="button"
          disabled={pending}
          onClick={() => setRemoving(true)}
        >
          {presentation === "participant" && <ParticipantIcon name="trash" />}
          Quitar foto
        </button>
      )}
      {message && <p role="status">{message}</p>}
      {(selection || removing) && (
        <dialog
          ref={dialog}
          className="photo-dialog"
          aria-labelledby={`photo-title-${participantId}`}
          onCancel={(e) => {
            e.preventDefault();
            e.stopPropagation();
            close();
          }}
        >
          <h2 id={`photo-title-${participantId}`}>
            {removing ? "Quitar foto" : "Ajustar foto"}
          </h2>
          <p>{name}</p>
          {selection && (
            <>
              <div
                className="photo-crop"
                role="img"
                aria-label="Vista previa circular del recorte"
                onPointerDown={(e) => {
                  if (pending) return;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  drag.current = { x: e.clientX, y: e.clientY, cx: x, cy: y };
                }}
                onPointerUp={() => {
                  drag.current = null;
                }}
                onPointerCancel={() => {
                  drag.current = null;
                }}
                onPointerMove={(e) => {
                  if (!drag.current || !selection) return;
                  const scale = e.currentTarget.clientWidth / size;
                  setX(
                    clamp(
                      drag.current.cx -
                        (e.clientX - drag.current.x) /
                          Math.max(1, (selection.width - size) * scale),
                    ),
                  );
                  setY(
                    clamp(
                      drag.current.cy -
                        (e.clientY - drag.current.y) /
                          Math.max(1, (selection.height - size) * scale),
                    ),
                  );
                }}
              >
                <img
                  src={selection.url}
                  alt=""
                  draggable={false}
                  style={{
                    width: `${(selection.width / size) * 100}%`,
                    height: `${(selection.height / size) * 100}%`,
                    left: `${((-x * (selection.width - size)) / size) * 100}%`,
                    top: `${((-y * (selection.height - size)) / size) * 100}%`,
                  }}
                />
              </div>
              <label>
                Zoom
                <input
                  type="range"
                  min="1"
                  max="4"
                  step=".05"
                  value={zoom}
                  disabled={pending}
                  onChange={(e) => setZoom(Number(e.target.value))}
                />
              </label>
              <label>
                Posición horizontal
                <input
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={x}
                  disabled={pending}
                  onChange={(e) => setX(Number(e.target.value))}
                />
              </label>
              <label>
                Posición vertical
                <input
                  type="range"
                  min="0"
                  max="1"
                  step=".01"
                  value={y}
                  disabled={pending}
                  onChange={(e) => setY(Number(e.target.value))}
                />
              </label>
            </>
          )}
          {removing && (
            <p>Se quitará la foto de {name}. Se mostrarán sus iniciales.</p>
          )}
          {message && <p role="status">{message}</p>}
          <div className="photo-dialog-actions">
            <button type="button" disabled={pending} onClick={close}>
              Cancelar
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => void save(removing)}
            >
              {pending
                ? "Guardando…"
                : removing
                  ? "Quitar foto"
                  : "Guardar foto"}
            </button>
          </div>
        </dialog>
      )}
    </section>
  );
}
