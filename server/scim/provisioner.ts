// Keeps each app's users in step with the users who may sign in to it. A pass compares the users an app should have
// with the app accounts recorded so far and sends the differences, so it covers every way a user can change, and work
// a crash cut short is found again from the saved data.
import { SCIM_DEFAULTS, type ScimSettings } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';
import type { AppAccount, AppAccountStore, ProvisionedUser } from '../store/app-accounts.ts';
import { type AuditLog, AuditType, clientTarget } from '../store/audit.ts';
import { isInAllowedGroups } from '../store/claims.ts';
import type { ClientScim, ClientStore, OidcClient } from '../store/clients.ts';
import type { PublicUser, UserStore } from '../store/users.ts';
import { createScimClient, type ScimAccount, type ScimClient, ScimError } from './client.ts';
import { isInStep, provisionedUserOf, resourceFor } from './resource.ts';

const LOG_TAG = '[scim]';
/** How much longer each wait between retries is than the one before. */
const RETRY_GROWTH = 2;

/** What a user needs in an app, in the order an app is sent them: a removal frees the username an update takes. */
const Step = {
  /** Their account is removed: they are gone, or may no longer sign in to the app. */
  Remove: 0,
  /** Their account is changed. */
  Update: 1,
  /** Their account is found in the app, or made. */
  Connect: 2,
} as const;
type Step = (typeof Step)[keyof typeof Step];

/** Something that failed and will be tried again. */
interface Failure {
  /** What went wrong, for an admin. */
  problem: string;
  /** How often it has failed in a row. */
  attempts: number;
  /** When it is tried again, in epoch milliseconds. */
  retryAt: number;
}

/** A user an app refused. */
interface UserFailure extends Failure {
  username: string;
  /** What the app should have had, as `wantedKey` writes it. A change to it is tried at once. */
  wanted: string;
}

/** What is known about one app since the server started. */
interface AppState {
  /** The settings the rest was learned with. Other settings start over. */
  scim: ClientScim;
  /** Why the app can't be sent anyone now, or null while it can. */
  failure: Failure | null;
  /** The users it refused, by id. */
  refused: Map<string, UserFailure>;
  /** The disabled users it has no account for, each with the username looked for. */
  absent: Map<string, string>;
}

/** One user due in an app. */
interface DueUser {
  userId: string;
  step: Step;
  wanted: string;
}

/** One pass over one app. */
interface Pass {
  state: AppState;
  app: ScimClient;
  signal: AbortSignal;
}

/** How provisioning to one app stands. */
export interface ProvisioningStatus {
  /** Whether users are being sent, or are about to be. */
  isSending: boolean;
  /** How many users have an account in the app that heautou keeps. */
  provisionedUsers: number;
  /** How many users are still to be sent, changed or removed, those the app refused left out. */
  waitingUsers: number;
  /** Why the app can't be sent anyone now, or null. */
  problem: string | null;
  /** When the app is tried again, in epoch milliseconds. Null while nothing stops it. */
  retryAt: number | null;
  /** The users the app refused, by username. */
  refusedUsers: { userId: string; username: string; problem: string }[];
}

/** Keeps apps' users in step, in the background. Nothing it does fails or delays a change in heautou. */
export interface Provisioner {
  /** Starts sending. Before it, and after `stop`, nothing is sent. */
  start: () => void;
  /**
   * Stops sending and abandons the requests under way.
   *
   * @returns Once nothing is being sent or saved.
   */
  stop: () => Promise<void>;
  /**
   * Keeps everything still while the data is replaced, then starts over with the new data if it was sending before.
   *
   * @param work - Replaces the data.
   * @returns What `work` returned.
   */
  pauseFor: <T>(work: () => Promise<T>) => Promise<T>;
  /** Looks for differences soon, after a change to the users or clients. */
  wake: () => void;
  /**
   * Waits until everything that can be sent now has been.
   *
   * @returns Once nothing is being sent.
   *
   * @remarks
   * Retries that are due later are not waited for.
   */
  settled: () => Promise<void>;
  /**
   * Tries what failed in an app again now.
   *
   * @param clientId - The app's client.
   */
  retry: (clientId: string) => void;
  /**
   * Says how provisioning to an app stands.
   *
   * @param client - The app's client.
   * @returns The counts and failures, or null while SCIM is off for it.
   */
  statusOf: (client: OidcClient) => ProvisioningStatus | null;
}

