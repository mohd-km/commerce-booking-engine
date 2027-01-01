// Standalone and interconnected hooks for pairing Commerce & Booking Engine
// with sibling open-source repos or your own existing agents.
// Zero external dependencies. Runs cleanly in standalone mode when URLs are unset.
import { BLOCKED_MEDIA_PATTERNS, buildOperationKey } from './orchestrator.js';

const BOOKING_KINDS = new Set(['travel', 'doctor', 'lab', 'commerce', 'dining', 'service']);

function assertHttpsOrLocal(url, label) {
  if (!/^https:\/\//i.test(url) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url)) {
    throw new Error(`${label} must use https:// (or localhost for local development).`);
  }
}

function assertHttps(url, label) {
  if (!/^https:\/\//i.test(String(url || ''))) {
    throw new Error(`${label} must use https://`);
  }
}

async function postJson(url, payload, fetchImpl, label) {
  if (!url) {
    return { delivered: false, mode: 'standalone', reason: `${label}_not_configured`, payload };
  }
  assertHttpsOrLocal(url, label);
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return { delivered: res.ok, mode: 'connected', status: res.status, payload };
}

/**
 * Interconnectivity hook for mohd-km/agent-browser-bridge (or any existing browser agent):
 * - Zero-image browser search fallback
 * - Staged checkout cards (auto_submit: false, spend_minor: 0)
 * - Doctor, lab, travel, dining, and commerce booking holds
 */
export function createBrowserBridgeHook({
  endpointUrl = process.env.BROWSER_BRIDGE_URL || '',
  fetchImpl = fetch,
} = {}) {
  return {
    configured: Boolean(endpointUrl),
    buildZeroImageSearchRequest({ query = '', url = '', location = null, timeoutMs = 60_000 } = {}) {
      if (!query && !url) throw new Error('Provide query or url for browser search.');
      if (url) assertHttps(url, 'search url');
      return {
        source: 'commerce-booking-engine',
        target: 'agent-browser-bridge',
        action: 'zero_image_search',
        query: String(query || '').trim(),
        url: url ? String(url).trim() : null,
        location: location ? {
          country: location.country || '',
          city: location.city || '',
          postalCode: location.postalCode || '',
        } : null,
        blockMedia: true,
        blockedPatterns: [...BLOCKED_MEDIA_PATTERNS],
        timeoutMs: Number(timeoutMs || 60_000),
      };
    },
    buildStagedCheckoutCard({ provider = '', checkoutUrl = '', summary = '', totalMinor = 0, currency = 'USD', appliedPreferences = {} } = {}) {
      assertHttps(checkoutUrl, 'checkoutUrl');
      if (!Number.isInteger(totalMinor) || totalMinor < 0) {
        throw new Error('totalMinor must be a non-negative integer.');
      }
      return {
        source: 'commerce-booking-engine',
        target: 'agent-browser-bridge',
        action: 'staged_checkout_card',
        provider: String(provider || '').trim(),
        checkout_url: String(checkoutUrl).trim(),
        summary: String(summary || '').trim(),
        quoted_total_minor: totalMinor,
        currency: String(currency || 'USD').toUpperCase(),
        applied_preferences: appliedPreferences,
        spend_minor: 0,
        auto_submit: false,
        requires_owner_review: true,
      };
    },
    buildBookingHoldRequest({ kind = 'commerce', provider = '', summary = '', preferredWindow = '', date = '', amountMinor = 0, currency = 'USD', notes = '' } = {}) {
      const safeKind = BOOKING_KINDS.has(kind) ? kind : 'commerce';
      const operationKey = buildOperationKey({ site: provider, summary, amount: String(amountMinor), date });
      return {
        source: 'commerce-booking-engine',
        target: 'agent-browser-bridge',
        action: 'booking_hold',
        kind: safeKind,
        provider: String(provider || '').trim(),
        summary: String(summary || '').trim(),
        preferred_window: String(preferredWindow || '').trim(),
        operation_key: operationKey,
        quoted_total_minor: Number.isInteger(amountMinor) ? amountMinor : 0,
        currency: String(currency || 'USD').toUpperCase(),
        notes: String(notes || '').trim(),
        spend_minor: 0,
        auto_submit: false,
        requires_owner_confirmation: true,
      };
    },
    async dispatch(payload) {
      return postJson(endpointUrl, payload, fetchImpl, 'browser_bridge_url');
    },
  };
}

/**
 * Interconnectivity hook for mohd-km/memory-hub spend/approval gate.
 */
export function createMemoryHubHook({
  endpointUrl = process.env.MEMORY_HUB_URL || '',
  fetchImpl = fetch,
} = {}) {
  return {
    configured: Boolean(endpointUrl),
    buildSpendApprovalRequest({ title = '', detail = '', category = 'commerce', quotedTotalMinor = 0, capMinor = 0, currency = 'USD', checkoutUrl = '', operationKey = '' } = {}) {
      if (checkoutUrl) assertHttps(checkoutUrl, 'checkoutUrl');
      return {
        source: 'commerce-booking-engine',
        target: 'memory-hub',
        type: 'spend_approval_gate',
        category: String(category || 'commerce').trim(),
        title: String(title || '').trim(),
        detail: String(detail || '').trim(),
        quoted_total_minor: Number.isInteger(quotedTotalMinor) ? quotedTotalMinor : 0,
        cap_minor: Number.isInteger(capMinor) ? capMinor : 0,
        currency: String(currency || 'USD').toUpperCase(),
        checkout_url: checkoutUrl ? String(checkoutUrl).trim() : null,
        operation_key: operationKey ? String(operationKey).trim() : null,
        auto_submit: false,
        requires_approval: true,
      };
    },
    async requestApproval(input) {
      const payload = this.buildSpendApprovalRequest(input);
      return postJson(endpointUrl, payload, fetchImpl, 'memory_hub_url');
    },
  };
}

/**
 * Interconnectivity hook for mohd-km/health-companion medical and lab appointment bookings.
 */
export function createHealthCompanionHook({
  browserBridge = createBrowserBridgeHook(),
  memoryHub = createMemoryHubHook(),
} = {}) {
  return {
    buildMedicalBookingHold({ kind = 'doctor', clinic = '', preferredWindow = '', followUpId = '', notes = '', date = '' } = {}) {
      const safeKind = kind === 'lab' ? 'lab' : 'doctor';
      const summary = `${safeKind === 'lab' ? 'Lab test' : 'Doctor appointment'} at ${String(clinic || 'configured clinic').trim()}`;
      const hold = browserBridge.buildBookingHoldRequest({
        kind: safeKind,
        provider: clinic,
        summary,
        preferredWindow,
        date,
        notes,
      });
      const approval = memoryHub.buildSpendApprovalRequest({
        title: `Confirm ${safeKind} booking`,
        detail: `${summary}${preferredWindow ? ` (${preferredWindow})` : ''}`,
        category: 'medical',
        operationKey: hold.operation_key,
      });
      return {
        source: 'health-companion',
        followUpId: followUpId || null,
        hold,
        approval,
      };
    },
  };
}
