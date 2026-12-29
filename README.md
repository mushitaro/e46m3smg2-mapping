# E46M3SMG2 /// MAPPING

<!-- BEGIN:readme-switch — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
English | [日本語](README.ja.md)
<!-- END:readme-switch -->

<!-- readme: reviewed 0.3.0 -->

Reads the calibration of the BMW E46 M3's SMG II transmission ECU (Siemens SMG2, software 510, DS2 `0x32`) out of the car, shows it as named values, and saves your edits to a file. A TSUNAGI///M tool in the MAPPING category.

## Use it

<!-- BEGIN:readme-open — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- ACW build (AGENTS Co-WORKS): <https://e46m3smg2-mapping-preview.pages.dev/>
- Anyone can use it, free of charge, without signing in.
<!-- END:readme-open -->

- Runs on: a PC (Chrome or Edge, Web Serial) or Android (Chrome, WebUSB). Not on iOS, which has neither. `/link-check` in the app says which route your device has.
- Needs: a K+DCAN cable with the ignition on and the engine stopped — or only a file you already have.
- Without a sign-in: reading from the car and saving to a file. Decoding and editing with the XDF, and comparing with STOCK, are there once you sign in.
- No car at hand: PRACTICE MODE on the hub runs the whole path against a simulated ECU.

## With your AI

