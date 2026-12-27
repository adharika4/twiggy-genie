type Call = (name: string, args: Record<string, unknown>) => Promise<{ok:boolean, data:any}>;

// The offline planner only selects a cart edit. Checkout stays in runTurn.
export async function localPlan(message:string, call:Call, cap:number|undefined, budget:number) {
  const text = message.toLowerCase().replace(/biryanis/g,'biryani');
  const count = text.match(/(?:make it|order|get me|for|add)\s+(\d+|one|two|three|four)\b/)?.[1];
  const quantity = count ? Number(count) || ['','one','two','three','four'].indexOf(count) : 1;
  const cart = (await call('view_cart', {})).data;
  const last = cart.items.at(-1);
  if (/make it|double it|remove|less spicy|swap/.test(text)) {
    if (!last) return 'Which dish would you like to start with?';
    if (cart.items.length > 1) return 'Which item should I change? Please use the cart controls for multiple items.';
    if (/less spicy|swap/.test(text)) {
      const menu = (await call('get_menu',{restaurant_id:cart.restaurant_id})).data.dishes ?? [];
      const current = menu.find((d:any)=>d.dish_id===last.dish_id);
      const alt = menu.find((d:any)=>current && d.spice_level < current.spice_level && d.price*last.quantity <= (cap ?? budget));
      if (!alt) return 'I could not find a milder match. Would you like another restaurant?';
      return {dish_id:alt.dish_id, quantity:last.quantity, replace_cart:true};
    }
    if (!count && !/double it|remove/.test(text)) return 'How many servings would you like?';
    return {dish_id:last.dish_id,mode:'set',quantity:/remove/.test(text)?0:count?quantity:last.quantity*2};
  }
  if (/preview|checkout|view cart/.test(text)) return last ? 'preview' : 'Your cart is empty. What would you like?';
  const query = text.match(/from ([\w ]+?)(?:,|$)/)?.[1]?.trim()
    ?? text.match(/\b(?:paneer biryani|chicken biryani|egg fried rice|prawn curry|fried rice|north indian|south indian|chinese|dessert|biryani|pizza|burger|dosa|paneer|chicken|pasta|noodles|idli|dal|rice|thali|roll|salad|samosa|cake)\b/)?.[0];
  if (!query && !/spicy|breakfast|lunch|dinner|vegetarian|jain|meal|food|khana/.test(text))
    return 'What dish or cuisine would you like?';
  const max_price = Math.floor(((cap ?? budget*quantity)-cart.total)/quantity);
  if (max_price < 1) return 'This would exceed your budget. Would you like to change the cart?';
  const search = await call('search_restaurants',{query, max_price,limit:20,
    min_spice:/spicy|teekha/.test(text) && !/not spicy/.test(text)?3:undefined,
    max_spice:/mild|not spicy/.test(text)?2:undefined});
  const match = search.data.restaurants?.find((r:any)=>!last || r.restaurant_id===cart.restaurant_id);
  if (!match) return 'No safe match within your filters and current cart. Would you like another dish?';
  return {dish_id:match.matching_dishes[0].dish_id,quantity};
}
