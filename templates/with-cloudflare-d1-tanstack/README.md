# Payload TanStack Start Cloudflare Template

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/payloadcms/payload/tree/main/templates/with-cloudflare-d1-tanstack)

Payload on [TanStack Start](https://tanstack.com/start), running on Cloudflare Workers with a [D1](https://developers.cloudflare.com/d1/) database and an [R2](https://developers.cloudflare.com/r2/) bucket for media.

It uses the [Cloudflare Vite plugin](https://developers.cloudflare.com/workers/vite-plugin/), so `pnpm dev` runs your server inside `workerd`, the same runtime as production, with local D1 and R2. See [Worker limits](#worker-limits) before deploying.

## Local development

1. `pnpm install`
2. `cp .dev.vars.example .dev.vars` and set `PAYLOAD_SECRET` (`openssl rand -hex 32` works)
3. `pnpm dev`, then open `http://localhost:3000/admin` to create your first user

Local data lives in `.wrangler/state`. The dev server and the Payload CLI share it, so `pnpm payload ...` commands see the same database as the app.

### Bindings in your config

`src/payload.config.ts` reads the D1 and R2 bindings from `cloudflare:workers`:

```ts
import { env } from 'cloudflare:workers'

db: sqliteD1Adapter({ binding: env.D1 }),
```

This works in the app and in the Payload CLI. When the CLI loads your config in Node, it provides `cloudflare:workers` through wrangler's [`getPlatformProxy()`](https://developers.cloudflare.com/workers/wrangler/api/#getplatformproxy). Tests do the same through `tests/helpers/cloudflareWorkers.ts`.

### Schema changes

During `pnpm dev`, Payload pushes schema changes to your local D1 whenever you edit your config, like it does on any other database. Drizzle Kit needs Node, so the push runs in a Node process next to the dev server instead of inside `workerd`. Requests wait until it's done.

Production doesn't push. Create a migration before you deploy:

```bash
pnpm payload migrate:create
```

## Deploying

The Deploy to Cloudflare button above creates the D1 database and R2 bucket, asks for `PAYLOAD_SECRET`, then runs the migrations and deploys in Workers Builds. To deploy from your machine instead:

1. Log in with `pnpm wrangler login`
2. Create the database and bucket (`pnpm wrangler d1 create my-app`, `pnpm wrangler r2 bucket create my-app`) and put the D1 `database_id` in `wrangler.jsonc`
3. Set the secret: `pnpm wrangler secret put PAYLOAD_SECRET`
4. `pnpm run deploy`

`deploy` builds the app, runs your migrations against the remote D1 and R2 (`PAYLOAD_CLOUDFLARE_REMOTE=true payload migrate`), and then deploys it with `wrangler deploy`, so a failed build never leaves a migrated database behind. To try the production build locally first, run `pnpm preview`.

Wrangler can't read secrets back from Cloudflare, so the migrations use the `PAYLOAD_SECRET` in your shell, or the one in `.dev.vars` if it isn't set. Run them with the Worker's secret, like `PAYLOAD_SECRET=<your secret> pnpm run deploy`, so anything a migration encrypts or signs works in the app. In CI, like Workers Builds, set `PAYLOAD_SECRET` as a build variable.

To deploy another environment, like the `staging` example in `wrangler.jsonc`:

1. Uncomment the `env` block in `wrangler.jsonc`, create the environment's database and bucket (`pnpm wrangler d1 create my-app-staging`, `pnpm wrangler r2 bucket create my-app-staging`), and put its D1 `database_id` there
2. Set its secret: `pnpm wrangler secret put PAYLOAD_SECRET --env staging`
3. `CLOUDFLARE_ENV=staging pnpm run deploy`

## Worker limits

Workers Free and Workers Paid both have a [Worker size limit](https://developers.cloudflare.com/workers/platform/limits/#worker-size) of **64 MiB uncompressed**, and no compressed limit. This template's Worker is about 9 MiB.

The Workers Free plan allows [10 ms of CPU time per HTTP request](https://developers.cloudflare.com/workers/platform/limits/#cpu-time). Logging in, rendering the Admin Panel and starting a new isolate all take longer than that, so you'll need Workers Paid to run the Admin Panel.

Workers can't run `sharp`, so the `media` collection turns off image cropping and focal points.

## Questions

If you have any issues or questions, reach out to us on [Discord](https://discord.com/invite/payload) or start a [GitHub discussion](https://github.com/payloadcms/payload/discussions).
