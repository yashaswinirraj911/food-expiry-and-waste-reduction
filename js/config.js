/**
 * Public Frontend Configuration (Non-Sensitive Only)
 * - Never place database passwords, service role keys, or private API secrets here!
 * - For single-service Render deployment (frontend + backend served together), leave API_BASE_URL as ''.
 * - For split deployment (frontend on Vercel, backend API on Render), set API_BASE_URL to your Render URL,
 *   e.g. 'https://freshguard-api.onrender.com' (or configure rewrites in vercel.json).
 */
(function (global) {
  'use strict';

  const AppNamespace = (global.SmartFoodApp = global.SmartFoodApp || {});

  AppNamespace.Config = {
    API_BASE_URL: ''
  };
})(window);
