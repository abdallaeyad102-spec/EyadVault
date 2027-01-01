'use strict';

/**
 * Epic Games Store free-games discovery, ownership checks and claims.
 *
 * Uses the account's Epic OAuth session (refresh token stored encrypted by the
 * app) and the same public endpoints the Epic Games Launcher uses:
 *  - freeGamesPromotions feed + store GraphQL for discovery,
 *  - account entitlements + catalog bulk offers for ownership,
 *  - store GraphQL catalogOfferQuery to re-check the price before claiming,
 *  - Purchase Service quickPurchase to claim a free offer,
 *  - entitlements polling to confirm the game arrived in the library.
 * Tokens never leave this module in errors, logs or return values.
 */

const { execFile } = require('node:child_process');
const http = require('node:http');
const https = require('node:https');

const API_UA = 'EpicGamesLauncherV2/0.137.0+gee72a20 (windows)';
const STORE_UA = 'EpicGamesLauncher/2 (+https://store.epicgames.com)';
const TOKEN_URL = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/token';
const EXCHANGE_URL = 'https://account-public-service-prod03.ol.epicgames.com/account/api/oauth/exchange';
const CLIENT_ID = '34a02cf8f4414e29b15921876da36f9a';
const CLIENT_SECRET = 'daafbccc737745039dffe53d94fc76cf';
const ENTITLEMENTS_URL = 'https://entitlement-public-service-prod08.ol.epicgames.com/entitlement/api/account';
const CATALOG_URL = 'https://catalog-public-service-prod06.ol.epicgames.com/catalog/api/shared/namespace';
const QUICK_PURCHASE_URL = 'https://purchase-service-prod-public.cdce.live.use1a.on.epicgames.com/purchase/api/identities';
const FREE_FEED_URL = 'https://store-site-backend-static-ipv4.ak.epicgames.com/freeGamesPromotions';
const STORE_GQL_URL = 'https://store.epicgames.com/graphql';
const DEFAULT_LOCALE = 'en-US';
const REFRESH_MARGIN_MS = 10 * 60 * 1000;
const MAX_EFFECTIVE_AHEAD_MS = 5 * 365 * 24 * 60 * 60 * 1000;
const PLACEHOLDER_SELLER_ID = 'o-ufmrk5furrrxgsp5tdngefzt5rxdcn';
const PLACEHOLDER_SELLER_NAME = 'epic dev test account';
const SALES_PAGE_SIZE = 40;
const MAX_SALES_PAGES = 5;
const ENTITLEMENT_PAGE = 1000;
const MAX_ENTITLEMENT_PAGES = 20;

const SEARCH_STORE_QUERY = `query searchStoreQuery($start: Int!, $country: String!, $locale: String!, $allowCountries: String!) {
  Catalog {
    searchStore(onSale: true, priceRange: "[0, 0]", sortBy: "currentPrice", sortDir: "ASC", count: 40, start: $start, country: $country, locale: $locale, allowCountries: $allowCountries) {
      elements {
        id namespace title description offerType isCodeRedemptionOnly
        seller { id name }
        keyImages { type url }
        categories { path }
        catalogNs { mappings { pageSlug pageType } }
        offerMappings { pageSlug pageType }
        price(country: $country) {
          totalPrice { originalPrice discountPrice discount voucherDiscount currencyCode }
          lineOffers { appliedRules { startDate endDate discountSetting { discountType discountPercentage } } }
        }
      }
      paging { count total }
    }
  }
}`;

const CATALOG_OFFER_QUERY = `query catalogOfferQuery($namespace: String!, $id: String!, $country: String!) {
  Catalog {
    catalogOffer(namespace: $namespace, id: $id) {
      id title offerType isCodeRedemptionOnly
      price(country: $country) { totalPrice { originalPrice discountPrice currencyCode } }
    }
  }
}`;

class EpicSessionExpired extends Error {
  constructor(message) {
    super(message || 'Epic sign-in expired: connect again from Settings.');
    this.name = 'EpicSessionExpired';
    this.code = 'EPIC_SESSION_EXPIRED';
  }
}

function isSessionExpired(err) {
  return Boolean(err && err.code === 'EPIC_SESSION_EXPIRED');
}

function firstString(value) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.find((v) => typeof v === 'string' && v.trim()) || '';
  return '';
}

