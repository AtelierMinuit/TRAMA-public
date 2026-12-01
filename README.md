# TRAMA — Public source edition

Local-first desktop and web application for ecomaps and genograms, designed for social work and community practice. / Aplicación local para ecomapas y genogramas, diseñada para trabajo social y práctica comunitaria.

Curated source snapshot of version 0.1.0-alpha.6. Private development history, historical screenshots, internal discussions and previous installers are excluded. This project is not a claim of clinical certification or compliance with a specific privacy regulation. Use fictional examples for testing.

## Development

Install Node.js and pnpm:

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm tauri dev
```

Desktop development additionally requires Rust and Tauri prerequisites. No installer is distributed in this edition.

## License

AGPL-3.0-only. See LICENSE and THIRD_PARTY_NOTICES.md. Third-party components retain their own licenses.

## Verified baseline

On Apple Silicon, Node 24.19.0 and pnpm 11.24.0: 9/9 frontend/domain tests passed and the Vite production build succeeded. Native Tauri packaging and GUI behavior have not been revalidated in this public snapshot.
