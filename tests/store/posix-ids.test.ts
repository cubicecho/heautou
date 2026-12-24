import { POSIX_DEFAULTS } from '../../server/core/defaults.ts';
import { openDocument } from '../../server/db/document.ts';
import { POSIX_HIGH_WATER_DOCUMENT, POSIX_IDS_DOCUMENT } from '../../server/db/documents.ts';
import { createPosixIdStore, type PosixIdStore } from '../../server/store/posix-ids.ts';
import { isPosixName } from '../../server/store/posix-names.ts';
import { createTestStore, type TestStore } from '../db.ts';

const { firstUid, firstGid } = POSIX_DEFAULTS;

describe('POSIX ids', () => {
  let db: TestStore;
  let store: PosixIdStore;

  /**
   * Opens the store over the test database.
   *
   * @param [overrides] - POSIX settings to replace.
   * @returns The store.
   */
  const open = async (overrides = {}): Promise<PosixIdStore> =>
    createPosixIdStore(
      await openDocument(db, POSIX_IDS_DOCUMENT),
      await openDocument(db, POSIX_HIGH_WATER_DOCUMENT),
      overrides,
    );

  beforeEach(async () => {
    db = await createTestStore();
    store = await open();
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

    const reopened = await open();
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
    const small = await open({ firstUid: 100, lastUid: 101, firstGid: 200, lastGid: 200 });
    await small.assign(['a', 'b', 'c'], ['one', 'two']);
    expect([small.uidOf('a'), small.uidOf('b'), small.uidOf('c')]).toEqual([100, 101, null]);
    expect([small.gidOf('one'), small.gidOf('two')]).toEqual([200, null]);
    const writes = vi.spyOn(db.queue, 'run');
    await small.assign(['d'], ['three']);
    expect(writes).not.toHaveBeenCalled();
  });

  it('never lowers its counters when the ids document is put back as it was, as a restore does', async () => {
    const posixDocument = await openDocument(db, POSIX_IDS_DOCUMENT);
    const highWater = await openDocument(db, POSIX_HIGH_WATER_DOCUMENT);
    const live = createPosixIdStore(posixDocument, highWater);
    await live.assign(['u-ada'], ['media']);
    const older = posixDocument.read();
    await live.assign(['u-grace'], ['films']);
    await posixDocument.update(() => older);
    await live.assign(['u-alan'], ['music']);
    expect(live.uidOf('u-alan')).toBe(firstUid + 2);
    expect(live.gidOf('music')).toBe(firstGid + 2);
  });

  it('never gives a number below one already given, whatever its counter says', async () => {
    const posixDocument = await openDocument(db, POSIX_IDS_DOCUMENT);
    await posixDocument.update(() => ({ nextUid: firstUid, uids: { 'u-ada': firstUid + 5 } }));
    const tampered = await open();
    await tampered.assign(['u-grace'], []);
    expect(tampered.uidOf('u-grace')).toBe(firstUid + 6);
  });

  it('tells POSIX names from others', () => {
    expect(['ada', '_svc', 'a-b_c9', 'x'.repeat(32)].map(isPosixName)).toEqual([true, true, true, true]);
    expect(['Ada', '9lives', 'ada.lovelace', 'ada@home', '-ada', '', 'x'.repeat(33)].map(isPosixName)).toEqual(
      Array.from({ length: 7 }, () => false),
    );
  });
});