function normalizeSlug(value) {
  let s = firstString(value).trim();
  if (!s || s === '[]' || s === 'null' || s === 'undefined') return '';
  s = s.replace(/\/home\/?$/, '').replace(/^\/+|\/+$/g, '').replace(/^p\//i, '');
  return s.split('/')[0] || '';
}

function mappingSlug(mappings, pageType) {
  if (!Array.isArray(mappings)) return '';
  for (const m of mappings) {
    if (String((m && m.pageType) || '').toLowerCase() !== pageType.toLowerCase()) continue;
    const slug = normalizeSlug(m && m.pageSlug);
    if (slug) return slug;
  }
  return '';
}

function offerSlug(el) {
  const offer = el && el.offerMappings;
  const catalog = el && el.catalogNs && el.catalogNs.mappings;
  const candidates = [
    mappingSlug(offer, 'producthome'),
    mappingSlug(catalog, 'producthome'),
    mappingSlug(offer, 'offer'),
    mappingSlug(catalog, 'offer'),
    normalizeSlug(el && el.productSlug),
    normalizeSlug(el && el.urlSlug),
  ];
  return candidates.find(Boolean) || '';
}

function isMobileSlug(slug) {
  const s = String(slug || '').toLowerCase();
  return s.includes('-android-') || s.includes('-ios-');
}

function isVaulted(el) {
  return Array.isArray(el && el.categories) && el.categories.some((c) => firstString(c && c.path).trim().toLowerCase() === 'freegames/vaulted');
}

function placeholderSeller(el) {
  const seller = el && el.seller;
  if (!seller) return false;
  const id = String(seller.id || '');
  const name = String(seller.name || '').toLowerCase();
  return id.toLowerCase() === PLACEHOLDER_SELLER_ID || name.includes(PLACEHOLDER_SELLER_NAME);
}

function parseDate(value) {
  const raw = firstString(value).trim();
  if (!raw) return null;
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : t;
}

function effectiveTooFar(el, now) {
  const t = parseDate(el && el.effectiveDate);
  return t != null && t > now + MAX_EFFECTIVE_AHEAD_MS;
}

function commonCandidate(el, now) {
  if (!el || !firstString(el.title).trim()) return false;
  const kind = firstString(el.offerType).toUpperCase();
  if (!kind || ['OTHERS', 'DLC', 'ADD_ON'].includes(kind)) return false;
  if (el.isCodeRedemptionOnly === true) return false;
  const slug = offerSlug(el);
  if (!slug || isMobileSlug(slug)) return false;
  if (isVaulted(el) || placeholderSeller(el) || effectiveTooFar(el, now)) return false;
  return true;
}

function isFreeRule(setting) {
  if (!setting) return true;
  const kind = String(setting.discountType || '');
  if (kind && kind.toUpperCase() !== 'PERCENTAGE') return false;
  if (setting.discountPercentage == null) return true;
  const n = Number(setting.discountPercentage);
  return Number.isFinite(n) && n === 0;
}

function priceIsFree(el) {
  const total = el && el.price && el.price.totalPrice;
  if (!total || typeof total !== 'object') return false;
  const discountPrice = Number(total.discountPrice);
  if (!Number.isFinite(discountPrice) || discountPrice !== 0) return false;
  const original = Number(total.originalPrice) || 0;
  if (original <= 0) return false;
  if (total.discount !== undefined && total.discount !== null && Number(total.discount) !== original) return false;
  if (total.voucherDiscount !== undefined && total.voucherDiscount !== null && Number(total.voucherDiscount) > 0) return false;
  return true;
}

function promoGroupWindow(el, key, now, upcoming) {
  const groups = el && el.promotions && el.promotions[key];
  if (!Array.isArray(groups)) return null;
  let best = null;
  for (const group of groups) {
    const offers = group && group.promotionalOffers;
    if (!Array.isArray(offers)) continue;
    for (const offer of offers) {
      if (!isFreeRule(offer && offer.discountSetting)) continue;
      const startRaw = firstString(offer && offer.startDate).trim();
      const endRaw = firstString(offer && offer.endDate).trim();
      const start = parseDate(startRaw);
      const end = parseDate(endRaw);
      let keyDate;
      if (upcoming) {
        if (start == null || start <= now) continue;
        if (best && best.keyDate <= start) continue;
        keyDate = start;
      } else {
        if (start != null && start > now) continue;
        if (end == null || end <= now) continue;
        if (best && best.keyDate >= end) continue;
        keyDate = end;
      }
      best = { keyDate, start: startRaw || null, end: endRaw || null };
    }
  }
  return best ? { start: best.start, end: best.end } : null;
}

function appliedRules(el) {
  const out = [];
  const lines = el && el.price && el.price.lineOffers;
  if (!Array.isArray(lines)) return out;
  for (const line of lines) {
    if (line && Array.isArray(line.appliedRules)) out.push(...line.appliedRules);
  }
  return out;
}

function salesWindow(el, now) {
  const rules = appliedRules(el);
  if (!rules.length) return { window: true, end: null };
  let latest = null;
  for (const rule of rules) {
    if (!isFreeRule(rule && rule.discountSetting)) continue;
    const end = parseDate(rule && rule.endDate);
    if (end == null || end <= now) continue;
    const raw = firstString(rule && rule.endDate).trim() || null;
    if (!latest || end > latest.time) latest = { time: end, end: raw };
  }
  return latest ? { window: true, end: latest.end } : { window: false, end: null };
}

function pickImage(el, types) {
  const images = el && el.keyImages;
  if (!Array.isArray(images)) return null;
  for (const wanted of types) {
    for (const image of images) {
      if (String((image && image.type) || '').toLowerCase() !== wanted.toLowerCase()) continue;
      const url = String((image && image.url) || '').trim();
      if (url) return url;
    }
  }
  return null;
}

function gameFrom(el, slug, start, end, locale) {
  const total = el && el.price && el.price.totalPrice;
  const originalPrice = Number(total && total.originalPrice) || 0;
  const currency = total ? firstString(total.currencyCode) : '';
  const loc = locale || DEFAULT_LOCALE;
  return {
    id: firstString(el && el.id).trim(),
    namespace: firstString(el && el.namespace).trim(),
    title: firstString(el && el.title).trim(),
    offerType: firstString(el && el.offerType).trim().toUpperCase(),
    seller: firstString(el && el.seller && el.seller.name).trim(),
    slug,
    url: `https://store.epicgames.com/${loc}/p/${slug}`,
    image: pickImage(el, ['OfferImageTall', 'DieselStoreFrontTall', 'Thumbnail', 'OfferImageWide', 'DieselStoreFrontWide']),
    wideImage: pickImage(el, ['OfferImageWide', 'DieselStoreFrontWide', 'OfferImageTall', 'DieselStoreFrontTall', 'Thumbnail']),
    originalPrice,
    currency,
    startDate: start || null,
    endDate: end || null,
  };
}

function parseFeed(payload, now, locale) {
  const elements = payload && payload.data && payload.data.Catalog && payload.data.Catalog.searchStore && payload.data.Catalog.searchStore.elements;
  if (!Array.isArray(elements)) throw new Error('Unexpected free games feed response: missing elements array');
  const active = [];
  const upcoming = [];
  for (const el of elements) {
    if (!commonCandidate(el, now)) continue;
    const total = el.price && el.price.totalPrice;
    if (total) {
      const original = Number(total.originalPrice) || 0;
      if (original > 0 && !priceIsFree(el)) continue;
    }
    const slug = offerSlug(el);
    if (!slug) continue;
    const activeWin = promoGroupWindow(el, 'promotionalOffers', now, false);
    if (activeWin) {
      active.push(gameFrom(el, slug, activeWin.start, activeWin.end, locale));
      continue;
    }
    const upWin = promoGroupWindow(el, 'upcomingPromotionalOffers', now, true);
    if (upWin) upcoming.push(gameFrom(el, slug, upWin.start, upWin.end, locale));
  }
  return { active, upcoming };
}

function parseSales(elements, now, locale) {
  const active = [];
  for (const el of elements) {
    if (!commonCandidate(el, now) || !priceIsFree(el)) continue;
    const win = salesWindow(el, now);
    if (!win.window) continue;
    const slug = offerSlug(el);
    if (!slug) continue;
    active.push(gameFrom(el, slug, null, win.end, locale));
  }
  return active;
}

function mergeMissing(dst, src) {
  for (const key of ['title', 'offerType', 'seller', 'slug', 'url', 'currency']) {
    if (!dst[key] && src[key]) dst[key] = src[key];
  }
  for (const key of ['image', 'wideImage', 'startDate', 'endDate']) {
    if (!dst[key] && src[key]) dst[key] = src[key];
  }
  if (!dst.originalPrice && src.originalPrice) dst.originalPrice = src.originalPrice;
}

function mergeGames(feedActive, feedUpcoming, sales) {
  const active = [];
  const seen = new Map();
  for (const game of [...feedActive, ...sales]) {
    const key = String(game.id || '').toLowerCase();
    if (seen.has(key)) mergeMissing(active[seen.get(key)], game);
    else {
      seen.set(key, active.length);
      active.push(game);
    }
  }
  const upcoming = [];
  const seenUp = new Map();
  for (const game of feedUpcoming) {
    const key = String(game.id || '').toLowerCase();
    if (seen.has(key)) continue;
    if (seenUp.has(key)) mergeMissing(upcoming[seenUp.get(key)], game);
    else {
      seenUp.set(key, upcoming.length);
      upcoming.push(game);
    }
  }
  return { active, upcoming };
}

async function rawFetch(url, opts = {}, fetchImpl) {
  if (fetchImpl) {
    try {
      const res = await fetchImpl(url, {
        method: opts.method || 'GET',
        headers: opts.headers || {},
        body: opts.body,
      });
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: res.status, text, json };
    } catch (err) {
      const host = (() => { try { return new URL(url).host; } catch { return 'network'; } })();
      throw new Error(`${host}: ${(err && err.message) || err}`);
    }
  }
  // Node's https client avoids Cloudflare's fetch-fingerprint challenge on store.epicgames.com.
  let target;
  try {
    target = new URL(url);
  } catch {
    throw new Error('Invalid Epic Games URL');
  }
  const headers = { ...(opts.headers || {}) };
  const body = opts.body == null ? null : String(opts.body);
  if (body != null && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
    headers['Content-Length'] = Buffer.byteLength(body);
  }
  return new Promise((resolve, reject) => {
    const client = target.protocol === 'http:' ? http : https;
    const req = client.request(target, { method: opts.method || 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', (err) => reject(new Error(`${target.host}: ${err.message || err}`)));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode || 0, text, json });
      });
    });
    req.setTimeout(opts.timeout || 25000, () => req.destroy(new Error('request timed out')));
    req.on('error', (err) => reject(new Error(`${target.host}: ${(err && err.message) || err}`)));
    if (body != null) req.write(body);
    req.end();
  });
}

