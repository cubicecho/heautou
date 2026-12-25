import type { DataDocument } from '../db/document.ts';

/** What an app is told about a user over SCIM. */
export interface ProvisionedUser {
  username: string;
  /** Empty when they have none. */
  email: string;
  /** Empty when they have none. */
  name: string;
  /** Whether they may use the app: false for a disabled user. */
  isActive: boolean;
}

/** Which account in an app is a user's. It is kept from before the app is first sent the user. */
export interface AppAccount {
  clientId: string;
  userId: string;
  /** The SCIM base URL `remoteId` belongs to. */
  baseUrl: string;
  /** The app's id for the account. Null until the app has shown that it has one for this user. */
  remoteId: string | null;
  /** The username the app has it by, or was last asked to make it under, which finds it when an answer was lost. */
  username: string;
  /** What the app last accepted. Null until it has accepted anything. */
  sent: ProvisionedUser | null;
}

/** The app accounts. Reads are answered from memory; a change is made in memory at once and resolves when saved. */
export interface AppAccountStore {
  /**
   * Lists the accounts in one app.
   *
   * @param clientId - The app's client.
   * @returns Its accounts.
   */
  listFor: (clientId: string) => AppAccount[];
  /**
   * Finds a user's account in one app.
   *
   * @param clientId - The app's client.
   * @param userId - The user.
   * @returns The account, or null when none is known.
   */
  find: (clientId: string, userId: string) => AppAccount | null;
  /**
   * Adds an account, or replaces the one its user has in that app.
   *
   * @param account - The account.
   * @returns Once saved.
   */
  save: (account: AppAccount) => Promise<void>;
  /**
   * Forgets one user's account in an app.
   *
   * @param clientId - The app's client.
   * @param userId - The user.
   * @returns Once saved.
   *
   * @remarks
   * The account in the app is not touched.
   */
  forget: (clientId: string, userId: string) => Promise<void>;
  /**
   * Forgets the accounts of every app but some.
   *
   * @param clientIds - The clients whose accounts are kept.
   * @returns Once saved.
   */
  keepOnly: (clientIds: readonly string[]) => Promise<void>;
}

/**
 * Builds the app account store over its document.
 *
 * @param document - The document holding every app account.
 * @returns The store.
 */
export function createAppAccountStore(document: DataDocument<AppAccount[]>): AppAccountStore {
  const isOf = (account: AppAccount, clientId: string, userId: string): boolean =>
    account.clientId === clientId && account.userId === userId;
  const drop = async (isDropped: (account: AppAccount) => boolean): Promise<void> => {
    if (document.read().some(isDropped)) {
      await document.update((accounts) => accounts.filter((account) => !isDropped(account)));
    }
  };
  return {
    listFor: (clientId) => document.read().filter((account) => account.clientId === clientId),
    find: (clientId, userId) => document.read().find((account) => isOf(account, clientId, userId)) ?? null,
    save: async (account) => {
      await document.update((accounts) => [
        ...accounts.filter((other) => !isOf(other, account.clientId, account.userId)),
        account,
      ]);
    },
    forget: (clientId, userId) => drop((account) => isOf(account, clientId, userId)),
    keepOnly: (clientIds) => drop((account) => !clientIds.includes(account.clientId)),
  };
}
