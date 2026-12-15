# Reintest session sandbox
#
# One container per agent session. It mounts exactly one session workspace
# (`workspaces/<sessionId>`) at /workspace and nothing else. The agent's bash
# tool is delegated here; the file tools run in the worker and are confined to
# the same directory.
#
# Base image is intentionally one that already exists on the build host. If it
# is missing, `docker pull node:24-bookworm-slim` first.
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    ca-certificates \
    git \
    ripgrep \
    fd-find \
  && ln -sf "$(command -v fdfind)" /usr/local/bin/fd \
  && rm -rf /var/lib/apt/lists/*

# The container is started with `--user <host uid>:<host gid>` and `--read-only`;
# only /workspace and the /tmp tmpfs are writable. Keep HOME out of the image.
ENV HOME=/tmp
WORKDIR /workspace
