const express = require('express');
const { createApp } = require('./http-app');
const { allMounts } = require('./mounts');
const { settings } = require('./shared/config');
const { subscribeLocal } = require('./shared/events');
const { onProjectAccepted } = require('./services/milestoneEvents');
const { onMilestoneSubmitted } = require('./services/reviewEvents');

subscribeLocal('ProjectAccepted', onProjectAccepted);
subscribeLocal('MilestoneSubmitted', onMilestoneSubmitted);

const app = express();
app.disable('x-powered-by');
app.use(createApp({ service: 'all-local', mounts: allMounts }));

app.listen(settings.port, () => {
  console.log(`Graduation Project Tracker API on http://localhost:${settings.port}`);
});

module.exports = app;
