require('dotenv').config({ quiet: true });

const env = process.env;
const onLambda = Boolean(env.AWS_LAMBDA_FUNCTION_NAME);

const settings = {
  onLambda,
  isProduction: env.NODE_ENV === 'production' || Boolean(env.VERCEL) || onLambda,
  port: Number(env.PORT) || 3000,
  corsOrigins: (env.CORS_ORIGINS || 'http://localhost:8080')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  secretId: (env.APP_SECRET_ID || '').trim(),
  eventBusName: (env.EVENT_BUS_NAME || '').trim(),
  submissionsBucket: (env.SUBMISSIONS_BUCKET || '').trim(),
  reviewTopicArn: (env.REVIEW_TOPIC_ARN || '').trim(),
  snapshotsTable: (env.SNAPSHOTS_TABLE || '').trim(),
  s3PublicEndpoint: (env.S3_PUBLIC_ENDPOINT || '').trim()
};

let current = null;
let loading = null;

async function readSecretsManager(secretId) {
  const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
  const client = new SecretsManagerClient({});
  const result = await client.send(new GetSecretValueCommand({ SecretId: secretId }));
  return JSON.parse(result.SecretString || '{}');
}

function build(values, source) {
  const config = {
    ...settings,
    source,
    databaseUrl: String(values.DATABASE_URL || '').trim(),
    jwtSecret: String(values.JWT_SECRET || '').trim(),
    turnstileSecret: String(values.TURNSTILE_SECRET_KEY || '').trim(),
    githubToken: String(values.GITHUB_TOKEN || '').trim()
  };

  const problems = [];
  if (!config.databaseUrl) problems.push('DATABASE_URL');
  if (config.jwtSecret.length < 32) problems.push('JWT_SECRET (missing or shorter than 32 characters)');
  if (config.isProduction && !config.turnstileSecret) problems.push('TURNSTILE_SECRET_KEY');
  config.problems = problems;
  config.isConfigured = problems.length === 0;
  return Object.freeze(config);
}

async function loadConfig() {
  if (current) return current;
  if (!loading) {
    loading = (async () => {
      if (settings.secretId) {
        const secret = await readSecretsManager(settings.secretId);
        return build(secret, `secretsmanager:${settings.secretId}`);
      }
      return build(env, 'environment');
    })()
      .then((config) => {
        current = config;
        return config;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
}

function getConfig() {
  if (!current) throw new Error('Configuration has not been loaded yet.');
  return current;
}

function setConfigForTests(values) {
  current = build(values, 'test');
}

module.exports = { settings, loadConfig, getConfig, setConfigForTests };
