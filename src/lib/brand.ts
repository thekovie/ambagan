/** Every user-facing brand string, in one place. Reads the env at call time: the Docker build stage has no env, so never at module scope. */
export function getBrand(env: Record<string, string | undefined> = process.env) {
  const owner = env.INSTANCE_OWNER?.trim() || undefined;
  const who = owner ? `${owner} and friends` : "friends";
  return {
    name: "ambagan",
    tagline: "Split it, settle it.",
    positioning: "Private shared expense and payment management",
    siteTitle: `Ambagan — ${owner ? `${owner}'s ` : ""}Shared Expense & Payment Tracker`,
    signInDescription: `A little space for ${who} to split bills, share expenses, and settle payments.`,
    description: `A private, invitation-only platform${owner ? ` managed by ${owner}` : ""} for splitting group expenses, tracking shared subscriptions, and settling payments among friends.`,
    disclaimer: `${owner ? `This instance of ambagan is privately managed by ${owner} for friends and invited members.` : "A private ambagan instance for friends and invited members."} Public registration and the creation of independent groups are not available.`,
    owner,
  };
}
