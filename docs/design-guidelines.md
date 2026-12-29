# Mitemau design guidelines

Use **Twitch and Kick for interaction patterns** and **Keynote for visual presentation**. A viewer should recognize where to find a live stream, start watching, and read chat without learning custom features. The visual hierarchy keeps one clear focal point and quiet supporting UI. This suits Mitemau's first use case: friends dropping in to watch, work, and chat. Use Mitemau's own colors, copy, and branding.

This document describes the implemented UI. Update it together with UI changes instead of accumulating a separate design backlog.

## Visual foundations

| Element | Guideline |
| --- | --- |
| Layout | Content pages use a centered grid with `clamp` gutters. The **watch page is full-bleed**: a compact header, the video flush to the left edge, and the chat flush to the right edge with a 1 px divider. Do not wrap the player or chat in rounded cards, shadows, or outer margins. The **broadcasting studio** uses the same flush, square-panel workspace: panels meet with 1 px dividers, no gaps, and no border radius. |
| Typography | Use a system sans-serif stack. Page headings `2rem`, section headings `1.25rem`, body and controls `1rem`, metadata `0.8125rem–0.875rem`. Use size, weight, and spacing for hierarchy. |
| Surfaces | Neutral page background, quiet card surfaces on content pages, and a near-black player surface (`#101015`). The public chat pane uses the same near-black so the video and chat read as one surface. Use borders rather than heavy shadows. |
| Color | One accent for links and primary actions. Semantic colors (Live, errors) always pair with text or an icon. Meet WCAG AA contrast, including white controls on the player and the dark chat pane. |
| Actions | A filled button for the main action in a section, quieter buttons for secondary actions, and text labels for anything that changes media, money, or stream state. Use a familiar icon alone only with an accessible name. |

Keep navigation short: `Live streams`, `Broadcasting`, and `Account`. Staff accounts also see a `Staff` tab; staff-only moderation and approval tools live there rather than inside Broadcasting. Every primary navigation link carries a small decorative Lucide icon (`aria-hidden`) on every page; the studio adds a `Home` link back to discovery. Mark the current page. Keep keyboard focus visible, preserve reading order, and keep focus stable when data refreshes. Stack panels at narrow widths instead of clipping or shrinking controls.

## Live list

Show a grid of stream cards with a shared 16:9 placeholder, stream title, creator attribution, and a text `Live` badge. The title and thumbnail lead to the same watch page as one link. Wrap long titles and account identifiers without changing the card layout. Don't imply an unavailable stream can be watched.

```text
Mitemau                                    Live streams · Broadcasting · Account

Live streams
┌───────────────────────────┐    ┌───────────────────────────┐
│     Default thumbnail    │    │     Default thumbnail    │
└───────────────────────────┘    └───────────────────────────┘
Work and chat       • Live      Sketching           • Live
Creator …                       Creator …
```

## Watch page

The page is full-bleed and video-first. On desktop the compact header is followed immediately by the player, with the stream information directly below the video and an independent chat pane on the right. On phones the order is video → information → chat, the player uses the full width without rounded corners, and the page never scrolls horizontally.

```text
Mitemau                         Live streams · Broadcasting · Account
┌───────────────────────────────────────────┐┌──────────────────────┐
│              16:9 player                  ││ Chat            Hide │
│                                           ││ Messages …           │
│ [Mute][───]     [Sources][Theater][Full]  ││                      │
└───────────────────────────────────────────┘│ Latest 50 · …        │
• Live  Work and chat              [Share]   │ Chat…  [Chat]   │
@streamer                                    └──────────────────────┘
Details · Participant … · Sharing
```

