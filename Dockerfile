FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 DATA_DIR=/app/data MEDIA_DIR=/app/media
WORKDIR /app
COPY package.json server.js ./
COPY content ./content
COPY public ./public
COPY scripts ./scripts
COPY media ./media
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8080/api/sante || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "server.js"]
