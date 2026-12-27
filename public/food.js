// Artwork indices only. Prices, availability and restrictions come from the API.
const artwork = [
  "Mysore Masala Dosa",
  "Chettinad Chicken",
  "Rava Upma",
  "Idli Sambar",
  "Medu Vada",
  "Masala Dosa",
  "Lemon Rice",
  "Veg Manchurian",
  "Kung Pao Chicken",
  "Chilli Paneer",
  "Schezwan Fried Rice",
  "Egg Fried Rice",
  "Veg Hakka Noodles",
  "Paneer Biryani",
  "Egg Biryani",
  "Veg Dum Biryani",
  "Mutton Biryani",
  "Hyderabadi Chicken Biryani",
  "Pav Bhaji",
  "Vada Pav",
  "Pani Puri",
  "Dabeli",
  "Bhel Puri",
  "Chicken Kathi Roll",
  "Sprouts Chaat",
  "Paneer Tikka Salad",
  "Millet Khichdi",
  "Grilled Chicken Bowl",
  "Quinoa Salad",
  "Rasmalai",
  "Fruit Custard",
  "Peanut Chikki",
  "Gulab Jamun",
  "Chocolate Brownie",
  "Jeera Rice",
  "Chole Bhature",
  "Dal Makhani",
  "Aloo Paratha",
  "Rogan Josh",
  "Butter Chicken",
  "Paneer Butter Masala",
  "Kadai Paneer",
  "Veg Thali",
  "Fish Fry",
  "Crab Masala",
  "Prawn Curry",
  "Indian feast",
  "South Indian breakfast platter"
];

function foodPhoto(name) {
  const index = artwork.indexOf(name.split(' (')[0]);
  const picture = el('span', 'foodPhoto');
  picture.title = 'Illustrative image';
  if (index < 0) picture.style.backgroundImage = 'url(/bowl.svg)';
  else {
    picture.style.backgroundImage = 'url(/food/' + Math.floor(index / 16) + '.webp)';
    picture.style.backgroundSize = '400% auto';
    picture.style.backgroundPosition = (index % 4 * 100 / 3) + '% ' + ('var(--slice' + (Math.floor(index / 4) % 4) + ', ' + (Math.floor(index / 4) % 4 * 100 / 3) + '%)');
  }
  return picture;
}

let menu = [], pinned = new Set(), favorites = new Set(), comparing = false, loadFailure = false;
const favoriteKey = () => 'twiggy.saved.' + user.id;
const pressed = id => $(id).getAttribute('aria-pressed') === 'true';
const toggle = id => $(id).setAttribute('aria-pressed', String(!pressed(id)));

function choose(d) {
  if (sending) return;
  $('#explore').close();
  send('Add one ' + d.name + ' from ' + d.venue, d.dish_id);
}

async function refreshSuggestions() {
  const current = user;
  $('#location').textContent = user.city + ' · ' + money(user.budget) + ' budget';
  $('#scope').textContent = user.city + ' · ' + money(user.budget) + ' budget · Images are illustrative. Check listed allergens before ordering.';
  const box = $('#chips');
  box.replaceChildren();
  menu = []; comparing = loadFailure = false; pinned.clear();
  favorites = new Set();
  try { favorites = new Set(JSON.parse(localStorage.getItem(favoriteKey()) || '[]')); } catch {}
  $('#matches').textContent = 'Finding open restaurants…';
  $('#gallery').replaceChildren();
  try {
    const { restaurants } = await api('/discover');
    if (current !== user) return;
    const seen = new Set();
    for (const r of restaurants) {
      const dishes = r.matching_dishes.map(d => ({ ...d, venue:r.name, cuisine:r.cuisine }));
      menu.push(...dishes);
      const d = dishes.find(item => item.price <= user.budget);
      if (!d || seen.has(r.cuisine) || seen.size >= 3) continue;
      seen.add(r.cuisine);
      const button = el('button', 'pick');
      button.append(foodPhoto(d.name), el('strong','',d.name), el('span','',money(d.price) + ' · ' + d.eta_minutes + ' min'));
      button.onclick = () => choose(d);
      box.append(button);
    }
  } catch { loadFailure = true; }
  drawMenu();
}

