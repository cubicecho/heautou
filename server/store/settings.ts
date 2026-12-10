import { z } from 'zod';
import { PASSWORD_RULE_DEFAULTS, POSIX_DEFAULTS } from '../core/defaults.ts';
import { badInput, errorMessage } from '../core/errors.ts';
import { parseInput } from '../core/validation.ts';
import type { DataDocument } from '../db/document.ts';
import { deriveBaseDn, formatDn, parseDn } from '../ldap/dn.ts';
import { replaceGroupIn } from './claims.ts';

/** What a reserved username may not hold: spaces, control and format characters. */
const UNFIT_IN_NAME = /[\s\p{Cc}\p{Cf}]/u;

/** Reserved usernames: each one word, with no space or control character. */
const reservedUsernamesSchema = z
  .array(
    z
      .string()
      .trim()
      .max(
        POSIX_DEFAULTS.maxReservedNameLength,
        `a reserved username is at most ${POSIX_DEFAULTS.maxReservedNameLength} characters`,
      )
      .refine((name) => !UNFIT_IN_NAME.test(name), 'a reserved username has no spaces or control characters'),
  )
  .max(POSIX_DEFAULTS.maxReservedNames, `reserve at most ${POSIX_DEFAULTS.maxReservedNames} usernames`);

/** A group's name as the settings take it. */
const groupNameSchema = z.string().trim().min(1, 'give the group a name');

/** The highest score zxcvbn gives a password. */
export const MAX_PASSWORD_SCORE = 4;

/** The provider's settings as the document holds them. A setting left out follows its default. */
export interface SettingsDocument {
  /** Whether redirect URIs may be plain `http://` on any host. */
  allowHttpRedirectUris?: boolean;
  /** The lowest zxcvbn score a new password may have. */
  minPasswordScore?: number;
  /** Whether new passwords are looked up in Have I Been Pwned. */
  checkPasswordBreaches?: boolean;
  /** The LDAP directory's base DN. Unset, it is derived from the issuer's host. */
  ldapBaseDn?: string;
  /** Where POSIX users' home directories are, `{username}` standing for each one's username. */
  posixHomeDirectory?: string;
  /** POSIX users' login shell. */
  posixLoginShell?: string;
  /** Whether a connection that has not bound may search the LDAP directory. Unset, it may. */
  ldapAnonymousSearch?: boolean;
  /** The groups the LDAP directory shows, with their members. Unset, none. */
  ldapExposedGroups?: string[];
  /** Usernames the operator reserves on top of the built-in ones, in lower case. */
  reservedUsernames?: string[];
}

/** The attribute types a base DN may be made of. */
const BASE_DN_TYPES = new Set(['dc', 'o', 'ou']);

/** The LDAP directory's base DN, and where it comes from. */
export interface LdapBaseDnSetting {
  /** The base DN the directory serves. */
  baseDn: string;
  /** False while the operator has not chosen, so it follows the issuer. */
  isSet: boolean;
  /** The base DN derived from the issuer's host, which an unset one follows. */
  derived: string;
}

/** What a new password must pass besides its length. */
export interface PasswordRules {
  /** The lowest zxcvbn score, 0 to `MAX_PASSWORD_SCORE`. */
  minScore: number;
  /** Whether a new password is looked up in Have I Been Pwned. */
  checkBreaches: boolean;
}

const passwordRulesSchema = z.object({
  minScore: z
    .number()
    .int()
    .min(0)
    .max(MAX_PASSWORD_SCORE, `the strength is a score from 0 to ${MAX_PASSWORD_SCORE}`)
    .optional(),
  checkBreaches: z.boolean().optional(),
});

/** What every POSIX account in the LDAP directory shares. */
export interface PosixAccountSettings {
  /** Where each home directory is; `{username}` stands for the user's username. */
  homeDirectory: string;
  /** The login shell. */
  loginShell: string;
}

/** What `{username}` in the home directory template stands for. */
export const USERNAME_PLACEHOLDER = '{username}';
/**
 * A character no path in a directory entry may hold: a control character (a newline among them) or a format
 * character, which hides or reorders text.
 */
const HIDDEN_CHARACTER = /[\p{Cc}\p{Cf}]/u;
/** What separates the fields of a passwd line, which a path that held it would shift. */
const PASSWD_SEPARATOR = ':';
/** A path segment that climbs out of its directory. */
const PARENT_SEGMENT = '..';

/** The two paths every POSIX account is given. */
export const PosixPath = { HomeDirectory: 'homeDirectory', LoginShell: 'loginShell' } as const;
export type PosixPath = (typeof PosixPath)[keyof typeof PosixPath];

