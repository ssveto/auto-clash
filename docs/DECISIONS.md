# DECISIONS.md

Running log of decisions and open issues. Update this at the end of every session
(see the session rules in `docs/nfs-godot-plan.txt`).

## 2026-10-09 — Phase 0: repo, contracts, skeleton

- **D001** Repo layout fixed to `/docs`, `/relay`, `/controller`, `/game`, `/tools/nfs`.
- **D002** Transport is plain WebSocket (`ws`), **not** Socket.IO, because Godot's
  `WebSocketPeer` cannot speak the Socket.IO protocol. See `docs/PROTOCOL.md`.
- **D003** The relay is TypeScript compiled with `tsc`, ESM (`NodeNext`). Relative imports
  need explicit `.js` extensions. Phone controller is TypeScript bundled with `esbuild`.
- **D004** Godot project targets Godot 4.3+ with the Forward+ renderer for native desktop.
  A web export (if ever needed) must use the Compatibility renderer.
- **D005** `docs/PROTOCOL.md` and `docs/CONTENT_FORMAT.md` are the single contracts. Change
  the doc before the code. Additive changes keep `"v":1`; breaking changes bump `"v"`.
- **D006** NFS content is never committed or shipped. `game/content/nfs/` is git-ignored and
  the game must run on placeholder content alone.

## Open issues

- Godot is not installed in the dev environment, so `game/project.godot` is unverified.
- Relay TLS (`wss://`) and the controller HTTPS/mkcert setup land in Phase 2.
