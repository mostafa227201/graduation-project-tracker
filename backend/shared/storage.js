const crypto = require('crypto');
const { settings } = require('./config');

const LINK_SECONDS = 300;
const MAX_FILE_BYTES = 20 * 1024 * 1024;
const ALLOWED_TYPES = {
  'application/pdf': '.pdf',
  'application/zip': '.zip',
  'application/x-zip-compressed': '.zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': '.pptx'
};

let internalClient = null;
let publicClient = null;

function clients() {
  if (!internalClient) {
    const { S3Client } = require('@aws-sdk/client-s3');
    internalClient = new S3Client({ forcePathStyle: true });
    publicClient = settings.s3PublicEndpoint
      ? new S3Client({ forcePathStyle: true, endpoint: settings.s3PublicEndpoint })
      : internalClient;
  }
  return { internalClient, publicClient };
}

function uploadsEnabled() {
  return Boolean(settings.submissionsBucket);
}

function safeFileName(name) {
  const base = String(name).split(/[\\/]/).pop().replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '');
  return base.slice(-100) || 'file';
}

function keyPrefix(projectId, milestoneId) {
  return `projects/${projectId}/milestones/${milestoneId}/`;
}

function newKey(projectId, milestoneId, fileName) {
  return `${keyPrefix(projectId, milestoneId)}${crypto.randomUUID()}-${safeFileName(fileName)}`;
}

async function presignUpload(key, contentType, size) {
  const { PutObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const command = new PutObjectCommand({
    Bucket: settings.submissionsBucket, Key: key, ContentType: contentType, ContentLength: size
  });
  return getSignedUrl(clients().publicClient, command, { expiresIn: LINK_SECONDS });
}

async function objectSize(key) {
  const { HeadObjectCommand } = require('@aws-sdk/client-s3');
  try {
    const head = await clients().internalClient.send(new HeadObjectCommand({ Bucket: settings.submissionsBucket, Key: key }));
    return Number(head.ContentLength);
  } catch (error) {
    if (error.name === 'NotFound' || error.$metadata?.httpStatusCode === 404) return null;
    throw error;
  }
}

async function presignDownload(key, fileName) {
  const { GetObjectCommand } = require('@aws-sdk/client-s3');
  const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
  const command = new GetObjectCommand({
    Bucket: settings.submissionsBucket,
    Key: key,
    ResponseContentDisposition: `attachment; filename="${safeFileName(fileName)}"`
  });
  return getSignedUrl(clients().publicClient, command, { expiresIn: LINK_SECONDS });
}

module.exports = {
  LINK_SECONDS,
  MAX_FILE_BYTES,
  ALLOWED_TYPES,
  uploadsEnabled,
  safeFileName,
  keyPrefix,
  newKey,
  presignUpload,
  objectSize,
  presignDownload
};
