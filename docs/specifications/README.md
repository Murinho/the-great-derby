# Especificaciones v1.0 — snapshot de consulta

La [decisión Elo 1.1](../decisions/2026-12-21-elo-base-odds.md) reemplaza las reglas
Elo/cuotas anteriores para nuevos cálculos. Estas copias conservan fielmente la
fuente histórica; no se ha modificado Notion.

Recuperadas de Notion el 2026-12-15 sin modificar las fuentes. Cada archivo
conserva el contenido devuelto, origen, título y fecha de edición de la fuente.
Las marcas «pendiente/no implementado» describen la fuente al capturarla, no el
estado del código. Los índices conservan enlaces a subpáginas no exportadas;
consultarlas antes de implementar sus funcionalidades en próximos milestones.

- [01 — Art Direction & Brand Identity](43654992a5b0817f9083e977e0535c9e.md)
- [02 — Design System & UI Components](43654992a5b081868377e2880a5ae7e1.md)
- [Product Design & UX](43654992a5b081a4aa07dd9ee3bbaeb9.md)
- [06 — API Design & Contracts](43754992a5b081049726c2fd34b862e0.md)
- [06.5 — API Validation & Decision Records](43754992a5b0810789d8c496b3849f3e.md)
- [05.3 — Data Integrity & Numerical Precision](43754992a5b0810a8b81ec767563c82a.md)
- [19 — Architecture Decision Records](43754992a5b08111beabc2896c833522.md)
- [05.1 — Detailed Database Schema](43754992a5b081268603e1a87111c39c.md)
- [14 — Repository & Developer Experience](43754992a5b08138ae39c4b2a5d97081.md)
- [06.1 — Endpoint Catalog & Authorization](43754992a5b0813a8c88f9d4bd179309.md)
- [06.2 — Read Models & Shared Contracts](43754992a5b0813ebc4ed9e444e0f8dd.md)
- [Technical Architecture & Infrastructure](43754992a5b08142ab73d091d395a818.md)
- [02 — Technology Stack & Rationale](43754992a5b0814c8586ee0fd8dfb770.md)
- [05.6 — Database Validation & Decisions](43754992a5b08154ae6ad163820f6c1a.md)
- [M01 — Project Foundation](43754992a5b0815691cee1639fbf3ac7.md)
- [03 — System Architecture & Boundaries](43754992a5b081689c2aef29d29893ae.md)
- [05.5 — Query Patterns & Historical Data](43754992a5b08168bc5edbf140b90f35.md)
- [05.4 — Transactional Data Model](43754992a5b08173805ad49b19af2484.md)
- [06.3 — Domain Commands & Transaction Contracts](43754992a5b081898885f0b082932285.md)
- [05 — Data Model & Persistence](43754992a5b0819d874ddb93afdc24c9.md)
- [Development Roadmap & Implementation Strategy](43754992a5b0819e9327c94d4ebc2629.md)
- [Functional Design & Business Rules](43754992a5b081aaa467f49547ae7a2e.md)
- [13 — Infrastructure & Deployment](43754992a5b081b4b748cdcb36547e80.md)
- [05.2 — Entity Relationship Diagrams](43754992a5b081cfb3c2fb06402a19bc.md)
- [06.4 — Real-Time & API Integration](43754992a5b081d68bbfdd336c1cde52.md)
- [15 — Testing Strategy](43754992a5b081df8d88ef5ede238f05.md)
- [16 — Acceptance Criteria & Testing](43754992a5b081f3a196db560805e61b.md)

## Fuentes adicionales consultadas para M02 (2026-12-15)

- [M02 — Authentication & Account Management](43754992a5b081348567facd364e84b9.md)
- [02 — User Roles & Permissions](43754992a5b08152b420eb1668fb58c3.md)
- [03 — Accounts & Character Customization](43754992a5b081e4a289d25e562979a3.md)
- [09 — Authentication & Security](43754992a5b08171ada8e48656892e4b.md)
- [03 — Character Design System](43654992a5b08175a7f6dfa5610ad8d8.md)
- [04 — Public Web Experience](43654992a5b081bb819dd5e7fa1ba9f7.md)
- [05 — Administrative Experience](43654992a5b08180bf65fafabeeb3b25.md)
- [06 — TV & Broadcast Experience](43654992a5b081cc835bda4d10302f0b.md)

Ampliación de consulta M03 (2026-12-16): snapshot del milestone y subpáginas
funcionales 01/05/07/08/11/13/17, además de integridad/concurrencia de arquitectura.
Se conservan sus versiones/fechas originales; no se modificaron las fuentes Notion.


Consulta M04 (2026-12-17 UTC): se releyeron en Notion el milestone M04, 06.1–06.3,
05.3/05.4, criterios de aceptación, reglas de apuestas/monedero/Elo y diseño 02/05.
La fuente no fue modificada. El [snapshot M04](43754992a5b081bc8127d5a786bbc957.md)
conserva el contenido recuperado; el reporte registra evidencia del código por separado.
Las referencias visuales aprobadas fueron inspeccionadas desde Downloads/m4-1.png
y Downloads/m4-2.png; no constituyen datos del torneo.

Consulta M05 (2026-12-17): milestone y sus dos tableros visuales recuperados de
Notion e inspeccionados; se conservaron snapshots nuevos de reglas físicas,
lifecycle, pronósticos/liquidación y poderes. API 06.1–06.3, datos 05.1/05.3/05.4,
aceptación y diseño público/admin se consultaron junto al código M04.
La fuente Notion permanece sin cambios. Evidencia de implementación separada en
[reporte M05](../runbooks/m05-report.md).


Consulta M06 (2026-12-17): se recuperaron de Notion M06/M05, BR, lifecycle,
clasificación, campeonatos, recuperación, API 06.1–06.3, datos 05.1/05.3–05.6,
aceptación, diseño 02 y preservación 17. Se inspeccionaron las tres imágenes de
Visual Proposal de M06, incluida la corrección 2026; no se usan como interfaz.
Snapshots adicionales:

- [M06 — Recovery, Leaderboard & Championships](43754992a5b081a69249d6ff3042516b.md)
- [12 — Championships & Achievements](43754992a5b0811fb07aefa537dcd2fd.md)
- [15 — Edge Cases & Recovery](43754992a5b081518d2cdb61f0a447bd.md)
- [17 — Backup & Historical Preservation](43754992a5b0816cb00dfbafd670082c.md)

No se modificó Notion. El estado pendiente de las fuentes no sustituye la evidencia
local del [reporte M06](../runbooks/m06-report.md).
