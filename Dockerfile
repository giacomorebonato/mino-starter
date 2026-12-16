FROM oven/bun:1.4.3 AS build
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
COPY prisma ./prisma
# postinstall runs scripts/install-hooks.sh + setup-env before db:generate:
# scripts/ must exist and DATABASE_URL must be set (setup-env skips .env
# creation when the env var is explicit — nothing is written in the image).
COPY scripts ./scripts
ENV DATABASE_URL=file:./dev.db
RUN bun install --frozen-lockfile
COPY . .
RUN bun run db:generate
RUN bun run build
# Download the Lightpanda browser binary explicitly. The @lightpanda/browser
# postinstall downloads it to ~/.cache/lightpanda-node but is wrapped in
# `|| true` (silently fails on flaky network / checksum mismatch), so the
# binary is not guaranteed to exist. bun fetch follows redirects and needs no
# extra packages (the oven/bun image ships no curl).
RUN mkdir -p /root/.cache/lightpanda-node \
	&& bun -e "const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64'; const res = await fetch('https://github.com/lightpanda-io/browser/releases/download/nightly/lightpanda-' + arch + '-linux'); if (!res.ok) throw new Error('lightpanda download failed: ' + res.status); await Bun.write('/root/.cache/lightpanda-node/lightpanda', await res.arrayBuffer());" \
	&& chmod +x /root/.cache/lightpanda-node/lightpanda

# Runtime dependencies only: everything under `dependencies` (the Prisma CLI
# included — it runs `migrate deploy` on boot). Lifecycle scripts are skipped:
# the generated Prisma client is copied from the build stage and the Lightpanda
# binary is downloaded there explicitly.
FROM oven/bun:1.4.3 AS prod-deps
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile --omit dev --ignore-scripts

FROM oven/bun:1.4.3
WORKDIR /app
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /root/.cache/lightpanda-node /root/.cache/lightpanda-node
COPY --from=build /app/dist ./dist
COPY --from=build /app/backend ./backend
COPY --from=build /app/shared ./shared
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/bun.lock ./bun.lock
COPY --from=build /app/tsconfig.json ./tsconfig.json
COPY --from=build /app/bunfig.toml ./bunfig.toml
COPY --from=build /app/prisma.config.ts ./prisma.config.ts
ENV NODE_ENV=production
ENV DATABASE_URL=file:/data/prod.db
ENV LIGHTPANDA_EXECUTABLE_PATH=/root/.cache/lightpanda-node/lightpanda
ENV PORT=3000
EXPOSE 3000
CMD ["sh", "-c", "bun run db:deploy && bun run backend/server.ts"]
