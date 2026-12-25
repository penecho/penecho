// In-app purchases through RevenueCat (@revenuecat/purchases-capacitor, registered natively as the "Purchases" plugin).
// The RevenueCat customer is the PenEcho account id, so Cloud's webhook knows whose wallet a purchase fills.
// Two kinds of product: monthly plans (subscription group "PenEcho plans") and one-time credit packs (consumables).
import { isNative } from './native.js';
import { REVENUECAT_IOS_KEY, PLANS, CREDIT_PACKS, ENTITLEMENT } from './config.js';

const plugin = () => globalThis.Capacitor?.Plugins?.Purchases;
let configuredFor = null;

export const purchasesAvailable = () => Boolean(isNative && REVENUECAT_IOS_KEY && plugin());

export async function configurePurchases(accountId) {
  if (!purchasesAvailable()) return false;
  const p = plugin();
  if (configuredFor === null) {
    await p.configure({ apiKey:REVENUECAT_IOS_KEY, appUserID:accountId || undefined });
    configuredFor = accountId || '';
  } else if (accountId && configuredFor !== accountId) {
    await p.logIn({ appUserID:accountId });
    configuredFor = accountId;
  } else if (!accountId && configuredFor) {
    await p.logOut().catch(() => {});
    configuredFor = '';
  }
  return true;
}

const matches = (item, k) => k.product?.identifier === item.id || k.identifier === item.pkg || k.identifier === `$rc_${item.pkg}`;
const fallbackList = list => list.map(x => ({ ...x, priceString:x.price, available:false, rcPackage:null, rcProduct:null }));

// The four plans as the App Store prices them here (local currency), falling back to the US list.
export async function plans() {
  if (!purchasesAvailable()) return fallbackList(PLANS);
  const offerings = await plugin().getOfferings();
  const packages = offerings?.current?.availablePackages || [];
  return PLANS.map(x => {
    const rcPackage = packages.find(k => matches(x, k)) || null;
    return { ...x, kind:'plan', priceString:rcPackage?.product?.priceString || x.price, available:Boolean(rcPackage), rcPackage, rcProduct:null };
  });
}

// The credit packs: the "credits" offering first, then the current offering, then the products themselves.
export async function creditPacks() {
  if (!purchasesAvailable()) return fallbackList(CREDIT_PACKS).map(x => ({ ...x, kind:'pack' }));
  const p = plugin();
  let offerings = null;
  try { offerings = await p.getOfferings(); } catch { offerings = null; }
  const packages = [...(offerings?.all?.credits?.availablePackages || []), ...(offerings?.current?.availablePackages || [])];
  const missing = CREDIT_PACKS.filter(x => !packages.some(k => matches(x, k)));
  let products = [];
  if (missing.length && p.getProducts) {
    try {
      const said = await p.getProducts({ productIdentifiers:missing.map(x => x.id), type:'NON_SUBSCRIPTION' });
      products = said?.products || [];
    } catch { products = []; }
  }
  return CREDIT_PACKS.map(x => {
    const rcPackage = packages.find(k => matches(x, k)) || null;
    const rcProduct = rcPackage ? null : products.find(k => k.identifier === x.id) || null;
    return { ...x, kind:'pack', priceString:rcPackage?.product?.priceString || rcProduct?.priceString || x.price,
      available:Boolean(rcPackage || rcProduct), rcPackage, rcProduct };
  });
}

// Buy a plan or a pack, whichever way the App Store offers it (a RevenueCat package, or a bare product).
export async function buy(item) {
  if (!item?.rcPackage && !item?.rcProduct) throw new Error('This is not available in the App Store yet.');
  try {
    const said = item.rcPackage
      ? await plugin().purchasePackage({ aPackage:item.rcPackage })
      : await plugin().purchaseStoreProduct({ product:item.rcProduct });
    return { ok:true, customerInfo:said?.customerInfo };
  } catch (error) {
    if (error?.userCancelled || /cancel/i.test(error?.code || error?.message || '')) return { cancelled:true };
    throw error;
  }
}

export async function restore() {
  if (!purchasesAvailable()) throw new Error('Restore works in the App Store version of PenEcho.');
  const said = await plugin().restorePurchases();
  return Boolean(said?.customerInfo?.entitlements?.active?.[ENTITLEMENT]);
}

export async function activePlan() {
  if (!purchasesAvailable()) return null;
  try {
    const { customerInfo } = await plugin().getCustomerInfo();
    const active = customerInfo?.entitlements?.active?.[ENTITLEMENT];
    return active ? { productId:active.productIdentifier, renews:active.willRenew, expires:active.expirationDate } : null;
  } catch { return null; }
}

export async function manageSubscriptions() {
  const p = plugin();
  if (p?.showManageSubscriptions) return p.showManageSubscriptions();
  window.open('https://apps.apple.com/account/subscriptions', '_blank');
}
