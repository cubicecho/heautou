/** The parts of the account page, each a tab, in the order the tabs show them. `?section=` opens one. */
export const ACCOUNT_SECTIONS = ['profile', 'security', 'ssh-keys', 'sessions'] as const;

/** One of the account page's tabs. */
export type AccountSection = (typeof ACCOUNT_SECTIONS)[number];
