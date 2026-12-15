---
name: Jev SDK zstd compression quirk
description: TypeSafe SDK must disable zstd request compression when calling Jev through Replit's OpenRouter proxy
---

Always instantiate `TypeSafeClient` with `compression: false` when targeting Replit's OpenRouter AI Integration proxy (`AI_INTEGRATIONS_OPENROUTER_BASE_URL`).

**Why:** On Node.js 22.15+/24, `@typesafe-ai/sdk` defaults to `Content-Encoding: zstd` for request payloads >= 1024 bytes, and Replit's OpenRouter proxy rejects zstd request bodies with HTTP 415 (`Unsupported Encoding "zstd"`).

**How to apply:** Pass `compression: false` in `new TypeSafeClient({ baseURL, apiKey, compression: false })` anywhere Jev (`jev-latest`) is called via the OpenRouter integration.