/** What the provisioner works from. */
export interface ProvisionerDeps {
  users: Pick<UserStore, 'list' | 'find'>;
  clients: Pick<ClientStore, 'list' | 'find'>;
  accounts: AppAccountStore;
  audit: Pick<AuditLog, 'record'>;
  /** Makes the requests to apps. */
  fetch: typeof globalThis.fetch;
  /** The clock, in epoch milliseconds. */
  now: () => number;
}

/**
 * Says whether two SCIM settings are the same.
 *
 * @param a - One, or null for off.
 * @param b - The other, or null for off.
 * @returns True for the same address and token.
 */
function isSameScim(a: ClientScim | null, b: ClientScim | null): boolean {
  return a?.baseUrl === b?.baseUrl && a?.token === b?.token;
}

/**
 * Writes what an app should have for a user, to tell when it changes.
 *
 * @param wanted - What it should have, or null for no account.
 * @returns It as text.
 */
function wantedKey(wanted: ProvisionedUser | null): string {
  return JSON.stringify(wanted);
}

/**
 * Makes the state of an app nothing is known about yet.
 *
 * @param scim - The app's settings.
 * @returns The state.
 */
function newState(scim: ClientScim): AppState {
  return { scim, failure: null, refused: new Map(), absent: new Map() };
}

/**
 * Builds the provisioner.
 *
 * @param deps - The stores, the log, how to fetch and the clock.
 * @param [overrides] - Settings that differ from `SCIM_DEFAULTS`.
 * @returns The provisioner.
 *
 * @remarks
 * It is stopped until `start`.
 */
