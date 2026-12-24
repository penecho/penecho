// Build-time settings for the iPad app. Public values only: never a secret.
export const REVENUECAT_IOS_KEY = 'appl_SiFjnIikrmIZQOshUWgQJgLsEEY';
// Set only by a simulator build (PENECHO_IPAD_CLOUD=http://127.0.0.1:…); release builds always talk to penecho.ai.
export const DEV_CLOUD = '';
export const ENTITLEMENT = 'plan';
// App Store products, one subscription group "PenEcho plans" (IPAD.md). Credits per month match the web ladder.
export const PLANS = [
  { id:'ai.penecho.mobile.plan.starter.monthly', pkg:'starter', name:'Starter', credits:1500, price:'$3.49' },
  { id:'ai.penecho.mobile.plan.plus.monthly', pkg:'plus', name:'Plus', credits:4000, price:'$7.99' },
  { id:'ai.penecho.mobile.plan.pro.monthly', pkg:'pro', name:'Pro', credits:8000, price:'$14.99' },
  { id:'ai.penecho.mobile.plan.max.monthly', pkg:'max', name:'Max', credits:20000, price:'$34.99' },
];
// Canvas AI allowance per guest device. Cloud tracks both limits.
export const GUEST_FREE_LIMIT = 100;
export const GUEST_DAILY_LIMIT = 20;
// One-time credit packs (App Store consumables, RevenueCat offering "credits"): credits without a subscription.
export const CREDIT_PACKS = [
  { id:'ai.penecho.mobile.credits.2000', pkg:'credits_2000', name:'2,000 Credits', credits:2000, price:'$5.99' },
  { id:'ai.penecho.mobile.credits.4500', pkg:'credits_4500', name:'4,500 Credits', credits:4500, price:'$11.99' },
  { id:'ai.penecho.mobile.credits.10000', pkg:'credits_10000', name:'10,000 Credits', credits:10000, price:'$22.99' },
];
export const LINKS = { privacy:'https://penecho.ai/privacy.html', terms:'https://penecho.ai/terms.html', support:'https://penecho.ai/contact.html' };
