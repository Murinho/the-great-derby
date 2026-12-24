# Participant mobile redesign — 2026-12-21

Implemented the approved Torneo/Apuestas references on `feat/m08-visual-polish`.
The images guide appearance; edition metadata, profiles, race identities, results,
ratings and financial values continue to come from validated API snapshots.

## Presentation

- `participant-design.css` centralizes the participant palette, spacing, surfaces,
  typography and interaction treatment. Playfair Display is installed at an exact
  version and bundled locally. Inter uses a participant-specific font-face alias
  so visiting this route cannot change administration or TV typography.
- `participant-masthead.tsx`, `participant-art.tsx` and `participant.tsx` provide the
  selected edition's actual year, forest masthead, pine/berry SVG, reusable icons,
  trophy and winter scenery. `AuthSurface` has a presentation-only masthead slot
  using its existing session observer, including after login clears the cache.
  Login, logout, authorization and recovery handlers are unchanged.
- `predictions.tsx` preserves all five destinations, selection, unread balance
  indicator and submission guards. The safe-area-aware bottom bar uses ivory,
  green and a burgundy active item. Saldo, classification, profile, admin and TV
  content receive no dedicated redesign.
- `tournament.tsx`, `participant-bracket.tsx` and `participant-roster.tsx` use the
  warm selector, status pill, horizontal latest winner, introduction, mirrored
  vertical bracket, stronger final, compact legend and participant cards. Their
  companion styles replace the previous skins. Latest winner data and rounding
  still use `latestFinalizedRace`/`winnerPresentation` unchanged.
- The bracket reuses its existing persisted relationships and geometry, including
  byes and round-of-32 support. Both shortcut buttons now focus and scroll to the
  real relevant card, respecting reduced motion. Updates preserve canvas scroll.
  Long names remain available in the existing accessible match detail dialog.
- `betting-summary.tsx`/`.css` and participant-scoped betting rules cover winning,
  losing, absent, refunded, current, confirmed, waiting and unavailable states.
  `betting-view.ts` reuses the same settlement projection/revision checks to retain
  the preceding official summary alongside the current prediction form. No payout
  formula, Elo calculation, schema, backend rule or synchronization code changes.
- Removed superseded participant navigation/header rules from `predictions.css`
  and `recovery.css`. No production fixture data or screenshot backgrounds added.

## Verification

Passed locally:

- `pnpm install --frozen-lockfile`
- `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm build`
- `pnpm test`: **185** tests
- `pnpm test:integration` against the dedicated disposable `derby_test` database:
  **164** tests; no development database reset
- `pnpm test:e2e`: **39** tests
- `pnpm test:e2e:participant`: **32** tests using read-only API fixtures
- `pnpm test:e2e:m04`: **4** tests, including real prediction submission/review,
  delegated consent, confirmations and the masthead immediately after login
- `git diff --check`

The responsive suite checks 320, 375, 390, 430 and 1200 px, plus existing wider
1280/1440 px coverage. It exercises four-person, 16-person and 25-person brackets,
no results, completion, corrections, pending slots, byes, elimination, detail
access, exact connector attachment, long names, very large DC values, zoom/text
enlargement, empty/loading/error states, official refunds and split public/private
refreshes without losing the betting draft. Unit topology coverage includes
2, 3, 5, 8, 9, 12, 16, 17, 24, 25 and 32 entrants.

Visual review compared the masthead, tournament overview, bracket/final, roster and
previous-race summary with all five approved references. Corrected artwork/text
collisions, Elo wrapping and the post-login masthead. Navigation targets are at
least 44 × 44 px. Measured text contrasts on the card surface: primary 11.85:1,
secondary 5.75:1, dark gold labels 6.17:1, positive 6.95:1, negative 6.88:1.

The first broad run found an outdated test locator (`Edición del torneo`); it now
uses the existing accessible combobox name `Edición`. A development-server profile
assertion timed out once and passed in subsequent targeted and full runs. The
latest-winner layout assertion now checks the approved name-above-Elo composition.
Build succeeds with existing Rollup notices about third-party Zod comments.

## Visual evidence and limits

Synthetic, read-only fixture screenshots only:

- [Tournament overview](../evidence/participant-mobile/tournament-390.png)
- [Central final](../evidence/participant-mobile/final-390.png)
- [Participants](../evidence/participant-mobile/participants-390.png)
- [Winning previous bet](../evidence/participant-mobile/won-390.png)
- [Losing previous bet](../evidence/participant-mobile/lost-390.png)
- [No previous bet](../evidence/participant-mobile/no-bet-390.png)
- [Open prediction](../evidence/participant-mobile/open-prediction-390.png)
- [Confirmed prediction](../evidence/participant-mobile/confirmed-prediction.png)

Artwork intentionally uses lightweight SVG shapes. Currency, Elo and roster names
use readable interface typography; additional financial details remain available
below the summary. Very long bracket labels are clamped with full detail on tap.
Chromium was verified locally; physical devices and Safari were not tested in this
pass. No cloud/deployment or Docker packaging verification was needed for this
frontend-only change. This report does not close the entire M08 milestone.

