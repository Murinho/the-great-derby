# M03-DR-002 — Simplificar los campos de Elo en la inscripción

Nota histórica: el rango y modelo Elo descritos aquí fueron sustituidos para nuevos
cálculos por la [decisión Elo 1.1](../decisions/2026-12-21-elo-base-odds.md).

Fecha: 2026-12-16. El organizador pidió explícitamente retirar «Origen del rating»
y «ID de edición histórica validada (sólo histórico)» e implementar la simplificación.
Esta decisión complementa M03-DR-001. No modifica Notion ni los snapshots normativos.

El formulario administrativo de inscripción muestra modalidades y Elo inicial, sin
controles de procedencia ni IDs históricos. Se conserva el contrato/schema backend
existente y sus validaciones: la procedencia sigue siendo necesaria internamente
para distinguir default, asignación manual e historia validada.

Reglas del formulario:

- Nuevo corredor, o inscripción antes no corredora sin rating: 1500 usa new_default.
  Un Elo diferente proporcionado por el organizador usa custom, sin referencia histórica.
- Si el Elo inicial no cambia, conservar exactamente ratingSource y su edición origen,
  incluso carried_forward/historical_manual. Cambiar solo canBet no reinterpreta historia.
- Una modificación explícita del Elo existente pasa a custom y limpia la referencia
  histórica anterior, incluso si el nuevo valor es 1500. No se atribuye un valor nuevo
  a una edición que no lo produjo; no se consulta/importa historia automáticamente.
- Para no corredores, rating y metadatos son null. No se exige llenar Elo para un espectador.
- Normalizar el valor a 12 decimales con strings y validarlo mediante InitialRating
  compartido: rango 100..4000, sin exponentes, redondeo ni conversiones Number.
- Repeticiones de red conservan el payload original de la intención ya persistida.
  No se recalcula la procedencia al recuperar o repetir un comando ambiguo.

La política reside en una función pura pequeña en lib/enrollment-rating.ts, separada
del JSX y probada por casos. No hay cambios a endpoints, tablas, datos existentes,
locks, receipts, freeze, invalidación de bracket o API para fuentes históricas validadas.
