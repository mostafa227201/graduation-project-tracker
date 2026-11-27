const FLOCI_API = 'http://c6cc546ebd.execute-api.localhost.floci.io:4566';

const VERCEL_API = 'https://gradtracker-api.vercel.app';

const { hostname, port } = window.location;
let API_ROOT;
if (port === '4566') {
  API_ROOT = FLOCI_API;
} else if (['localhost', '127.0.0.1'].includes(hostname)) {
  API_ROOT = 'http://localhost:3000';
} else {
  API_ROOT = VERCEL_API;
}

const API_BASE_URL = `${API_ROOT}/api`;

const TURNSTILE_SITE_KEY = hostname.endsWith('.vercel.app') ? '0x4AAAAAAGVzhxh6Pj1nTLTi' : '1x00000000000000000000AA';
