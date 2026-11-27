const serverless = require('serverless-http');
const { createApp } = require('../http-app');
const { s1Mounts } = require('../mounts');

const app = createApp({ service: 's1-projects', mounts: s1Mounts });

module.exports.handler = serverless(app);