function apiErrorDetail(status, json, text) {
  let detail = '';
  if (json && typeof json === 'object') {
    const code = String(json.errorCode || json.error || '').trim();
    const message = String(json.errorMessage || json.message || json.error_description || '').trim();
    if (code && message) detail = `${code}: ${message}`;
    else detail = code || message;
  }
  if (!detail && text) detail = String(text).slice(0, 120);
  detail = detail.replace(/\s+/g, ' ').trim().slice(0, 240);
  return detail ? `HTTP ${status}: ${detail}` : `HTTP ${status}`;
}

async function graphql(operationName, query, variables, fetchImpl) {
  const res = await rawFetch(
    STORE_GQL_URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': STORE_UA },
      body: JSON.stringify({ operationName, query, variables }),
    },
    fetchImpl
  );
  if (res.status !== 200) throw new Error(`Store GraphQL ${operationName}: HTTP ${res.status}`);
  const doc = res.json;
  if (!doc) throw new Error(`Store GraphQL ${operationName}: invalid JSON`);
  if (Array.isArray(doc.errors) && doc.errors.length) {
    const detail = doc.errors.map((e) => e && e.message).filter(Boolean).join('; ') || 'unknown GraphQL error';
    throw new Error(`Store GraphQL error: ${detail}`);
  }
  if (!doc.data) throw new Error(`Store GraphQL response missing data (${operationName})`);
  return doc.data;
}

