import { POSIX_DEFAULTS } from '../../server/core/defaults.ts';
import { openDocument } from '../../server/db/document.ts';
import { POSIX_IDS_DOCUMENT } from '../../server/db/documents.ts';
import { createPosixIdStore, isPosixName, type PosixIdStore } from '../../server/store/posix-ids.ts';
import { createTestStore, type TestStore } from '../db.ts';

const { firstUid, firstGid } = POSIX_DEFAULTS;

describe('POSIX ids', () => {
  let db: TestStore;
  let store: PosixIdStore;

  beforeEach(async () => {
    db = await createTestStore();
    store = createPosixIdStore(await openDocument(db, POSIX_IDS_DOCUMENT));
  });

  afterEach(() => db.close());

  it('gives users uids and groups gids from their own ranges, in the order given, once each', async () => {
    await store.assign(['u-ada', 'u-grace'], ['media', 'admins']);
    await store.assign(['u-grace', 'u-alan'], ['media']);
    expect([store.uidOf('u-ada'), store.uidOf('u-grace'), store.uidOf('u-alan')]).toEqual([
      firstUid,
      firstUid + 1,
      firstUid + 2,
    ]);
    expect([store.gidOf('media'), store.gidOf('admins')]).toEqual([firstGid, firstGid + 1]);
    expect(store.uidOf('u-nobody')).toBeNull();
    expect(store.gidOf('nobody')).toBeNull();
  });

  it('never gives a number again, even after the highest one is removed, and keeps them across a reopen', async () => {
    await store.assign(['u-ada', 'u-grace'], ['media']);
    await store.removeUser('u-grace');
    await store.removeGroup('media');
    await store.assign(['u-alan'], ['media']);
    expect(store.uidOf('u-grace')).toBeNull();
    expect(store.uidOf('u-alan')).toBe(firstUid + 2);
    expect(store.gidOf('media')).toBe(firstGid + 1);

    const reopened = createPosixIdStore(await openDocument(db, POSIX_IDS_DOCUMENT));
    expect([reopened.uidOf('u-ada'), reopened.uidOf('u-alan'), reopened.gidOf('media')]).toEqual([
      firstUid,
      firstUid + 2,
      firstGid + 1,
    ]);
  });

  it('carries a gid to a group’s new name, and keeps the existing one when two groups merge', async () => {
    await store.assign([], ['media', 'films', 'music']);
    await store.renameGroup('media', 'photos');
    expect(store.gidOf('media')).toBeNull();
    expect(store.gidOf('photos')).toBe(firstGid);
    await store.renameGroup('films', 'music');
    expect(store.gidOf('films')).toBeNull();
    expect(store.gidOf('music')).toBe(firstGid + 2);
  });

  it('gives no number past the end of a range', async () => {
    const small = createPosixIdStore(await openDocument(db, POSIX_IDS_DOCUMENT), {
      firstUid: 100,
      lastUid: 101,
      firstGid: 200,
      lastGid: 200,
    });
    await small.assign(['a', 'b', 'c'], ['one', 'two']);
    expect([small.uidOf('a'), small.uidOf('b'), small.uidOf('c')]).toEqual([100, 101, null]);
    expect([small.gidOf('one'), small.gidOf('two')]).toEqual([200, null]);
  });

  it('tells POSIX names from others', () => {
    expect(['ada', '_svc', 'a-b_c9', 'x'.repeat(32)].map(isPosixName)).toEqual([true, true, true, true]);
    expect(['Ada', '9lives', 'ada.lovelace', 'ada@home', '-ada', '', 'x'.repeat(33)].map(isPosixName)).toEqual(
      Array.from({ length: 7 }, () => false),
    );
  });
});
