import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { allProducts, productLabel } from "./catalog";
import { useAuthSession } from "./auth-session";

type Items = Record<string, number>;
type Ctx = {
  items: Items;
  count: number;
  setQty: (id: string, qty: number) => void;
  add: (id: string, qty?: number) => void;
  clear: () => void;
};

const CartContext = createContext<Ctx | null>(null);
const KEY = "bitcups-guest-cart-v1";

function readGuestCart(): Items {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || "{}");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    return Object.fromEntries(
      Object.entries(raw)
        .filter(([id, qty]) =>
          /^[a-zA-Z0-9_-]{1,120}$/.test(id) &&
          typeof qty === "number" &&
          Number.isSafeInteger(qty) &&
          qty >= 1 && qty <= 100
        )
        .slice(0, 150)
    ) as Items;
  } catch {
    return {};
  }
}

export function buildCartMessage(items: Items, name?: string) {
  const lines = Object.entries(items)
    .filter(([, q]) => q > 0)
    .map(([id, q]) => `• ${(() => { const p = allProducts.find((x) => x.id === id); return p ? productLabel(p) : id; })()}: ${q} un.`);
  return [
    "Olá, Bitcups! Gostaria de um orçamento:",
    "",
    ...lines,
    "",
    name ? `Nome: ${name}` : "",
  ]
    .filter((l, i, a) => !(l === "" && i === a.length - 1))
    .join("\n")
    .trim();
}

export function CartProvider({ children }: { children: ReactNode }) {
  const { user, status } = useAuthSession();
  const [items, setItems] = useState<Items>({});
  const [loadedFor, setLoadedFor] = useState<number | null>(null);
  const [guestReady, setGuestReady] = useState(false);
  const generation = useRef(0);
  const sessionRef = useRef({ status, activeUserId: user?.id ?? null });
  sessionRef.current = { status, activeUserId: user?.id ?? null };
  const itemsRef = useRef<Items>({});
  const writeQueue = useRef<Promise<unknown>>(Promise.resolve());
  const activeUserId = status === 'authenticated' ? user?.id ?? null : null;

  useEffect(() => {
    const current = ++generation.current;
    itemsRef.current = {};
    setItems({});
    setLoadedFor(null);
    setGuestReady(false);
    if (status === 'guest') {
      const next = readGuestCart();
      itemsRef.current = next;
      setItems(next);
      setGuestReady(true);
      return;
    }
    if (activeUserId === null) return;
    void (async () => {
      try {
        const response = await fetch('/api/saved/cart', { credentials: 'same-origin', cache: 'no-store' });
        if (!response.ok) throw new Error('Falha ao carregar carrinho');
        const data = await response.json();
        if (current !== generation.current) return;
        const next: Items = data.items ?? {};
        itemsRef.current = next;
        setItems(next);
        setLoadedFor(activeUserId);
      } catch (error) {
        if (current === generation.current) console.error('Carrinho: não foi possível carregar os dados', error);
      }
    })();
  }, [activeUserId, status]);

  const save = (next: Items) => {
    if (status === 'guest' && guestReady) {
      itemsRef.current = next;
      setItems(next);
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch (error) {
        console.error('Carrinho visitante: falha ao salvar', error);
      }
      return;
    }
    if (status !== 'authenticated' || activeUserId === null || loadedFor !== activeUserId) return;
    itemsRef.current = next;
    setItems(next);
    const snapshot = { ...next };
    const owner = activeUserId;
    const current = generation.current;
    // Serialize writes to avoid an older response overwriting a newer cart.
    writeQueue.current = writeQueue.current.catch(() => {}).then(async () => {
      if (current !== generation.current ||
          sessionRef.current.status !== 'authenticated' ||
          sessionRef.current.activeUserId !== owner) return;
      const response = await fetch('/api/saved/cart', {
        method: 'PUT', credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ items: snapshot }),
      });
      if (!response.ok) throw new Error('Falha ao salvar carrinho');
    }).catch(error => console.error(error));
  };

  const setQty = (id: string, qty: number) => {
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(id) || !Number.isFinite(qty)) return;
    const next = { ...itemsRef.current };
    if (qty <= 0) delete next[id];
    else {
      if (!(id in next) && Object.keys(next).length >= 150) return;
      next[id] = Math.max(1, Math.min(100, Math.floor(qty)));
    }
    save(next);
  };

  const value: Ctx = {
    items,
    count: Object.values(items).reduce((a, b) => a + b, 0),
    setQty,
    add: (id, qty = 1) => setQty(id, (itemsRef.current[id] ?? 0) + qty),
    clear: () => save({}),
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart() {
  const c = useContext(CartContext);
  if (!c) throw new Error("useCart must be used within CartProvider");
  return c;
}