/**
 * Says what is wrong with a home directory template or a login shell, as hosts will be told it.
 *
 * @param field - Which path it is.
 * @param path - The path, trimmed.
 * @returns A sentence naming the field, or null when it is fine.
 *
 * @remarks
 * Both must be absolute, at most `POSIX_DEFAULTS.maxPathLength` characters, and hold no `:` (which would shift the
 * fields of a passwd line), no control or format characters. The home directory must hold `{username}`, so no two
 * users share one, and no `..` segment.
 */
export function posixPathProblem(field: PosixPath, path: string): string | null {
  if (path.length > POSIX_DEFAULTS.maxPathLength) {
    return `${field}: use at most ${POSIX_DEFAULTS.maxPathLength} characters`;
  }
  if (!path.startsWith('/')) {
    return `${field}: give an absolute path, starting with /`;
  }
  if (HIDDEN_CHARACTER.test(path)) {
    return `${field}: leave out control characters and line breaks`;
  }
  if (path.includes(PASSWD_SEPARATOR)) {
    return `${field}: leave out ":", which separates the fields hosts read`;
  }
  if (field === PosixPath.LoginShell) {
    return null;
  }
  if (!path.includes(USERNAME_PLACEHOLDER)) {
    return `${field}: include ${USERNAME_PLACEHOLDER}, so each user gets a home of their own`;
  }
  const climbs = path.split('/').includes(PARENT_SEGMENT);
  return climbs ? `${field}: leave out ".." segments` : null;
}

/**
 * Checks a POSIX path the operator typed.
 *
 * @param field - Which path it is.
 * @returns The schema.
 */
const posixPath = (field: PosixPath) =>
  z
    .string()
    .trim()
    .superRefine((path, ctx) => {
      const problem = posixPathProblem(field, path);
      if (problem !== null) {
        ctx.addIssue({ code: 'custom', message: problem });
      }
    });

const posixAccountSettingsSchema = z.object({
  homeDirectory: posixPath(PosixPath.HomeDirectory).nullable().optional(),
  loginShell: posixPath(PosixPath.LoginShell).nullable().optional(),
});

/**
 * Writes a user's home directory from the template.
 *
 * @param template - The template, such as `/home/{username}`.
 * @param username - The user's username.
 * @returns The path.
 */
export function homeDirectoryOf(template: string, username: string): string {
  return template.replaceAll(USERNAME_PLACEHOLDER, username);
}

/** Whether plain http redirect URIs are allowed, and why. */
export interface HttpRedirectSetting {
  isAllowed: boolean;
  /** False while the operator has not chosen, so it follows the issuer. */
  isSet: boolean;
  /** Whether the issuer is plain http, which is what the default follows. */
  isIssuerHttp: boolean;
}

/** The operator's settings, kept in one document. */
export interface SettingsStore {
  /**
   * Reads whether plain http redirect URIs are allowed.
   *
   * @returns The setting. Unset, it is allowed exactly when the issuer is plain http.
   */
  httpRedirects: () => HttpRedirectSetting;
  /**
   * Allows or refuses plain http redirect URIs.
   *
   * @param isAllowed - The choice, or null to follow the issuer again.
   * @returns The setting.
   */
  setHttpRedirects: (isAllowed: boolean | null) => Promise<HttpRedirectSetting>;
  /**
   * Reads what a new password must pass.
   *
   * @returns The rules, each falling back to `PASSWORD_RULE_DEFAULTS` while unset.
   */
  passwordRules: () => PasswordRules;
  /**
   * Changes what a new password must pass.
   *
   * @param changes - The rules to change; one left out keeps its value.
   * @returns The rules.
   * @throws BAD_USER_INPUT for a score outside 0 to `MAX_PASSWORD_SCORE`.
   */
  setPasswordRules: (changes: Partial<PasswordRules>) => Promise<PasswordRules>;
  /**
   * Reads the LDAP directory's base DN.
   *
   * @returns The setting. Unset, it is derived from the issuer's host.
   */
  ldapBaseDn: () => LdapBaseDnSetting;
  /**
   * Sets the LDAP directory's base DN.
   *
   * @param baseDn - A DN of `dc`, `o` and `ou` components, or null to follow the issuer again.
   * @returns The setting.
   * @throws BAD_USER_INPUT for an empty DN, one that does not parse, or one with another type of component.
   */
  setLdapBaseDn: (baseDn: string | null) => Promise<LdapBaseDnSetting>;
  /**
   * Reads what every POSIX account shares.
   *
   * @returns The home directory template and login shell, each falling back to `POSIX_DEFAULTS` while unset.
   */
  posixAccounts: () => PosixAccountSettings;
  /**
   * Changes what every POSIX account shares.
   *
   * @param changes - The settings to change: one left out keeps its value, and null goes back to the default.
   * @returns The settings.
   * @throws BAD_USER_INPUT for a path `posixPathProblem` refuses.
   */
  setPosixAccounts: (changes: {
    homeDirectory?: string | null;
    loginShell?: string | null;
  }) => Promise<PosixAccountSettings>;
  /**
   * Reads whether a connection that has not bound may search the LDAP directory.
   *
   * @returns The setting; true while unset.
   */
  ldapAnonymousSearch: () => boolean;
  /**
   * Lets connections that have not bound search the LDAP directory, or keeps them to the root DSE.
   *
   * @param isAllowed - The choice.
   * @returns The setting.
   */
  setLdapAnonymousSearch: (isAllowed: boolean) => Promise<boolean>;
  /**
   * Reads the groups the LDAP directory shows: only their members appear and may bind.
   *
   * @returns The groups' names, sorted; none while unset.
   */
  ldapExposedGroups: () => string[];
  /**
   * Shows a group in the LDAP directory, with its members, or stops showing it.
   *
   * @param name - The group.
   * @param isExposed - Whether to show it.
   * @returns The exposed groups.
   */
  setGroupLdapExposed: (name: string, isExposed: boolean) => Promise<string[]>;
  /**
   * Follows a group's rename or removal, so a renamed group stays exposed and a removed one is forgotten.
   *
   * @param from - The group.
   * @param to - Its new name, or null when it is removed.
   * @returns Once saved.
   */
  replaceGroup: (from: string, to: string | null) => Promise<void>;
  /**
   * Reads the usernames the operator reserves on top of the built-in ones.
   *
   * @returns The usernames, in lower case and sorted.
   */
  reservedUsernames: () => string[];
  /**
   * Replaces the usernames the operator reserves on top of the built-in ones.
   *
   * @param usernames - The usernames; blanks and repeats are dropped and case ignored.
   * @returns The usernames, in lower case and sorted.
   * @throws BAD_USER_INPUT for a name with a space or control character.
   */
  setReservedUsernames: (usernames: readonly string[]) => Promise<string[]>;
}

