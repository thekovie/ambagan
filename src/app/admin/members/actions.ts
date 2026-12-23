"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getEnv } from "@/env";
import { requireAdmin } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { invitationEmail } from "@/server/email/auth-templates";
import { recordDirectEmail } from "@/server/email/queue";
import { sendMail } from "@/server/email/transport";
import { MAX_ALIASES, MAX_ALIAS_LENGTH, rememberAliases, setAliases, type RememberResult } from "@/server/members/aliases";
import { erasePersonalData } from "@/server/members/erase";
import { promoteGuest, setGuestEmail } from "@/server/members/guests";
import { addMember, joinPlan, leavePlan, listUninvited, resendInvitation, setMemberActive } from "@/server/members/service";

export interface InviteResult {
  email: string;
  url: string;
  /** False when SMTP failed: the admin can still share `url` by hand. */
  emailSent: boolean;
}

export interface MemberActionState {
  error?: string;
  /** Which field the error is about, so the form can flag that field and nothing else. */
  errorField?: "name" | "email" | "plan";
  invite?: InviteResult;
  /** Submitted fields, echoed back on error so React's post-action form reset doesn't wipe them. */
  values?: { name: string; email: string; subscriptionId: string };
}

const ERRORS = {
  FORBIDDEN: "Only an admin can do that.",
  EMAIL_TAKEN: "That email is already on the list.",
  SUBSCRIPTION_NOT_FOUND: "That plan no longer exists. Refresh and try again.",
  SUBSCRIPTION_INACTIVE: "That plan is switched off. Turn it on in Plans, or pick another.",
  NOT_FOUND: "That member no longer exists.",
  INACTIVE: "Reactivate this member before sending an invite.",
  GUEST: "This friend is a guest. Use Invite to join to make them a member.",
  SELF: "You can't deactivate your own account.",
  LAST_ADMIN: "There must always be at least one active admin.",
  ERASED: "This person's personal data was removed, so they can't be reactivated. Add them again as a new friend if they return.",
} as const;

async function deliverInvite(user: { email: string; name: string | null }, token: string, invitedBy: string | null | undefined): Promise<InviteResult> {
  const url = `${getEnv().APP_URL}/invite/${token}`;
  const mail = invitationEmail({ name: user.name, url, invitedBy });
  let error: string | undefined;
  try {
    await sendMail({ to: user.email, ...mail });
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    console.error("Invitation email failed to send", error);
  }
  // The log never holds the link: it is a one-time secret.
  try {
    recordDirectEmail(getDb(), { type: "INVITATION", toEmail: user.email, subject: mail.subject, error });
  } catch (logError) {
    // Never lose the fallback link over a logging problem.
    console.error("Could not log an invitation email", logError instanceof Error ? logError.message : logError);
  }
  return { email: user.email, url, emailSent: !error };
}

const addSchema = z.object({
  name: z.string().trim().min(1, "Enter a name").max(80, "Keep the name under 80 characters"),
  email: z.email("Enter a valid email address").max(254),
  subscriptionId: z.string().optional(),
});

export async function addMemberAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const values = {
    name: String(formData.get("name") ?? ""),
    email: String(formData.get("email") ?? ""),
    subscriptionId: String(formData.get("subscriptionId") ?? ""),
  };
  const parsed = addSchema.safeParse({ ...values, subscriptionId: values.subscriptionId || undefined });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0];
    return { error: issue?.message ?? "Check the form and try again.", errorField: field === "name" || field === "email" ? field : undefined, values };
  }

  const result = addMember(getDb(), {
    name: parsed.data.name,
    email: parsed.data.email,
    subscriptionId: parsed.data.subscriptionId ?? null,
    invitedBy: admin.id,
  });
  if (!result.ok) {
    const errorField = result.error === "EMAIL_TAKEN" ? "email" : result.error === "SUBSCRIPTION_NOT_FOUND" || result.error === "SUBSCRIPTION_INACTIVE" ? "plan" : undefined;
    return { error: ERRORS[result.error], errorField, values };
  }

  const invite = await deliverInvite(result.user, result.invitation.token, admin.name);
  revalidatePath("/admin/members");
  return { invite };
}

