FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY *.js ./
COPY public public
COPY dataset dataset
ENV DB_PATH=/data/twiggy.db
USER node
EXPOSE 3000
CMD ["node","server.js"]
