import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === './bilingual' && context.parentURL?.endsWith('/bilingualStreaming.ts')) {
      return nextResolve('./bilingual.ts', context);
    }
    return nextResolve(specifier, context);
  },
});

const {
  buildRoomBilingualDataFromSlot,
  buildRoomPlayerKey,
  computeProactiveRefreshDelayMs,
  isBilingualStreamAudio,
  mergeRefreshedBilingualData,
} = await import('../src/lib/bilingualStreaming.ts');

test('isBilingualStreamAudio detects all bilingual audio keys and excludes vietsub/dubbed', () => {
  assert.equal(isBilingualStreamAudio('bilingual'), true);
  assert.equal(isBilingualStreamAudio('bilingual-vi'), true);
  assert.equal(isBilingualStreamAudio('bilingual-en'), true);
  assert.equal(isBilingualStreamAudio('bilingual-off'), true);
  assert.equal(isBilingualStreamAudio('vietsub'), false);
  assert.equal(isBilingualStreamAudio('dubbed'), false);
  assert.equal(isBilingualStreamAudio(''), false);
});

test('buildRoomBilingualDataFromSlot extracts bounded candidates, earliest expiry, and cutKey', () => {
  const tokenPayload = Buffer.from(JSON.stringify({ exp: 1800000900 })).toString('base64url');
  const rawUrl = `https://cdn.example.com/stream/master.m3u8?token=hdr.${tokenPayload}.sig`;
  const viList = Array.from({ length: 8 }, (_, idx) => ({
    id: `vi-${idx}`,
    lang: 'vi',
    label: `VI ${idx}`,
    url: `https://sub.example.com/vi-${idx}.vtt`,
    proxiedUrl: `https://api.example.com/api/bilingual/hls-proxy?url=vi-${idx}`,
  }));
  const enList = Array.from({ length: 7 }, (_, idx) => ({
    id: `en-${idx}`,
    lang: 'en',
    label: `EN ${idx}`,
    url: `https://sub.example.com/en-${idx}.vtt`,
    proxiedUrl: `https://api.example.com/api/bilingual/hls-proxy?url=en-${idx}`,
  }));

  const data = buildRoomBilingualDataFromSlot(
    {
      slot: 'bilingual-1',
      number: 1,
      label: 'Server 1',
      available: true,
      playableUrl: rawUrl,
      rawUrl,
      referer: 'https://cinejoy.example/',
      needsProxy: true,
      quality: '1080p',
      viSub: viList[0],
      enSub: enList[0],
      extraViSubs: viList,
      extraEnSubs: enList,
      meta: {
        provider: 'cinejoy',
        viaAdapter: 'cinejoy',
        streamId: 'cj-1',
        originHost: 'cdn.example.com',
        audio: 'Original',
      },
    },
    'ja'
  );

  assert.equal(data.viCandidates.length, 6);
  assert.equal(data.enCandidates.length, 6);
  assert.equal(data.expiresAt, 1800000900 * 1000);
  assert.equal(data.originalLanguage, 'ja');
  assert.equal(data.cutKey, 'cinejoy:1080p');
  assert.equal(data.bilingualMeta?.rawUrl, rawUrl);
  assert.equal(data.bilingualMeta?.originGroup, 'cinejoy');
  assert.equal(data.bilingualMeta?.needsProxy, true);
});

test('computeProactiveRefreshDelayMs refreshes 4 minutes early and clamps near expiry', () => {
  const now = 1_700_000_000_000;
  assert.equal(computeProactiveRefreshDelayMs(0, now), null);
  assert.equal(computeProactiveRefreshDelayMs(undefined, now), null);
  assert.equal(computeProactiveRefreshDelayMs(now + 24 * 3600 * 1000, now), null);

  // 10 minutes left -> schedule after 6 minutes
  assert.equal(computeProactiveRefreshDelayMs(now + 10 * 60 * 1000, now), 6 * 60 * 1000);

  // Already within 4-minute buffer -> clamp to 15s
  assert.equal(computeProactiveRefreshDelayMs(now + 60 * 1000, now), 15_000);
  assert.equal(computeProactiveRefreshDelayMs(now - 5_000, now), 15_000);
});

test('buildRoomPlayerKey stays stable across same-cut token refreshes but changes on episode or cut change', () => {
  const base = buildRoomPlayerKey({
    isBilingualRoom: true,
    movieId: '550',
    season: 1,
    episode: 2,
    cutKey: 'cinejoy:1080p',
    fallbackUrl: 'https://api.example.com/hls-proxy?token=old',
  });
  const renewed = buildRoomPlayerKey({
    isBilingualRoom: true,
    movieId: '550',
    season: 1,
    episode: 2,
    cutKey: 'cinejoy:1080p',
    fallbackUrl: 'https://api.example.com/hls-proxy?token=new',
  });
  assert.equal(base, renewed);

  const nextEp = buildRoomPlayerKey({
    isBilingualRoom: true,
    movieId: '550',
    season: 1,
    episode: 3,
    cutKey: 'cinejoy:1080p',
    fallbackUrl: 'https://api.example.com/hls-proxy?token=ep3',
  });
  assert.notEqual(base, nextEp);

  const otherCut = buildRoomPlayerKey({
    isBilingualRoom: true,
    movieId: '550',
    season: 1,
    episode: 2,
    cutKey: 'castletv:720p',
    fallbackUrl: 'https://api.example.com/hls-proxy?token=new',
  });
  assert.notEqual(base, otherCut);

  const standard = buildRoomPlayerKey({
    isBilingualRoom: false,
    movieId: '550',
    fallbackUrl: 'https://server1.example/a.m3u8',
  });
  assert.equal(standard, 'https://server1.example/a.m3u8');
});

test('mergeRefreshedBilingualData preserves subtitle candidate references on same-cut refresh', () => {
  const prevVi = [{ id: 'vi-1', lang: 'vi', label: 'VI', url: 'https://sub.example/vi.vtt' }];
  const prevEn = [{ id: 'en-1', lang: 'en', label: 'EN', url: 'https://sub.example/en.vtt' }];
  const prev = {
    viCandidates: prevVi,
    enCandidates: prevEn,
    bilingualMeta: {
      rawUrl: 'https://cdn.example/old.m3u8',
      needsProxy: true,
      originGroup: 'cinejoy',
    },
    expiresAt: 1000,
    cutKey: 'cinejoy:1080p',
  };

  const incoming = {
    viCandidates: [{ id: 'vi-1', lang: 'vi', label: 'VI', url: 'https://sub.example/vi.vtt?t=2' }],
    enCandidates: [{ id: 'en-1', lang: 'en', label: 'EN', url: 'https://sub.example/en.vtt?t=2' }],
    bilingualMeta: {
      rawUrl: 'https://cdn.example/new.m3u8',
      needsProxy: true,
      originGroup: 'cinejoy',
    },
    expiresAt: 9999,
    sessionId: 'sess-2',
    cutKey: 'cinejoy:1080p',
  };

  const mergedSameCut = mergeRefreshedBilingualData(prev, incoming, true);
  assert.equal(mergedSameCut?.viCandidates, prevVi);
  assert.equal(mergedSameCut?.enCandidates, prevEn);
  assert.equal(mergedSameCut?.expiresAt, 9999);
  assert.equal(mergedSameCut?.bilingualMeta?.rawUrl, 'https://cdn.example/new.m3u8');

  const mergedNewCut = mergeRefreshedBilingualData(prev, incoming, false);
  assert.equal(mergedNewCut?.viCandidates, incoming.viCandidates);
  assert.equal(mergedNewCut?.enCandidates, incoming.enCandidates);
});
