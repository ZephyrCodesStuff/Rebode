# Rebode — Abode IPA Patcher

Zero-dependency Python 3 patcher driven by an external JSON manifest ([`patches/abode-1.0.1.json`](patches/abode-1.0.1.json)).

## Usage

```bash
python3 patch.py \
  --input /path/to/decrypted-abode-1.0.1.ipa \
  --output Abode-Patched.ipa \
  --domain abode.example.com \
  --team-id <APPLE_TEAM_ID>
```

### Options

| Flag | Description |
| --- | --- |
| `-i, --input` | Decrypted `.ipa` file or directory containing `Payload/Abode.app` |
| `-o, --output` | Output `.ipa` path (default: `Abode-Patched.ipa`) |
| `--domain` | Custom backend domain (sets `https://<domain>`, `wss://<domain>`, `WEB_URL`, universal links, and in-binary Terms/Privacy URLs) |
| `--api-url` / `--ws-url` / `--web-url` | Optional overrides (e.g. `http://127.0.0.1:5173` for local macOS testing) |
| `--team-id` | Apple Team ID used by Sideloadly (`APP_GROUP_IDENTIFIER` = `<TEAM_ID>.tech.look.abode.<TEAM_ID>`) |
| `--discord-invite` | Optional Discord invite code (up to 12 chars) to replace the in-app Discord link |
| `--manifest` | Path to external JSON patch manifest (default: `patches/abode-1.0.1.json`) |
| `--skip-binary-urls` | Skip patching in-binary Terms/Privacy/Discord URLs (useful if your domain is longer than 15 characters) |
| `--dry-run` | Verify all original bytes and offsets without writing an output `.ipa` |

## What the Manifest Patches

1. **App Group container bypass (`app_group_container`)**: Redirects 4 `containerURLForSecurityApplicationGroupIdentifier:` callsites to `temporaryDirectory` so free Apple ID sideloads (without App Group entitlements) do not crash in `DatabaseManager.swift`.
2. **HealthKit bypass (`healthkit_fatal_error`)**: NOPs 2 `_assertionFailure` callsites in `HealthManager.swift` for sideloads without HealthKit entitlements.
3. **In-binary URLs (`terms_url`, `privacy_url`, optional `discord_url`)**: Patches the 32-byte padded `__TEXT,__cstring` slots and updates the corresponding ARM64 Swift string-length immediates.
4. **`Info.plist`**: Updates `API_BASE_URL`, `API_WEBSOCKET_URL`, `WEB_URL`, `APP_GROUP_IDENTIFIER`, `branch_universal_link_domains`, `NSAppTransportSecurity`, and `NSLocalNetworkUsageDescription`.
