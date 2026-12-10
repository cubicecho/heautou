import { z } from 'zod';
import { PASSWORD_RULE_DEFAULTS } from '../core/defaults.ts';
import { badInput, errorMessage } from '../core/errors.ts';
import { parseInput } from '../core/validation.ts';
import type { DataDocument } from '../db/document.ts';
import { deriveBaseDn, formatDn, parseDn } from '../ldap/dn.ts';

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
  };
}
