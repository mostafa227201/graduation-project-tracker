const { settings } = require('./config');

let doc = null;

function enabled() {
  return Boolean(settings.snapshotsTable);
}

function client() {
  if (!doc) {
    const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
    doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  }
  return doc;
}

async function saveSnapshot(snapshot) {
  const { PutCommand } = require('@aws-sdk/lib-dynamodb');
  await client().send(new PutCommand({ TableName: settings.snapshotsTable, Item: snapshot }));
}

async function latestSnapshot(projectId) {
  const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
  const result = await client().send(new QueryCommand({
    TableName: settings.snapshotsTable,
    KeyConditionExpression: 'projectId = :p',
    ExpressionAttributeValues: { ':p': projectId },
    ScanIndexForward: false,
    Limit: 1
  }));
  return (result.Items || [])[0] || null;
}

async function history(projectId, days = 60) {
  const { QueryCommand } = require('@aws-sdk/lib-dynamodb');
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  const result = await client().send(new QueryCommand({
    TableName: settings.snapshotsTable,
    KeyConditionExpression: 'projectId = :p AND snapshotDate >= :since',
    ExpressionAttributeValues: { ':p': projectId, ':since': since },
    ScanIndexForward: true
  }));
  return result.Items || [];
}

function setClientForTests(fake) { doc = fake; }

module.exports = { enabled, saveSnapshot, latestSnapshot, history, setClientForTests };
