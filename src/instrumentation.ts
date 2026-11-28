// Запускается один раз при старте сервера Next.js.
// Серверный код подключается только внутри проверки NEXT_RUNTIME === "nodejs": так он не попадает в сборку middleware.
export async function register() {
  // Часовой пояс мастерской: все даты показываются и вводятся в нём.
  // По умолчанию Екатеринбургское время (UTC+5, Башкортостан); поменять можно переменной TZ в .env.
  if (!process.env.TZ) process.env.TZ = "Asia/Yekaterinburg";
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./instrumentation-node");
    await registerNode();
  }
}

// Любая ошибка сервера попадает в панель владельца платформы.
export async function onRequestError(err: unknown, request: { path: string; method: string }, context: { routeType?: string; routePath?: string }) {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { reportError } = await import("./instrumentation-node");
    await reportError(err, request, context);
  }
}
