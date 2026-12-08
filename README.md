# MyDoners

Ordering and dispatch software for a restaurant. Customers order through a Telegram Mini App, kitchen staff handle orders on an Android display, and couriers receive assignments through Telegram.

## Components

| Directory | Role |
| --- | --- |
| `backend` | Bun, Express, PostgreSQL, Redis, and Socket.IO API |
| `mini-app` | React customer ordering interface |
| `admin-app` | React menu administration interface |
| `android-kds` | Kotlin and Jetpack Compose Kitchen Display System |
| `courier-bot`, `customer-bot` | Telegram bots for dispatch and customer help |
| `packages/shared-contracts` | Shared TypeScript contracts |

## Local development

Install Bun and Docker Compose. Run `bun install --frozen-lockfile` from the repository root and use each service's `.env.example` to configure local settings. Then run:

```sh
docker compose up -d
bun run backend:migrate
bun run backend:dev
```

Use `bun run mini-app:dev` or `bun run admin-app:dev` to start a frontend. Open `android-kds` separately in Android Studio. See the [OpenAPI spec](docs/openapi.yaml) and [WebSocket events](docs/websocket-events.md) for integration details.

This repository contains the development source. Production settings and credentials are managed separately.
