FROM node:22-slim

WORKDIR /app
COPY carebridge/package*.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY carebridge/ ./

ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000

CMD ["node", "server.js"]
