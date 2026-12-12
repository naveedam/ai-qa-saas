# QA Pilot worker: Node + Playwright Chromium. Build from the repo root:
#   docker build -f apps/worker/Dockerfile -t qa-pilot-worker .
FROM mcr.microsoft.com/playwright:v1.49.1-noble
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/worker apps/worker
RUN npm ci --workspace @qa/worker --include-workspace-root=false --ignore-scripts \
 && npx -w @qa/worker playwright --version
ENV NODE_ENV=production
USER pwuser
CMD ["npm", "run", "start", "-w", "@qa/worker"]