export function createProvisioner(deps: ProvisionerDeps, overrides: Partial<ScimSettings> = {}): Provisioner {
  const { users, clients, accounts, audit, now } = deps;
  const settings: ScimSettings = { ...SCIM_DEFAULTS, ...overrides };
  const states = new Map<string, AppState>();
  /** The passes under way, by client. */
  const passes = new Map<string, Promise<void>>();
  let running: AbortController | null = null;
  let settleTimer: NodeJS.Timeout | null = null;
  let retryTimer: NodeJS.Timeout | null = null;
  let waiters: (() => void)[] = [];

  /**
   * Finds what is known about an app: nothing yet, once its settings change.
   *
   * @param clientId - Its client.
   * @param scim - Its settings now.
   * @returns Its state.
   */
  const stateOf = (clientId: string, scim: ClientScim): AppState => {
    const known = states.get(clientId);
    const isCurrent = known !== undefined && isSameScim(known.scim, scim);
    return isCurrent ? known : newState(scim);
  };

  /**
   * Works out what one user needs in an app.
   *
   * @param client - The app's client.
   * @param state - The app's state.
   * @param userId - The user's id.
   * @param user - The user, or null when they are gone.
   * @param account - Their app account, or null for none.
   * @returns What they need, or null when the app is in step.
   */
  const dueFor = (
    client: OidcClient,
    state: AppState,
    userId: string,
    user: PublicUser | null,
    account: AppAccount | null,
  ): DueUser | null => {
    const hasAccess = user !== null && isInAllowedGroups(user, client.allowedGroups);
    if (!hasAccess) {
      return account === null ? null : { userId, step: Step.Remove, wanted: wantedKey(null) };
    }
    const wanted = provisionedUserOf(user);
    const isConnected = account !== null && account.remoteId !== null && account.baseUrl === state.scim.baseUrl;
    if (isConnected) {
      return isInStep(account.sent, wanted) ? null : { userId, step: Step.Update, wanted: wantedKey(wanted) };
    }
    const isKnownAbsent = user.disabled && account === null && state.absent.get(userId) === user.username;
    return isKnownAbsent ? null : { userId, step: Step.Connect, wanted: wantedKey(wanted) };
  };

  /**
   * Lists the users an app is out of step on, in the order they are sent.
   *
   * @param client - The app's client.
   * @param state - The app's state.
   * @returns The users due, those it refused included.
   */
  const allDue = (client: OidcClient, state: AppState): DueUser[] => {
    const people = new Map(users.list().map((user) => [user.id, user]));
    const known = new Map(accounts.listFor(client.clientId).map((account) => [account.userId, account]));
    return [...new Set([...known.keys(), ...people.keys()])]
      .map((userId) => dueFor(client, state, userId, people.get(userId) ?? null, known.get(userId) ?? null))
      .filter((due) => due !== null)
      .sort((a, b) => a.step - b.step);
  };

  /**
   * Says whether a user the app refused is still waiting for their next try.
   *
   * @param state - The app's state.
   * @param due - What the user needs now.
   * @returns False for a user never refused, one whose wait is over, and one changed since.
   */
  const isRefusedFor = (state: AppState, due: DueUser): boolean => {
    const refused = state.refused.get(due.userId);
    return refused !== undefined && refused.wanted === due.wanted && refused.retryAt > now();
  };

  /**
   * Works out the next failure after one more try failed.
   *
   * @param before - The failure so far, or null for the first.
   * @param problem - What went wrong now.
   * @param retryAfterMs - How long the app asked to be left alone, or null.
   * @returns The failure, with the next try.
   */
  const nextFailure = (before: Failure | null, problem: string, retryAfterMs: number | null): Failure => {
    const attempts = (before?.attempts ?? 0) + 1;
    const waitMs = retryAfterMs ?? settings.firstRetryMs * RETRY_GROWTH ** (attempts - 1);
    const boundedMs = Math.min(Math.max(waitMs, settings.firstRetryMs), settings.maxRetryMs);
    return { problem, attempts, retryAt: now() + boundedMs };
  };

  /**
   * Reports a failure that just started.
   *
   * @param client - The app's client.
   * @param detail - What to keep: the error, and the users it is about.
   */
  const report = (client: OidcClient, detail: Record<string, string>): void => {
    console.warn(`${LOG_TAG} ${client.name}: ${Object.values(detail).join(' — ')}`);
    audit.record({
      type: AuditType.AppProvisioningFailed,
      actor: null,
      ip: null,
      target: clientTarget(client),
      detail,
    });
  };

  /**
   * Finds the account an app has for a user it is not known to have one for.
   *
   * @param app - The app.
   * @param user - The user.
   * @param account - Their app account, when an earlier try left one.
   * @returns The account, or null when the app has none.
   */
  const findAccount = async (
    app: ScimClient,
    user: PublicUser,
    account: AppAccount | null,
  ): Promise<ScimAccount | null> => {
    const wasSentAsAnother = account !== null && account.username !== user.username;
    if (wasSentAsAnother) {
      const earlier = await app.findByUsername(account.username);
      const isTheirs = earlier?.externalId === user.id;
      if (isTheirs) {
        return earlier;
      }
    }
    return app.findByUsername(user.username);
  };

  /**
   * Finds or makes a user's account in an app.
   *
   * @param pass - The pass.
   * @param clientId - The app's client.
   * @param user - The user.
   *
   * @remarks
   * The app account is saved before the app is sent anything, so one whose answer is lost is found again.
   */
  const connect = async ({ state, app }: Pass, clientId: string, user: PublicUser): Promise<void> => {
    const { baseUrl } = state.scim;
    const wanted = provisionedUserOf(user);
    const found = await findAccount(app, user, accounts.find(clientId, user.id));
    const isUnknownAndDisabled = found === null && user.disabled;
    if (isUnknownAndDisabled) {
      await accounts.forget(clientId, user.id);
      state.absent.set(user.id, user.username);
      return;
    }
    const isAnothers = accounts.listFor(clientId).some((other) => {
      const isAnotherUsers = other.userId !== user.id;
      const isNamedByFound = other.userId === found?.externalId;
      const isTiedToFound = other.baseUrl === baseUrl && other.remoteId === found?.id;
      return isAnotherUsers && (isNamedByFound || isTiedToFound);
    });
    if (isAnothers) {
      throw new ScimError("The app's account with this username is already another user's", false);
    }
    // An account that carries the user's id is theirs already. One only matched by username is not until it is changed.
    const isTheirs = found?.externalId === user.id;
    const account: AppAccount = {
      clientId,
      userId: user.id,
      baseUrl,
      remoteId: isTheirs ? found.id : null,
      username: found?.userName ?? user.username,
      sent: null,
    };
    await accounts.save(account);
    const remoteId = found?.id ?? (await app.create(resourceFor({}, user.id, wanted, null)));
    if (found !== null) {
      await app.replace(found.id, resourceFor(found.resource, user.id, wanted, null));
    }
    await accounts.save({ ...account, remoteId, username: user.username, sent: wanted });
  };

  /**
   * Changes a user's account in an app, or finds or makes it again when it is gone there.
   *
   * @param pass - The pass.
   * @param user - The user.
   * @param account - Their app account.
   * @param remoteId - The app's id for it.
   */
  const update = async (pass: Pass, user: PublicUser, account: AppAccount, remoteId: string): Promise<void> => {
    const existing = await pass.app.read(remoteId);
    if (existing === null) {
      await accounts.save({ ...account, remoteId: null, sent: null });
      await connect(pass, account.clientId, user);
      return;
    }
    const wanted = provisionedUserOf(user);
    await pass.app.replace(remoteId, resourceFor(existing.resource, user.id, wanted, account.sent));
    await accounts.save({ ...account, username: user.username, sent: wanted });
  };

  /**
   * Removes a user's account from an app.
   *
   * @param pass - The pass.
   * @param account - The app account.
   *
   * @remarks
   * When the app doesn't know it by its id, it is looked for by username, which fails when the app has no users at all,
   * and removed only when it carries the user's id.
   */
  const remove = async ({ state, app }: Pass, account: AppAccount): Promise<void> => {
    const isAtThisAddress = account.baseUrl === state.scim.baseUrl;
    const isRemoved = isAtThisAddress && account.remoteId !== null && (await app.remove(account.remoteId));
    if (!isRemoved) {
      const found = await app.findByUsername(account.username);
      const isTheirs = found?.externalId === account.userId;
      if (isTheirs) {
        await app.remove(found.id);
      }
    }
    await accounts.forget(account.clientId, account.userId);
  };

  /**
   * Does what one user needs now, read again since earlier requests may have taken a while.
   *
   * @param pass - The pass.
   * @param client - The app's client, as it is now.
   * @param userId - The user.
   */
  const syncUser = async (pass: Pass, client: OidcClient, userId: string): Promise<void> => {
    const user = users.find(userId);
    const account = accounts.find(client.clientId, userId);
    const due = dueFor(client, pass.state, userId, user, account);
    const isNothingToDo = due === null || isRefusedFor(pass.state, due);
    if (isNothingToDo) {
      return;
    }
    const remoteId = account?.remoteId ?? null;
    const mustRemove = due.step === Step.Remove && account !== null;
    const mustUpdate = due.step === Step.Update && user !== null && account !== null && remoteId !== null;
    if (mustRemove) {
      await remove(pass, account);
    } else if (mustUpdate) {
      await update(pass, user, account, remoteId);
    } else if (user !== null) {
      await connect(pass, client.clientId, user);
    }
  };

  /**
   * Remembers that the app refused a user.
   *
   * @param client - The app's client.
   * @param state - The app's state.
   * @param due - The user, as they were due.
   * @param error - The refusal.
   * @returns The user's name when they were not refused before, or null.
   */
  const refuse = (client: OidcClient, state: AppState, due: DueUser, error: ScimError): string | null => {
    const before = state.refused.get(due.userId) ?? null;
    const account = accounts.find(client.clientId, due.userId);
    const username = users.find(due.userId)?.username ?? account?.username ?? due.userId;
    const failure = nextFailure(before, error.message, error.retryAfterMs);
    state.refused.set(due.userId, { ...failure, username, wanted: due.wanted });
    return before === null ? username : null;
  };

  /**
   * Sends an app every user it is out of step on, one at a time.
   *
   * @param clientId - The app's client.
   * @param pass - The pass.
   * @param due - The users.
   * @param newlyRefused - Where the names of users refused for the first time are put.
   */
  const sendDue = async (
    clientId: string,
    pass: Pass,
    due: readonly DueUser[],
    newlyRefused: string[],
  ): Promise<void> => {
    for (const each of due) {
      pass.signal.throwIfAborted();
      const client = clients.find(clientId);
      const hasOtherSettings = client === null || !isSameScim(client.scim, pass.state.scim);
      if (hasOtherSettings) {
        return;
      }
      try {
        await syncUser(pass, client, each.userId);
        pass.state.refused.delete(each.userId);
      } catch (error) {
        const isAboutTheUser = error instanceof ScimError && !error.isAppWide;
        if (!isAboutTheUser) {
          throw error;
        }
        const username = refuse(client, pass.state, each, error);
        if (username !== null) {
          newlyRefused.push(username);
        }
      }
    }
  };

  /**
   * Runs one pass over one app and remembers how it went.
   *
   * @param client - The app's client.
   * @param state - The app's state.
   * @param due - The users to send.
   * @param signal - Stops it.
   *
   * @remarks
   * It never rejects.
   */
  const runPass = async (
    client: OidcClient,
    state: AppState,
    due: readonly DueUser[],
    signal: AbortSignal,
  ): Promise<void> => {
    const app = createScimClient({ scim: state.scim, fetch: deps.fetch, settings, signal, now });
    const newlyRefused: string[] = [];
    try {
      await sendDue(client.clientId, { state, app, signal }, due, newlyRefused);
      state.failure = null;
    } catch (error) {
      if (signal.aborted) {
        return;
      }
      const isFromTheApp = error instanceof ScimError;
      if (!isFromTheApp) {
        console.error(`${LOG_TAG} ${client.name}: ${errorMessage(error)}`);
      }
      const problem = isFromTheApp ? error.message : 'Heautou could not save what it sent. Its log says why';
      const isNew = state.failure === null;
      state.failure = nextFailure(state.failure, problem, isFromTheApp ? error.retryAfterMs : null);
      if (isNew) {
        report(client, { error: problem });
      }
    }
    const [firstRefused] = newlyRefused;
    if (firstRefused !== undefined) {
      const named = newlyRefused.slice(0, settings.loggedUsers).join(', ');
      const more = newlyRefused.length - settings.loggedUsers;
      const hasMore = more > 0;
      const problem = [...state.refused.values()].find((refused) => refused.username === firstRefused)?.problem ?? '';
      report(client, { users: hasMore ? `${named} and ${more} more` : named, error: problem });
    }
  };

  /** Resolves everyone waiting in `settled`, when nothing is being sent or about to be. */
  const tellIfSettled = (): void => {
    const isIdle = passes.size === 0 && settleTimer === null;
    if (!isIdle) {
      return;
    }
    const told = waiters;
    waiters = [];
    for (const tell of told) {
      tell();
    }
  };

  /**
   * Sets the timer for the next retry, or none when nothing waits for one.
   *
   * @param apps - The apps with SCIM on, and their states.
   *
   * @remarks
   * While every slot is taken no app can be started, and the pass that frees one looks for due retries itself.
   */
  const scheduleRetry = (apps: readonly { client: OidcClient; state: AppState }[]): void => {
    if (retryTimer !== null) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    const isFull = passes.size >= settings.concurrentApps;
    if (isFull) {
      return;
    }
    const dueTimes = apps
      .filter(({ client }) => !passes.has(client.clientId))
      .flatMap(({ state }) =>
        // While the app itself fails, its users wait for it.
        state.failure === null ? [...state.refused.values()].map((each) => each.retryAt) : [state.failure.retryAt],
      );
    const hasRetry = dueTimes.length > 0;
    if (hasRetry) {
      retryTimer = setTimeout(sweep, Math.max(1, Math.min(...dueTimes) - now()));
      retryTimer.unref();
    }
  };

  /** Starts a pass over each app that is out of step and not being sent to or waited for, and sets the next retry. */
  function sweep(): void {
    if (running === null) {
      return;
    }
    const { signal } = running;
    const apps = clients
      .list()
      .flatMap((client) => (client.scim === null ? [] : [{ client, state: stateOf(client.clientId, client.scim) }]));
    const clientIds = apps.map(({ client }) => client.clientId);
    states.clear();
    for (const { client, state } of apps) {
      states.set(client.clientId, state);
    }
    accounts.keepOnly(clientIds).catch((error: unknown) => console.error(`${LOG_TAG} ${errorMessage(error)}`));

    for (const { client, state } of apps) {
      const { clientId } = client;
      const mustWait = state.failure !== null && state.failure.retryAt > now();
      const hasNoSlot = passes.has(clientId) || passes.size >= settings.concurrentApps;
      const mustSkip = mustWait || hasNoSlot;
      if (mustSkip) {
        continue;
      }
      const all = allDue(client, state);
      const dueIds = new Set(all.map((each) => each.userId));
      for (const userId of state.refused.keys()) {
        if (!dueIds.has(userId)) {
          state.refused.delete(userId);
        }
      }
      const due = all.filter((each) => !isRefusedFor(state, each));
      const isNothingDue = due.length === 0;
      if (isNothingDue) {
        state.failure = null;
        continue;
      }
      const pass = runPass(client, state, due, signal).then(() => {
        passes.delete(clientId);
        // Another app may have waited for this slot, and this one's users may have changed meanwhile.
        sweep();
        tellIfSettled();
      });
      passes.set(clientId, pass);
    }
    scheduleRetry(apps);
    tellIfSettled();
  }

  const wake = (): void => {
    const isStoppedOrAwake = running === null || settleTimer !== null;
    if (isStoppedOrAwake) {
      return;
    }
    settleTimer = setTimeout(() => {
      settleTimer = null;
      sweep();
    }, settings.settleMs);
    settleTimer.unref();
  };

  const start = (): void => {
    if (running === null) {
      running = new AbortController();
      wake();
    }
  };

  const stop = async (): Promise<void> => {
    running?.abort();
    running = null;
    for (const timer of [settleTimer, retryTimer]) {
      if (timer !== null) {
        clearTimeout(timer);
      }
    }
    settleTimer = null;
    retryTimer = null;
    await Promise.all(passes.values());
    states.clear();
    tellIfSettled();
  };

  return {
    start,
    stop,
    pauseFor: async (work) => {
      const wasRunning = running !== null;
      await stop();
      try {
        return await work();
      } finally {
        if (wasRunning) {
          start();
        }
      }
    },
    wake,
    settled: () =>
      new Promise((resolve) => {
        waiters.push(resolve);
        tellIfSettled();
      }),
    retry: (clientId) => {
      const state = states.get(clientId);
      if (state !== undefined) {
        state.failure = state.failure === null ? null : { ...state.failure, retryAt: now() };
        for (const [userId, refused] of state.refused) {
          state.refused.set(userId, { ...refused, retryAt: now() });
        }
      }
      wake();
    },
    statusOf: (client) => {
      const { clientId, scim } = client;
      if (scim === null) {
        return null;
      }
      const state = stateOf(clientId, scim);
      const due = allDue(client, state);
      const refusedUsers = due.flatMap(({ userId, wanted }) => {
        const refused = state.refused.get(userId);
        const isStillRefused = refused?.wanted === wanted;
        return isStillRefused ? [{ userId, username: refused.username, problem: refused.problem }] : [];
      });
      const isHere = (account: AppAccount): boolean => account.remoteId !== null && account.baseUrl === scim.baseUrl;
      return {
        isSending: passes.has(clientId) || settleTimer !== null,
        provisionedUsers: accounts.listFor(clientId).filter(isHere).length,
        waitingUsers: due.length - refusedUsers.length,
        problem: state.failure?.problem ?? null,
        retryAt: state.failure?.retryAt ?? null,
        refusedUsers: refusedUsers.sort((a, b) => a.username.localeCompare(b.username)),
      };
    },
  };
}