async function fetchFeed(country, locale, now, fetchImpl) {
  const url = new URL(FREE_FEED_URL);
  url.searchParams.set('locale', locale);
  url.searchParams.set('country', country);
  url.searchParams.set('allowCountries', country);
  const res = await rawFetch(url.toString(), { headers: { Accept: 'application/json', 'User-Agent': STORE_UA } }, fetchImpl);
  if (res.status !== 200) throw new Error(`Free games feed: HTTP ${res.status}`);
  if (!res.json) throw new Error('Free games feed: invalid JSON');
  return parseFeed(res.json, now, locale);
}

async function fetchSales(country, locale, now, fetchImpl) {
  const elements = [];
  for (let page = 0; page < MAX_SALES_PAGES; page++) {
    const data = await graphql(
      'searchStoreQuery',
      SEARCH_STORE_QUERY,
      { start: page * SALES_PAGE_SIZE, country, locale, allowCountries: country },
      fetchImpl
    );
    const search = data && data.Catalog && data.Catalog.searchStore;
    if (!search) throw new Error('Unexpected store response: missing Catalog.searchStore');
    if (!Array.isArray(search.elements)) throw new Error('Unexpected store response: missing Catalog.searchStore.elements array');
    elements.push(...search.elements);
    const total = Number(search.paging && search.paging.total) || 0;
    if (search.elements.length < SALES_PAGE_SIZE || (total > 0 && elements.length >= total)) break;
  }
  return parseSales(elements, now, locale);
}

