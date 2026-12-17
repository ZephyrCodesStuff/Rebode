# 💭 Rebode

A cleanroom, self-hosted backend (`rebode`) and IPA patcher to revive the discontinued **Abode** iOS app (`tech.look.abode` v1.0.1).

> **Note**: This repository does **not** include any proprietary binaries or IPAs. You must supply your own decrypted `Abode` `.ipa` to use the patcher.

## Repository Layout

- [`api/`](api/) — Cloudflare Workers + Hono backend using D1 (SQLite), R2 (HMAC-signed media storage), and Hibernatable Durable Objects (`AbodeHub` for real-time chat, widgets, nudges, and presence). See [`api/README.md`](api/README.md) for local dev and deployment instructions.
- [`patcher/`](patcher/) — Zero-dependency Python 3 CLI and external JSON patch manifest (`patcher/patches/abode-1.0.1.json`) that patches a decrypted Abode `.ipa` to point to your backend and run on free Apple ID sideloads. See [`patcher/README.md`](patcher/README.md) for usage.

## License

This project is licensed under the AGPLv3.0 license. See [LICENSE](LICENSE) for details.