export async function resendInviteAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const result = resendInvitation(getDb(), { userId, actorId: admin.id });
  if (!result.ok) return { error: ERRORS[result.error] };

  const invite = await deliverInvite(result.user, result.invitation.token, admin.name);
  revalidatePath("/admin/members");
  return { invite };
}

export interface InviteAllState {
  error?: string;
  sent?: number;
  /** Names the email could not be sent to: their row's "Send invite" gives a link to share instead. */
  failed?: string[];
}

/** Invites every friend who has not been invited yet, in one go. The list is worked out here, never taken from the browser. */
export async function inviteAllAction(): Promise<InviteAllState> {
  const admin = await requireAdmin();
  const db = getDb();
  let sent = 0;
  const failed: string[] = [];
  for (const person of listUninvited(db)) {
    const result = resendInvitation(db, { userId: person.id, actorId: admin.id });
    if (!result.ok) continue;
    const invite = await deliverInvite(result.user, result.invitation.token, admin.name);
    if (invite.emailSent) sent += 1;
    else failed.push(person.name || person.email);
  }
  revalidatePath("/admin/members");
  return { sent, failed };
}

const PROMOTE_ERRORS = {
  FORBIDDEN: "Only an admin can invite someone to join.",
  NOT_A_GUEST: "That friend is already a member.",
  INACTIVE: "Reactivate this friend before inviting them to join.",
  EMAIL_REQUIRED: "Enter their email address so we can send the invitation.",
  EMAIL_INVALID: "That doesn't look like an email address.",
  EMAIL_TAKEN: "That email is already on the list.",
} as const;

/** "Invite to join": turns a guest into a member and sends their invitation (the same person, so their history stays). */
export async function promoteGuestAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const result = promoteGuest(getDb(), {
    userId: String(formData.get("userId") ?? ""),
    email: String(formData.get("email") ?? ""),
    actorId: admin.id,
  });
  if (!result.ok) return { error: PROMOTE_ERRORS[result.error] };

  const invite = await deliverInvite(result.user, result.invitation.token, admin.name);
  revalidatePath("/admin/members");
  return { invite };
}

const EMAIL_ERRORS = {
  FORBIDDEN: "Only an admin can do that.",
  NOT_A_GUEST: "Only a friend without an account can be given an email this way.",
  EMAIL_INVALID: "That doesn't look like an email address.",
  EMAIL_TAKEN: "That email is already on the list.",
} as const;

/** Adds or corrects a guest's email so they get payment requests and reminders. They stay a guest, with no account. */
export async function setGuestEmailAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const result = setGuestEmail(getDb(), {
    userId: String(formData.get("userId") ?? ""),
    email: String(formData.get("email") ?? ""),
    actorId: admin.id,
  });
  if (!result.ok) return { error: EMAIL_ERRORS[result.error] };
  revalidatePath("/admin/members");
  return {};
}

const PLAN_ERRORS = {
  FORBIDDEN: "Only an admin can do that.",
  NOT_FOUND: "That member no longer exists.",
  GUEST: "Guests pay through private links and can't be in a plan. Invite them to join first.",
  INACTIVE: "Reactivate this member before putting them in a plan.",
  PLAN_NOT_FOUND: "That plan no longer exists. Refresh and try again.",
  PLAN_INACTIVE: "That plan is switched off. Turn it on in Plans first.",
} as const;

/** Puts a member in a plan after the fact. Their statement is issued by the next daily run (or "Generate missing"). */
export async function joinPlanAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const result = joinPlan(getDb(), {
    userId: String(formData.get("userId") ?? ""),
    subscriptionId: String(formData.get("subscriptionId") ?? ""),
    actorId: admin.id,
  });
  if (!result.ok) return { error: PLAN_ERRORS[result.error] };
  revalidatePath("/admin/members");
  return {};
}

