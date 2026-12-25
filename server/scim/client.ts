// The requests heautou makes to an app's SCIM 2.0 endpoint (RFC 7644), and what each kind of refusal means.
import { z } from 'zod';
import { boundedText } from '../core/bounded-text.ts';
import type { ScimSettings } from '../core/defaults.ts';
import { errorMessage } from '../core/errors.ts';
import { formatDuration, HttpStatus, MS_PER_SECOND } from '../core/wire.ts';
import type { ClientScim } from '../store/clients.ts';
import type { UserResource } from './resource.ts';

const SCIM_JSON = 'application/scim+json';
const USERS_PATH = '/Users';
/** Where the token was, in text an app sent back. */
const REDACTED = '[token]';

/** The answers that say nothing about the one user: the app is busy, down or won't take the token. */
const APP_WIDE_STATUSES: ReadonlySet<number> = new Set([
  HttpStatus.Unauthorized,
  HttpStatus.Forbidden,
  HttpStatus.RequestTimeout,
  HttpStatus.TooManyRequests,
]);
/** The first status that is a success, a redirect, a client's fault and the server's own. */
const STATUS_CLASS = { success: 200, redirect: 300, clientError: 400, serverError: 500 } as const;

/** A request to an app that failed, worded for an admin and never holding the token. */
export class ScimError extends Error {
  /** True when no user can be sent now, false when the app refused this one. */
  readonly isAppWide: boolean;
  /** How long the app asked to be left alone, in milliseconds. Null when it didn't say. */
  readonly retryAfterMs: number | null;

  /**
   * Makes the error.
   *
   * @param message - What went wrong.
   * @param isAppWide - Whether it stops every user.
   * @param [retryAfterMs] - How long the app asked to be left alone, in milliseconds.
   */
  constructor(message: string, isAppWide: boolean, retryAfterMs: number | null = null) {
    super(message);
    this.name = 'ScimError';
    this.isAppWide = isAppWide;
    this.retryAfterMs = retryAfterMs;
  }
}

/** A user's account, as an app has it. */
export interface ScimAccount {
  id: string;
  userName: string;
  /** The id whoever provisioned it gave it: the user's id for one heautou sent. */
  externalId: string | null;
  /** The whole resource. */
  resource: UserResource;
}

/** An app's SCIM endpoint. Each method rejects with a `ScimError`, or the signal's reason once it is aborted. */
export interface ScimClient {
  /**
   * Finds an account by its username, ignoring case as SCIM does.
   *
   * @param username - The username.
   * @returns The account, or null when the app has none.
   */
  findByUsername: (username: string) => Promise<ScimAccount | null>;
  /**
   * Reads an account.
   *
   * @param id - The app's id for it.
   * @returns The account, or null when it is gone.
   */
  read: (id: string) => Promise<ScimAccount | null>;
  /**
   * Creates an account.
   *
   * @param resource - The user.
   * @returns The app's id for it.
   */
  create: (resource: UserResource) => Promise<string>;
  /**
   * Replaces an account.
   *
   * @param id - The app's id for it.
   * @param resource - All of it.
   */
  replace: (id: string, resource: UserResource) => Promise<void>;
  /**
   * Removes an account.
   *
   * @param id - The app's id for it.
   * @returns False when the app has no such account, which is also what an app with SCIM turned off answers.
   */
  remove: (id: string) => Promise<boolean>;
}

/** What a client is built with. */
export interface ScimClientOptions {
  scim: ClientScim;
  fetch: typeof globalThis.fetch;
  settings: Pick<ScimSettings, 'timeoutMs' | 'maxResponseBytes' | 'maxLookupPages' | 'maxProblemLength'>;
  /** Abandons the requests. */
  signal: AbortSignal;
  /** The clock, in epoch milliseconds, for a `Retry-After` given as a date. */
  now: () => number;
}

/** An app's id for an account. `.` and `..` would name another path once in a URL. */
const accountIdSchema = z
  .union([z.string(), z.number()])
  .transform(String)
  .refine((id) => !['', '.', '..'].includes(id));

const accountSchema = z.looseObject({
  id: accountIdSchema,
  userName: z.string(),
  externalId: z.string().nullish(),
});

