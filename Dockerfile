FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 ffmpeg curl ca-certificates \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_ADSENSE_CLIENT=""
ARG VITE_ADSENSE_SLOT_LANDING=""
ARG VITE_ADSENSE_SLOT_ROOM=""
ENV VITE_ADSENSE_CLIENT=$VITE_ADSENSE_CLIENT
ENV VITE_ADSENSE_SLOT_LANDING=$VITE_ADSENSE_SLOT_LANDING
ENV VITE_ADSENSE_SLOT_ROOM=$VITE_ADSENSE_SLOT_ROOM

RUN npm run build

ENV NODE_ENV=production
EXPOSE 3000

CMD ["npm", "start"]
