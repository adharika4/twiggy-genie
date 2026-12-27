// Web client. All server and model text is inserted with textContent, never as HTML.
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
const money = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
let user, signup = false, events, sending = false;

async function api(path, method = 'GET', body) {
  const res = await fetch(`/api${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message ?? 'Request failed');
  return data;
}

function profileFields(box, p = {}) {
  box.innerHTML = `
    <label>Name<input name="name" required maxlength="60"></label>
    <label>City<select name="city">${['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'].map((c) => `<option>${c}</option>`).join('')}</select></label>
    <label>Delivery address<input name="address" maxlength="200"></label>
    <label>Diet<select name="diet"><option value="veg">Vegetarian</option><option value="jain">Jain</option><option value="eggetarian">Eggetarian</option><option value="nonveg">Non-vegetarian</option></select></label>
    <label>Allergens, comma separated (peanut, dairy, gluten, soy…)<input name="allergens"></label>
    <label>Default budget (₹)<input name="budget" type="number" min="50" required></label>`;
  const v = { name: '', city: 'Bengaluru', address: '', diet: 'veg', budget: 500, ...p, allergens: (p.allergens ?? []).join(', ') };
  for (const i of box.querySelectorAll('[name]')) i.value = v[i.name];
}
function readProfile(form) {
  const f = Object.fromEntries(new FormData(form));
  return { ...f, budget: Number(f.budget), allergens: f.allergens.split(',').map((s) => s.trim()).filter(Boolean) };
}

$('#authSwitch').onclick = () => {
  signup = !signup;
  $('#heading').textContent = signup ? 'Create your account' : 'Welcome back';
  $('#heading + p').textContent = signup ? 'Choose your food preferences. You can change them later.' : 'Sign in to pick up where you left off.';
  const box = $('#signupFields');
  box.hidden = !signup;
  if (signup) profileFields(box); else box.innerHTML = '';
  $('#authSubmit').textContent = signup ? 'Create account' : 'Log in';
  $('#authSwitch').textContent = signup ? 'Have an account? Log in' : 'New here? Create an account';
};
$('#authForm').onsubmit = async (e) => {
  e.preventDefault();
  $('#authError').textContent = '';
  try {
    const body = signup ? readProfile(e.target) : Object.fromEntries(new FormData(e.target));
    enter((await api(`/auth/${signup ? 'signup' : 'login'}`, 'POST', body)).user);
  } catch (err) { $('#authError').textContent = err.message; }
};

function bubble(role, text) {
  const n = el('div', `msg ${role}`, text);
  $('#log').append(n);
  n.scrollIntoView({ block: 'nearest' });
  return n;
}
function showUser() { refreshSuggestions(); $('#who').textContent = `${user.name} · ${user.city} · ${user.diet}${user.allergens.length ? ` · avoids ${user.allergens.join(', ')}` : ''}`; }

async function enter(u) {
  user = u;
  $('#auth').hidden = true; $('#app').hidden = false;
  showUser();
  $('#log').replaceChildren();
  const h = await api('/chat');
  if (!h.messages.length) bubble('model', `Hi ${user.name}! What would you like to eat? I’ll check your preferences and show you the total before you order.`);
  for (const m of h.messages) bubble(m.role, m.text);
  $('#confirm').hidden = !h.pending;
  renderCart(await api('/cart'));
  await renderOrders();
  events?.close();
  events = new EventSource('/api/events');
  events.addEventListener('order', (e) => {
    const o = JSON.parse(e.data);
    bubble('system', `Order ${o.order_id}: ${o.status.replaceAll('_', ' ').toLowerCase()}`);
    renderOrders();
  });
}

function renderCart(c) {
  $('#chips').hidden = c.items.length > 0;
  const box = $('#cart');
  box.replaceChildren();
  if (!c?.items.length) return box.append(el('p', 'muted', 'Your cart is empty.'));
  box.append(el('p', 'muted', `${c.restaurant_name} · about ${c.eta_minutes} min`));
  for (const i of c.items) {
    const row = el('div', 'row');
    row.append(el('span', '', `${i.quantity} × ${i.name}`), el('span', '', money(i.line_total)));
    const x = el('button', '', '×');
    x.title = `Remove ${i.name}`;
    x.onclick = async () => { renderCart(await api('/cart/items', 'POST', { dish_id: i.dish_id, quantity: 0, mode: 'set' })); $('#confirm').hidden = true; };
    row.append(x);
    box.append(row);
  }
  const t = el('div', 'row total');
  t.append(el('span', '', 'Total'), el('span', '', money(c.total)));
  box.append(t);
}

const STEPS = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
async function renderOrders() {
  const { orders } = await api('/orders');
  const box = $('#orders');
  box.replaceChildren();
  if (!orders.length) box.append(el('p', 'muted', 'No orders yet.'));
  for (const o of orders) {
    const card = el('div', 'order');
    card.append(el('strong', '', o.restaurant_name), el('div', 'muted', `${o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')} · ${money(o.total)}`));
    const bar = el('div', 'steps');
    STEPS.forEach((_, i) => bar.append(el('i', i <= STEPS.indexOf(o.status) ? 'done' : '')));
    card.append(bar, el('div', 'muted', o.status.replaceAll('_', ' ')));
    if (o.status === 'PLACED' || o.status === 'ACCEPTED') {
      const b = el('button', '', 'Cancel');
      b.onclick = async () => { try { await api(`/orders/${o.order_id}/cancel`, 'POST', {}); } catch (e) { bubble('system', e.message); } renderOrders(); };
      card.append(b);
    }
    box.append(card);
  }
}

async function send(message) {
  if (sending || !message.trim()) return;
  sending = true; $('#send').textContent = 'Thinking…'; $('#send').disabled = true; $('#confirm').hidden = true;
  bubble('user', message);
  let out = null, reply = '', lastTool;
  const handle = (event, data) => {
    if (event === 'text') {
      out ??= bubble('model', '');
      out.textContent += out.textContent ? data : data.trimStart(); reply += data;
      out.scrollIntoView({ block: 'nearest' });
    } else if (event === 'tool_call') {
      lastTool = el('details', 'tool');
      lastTool.append(el('summary', '', `⚙ ${data.name}…`), el('pre', '', JSON.stringify(data.args, null, 1)));
      $('#log').append(lastTool);
      out = null;
    } else if (event === 'tool_result') {
      lastTool.querySelector('summary').textContent = `${data.ok ? '✓' : '✕'} ${data.name}${data.ok ? '' : `: ${data.data.error.message}`}`;
      lastTool.classList.toggle('bad', !data.ok);
      lastTool.append(el('pre', '', JSON.stringify(data.data, null, 1)));
      if (data.ok && ['add_to_cart', 'view_cart'].includes(data.name)) renderCart(data.data);
    } else if (event === 'pending') $('#confirm').hidden = false;
    else if (event === 'cart') renderCart(data);
    else if (event === 'error') bubble('system', data.message);
  };
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message }) });
    if (!res.ok) throw new Error((await res.json()).error.message);
    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop();
      for (const b of blocks) {
        const event = b.match(/^event: (.*)$/m)?.[1];
        const data = b.match(/^data: (.*)$/m)?.[1];
        if (event && data) handle(event, JSON.parse(data));
      }
    }
    const h = await api('/chat');
    $('#confirm').hidden = !h.pending;
    await renderOrders();
    if ($('#speak').checked && reply) speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(reply.replaceAll('•', '')), { lang: 'en-IN' }));
  } catch (e) { bubble('system', e.message); }
  sending = false; $('#send').textContent = 'Send'; $('#send').disabled = false;
  $('#log').scrollTop = $('#log').scrollHeight;
}

