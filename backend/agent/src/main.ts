console.log("[agent] starting worker");

process.on("uncaughtException", (error) => {
  const message = error instanceof Error ? error.message : String(error);
  if (/Connection terminated|ECONNRESET|connection timeout/i.test(message)) {
    console.error("[agent] transient database connection error", message);
    return;
  }
  console.error("[agent] uncaught exception", error);
  process.exit(1);
});

await import("./worker.js");
