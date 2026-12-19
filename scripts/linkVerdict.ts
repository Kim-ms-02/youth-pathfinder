// How a checked link answered. Pure, so it can be tested without the network.
export type LinkVerdict = "ok" | "okSlash" | "redirected" | "broken";

// okSlash: the site only added a slash at the end of the same path, keeping the query. That is the same page.
// Like before, a move from http to https on the same host and path is not counted as a move.
export function judgeLink(url: string, finalUrl: string, status: number): LinkVerdict {
  if (status >= 400) return "broken";
  const from = new URL(url);
  const to = new URL(finalUrl);
  if (from.host !== to.host || from.search !== to.search) return "redirected";
  if (from.pathname === to.pathname) return "ok";
  return to.pathname === `${from.pathname}/` ? "okSlash" : "redirected";
}
