// Token store singleton - avoids circular deps between server.js and routes
const state = {
  accessToken: null,
  refreshToken: null,
  expiresAt: null,
  refreshPromise: null, // Promise lock to prevent parallel refresh races
};

module.exports = state;