async function discover(country, locale, nowMs, fetchImpl) {
  const countryCode = String(country || 'US').trim().toUpperCase() || 'US';
  const loc = locale || DEFAULT_LOCALE;
  const now = Number(nowMs) || Date.now();
  const feed = fetchFeed(countryCode, loc, now, fetchImpl).then((value) => ({ ok: true, value }), (err) => ({ ok: false, err }));
  const sales = fetchSales(countryCode, loc, now, fetchImpl).then((value) => ({ ok: true, value }), (err) => ({ ok: false, err }));
  const [feedRes, salesRes] = await Promise.all([feed, sales]);
  const errors = [];
  let feedActive = [];
  let feedUpcoming = [];
  if (feedRes.ok) {
    feedActive = feedRes.value.active;
    feedUpcoming = feedRes.value.upcoming;
  } else {
    errors.push(`Free games feed failed: ${feedRes.err.message || feedRes.err}`);
  }
  let salesGames = [];
  if (salesRes.ok) salesGames = salesRes.value;
  else errors.push(`Store sales query failed: ${salesRes.err.message || salesRes.err}`);
  if (errors.length === 2) throw new Error(`Free games discovery failed: ${errors.join('; ')}`);
  const merged = mergeGames(feedActive, feedUpcoming, salesGames);
  return { active: merged.active, upcoming: merged.upcoming, errors };
}

function parseOfferPrice(data) {
  const offer = data && data.Catalog && data.Catalog.catalogOffer;
  if (!offer || typeof offer !== 'object') throw new Error('Offer price query returned no offer');
  const total = offer.price && offer.price.totalPrice;
  if (!total || typeof total !== 'object') throw new Error('Offer price query returned no price');
  return {
    id: firstString(offer.id),
    title: firstString(offer.title),
    offerType: firstString(offer.offerType),
    codeOnly: offer.isCodeRedemptionOnly === true,
    originalPrice: Number(total.originalPrice) || 0,
    discountPrice: Number(total.discountPrice) || 0,
    currency: firstString(total.currencyCode),
  };
}

async function fetchPrice(namespace, offerId, country, fetchImpl) {
  const data = await graphql('catalogOfferQuery', CATALOG_OFFER_QUERY, { namespace, id: offerId, country }, fetchImpl);
  return parseOfferPrice(data);
}

function freeCheck(price) {
  if (price.codeOnly) return { ok: false, detail: 'This offer is code-redemption only' };
  const kind = String(price.offerType || '').trim().toUpperCase();
  if (!kind || ['OTHERS', 'DLC', 'ADD_ON'].includes(kind)) return { ok: false, detail: 'This offer is not a base game' };
  if (price.originalPrice <= 0) return { ok: false, detail: 'This offer has no paid original price' };
  if (price.discountPrice !== 0) {
    const fmt = (cents) => `${(cents / 100).toFixed(2)}${price.currency ? ` ${price.currency}` : ''}`;
    return { ok: false, detail: `Not free right now (${fmt(price.discountPrice)} instead of ${fmt(price.originalPrice)})` };
  }
  return { ok: true };
}

function parseEntitlements(text) {
  const doc = JSON.parse(text);
  if (!Array.isArray(doc)) throw new Error('Epic entitlements: unexpected response');
  return doc;
}

function ownedKeySet(entitlements) {
  const set = new Set();
  for (const entry of entitlements || []) {
    const status = String((entry && entry.status) || 'ACTIVE').trim().toUpperCase();
    if (status && status !== 'ACTIVE') continue;
    const ns = String((entry && entry.namespace) || '').trim().toLowerCase();
    const item = String((entry && entry.catalogItemId) || '').trim().toLowerCase();
    if (ns && item) set.add(`${ns}:${item}`);
  }
  return set;
}

function entitlementOwns(entitlements, namespace, offerId, itemIds) {
  const owned = ownedKeySet(entitlements);
  const ns = String(namespace || '').trim().toLowerCase();
  if (!ns) return false;
  const ids = new Set([offerId, ...(itemIds || [])].map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));
  for (const id of ids) if (owned.has(`${ns}:${id}`)) return true;
  return false;
}

function parseCatalogItemIds(text, namespace, offerId) {
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('Epic catalog: unexpected response');
  const wanted = String(offerId || '').trim().toLowerCase();
  let offer = null;
  for (const [key, value] of Object.entries(doc)) {
    if (key.toLowerCase() === wanted || (value && String(value.id || '').toLowerCase() === wanted)) {
      offer = value;
      break;
    }
  }
  if (!offer) throw new Error("Offer was not found in Epic's catalog");
  const ids = [];
  const ns = String(namespace || '').trim().toLowerCase();
  if (Array.isArray(offer.items)) {
    for (const item of offer.items) {
      const id = String((item && item.id) || '').trim();
      if (!id) continue;
      const itemNs = item.namespace;
      if (itemNs && String(itemNs).trim().toLowerCase() !== ns) continue;
      if (!ids.some((x) => x.toLowerCase() === id.toLowerCase())) ids.push(id);
    }
  }
  return ids;
}

