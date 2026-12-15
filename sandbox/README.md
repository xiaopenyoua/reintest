# Session sandbox

每个 agent 会话一个容器，只挂载自己的 `workspaces/<sessionId>`。

## 构建

优先使用宿主机已有镜像作为基础镜像（默认 `node:24-bookworm-slim`）：

```bash
docker build -t reintest-sandbox:local sandbox/
```

项目需要额外运行时（例如 php/composer、python/uv）时，在此 Dockerfile 中按项目最小化追加，
重新构建即可。不要把整台机器上的工具链搬进来。

## 运行时约定

- 容器名：`reintest-sbx-<sha1(sessionId)>`，带 `reintest.sandbox=1` 与 `reintest.session=<id>` 标签。
- 挂载：`<WORKSPACE_ROOT>/<sessionId>:/workspace:rw`，其余根文件系统只读。
- 用户：与 worker 进程相同的 uid/gid；`HOME=/tmp`（tmpfs，64MB）。
- 网络：默认 `none`（`SANDBOX_NETWORK` 可改）；代码拉取由 worker 完成，不需要容器联网。
- 限额：`SANDBOX_MEMORY=1g`、`SANDBOX_CPUS=1`、`--pids-limit 256`。
- 生命周期：首次 `bash` 时懒启动；空闲 `SANDBOX_IDLE_MS`（默认 10 分钟）后 `docker rm -f`。
  工作区在宿主机上，容器删除不丢文件，恢复会话时重新启动即可。

## 部署形态

- 本地开发：worker 直接跑在宿主（`pnpm dev:agent`），默认使用宿主的 Docker。
- 容器部署：不要给 agent 容器直接挂 `/var/run/docker.sock`。使用仓库根目录的
  `docker-compose.sandbox.yml`，agent 通过受限的 socket proxy（`DOCKER_HOST`）创建会话容器。
  agent 镜像必须包含 `docker` CLI（只要客户端，不需要 daemon）。
- `WORKSPACE_ROOT` 必须是**宿主机与 agent 容器内相同的绝对路径**，并用同一个 bind mount
  暴露给 agent；否则宿主 Docker 找不到会话目录。

## 相关环境变量

```bash
SANDBOX_ENABLED=true            # false 时 bash 拒绝执行
SANDBOX_ALLOW_HOST=false        # 仅本地调试：true 时退回宿主 bash（不安全）
SANDBOX_IMAGE=reintest-sandbox:local
SANDBOX_NETWORK=none
SANDBOX_MEMORY=1g
SANDBOX_CPUS=1
SANDBOX_IDLE_MS=600000
WORKSPACE_ROOT=./data/workspaces
```
