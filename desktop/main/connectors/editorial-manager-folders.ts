export type EditorialManagerKnownFolderLink = { text: string; href: string };

/**
 * Returns publication-scoped Author folders that remain safe to probe when an
 * Editorial Manager theme exposes its menu as JavaScript rather than hrefs.
 * A real Author Main Menu count of zero suppresses that folder; an unknown
 * count is probed because some themes hide counts from the captured frame.
 */
export function editorialManagerKnownFolderLinks(value: string, pageText = ""): EditorialManagerKnownFolderLink[] {
  try {
    const url = new URL(value);
    if (!/(?:^|\.)editorialmanager\.com$/i.test(url.hostname)) return [];
    const publication = url.pathname.split("/").filter(Boolean)[0];
    if (!publication) return [];
    const definitions = [
      { text: "Submissions Being Processed", route: "auth_pendSubmissions.asp?currentPage=1" },
      { text: "Submissions with a Decision", route: "auth_decSubmissions.asp?currentPage=1" },
    ];
    return definitions.filter(({ text }) => {
      const explicitZero = new RegExp(`${escapeRegExp(text)}\\s*\\(\\s*0\\s*\\)`, "i");
      return !explicitZero.test(pageText.replace(/\s+/g, " "));
    }).map(({ text, route }) => ({ text, href: `${url.origin}/${publication}/${route}` }));
  } catch { return []; }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
