import { getBrand } from "@/lib/brand";
import { renderEmail } from "./email-frame";

export interface MailContent {
  subject: string;
  text: string;
  html: string;
}

/** The subject is fixed and has no digits, so the code never lands in the admin's email log (which stores subjects). */
export function loginEmail({ code, url }: { code: string; url: string }): MailContent {
  const { html, text } = renderEmail({
    preview: "Your ambagan sign-in code is inside.",
    tone: "sky",
    badge: "🔑 Sign-in code",
    heading: "Your sign-in code",
    paragraphs: ["Enter this code on the sign-in page. It works once and expires in 10 minutes. The link below also signs you in: it works once and lasts 30 minutes."],
    hero: code,
    cta: { label: "Or sign in with a link", url },
    footnote: "Didn't ask for this? You can ignore this email. Never share this code with anyone.",
  });
  return { subject: "Your ambagan sign-in code", text, html };
}

export function invitationEmail({ name, url, invitedBy }: { name: string | null; url: string; invitedBy?: string | null }): MailContent {
  // A named sender reads as a person writing to a friend, which spam filters (and people) trust more than an anonymous link.
  const inviter = invitedBy?.trim();
  const { html, text } = renderEmail({
    preview: "You've been invited to split things with the group.",
    tone: "mint",
    badge: "💌 You're invited",
    heading: "You're on the list",
    greeting: `Hi ${name?.trim() || "there"},`,
    paragraphs: [`${inviter ? `${inviter} invited you to` : "You've been invited to"} ambagan, where the group tracks and settles shared subscriptions and bills.`, getBrand().disclaimer],
    cta: { label: "Accept invitation", url },
    footnote: "This invitation link expires in 7 days. Not expecting it? You can ignore this email.",
  });
  return { subject: inviter ? `${inviter} invited you to ambagan` : "You're invited to ambagan", text, html };
}
