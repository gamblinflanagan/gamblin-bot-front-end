const { isIP } = require("node:net");

const requiredProductionVariables = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "BETTER_AUTH_TRUSTED_ORIGINS",
  "BACKEND_API_URL",
];

function parseHttpEndpoint(value = "0.0.0.0:3000") {
  let host;
  let portText;

  if (value.startsWith("[")) {
    const match = /^\[([^\]]+)]:(\d+)$/.exec(value);
    if (!match || isIP(match[1]) !== 6) throw new Error("AWS_LAMBDA_HTTP_ENDPOINT must be in host:port format.");
    [, host, portText] = match;
  } else {
    const separator = value.lastIndexOf(":");
    host = value.slice(0, separator);
    portText = value.slice(separator + 1);
    if (separator <= 0 || host.includes(":") || !/^\d+$/.test(portText)) {
      throw new Error("AWS_LAMBDA_HTTP_ENDPOINT must be in host:port format.");
    }
  }

  const port = Number(portText);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("AWS_LAMBDA_HTTP_ENDPOINT must contain a valid TCP port.");
  }

  return { host, port: String(port) };
}

function assertRequiredProductionEnvironment(env) {
  if (env.NODE_ENV !== "production") return;

  const missing = requiredProductionVariables.filter((name) => !env[name]?.trim());
  if (missing.length > 0) {
    throw new Error(`Missing required production environment variables: ${missing.join(", ")}`);
  }
}

async function startLambdaServer(env = process.env) {
  env.NODE_ENV ||= "production";
  const { host, port } = parseHttpEndpoint(env.AWS_LAMBDA_HTTP_ENDPOINT);
  assertRequiredProductionEnvironment(env);

  env.HOSTNAME = host;
  env.PORT = port;
  await import("./server.js");
}

module.exports = { assertRequiredProductionEnvironment, parseHttpEndpoint, startLambdaServer };