$('#composer').onsubmit = (e) => { e.preventDefault(); const t = $('#text'); if (!sending) { send(t.value); t.value = ''; } };
for (const b of document.querySelectorAll('[data-say]')) b.onclick = () => send(b.dataset.say);
async function refreshSuggestions() {
  const current = user;
  $('#location').textContent = current.city + '  ·  ' + money(current.budget) + ' budget';
  const box = $('#chips');
  box.replaceChildren();
  try {
    const { restaurants } = await api('/restaurants?limit=12&max_price=' + current.budget);
    if (current !== user) return;
    const seen = new Set();
    for (const r of restaurants) {
      if (seen.has(r.cuisine)) continue;
      seen.add(r.cuisine);
      const d = r.matching_dishes[0];
      const button = el('button', '', d.name + ' · ' + money(d.price));
      button.onclick = () => send('Add one ' + d.name + ' from ' + r.name);
      box.append(button);
      if (seen.size === 3) break;
    }
  } catch { /* Manual chat remains available if menu suggestions fail. */ }
}

const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
if (!Speech) $('#mic').hidden = true;
else $('#mic').onclick = () => {
  const r = new Speech();
  r.lang = 'en-IN';
  $('#mic').classList.add('on');
  r.onresult = (e) => { $('#speak').checked = true; send(e.results[0][0].transcript); };
  r.onend = () => $('#mic').classList.remove('on');
  r.start();
};

$('#profileBtn').onclick = () => { profileFields($('#profileFields'), user); $('#mcpUrl').textContent = `${location.origin}/mcp`; $('#mcpToken').textContent = ''; $('#profileError').textContent = ''; $('#profile').showModal(); };
$('#closeProfile').onclick = () => $('#profile').close();
$('#profileForm').onsubmit = async (e) => {
  e.preventDefault();
  try { user = (await api('/me', 'PUT', readProfile(e.target))).user; showUser(); $('#profile').close(); }
  catch (err) { $('#profileError').textContent = err.message; }
};
$('#tokenBtn').onclick = async () => { $('#mcpToken').textContent = (await api('/me/mcp-token', 'POST', {})).token; };
$('#resetBtn').onclick = async () => { await api('/chat', 'DELETE'); enter(user); };
$('#logoutBtn').onclick = async () => { await api('/auth/logout', 'POST', {}); location.reload(); };

api('/me').then((d) => enter(d.user)).catch(() => { $('#auth').hidden = false; });
