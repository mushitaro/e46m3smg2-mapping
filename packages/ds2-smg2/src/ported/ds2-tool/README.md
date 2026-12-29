# Ported from karter16's MSS54 DS2 Tool

The files in this folder are ports of **karter16**'s
[MSS54 DS2 Tool](https://github.com/karter16/MSS54-DS2-Tool-Public), reworked in TypeScript for this package.

- **Credit:** karter16.
- **Terms:** this folder is not covered by the MIT licence at the root of this repository. The tool's own
  terms are in [its repository](https://github.com/karter16/MSS54-DS2-Tool-Public/blob/main/License.md).
  To use these files in a project of your own, ask karter16.

Everything the app adds of its own stays outside: which cable is used, how it waits, repeats and recovers,
how a late answer is told from the right one, what may be sent, and the SMG II's memory. Code that comes
from the tool goes in here, with its credit.

| File | What it holds |
|---|---|
| `frame.ts` | Frame and checksum, control bytes, status bytes |
| `memory.ts` | The payload of a memory read |

`npm run verify:ported` fails when a file here has no row or no credit, when a name defined here is defined
again outside, and when a file outside says that it follows the tool.
