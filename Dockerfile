FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY server.js bookmory.js ./
COPY server ./server
COPY public ./public
COPY legal ./legal
RUN mkdir -p /app/data && chown -R node:node /app
USER node
EXPOSE 3000
# node itself, not npm: the stop signal reaches the server, which then saves the sessions.
CMD ["node", "server.js"]
