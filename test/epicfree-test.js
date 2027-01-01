'use strict';

/**
 * Offline unit checks for the Epic free-games backend:
 *   node test/epicfree-test.js
 * Uses fixture responses only; never signs in, never claims, never touches Epic.
 */

const assert = require('node:assert/strict');
const free = require('../lib/epicfree');

const NOW = Date.parse('2027-01-01T12:00:00.000Z');

function mockFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    const u = String(url);
    calls.push({ url: u, method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body || '' });
    for (const route of routes) {
      if (route.match(u, opts)) {
        const answer = typeof route.reply === 'function' ? route.reply(u, opts) : route.reply;
        const status = answer.status || 200;
        const text = typeof answer.text === 'string' ? answer.text : JSON.stringify(answer.json === undefined ? {} : answer.json);
        return { status, text: async () => text };
      }
    }
    throw new Error(`unexpected request in test: ${u}`);
  };
  return { fetchImpl, calls };
}

function feedOffer(id, title, namespace, slug, key, start, end) {
  return {
    id,
    namespace,
    title,
    offerType: 'BASE_GAME',
    isCodeRedemptionOnly: false,
    seller: { id: 'seller-1', name: 'Studio' },
    categories: [{ path: 'games/edition/base' }, { path: 'games' }],
    offerMappings: [{ pageType: 'productHome', pageSlug: slug }],
    keyImages: [
      { type: 'OfferImageWide', url: `https://cdn.test/${id}-wide.jpg` },
      { type: 'OfferImageTall', url: `https://cdn.test/${id}-tall.jpg` },
    ],
    promotions: {
      [key]: [{
        promotionalOffers: [{
          startDate: start,
          endDate: end,
          discountSetting: { discountType: 'PERCENTAGE', discountPercentage: 0 },
        }],
      }],
    },
  };
}

function feedBody(elements) {
  return { data: { Catalog: { searchStore: { elements } } } };
}

function storeBody(elements) {
  return { data: { Catalog: { searchStore: { elements, paging: { count: elements.length, total: elements.length } } } } };
}

async function testDiscovery() {
  const activeOffer = feedOffer(
    'a',
    'Alpha',
    'ns-a',
    '/p/alpha/home/',
    'promotionalOffers',
    '2026-12-28T00:00:00.000Z',
    '2027-01-04T00:00:00.000Z'
  );
  const upcomingOffer = feedOffer(
    'u',
    'Upcoming',
    'ns-u',
    'upcoming',
    'upcomingPromotionalOffers',
    '2027-01-08T00:00:00.000Z',
    '2027-01-15T00:00:00.000Z'
  );
  const saleOffer = {
    id: 'b',
    namespace: 'ns-b',
    title: 'Beta',
    offerType: 'BASE_GAME',
    isCodeRedemptionOnly: false,
    seller: { id: 's', name: 'Studio' },
    categories: [{ path: 'games' }],
    offerMappings: [{ pageType: 'productHome', pageSlug: 'beta' }],
    keyImages: [{ type: 'OfferImageWide', url: 'https://cdn.test/b-wide.jpg' }],
    price: {
      totalPrice: { originalPrice: 999, discountPrice: 0, discount: 999, voucherDiscount: 0, currencyCode: 'USD' },
      lineOffers: [{ appliedRules: [{ startDate: '2026-12-20T00:00:00.000Z', endDate: '2027-01-05T00:00:00.000Z', discountSetting: { discountType: 'PERCENTAGE', discountPercentage: 0 } }] }],
    },
  };
  const paidOffer = { ...saleOffer, id: 'paid', price: { ...saleOffer.price, totalPrice: { ...saleOffer.price.totalPrice, discountPrice: 499, discount: 500 } } };
  const { fetchImpl } = mockFetch([
    { match: (u) => u.startsWith('https://store-site-backend-static-ipv4.ak.epicgames.com'), reply: { json: feedBody([activeOffer, upcomingOffer]) } },
    { match: (u) => u === 'https://store.epicgames.com/graphql', reply: { json: storeBody([saleOffer, paidOffer]) } },
  ]);
  const found = await free.discover('US', 'en-US', NOW, fetchImpl);
  assert.deepEqual(found.errors, []);
  assert.deepEqual(found.active.map((g) => g.id), ['a', 'b']);
  assert.deepEqual(found.upcoming.map((g) => g.id), ['u']);
  const alpha = found.active[0];
  assert.equal(alpha.slug, 'alpha');
  assert.equal(alpha.url, 'https://store.epicgames.com/en-US/p/alpha');
  assert.equal(alpha.image, 'https://cdn.test/a-tall.jpg');
  assert.equal(alpha.wideImage, 'https://cdn.test/a-wide.jpg');
  assert.equal(alpha.startDate, '2026-12-28T00:00:00.000Z');
  const beta = found.active[1];
  assert.equal(beta.slug, 'beta');
  assert.equal(beta.endDate, '2027-01-05T00:00:00.000Z');
  assert.equal(beta.originalPrice, 999);
}