- **Player**: keep the source aspect ratio with `object-fit: contain`. A 16:9 source fills the player; other ratios letterbox on the dark player surface. Never crop or stretch. Use the full available width on every screen size. When no participant is sharing media, keep the 16:9 player footprint with the default fallback background and the `Not sharing` / reconnecting status instead of collapsing to a text row.
- **In-video control bar**: mute/volume on the left; Video sources, Theater, and Full screen on the right. Show `Reconnect` only while the viewer is disconnected. Keep the bar inside the video's bottom edge so no separate control row takes space.
- **Stream information**: `Live` badge and title on the left of one line, with an icon-only `Share` button at the right edge that copies the public participant URL. Do not add explanatory copy beside the share control. Below are the streamer, an optional invitation link, and a `Details` disclosure listing participant IDs and sharing state. Keep `Report user` here as a secondary action.
- **Chat**: an independent dark pane reaching the bottom of the window. Only the log scrolls; the composer and sign-in prompt stay pinned below it. The pane heading is `Chat`. Do not show a connected status; while comments are connecting, show the status with a rotating spinner. A single chat toggle stays in the same top-right corner of the watch layout in both states: icon-only by default, showing the label `Collapse` while open and `Expand` while closed on hover or keyboard focus. It collapses or reopens the pane without losing the draft; do not move the show/hide control into the player controls or below the player. On phones the pane sits below the information and its log keeps a bounded height.
- **Theater** hides the site header and narrows the chat column; **Full screen** applies to the whole player and keeps the control bar usable. Both are view-only state changes: never re-subscribe, reset volume, or clear the composer.

### Player controls as icon buttons

- Use native `<button>` elements with an accessible name, a decorative icon (`aria-hidden`), and a visible label on hover/keyboard focus. Icons alone are fine for familiar controls; `Video sources` keeps its short text label.
- Keep touch targets at least 36 px. Use `aria-pressed` for toggles and `aria-expanded`/`aria-controls` for disclosure controls.
- State must not rely on color alone: the speaker glyph changes with mute, the theater glyph fills while active, and full screen swaps corner-in/corner-out glyphs. Pressed styling may reinforce the glyph.
- Use Lucide only where already imported; do not add icon fonts or a second icon set. Keep names familiar: speaker for audio, wide screen for theater, corner marks for full screen, pane glyphs for chat, rotate for reconnect. The share control uses a share icon; chat sending uses a plain text `Chat` button without a paper-plane icon.

### Video sources panel

An independent panel below the video, opened from `Video sources`. It never covers or moves the in-video control bar.

- One row per source with the source name, its state (`Playing`, `Waiting for video`, `Stopped`, `Not connected`), and a concrete action (`Stop camera`, `Resume screen share`). Keep the stopped state visible and reopen from the same row.
- When both sources play, mark the roles (`Main video`, `Small window`) and offer `Swap main video` in the inset layout.
- Offer the layout choice only when both sources play: `Main + inset` or `Side by side`. Apply it per participant, identify the selection with `aria-pressed`, and keep playback running across the switch. When one source stops, the remaining source fills the player.
- Never use picture-in-picture-style iconography for source switching; it means the browser's floating player.

### Playback and chat states

- Signed-out visitors can watch and read chat; posting shows a sign-in prompt. Video plays automatically; audio starts on the explicit `Enable sound` gesture when the browser blocks autoplay.
- Keep the broadcast state (`Live` / `Offline`) separate from the viewer connection state (`Connecting to video`, `Video disconnected` + `Reconnect`). Never present a disconnected player as a live stream starting.
- Chat messages render as `name: body`; the name is a disclosure for timestamp, profile, and `Report chat`. Fall back to a shortened account ID when no display name is available.
- Chat sending uses the `Chat` field label and the `Chat` button consistently in studio and viewer panes, keeps Enter as a newline, disables on empty/over-limit/posting, and keeps the draft when a send fails.

## Studio

The studio is a production screen, not a copy of the watch page. Order the screen around two questions: **what is going out now** and **what to press next**.