/**
 * Checks a base DN and writes it in its usual form.
 *
 * @param baseDn - What the operator typed.
 * @returns The DN with lower-case types and no spaces around the separators.
 * @throws BAD_USER_INPUT for an empty DN, one that does not parse, or one with another type of component.
 */
function parseBaseDn(baseDn: string): string {
  let parsed: ReturnType<typeof parseDn>;
  try {
    parsed = parseDn(baseDn);
  } catch (error) {
    throw badInput(`baseDn: ${errorMessage(error)}`);
  }
  if (parsed.length === 0) {
    throw badInput('baseDn: give the base DN, such as dc=home,dc=lan');
  }
  const components = parsed.flat().map(({ type, value }) => ({ type: type.toLowerCase(), value }));
  const isContainer = components.every(({ type, value }) => BASE_DN_TYPES.has(type) && value.trim() !== '');
  if (!isContainer) {
    throw badInput('baseDn: use dc, o and ou components only, such as dc=home,dc=lan');
  }
  return formatDn(
    parsed.map((rdn) => rdn.map(({ type, value }) => ({ type: type.toLowerCase(), value: value.trim() }))),
  );
}

/**
 * Opens the settings store on its document.
 *
 * @param document - The document. Missing, every setting follows its default.
 * @param issuer - The provider's issuer, which the http redirect and LDAP base DN defaults follow.
 * @returns The store.
 */