async function testClaimFlow() {
  const game = {
    id: 'offer-1',
    namespace: 'ns-1',
    title: 'Test Game',
    offerType: 'BASE_GAME',
    seller: 'Studio',
    slug: 'test-game',
    url: 'https://store.epicgames.com/en-US/p/test-game',
    image: null,
    wideImage: null,
    originalPrice: 1999,
    currency: 'USD',
    startDate: null,
    endDate: null,
  };
  let entitlementsCalls = 0;
  const { fetchImpl, calls } = mockFetch([
    {
      match: (u) => u === 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token',
      reply: {
        json: {
          access_token: 'test-access',
          refresh_token: 'rotated-refresh',
          expires_at: '2027-01-02T12:00:00.000Z',
          account_id: 'acct-1',
          displayName: 'Tester',
          country: 'US',
        },
      },
    },
    {
      match: (u) => u.includes('/bulk/offers'),
      reply: { json: { 'offer-1': { id: 'offer-1', items: [{ id: 'item-1', namespace: 'ns-1' }] } } },
    },
    {
      match: (u) => u.includes('/entitlements'),
      reply: () => {
        entitlementsCalls++;
        if (entitlementsCalls === 1) return { json: [] };
        return { json: [{ namespace: 'ns-1', catalogItemId: 'item-1', status: 'ACTIVE' }] };
      },
    },
    {
      match: (u) => u === 'https://store.epicgames.com/graphql',
      reply: (u, opts) => {
        const body = JSON.parse(opts.body);
        assert.equal(body.operationName, 'catalogOfferQuery');
        return {
          json: {
            data: {
              Catalog: {
                catalogOffer: {
                  id: 'offer-1',
                  title: 'Test Game',
                  offerType: 'BASE_GAME',
                  isCodeRedemptionOnly: false,
                  price: { totalPrice: { originalPrice: 1999, discountPrice: 0, currencyCode: 'USD' } },
                },
              },
            },
          },
        };
      },
    },
    {
      match: (u) => u.includes('/quickPurchase'),
      reply: { json: { quickPurchaseStatus: 'SUCCESS', purchaseResponse: { orderId: 'order-1' } } },
    },
  ]);
  let saved = null;
  const client = new free.EpicClient({
    refreshToken: 'old-refresh',
    onTokens: async (tokens) => { saved = tokens; },
    fetchImpl,
    now: () => NOW,
  });
  const outcome = await client.claim(game, { pollAttempts: 2, pollIntervalMs: 0, now: NOW });
  assert.deepEqual(outcome, { state: 'claimed', orderId: 'order-1' });
  assert.equal(saved.refreshToken, 'rotated-refresh');
  assert.equal(saved.accountId, 'acct-1');
  const purchase = calls.find((c) => c.url.includes('/quickPurchase'));
  assert.ok(purchase, 'quickPurchase was called');
  assert.equal(purchase.method, 'POST');
  assert.equal(purchase.url, 'https://purchase-service-prod-public.cdce.live.use1a.on.epicgames.com/purchase/api/identities/acct-1/quickPurchase');
  assert.equal(purchase.headers.Authorization, 'Bearer test-access');
  assert.deepEqual(JSON.parse(purchase.body), {
    salesChannel: 'Windows-Store-EGSLauncherV2',
    lineOffers: [{ offerId: 'offer-1', quantity: 1, namespace: 'ns-1' }],
  });

  // Already owned: no price or purchase call.
  const owned = mockFetch([
    { match: (u) => u.includes('/bulk/offers'), reply: { json: { 'offer-1': { id: 'offer-1', items: [{ id: 'item-1', namespace: 'ns-1' }] } } } },
    { match: (u) => u.includes('/entitlements'), reply: { json: [{ namespace: 'ns-1', catalogItemId: 'item-1', status: 'ACTIVE' }] } },
    { match: () => true, reply: { status: 500, json: {} } },
  ]);
  const ownedClient = new free.EpicClient({ refreshToken: 'r', fetchImpl: owned.fetchImpl, now: () => NOW });
  // Seed a valid access token through a token call handled by the first route? Use a client with a token already applied.
  ownedClient.accessToken = 'test-access';
  ownedClient.expiresAt = Date.parse('2027-01-02T12:00:00.000Z');
  ownedClient.accountId = 'acct-1';
  const ownedOutcome = await ownedClient.claim(game, { pollAttempts: 1, pollIntervalMs: 0, now: NOW });
  assert.deepEqual(ownedOutcome, { state: 'claimed', orderId: '' });
  assert.equal(owned.calls.some((c) => c.url.includes('quickPurchase')), false);
}

