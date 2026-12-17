ARG SHADOWCOOK_BUILD_COMMIT
ARG SHADOWCOOK_BUILD_PROJECT
ARG PUBLIC_WEB_ORIGIN
ARG NODE_VERSION=26.15.0

FROM node:${NODE_VERSION}-alpine AS build

ARG SHADOWCOOK_BUILD_PROJECT

LABEL net.shadowcook.deployment="true" \
      net.shadowcook.project="${SHADOWCOOK_BUILD_PROJECT}"

ARG SHADOWCOOK_BUILD_COMMIT
ARG PUBLIC_WEB_ORIGIN

ENV PNPM_HOME=/pnpm
ENV PATH=${PNPM_HOME}:${PATH}
ENV PNPM_CONFIG_UPDATE_NOTIFIER=false
ENV PUBLIC_WEB_ORIGIN=${PUBLIC_WEB_ORIGIN}
ENV NODE_OPTIONS=--max-old-space-size=512

WORKDIR /workspace

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/development-tools/package.json apps/development-tools/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/db/package.json packages/db/package.json

RUN npm install --global --no-update-notifier "$(node -p "require('./package.json').packageManager")"
RUN pnpm install --frozen-lockfile

COPY apps apps
COPY packages packages
COPY initial-deployment-seed.json ./

RUN printf "import packageManifest from '../../../../../package.json';\n\nexport const applicationVersion: string = packageManifest.version;\n\nexport function buildCommit(): string | undefined {\n  return '%s';\n}\n" "${SHADOWCOOK_BUILD_COMMIT}" > apps/web/src/lib/server/build-info.ts

RUN pnpm build

RUN pnpm --filter @shadowcook/api --prod deploy --legacy /runtime/api

RUN pnpm --filter @shadowcook/web --prod deploy --legacy /runtime/web

FROM node:${NODE_VERSION}-alpine AS api-runtime

ARG SHADOWCOOK_BUILD_PROJECT

LABEL net.shadowcook.deployment="true" \
      net.shadowcook.project="${SHADOWCOOK_BUILD_PROJECT}"

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV SHADOWCOOK_MEDIA_DIRECTORY=/var/lib/shadowcook/media

WORKDIR /workspace/apps/api

COPY --from=build /runtime/api ./
COPY --from=build /workspace/apps/api/dist ./dist
COPY --from=build /workspace/apps/api/skills ./skills
COPY --from=build /workspace/initial-deployment-seed.json /workspace/initial-deployment-seed.json

RUN mkdir -p /var/lib/shadowcook/media && chown node:node /var/lib/shadowcook/media

USER node

EXPOSE 3000

CMD ["node", "dist/index.js"]

FROM node:${NODE_VERSION}-alpine AS web-runtime

ARG SHADOWCOOK_BUILD_PROJECT

LABEL net.shadowcook.deployment="true" \
      net.shadowcook.project="${SHADOWCOOK_BUILD_PROJECT}"

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4321

WORKDIR /workspace/apps/web

COPY --from=build /runtime/web ./
COPY --from=build /workspace/apps/web/dist ./dist
COPY --from=build /workspace/apps/web/server.ts ./server.ts
COPY --from=build /workspace/apps/web/src/lib/server/client-address.ts ./src/lib/server/client-address.ts

USER node

EXPOSE 4321

CMD ["node", "server.ts"]
