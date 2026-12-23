# Elo y cuotas base — reglas 1.1

Decisión explícita del organizador: solicitud adjunta «Implement the approved Elo
and base-odds adjustment in The Great Derby», recibida el 2026-12-21. Sustituye
BR-ELO-01/02/04 y el rango de 05.1/05.3/05.6 para nuevos cálculos; las copias de
Notion y reportes M01–M07 conservan su contenido histórico.

Los parámetros autoritativos viven en `packages/contracts/src/elo-policy.ts`:
ELO_MIN=1200, ELO_MAX=1800, ELO_DEFAULT=1500, ELO_SCALE=1000, ELO_K=32,
BASE_ODDS_MAX=5.00, ELO_RULES_VERSION=1.1. Sugerir 1300–1700 deja margen y no
restringe la validación. No inventar ni reasignar ratings existentes.

`packages/domain/src/economy.ts` implementa con Decimal de precisión 60:
pA=1/(1+10^((B-A)/1000)), pB=1-pA. Cuota=min(5,1/p), half-up a centésimas,
calculada antes del redondeo de probabilidad a 30 decimales. Elo conserva 12
decimales. Sin margen de casa. Diferencias 0/100/200/300/400/600 producen cuotas
favorito 2.00/1.79/1.63/1.50/1.40/1.25 y rival 2.00/2.26/2.58/3.00/3.51/4.98.

Solo una victoria física confirmada transfiere Elo: redondear 32*(1-pGanador)
a 12 decimales half-up, limitar esa única transferencia por 1800-ratingGanador
y ratingPerdedor-1200. Sumar/restar exactamente el mismo delta. En un límite
puede ser cero. Bye, repetición, void y retiro no cambian Elo. Rollback restaura
los valores previos registrados; nunca recalcula un inverso.

Las cuotas se congelan al abrir apuestas. Perfiles posteriores, repeticiones,
liquidación y rollback no las recalculan. Retorno ganador=floor(stake *
[1+factor*(cuota-1)]), factor 1/2/3; perdedor cero, BigInt exacto. El cap solo es
para cuota base. Con 100 DC y base 5.00, retornos 500/900/1300. La cuota normal
máxima actual es 4.98. Disponibilidad y ciclo de poderes no cambian.

## Compatibilidad y operación

Se reutilizan `editions.rules_version`, `elo_scale` y `elo_k`. Nuevas ediciones
usan 1.1/1000/32. Inicio rechaza configuraciones antiguas. Toda nueva mutación
competitiva de una edición iniciada antigua rechaza ELO_MODEL_INCOMPATIBLE;
lecturas, presentación de TV, perfiles y recibos ya confirmados siguen disponibles.
No hay selector ni cálculo alternativo del modelo anterior. La conciliación
histórica verifica continuidad a través de valores registrados, sin recalcular
las fórmulas antiguas con reglas nuevas.

Antes de iniciar se validan todos los ratings iniciales y cualquier rating actual
ya presente en el borrador. Antes de abrir o liquidar
se validan ratings iniciales y actuales de todos los corredores, y antes de
liquidación física también los ratings congelados. Un valor inválido provoca
rechazo sin efectos parciales bajo el lock Edition y la transacción existentes.
Los DTO de lectura aceptan Elo histórico; las entradas nuevas restringen el rango.

Migración 0003: cambia únicamente el default de elo_scale a 1000. SQL y snapshot
Drizzle revisados: no reescribe filas ni estrecha CHECKs históricos. Se conserva
el CHECK inicial 100–4000 para leer y mantener evidencia histórica; contratos y
servicio imponen el rango nuevo para todas las asignaciones y evoluciones.
Aplicar con el migrador antes de usar la versión nueva. No se aplicó a desarrollo.

Inspección de la base local de desarrollo (solo lectura): dos ediciones borrador
con reglas 1.0/400, cuatro completadas con reglas 1.0/400, ninguna en curso. Un
rating fuera del nuevo rango pertenece a una edición completada: se preserva.
Los borradores antiguos no pueden iniciarse tal cual: crear una nueva edición o
aprobar explícitamente su conversión de configuración y validar el roster completo,
sin sobrescribir ratings. No se ejecutó conversión, reset ni modificación de datos.

Si otra base tiene una edición antigua en curso, queda bloqueada para continuar
con esta versión. Requiere una decisión explícita de reset descartable o conversión
revisada de la edición completa; cambiar solo la etiqueta/escala mezclaría modelos
y no es una conversión válida. Preservar snapshots y resultados históricos.

## Verificación local

- `pnpm test`: 174 pruebas unitarias y de propiedades aprobadas, incluidas
  cotizaciones aprobadas, referencia Decimal de 100 dígitos junto a fronteras
  half-up, límites compartidos, conservación, simetría, rango y poderes sin cap.
- `TEST_DATABASE_URL=<base dedicada *_test> pnpm test:integration`: 164 pruebas
  aprobadas, incluidas aperturas y liquidaciones rechazadas sin efectos parciales,
  edición antigua bloqueada, liquidación única, pagos exactos y rollback de
  ratings desiguales conservando snapshots congelados.
- `pnpm build`, `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: aprobados.
- `pnpm test:e2e`: 21 aprobadas. Se corrigió el selector obsoleto `.match` de la
  prueba de torneo al atributo existente `data-race-id`; no se cambió el bracket.
- `pnpm test:e2e:m04`: 4 aprobadas; M05: 2 aprobadas; M06: 2 aprobadas.
- `pnpm test:e2e:m07`: 17 aprobadas y 10 fallidas, todas en
  `tests/e2e-m07/participant-bracket.spec.ts:123`. La tarjeta de la final queda
  por debajo del límite de viewport 850px esperado. No se modificaron el layout
  ni esta prueba, conforme al alcance. TV, roster y continuidad administrativa
  aprobaron. Este gate visual permanece pendiente.
- `docker build -t derby:m07 .`: aprobado; instalación frozen incluida.
- Migración y snapshot revisados: único cambio de esquema, default 400 → 1000.
  Integración aplica las migraciones en la base dedicada descartable `_test`.
  No se aplicaron migraciones en desarrollo ni se desplegó cloud.

Una ejecución de M06 coincidió con la reconstrucción local de assets y se interrumpió
tras fallar la carga inicial. La repetición completa con build estable aprobó ambas
pruebas. Los screenshots generados por ensayos se descartaron para preservar la
evidencia histórica existente.
