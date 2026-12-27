/**
 * Guardrails. Every rule that protects the user lives in code, here or in
 * commerce.ts. The LLM prompt is never the thing that keeps a user safe.
 */
export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export const DIETS: Diet[] = ['veg', 'jain', 'eggetarian', 'nonveg'];
export const HIGH_VALUE_LIMIT = 2000;

export interface DishFacts { veg_type: string; jain_friendly: boolean; allergens: string[] }
export interface Constraints { diets: Diet[]; allergens: string[] }

/** "Peanuts", "tree nuts", "milk" -> the dataset's allergen ids. */
export function normalizeAllergen(raw: string): string {
  const s = raw.toLowerCase().trim().replace(/[\s-]+/g, '_');
  const alias: Record<string, string> = {
    peanuts: 'peanut', groundnut: 'peanut', groundnuts: 'peanut',
    tree_nuts: 'tree_nut', nuts: 'tree_nut', nut: 'tree_nut', cashew: 'tree_nut', cashews: 'tree_nut', almond: 'tree_nut', almonds: 'tree_nut',
    milk: 'dairy', lactose: 'dairy', paneer: 'dairy', soya: 'soy', wheat: 'gluten',
    eggs: 'egg', prawn: 'shellfish', prawns: 'shellfish', seafood: 'shellfish', crab: 'shellfish', sesame_seeds: 'sesame',
  };
  return alias[s] ?? s;
}

/** "nuts" must block both kinds of nut. */
export function expandAllergens(list: string[]): string[] {
  const out = new Set<string>();
  for (const a of list) {
    out.add(normalizeAllergen(a));
    if (/^nuts?$/i.test(a.trim())) out.add('peanut');
    if (/^seafood$/i.test(a.trim())) out.add('fish');
  }
  return [...out];
}

export function dietAllows(diet: Diet, dish: DishFacts): boolean {
  if (diet === 'nonveg') return true;
  if (diet === 'eggetarian') return dish.veg_type !== 'nonveg';
  if (diet === 'jain') return dish.veg_type === 'veg' && dish.jain_friendly;
  return dish.veg_type === 'veg';
}

/** Returns why a dish is unsafe, or null if it is safe. */
export function violation(dish: DishFacts, c: Constraints): string | null {
  const bad = dish.allergens.filter((a) => c.allergens.includes(a));
  if (bad.length) return `contains your allergen: ${bad.join(', ')}`;
  const diet = c.diets.find((d) => !dietAllows(d, dish));
  if (diet) return `not allowed on a ${diet} diet`;
  return null;
}

/** Constraints can only be tightened: the profile is always included. */
export function constraintsFor(
  profile: { diet: Diet; allergens: string[] },
  extra: { diet?: Diet; exclude_allergens?: string[] } = {},
): Constraints {
  return {
    diets: extra.diet ? [profile.diet, extra.diet] : [profile.diet],
    allergens: expandAllergens([...profile.allergens, ...(extra.exclude_allergens ?? [])]),
  };
}

/**
 * Restrictions the user states in chat ("no peanuts", "I'm vegetarian",
 * "under 300"). Parsed in code so they are enforced even if the LLM forgets.
 */
export function parseStated(text: string): { diet?: Diet; allergens: string[]; maxTotal?: number; maxEta?: number } {
  const t = text.toLowerCase().replace(/[’]/g, "'");
  let diet: Diet | undefined;
  if (/\bjain\b/.test(t)) diet = 'jain';
  else if (/\beggetarian\b/.test(t)) diet = 'eggetarian';
  else if (/\b(vegetarian|veg|vegan|shakahari)\b/.test(t) && !/\bnon[\s-]?veg/.test(t)) diet = 'veg';

  const names = 'peanuts?|groundnuts?|tree[\\s-]?nuts?|nuts?|cashews?|almonds?|dairy|milk|lactose|gluten|wheat|soya?|eggs?|shellfish|prawns?|seafood|fish|sesame|mustard';
  const found = new Set<string>();
  const patterns = [
    new RegExp(`\\b(?:no|without|avoid|zero)\\s+(?:any\\s+)?(${names})\\b`, 'g'),
    new RegExp(`\\ballerg(?:ic|y)\\s+(?:to\\s+)?((?:(?:${names})(?:\\s*(?:,|and|&)\\s*)?)+)`, 'g'),
    new RegExp(`\\b(${names})[\\s-](?:free|allergy)\\b`, 'g'),
  ];
  for (const p of patterns) {
    for (const m of t.matchAll(p)) {
      for (const n of m[1].match(new RegExp(names, 'g')) ?? []) found.add(n);
    }
  }
  const money = t.match(/(?:under|below|within|less than|max(?:imum)?|budget(?: of| is)?|upto|up to)\s*(?:₹|rs\.?|inr)?\s*(\d{2,6})(?!\s*(?:min|km|\d))/)
    ?? t.match(/(\d{2,6})\s*(?:rupees|rs)?\s*(?:ke andar|se kam|tak)\b/);
  const eta = t.match(/(?:in|within|under)\s*(\d{1,3})\s*min/);
  return { diet, allergens: expandAllergens([...found]), maxTotal: money ? Number(money[1]) : undefined, maxEta: eta ? Number(eta[1]) : undefined };
}

/** Only a short, unambiguous affirmative places an order. */
export function isYes(text: string): boolean {
  return /^(yes|y|yep|yeah|yup|confirm|confirmed|go ahead|place (it|the order|order)|haan|haan ji|ha)([\s,]+(please|confirm|go ahead|place (it|the order|order)|kar do|karo))?[\s.!]*$/i.test(text.trim());
}
export function isNo(text: string): boolean {
  return /^(no|n|nope|cancel|stop|don'?t|nahi|nahin|mat karo)([\s,]+(thanks|thank you|don'?t (place|order)( it)?))?[\s.!]*$/i.test(text.trim());
}
