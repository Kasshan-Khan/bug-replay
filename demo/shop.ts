// Bug Replay itself is the script tag in index.html. This only shows a link once a report has arrived,
// which a real shop would not do.
window.addEventListener("bug-replay:sent", (event) => {
  const { id } = (event as CustomEvent<{ id: string }>).detail;
  const recorder = document.querySelector<HTMLScriptElement>("script[data-key]")!;
  showReportBar(new URL(`/reports/${id}`, recorder.src).href);
});

interface Product {
  id: string;
  name: string;
  detail: string;
  cents: number;
  art: string;
}

const PRODUCTS: Product[] = [
  { id: "kettle", name: "Gooseneck kettle", detail: "Stovetop, 1 litre", cents: 5400, art: '<path d="M60 90V52q0-14 20-14t20 14v38zM60 62Q38 62 34 36M100 48q22 0 22 18t-22 18M80 38v-8"/>' },
  { id: "grinder", name: "Hand grinder", detail: "Steel burrs", cents: 7200, art: '<path d="M62 92V58h36v34zM68 58l4-22h16l4 22M80 36V22h30M110 16v12"/>' },
  { id: "dripper", name: "Ceramic dripper", detail: "Fits two cups", cents: 2600, art: '<path d="M48 36h64L90 78H70zM56 78h48M64 88h32M112 44q16 2 8 16-6 8-18 4"/>' },
  { id: "mug", name: "Stoneware mug", detail: "300 ml", cents: 1800, art: '<path d="M52 40h50v38q0 12-12 12H64q-12 0-12-12zM102 50q20 0 20 14t-20 14M66 30q-4-6 0-12M80 30q-4-6 0-12"/>' },
];

const cart = new Map<string, number>();
let discount: { percent: number; itemId: string } | null = null;

const $ = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;
const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const findInCart = (id: string) => PRODUCTS.find((product) => product.id === id && cart.has(id));

function subtotal(): number {
  return PRODUCTS.reduce((sum, product) => sum + product.cents * (cart.get(product.id) ?? 0), 0);
}

function renderProducts(): void {
  $("#products").innerHTML = PRODUCTS.map(
    (product) => `
      <article class="product">
        <svg viewBox="0 0 160 110" fill="none" stroke="#a3401f" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${product.art}</svg>
        <h3>${product.name}</h3>
        <p>${product.detail}</p>
        <div class="row"><span>${money(product.cents)}</span><button data-add="${product.id}" aria-label="Add ${product.name}">Add</button></div>
      </article>`,
  ).join("");
}

function renderCart(): void {
  const lines = PRODUCTS.filter((product) => cart.has(product.id));
  $("#lines").innerHTML = lines.length
    ? lines
        .map(
          (product) => `
            <li>
              <span>${cart.get(product.id)} × ${product.name}</span>
              <span>${money(product.cents * cart.get(product.id)!)}</span>
              <button class="link" data-remove="${product.id}" aria-label="Remove ${product.name}">Remove</button>
            </li>`,
        )
        .join("")
    : '<li class="empty">Nothing here yet.</li>';

  const off = discount ? ((findInCart(discount.itemId)?.cents ?? 0) * discount.percent) / 100 : 0;
  $("#totals").innerHTML = `
    <dt>Subtotal</dt><dd>${money(subtotal())}</dd>
    ${discount ? `<dt>Discount</dt><dd>-${money(off)}</dd>` : ""}
    <dt class="total">Total</dt><dd class="total">${money(subtotal() - off)}</dd>`;
}

/**
 * The planted bug. The discount remembers which item it was applied to, but
 * removing that item leaves the discount behind. Placing the order then fails,
 * and the user only sees a button that does nothing.
 */
function placeOrder(): void {
  let total = subtotal();
  if (discount) total -= (findInCart(discount.itemId)!.cents * discount.percent) / 100;
  $("#checkout-form").outerHTML = `<p class="thanks">Thank you! We charged ${money(total)}.</p>`;
}

document.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("[data-add],[data-remove]");
  if (!button) return;
  const { add, remove } = button.dataset;
  if (add) cart.set(add, (cart.get(add) ?? 0) + 1);
  if (remove) cart.delete(remove);
  renderCart();
});

$<HTMLFormElement>("#coupon-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const code = String(new FormData(event.currentTarget as HTMLFormElement).get("coupon")).trim().toUpperCase();
  const first = PRODUCTS.find((product) => cart.has(product.id));
  if (code !== "BREW10") $("#coupon-note").textContent = "That code is not valid.";
  else if (!first) $("#coupon-note").textContent = "Add an item before using a code.";
  else {
    discount = { percent: 10, itemId: first.id };
    $("#coupon-note").textContent = `10% off ${first.name}.`;
  }
  renderCart();
});

$("#checkout-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (cart.size) placeOrder();
});

function showReportBar(href: string): void {
  document.querySelector(".report-bar")?.remove();
  const bar = document.createElement("p");
  bar.className = "report-bar";
  bar.dataset.replayBlock = "";
  const link = document.createElement("a");
  link.href = href;
  link.textContent = "Watch the replay";
  bar.append("An error was recorded. ", link);
  document.body.append(bar);
}

renderProducts();
renderCart();