function drawMenu() {
  const needle = $('#find').value.toLowerCase().trim();
  const key = $('#sort').value;
  const visible = menu.filter(d => comparing ? pinned.has(d.dish_id) :
    (!pressed('#saved') || favorites.has(d.dish_id)) &&
    (!pressed('#quick') || d.eta_minutes <= 30) &&
    (!pressed('#cap') || d.price <= user.budget) &&
    [d.name,d.venue,d.cuisine].some(s => s.toLowerCase().includes(needle)))
    .sort((a,b) => (a[key]-b[key]) * (key === 'rating' ? -1 : 1));
  $('#matches').textContent = loadFailure ? 'Menu unavailable. Reopen to retry.' :
    visible.length ? visible.length + (visible.length === 1 ? ' option' : ' options') : 'No matches. Try changing a filter.';
  $('#compare').textContent = comparing ? 'Back to results' : 'Compare (' + pinned.size + ')';
  $('#compare').disabled = pinned.size < 2 && !comparing;
  $('.filters').hidden = comparing;
  $('#lucky').disabled = !visible.length;
  $('#lucky').onclick = () => choose(visible[Math.floor(Math.random()*visible.length)]);
  const grid = $('#gallery');
  grid.replaceChildren();
  // Add results in batches to keep long menus responsive.
  function more() {
    for (const d of visible.slice(grid.childElementCount,grid.childElementCount+24)) {
      const card = el('article','dish');
      const id = d.dish_id;
      const header = el('div','bar');
      const heart = el('button','heart',favorites.has(id)?'♥':'♡');
      heart.setAttribute('aria-label','Save '+d.name);
      heart.setAttribute('aria-pressed',String(favorites.has(id)));
      heart.onclick = () => {
        favorites.has(id) ? favorites.delete(id) : favorites.add(id);
        try { localStorage.setItem(favoriteKey(),JSON.stringify([...favorites])); } catch {}
        if (pressed('#saved')) drawMenu();
        else { heart.textContent = favorites.has(id)?'♥':'♡'; heart.setAttribute('aria-pressed',String(favorites.has(id))); }
      };
      header.append(el('strong','',d.name),heart);
      const actions = el('div','bar');
      const add = el('button','primary','Add · '+money(d.price));
      add.disabled = sending;
      add.onclick = () => choose(d);
      const pin = el('button','',pinned.has(id)?'✓ Selected':'Compare');
      pin.hidden = comparing;
      pin.disabled = pinned.size >= 3 && !pinned.has(id);
      pin.onclick = () => {
        pinned.has(id) ? pinned.delete(id) : pinned.add(id);
        pin.textContent = pinned.has(id)?'✓ Selected':'Compare';
        $('#compare').disabled = pinned.size < 2;
        $('#compare').textContent = 'Compare ('+pinned.size+')';
        for (const b of grid.querySelectorAll('.dish .bar:last-child button:last-child'))
          b.disabled = pinned.size >= 3 && b.textContent === 'Compare';
      };
      actions.append(add,pin);
      card.append(foodPhoto(d.name),header,el('small','muted',d.venue),
        el('div','facts','★ '+d.rating+' · '+d.eta_minutes+' min · Spice '+d.spice_level+'/5'),
        el('small','muted',d.veg_type+' · '+(d.jain_friendly?'Jain friendly · ':'')+'Allergens listed: '+(d.allergens.join(', ')||'none')),actions);
      grid.append(card);
    }
    if (grid.childElementCount < visible.length) {
      const next = el('button','more','Show more');
      next.onclick = () => { next.remove(); more(); };
      grid.append(next);
    }
  }
  more();
}

document.addEventListener('DOMContentLoaded', () => {
  $('#browse').onclick = () => {
    if (loadFailure) refreshSuggestions();
    else drawMenu();
    $('#explore').showModal();
  };
  $('#dismiss').onclick = () => $('#explore').close();
  for (const id of ['#saved','#quick','#cap']) $(id).onclick = () => { toggle(id); drawMenu(); };
  $('#compare').onclick = () => { comparing = !comparing; drawMenu(); $('#explore').scrollTop=0; };
  $('#sort').onchange = $('#find').oninput = drawMenu;
});