- **Preview first.** The local camera preview is the largest element on the live screen. Keep its aspect ratio, never crop or stretch, and place controls and state next to it. On phones the studio stacks vertically and the same controls live in a `Studio menu` dialog with Sources, Invitations, and Participants sections.
- **State.** Show `Offline` or `LIVE` (with elapsed time when `startedAt` is available). The device connects automatically and retries with backoff after a failure or dropped relay session; do not expose manual Connect or Disconnect controls or a persistent `This device · Connected` row. While connecting or reconnecting, show a compact status overlay on the broadcast source panel and hide it once connected. Keep `Start stream` and `End stream for everyone` as prominent, text-labeled actions; never start or end a stream without an explicit press.
- **Device vs sources.** Media sources are grouped separately: `Camera` and `Microphone` have independent enable/disable controls under `Camera & microphone`, and `Screen sharing` has its own state and stop action. A source enabled without a publication is labeled as local only / not sent. Before going live, the preparation screen also offers a local `Screen share` so the broadcaster can check the shared screen without publishing; stopping the preview or going live ends that local capture. The `Preview` panel shows local camera and screen share as one combined scene: camera fills the 16:9 frame alone, and when screen share is active it becomes the main frame with the camera as a bottom-right inset, matching the viewer's default composition.
- **Participants.** List each participant by display name, verified handle (`@id`), or a short account ID fallback, linked to their channel page; mark the current account with `(you)` instead of showing the raw account ID.
- **Layout.** Use the full-width, seamless workspace like a stream manager dashboard rather than centering a narrow column: flush square panels with 1 px dividers and no gaps or rounded card corners, matching the viewer's continuous surface. Before going live, keep `Preview` and `Go live` in separate panels with the preview as the main area; omit instruction paragraphs inside those panels. Desktop live: device and sources plus participants in the main column, chat as a right rail. Fit the desktop studio to the viewport height so chat input, device controls, and participants stay reachable without page scrolling; compact dense controls on short screens and scroll long lists inside their panels. Mobile: stacked header, preview, and menu. Keep chat and participant operations available on both.
- **Invitations** refresh in place without reloading or interrupting the preview. Show loading, empty, and a recoverable error with `Try again`; a late response must not restore an accepted invitation.

```text
Broadcast studio
LIVE  Studio test broadcast                         [Share icon] [End stream]
Chat (left)                  Sources (center)                Participants (right)
```

## States and feedback

| State | Example treatment |
| --- | --- |
| Initial load | Reserve the media or card area and show a short status such as `Loading live streams…` or `Loading stream…`. Keep existing content during routine refreshes. |
| Empty list | `No streams are live right now.` Only after a successful load. |
| Offline participant page | `Offline` with a link back to `Live streams`. Keep the permanent participant page available. |
| Live, no media | `Not sharing` / `Connection lost. Waiting for the participant to reconnect.` in Details; source rows show `Stopped` or `Not connected`. Don't offer a retry that only the sender can perform. |
| Viewer connection lost | `Video disconnected` inside the player plus `Reconnect`. Keep the stream title and `Live` state visible; they are not the same thing. |
| Player failure | Explain the failure beside the affected player and keep the rest of the page usable. |
| Request failure | Explain what failed beside the affected content and offer `Try again` where it helps. Never render an error as an empty list or as an ended stream. |
| Stream ended | Show that the stream ended, remove playback and public chat, and offer a way back to discovery. |

Announce meaningful changes with a status region and use alerts for actionable errors. Avoid repeatedly announcing unchanged statuses. Keep entered values on recoverable errors and explain unavailable actions.

## Availability

Render an action only when the current viewer can perform it. Do not show permission-gated controls as disabled placeholders: hide the entry point or replace it with a short explanation and the next valid step.

- Signed-out visitors do not see report or invitation actions; comment posting shows a sign-in prompt.
- Broadcasters without approval see their application status instead of stream setup.
- Suspended accounts see the restriction reason instead of a disabled composer or sender.
- Viewers see delete and staff controls only when the server grants them.
- Non-staff accounts do not see the Staff tab; opening `/staff` directly shows a staff-access message and never calls staff endpoints.
- Public pages show invitation shortcuts only to approved broadcasters, and never for their own page.

State-gated controls, such as Connect before a live stream or Go live before a title, may remain visible when the reason and next action are clear. Hiding a control is not authorization; every action is still checked by the server.

## Order of application

1. **Public:** shared shell and live cards, then the full-bleed watch page, chat, and playback states. Review signed-out discovery, a single live stream, a shared stream, and empty, offline, disconnected, and ended states at desktop and phone widths.
2. **Studio:** preview-first layout, device state, source groups, start/end actions, in-place invitations. Verify pre-broadcast, connecting, live, and failed/disconnected states, and that local preview is never presented as sending.
3. **Staff:** reuse the same typography, inputs, and status patterns for report triage and account lookup. Identify the target and consequences next to moderation actions. Keep internal notes and reasons separate from messages shown to the affected account.

When reviewing a screen, verify that a first-time viewer can identify who's live, start watching, tell whose camera or screen is shown, switch layouts, and find chat using only the keyboard as well as with a pointer.