<!-- BEGIN:readme-ai — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
- **Free MCP server (MAPPING)**: your AI reads the files you give it and computes from them, on your own computer, with no sign-in: `npx -y matrix-tsunagi mcp mapping`
- About MOROMI: [MESH](https://m3.tsunagi.app/en/mesh)
<!-- END:readme-ai -->

- The free server reads an SMG II file (ZB number, checksum), decodes its calibration with an XDF you supply, and compares two files. It runs this repository's own code: `npx matrix-tsunagi mapping smg2 read smg.bin --xdf Siemens_SMG_II_510_512K.xdf`

## What it can do

Anyone, without a sign-in:

- **Read the calibration window (24 KiB)**, always twice and compared. About two minutes.
- **Read the whole flash (512 KiB)**, about 18 minutes, or 36 with a second pass to compare. Stopped or cut short, what arrived is kept and can be saved.
- **Find where the calibration is** (PROBE): reads the identification at each candidate and reports what it found; you can also set segment and base by hand.
- **Open a `.bin`** you already have, 24 KiB or 512 KiB, and check its checksum.
- **Save to a file** (EXPORT) what was read or opened.
- **Keep every file you have held** on the device, to reopen later.

With MOROMI, signed in, also:

- **Show every item of the MS4X definition by name** (111, all editable) as a table, graph, bit field or shift points, with this project's corrections applied and marked.
- **Edit**, with each value held as the raw number the flash stores and refused or limited where it would not fit. EXPORT then saves the edited `.bin` with its checksum corrected and a text file listing every change; no byte outside the edited cells and the checksum moves.
- **Compare with STOCK**: your edits against the file as it was read and BMW's four factory calibrations, item by item.
- **See what the definition does not cover**, and, from a 512 KiB file, the disassembled program: which functions read which item.
- **Check a write before anyone makes one** (FLASH): the preconditions, and what would be erased. Nothing is written.
- **SYNC** a session (the file, how it was read, your edits) to your account, to open on another device. A record of each read and failure is filed, so that a fault can be looked into.

The XDFs and the factory calibrations are other people's, and are served to signed-in owners only.

## Safety

- Writes to the car: nothing. Only read telegrams are sent. The link package refuses at load time to hold a write (`packages/ds2-smg2`, `assertReadOnly`), and `CAPABILITIES.canWriteToEcu` is `false`.
- Cannot be undone: nothing here. A file you save and then put into an ECU with another tool is another matter: there is no known way to recover an SMG2 whose erase failed ([why](docs/measured-facts.md), in Japanese).
- Keep the file exactly as it was read as a backup. Use it entirely at your own risk; the app asks you to agree to that before it opens.
- PRACTICE simulates the device, not the link: the same code talks to it. What it produces is marked as invented.
- A person grants a new device, on the screen. The AI does not.

## How it works

- `packages/ds2-smg2`: memory layout, read-only link, PROBE. `packages/ds2-smg2-write`: composes write telegrams for the FLASH checks; the app has no path that sends them.
- `packages/ds2-transport`: the DS2 line settings, the choice between Web Serial and WebUSB (FTDI), and the trace.
- `packages/mate`: the two cables and the link above them, which waits, repeats reads and keeps order. A copy of the `mate-tsunagi` repository: change it there, then copy with `scripts/vendor.mjs`.
- `packages/ds2-smg2/src/ported/ds2-tool`: the parts of the telegrams that are ported from karter16's MSS54 DS2 Tool, kept apart from the app's own code.
- `packages/xdf-engine`: TunerPro XDF parser, validator and codec. `packages/c166`: the disassembler.
- `src/app/page.tsx`: the shell; the hub's face is derived from state. `src/lib/ownerApi.ts`: the one way to the API.
- `functions/`: the gate (a copy of tsunagi-m3's, byte for byte) and the SYNC API; every query is by owner.

Long stories, in Japanese: [what was measured, and why there is no write](docs/measured-facts.md), [the tuning surface](docs/tuning-tool.md), [PWA, phones, SYNC and deployment](docs/pwa-and-sync.md), [running it locally](docs/development.md), [a session at the car](docs/vehicle-session.md), [the full flash analysed](docs/full-image-analysis.md), [the write protocol](docs/smg2-write-protocol.md).

## Development

```bash
npm install
npm run hooks:install      # once: check-public-tree before each commit
npm run dev                # http://localhost:5047, the screen only
npm test
npm run e2e                # connect to save, pressed through the screen, on a simulated car
npm run typecheck          # the app and functions/
npm run gate:verify        # the gate is the canonical one
npm run check:public-tree  # nothing that must stay out is tracked
npm run build              # the local-only build
npm run build:preview      # the ACW build
npm run preview            # the ACW build with its gate, functions and D1, on 5048
```

Not in this repository: the MS4X XDFs (`public/xdf/`, `packages/xdf-engine/fixtures/`), BMW's factory calibrations (`public/factory/`, `E46_v74/`) and anything read from a real car (`data/`). Tests that need them skip; a skip is not a pass. What goes where: [docs/development.md](docs/development.md).

## Release

<!-- BEGIN:readme-release — tsunagi-m scripts/readme.mjs --write; do not edit by hand -->
| Environment | Address | What it is |
|---|---|---|
| ACW | <https://e46m3smg2-mapping-preview.pages.dev/> | The development branch |

Releases follow TSUNAGI///M's `tsunagi-m-release`.
<!-- END:readme-release -->

`npm run deploy` is the only way out, and refuses unless the gate, the public tree, the working tree, `origin/main` and the build are all what they should be (`scripts/deploy.mjs`).

## Privacy

Not signed in, the ACW build sends nothing: what you read, edit and save stays on your device. It only fetches the app, checks for a new version and checks whether you are signed in. Signed in, SYNC sends the session you save, and a record of each read and failure is sent; both can be deleted in the app. The first screen says what, when and why, and nothing is sent before it is answered. The local-only build never sends anything. [Privacy policy](https://m3.tsunagi.app/en/privacy-policy#preview)

Kept on the device: the files you have held and their edits, and, on a device you have signed in on, records waiting to be sent.

## License and credits

MIT ([LICENSE](LICENSE)), except the ported folder below. The XDF definitions are the **MS4X Dev Team**'s, supplied by Olza; the factory calibrations are BMW's. Neither is in this repository ([THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)). `packages/ds2-smg2/src/ported/ds2-tool` is ported from **karter16**'s [MSS54 DS2 Tool](https://github.com/karter16/MSS54-DS2-Tool-Public) and is not covered by the MIT licence; to use it in a project of your own, ask karter16. The app's CREDITS names the people it is built on.
