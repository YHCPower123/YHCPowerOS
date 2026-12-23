FROM node:24-alpine AS build

WORKDIR /workspace

RUN corepack enable

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/domain/package.json packages/domain/package.json
COPY packages/ui-components/package.json packages/ui-components/package.json
COPY apps/admin-web/package.json apps/admin-web/package.json

RUN pnpm install --frozen-lockfile

COPY packages/domain/tsconfig.json packages/domain/tsconfig.json
COPY packages/domain/src packages/domain/src
COPY packages/ui-components/tsconfig.json packages/ui-components/tsconfig.json
COPY packages/ui-components/src packages/ui-components/src
COPY apps/admin-web/tsconfig.json apps/admin-web/tsconfig.json
COPY apps/admin-web/vite.config.ts apps/admin-web/vite.config.ts
COPY apps/admin-web/index.html apps/admin-web/index.html
COPY apps/admin-web/platform3d.ts apps/admin-web/platform3d.ts
COPY apps/admin-web/src apps/admin-web/src
COPY apps/desktop/frontend/knowledge-member-tiers.json apps/desktop/frontend/knowledge-member-tiers.json
COPY apps/desktop/frontend/public/models3d apps/desktop/frontend/public/models3d
COPY apps/desktop/frontend/public/visual-v62 apps/desktop/frontend/public/visual-v62
COPY contracts contracts

RUN pnpm --filter @yhcpower/admin-web build

FROM nginx:1.29-alpine

COPY apps/admin-web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/apps/admin-web/dist /usr/share/nginx/html

EXPOSE 8080