/** Takes a member out of a plan. Statements already issued are untouched. */
export async function leavePlanAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const result = leavePlan(getDb(), {
    userId: String(formData.get("userId") ?? ""),
    subscriptionId: String(formData.get("subscriptionId") ?? ""),
    actorId: admin.id,
  });
  if (!result.ok) return { error: PLAN_ERRORS[result.error] };
  revalidatePath("/admin/members");
  return {};
}

const ERASE_ERRORS = {
  FORBIDDEN: "Only an admin can do that.",
  NOT_FOUND: "That member no longer exists.",
  SELF: "You can't remove your own personal data here.",
  STILL_ACTIVE: "Deactivate this person first. Removing personal data is only for people who have left.",
} as const;

/** Removes a deactivated person's name, email and logged details at their request. Statements and payments stay, anonymised. */
export async function erasePersonAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const result = erasePersonalData(getDb(), { userId: String(formData.get("userId") ?? ""), actorId: admin.id });
  if (!result.ok) return { error: ERASE_ERRORS[result.error] };
  revalidatePath("/admin/members");
  return {};
}

export async function setActiveAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const userId = String(formData.get("userId") ?? "");
  const active = formData.get("active") === "true";
  const result = setMemberActive(getDb(), { userId, active, actorId: admin.id });
  if (!result.ok) return { error: ERRORS[result.error] };

  revalidatePath("/admin/members");
  return {};
}

const ALIAS_ERRORS = {
  INVALID: `Keep each nickname to ${MAX_ALIAS_LENGTH} characters.`,
  LIMIT: `Up to ${MAX_ALIASES} nicknames for each person.`,
  ERASED: "This person's personal data was removed, so they can't have nicknames.",
  RESERVED: "\u201cHost\u201d means whoever paid, so it isn't kept as a nickname.",
  NOT_FOUND: ERRORS.NOT_FOUND,
  FORBIDDEN: ERRORS.FORBIDDEN,
} as const;

/** The Members page: replaces one person's nicknames with the comma-separated list typed. */
export async function setAliasesAction(_prev: MemberActionState, formData: FormData): Promise<MemberActionState> {
  const admin = await requireAdmin();
  const result = setAliases(getDb(), {
    userId: String(formData.get("userId") ?? ""),
    aliases: String(formData.get("aliases") ?? "").split(","),
    actorId: admin.id,
  });
  if (!result.ok) {
    return { error: result.error === "TAKEN" ? `Couldn't save \u201c${result.alias}\u201d: it belongs to ${result.owner}.` : ALIAS_ERRORS[result.error] };
  }
  revalidatePath("/admin/members");
  return {};
}

const rememberSchema = z.array(z.object({ userId: z.string().min(1), alias: z.string() })).max(50);

export interface RememberNicknamesState {
  /** Set when nothing was tried. */
  error?: string;
  /** One per name, in the order sent; a refused one carries the line to show. */
  results: (RememberResult & { message?: string })[];
}

/** The paste panel: adds the nicknames the admin chose to remember. Called directly, not from a form. */
export async function rememberNicknamesAction(pairs: { userId: string; alias: string }[]): Promise<RememberNicknamesState> {
  const admin = await requireAdmin();
  const parsed = rememberSchema.safeParse(pairs);
  if (!parsed.success) return { error: "Couldn't remember those names.", results: [] };
  const result = rememberAliases(getDb(), { pairs: parsed.data, actorId: admin.id });
  if (!result.ok) return { error: ERRORS[result.error], results: [] };
  revalidatePath("/admin/members");
  return {
    results: result.results.map((r) =>
      r.ok ? r : { ...r, message: `Didn't remember \u201c${r.alias}\u201d: ${r.error === "TAKEN" ? `it belongs to ${r.owner}.` : ALIAS_ERRORS[r.error]}` },
    ),
  };
}