const listSchema = z.object({
  totalResults: z.number(),
  // RFC 7644 lets an empty list leave it out.
  Resources: z.array(z.unknown()).default([]),
});

/**
 * Reads a body as JSON.
 *
 * @param text - The body.
 * @returns What it holds, or undefined when it is not JSON.
 */
function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Reads an account from a resource an app sent.
 *
 * @param value - The resource.
 * @returns The account, or null when it has no usable id or username.
 */
function accountOf(value: unknown): ScimAccount | null {
  const parsed = accountSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const { id, userName, externalId } = parsed.data;
  return { id, userName, externalId: externalId ?? null, resource: parsed.data };
}

/**
 * Reads how long a `Retry-After` header asks to wait.
 *
 * @param header - Seconds or an HTTP date, or null for no header.
 * @param nowMs - The current time, in epoch milliseconds.
 * @returns The wait in milliseconds, or null when it says nothing usable.
 */
function retryAfterMsOf(header: string | null, nowMs: number): number | null {
  const isMissing = header === null || header.trim() === '';
  if (isMissing) {
    return null;
  }
  const seconds = Number(header);
  const waitMs = Number.isNaN(seconds) ? Date.parse(header) - nowMs : seconds * MS_PER_SECOND;
  return Number.isNaN(waitMs) ? null : Math.max(0, waitMs);
}

/**
 * Builds the client for one app.
 *
 * @param options - The app's SCIM settings, how to fetch, the limits, the signal and the clock.
 * @returns The client.
 */
