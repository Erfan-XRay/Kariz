# Kariz panel design system

The visual language of the web panel: "Kariz at night". This document is the reference for
building it.

> The panel and the docs site share one set of tokens,
> [panel/web/src/tokens.css](../panel/web/src/tokens.css), rebuilt since this was written: calmer in
> colour and with no gold outlines. The metaphor (1), the roles of the colours (2), the type (3) and
> the rules for status and contrast hold for both.

To see every screen without a server, run the
panel with sample data: `npm run demo` in [panel/web](../panel/web/) (the
[live demo](https://erfan-xray.github.io/Kariz/try/) of the docs site is the same).

## 1. The metaphor, applied

| Thing in Kariz | On screen |
|---|---|
| A server | A well: a shaft from the horizon down, with a spoil mound on top |
| A tunnel | An underground channel between two wells |
| Traffic | Water particles in the channel; speed and density follow throughput |
| A healthy tunnel | Turquoise water flowing |
| A stopped tunnel | An empty channel, a dashed outline |
| A failing tunnel | Still water turning red at the break, a pulse where it fails |
| The page | A cross-section: sky above the horizon (navigation, titles), earth below (content in strata) |

## 2. Colour

Components use semantic tokens only.

| Role | Token | Use | Do not use for |
|---|---|---|---|
| Accent | `--accent` | primary buttons, focus ring, selection, active navigation | status |
| Water | `--water` | live traffic, "connected", healthy | buttons, links |
| Warning | `--warn` | degraded, restarting, a certificate close to expiry | |
| Danger | `--danger` | down, errors, destructive actions | |
| Lines | `--line`, `--line-strong` | the hairline between strata, borders of fields | text |

Status never relies on colour alone: every state also has an icon and a word.

Every text token has a contrast of at least 4.5:1 on the surfaces it is used on; the axe tests of the
panel and the site check it in both themes.

## 3. Type

| Font | Role | Why |
|---|---|---|
| Space Grotesk | UI text, headings, numbers | geometric and technical, with character; a variable font (22 KB, Latin) |
| Dastkhat | Persian text | made for interfaces, with square dots that match the geometry of Space Grotesk; the NoEn cut (no Latin letters), variable (95 KB) |
| IBM Plex Mono | addresses, ports, tokens, logs, config | clear `0`/`O` and `1`/`l`, calm in long logs |

Dastkhat is limited to Arabic script with `unicode-range`, so mixed lines like
«تانل روی 203.0.113.5:3080» set the address in Latin type. Digits follow a setting
(Persian or Latin); addresses, ports and versions are always Latin.

Scale: 12 / 14 / 16 / 20 / 28 / 40 / 64 px. Body 16 px with line height 1.55. Key numbers
use tabular figures (`font-variant-numeric: tabular-nums`) so they do not jump while they
update.

## 4. Space, shape, surfaces

- A 4 px grid: 4, 8, 12, 16, 24, 32, 48, 64.
- **Strata, not cards.** A page is a stack of full-width bands (`--stratum-1`, `-2`,
  `-3`, deeper is darker in Night and darker sand in Dawn), divided by a 1 px gold
  hairline. Within a band, content is laid out in columns, without boxes around each item.
- Small radii: 4 (chips), 8 (buttons, fields), 14 (dialogs). Bands have none.
- A faint grain (an SVG noise, `--grain-opacity`) over the earth, never over text-heavy
  areas at more than 7 %.
- Shadows only on things that float: dialogs, the command palette, menus.

## 5. Layout

- **Desktop:** a side rail (icons with labels, 76 px; 240 px when expanded) on the
  start side, mirrored in RTL. The sky strip across the top holds the page title,
  search (`Ctrl+K`) and the account. Content below the horizon.
- **Mobile (below 768 px):** the rail becomes a bottom bar of at most five items; the map
  becomes a vertical list of channels.
- Breakpoints 375, 768, 1024, 1440. No horizontal scroll at 375 px.

## 6. Motion

| Token | ms | For |
|---|---|---|
| `--dur-micro` | 120 | hover, press |
| `--dur-short` | 200 | toggles, chips, tooltips |
| `--dur-mid` | 320 | drawers, panels, list changes |
| `--dur-long` | 560 | page transitions |
| `--dur-scene` | 900 | signing in: out of the gallery, to the light |

- Enter with `--ease-out`, leave with `--ease-in` and about 30 % faster.
- Water uses `--ease-water` and constant speed along a path.
- Only `transform` and `opacity` are animated; particles are drawn on a canvas.
- Everything moving has a meaning (traffic, a state change, where something went).
- `prefers-reduced-motion` and the low-power switch: particles stop (the channel shows
  a still gradient whose brightness follows throughput), transitions become short fades,
  the loader stands still, with its water in it.
- Animation pauses in a hidden tab and for parts of the map off screen.

## 7. Signature pieces

- **Logo:** three wells, each deeper than the last, with the light in them and the water under
  them. [assets/logo.svg](../assets/logo.svg) is the one source; [brand/render.mjs](brand/render.mjs)
  makes every icon, the README banner and the link preview card from it.
- **Loader:** a qanat being dug: the ground, four wells one after the other, then the water runs.
  Used at start-up and while the map is on its way; lists show their own shape while they wait.
- **Sign-in:** inside the gallery: light down the wells, running water, a bucket and a lamp
  (panel/web/src/gallery.ts; the site's front page walks through the same one). A key pressed
  drops into the water, a refusal makes the lamp gutter, success walks out into the light.
- **The map:** wells on the horizon, channels between them, particles for traffic. Hover a
  channel for its numbers; click it to open the tunnel.
- **Odometer numbers:** counters roll digit by digit when they change.

## 8. Accessibility

- Keyboard reaches everything; the focus ring is `--focus-ring` and always visible.
- Touch targets at least 44 x 44 px.
- The map has a text alternative: a list of tunnels with their state and throughput.
- Live numbers update politely (`aria-live="polite"`, at most every few seconds).
- Labels above fields, errors under the field that caused them.

## 9. Screens

What each screen of the panel settles:

| Screen | Pattern |
|---|---|
| **Sign-in** | The gallery of a qanat, with the form beside it: the password or a one-time link. Success walks out into the light; failure shakes the field once. |
| **Map** (home) | What needs a hand first, then one sentence on how things are, the live cross-section with the total rate, the tunnels by traffic and the load of the servers. |
| **Servers** | A card (or a row) per server: a well whose water level is its CPU load, the meters, its addresses, its usage, and the actions in a menu. An offline server says why and how to bring it back. |
| **Add a server** | A dialog: a name and one command with a join code that works once and counts down from 10 minutes. The other ways to join are a click away. The dialog waits with the qanat loader and turns to water when the server connects. |
| **Tunnels** | Filters with counts (all, flowing, broken, stopped), search over names, servers and ports, and a table with transport, ports, state, uptime, live rate and this month's usage. |
| **Tunnel detail** | The tunnel as one channel between its two wells, with the actions. A broken tunnel gets a diagnosis first: what fails, the likely cause, the steps, and a button for the common case. Under it four tabs: overview, usage, tools (speed test, benchmark) and schedule. Delete asks for the tunnel's name. |
| **The wizard** | Full screen, four steps: servers, ports, connection, build. The answers are guessed where they can be, the special settings are folded away with what they hold now on the line, and a drawing fills with water as the tunnel takes shape. The last step reads everything over, checks the ports and builds with a checklist; a failure puts both servers back. |
| **Networks** | The private GRE and VXLAN networks between the servers, with their links, addresses and MTU. |
| **Logs** | Both sides of a tunnel by time: filter by level, search, pause. It follows new lines. The events are beside it. |
| **Settings** | A list of parts, each with its own address: security, updates, Telegram, usage, backup, appearance. On a phone, the list first and one part at a time. |

Everywhere: `Ctrl+K` opens pages and commands; `Esc` closes a dialog or the wizard. Addresses, paths and ports are isolated as left-to-right text inside Persian sentences.

## 10. Fonts and licences

`fonts/` holds the three fonts (SIL Open Font License 1.1, texts next to them):
Dastkhat by Dastyar (based on Vazirmatn by Saber Rastikerdar), Space Grotesk by Florian Karsten, IBM Plex Mono by IBM.
