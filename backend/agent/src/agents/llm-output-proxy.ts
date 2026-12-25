import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

/**
 * Some Responses API gateways default `max_output_tokens` to a small value
 * (for example 4096) when the client omits it. Long reasoning + tool calls
 * then end with "Incomplete response returned, reason: max_output_tokens".
 * This localhost-only proxy forwards requests to the configured LLM gateway
 * and injects an explicit output budget when the client did not set one.
 *
 * The API key is never copied into config.toml: Codex still uses env_key and
 * sends its Authorization header, which the proxy passes through unchanged.
 */
export interface LlmOutputProxy {
  url: string;
  close(): Promise<void>;
}

export async function startLlmOutputProxy(
  upstreamBaseUrl: string,
  options: { maxOutputTokens: number; apiKey?: string },
): Promise<LlmOutputProxy> {
  const upstream = new URL(upstreamBaseUrl);
  const upstreamPathPrefix = upstream.pathname.replace(/\/+$/, "");
  const maxBodyBytes = 20 * 1024 * 1024;
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;
    req.on("data", (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBodyBytes) {
        aborted = true;
        res.writeHead(413, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "request_body_too_large" }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", () => {
      aborted = true;
    });
    req.on("end", () => {
      if (aborted) return;
      const original = Buffer.concat(chunks);
      let body = original;
      if (req.method === "POST" && original.length > 0) {
        try {
          const parsed = JSON.parse(original.toString("utf8")) as Record<string, unknown>;
          if (
            parsed &&
            typeof parsed === "object" &&
            !Array.isArray(parsed) &&
            parsed.max_output_tokens === undefined &&
            parsed.max_completion_tokens === undefined
          ) {
            parsed.max_output_tokens = options.maxOutputTokens;
            body = Buffer.from(JSON.stringify(parsed), "utf8");
          }
        } catch {
          // Non-JSON bodies are forwarded unchanged.
        }
      }
      const headers: Record<string, string | string[] | undefined> = {
        ...req.headers,
      };
      delete headers.host;
      delete headers["content-length"];
      if (!headers.authorization && options.apiKey) {
        headers.authorization = `Bearer ${options.apiKey}`;
      }
      headers["content-length"] = String(body.length);
      const targetUrl = new URL(req.url ?? "/", `${upstream.protocol}//${upstream.host}`);
      if (
        upstreamPathPrefix &&
        !targetUrl.pathname.startsWith(`${upstreamPathPrefix}/`) &&
        targetUrl.pathname !== upstreamPathPrefix
      ) {
        targetUrl.pathname = `${upstreamPathPrefix}${targetUrl.pathname}`;
      }
      const transport = targetUrl.protocol === "https:" ? httpsRequest : httpRequest;
      const upstreamReq = transport(
        targetUrl,
        { method: req.method, headers },
        (upstreamRes) => {
          res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
          upstreamRes.pipe(res);
          upstreamRes.on("error", () => {
            res.destroy();
          });
        },
      );
      upstreamReq.on("error", (error) => {
        if (!res.headersSent) {
          res.writeHead(502, { "content-type": "application/json" });
        }
        res.end(
          JSON.stringify({
            error: "llm_gateway_proxy_failed",
            message: error instanceof Error ? error.message : String(error),
          }),
        );
      });
      req.on("aborted", () => upstreamReq.destroy());
      res.on("close", () => {
        if (!res.writableEnded) upstreamReq.destroy();
      });
      upstreamReq.end(body);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("failed to bind LLM output proxy");
  }
  return {
    url: `http://127.0.0.1:${address.port}${upstreamPathPrefix}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