export function createScimClient(options: ScimClientOptions): ScimClient {
  const { scim, settings, signal, now } = options;

  /**
   * Makes text from outside fit to keep: without the token, on one line, and cut short.
   *
   * @param text - The text.
   * @returns It, safe to log and show.
   */
  const cleaned = (text: string): string =>
    text.replaceAll(scim.token, REDACTED).replace(/\s+/g, ' ').trim().slice(0, settings.maxProblemLength);

  /**
   * Says why a request got no answer.
   *
   * @param error - What fetch threw.
   * @returns The error to report.
   */
  const unreachable = (error: unknown): ScimError => {
    const hasCause = error instanceof Error && error.cause !== undefined;
    const cause = hasCause ? error.cause : error;
    // A host with several addresses fails with an error that has a code and no message.
    const hasCode = typeof cause === 'object' && cause !== null && 'code' in cause;
    const code = hasCode ? String(cause.code) : '';
    const message = errorMessage(cause);
    const reason = message === '' ? code : message;
    return new ScimError(`The app could not be reached: ${cleaned(reason)}`, true);
  };

  /**
   * Says what an answer that is no success means.
   *
   * @param response - The answer.
   * @param text - Its body.
   * @returns The error to report.
   */
  const refusal = (response: Response, text: string): ScimError => {
    const { status } = response;
    const isRedirect = status >= STATUS_CLASS.redirect && status < STATUS_CLASS.clientError;
    if (isRedirect) {
      return new ScimError(`The app answered with a redirect (${status}). Use the address it redirects to`, true);
    }
    const body = z.object({ detail: z.string() }).safeParse(jsonOf(text));
    const detail = body.success ? `: ${cleaned(body.data.detail)}` : '';
    const isTokenRefused = status === HttpStatus.Unauthorized || status === HttpStatus.Forbidden;
    if (isTokenRefused) {
      return new ScimError(`The app refused the token (${status})${detail}`, true);
    }
    // An app that has no such operation answers 501 for that request alone.
    const isServerFault = status >= STATUS_CLASS.serverError && status !== HttpStatus.NotImplemented;
    const isAppWide = isServerFault || APP_WIDE_STATUSES.has(status);
    const retryAfterMs = retryAfterMsOf(response.headers.get('retry-after'), now());
    return new ScimError(`The app answered ${status}${detail}`, isAppWide, retryAfterMs);
  };

  /**
   * Sends one request.
   *
   * @param method - The HTTP method.
   * @param path - What follows the base URL.
   * @param [body] - The resource to send.
   * @returns The answer's body, or null for a 404.
   */
  const send = async (method: string, path: string, body?: UserResource): Promise<string | null> => {
    const timeout = AbortSignal.timeout(settings.timeoutMs);
    let response: Response;
    let text: string | null;
    try {
      response = await options.fetch(`${scim.baseUrl}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${scim.token}`,
          accept: `${SCIM_JSON}, application/json`,
          ...(body === undefined ? {} : { 'content-type': SCIM_JSON }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        // The token goes to the address the admin gave and nowhere else.
        redirect: 'manual',
        signal: AbortSignal.any([signal, timeout]),
      });
      text = await boundedText(response, settings.maxResponseBytes);
    } catch (error) {
      signal.throwIfAborted();
      if (timeout.aborted) {
        const limit = formatDuration(settings.timeoutMs / MS_PER_SECOND);
        throw new ScimError(`The app did not answer within ${limit}`, true);
      }
      throw unreachable(error);
    }
    const isNotFound = response.status === HttpStatus.NotFound;
    if (isNotFound) {
      return null;
    }
    const isSuccess = response.status >= STATUS_CLASS.success && response.status < STATUS_CLASS.redirect;
    if (!isSuccess) {
      throw refusal(response, text ?? '');
    }
    if (text === null) {
      throw new ScimError(`The app answered with more than ${settings.maxResponseBytes} bytes`, true);
    }
    return text;
  };

  const pathOf = (id: string): string => `${USERS_PATH}/${encodeURIComponent(id)}`;
  const noUsersHere = (): ScimError =>
    new ScimError('The app has no SCIM users at this address (404). Check the base URL', true);
  const notScim = (): ScimError =>
    new ScimError('The app answered, but not with a SCIM reply. Check the base URL', true);

  /**
   * Reads one page of the users an app has under a username.
   *
   * @param username - The username.
   * @param startIndex - Where the page starts, counted from 1.
   * @returns The page.
   */
  const pageOf = async (username: string, startIndex: number): Promise<z.infer<typeof listSchema>> => {
    const filter = encodeURIComponent(`userName eq ${JSON.stringify(username)}`);
    const isFirstPage = startIndex === 1;
    const from = isFirstPage ? '' : `&startIndex=${startIndex}`;
    const text = await send('GET', `${USERS_PATH}?filter=${filter}${from}`);
    if (text === null) {
      throw noUsersHere();
    }
    const page = listSchema.safeParse(jsonOf(text));
    if (!page.success) {
      throw notScim();
    }
    return page.data;
  };

  return {
    findByUsername: async (username) => {
      // An app that ignores the filter lists everyone, so each account's username is checked here.
      const matches: ScimAccount[] = [];
      let startIndex = 1;
      for (let page = 0; page < settings.maxLookupPages; page += 1) {
        const { totalResults, Resources } = await pageOf(username, startIndex);
        const accounts = Resources.map(accountOf).filter((account) => account !== null);
        const exact = accounts.find((account) => account.userName === username);
        if (exact !== undefined) {
          return exact;
        }
        matches.push(...accounts.filter((account) => account.userName.toLowerCase() === username.toLowerCase()));
        startIndex += Resources.length;
        const isLastPage = Resources.length === 0 || startIndex > totalResults;
        if (isLastPage) {
          const isAmbiguous = matches.length > 1;
          if (isAmbiguous) {
            throw new ScimError('The app has several accounts with this username in different case', false);
          }
          return matches[0] ?? null;
        }
      }
      throw new ScimError('The app lists too many users to find this one: it ignores the username filter', false);
    },
    read: async (id) => {
      const text = await send('GET', pathOf(id));
      if (text === null) {
        return null;
      }
      const account = accountOf(jsonOf(text));
      if (account === null) {
        throw notScim();
      }
      return account;
    },
    create: async (resource) => {
      const text = await send('POST', USERS_PATH, resource);
      if (text === null) {
        throw noUsersHere();
      }
      const created = z.object({ id: accountIdSchema }).safeParse(jsonOf(text));
      if (!created.success) {
        throw new ScimError('The app took the user but did not say what id it gave them', false);
      }
      return created.data.id;
    },
    replace: async (id, resource) => {
      const text = await send('PUT', pathOf(id), resource);
      if (text === null) {
        throw new ScimError('The account went away while it was being changed (404)', false);
      }
    },
    remove: async (id) => (await send('DELETE', pathOf(id))) !== null,
  };
}