async function testHelpers() {
  assert.equal(free.normalizeSlug('/p/foo-bar/home/'), 'foo-bar');
  assert.ok(free.priceIsFree({ price: { totalPrice: { originalPrice: 499, discountPrice: 0, discount: 499, voucherDiscount: 0 } } }));
  assert.equal(free.priceIsFree({ price: { totalPrice: { originalPrice: 499, discountPrice: 0, voucherDiscount: 500 } } }), false);
  assert.equal(free.priceIsFree({ price: { totalPrice: { originalPrice: 0, discountPrice: 0 } } }), false);
  const ids = free.parseCatalogItemIds(
    JSON.stringify({ 'offer-1': { items: [{ id: 'item-1', namespace: 'ns-1' }, { id: 'item-2', namespace: 'other' }] } }),
    'ns-1',
    'offer-1'
  );
  assert.deepEqual(ids, ['item-1']);
  const ents = [{ namespace: 'ns-1', catalogItemId: 'item-1', status: 'ACTIVE' }, { namespace: 'ns-1', catalogItemId: 'old', status: 'REVOKED' }];
  assert.equal(free.entitlementOwns(ents, 'ns-1', 'offer-1', ['item-1']), true);
  assert.equal(free.entitlementOwns(ents, 'ns-1', 'offer-1', ['old']), false);
  const price = free.parseOfferPrice({
    Catalog: { catalogOffer: { id: 'o', title: 'T', offerType: 'BASE_GAME', isCodeRedemptionOnly: false, price: { totalPrice: { originalPrice: 1999, discountPrice: 0, currencyCode: 'USD' } } } },
  });
  assert.deepEqual(free.freeCheck(price), { ok: true });
  assert.equal(free.freeCheck({ ...price, discountPrice: 999 }).ok, false);
  assert.equal(free.isSessionExpired(new free.EpicSessionExpired('x')), true);
  assert.equal(free.isSessionExpired(new Error('x')), false);
}

(async () => {
  await testDiscovery();
  await testClaimFlow();
  await testHelpers();
  console.log('EPIC_FREE_TESTS_OK');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
