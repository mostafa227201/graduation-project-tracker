const TOKEN_KEY = 'gpt.token';
const USER_KEY = 'gpt.user';

const session = {
  save(token, user) {
    sessionStorage.setItem(TOKEN_KEY, token);
    sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  },
  token() {
    return sessionStorage.getItem(TOKEN_KEY);
  },
  user() {
    try {
      return JSON.parse(sessionStorage.getItem(USER_KEY));
    } catch {
      return null;
    }
  },
  clear() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  }
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function apiRequest(path, { method = 'GET', body, headers = {} } = {}) {
  const requestHeaders = { Accept: 'application/json', ...headers };
  const token = session.token();
  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : JSON.stringify(body)
    });
  } catch {
    throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.');
  }

  let data = null;
  if ((response.headers.get('content-type') || '').includes('application/json')) {
    data = await response.json();
  }

  if (!response.ok) {
    if (response.status === 401 && token) {
      session.clear();
      window.location.href = 'index.html?expired=1';
    }
    if (response.status === 403 && data?.error?.code === 'ACCOUNT_DISABLED' && token) {
      session.clear();
      window.location.href = 'index.html?disabled=1';
    }
    const message = data?.error?.message || `Request failed (${response.status}).`;
    throw new ApiError(response.status, data?.error?.code || 'UNKNOWN', message);
  }

  return data;
}

function showMessage(element, text, kind = 'info') {
  element.textContent = text;
  element.dataset.kind = kind;
}
