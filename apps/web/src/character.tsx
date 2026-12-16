import { Character, DEFAULT_CHARACTER } from "@derby/contracts/auth";
import { useState } from "react";
import type { z } from "zod";

type Appearance = z.infer<typeof Character>;
export const characterLabels = {
  skin: { warm: "Cálido", deep: "Oscuro" },
  hair: { short: "Corto", none: "Sin cabello" },
  hairColor: { brown: "Castaño", black: "Negro" },
  uniform: { burgundy: "Borgoña", green: "Verde" },
  hat: { helmet: "Casco", none: "Sin sombrero" },
  horse: { chestnut: "Castaño", cream: "Crema" },
};
const layerLabels = {
  skin: "Piel",
  hair: "Cabello",
  hairColor: "Color del cabello",
  uniform: "Uniforme",
  hat: "Sombrero",
  horse: "Caballo",
};
export function CharacterPreview({ value }: { value: unknown }) {
  const parsed = Character.safeParse(value),
    c = parsed.success ? parsed.data : DEFAULT_CHARACTER;
  return (
    <svg
      role="img"
      aria-label="Vista previa del personaje"
      viewBox="0 0 240 200"
      width="240"
      height="200"
    >
      <title>Jinete y caballo del catálogo 1</title>
      <ellipse
        cx="116"
        cy="140"
        rx="72"
        ry="30"
        fill={c.horse === "cream" ? "#d4bd90" : "#885333"}
      />
      <path
        d="M166 140 L187 94 L208 99 L198 151 M63 154 L59 188 M90 160 L94 188 M151 160 L158 188"
        fill={c.horse === "cream" ? "#d4bd90" : "#885333"}
        stroke="#503b2b"
        strokeWidth="9"
      />
      <circle cx="197" cy="108" r="3" />
      <path
        d="M98 117 L99 79 L128 79 L141 122"
        fill={c.uniform === "green" ? "#245848" : "#752b3f"}
      />
      <circle
        cx="114"
        cy="59"
        r="22"
        fill={c.skin === "warm" ? "#d6a17b" : "#80533d"}
      />
      {c.hair === "short" && (
        <path
          d="M92 55 Q93 27 118 36 Q137 37 137 56 L125 46 Z"
          fill={c.hairColor === "black" ? "#242225" : "#633c2d"}
        />
      )}
      <circle cx="107" cy="59" r="2" />
      <circle cx="123" cy="59" r="2" />
      {c.hat === "helmet" && (
        <path
          d="M89 48 Q91 24 114 25 Q138 25 139 48 Z"
          fill="#b39552"
          stroke="#534124"
        />
      )}
      {c.accessories.includes("scarf") && (
        <path
          d="M96 80 L130 80 L132 87 L116 87 L122 105 L111 105 L104 88 L96 87 Z"
          fill="#c45542"
        />
      )}
    </svg>
  );
}
export function CharacterEditor({ initial }: { initial: Appearance }) {
  const [value, setValue] = useState(initial);
  return (
    <fieldset>
      <legend>Personaje predeterminado</legend>
      <CharacterPreview value={value} />
      {(Object.keys(characterLabels) as (keyof typeof characterLabels)[]).map(
        (layer) => (
          <label key={layer}>
            {layerLabels[layer]}
            <select
              name={layer}
              value={value[layer]}
              onChange={(event) =>
                setValue({ ...value, [layer]: event.target.value })
              }
            >
              {Object.entries(characterLabels[layer]).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        ),
      )}
      <label>
        <input
          name="scarf"
          type="checkbox"
          checked={value.accessories.includes("scarf")}
          onChange={(event) =>
            setValue({
              ...value,
              accessories: event.target.checked ? ["scarf"] : [],
            })
          }
        />
        Bufanda
      </label>
      <button
        type="button"
        onClick={() => setValue({ ...DEFAULT_CHARACTER, accessories: [] })}
      >
        Restablecer personaje
      </button>
    </fieldset>
  );
}
export function characterFromForm(data: FormData) {
  return Character.parse({
    catalogVersion: "1",
    ...Object.fromEntries(
      Object.keys(characterLabels).map((key) => [key, data.get(key)]),
    ),
    accessories: data.get("scarf") === "on" ? ["scarf"] : [],
  });
}
