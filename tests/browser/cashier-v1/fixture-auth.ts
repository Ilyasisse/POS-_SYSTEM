// This fixture is a loopback-only Auth API for browser tests. Application auth
// still resolves the authenticated user against real local Staff records.
import { createServer } from "node:http";
const connection = new URL(process.env.CASHIER_V1_TEST_DATABASE_URL ?? "http://invalid");
if (
  !["localhost", "127.0.0.1"].includes(connection.hostname) ||
  !connection.pathname.startsWith("/cashier_v1")
)
  throw new Error("Local browser test database is required.");
const fixtureUser = /^3aa74db5-3143-46f2-93bf-[a-f0-9]{8}000[123]$/;
const server = createServer((request, response) => {
  request.resume();
  if (request.url?.split("?")[0].endsWith(".js")) {
    response.setHeader("Content-Type", "text/javascript");
    response.end("");
    return;
  }
  response.setHeader("Content-Type", "application/json");
  response.setHeader("Access-Control-Allow-Origin", "*");
  response.setHeader("Access-Control-Allow-Headers", "*");
  if (!request.url?.startsWith("/auth/")) {
    response.end('{"ok":true}');
    return;
  }
  try {
    const token = request.headers.authorization?.replace(/^Bearer /, "") ?? "";
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    if (!fixtureUser.test(claims.sub)) throw new Error("Unknown fixture user");
    response.end(
      JSON.stringify({
        id: claims.sub,
        email: claims.sub + "@example.test",
        aud: "authenticated",
        role: "authenticated",
        app_metadata: { provider: "email", providers: ["email"] },
        user_metadata: {},
        created_at: "2026-12-15T00:00:00Z",
        identities: [],
      }),
    );
  } catch {
    response.writeHead(401);
    response.end('{"error":"Unauthorized"}');
  }
});
server.listen(43107, "127.0.0.1");
process.on("SIGTERM", () => server.close());