export function createSettingsStore(document: DataDocument<SettingsDocument>, issuer: string): SettingsStore {
  const isIssuerHttp = new URL(issuer).protocol === 'http:';
  const httpRedirects = (): HttpRedirectSetting => {
    const chosen = document.read().allowHttpRedirectUris;
    return { isAllowed: chosen ?? isIssuerHttp, isSet: chosen !== undefined, isIssuerHttp };
  };
  const passwordRules = (): PasswordRules => {
    const { minPasswordScore, checkPasswordBreaches } = document.read();
    return {
      minScore: minPasswordScore ?? PASSWORD_RULE_DEFAULTS.minScore,
      checkBreaches: checkPasswordBreaches ?? PASSWORD_RULE_DEFAULTS.checkBreaches,
    };
  };
  const derivedBaseDn = deriveBaseDn(issuer);
  /** The last saved base DN read, and whether it is usable, so each is checked and warned about once. */
  let lastChosen: { text: string; isUsable: boolean } | null = null;
  /**
   * Says whether a saved base DN is usable: a restored backup may hold one `setLdapBaseDn` never checked. One that
   * isn't is warned about once.
   *
   * @param chosen - The saved base DN.
   * @returns Whether the directory can use it.
   */
  const isUsableBaseDn = (chosen: string): boolean => {
    if (lastChosen?.text === chosen) {
      return lastChosen.isUsable;
    }
    let isUsable = true;
    try {
      parseBaseDn(chosen);
    } catch (error) {
      isUsable = false;
      console.warn(
        `[ldap] The saved LDAP base DN is not usable (${errorMessage(error)}), so the directory uses ${derivedBaseDn}. Set it again under Settings, LDAP.`,
      );
    }
    lastChosen = { text: chosen, isUsable };
    return isUsable;
  };
  const ldapBaseDn = (): LdapBaseDnSetting => {
    const saved = document.read().ldapBaseDn;
    const chosen = saved !== undefined && isUsableBaseDn(saved) ? saved : undefined;
    return { baseDn: chosen ?? derivedBaseDn, isSet: chosen !== undefined, derived: derivedBaseDn };
  };
  // A saved path a restore brought back without the checks above is not served: the default is, in its place.
  const posixAccounts = (): PosixAccountSettings => {
    const { posixHomeDirectory, posixLoginShell } = document.read();
    const isHomeUsable =
      posixHomeDirectory !== undefined && posixPathProblem(PosixPath.HomeDirectory, posixHomeDirectory) === null;
    const isShellUsable =
      posixLoginShell !== undefined && posixPathProblem(PosixPath.LoginShell, posixLoginShell) === null;
    return {
      homeDirectory: isHomeUsable ? posixHomeDirectory : POSIX_DEFAULTS.homeDirectory,
      loginShell: isShellUsable ? posixLoginShell : POSIX_DEFAULTS.loginShell,
    };
  };
  const reservedUsernames = (): string[] =>
    [...new Set((document.read().reservedUsernames ?? []).map((name) => name.toLowerCase()))].sort();
  const ldapExposedGroups = (): string[] =>
    [...new Set(document.read().ldapExposedGroups ?? [])].sort((a, b) => a.localeCompare(b));
  return {
    httpRedirects,
    setHttpRedirects: async (isAllowed) => {
      await document.update((current) => {
        const { allowHttpRedirectUris: _previous, ...rest } = current;
        return isAllowed === null ? rest : { ...rest, allowHttpRedirectUris: isAllowed };
      });
      return httpRedirects();
    },
    passwordRules,
    setPasswordRules: async (changes) => {
      const { minScore, checkBreaches } = parseInput(passwordRulesSchema, changes);
      await document.update((current) => ({
        ...current,
        ...(minScore === undefined ? {} : { minPasswordScore: minScore }),
        ...(checkBreaches === undefined ? {} : { checkPasswordBreaches: checkBreaches }),
      }));
      return passwordRules();
    },
    ldapBaseDn,
    setLdapBaseDn: async (baseDn) => {
      const parsed = baseDn === null ? null : parseBaseDn(baseDn);
      await document.update((current) => {
        const { ldapBaseDn: _previous, ...rest } = current;
        return parsed === null ? rest : { ...rest, ldapBaseDn: parsed };
      });
      return ldapBaseDn();
    },
    posixAccounts,
    setPosixAccounts: async (changes) => {
      const { homeDirectory, loginShell } = parseInput(posixAccountSettingsSchema, changes);
      await document.update((current) => {
        const { posixHomeDirectory, posixLoginShell, ...rest } = current;
        const home = homeDirectory === undefined ? posixHomeDirectory : homeDirectory;
        const shell = loginShell === undefined ? posixLoginShell : loginShell;
        return {
          ...rest,
          ...(home === null || home === undefined ? {} : { posixHomeDirectory: home }),
          ...(shell === null || shell === undefined ? {} : { posixLoginShell: shell }),
        };
      });
      return posixAccounts();
    },
    ldapAnonymousSearch: () => document.read().ldapAnonymousSearch ?? true,
    setLdapAnonymousSearch: async (isAllowed) => {
      await document.update((current) => ({ ...current, ldapAnonymousSearch: isAllowed }));
      return isAllowed;
    },
    ldapExposedGroups,
    setGroupLdapExposed: async (name, isExposed) => {
      const group = parseInput(groupNameSchema, name);
      await document.update((current) => {
        const others = (current.ldapExposedGroups ?? []).filter((exposed) => exposed !== group);
        return { ...current, ldapExposedGroups: isExposed ? [...others, group] : others };
      });
      return ldapExposedGroups();
    },
    replaceGroup: async (from, to) => {
      const isExposed = (document.read().ldapExposedGroups ?? []).includes(from);
      if (!isExposed) {
        return;
      }
      await document.update((current) => ({
        ...current,
        ldapExposedGroups: replaceGroupIn(current.ldapExposedGroups ?? [], from, to),
      }));
    },
    reservedUsernames,
    setReservedUsernames: async (usernames) => {
      const parsed = parseInput(reservedUsernamesSchema, usernames);
      const kept = [...new Set(parsed.filter((name) => name !== '').map((name) => name.toLowerCase()))];
      await document.update((current) => {
        const { reservedUsernames: _previous, ...rest } = current;
        return kept.length === 0 ? rest : { ...rest, reservedUsernames: kept };
      });
      return reservedUsernames();
    },
  };
}
