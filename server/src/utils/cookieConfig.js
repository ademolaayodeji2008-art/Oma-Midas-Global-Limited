/**
 * cookieConfig.js — Environment-aware cookie options helper.
 * 
 * Uses sameSite='lax' for same-origin development (localhost),
 * sameSite='none' + secure=true for cross-domain production (HTTPS required).
 */

/**
 * Returns cookie options appropriate for the current environment.
 * 
 * @returns {Object} Cookie options for res.cookie()
 */
export function getCookieOptions() {
  const isProduction = process.env.NODE_ENV === 'production';
  
  return {
    httpOnly: true,
    secure: isProduction, // HTTPS required in production
    sameSite: isProduction ? 'none' : 'lax', // 'none' for cross-domain in production, 'lax' for same-origin dev
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: '/', // Ensure cookie is available for all paths
  };
}