class EpicClient {
  constructor({ refreshToken, onTokens, fetchImpl, now } = {}) {
    this.refreshToken = String(refreshToken || '');
    this.accessToken = '';
    this.expiresAt = 0;
    this.accountId = '';
    this.displayName = '';
    this.country = '';
    this.onTokens = typeof onTokens === 'function' ? onTokens : null;
    this.fetchImpl = fetchImpl || null;
    this.now = typeof now === 'function' ? now : () => Date.now();
  }

  async tokenRequest(params) {
    const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
    return rawFetch(
      TOKEN_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
          'User-Agent': API_UA,
          Authorization: `Basic ${basic}`,
        },
        body: new URLSearchParams(params).toString(),
      },
      this.fetchImpl
    );
  }

  async applyTokenResponse(res) {
    if ([400, 401, 403].includes(res.status)) {
      const doc = res.json || {};
      const detail = [doc.errorCode, doc.errorMessage].filter(Boolean).join(': ');
      throw new EpicSessionExpired(`Epic sign-in expired: connect again${detail ? ` (${detail})` : ''}`);
    }
    if (res.status !== 200) throw new Error(`Epic token refresh: HTTP ${res.status}`);
    const doc = res.json;
    if (!doc || typeof doc !== 'object' || !String(doc.access_token || '').trim()) {
      throw new Error('Epic token refresh response was incomplete');
    }
    const accessToken = String(doc.access_token);
    let expiresAt = parseDate(doc.expires_at);
    if (expiresAt == null) {
      const expiresIn = Number(doc.expires_in);
      expiresAt = this.now() + (Number.isFinite(expiresIn) ? expiresIn * 1000 : 3600 * 1000);
    }
    const rotated = String(doc.refresh_token || '').trim();
    if (rotated) this.refreshToken = rotated;
    this.accessToken = accessToken;
    this.expiresAt = expiresAt;
    if (doc.account_id) this.accountId = String(doc.account_id);
    if (doc.displayName) this.displayName = String(doc.displayName);
    if (doc.country) this.country = String(doc.country);
    if (this.onTokens) {
      await this.onTokens({
        refreshToken: this.refreshToken,
        accountId: this.accountId,
        displayName: this.displayName,
        country: this.country,
        expiresAt: this.expiresAt,
      });
    }
    return this;
  }

  async refresh(force) {
    if (!force && this.accessToken && this.expiresAt > this.now() + REFRESH_MARGIN_MS) return this;
    if (!this.refreshToken) throw new EpicSessionExpired('Not connected to Epic Games.');
    const res = await this.tokenRequest({ grant_type: 'refresh_token', refresh_token: this.refreshToken, token_type: 'eg1' });
    return this.applyTokenResponse(res);
  }

  async request(url, opts = {}, retry = true) {
    await this.refresh(false);
    const headers = { Accept: 'application/json', 'User-Agent': API_UA, ...(opts.headers || {}), Authorization: `Bearer ${this.accessToken}` };
    const res = await rawFetch(url, { method: opts.method || 'GET', headers, body: opts.body, timeout: opts.timeout }, this.fetchImpl);
    if (res.status === 401 && retry) {
      await this.refresh(true);
      return this.request(url, opts, false);
    }
    return res;
  }

  async entitlements() {
    await this.refresh(false);
    const all = [];
    for (let page = 0; page < MAX_ENTITLEMENT_PAGES; page++) {
      const res = await this.request(`${ENTITLEMENTS_URL}/${encodeURIComponent(this.accountId)}/entitlements?start=${all.length}&count=${ENTITLEMENT_PAGE}`);
      if (res.status !== 200) throw new Error(`Epic entitlements: ${apiErrorDetail(res.status, res.json, res.text)}`);
      let list;
      try { list = parseEntitlements(res.text); } catch (err) { throw new Error(`Epic entitlements: ${err.message}`); }
      all.push(...list);
      if (list.length < ENTITLEMENT_PAGE) break;
    }
    return all;
  }

  async catalogItemIds(namespace, offerId, country) {
    const url = new URL(`${CATALOG_URL}/${encodeURIComponent(namespace)}/bulk/offers`);
    url.searchParams.set('id', offerId);
    url.searchParams.set('country', country || this.country || 'US');
    url.searchParams.set('locale', DEFAULT_LOCALE);
    const res = await this.request(url.toString());
    if (res.status !== 200) throw new Error(`Epic catalog: ${apiErrorDetail(res.status, res.json, res.text)}`);
    try {
      return parseCatalogItemIds(res.text, namespace, offerId);
    } catch (err) {
      throw new Error(err.message || 'Epic catalog: invalid response');
    }
  }

  async check(options = {}) {
    const country = String(options.country || this.country || 'US').toUpperCase();
    const found = await discover(country, DEFAULT_LOCALE, options.now || this.now(), this.fetchImpl);
    const entitlements = await this.entitlements();
    const fetchImpl = this.fetchImpl;
    const now = options.now || this.now();
    const active = [];
    for (const game of found.active) {
      let itemIds = [];
      try {
        itemIds = await this.catalogItemIds(game.namespace, game.id, country);
      } catch (err) {
        if (isSessionExpired(err)) throw err;
        active.push({ game, availability: { state: 'unavailable', detail: err.message || String(err) }, catalogItemIds: [] });
        continue;
      }
      if (entitlementOwns(entitlements, game.namespace, game.id, itemIds)) {
        active.push({ game, availability: { state: 'owned' }, catalogItemIds: itemIds });
        continue;
      }
      try {
        const price = await fetchPrice(game.namespace, game.id, country, fetchImpl);
        const check = freeCheck(price);
        active.push({
          game,
          availability: check.ok ? { state: 'claimable' } : { state: 'not_free', detail: check.detail },
          catalogItemIds: itemIds,
        });
      } catch (err) {
        active.push({ game, availability: { state: 'unavailable', detail: err.message || String(err) }, catalogItemIds: itemIds });
      }
    }
    return { active, upcoming: found.upcoming, errors: found.errors, checkedAt: now };
  }

  async claim(game, options = {}) {
    const country = String(options.country || this.country || 'US').toUpperCase();
    const now = options.now || this.now();
    const fetchImpl = this.fetchImpl;
    let itemIds;
    try {
      itemIds = await this.catalogItemIds(game.namespace, game.id, country);
    } catch (err) {
      if (isSessionExpired(err)) throw err;
      return { state: 'failed', detail: err.message || String(err) };
    }
    let existing;
    try {
      existing = await this.entitlements();
    } catch (err) {
      if (isSessionExpired(err)) throw err;
      return { state: 'failed', detail: err.message || String(err) };
    }
    if (entitlementOwns(existing, game.namespace, game.id, itemIds)) return { state: 'claimed', orderId: '' };
    let price;
    try {
      price = await fetchPrice(game.namespace, game.id, country, fetchImpl);
    } catch (err) {
      return { state: 'failed', detail: err.message || String(err) };
    }
    const check = freeCheck(price);
    if (!check.ok) return { state: 'not_free', detail: check.detail };
    const accountId = this.accountId;
    const payload = {
      salesChannel: 'Windows-Store-EGSLauncherV2',
      lineOffers: [{ offerId: game.id, quantity: 1, namespace: game.namespace }],
    };
    let res;
    try {
      res = await this.request(`${QUICK_PURCHASE_URL}/${encodeURIComponent(accountId)}/quickPurchase`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (err) {
      if (isSessionExpired(err)) throw err;
      return { state: 'failed', detail: err.message || String(err) };
    }
    const json = res.json;
    if (!json || typeof json !== 'object') {
      return res.status >= 400 && res.status < 500
        ? { state: 'rejected', orderId: '', detail: apiErrorDetail(res.status, null, res.text) }
        : { state: 'failed', detail: `Epic purchase service: HTTP ${res.status}` };
    }
    const orderId = String((json.purchaseResponse && json.purchaseResponse.orderId) || '');
    if (res.status !== 200) {
      const detail = apiErrorDetail(res.status, json, res.text);
      return res.status >= 400 && res.status < 500 ? { state: 'rejected', orderId, detail } : { state: 'failed', detail };
    }
    const status = String(json.quickPurchaseStatus || '').trim().toUpperCase();
    const reason = String(json.reasonCode || '').trim();
    if (status === 'REACHED_PURCHASE_LIMIT') return { state: 'claimed', orderId };
    if (status === 'CHECKOUT') return { state: 'rejected', orderId, detail: 'Epic requires checkout for this offer' };
    if (status === 'REJECTED') return { state: 'rejected', orderId, detail: reason ? `Epic rejected the claim: ${reason}` : 'Epic rejected the claim' };
    if (status === 'CAPTCHA_VERIFY_FAILED') return { state: 'rejected', orderId, detail: 'Epic asked for captcha verification' };
    if (status !== 'SUCCESS') {
      const safe = status || '(empty)';
      return { state: 'rejected', orderId, detail: `Unexpected quick purchase status: ${safe}${reason ? ` (${reason})` : ''}` };
    }
    const attempts = options.pollAttempts == null ? 8 : Math.max(0, Number(options.pollAttempts) || 0);
    const interval = options.pollIntervalMs == null ? 2500 : Math.max(0, Number(options.pollIntervalMs) || 0);
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const entitlements = await this.entitlements();
        if (entitlementOwns(entitlements, game.namespace, game.id, itemIds)) return { state: 'claimed', orderId };
      } catch (err) {
        if (isSessionExpired(err)) throw err;
      }
      if (attempt + 1 < attempts && interval > 0) await new Promise((r) => setTimeout(r, interval));
    }
    return {
      state: 'unconfirmed',
      orderId,
      detail: `Purchase accepted, but ${game.title} did not appear in the library after ${attempts} checks`,
    };
  }

  async autoClaim(options = {}) {
    const report = await this.check(options);
    const claims = [];
    for (const entry of report.active) {
      if (!entry.availability || entry.availability.state !== 'claimable') continue;
      const outcome = await this.claim(entry.game, options);
      claims.push({ game: entry.game, outcome });
    }
    return { report, claims };
  }
}

