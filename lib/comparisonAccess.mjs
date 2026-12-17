export const comparisonPage = "/rate-comparison";
export const comparisonApi = "/api/rate-comparison";

export function thaiManager(user) {
  return user?.role === "manager" && user.country === "Thai";
}

export function canCompare(user) {
  return user?.role === "admin" || thaiManager(user);
}

// Allow only the actual NextAuth endpoints. Business routes also exist under /api/auth.
const authEndpoints = new Set([
  "/api/auth/session", "/api/auth/csrf", "/api/auth/providers",
  "/api/auth/signin", "/api/auth/signout", "/api/auth/error",
  "/api/auth/signin/credentials", "/api/auth/callback/credentials",
]);

export function accessFor(user, path, method) {
  const read = method === "GET" || method === "HEAD";
  if (authEndpoints.has(path)) return "allow";
  if (path === "/login" && read) return thaiManager(user) ? "compare" : "allow";
  const api = path === "/api" || path.startsWith("/api/");
  if (!user) return api ? "unauthorized" : "login";
  if (user.role === "admin") return "allow";
  if (thaiManager(user)) {
    if (path === comparisonPage && read) return "allow";
    if (path === comparisonApi && (read || method === "PUT")) return "allow";
    return api || !read ? "deny" : "compare";
  }
  if (path === comparisonPage) return "home";
  if (path === comparisonApi || path.startsWith("/api/admin/")) return "deny";
  if (user.role === "manager") {
    if (api || !read) return "deny";
    return path === "/" ? "allow" : "home";
  }
  if (path.startsWith("/admin") || path.startsWith("/mainthai") || path.startsWith("/laos")) return "home";
  return "allow";
}
