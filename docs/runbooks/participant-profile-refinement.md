# Refinación visual de Perfil del participante

Referencia: diseño adjunto aprobado para foto y formulario. Alcance limitado al
editor existente; se conserva el comportamiento de la aplicación.

## Cambios

- Foto circular de 120 px, cámara superpuesta y controles centrados: Cambiar foto,
  formatos/límite y Quitar foto. Se conserva el fondo crema y acento borgoña.
- Nombre y apodo con etiquetas e iconos, borde verde de 2 px visible por defecto,
  alto mínimo de 48 px, texto de 16 px y foco de teclado visible.
- Guardar mi perfil como acción principal verde; conserva los bloqueos existentes.
  Actualmente el formulario permite guardar sin cambios: no se agregó dirty state.
- Sin foto se muestra Cambiar foto y se conserva el fallback de iniciales. Quitar
  foto sigue apareciendo únicamente cuando hay una foto guardada.

## Archivos y reutilización

- `apps/web/src/participant-profile.css`: estilos exclusivos de estas dos tarjetas.
- `apps/web/src/tournament.tsx`: clases e iconos en OwnProfile, sin alterar handlers,
  validación, valores, límites ni condiciones del fieldset.
- `apps/web/src/photo-editor.tsx`: presentación optativa del participante sobre el
  mismo PhotoEditor, ParticipantPhoto, input de archivos, cámara y diálogos.
  Admin conserva su presentación por defecto.
- `apps/web/src/participant-art.tsx`: amplía ParticipantIcon con galería, papelera,
  etiqueta y guardar; reutiliza el icono de persona sin cambiar los existentes.
- `tests/e2e/participant-profile.spec.ts`: cobertura de presentación, teclado,
  formatos/tamaño, selección vacía, estados bloqueados y prevención de doble envío.
- `tests/e2e/photos.spec.ts`: ajusta la etiqueta sin foto del participante y verifica
  guardados de nombre, apodo y ambos, con recarga y lectura del estado persistido.
- `playwright.participant-design.config.ts`: incluye la prueba de Perfil.
- Este informe y `docs/evidence/participant-profile/`: evidencia con datos ficticios.

No se modificaron cabecera, título de página, selector, indicador de sincronización,
footer, navegación ni sección/botón de cierre de sesión. Torneo, Apuestas, Tabla,
Admin y TV conservan su presentación y comportamiento. Sin backend, migraciones,
contratos, dependencias ni peticiones nuevas. No se hizo commit, push o deployment.

## Verificación local

- `pnpm build`: correcto (advertencias de anotaciones de Rollup en Zod).
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`: correctos.
- `pnpm test`: 216 pruebas correctas.
- `pnpm test:integration`: 198 pruebas correctas sobre PostgreSQL local dedicado
  `derby_test`; no se usaron datos de desarrollo ni producción.
- `pnpm test:e2e:participant`: 41 pruebas correctas en Chromium.
- `pnpm test:e2e`: 51 pruebas generales y 1 escenario integral de fotos correctos
  en Chromium. Incluye recorte/cancelación/reintento, sustitución/retirada, fallback,
  sincronización con TV y los tres guardados del perfil con persistencia tras recarga.
- Reejecución focalizada de Perfil: 1 prueba correcta para capturar evidencia final.

Perfil comprobado a 320, 360, 375, 390, 414, 430, 768 y 1440 px: sin scroll
horizontal, campos iguales, controles centrados y pestaña activa preservada.
Se verificó navegación por Tab, nombres/apodos largos, iniciales sin foto,
validación nativa, rechazo del servidor, estado pendiente y bloqueo por pausa/cierre.
Un doble clic produce una sola petición. Vista reducida de 320 × 480 para comprobar
que Guardar se puede desplazar por encima de la navegación fija.

## Evidencia y límites

- [Perfil móvil](../evidence/participant-profile/profile-390.png).
- [320 px con valores largos](../evidence/participant-profile/profile-320.png).
- [Escritorio](../evidence/participant-profile/profile-1440.png).
- [Formulario bloqueado](../evidence/participant-profile/profile-disabled-390.png).

La foto de las capturas es una imagen sintética de prueba; no se incorporó la foto
familiar de la referencia. Se mantienen las proporciones del sistema existente,
sin copiar la resolución fija ni añadir gradientes. Revisión visual en Chromium;
pendiente comprobación en Safari/iOS y con teclado virtual en un dispositivo real.
La selección vacía se automatizó con el input nativo; no se controló el diálogo del
sistema operativo. No se ejecutaron suites específicas M04–M07 ni Docker para este
cambio visual; la suite de participante sí incluye sus fixtures visuales pertinentes.