function parseLauncherTokenPayload(text) {
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== 'object' || !String(doc.access_token || '').trim()) {
    throw new Error('The Epic Games Launcher token could not be read.');
  }
  return {
    accessToken: String(doc.access_token),
    accountId: String(doc.account_id || ''),
  };
}

function readLauncherAccessToken() {
  if (process.platform !== 'win32') return Promise.reject(new Error('Connecting from the Epic Games Launcher is only available on Windows.'));
  const script = [
    "Add-Type -AssemblyName System.Security;",
    "$f = Join-Path $env:LOCALAPPDATA 'com.epicgames.eglv2\\auth\\access-token-prod.dpapi';",
    "if (-not (Test-Path -LiteralPath $f)) { exit 4 }",
    "$b = [IO.File]::ReadAllBytes($f);",
    "$u = [System.Security.Cryptography.ProtectedData]::Unprotect($b, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser);",
    "[Console]::Out.Write([Text.Encoding]::UTF8.GetString($u))",
  ].join(' ');
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
      encoding: 'utf8',
      maxBuffer: 1024 * 1024,
      windowsHide: true,
      timeout: 15000,
    }, (err, stdout) => {
      if (err) {
        reject(new Error('Could not read the Epic Games Launcher sign-in. Open Epic Games Launcher, sign in, and try again.'));
        return;
      }
      try { resolve(parseLauncherTokenPayload(String(stdout || '').trim())); }
      catch (parseErr) { reject(new Error('The Epic Games Launcher sign-in could not be read. Open Epic Games Launcher, sign in, and try again.')); }
    });
  });
}

