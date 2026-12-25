// Pairs an app with a running heautou as one does: the admin's setup URL, then the app's registrations.
import { DEVICE_CODE_GRANT } from '../../server/oidc/adapter.ts';
import { SETUP_URL_TOKEN } from '../../server/oidc/pairing.ts';
import { adminGql, type Browser, REDIRECT_URI } from '../browser.ts';
import type { TestApp } from '../helpers.ts';

const START_PAIRING = /* GraphQL */ `
  mutation ($input: PairingInput!) { startPairing(input: $input) { setupUrl pairing { id } } }
`;
/** Reads what a pairing's app offers. */
export const OFFERS = /* GraphQL */ `
  query ($id: ID!) {
    pairing(id: $id) {
      finished
      offers {
        deviceClient { clientId allowDeviceFlow }
        api { identifier name scopes existing { identifier } }
        scim { baseUrl }
      }
    }
  }
`;
/** Finishes a pairing. */
export const FINISH = /* GraphQL */ `
  mutation ($id: ID!, $input: FinishPairingInput!) {
    finishPairing(id: $id, input: $input) { finished offers { api { identifier } } }
  }
`;

/** Where the app is, on the host of its redirect URI. */
export const APP_ORIGIN = new URL(REDIRECT_URI).origin;

/** What the app registers its sign-in client as. */
export const APP_METADATA = {
  client_name: 'Telos',
  client_uri: APP_ORIGIN,
  redirect_uris: [REDIRECT_URI],
  token_endpoint_auth_method: 'client_secret_basic',
  grant_types: ['authorization_code'],
  response_types: ['code'],
};

/** What the app registers its device client as. */
export const DEVICE_METADATA = {
  client_name: 'Telos devices',
  client_uri: APP_ORIGIN,
  redirect_uris: [],
  token_endpoint_auth_method: 'none',
  grant_types: [DEVICE_CODE_GRANT, 'refresh_token'],
  response_types: [],
};

/**
 * Starts a pairing as the admin.
 *
 * @param app - The running app.
 * @param admin - The admin's browser.
 * @returns The pairing's id, its token and the registration endpoint.
 *
 * @remarks
 * `pairing.test.ts` has its own, which takes the pairing's input and reads the discovery document.
 */
export const startPairing = async (app: TestApp, admin: Browser) => {
  const { data } = await adminGql(admin, START_PAIRING, { input: {} });
  const setupUrl = new URL(data.startPairing.setupUrl);
  return {
    id: data.startPairing.pairing.id as string,
    token: new URLSearchParams(setupUrl.hash.slice(1)).get(SETUP_URL_TOKEN) ?? '',
    endpoint: `${app.services.issuer}/reg`,
  };
};

/**
 * Registers as an app does.
 *
 * @param endpoint - The registration endpoint.
 * @param token - The initial access token.
 * @param body - The client metadata.
 * @returns The response.
 *
 * @remarks
 * `pairing.test.ts` has its own, whose metadata may be left out.
 */
export const register = (endpoint: string, token: string, body: object) =>
  fetch(endpoint, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
