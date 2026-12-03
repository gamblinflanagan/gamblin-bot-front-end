const { isIP } = require("node:net");
const { GetParametersByPathCommand, SSMClient } = require("@aws-sdk/client-ssm");

const requiredProductionVariables = [
  "DATABASE_URL",
  "BETTER_AUTH_SECRET",
  "BETTER_AUTH_URL",
  "BETTER_AUTH_TRUSTED_ORIGINS",
  "BACKEND_API_URL",
  "BACKEND_API_KEY",
];
const requiredSsmSecrets = ["DATABASE_URL", "BETTER_AUTH_SECRET", "BACKEND_API_KEY"];
const allowedSsmSecrets = new Set(requiredSsmSecrets);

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

async function loadParameterStoreSecrets(env, injectedClient) {
  const prefix = env.SECRETS_PARAMETER_PREFIX?.trim();
  if (!prefix) return;

  const client =
    injectedClient ??
    new SSMClient({
      region: env.AWS_REGION?.trim() || "us-east-1",
      maxAttempts: 2,
    });
  const loaded = new Set();
  let nextToken;

  do {
    let page;
    try {
      page = await client.send(
        new GetParametersByPathCommand({
          Path: prefix,
          Recursive: true,
          WithDecryption: true,
          MaxResults: 10,
          NextToken: nextToken,
        }),
        { abortSignal: AbortSignal.timeout(5_000) },
      );
    } catch {
      throw new Error("Unable to load secrets from SSM Parameter Store.");
    }

    for (const parameter of page.Parameters ?? []) {
      const name = parameter.Name?.split("/").pop();
      if (!name) {
        console.warn("Ignoring an unnamed SSM parameter.");
        continue;
      }
      if (!allowedSsmSecrets.has(name)) {
        console.warn(`Ignoring unexpected SSM parameter: ${parameter.Name}`);
        continue;
      }
      if (typeof parameter.Value !== "string" || !parameter.Value.trim()) {
        throw new Error(`SSM parameter is empty: ${parameter.Name}`);
      }
      env[name] = parameter.Value;
      loaded.add(name);
    }

    nextToken = page.NextToken;
  } while (nextToken);

  const missing = requiredSsmSecrets.filter((name) => !loaded.has(name));
  if (missing.length > 0) {
    throw new Error(`SSM Parameter Store did not provide required secrets: ${missing.join(", ")}`);
  }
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
  await loadParameterStoreSecrets(env);
  assertRequiredProductionEnvironment(env);

  env.HOSTNAME = host;
  env.PORT = port;
  await import("./server.js");
}

module.exports = {
  assertRequiredProductionEnvironment,
  loadParameterStoreSecrets,
  parseHttpEndpoint,
  startLambdaServer,
};
