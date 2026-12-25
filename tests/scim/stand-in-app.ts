// An app with a SCIM endpoint, over real HTTP, for heautou to send users to. A test can make it misbehave the way real
// ones do.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { HttpStatus } from '../../server/core/wire.ts';
import { portOf } from '../helpers.ts';

export const SCIM_TOKEN = 'scim-token-the-app-issued';
const BASE_PATH = '/scim/v2';

/** One account in the app. */
export type StandInAccount = Record<string, unknown> & { id: string; userName: string };

/** How the app misbehaves. Each is off at first. */
export interface Misbehaviour {
  /** Drops every connection, as an app that is down does. */
  isDown: boolean;
  /** Answers every request with this status and nothing else. */
  status: number | null;
  /** Lists everyone whatever the filter, this many to a page. */
  unfilteredPageSize: number | null;
  /** Refuses to create or change an account with one of these usernames. */
  refuses: string[];
  /** Makes the account, then drops the connection instead of answering. */
  losesCreateReplies: boolean;
  /** Changes the account, then drops the connection instead of answering. */
  losesUpdateReplies: boolean;
  /** Repeats the authorization header in its error text. */
  echoesToken: boolean;
}

/** A running stand-in app. */
export interface StandInApp {
  /** What an admin gives heautou. */
  baseUrl: string;
  /** Its accounts, by id. */
  accounts: Map<string, StandInAccount>;
  /** Every request it got, as `METHOD /path`. */
  requests: string[];
  behaviour: Misbehaviour;
  /** Finds an account by its exact username. */
  find: (userName: string) => StandInAccount | undefined;
  /** The usernames it has, sorted. */
  usernames: () => string[];
  /** Adds an account of the app's own. */
  add: (account: Partial<StandInAccount> & { userName: string }) => StandInAccount;
  close: () => Promise<void>;
}

/** Reads a request's JSON body. */
async function bodyOf(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  return text === '' ? {} : JSON.parse(text);
}

/** Starts a stand-in app with no accounts on a random port. */
export async function startStandInApp(): Promise<StandInApp> {
  const accounts = new Map<string, StandInAccount>();
  const requests: string[] = [];
  const behaviour: Misbehaviour = {
    isDown: false,
    status: null,
    unfilteredPageSize: null,
    refuses: [],
    losesCreateReplies: false,
    losesUpdateReplies: false,
    echoesToken: false,
  };
  let nextId = 1;

  const isTaken = (userName: unknown, exceptId: string | null): boolean =>
    [...accounts.values()].some(
      (account) => account.id !== exceptId && account.userName.toLowerCase() === String(userName).toLowerCase(),
    );
  const add: StandInApp['add'] = (account) => {
    const made = { ...account, id: String(nextId) };
    nextId += 1;
    accounts.set(made.id, made);
    return made;
  };

  const answer = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = new URL(req.url ?? '', 'http://app');
    const body = await bodyOf(req);
    requests.push(`${req.method} ${url.pathname.slice(BASE_PATH.length)}`);
    if (behaviour.isDown) {
      req.socket.destroy();
      return;
    }
    const reply = (status: number, value?: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/scim+json' });
      res.end(value === undefined ? undefined : JSON.stringify(value));
    };
    const refuse = (status: number, detail: string): void =>
      reply(status, {
        status: String(status),
        detail: `${detail}${behaviour.echoesToken ? ` (got ${req.headers.authorization})` : ''}`,
      });

    if (behaviour.status !== null) {
      return refuse(behaviour.status, 'not now');
    }
    if (req.headers.authorization !== `Bearer ${SCIM_TOKEN}`) {
      return refuse(HttpStatus.Unauthorized, 'bad token');
    }
    const id = decodeURIComponent(url.pathname.slice(`${BASE_PATH}/Users/`.length));
    const account = accounts.get(id);
    const isCollection = url.pathname === `${BASE_PATH}/Users`;
    if (!isCollection && account === undefined) {
      return refuse(HttpStatus.NotFound, 'no such user');
    }
    const isWrite = req.method === 'POST' || req.method === 'PUT';
    if (isWrite && behaviour.refuses.includes(String(body.userName))) {
      return refuse(HttpStatus.BadRequest, 'familyName is required');
    }
    if (isWrite && isTaken(body.userName, account?.id ?? null)) {
      return refuse(HttpStatus.Conflict, 'userName is taken');
    }
    if (isCollection && req.method === 'GET') {
      const pageSize = behaviour.unfilteredPageSize;
      const wanted = /^userName eq (".*")$/.exec(url.searchParams.get('filter') ?? '')?.[1] ?? '""';
      const everyone = [...accounts.values()];
      const listed =
        pageSize === null
          ? everyone.filter((each) => each.userName.toLowerCase() === String(JSON.parse(wanted)).toLowerCase())
          : everyone;
      const start = Number(url.searchParams.get('startIndex') ?? '1') - 1;
      const page = listed.slice(start, start + (pageSize ?? listed.length));
      return reply(HttpStatus.Ok, { totalResults: listed.length, Resources: page });
    }
    if (req.method === 'POST') {
      const made = add({ ...body, userName: String(body.userName) });
      if (behaviour.losesCreateReplies) {
        req.socket.destroy();
        return;
      }
      return reply(HttpStatus.Created, made);
    }
    if (req.method === 'PUT') {
      accounts.set(id, { ...body, id, userName: String(body.userName) });
      if (behaviour.losesUpdateReplies) {
        req.socket.destroy();
        return;
      }
      return reply(HttpStatus.Ok, accounts.get(id));
    }
    if (req.method === 'DELETE') {
      accounts.delete(id);
      return reply(HttpStatus.NoContent);
    }
    return reply(HttpStatus.Ok, account);
  };

  const server: Server = createServer((req, res) => void answer(req, res));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    baseUrl: `http://127.0.0.1:${portOf(server)}${BASE_PATH}`,
    accounts,
    requests,
    behaviour,
    find: (userName) => [...accounts.values()].find((account) => account.userName === userName),
    usernames: () => [...accounts.values()].map((account) => account.userName).sort(),
    add,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