async function loginFromLauncher(fetchImpl) {
  const launcher = await readLauncherAccessToken();
  const impl = fetchImpl || null;
  const headers = { Authorization: `Bearer ${launcher.accessToken}`, Accept: 'application/json', 'User-Agent': API_UA };
  const ex = await rawFetch(`${EXCHANGE_URL}?consumingClientId=${encodeURIComponent(CLIENT_ID)}`, { headers }, impl);
  if (ex.status !== 200 || !ex.json || !String(ex.json.code || '').trim()) {
    throw new Error(`Epic login exchange failed: ${apiErrorDetail(ex.status, ex.json, ex.text)}`);
  }
  const basic = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');
  const tok = await rawFetch(TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
      'User-Agent': API_UA,
      Authorization: `Basic ${basic}`,
    },
    body: new URLSearchParams({ grant_type: 'exchange_code', exchange_code: String(ex.json.code), token_type: 'eg1' }).toString(),
  }, impl);
  if (tok.status !== 200) throw new Error(`Epic login failed: ${apiErrorDetail(tok.status, tok.json, tok.text)}`);
  const doc = tok.json;
  if (!doc || !String(doc.access_token || '').trim() || !String(doc.refresh_token || '').trim()) {
    throw new Error('Epic login returned an incomplete session.');
  }
  return {
    refreshToken: String(doc.refresh_token),
    accountId: String(doc.account_id || launcher.accountId || ''),
    displayName: String(doc.displayName || ''),
    country: String(doc.country || 'US'),
    expiresAt: parseDate(doc.expires_at) || Date.now() + 3600 * 1000,
  };
}

module.exports = {
  EpicClient,
  EpicSessionExpired,
  isSessionExpired,
  discover,
  graphql,
  fetchPrice,
  freeCheck,
  loginFromLauncher,
  apiErrorDetail,
  // Pure helpers (also exercised by test/epicfree-test.js).
  normalizeSlug,
  offerSlug,
  priceIsFree,
  parseFeed,
  parseSales,
  mergeGames,
  parseOfferPrice,
  parseCatalogItemIds,
  entitlementOwns,
  parseLauncherTokenPayload,
};