## Follow-up — intro landscape proportions

Replaced the intro's distorted 600 × 130 landscape in a 72 × 90 CSS box with
`TournamentLandscape`, a dedicated 360 × 240 SVG that preserves its aspect ratio.
The trophy, broad pines and rolling hills now share one coordinate system, so the
trophy scales with its surroundings. The generic winter artwork used elsewhere
is unchanged. The existing trophy paths are reused without changing their output
in betting or the final.

The intro's copy and controls explicitly sit at z-index 1 above artwork at
z-index 0. The artwork cannot intercept input. Supporting copy can use the full
content width and overlap the drawing while remaining in front of it. Visual
review confirmed natural tree proportions and an unclipped trophy at all five
supported viewport widths. The existing responsive test also captures the intro
separately for review:

- [320 px](../evidence/participant-mobile/tournament-intro-320.png)
- [375 px](../evidence/participant-mobile/tournament-intro-375.png)
- [390 px](../evidence/participant-mobile/tournament-intro-390.png)
- [430 px](../evidence/participant-mobile/tournament-intro-430.png)
- [1200 px](../evidence/participant-mobile/tournament-intro-1200.png)

Revalidated lint, formatting, types, build, the 185 unit tests and the 32 participant
browser tests. No database or backend changes were needed for this artwork fix.

## Follow-up — legend trees and foreground copy

The legend below the bracket now uses `LegendLandscape`. Its corner trees reuse
the proportional pine artwork in separate square SVG viewBoxes with uniform
scaling. Only the continuous snowfield fills the card width, so resizing the
legend cannot squash its trees. Intro, bracket-canvas and betting artwork retain
their existing presentation.

The legend is an isolated stacking context: decorations sit at z-index 0, while
the definitions and instructions sit at z-index 1. A thin cream text halo keeps
the copy readable where it crosses a tree. Decorative elements ignore pointer
events. The existing responsive test captures the legend separately at 320, 375,
390, 430 and 1200 px; each capture was visually reviewed.

Passed lint, formatting, typecheck, build, 185 unit tests and 32 participant browser
tests. The final readability adjustment also passed the five responsive tournament
checks. [Updated legend preview](../evidence/participant-mobile/tournament-legend-390.png).

## Follow-up — matching bracket footer

The bracket footer and legend now share `CornerLandscape` (renamed from
`LegendLandscape`), including the same uniformly scaled pines and snowfield.
The bracket's decoration sits in an isolated frame outside the horizontal scroll
container, keeping its corners visible during exploration. The existing canvas
remains at z-index 1 above the decorative layer; round labels receive the same
cream halo as legend copy. Match geometry, connectors and scrolling behavior are
unchanged. The existing five-width responsive test captures the footer separately.

Visually reviewed 320, 375, 390, 430 and 1200 px. Passed lint, formatting, typecheck,
build, 185 unit tests and 32 participant browser tests, including connector
attachment, live corrections and scroll retention for 16- and 25-person brackets.
[Updated bracket footer](../evidence/participant-mobile/bracket-footer-390.png).

## Follow-up — participant section titles

Saldo, Tabla and Perfil now show “Mi Saldo”, “Clasificación” and “Perfil” above
the edition selector, using the same shared heading typography as Torneo and
Apuestas. Removed the former balance/profile headings below the selector.
Headings remain visible while edition data loads. Updated existing balance
notification checks for the title casing and to await wallet content explicitly.
Each new title aligns with its edition selector's left edge; the original
Torneo/Apuestas heading insets are preserved. The classification browser check
now expects the accented page title to be visible. Alignment was also measured
across all five sections at 320, 390 and 1440 px.

Passed lint, formatting, typecheck and build; the participant suite passed all
36 checks, followed by 17 focused balance/navigation/responsive checks after
removing the old balance heading. Browser inspection confirmed matching font,
size, weight, line height and letter spacing across all five sections at 320,
390 and 1440 px, with one section title above each selector and no overflow.

## Follow-up — CI shortcut scroll synchronization

The responsive tournament test now waits for the focused card to reach its
vertical center after “Mi recorrido” before clicking “Ver final”. Focus is
immediate, while smooth scrolling is asynchronous. Playwright's automatic scroll
to the next button could interrupt the first animation and leave the final below
the visible area. The wait checks geometry with the existing polling timeout;
the final visibility assertion remains in place. Application behavior is unchanged.

Reproduced locally in Chromium at 320 px with temporary CDP CPU throttling
(`Emulation.setCPUThrottlingRate`, rate 6), two workers and no retries: the original
test failed all four repetitions at the reported final visibility assertion;
the synchronized test passed all ten repetitions. The temporary throttling and
diagnostic instrumentation are not part of the test change.

Validation: `pnpm test:e2e` passed all 51 main scenarios and the isolated photo
scenario; the six participant design scenarios also passed with reduced motion.
Build, lint, formatting, typecheck and all 227 unit tests passed. Integration,
milestone-specific E2E and Docker checks were not rerun for this test-only change.
Remote CI remains pending publication of the fix.
