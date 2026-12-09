FROM node:22-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-pip ffmpeg ca-certificates \
  && python3 -m pip install --no-cache-dir --break-system-packages yt-dlp \
  && yt-dlp --version \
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
