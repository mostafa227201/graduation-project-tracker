const { settings } = require('./config');
const { log } = require('./logger');

let client = null;

async function notify(eventType, audience, subject, detail) {
  const message = { eventType, audience, ...detail, sentAt: new Date().toISOString() };
  if (!settings.reviewTopicArn) {
    log('info', 'notification.local', message);
    return { local: true };
  }
  try {
    const { SNSClient, PublishCommand } = require('@aws-sdk/client-sns');
    client = client || new SNSClient({});
    const result = await client.send(new PublishCommand({
      TopicArn: settings.reviewTopicArn,
      Subject: subject.slice(0, 100),
      Message: JSON.stringify(message),
      MessageAttributes: {
        eventType: { DataType: 'String', StringValue: eventType },
        audience: { DataType: 'String', StringValue: audience }
      }
    }));
    log('info', 'notification.sent', { eventType, audience, messageId: result.MessageId, projectId: detail.projectId });
    return { messageId: result.MessageId };
  } catch (error) {
    log('error', 'notification.failed', { eventType, projectId: detail.projectId, reason: error.message });
    return { failed: true };
  }
}

module.exports = { notify };
