# Dockerfile for running face embedding generation in a reproducible Linux environment
# Uses Node 18 on Debian Bullseye which has wide support for native modules
FROM node:18-bullseye

# Install system build deps for node-gyp, libvips (sharp), and python
RUN apt-get update && apt-get install -y --no-install-recommends \
  python3 \
  python3-pip \
  build-essential \
  pkg-config \
  libvips-dev \
  curl \
  ca-certificates \
  git \
  && ln -sf /usr/bin/python3 /usr/bin/python \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /usr/src/app

# Copy package manifests first for cache
COPY package.json package-lock.json ./

# Install project deps (core). Use legacy-peer-deps to avoid peer resolution issues.
RUN npm ci --legacy-peer-deps

# Install heavy native deps required for embeddings
RUN npm install --legacy-peer-deps @tensorflow/tfjs-node @tensorflow/tfjs-tflite sharp

# Copy rest of repo
COPY . .

# Helpful entrypoint: drop to an interactive shell by default
ENTRYPOINT ["/bin/bash"]
