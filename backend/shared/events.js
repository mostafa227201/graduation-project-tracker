const { settings } = require('./config');
const { log } = require('./logger');

const localSubscribers = {};

function subscribeLocal(detailType, handler) {
  (localSubscribers[detailType] = localSubscribers[detailType] || []).push(handler);
}

async function publish(source, detailType, detail) {
  if (settings.eventBusName) {
    const { EventBridgeClient, PutEventsCommand } = require('@aws-sdk/client-eventbridge');
    const client = new EventBridgeClient({});
    const result = await client.send(new PutEventsCommand({
      Entries: [{
        EventBusName: settings.eventBusName,
        Source: source,
        DetailType: detailType,
        Detail: JSON.stringify(detail)
      }]
    }));
    if (result.FailedEntryCount) {
      throw new Error(`EventBridge rejected ${detailType}: ${result.Entries?.[0]?.ErrorCode}`);
    }
    log('info', 'event.published', { source, detailType, bus: settings.eventBusName, ...detail });
    return;
  }

  log('info', 'event.published_local', { source, detailType, ...detail });
  for (const handler of localSubscribers[detailType] || []) {
    await handler(detail, { source, detailType });
  }
}

module.exports = { publish, subscribeLocal };
