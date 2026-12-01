import type { CapturedPage } from "../browser-session-manager";
import type { DesktopAuthState } from "../../shared/types";

export const HUMAN_VERIFICATION_PATTERN = /\bcaptcha\b|i(?:'|’)m not a robot|verification code|security code|two[- ]factor|multi[- ]factor|one[- ]time (?:code|password)|verify (?:that )?you are human/i;

export function authenticationState(page: CapturedPage): DesktopAuthState {
  const url = new URL(page.pageUrl);
  const text = `${page.pageTitle}\n${page.pageText}`;
  // Human verification is an authentication requirement, not a parser or
  // connector failure. Returning LOGIN_REQUIRED lets scheduled work stop
  // safely and asks the researcher to complete the normal publisher flow.
  if (HUMAN_VERIFICATION_PATTERN.test(text)) {
    return "LOGIN_REQUIRED";
  }
  if (page.platform === "research-square") {
    if (/\/login\b|\/auth\b/i.test(url.pathname) || page.loginSignals.passwordField) return "LOGIN_REQUIRED";
    if (page.loginSignals.researchSquareUserApi === true || /\bmy articles\b|peer review timeline/i.test(text)) return "CONNECTED";
    if (page.loginSignals.researchSquareUserApi === false && page.loginSignals.loginText) return "LOGIN_REQUIRED";
    return "AUTHENTICATION_FAILED";
  }
  if (page.platform === "ssrn") {
    if (/\/login\b|signin|sign-in/i.test(url.pathname) || page.loginSignals.passwordField) return "LOGIN_REQUIRED";
    if (/\bmy papers\b|publicly available papers|abstract id|date created\s+last updated/i.test(text)) return "CONNECTED";
    return "AUTHENTICATION_FAILED";
  }
  if (page.platform === "scholarone") {
    if (page.loginSignals.passwordField || /log in to scholarone|forgot password|create an account|session (?:has )?(?:expired|timed out)|please log in again|your session expired/i.test(text)) return "LOGIN_REQUIRED";
    if (/author center|submitted manuscripts|manuscripts with decisions|awaiting admin processing|contact journal\s+adm:/i.test(text)
      || (/\blog out\b/i.test(text) && /\bauthor\b/i.test(text))) return "CONNECTED";
    return "AUTHENTICATION_FAILED";
  }
  if (page.platform === "editorial-manager") {
    if (page.loginSignals.passwordField
      || /\bplease enter the following\b|forgot your username\/password|register\s*now|session (?:has )?(?:expired|timed out)|you have been logged out|please log in again/i.test(text)) {
      return "LOGIN_REQUIRED";
    }
    if (/\bauthor main menu\b|submissions being processed|submissions with a decision|incomplete submissions|revisions being processed/i.test(text)) {
      return "CONNECTED";
    }
    // Editorial Manager's default2.aspx loads mainpage.html inside iframe#content
    // whenever SessionThreadContentPage.ashx reports SessionExists: false. That
    // unauthenticated welcome page exposes a login.asp link ("LOGIN") and a
    // Register link rather than an inline password form; classify it as
    // LOGIN_REQUIRED so silent credential recovery can sign in automatically.
    const hasLoginEntryLink = page.links.some((link) =>
      /\/login\.asp(?:$|[?#])/i.test(link.href)
      || /^(?:author\s+)?log[ ]*in(?:\s+as\s+author)?$/i.test(link.text.trim()));
    if (hasLoginEntryLink || (/welcome to\s+editorial manager/i.test(text) && /\b(?:login|log in|register)\b/i.test(text))) {
      return "LOGIN_REQUIRED";
    }
    return "AUTHENTICATION_FAILED";
  }
  if (page.platform === "taylor-francis") {
    if (page.loginSignals.passwordField || /forgot password|create a taylor\s*&\s*francis account|sign in to submission portal/i.test(text)) return "LOGIN_REQUIRED";
    if (/\bmy articles\b|submission returned to author|submission id|start a new submission/i.test(text)) return "CONNECTED";
    return "AUTHENTICATION_FAILED";
  }
  if (page.platform === "mdpi") {
    if (page.loginSignals.passwordField || /log in to susy|forgot password|login to mdpi/i.test(text)) return "LOGIN_REQUIRED";
    if (/submitted manuscripts|manuscript status|under processing|website online|rejected\s*\/\s*withdrawn\s*\/\s*archived/i.test(text)) return "CONNECTED";
    return "AUTHENTICATION_FAILED";
  }
  if (page.loginSignals.passwordField) return "LOGIN_REQUIRED";
  if (/\/submission-details\/[0-9a-f-]{36}/i.test(url.pathname)
    && /current status|progress so far|show history|submission status history/i.test(text)) return "CONNECTED";
  if (/sign in|enter your email|forgot password|continue/i.test(text.slice(0, 16000))) return "LOGIN_REQUIRED";
  return "AUTHENTICATION_FAILED";
}
