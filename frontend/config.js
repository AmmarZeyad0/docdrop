// Where the page sends API calls.
//   ""                       -> same origin as the page (e.g. a proxy sends /api/* to the API)
//   "http://localhost:8080"  -> a separate address (the API must allow this page's origin in CORS_ALLOWED_ORIGINS)
// This file is loaded at runtime, so it can be replaced per environment without rebuilding anything.
window.DOCDROP_CONFIG = {
  apiBaseUrl: "http://localhost:8080",
};
