import type { FastifyInstance } from "fastify";
import { Type } from "typebox";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UploadBody = Type.Object({
  name: Type.String({ minLength: 1, maxLength: 200 }),
  mimeType: Type.Optional(Type.String({ maxLength: 120 })),
  data: Type.String({ minLength: 1, maxLength: 12_000_000 }),
});

const MAX_BYTES = 8 * 1024 * 1024;
const uploadRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../agent/uploads",
);

export async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/v1/uploads",
    { bodyLimit: 12_000_000, schema: { body: UploadBody } },
    async (request, reply) => {
      const auth = request.auth!;
      if (!auth) return reply.code(401).send({ error: "unauthorized" });
      const body = request.body as { name: string; mimeType?: string; data: string };
      const buffer = Buffer.from(body.data, "base64");
      if (!buffer.length) return reply.code(400).send({ error: "empty_file" });
      if (buffer.length > MAX_BYTES) {
        return reply.code(413).send({ error: "file_too_large", maxBytes: MAX_BYTES });
      }
      const safe = basename(body.name).replace(/[^\w.\-一-龥]+/g, "_").slice(0, 120);
      const fileName = `${randomUUID().slice(0, 8)}-${safe || "attachment"}`;
      await mkdir(uploadRoot, { recursive: true });
      const target = join(uploadRoot, fileName);
      await writeFile(target, buffer);
      return reply.code(201).send({
        id: fileName,
        name: body.name,
        mimeType: body.mimeType ?? "application/octet-stream",
        size: buffer.length,
        path: target,
      });
    },
  );
}
