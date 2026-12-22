# TV — Etapas del duelo y separación del estado

Las escenas `versus`, `betting_open`, `betting_closed`, `countdown`, `racing`,
`repeat` y `grand_final` muestran únicamente la etapa: Final, Semifinal,
Cuartos de final, Octavos de final, 16vos de final, 32vos de final, etc.
El nombre se deriva de `roundNumber` respecto a la ronda final persistida;
no depende del número de carreras presentes, participantes restantes ni orden
de ejecución. Los pases directos no cambian el nombre de la etapa.

El bloque inferior de estado baja `1.5cqw`: 28.8 px en 1080p y 57.6 px en 4K.
La cinta y su subtítulo se desplazan juntos, dejando espacio bajo las
probabilidades estimadas.

Verificación local:

- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`.
- `pnpm test`: 209 pruebas, incluidos cuadros dispersos y orden invertido.
- `pnpm exec playwright test --config playwright.tv.config.ts`: ocho pruebas
  de TV; las siete escenas de duelo y todas las etapas actuales se comprueban
  a 1920×1080, 3840×2160 y 1440×900. Se mide la separación respecto a ambas
  probabilidades y el margen inferior del bloque completo.
- Capturas de apertura y cierre en `docs/evidence/tv-match/`.

La prueba existente de continuidad del bracket usa ahora el final de la fase
de clasificación para situar su fixture de victoria; su timestamp anterior
todavía correspondía a la clasificación.

Sin cambios de servidor, contratos o persistencia; no se ejecutaron las suites
de integración PostgreSQL ni Docker para este ajuste de presentación. La
legibilidad a distancia en una TV física queda pendiente.
